import {mkdirSync,createWriteStream} from 'node:fs';
import {join} from 'node:path';
import {Hunter,levelsFrom} from './core.mjs';
import {universe,history,feed} from './exchanges.mjs';
import {readAuditState} from './audit.mjs';
const env=process.env;
function num(k,d,min,max){const n=Number(env[k]??d);if(!Number.isFinite(n)||n<min||n>max)throw Error('Invalid '+k);return n}
const config={notional:num('NOTIONAL',100,1,100000),feeBps:num('FEE_BPS',6,0,100),latency:num('LATENCY_MS',150,0,10000),mode:env.MODE??'observe'};
if(!['observe','paper'].includes(config.mode))throw Error('MODE must be observe or paper');
const max=Math.floor(num('MAX_SYMBOLS',12,1,40)),min=num('MIN_VOLUME',10000000,0,1e12);
const venues=[...new Set((env.EXCHANGES??'binance,bybit').split(','))];
if(venues.some(v=>!['binance','bybit'].includes(v)))throw Error('Unknown exchange');
const dir=env.DATA_DIR??'./data';mkdirSync(dir,{recursive:true});
const auditFile=join(dir,'events.ndjson');
const prior=await readAuditState(auditFile);
if(prior.invalid&&config.mode==='paper')throw Error('Audit has '+prior.invalid+' invalid rows; review before paper trading');
const blockedKeys=new Set([...prior.open.values()].map(x=>x.key));
const log=createWriteStream(auditFile,{flags:'a'});
let stopping=false;const stops=[],refreshers=[];
log.on('error',e=>{console.error(e);process.exit(1)});
function emit(e){const line=JSON.stringify(e);if(!log.write(line+'\n')&&log.writableLength>8*1024*1024){console.error('Audit backpressure');process.exit(1)}if(['start','feed_disconnect','error','signal','entry','closed','unresolved'].includes(e.type))console.log(line)}
emit({type:'start',at:Date.now(),config,venues,max,min,priorUnresolved:prior.open.size,invalidAuditRows:prior.invalid});
async function launch(v){
  const symbols=await universe(v,min,max);
  if(!symbols.length)throw Error('No qualifying symbols');
  const hunters=new Map(symbols.map(s=>[s,new Hunter(v+':'+s,emit,config)]));
  for(const h of hunters.values()){
    for(const l of prior.consumed.get(h.key)?.values()??[]){h.used.add(l.id);h.usedZones.push({side:l.side,p:l.p,at:l.at})}
    if(blockedKeys.has(h.key)){h.blocked=true;emit({type:'symbol_quarantined',key:h.key,at:Date.now(),reason:'unmatched_audit_entry'})}
  }
  let busy=false;
  async function refresh(){
    if(busy||stopping)return;busy=true;
    try{for(const [s,h] of hunters){if(stopping)break;try{h.setLevels(levelsFrom(await history(v,s)))}catch(e){emit({type:'error',venue:v,symbol:s,at:Date.now(),reason:e.message});h.setLevels([])}}}finally{busy=false}
  }
  emit({type:'universe',venue:v,symbols,at:Date.now()});
  await refresh();if(stopping)return;
  stops.push(feed(v,symbols,hunters,emit));refreshers.push(setInterval(refresh,15*60000));
}
for(const v of venues)launch(v).catch(e=>{emit({type:'error',venue:v,at:Date.now(),reason:e.message});if(!stopping)process.exitCode=1});
function stop(){if(stopping)return;stopping=true;for(const f of stops)f();for(const t of refreshers)clearInterval(t);log.end(()=>process.exit(0))}
process.on('SIGTERM',stop);process.on('SIGINT',stop);
