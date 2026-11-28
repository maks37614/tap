import {mkdirSync,createWriteStream} from 'node:fs';
import {join} from 'node:path';
import {Hunter,levelsFrom} from './core.mjs';
import {universe,history,feed,activityHistory} from './exchanges.mjs';
import {readAuditState,reduceAudit} from './audit.mjs';
import {minuteActivity,probeBatch,rankActivity} from './activity.mjs';
import {entryGuard,accountSnapshot} from './account.mjs';
import {createTape} from './tape.mjs';
const env=process.env;
function num(k,d,min,max){const n=Number(env[k]??d);if(!Number.isFinite(n)||n<min||n>max)throw Error('Invalid '+k);return n}
const config={notional:num('NOTIONAL',100,1,100000),feeBps:num('FEE_BPS',6,0,100),latency:num('LATENCY_MS',150,0,10000),impactBps:num('IMPACT_BPS',3,0,100),mode:env.MODE??'observe'};
const risk={startBalance:num('START_BALANCE',1000,1,1e9),maxPositions:Math.floor(num('MAX_POSITIONS',3,1,100)),dailyLossPct:num('DAILY_LOSS_PCT',2,0.1,100),drawdownPct:num('DRAWDOWN_PCT',5,0.1,100),feeBps:config.feeBps,impactBps:config.impactBps};
if(!['observe','paper'].includes(config.mode))throw Error('MODE must be observe or paper');
const max=Math.floor(num('MAX_SYMBOLS',12,1,40)),min=num('MIN_VOLUME',10000000,0,1e12);
const scanMs=num('SCAN_SECONDS',120,60,3600)*1000;
const probeCount=Math.floor(num('ACTIVITY_PROBES',30,1,100)),minAv=num('MIN_AV1M',0,0,1e10);
const venues=[...new Set((env.EXCHANGES??'binance,bybit').split(','))];
if(venues.some(v=>!['binance','bybit'].includes(v)))throw Error('Unknown exchange');
const dir=env.DATA_DIR??'./data';mkdirSync(dir,{recursive:true});
const auditFile=join(dir,'events.ndjson');
const prior=await readAuditState(auditFile);
if((prior.invalid||prior.account.invalid)&&config.mode==='paper')throw Error('Audit/account invalid; review before paper trading');
const blockedKeys=new Set([...prior.open.values()].map(x=>x.key));
const log=createWriteStream(auditFile,{flags:'a'});
let stopping=false;const stops=[],refreshers=[];
log.on('error',e=>{console.error(e);process.exit(1)});
function emit(e){reduceAudit(prior,e,Date.now());if(e.type==='unresolved'&&e.key)blockedKeys.add(e.key);const line=JSON.stringify(e);if(!log.write(line+'\n')&&log.writableLength>8*1024*1024){console.error('Audit backpressure');process.exit(1)}if(['start','feed_disconnect','error','signal','entry','closed','unresolved'].includes(e.type))console.log(line)}
emit({type:'start',at:Date.now(),config,risk,venues,max,min,priorUnresolved:prior.open.size,invalidAuditRows:prior.invalid,account:accountSnapshot(prior.account,risk)});
const tape=env.RECORD_TAPE==='1'?createTape(dir,num('TAPE_MAX_MB',256,1,4096)*1024*1024,{config:{...config},risk,observeReplayOnly:true},emit):null;
config.record=tape?.record;
config.entryGuard=(key,notional,now)=>entryGuard(prior.account,risk,key,notional,now);
refreshers.push(setInterval(()=>emit({type:'account_snapshot',at:Date.now(),account:accountSnapshot(prior.account,risk)}),60000));
async function launch(v){
  const hunters=new Map(),feeds=new Map(),loaded=new Map(),activityCache=new Map();let cursor=0;
  let busy=false;
  const idle=h=>!h.pos&&!h.pending&&!h.contacts.size&&!h.approaches.size;
  function remove(symbol){
    const h=hunters.get(symbol);if(!h||!idle(h))return false;
    feeds.get(symbol)?.();feeds.delete(symbol);hunters.delete(symbol);loaded.delete(symbol);
    emit({type:'symbol_removed',venue:v,symbol,at:Date.now()});return true;
  }
  async function load(symbol){
    const h=new Hunter(v+':'+symbol,emit,config);
    const candles=await history(v,symbol);
    if(stopping)return;
    for(const l of prior.consumed.get(h.key)?.values()??[]){if(Date.now()-l.at>=86400000)continue;h.used.add(l.id);h.usedZones.push({side:l.side,p:l.p,at:l.at})}
    if(blockedKeys.has(h.key)||[...prior.open.values()].some(x=>x.key===h.key)){h.blocked=true;emit({type:'symbol_quarantined',key:h.key,at:Date.now(),reason:'unmatched_audit_entry'})}
    config.record?.({kind:'seed',key:h.key,at:Date.now(),used:[...h.used],usedZones:h.usedZones,blocked:h.blocked});
    h.setLevels(levelsFrom(candles));hunters.set(symbol,h);loaded.set(symbol,Date.now());
    feeds.set(symbol,feed(v,[symbol],new Map([[symbol,h]]),emit));
    emit({type:'symbol_added',venue:v,symbol,at:Date.now()});
  }
  async function scan(){
    if(busy||stopping)return;busy=true;
    try{
      const pool=await universe(v,min,10000);
      if(stopping)return;
      const batch=probeBatch(pool,cursor,probeCount);cursor=batch.cursor;
      // Include currently monitored instruments; rate limit requests and never interrupt their feeds.
      for(const symbol of [...new Set([...hunters.keys(),...batch.symbols])]){
        if(stopping)return;
        try{const a=minuteActivity(await activityHistory(v,symbol));if(a)activityCache.set(symbol,a);else activityCache.delete(symbol)}
        catch(e){emit({type:'activity_probe_error',venue:v,symbol,at:Date.now(),reason:e.message})}
        await new Promise(r=>setTimeout(r,100));
      }
      const now=Date.now(),valid=new Set(pool);
      for(const [symbol,a] of activityCache)if(!valid.has(symbol)||now-a.at>300000)activityCache.delete(symbol);
      const ranking=rankActivity(pool,activityCache,now,minAv).filter(x=>x.score!==-1);
      // If no activity data is available, allow unmeasured candidates only with no hard AV threshold.
      const candidates=ranking.filter(x=>x.activity||minAv===0).slice(0,max+Math.max(2,Math.ceil(max*0.25))).map(x=>x.symbol);
      const desired=candidates.slice(0,max),keep=new Set(candidates);
      let removed=0;
      for(const [symbol,h] of hunters){
        if(!keep.has(symbol)&&idle(h)&&removed<2&&remove(symbol))removed++;
      }
      // Hysteresis avoids churning around the rank boundary. Retain busy instruments.
      for(const symbol of desired){
        if(stopping)break;if(hunters.has(symbol)||hunters.size>=max)continue;
        try{await load(symbol)}catch(e){emit({type:'error',venue:v,symbol,at:Date.now(),reason:'history_or_feed:'+e.message})}
      }
      for(const [symbol,h] of hunters){
        if(stopping)break;if(Date.now()-loaded.get(symbol)<15*60000)continue;
        try{const candles=await history(v,symbol);if(stopping)break;h.setLevels(levelsFrom(candles));loaded.set(symbol,Date.now())}
        catch(e){emit({type:'error',venue:v,symbol,at:Date.now(),reason:'refresh:'+e.message});h.setLevels([])}
      }
      emit({type:'universe',venue:v,symbols:[...hunters.keys()],desired,activity:ranking.slice(0,max+10),probeCount:batch.symbols.length,poolSize:pool.length,at:Date.now()});
    }catch(e){emit({type:'error',venue:v,at:Date.now(),reason:'scan:'+e.message})}
    finally{busy=false}
  }
  stops.push(()=>{for(const f of feeds.values())f();feeds.clear()});
  refreshers.push(setInterval(scan,scanMs));await scan();
}
for(const v of venues)launch(v).catch(e=>{emit({type:'error',venue:v,at:Date.now(),reason:e.message});if(!stopping)process.exitCode=1});
async function stop(){if(stopping)return;stopping=true;for(const f of stops)f();for(const t of refreshers)clearInterval(t);await tape?.close();log.end(()=>process.exit(0))}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
