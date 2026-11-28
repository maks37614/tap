import {createReadStream,existsSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {accountState,applyAccount} from './account.mjs';
export function reduceAudit(state,e,now){
  if(state.account)applyAccount(state.account,e);
  if(e.type==='entry'&&e.position?.id&&!state.open.has(e.position.id))state.open.set(e.position.id,{key:e.key,position:{...e.position}});
  if(e.type==='exit_fill'&&state.open.has(e.id)){
    const row=state.open.get(e.id),p=row.position;
    if(e.key!==row.key||!Number.isFinite(e.fill?.qty)||!Number.isFinite(e.fill?.usd)||!Number.isFinite(e.remaining)||e.fill.qty<0||e.fill.usd<0||e.remaining<0||Math.abs(p.remaining-e.fill.qty-e.remaining)>Math.max(1e-8,p.qty*1e-8)){state.invalid++;return}
    row.position={...p,remaining:e.remaining,exitUsd:p.exitUsd+e.fill.usd,impactUsd:(p.impactUsd??0)+(e.fill.impactUsd??0)};
    if(e.position&&(Math.abs(row.position.exitUsd-e.position.exitUsd)>1e-6||e.position.id!==e.id))state.invalid++;
    else if(e.position?.chart)row.position.chart=e.position.chart;
  }
  if(e.type==='unresolved'&&state.open.has(e.position?.id)){const row=state.open.get(e.position.id);if(e.position.chart)row.position.chart={...e.position.chart,gap:true}}
  if(e.type==='closed'&&e.id)state.open.delete(e.id);
  if((e.type==='contact'||e.type==='level_skipped')&&e.key&&e.level?.id&&Number.isFinite(e.at)&&e.at<=now&&now-e.at<86400000){
    let levels=state.consumed.get(e.key);if(!levels){levels=new Map();state.consumed.set(e.key,levels)}
    levels.set(e.level.id,{...e.level,at:e.at});
  }
}
// Only the last 24h of consumed levels is used for new hunters.
export function pruneConsumed(state,now){
  let removed=0;
  for(const [key,levels] of state.consumed){
    for(const [id,l] of levels)if(now-l.at>=86400000){levels.delete(id);removed++}
    if(!levels.size)state.consumed.delete(key);
  }
  return removed;
}
export async function readAuditState(file,now=Date.now(),onEvent=()=>{}){
  const state={open:new Map(),consumed:new Map(),invalid:0,account:accountState()};
  if(!existsSync(file))return state;
  for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
    if(!line.trim())continue;
    let e;try{e=JSON.parse(line)}catch{state.invalid++;continue}
    if(!e||typeof e.type!=='string'){state.invalid++;continue}
    const wasOpen=e.type==='closed'&&state.open.has(e.id);
    reduceAudit(state,e,now);
    if(e.type!=='closed'||wasOpen)onEvent(e);
  }
  for(const p of state.account.open.values())p.unresolved=true;
  return state;
}
