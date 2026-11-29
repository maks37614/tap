import {qualityStats} from './quality-stats.mjs';
// Bounded dashboard projection. No mutation of trading state.
export function makeView(limit=200){
  const quality=qualityStats();
  const trades=[],signals=[],events=[],curve=[],charts=new Map(),rejections=Object.create(null),scenarios=Object.create(null),seen=new Set();
  let realized=0,peak=0,closed=0,wins=0,losses=0,fees=0,positive=0,negative=0;
  const push=(a,x,n=limit)=>{a.push(x);if(a.length>n)a.shift()};
  function apply(e){
    quality.apply(e);
    if(e.type==='closed'&&e.id&&Number.isFinite(e.net)&&!seen.has(e.id)){
      seen.add(e.id);realized+=e.net;peak=Math.max(peak,realized);closed++;wins+=Number(e.net>0);losses+=Number(e.net<0);
      fees+=Number.isFinite(e.fees)?e.fees:0;positive+=Math.max(0,e.net);negative+=Math.max(0,-e.net);
      const p=e.position??{},scenario=p.scenario??'unknown',g=scenarios[scenario]??={closed:0,net:0,wins:0};
      g.closed++;g.net+=e.net;g.wins+=Number(e.net>0);
      if(p.chart?.bars?.length){charts.set(e.id,{...p.chart,bars:p.chart.bars.slice(-180),fills:(p.chart.fills??[]).slice(-180)});while(charts.size>limit)charts.delete(charts.keys().next().value)}
      push(trades,{id:e.id,key:e.key,at:e.at,entryAt:p.at,signalAt:p.signalAt,contactAt:p.contactAt,levelPrice:p.levelPrice,quality:p.quality,entryImpulse:p.entryImpulse,impulseTransitions:p.impulseTransitions,hasChart:charts.has(e.id),side:p.side,scenario,tf:p.levelTf,entry:p.entry,stop:p.stop,target:p.target,qty:p.qty,exit:p.qty>0?p.exitUsd/p.qty:null,net:e.net,fees:e.fees,reason:e.reason});
      push(curve,{at:e.at,realized,drawdown:peak-realized},500);
    }
    if(e.type==='signal')push(signals,{id:e.id,key:e.key,at:e.at,price:e.price,level:e.level,evidence:e.evidence});
    if(e.type==='contact_outcome')for(const [r,n] of Object.entries(e.rejectionCounts??{}))if(Number.isFinite(n)&&n>=0)rejections[r]=(rejections[r]??0)+n;
    if(['order_rejected','feed_disconnect','error','unresolved','recovery_resumed','contact_aborted','tape_error','tape_end','symbol_quarantined','storage_guard','post_exit_aborted','trade_flow_interrupted'].includes(e.type))push(events,{type:e.type,key:e.key??e.venue,at:e.at,reason:e.reason,id:e.id??e.order?.id});
  }
  return {apply,chart(id){return charts.get(id)??null},snapshot(){return {trades:trades.slice().reverse(),signals:signals.slice().reverse(),events:events.slice().reverse(),curve:curve.slice(),rejections:{...rejections},scenarios:{...scenarios},qualityBands:quality.snapshot(),stats:{closed,wins,losses,fees,realized,winRate:closed?wins/closed:null,profitFactor:negative?positive/negative:null}}}};
}
export function symbolStatus(h,now=Date.now()){
  const bookAge=h.book?now-h.book.at:null,tradeAge=h.lastTrade?now-h.lastTrade.at:null;
  const price=h.lastTrade?.p??null;
  const nearest=price===null?null:h.levels.reduce((best,l)=>{const distance=(price/l.p-1)*100*(l.side==='LONG'?1:-1);return distance>=0&&(!best||distance<best.distance)?{p:l.p,side:l.side,tf:l.tf,score:l.score,distance}:best},null);
  return {key:h.key,price,bookAge,tradeAge,exchangeBookLag:h.book?h.book.at-h.book.exchangeAt:null,exchangeTradeLag:h.lastTrade?h.lastTrade.at-h.lastTrade.exchangeAt:null,
    eligibility:h.eligibility??null,marketAllowed:h.marketAllowed?.(now)??true,flowWarmUntil:h.flowWarmUntil??0,tradeBufferOverflows:h.tradeBufferOverflows??0,status:h.blocked?'quarantined':h.marketAllowed?.(now)===false?'filtered':h.flowReady?.(now)===false?'warming':h.fresh(now)?'live':h.book?'stale':'waiting',levels:h.levels.length,nearest,contacts:h.contacts.size,exitStudies:h.exitStudies?.size??0,standaloneStudies:h.standalone?.active.size??0,approaches:h.approaches.size,position:h.pos?.id??h.recovery?.id??null};
}
