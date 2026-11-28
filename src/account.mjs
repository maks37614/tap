// Paper account: realized ledger plus ephemeral executable liquidation marks.
// Restart cannot reconstruct missing market history.
export function accountState(){return {open:new Map(),closed:new Set(),realized:0,peak:0,drawdown:0,dayNet:new Map(),invalid:0,peakMarkedEquity:null,markedDrawdown:0}}
export function applyAccount(a,e){
  if(e.type==='entry'){
    const p=e.position;
    if(!p?.id||!Number.isFinite(p.entryUsd)||p.entryUsd<=0||a.open.has(p.id)||a.closed.has(p.id)){a.invalid++;return}
    a.open.set(p.id,{key:e.key,notional:p.entryUsd,unresolved:false,stopLossUsd:p.stopRisk?.available&&Number.isFinite(p.stopRisk.estimatedLossUsd)?Math.max(0,p.stopRisk.estimatedLossUsd):null,mark:null});
  }else if(e.type==='unresolved'){
    const p=a.open.get(e.position?.id);if(p){p.unresolved=true;p.mark=null;}
  }else if(e.type==='exit_fill'){
    const p=a.open.get(e.id);if(p)p.mark=null;
  }else if(e.type==='closed'){
    if(a.closed.has(e.id))return;
    if(!a.open.has(e.id)||!Number.isFinite(e.net)||!Number.isFinite(e.at)||!Number.isFinite(new Date(e.at).getTime())){a.invalid++;return}
    a.open.delete(e.id);a.closed.add(e.id);a.realized+=e.net;
    a.peak=Math.max(a.peak,a.realized);a.drawdown=Math.max(a.drawdown,a.peak-a.realized);
    const day=new Date(e.at).toISOString().slice(0,10);
    a.dayNet.set(day,(a.dayNet.get(day)??0)+e.net);
  }
}
export function markExposure(a,id,mark,at){
  const p=a.open.get(id);if(!p)return;
  p.mark=Number.isFinite(mark?.netUsd)&&Number.isFinite(at)?{netUsd:mark.netUsd,at}:null;
}
export function exposureSnapshot(a,c,now=Date.now()){
  let marked=0,unknown=0,openNet=0,openLoss=0,estimatedStopUsd=0,unknownStop=0;
  for(const p of a.open.values()){
    const m=p.mark;
    if(!p.unresolved&&m&&now>=m.at&&now-m.at<=1000){marked++;openNet+=m.netUsd;openLoss+=Math.max(0,-m.netUsd)}else unknown++;
    if(Number.isFinite(p.stopLossUsd))estimatedStopUsd+=p.stopLossUsd;else unknownStop++;
  }
  const equity=unknown?null:c.startBalance+a.realized+openNet;
  return {marked,unknown,openNet:unknown?null:openNet,knownOpenNet:openNet,knownOpenLoss:openLoss,equity,estimatedStopUsd:unknownStop?null:estimatedStopUsd,unknownStop,peakMarkedEquity:a.peakMarkedEquity,markedDrawdown:a.markedDrawdown};
}
export function observeEquity(a,c,now){
  const s=exposureSnapshot(a,c,now);
  if(s.equity!==null){
    a.peakMarkedEquity=Math.max(a.peakMarkedEquity??c.startBalance,c.startBalance+a.peak,s.equity);
    a.markedDrawdown=Math.max(a.markedDrawdown,a.peakMarkedEquity-s.equity);
  }
}
export function accountSnapshot(a,c,now=Date.now()){
  const cash=c.startBalance+a.realized,day=new Date(now).toISOString().slice(0,10);
  const reserveRate=1+2*(c.feeBps+c.impactBps)/10000;
  const reserved=[...a.open.values()].reduce((s,p)=>s+p.notional*reserveRate,0);
  return {cash,reserved,available:cash-reserved,exposure:exposureSnapshot(a,c,now),open:a.open.size,unresolved:[...a.open.values()].filter(p=>p.unresolved).length,dayNet:a.dayNet.get(day)??0,realized:a.realized,peakRealizedEquity:c.startBalance+a.peak,drawdown:a.drawdown,invalid:a.invalid};
}
export function entryGuard(a,c,key,notional,now=Date.now(),stopRisk=null){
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
  if(c.openRiskGuard){
    const x=s.exposure;
    if(x.unknown)return 'open_mark_unavailable';
    if(s.dayNet-x.knownOpenLoss<=-c.startBalance*c.dailyLossPct/100)return 'daily_loss_with_open_exposure';
    const peak=Math.max(x.peakMarkedEquity??c.startBalance,s.peakRealizedEquity,x.equity);
    if(peak-x.equity>=peak*c.drawdownPct/100)return 'marked_drawdown_limit';
    if(s.available-x.knownOpenLoss<required)return 'insufficient_marked_balance';
  }
  if((c.maxPortfolioStopPct??0)>0){
    const x=s.exposure;
    if(x.unknownStop||!stopRisk?.available||!Number.isFinite(stopRisk.estimatedLossUsd))return 'portfolio_stop_risk_unknown';
    if(x.estimatedStopUsd+Math.max(0,stopRisk.estimatedLossUsd)>Math.max(0,s.cash)*c.maxPortfolioStopPct/100)return 'portfolio_stop_budget';
  }
  return null;
}

// Budget available at the actual entry event; unrealized gains never enlarge it.
export function sizingBudget(a,c,now=Date.now()){
  const s=accountSnapshot(a,c,now),x=s.exposure;
  if(a.invalid||s.unresolved||x.unknown||!(c.positionRiskPct>0))return null;
  const capital=Math.max(0,s.cash-x.knownOpenLoss);
  const reserveRate=1+2*(c.feeBps+c.impactBps)/10000;
  let lossUsd=capital*c.positionRiskPct/100;
  lossUsd=Math.min(lossUsd,c.startBalance*c.dailyLossPct/100+s.dayNet-x.knownOpenLoss);
  if((c.maxPortfolioStopPct??0)>0){
    if(x.unknownStop)return null;
    lossUsd=Math.min(lossUsd,s.cash*c.maxPortfolioStopPct/100-x.estimatedStopUsd);
  }
  const notionalUsd=Math.max(0,(s.available-x.knownOpenLoss)/reserveRate);
  return {lossUsd:Math.max(0,lossUsd),notionalUsd,capital};
}
