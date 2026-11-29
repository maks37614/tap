import {mkdirSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {Hunter,levelsFrom} from './core.mjs';
import {universeRows,history,feed,activityHistory} from './exchanges.mjs';
import {createBinancePool} from './binance-pool.mjs';
import {readAuditState,reduceAudit,pruneConsumed} from './audit.mjs';
import {probeMarketBatch,marketCoverage,coverageSnapshot,MARKET_MIN_VOLUME,MARKET_MIN_AV} from './activity.mjs';
import {entryGuard,accountSnapshot,markExposure,observeEquity,sizingBudget} from './account.mjs';
import {createTape} from './tape.mjs';
import {makeView,symbolStatus} from './view.mjs';
import {serveDashboard,diagnostics} from './dashboard.mjs';
import {inspectDisk,diskDecision} from './storage.mjs';
const env=process.env;
function num(k,d,min,max){const n=Number(env[k]??d);if(!Number.isFinite(n)||n<min||n>max)throw Error('Invalid '+k);return n}
const config={marketFilter:true,exchangeRules:true,maxTradePrints:Math.floor(num('MAX_TRADE_PRINTS',16384,1024,65536)),adaptiveProfit:env.ADAPTIVE_PROFIT==='1',efficiencyExit:env.EFFICIENCY_EXIT==='1',corridorResearch:env.CORRIDOR_RESEARCH==='1',opposingWallGuard:env.OPPOSING_WALL_GUARD==='1',entryTiming:env.ENTRY_TIMING??'reaction',standaloneResearch:env.STANDALONE_RESEARCH==='1',contextualReaction:env.CONTEXTUAL_REACTION==='1',freshLevelsOnly:env.FRESH_LEVELS_ONLY==='1',matchedAbsorptionOnly:env.MATCHED_ABSORPTION_ONLY==='1',dynamicSizing:env.DYNAMIC_SIZING==='1',minNotional:num('MIN_NOTIONAL',10,1,100000),profitProtection:env.PROFIT_PROTECTION==='1',stopBufferScale:num('STOP_BUFFER_SCALE',1,.5,2),maxEstimatedStopLossPct:num('MAX_ESTIMATED_STOP_LOSS_PCT',0,0,5),adaptiveReaction:env.ADAPTIVE_REACTION==='1',minQuality:Math.floor(num('MIN_QUALITY',0,0,100)),notional:num('NOTIONAL',100,1,100000),feeBps:num('FEE_BPS',6,0,100),latency:num('LATENCY_MS',150,0,10000),impactBps:num('IMPACT_BPS',3,0,100),mode:env.MODE??'observe',recoverPositions:env.RECOVER_POSITIONS==='1'&&(env.MODE??'observe')==='paper'};
const risk={positionRiskPct:num('POSITION_RISK_PCT',.25,.01,5),openRiskGuard:env.OPEN_RISK_GUARD==='1',maxPortfolioStopPct:num('MAX_PORTFOLIO_STOP_PCT',0,0,100),startBalance:num('START_BALANCE',1000,1,1e9),maxPositions:Math.floor(num('MAX_POSITIONS',3,1,100)),dailyLossPct:num('DAILY_LOSS_PCT',2,0.1,100),drawdownPct:num('DRAWDOWN_PCT',5,0.1,100),feeBps:config.feeBps,impactBps:config.impactBps};
if(!['reaction','impulse'].includes(config.entryTiming))throw Error('Invalid ENTRY_TIMING');
if(config.dynamicSizing&&config.minNotional>config.notional)throw Error('MIN_NOTIONAL exceeds NOTIONAL');
if(!['observe','paper'].includes(config.mode))throw Error('MODE must be observe or paper');
const min=MARKET_MIN_VOLUME,minAv=MARKET_MIN_AV,scanMs=60000;
const venues=['binance'];
const dir=env.DATA_DIR??'./data';mkdirSync(dir,{recursive:true});
const auditFile=join(dir,'events.ndjson');
const mb=1048576,storagePolicy={minFreeBytes:num('MIN_FREE_MB',512,64,1e7)*mb,maxAuditBytes:num('MAX_AUDIT_MB',512,1,1e7)*mb,maxTapeBytes:num('MAX_TOTAL_TAPE_MB',1024,1,1e7)*mb};
function readStorage(){try{const usage=inspectDisk(dir);return {...usage,...diskDecision(usage,storagePolicy)}}catch(e){return {researchBlocked:true,tapeBlocked:true,reason:'disk_unknown',tapeReason:'disk_unknown',tapeRemaining:0}}}
let storage=readStorage(),storageLatch=storage.researchBlocked;
const view=makeView(),liveHunters=new Map(),marketScans=new Map(),marketCoverageReaders=new Map();
const prior=await readAuditState(auditFile,Date.now(),view.apply);
if((prior.invalid||prior.account.invalid)&&config.mode==='paper')throw Error('Audit/account invalid; review before paper trading');
const blockedKeys=new Set([...prior.open.values()].map(x=>x.key));
let stopping=false;const stops=[],refreshers=[];
const durable=new Set(['entry','exit_fill','closed','unresolved','recovery_wait','recovery_resumed']);
function emit(e){
  const line=JSON.stringify(e);
  try{appendFileSync(auditFile,line+'\n',{encoding:'utf8',flush:durable.has(e.type)})}catch(err){console.error('Audit write failed',err);process.exit(1)}
  const accepted=reduceAudit(prior,e,Math.max(Date.now(),e.at??0));
  if(!accepted)return;
  if(e.type==='closed')observeEquity(prior.account,risk,e.at);
  view.apply(e);
  if(e.type==='unresolved'&&e.key)blockedKeys.add(e.key);
  if(e.type==='closed'&&e.key&&![...prior.open.values()].some(p=>p.key===e.key))blockedKeys.delete(e.key);
  if(['start','feed_disconnect','error','signal','entry','closed','unresolved','recovery_resumed'].includes(e.type))console.log(line);
}
emit({type:'start',at:Date.now(),config,risk,venues,min,minAv,priorUnresolved:prior.open.size,invalidAuditRows:prior.invalid,account:accountSnapshot(prior.account,risk)});
const tapeMax=Math.min(num('TAPE_MAX_MB',256,1,4096)*mb,storage.tapeRemaining??0);
const tape=env.RECORD_TAPE==='1'&&!storage.tapeBlocked&&tapeMax>=mb?createTape(dir,tapeMax,{config:{...config},risk,counterfactualReplay:true},emit):null;
if(env.RECORD_TAPE==='1'&&!tape)emit({type:'tape_end',at:Date.now(),reason:storage.tapeReason??'tape_budget_insufficient'});
if(storageLatch)emit({type:'storage_guard',at:Date.now(),reason:storage.reason,storage});
refreshers.push(setInterval(()=>{
  const next=readStorage();
  if(next.researchBlocked&&!storageLatch){storageLatch=true;emit({type:'storage_guard',at:Date.now(),reason:next.reason,storage:next})}
  storage=next;
  if(storage.tapeBlocked)tape?.stop(storage.tapeReason);
},15000));
config.researchAllowed=()=>!storageLatch;
config.record=tape?.record;
config.entryGuard=(key,notional,now,stopRisk)=>storageLatch?'storage_guard':prior.invalid?'audit_invalid':entryGuard(prior.account,risk,key,notional,now,stopRisk);
config.sizingBudget=now=>sizingBudget(prior.account,risk,now);
config.markExposure=(id,mark,now)=>{markExposure(prior.account,id,mark,now);observeEquity(prior.account,risk,now)};
const binancePool=createBinancePool(emit);
const diag=diagnostics();
stops.push(()=>diag.close());
if(env.DASHBOARD!=='0'){
  const server=serveDashboard({host:env.DASHBOARD_HOST??'127.0.0.1',port:Math.floor(num('DASHBOARD_PORT',8787,1,65535)),token:env.DASHBOARD_TOKEN??'',chart:id=>view.chart(id),snapshot:()=>{
    const now=Date.now();return {at:now,mode:config.mode,startBalance:risk.startBalance,account:accountSnapshot(prior.account,risk,now),auditInvalid:prior.invalid+prior.account.invalid,
      symbols:[...liveHunters.values()].map(h=>symbolStatus(h,now)).sort((a,b)=>a.key.localeCompare(b.key)),
      positions:[...prior.open].map(([id,row])=>{const {chart,...position}=row.position;return {key:row.key,position,unresolved:prior.account.open.get(id)?.unresolved??true}}),market:[...marketCoverageReaders].map(([venue,read])=>({...marketScans.get(venue),venue,...read(now)})),view:view.snapshot(),diagnostics:{...diag.snapshot(),binance:binancePool.stats(),retained:{flowWarming:[...liveHunters.values()].filter(h=>!h.flowReady(now)).length,tradeFlowInterruptions:[...liveHunters.values()].reduce((n,h)=>n+h.tradeFlowInterruptions,0),tradeBufferOverflows:[...liveHunters.values()].reduce((n,h)=>n+h.tradeBufferOverflows,0),tradePrints:[...liveHunters.values()].reduce((n,h)=>n+h.trades.length,0),activeContacts:[...liveHunters.values()].reduce((n,h)=>n+h.contacts.size,0),standaloneStudies:[...liveHunters.values()].reduce((n,h)=>n+h.standalone.active.size,0),consumedIds:[...liveHunters.values()].reduce((n,h)=>n+h.used.size,0),auditLevelIds:[...prior.consumed.values()].reduce((n,m)=>n+m.size,0),closedLedgerIds:prior.account.closed.size}},storage:{...storage,latched:storageLatch}};
  },onError:e=>emit({type:'error',key:'dashboard',at:Date.now(),reason:e.message})});
  stops.push(()=>{server.close();server.closeAllConnections()});
}
refreshers.push(setInterval(()=>{const now=Date.now();pruneConsumed(prior,now);emit({type:'account_snapshot',at:now,account:accountSnapshot(prior.account,risk)})},60000));
async function launch(v,recoveryOnly=false){
  const hunters=new Map(),feeds=new Map(),loaded=new Map(),eligibility=new Map(),tickers=new Map(),retryHistory=new Map();
  let scanning=false,reconciling=false,pool=[];
  marketCoverageReaders.set(v,now=>({...coverageSnapshot(pool,eligibility,hunters,now),scanning,reconciling}));
  const idle=h=>!h.pos&&!h.recovery&&!h.pending&&!h.contacts.size&&!h.exitStudies.size&&!h.standalone.active.size;
  function setGate(symbol,e,now=Date.now()){
    eligibility.set(symbol,e);hunters.get(symbol)?.setEligibility(e,now);
  }
  function remove(symbol){
    const h=hunters.get(symbol);if(!h||!idle(h))return false;
    feeds.get(symbol)?.();feeds.delete(symbol);hunters.delete(symbol);loaded.delete(symbol);liveHunters.delete(h.key);
    emit({type:'symbol_removed',venue:v,symbol,at:Date.now()});return true;
  }
  async function load(symbol,recover=false){
    const h=new Hunter(v+':'+symbol,emit,config);
    const rows=[...prior.open.values()].filter(x=>x.key===h.key);
    if(rows.length>1)throw Error('Multiple unmatched positions for '+h.key);
    let candles={};
    if(!recover) candles=await history(v,symbol);
    if(stopping||(!recover&&(storageLatch||!eligibility.get(symbol)?.allowed||Date.now()>=eligibility.get(symbol).until)))return;
    for(const l of prior.consumed.get(h.key)?.values()??[]){if(Date.now()-l.at>=86400000)continue;h.used.add(l.id);h.usedZones.push({side:l.side,p:l.p,at:l.at})}
    if(blockedKeys.has(h.key)||rows.length){h.blocked=true;emit({type:'symbol_quarantined',key:h.key,at:Date.now(),reason:'unmatched_audit_entry'});if(config.recoverPositions&&rows.length===1)h.restorePosition(rows[0].position)}
    config.record?.({kind:'seed',key:h.key,at:Date.now(),used:[...h.used],usedZones:h.usedZones,blocked:h.blocked});
    h.setEligibility(eligibility.get(symbol)??{allowed:false,reason:'recovery_only',until:0});
    h.setLevels(levelsFrom(candles));hunters.set(symbol,h);liveHunters.set(h.key,h);loaded.set(symbol,recover?0:Date.now());
    feeds.set(symbol,v==='binance'?binancePool.add(symbol,h):feed(v,[symbol],new Map([[symbol,h]]),emit));
    emit({type:'symbol_added',venue:v,symbol,at:Date.now()});
  }
  async function scan(){
    if(scanning||stopping||storageLatch||recoveryOnly)return;scanning=true;
    const started=Date.now();let attempted=0,failed=0;
    try{
      const rows=await universeRows(v,min);
      if(stopping)return;
      const next=new Set(rows.map(r=>r.symbol));
      for(const symbol of eligibility.keys())if(!next.has(symbol)){
        setGate(symbol,{allowed:false,reason:'volume_below_floor',until:0});
        eligibility.delete(symbol);tickers.delete(symbol);retryHistory.delete(symbol);
      }
      pool=rows.map(r=>r.symbol);for(const row of rows)tickers.set(row.symbol,row);
      // Probe EVERY 24h-qualified symbol; batches pace REST rather than limit coverage.
      for(let i=0;i<pool.length;i+=4){
        if(stopping||storageLatch)return;
        const results=await probeMarketBatch(pool.slice(i,i+4),tickers,symbol=>activityHistory(v,symbol));
        if(stopping||storageLatch)return;
        for(const row of results){attempted++;failed+=Number(row.failed);setGate(row.symbol,row.eligibility)}
        if(i+4<pool.length)await new Promise(r=>setTimeout(r,500));
      }
    }catch(e){
      for(const symbol of pool)setGate(symbol,{allowed:false,reason:'universe_probe_failed',until:0});
      emit({type:'error',venue:v,at:Date.now(),reason:'scan:'+e.message});
    }finally{
      const now=Date.now(),desired=marketCoverage(pool,eligibility,now);
      marketScans.set(v,{venue:v,at:now,started,volumeFloor:min,avFloor:minAv,poolSize:pool.length,attempted,failed,qualified:desired.length,desired,loaded:desired.filter(s=>hunters.has(s)).length});
      emit({type:'universe',...marketScans.get(v),symbols:[...hunters.keys()]});scanning=false;
    }
  }
  async function reconcile(){
    if(reconciling||stopping)return;reconciling=true;
    try{
      if(config.recoverPositions){
        const needed=[...new Set([...prior.open.values()].filter(p=>p.key.startsWith(v+':')).map(p=>p.key.slice(v.length+1)))];
        for(const symbol of needed){if(stopping)return;if(!hunters.has(symbol))try{await load(symbol,true)}catch(e){emit({type:'error',venue:v,symbol,at:Date.now(),reason:'recovery_load:'+e.message})}}
      }
      const now=Date.now(),desired=recoveryOnly?[]:marketCoverage(pool,eligibility,now),keep=new Set(desired);
      for(const [symbol,h] of hunters)if(!keep.has(symbol)&&idle(h))remove(symbol);
      if(storageLatch||recoveryOnly)return;
      // Separate history loading from screening, so slow history does not delay AV refresh.
      for(const symbol of desired){
        if(stopping||storageLatch)break;
        const e=eligibility.get(symbol);if(!e?.allowed||Date.now()>=e.until)continue;
        if(hunters.has(symbol)||Date.now()<(retryHistory.get(symbol)??0))continue;
        try{await load(symbol)}catch(e){retryHistory.set(symbol,Date.now()+60000);emit({type:'error',venue:v,symbol,at:Date.now(),reason:'history_or_feed:'+e.message})}
        await new Promise(r=>setTimeout(r,1000));
      }
      for(const [symbol,h] of hunters){
        if(stopping||storageLatch)break;
        if(!h.marketAllowed(Date.now())||Date.now()-loaded.get(symbol)<15*60000)continue;
        try{const candles=await history(v,symbol);if(stopping)break;h.setLevels(levelsFrom(candles));loaded.set(symbol,Date.now())}
        catch(e){loaded.set(symbol,Date.now()-14*60000);emit({type:'error',venue:v,symbol,at:Date.now(),reason:'refresh:'+e.message});h.setLevels([])}
      }
    }finally{reconciling=false}
  }
  stops.push(()=>{for(const f of feeds.values())f();feeds.clear()});
  refreshers.push(setInterval(scan,scanMs),setInterval(()=>reconcile().catch(e=>emit({type:'error',venue:v,at:Date.now(),reason:'reconcile:'+e.message})),3000));
  await reconcile();await scan();await reconcile();
}
if(config.recoverPositions&&[...prior.open.values()].some(p=>p.key.startsWith('bybit:')))venues.push('bybit');
for(const v of venues)launch(v,v!=='binance').catch(e=>{emit({type:'error',venue:v,at:Date.now(),reason:e.message});if(!stopping)process.exitCode=1});
async function stop(){if(stopping)return;stopping=true;for(const f of stops)f();for(const t of refreshers)clearInterval(t);binancePool.close();await tape?.close();process.exit(0)}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
