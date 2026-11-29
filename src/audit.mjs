import {createReadStream,existsSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {accountState,applyAccount} from './account.mjs';
export function reduceAudit(state,e,now){
  const account=state.account,invalid=()=>{state.invalid++;return false};
  const row=state.open.get(e.id??e.position?.id);
  if(e.type==='entry'){
    const p=e.position;
    if(!p?.id||state.open.has(p.id)||account?.closed.has(p.id))return invalid();
    if(account&&(!e.key||!['LONG','SHORT'].includes(p.side)||![p.qty,p.remaining,p.entryUsd,p.exitUsd,p.entry,p.stop,p.at].every(Number.isFinite)||p.qty<=0||p.remaining!==p.qty||p.entryUsd<=0||p.exitUsd!==0||p.entry<=0||p.stop<=0))return invalid();
    state.open.set(p.id,{key:e.key,position:{...p}});
  }
  if(e.type==='exit_fill'){
    if(!row)return invalid();
    const p=row.position,impact=e.fill?.impactUsd??0;
    if(e.key!==row.key||![e.fill?.qty,e.fill?.usd,e.remaining,impact].every(Number.isFinite)||e.fill.qty<0||e.fill.usd<0||impact<0||e.remaining<0||(e.fill.qty===0&&e.fill.usd!==0)||Math.abs(p.remaining-e.fill.qty-e.remaining)>Math.max(1e-8,p.qty*1e-8))return invalid();
    const next={...p,remaining:e.remaining,exitUsd:p.exitUsd+e.fill.usd,impactUsd:(p.impactUsd??0)+impact};
    if(!Number.isFinite(next.exitUsd)||!Number.isFinite(next.impactUsd))return invalid();
    if(e.position&&(!Number.isFinite(e.position.exitUsd)||Math.abs(next.exitUsd-e.position.exitUsd)>1e-6||e.position.id!==e.id||e.position.remaining!==undefined&&(!Number.isFinite(e.position.remaining)||Math.abs(next.remaining-e.position.remaining)>Math.max(1e-8,p.qty*1e-8))))return invalid();
    const ledger=e.position?.exitLiquidity;
    if(p.exitLiquidity&&!ledger)return invalid();
    if(ledger){
      if(ledger.version!==1||!Number.isFinite(ledger.exchangeAt)||!Array.isArray(ledger.debits)||ledger.debits.some(x=>!Array.isArray(x)||x.length!==2||!x.every(Number.isFinite)||x[0]<=0||x[1]<=0)||new Set(ledger.debits.map(x=>x[0])).size!==ledger.debits.length)return invalid();
      if(p.exitLiquidity&&ledger.exchangeAt<p.exitLiquidity.exchangeAt||p.exitLiquidity&&ledger.exchangeAt===p.exitLiquidity.exchangeAt&&e.fill.qty>0)return invalid();
      if(e.fill.qty>0&&(!Array.isArray(e.fill.levels)||e.fill.levels.some(x=>!Array.isArray(x)||x.length!==2||!x.every(Number.isFinite)||x[0]<=0||x[1]<=0)||Math.abs(e.fill.levels.reduce((n,x)=>n+x[1],0)-e.fill.qty)>Math.max(1e-8,p.qty*1e-8)||e.fill.exchangeAt!==ledger.exchangeAt))return invalid();
      const debits=new Map(ledger.debits);
      if(e.fill.qty>0&&e.fill.levels.some(([price,qty])=>(debits.get(price)??0)+1e-9<qty))return invalid();
      next.exitLiquidity={version:1,exchangeAt:ledger.exchangeAt,debits:ledger.debits.map(x=>[...x])};
    }
    if(e.position?.exitLiquidityStats)next.exitLiquidityStats={...e.position.exitLiquidityStats};
    if(e.position?.exitDecision)next.exitDecision={...e.position.exitDecision};
    if(e.position?.exitExecution)next.exitExecution={...e.position.exitExecution};
    if(e.position?.chart)next.chart=e.position.chart;
    row.position=next;
  }
  if(e.type==='unresolved'&&row){if(e.position.chart)row.position.chart={...e.position.chart,gap:true}}
  if(e.type==='closed'){
    if(account?.closed.has(e.id))return false;
    if(!row)return invalid();
    if(account){
      const p=row.position,expectedGross=(p.exitUsd-p.entryUsd)*(p.side==='LONG'?1:-1);
      if(e.key!==row.key||![e.net,e.gross,e.fees,e.at].every(Number.isFinite)||!Number.isFinite(new Date(e.at).getTime())||e.fees<0||p.remaining>p.qty*1e-9||Math.abs(e.gross-expectedGross)>1e-6||Math.abs(e.net-(e.gross-e.fees))>1e-6)return invalid();
      if(Number.isFinite(p.feeBps)&&Math.abs(e.fees-(p.entryUsd+p.exitUsd)*p.feeBps/10000)>1e-6)return invalid();
    }
    state.open.delete(e.id);
  }
  if(account)applyAccount(account,e);
  if((e.type==='contact'||e.type==='level_skipped')&&e.key&&e.level?.id&&Number.isFinite(e.at)&&e.at<=now&&now-e.at<86400000){
    let levels=state.consumed.get(e.key);if(!levels){levels=new Map();state.consumed.set(e.key,levels)}
    levels.set(e.level.id,{...e.level,at:e.at});
  }
  return true;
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
    if(reduceAudit(state,e,now))onEvent(e);
  }
  for(const p of state.account.open.values())p.unresolved=true;
  return state;
}
