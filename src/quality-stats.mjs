// Fixed score cohorts. Keep algorithm versions separate; never backfill missing scores.
export function qualityBand(q){
  if(q?.version!=='quality_v1'||!Number.isFinite(q.score)||q.score<0||q.score>100)return 'unrated';
  return q.score<40?'00–39':q.score<60?'40–59':q.score<75?'60–74':q.score<90?'75–89':'90–100';
}
export function qualityStats(){
  const bands=new Map(),signals=new Map(),entries=new Map(),closed=new Set(),rejected=new Set();
  const group=q=>{
    const k=qualityBand(q);
    if(!bands.has(k))bands.set(k,{signals:0,entries:0,closed:0,wins:0,losses:0,net:0,fees:0,positive:0,negative:0,thresholdRejected:0,contactOutcomes:0});
    return bands.get(k);
  };
  function apply(e){
    if(e.type==='signal'&&e.id&&!signals.has(e.id)){const q=e.evidence?.quality??null;signals.set(e.id,q);group(q).signals++}
    if(e.type==='order_rejected'&&e.reason==='quality_threshold'&&e.id&&!rejected.has(e.id)){rejected.add(e.id);group(signals.get(e.id)??e.quality).thresholdRejected++}
    if(e.type==='entry'&&e.position?.id&&!entries.has(e.position.id)&&!closed.has(e.position.id)){
      const q=e.position.quality??signals.get(e.position.id);entries.set(e.position.id,q??null);group(q).entries++;
    }
    if(e.type==='closed'&&e.id&&entries.has(e.id)&&!closed.has(e.id)&&Number.isFinite(e.net)){
      const g=group(entries.get(e.id));closed.add(e.id);entries.delete(e.id);g.closed++;g.wins+=Number(e.net>0);g.losses+=Number(e.net<0);g.net+=e.net;g.fees+=Number.isFinite(e.fees)?e.fees:0;g.positive+=Math.max(0,e.net);g.negative+=Math.max(0,-e.net);
    }
    // Contact outcomes count separately from modeled closures.
    if(e.type==='contact_outcome'&&e.complete&&signals.has(e.id)){
      const g=group(signals.get(e.id));g.contactOutcomes++;
    }
  }
  return {apply,snapshot(){return Object.fromEntries([...bands].map(([k,g])=>[k,{signals:g.signals,entries:g.entries,closed:g.closed,wins:g.wins,losses:g.losses,net:g.net,fees:g.fees,thresholdRejected:g.thresholdRejected,contactOutcomes:g.contactOutcomes,winRate:g.closed?g.wins/g.closed:null,avgNet:g.closed?g.net/g.closed:null,profitFactor:g.negative?g.positive/g.negative:null}]))}};
}
