// Paper account guard: realized cash only, no leverage. Open exposures are reserved
// at entry notional plus an estimated round-trip cost; not a mark-to-market account.
export function accountState(){return {open:new Map(),closed:new Set(),realized:0,peak:0,drawdown:0,dayNet:new Map(),invalid:0}}
export function applyAccount(a,e){
  if(e.type==='entry'){
    const p=e.position;
    if(!p?.id||!Number.isFinite(p.entryUsd)||p.entryUsd<=0||a.open.has(p.id)||a.closed.has(p.id)){a.invalid++;return}
    a.open.set(p.id,{key:e.key,notional:p.entryUsd,unresolved:false});
  }else if(e.type==='unresolved'){
    const p=a.open.get(e.position?.id);if(p)p.unresolved=true;
  }else if(e.type==='closed'){
    if(a.closed.has(e.id))return;
    if(!a.open.has(e.id)||!Number.isFinite(e.net)||!Number.isFinite(e.at)){a.invalid++;return}
    a.open.delete(e.id);a.closed.add(e.id);a.realized+=e.net;
    a.peak=Math.max(a.peak,a.realized);a.drawdown=Math.max(a.drawdown,a.peak-a.realized);
    const day=new Date(e.at).toISOString().slice(0,10);
    a.dayNet.set(day,(a.dayNet.get(day)??0)+e.net);
  }
}
export function accountSnapshot(a,c,now=Date.now()){
  const cash=c.startBalance+a.realized,day=new Date(now).toISOString().slice(0,10);
  const reserveRate=1+2*(c.feeBps+c.impactBps)/10000;
  const reserved=[...a.open.values()].reduce((s,p)=>s+p.notional*reserveRate,0);
  return {cash,reserved,available:cash-reserved,open:a.open.size,unresolved:[...a.open.values()].filter(p=>p.unresolved).length,dayNet:a.dayNet.get(day)??0,realized:a.realized,peakRealizedEquity:c.startBalance+a.peak,drawdown:a.drawdown,invalid:a.invalid};
}
export function entryGuard(a,c,key,notional,now=Date.now()){
  const s=accountSnapshot(a,c,now);
  const required=notional*(1+2*(c.feeBps+c.impactBps)/10000);
  if(a.invalid)return 'account_invalid';
  if(s.unresolved)return 'unresolved_account_exposure';
  if(!Number.isFinite(notional)||notional<=0)return 'invalid_notional';
  if([...a.open.values()].some(p=>p.key===key))return 'duplicate_symbol_exposure';
  if(s.open>=c.maxPositions)return 'max_positions';
  if(s.available<required)return 'insufficient_paper_balance';
  if(s.dayNet<=-c.startBalance*c.dailyLossPct/100)return 'daily_realized_loss_limit';
  if(s.peakRealizedEquity-s.cash>=s.peakRealizedEquity*c.drawdownPct/100)return 'realized_drawdown_limit';
  return null;
}
