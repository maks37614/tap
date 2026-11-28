import {createReadStream,existsSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {accountState,applyAccount} from './account.mjs';
export function reduceAudit(state,e,now){
  if(state.account)applyAccount(state.account,e);
  if(e.type==='entry'&&e.position?.id)state.open.set(e.position.id,{key:e.key,position:e.position});
  if(e.type==='closed'&&e.id)state.open.delete(e.id);
  if((e.type==='contact'||e.type==='level_skipped')&&e.key&&e.level?.id&&Number.isFinite(e.at)&&e.at<=now&&now-e.at<86400000){
    let levels=state.consumed.get(e.key);if(!levels){levels=new Map();state.consumed.set(e.key,levels)}
    levels.set(e.level.id,{...e.level,at:e.at});
  }
}
export async function readAuditState(file,now=Date.now()){
  const state={open:new Map(),consumed:new Map(),invalid:0,account:accountState()};
  if(!existsSync(file))return state;
  for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
    if(!line.trim())continue;
    let e;try{e=JSON.parse(line)}catch{state.invalid++;continue}
    if(!e||typeof e.type!=='string'){state.invalid++;continue}
    reduceAudit(state,e,now);
  }
  for(const p of state.account.open.values())p.unresolved=true;
  return state;
}
