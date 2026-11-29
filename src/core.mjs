import {randomUUID} from 'node:crypto';
export const pct=(p,q)=>(p/q-1)*100;
const median=a=>{const s=[...a].sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:0};
export const frames={'5m':5,'15m':15,'1h':60,'4h':240,'1d':1440};
function closedRows(rows,mins,now){
  return [...new Map(rows.filter(x=>[x.t,x.h,x.l,x.c].every(Number.isFinite)&&x.t+mins*60000<=now&&x.l>0&&x.h>=x.l&&x.c>=x.l&&x.c<=x.h).map(x=>[x.t,x])).values()].sort((a,b)=>a.t-b.t);
}
const sessions=[{name:'London',tz:'Europe/London',start:480,end:990},{name:'NewYork',tz:'America/New_York',start:570,end:960}].map(x=>({...x,fmt:new Intl.DateTimeFormat('en-CA',{timeZone:x.tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})}));
export function sessionLevels(rows,now=Date.now()){
  const c=closedRows(rows,5,now),out=[];
  for(const session of sessions){
    const groups=new Map();
    for(const x of c){
      const p=Object.fromEntries(session.fmt.formatToParts(x.t).map(x=>[x.type,x.value]));
      const m=+p.hour*60 + +p.minute;
      if(m<session.start||m>=session.end)continue;
      const date=p.year+'-'+p.month+'-'+p.day;
      if(!groups.has(date))groups.set(date,[]);
      groups.get(date).push({...x,m});
    }
    for(const [date,g] of groups){
      if(g.length!==(session.end-session.start)/5||g.some((x,i)=>x.m!==session.start+5*i))continue;
      const end=g.at(-1).t+300000;
      if(end>now||now-end>3*86400000)continue;
      const hi=Math.max(...g.map(x=>x.h)),lo=Math.min(...g.map(x=>x.l));
      for(const side of ['LONG','SHORT']){
        const long=side==='LONG',p=long?lo:hi;
        const after=c.filter(x=>x.t>=end);
        if(after.some(x=>long?x.c<p*0.997:x.c>p*1.003))continue;
        let touches=0,inside=false,lastTouch=null;
        for(const x of after){
          const near=long?x.l<=p*1.0008:x.h>=p*0.9992;
          if(near&&!inside&&(lastTouch===null||x.t-lastTouch>=600000)){touches++;lastTouch=x.t}
          inside=near;
        }
        const reaction=Math.abs(pct(hi,lo));
        const score=Math.max(0,Math.min(100,65+Math.min(10,reaction*2)-touches*5));
        if(score>=40)out.push({id:'session:'+session.name+':'+date+':'+side,tf:'session',session:session.name,side,p,score,touches,reaction,created:g[0].t,confirmed:end,lastTouch});
      }
    }
  }
  return out;
}
// A finer time frame can invalidate a seemingly intact higher-time-frame level.
// Partial history is explicitly marked; never infer zero touches from missing candles.
export function reviewHistory(level,rows,now,step=300000,start=level.confirmed){
  const end=Math.floor(now/step)*step;
  if(!Number.isFinite(start)||start>end||start%step!==0)return {coverage:'unknown',touches:0,actualTouches:0,broken:false,lastTouch:null,lastActualTouch:null};
  const c=rows.filter(x=>x.t>=start&&x.t<end),long=level.side==='LONG';
  const complete=start===end||c.length===(end-start)/step&&c.every((x,i)=>x.t===start+i*step);
  let touches=0,actualTouches=0,inside=false,actualInside=false,lastTouch=null,lastActualTouch=null,previous=null,broken=false;
  for(const x of c){
    if(previous!==null&&x.t!==previous+step){inside=false;actualInside=false}
    previous=x.t;
    const d=pct(long?x.l:x.h,level.p)*(long?1:-1);
    if(d<-.25){broken=true;break}
    const near=d<=.08,actual=d<=0;
    if(near&&!inside&&(lastTouch===null||x.t-lastTouch>=2*step)){touches++;lastTouch=x.t}
    if(actual&&!actualInside&&(lastActualTouch===null||x.t-lastActualTouch>=2*step)){actualTouches++;lastActualTouch=x.t}
    inside=near;actualInside=actual;
  }
  return {coverage:complete?'complete':c.length?'partial':'unknown',touches,actualTouches,broken,lastTouch,lastActualTouch};
}
export function reviewLevel(level,rows,now){return reviewHistory(level,rows,now)}
// Round prices are contextual confluence, not standalone confirmed levels.
export function roundPriceEvidence(p){
  if(!Number.isFinite(p)||p<=0)return null;
  const magnitude=10**Math.floor(Math.log10(p));
  const step=magnitude/10,nearest=Math.round(p/step)*step;
  const distance=Math.abs(pct(nearest,p));
  return {price:Number(nearest.toPrecision(12)),step,distancePct:distance,near:distance<=.08};
}
export function levelsFrom(candles,now=Date.now()){
  const out=[];
  for(const [tf,rows] of Object.entries(candles)){
    const mins=frames[tf]; if(!mins)continue;
    const c=closedRows(rows,mins,now);
    for(let i=2;i<c.length-3;i++){
      const x=c[i], adjacent=[...c.slice(i-2,i),...c.slice(i+1,i+3)];
      if(c.slice(i-2,i+4).some((y,j,a)=>j&&y.t-a[j-1].t!==mins*60000))continue;
      for(const side of ['LONG','SHORT']){
        const long=side==='LONG', p=long?x.l:x.h;
        if(!adjacent.every(y=>long?y.l>p:y.h<p))continue;
        const reaction=long?pct(Math.max(...c.slice(i+1,i+4).map(y=>y.h)),p):-pct(Math.min(...c.slice(i+1,i+4).map(y=>y.l)),p);
        if(reaction<0.3)continue;
        const native=reviewHistory({p,side},c,now,mins*60000,x.t+mins*60000);
        if(native.broken)continue;
        let touches=0,lastTouch=-Infinity,inside=false,broken=false;
        for(const y of c.slice(i+4)){
          if(long?y.c<p*0.997:y.c>p*1.003){broken=true;break}
          const near=long?y.l<=p*1.0008:y.h>=p*0.9992;
          if(near&&!inside&&y.t-lastTouch>=mins*120000){touches++;lastTouch=y.t}
          inside=near;
        }
        if(broken)continue;
        const age=(now-x.t)/(mins*60000);
        const score=Math.max(0,Math.min(100,({5:25,15:35,60:55,240:70,1440:80}[mins])+Math.min(15,reaction*4)-Math.min(20,touches*5)-Math.min(12,age/35)));
        // Local 5m pivots can corroborate an admitted strong level without becoming standalone entries.
        if(score>=40||tf==='5m'&&reaction>=0.6&&native.actualTouches===0&&native.coverage==='complete')out.push({id:tf+':'+x.t+':'+side,tf,side,p,score,touches,reaction,created:x.t,confirmed:c[i+3].t+mins*60000,lastTouch:Number.isFinite(lastTouch)?lastTouch:null,nativeReview:native,confluenceOnly:score<40});
      }
    }
  }
  out.push(...sessionLevels(candles['5m']??[],now));
  const fine=closedRows(candles['5m']??[],5,now);
  const reviewed=out.flatMap(l=>{
    const review=reviewLevel(l,fine,now);
    const native=l.nativeReview??review;
    const actualTouches=Math.max(native.actualTouches??0,review.actualTouches??0);
    const freshness=actualTouches>0?'retested':review.coverage==='complete'&&native.coverage==='complete'?'fresh_observed':'uncertain';
    if(review.broken)return [];
    const touches=Math.max(l.touches,review.touches);
    const score=Math.max(0,l.score-Math.min(20,Math.max(0,touches-l.touches)*5));
    if(score<40&&!l.confluenceOnly)return [];
    return [{...l,touches,score,actualTouches,freshness,historyReview:review,lastTouch:Math.max(l.lastTouch??-Infinity,review.lastTouch??-Infinity)===-Infinity?null:Math.max(l.lastTouch??-Infinity,review.lastTouch??-Infinity)}];
  });
  const result=[];
  for(const l of reviewed.sort((a,b)=>b.score-a.score)){
    const existing=result.find(x=>x.side===l.side&&Math.abs(pct(l.p,x.p))<0.12);
    if(existing){if(!existing.sources.some(x=>x.tf===l.tf&&x.session===l.session))existing.sources.push({tf:l.tf,session:l.session,p:l.p,id:l.id})}
    else if(!l.confluenceOnly)result.push({...l,sources:[{tf:l.tf,session:l.session,p:l.p,id:l.id}]});
  }
  return result.map(l=>({...l,round:roundPriceEvidence(l.p),score:Math.min(100,l.score+Math.min(10,(l.sources.length-1)*3))})).sort((a,b)=>b.score-a.score);
}
// Public USD-M filters; do not substitute display precision for tick/lot steps.
export function binanceRules(symbol){
  const fs=symbol?.filters;if(!Array.isArray(fs))return null;
  const p=fs.find(f=>f.filterType==='PRICE_FILTER'),m=fs.find(f=>f.filterType==='MARKET_LOT_SIZE'),n=fs.find(f=>f.filterType==='MIN_NOTIONAL');
  if(!p||!m||!n)return null;
  if([p.minPrice,p.maxPrice,p.tickSize,m.minQty,m.maxQty,m.stepSize,n.notional].some(x=>x===null||x===undefined||typeof x==='boolean'||typeof x==='string'&&!x.trim()))return null;
  const r={minPrice:+p.minPrice,maxPrice:+p.maxPrice,tickSize:+p.tickSize,minQty:+m.minQty,maxQty:+m.maxQty,stepSize:+m.stepSize,minNotional:+n.notional};
  return validRules(r)?r:null;
}
export function validRules(r){
  return !!r&&['minPrice','maxPrice','tickSize','minQty','maxQty','stepSize','minNotional'].every(k=>Number.isFinite(r[k])&&r[k]>=0)&&r.tickSize>0&&r.stepSize>0&&r.maxQty>=r.minQty&&r.maxQty>0&&(!r.maxPrice||r.maxPrice>=r.minPrice);
}
// Grid offset follows exchange minPrice/minQty; tolerance only for binary representation.
export function gridRound(value,step,offset,up=false){
  if(![value,step,offset].every(Number.isFinite)||step<=0)return NaN;
  const units=(value-offset)/step;
  if(!Number.isFinite(units)||Math.abs(units)>Number.MAX_SAFE_INTEGER/4)return NaN;
  const tolerance=Math.min(1e-7,8*Number.EPSILON*Math.max(1,Math.abs(units)));
  return Number((offset+(up?Math.ceil(units-tolerance):Math.floor(units+tolerance))*step).toPrecision(15));
}
export function marketQuantity(q,r){
  if(!validRules(r)||!Number.isFinite(q)||q<r.minQty)return null;
  const rounded=gridRound(Math.min(q,r.maxQty),r.stepSize,r.minQty);
  return rounded>0&&rounded>=r.minQty&&rounded<=r.maxQty&&rounded<=q+Math.abs(q)*1e-12?rounded:null;
}
export function gridPlan(stop,targetPrice,side,r){
  if(!validRules(r)||!['LONG','SHORT'].includes(side)||![stop,targetPrice].every(Number.isFinite))return null;
  // Round stop toward entry (do not widen risk); target toward entry (do not invent room).
  const long=side==='LONG',s=gridRound(stop,r.tickSize,r.minPrice,long),t=gridRound(targetPrice,r.tickSize,r.minPrice,!long);
  const valid=p=>Number.isFinite(p)&&p>0&&p>=r.minPrice&&(!r.maxPrice||p<=r.maxPrice);
  return valid(s)&&valid(t)?{stop:s,targetPrice:t}:null;
}
export function normalizeBook(bids,asks,at,exchangeAt){
  const clean=(rows,sign)=>rows.map(([p,q])=>[Number(p),Number(q)]).filter(([p,q])=>Number.isFinite(p)&&Number.isFinite(q)&&p>0&&q>0).sort((a,b)=>sign*(a[0]-b[0]));
  const b=clean(bids,-1),a=clean(asks,1);
  if(!Number.isFinite(at)||!Number.isFinite(exchangeAt)||!b.length||!a.length||b[0][0]>=a[0][0])return null;
  return {bids:b,asks:a,at,exchangeAt,mid:(b[0][0]+a[0][0])/2,spread:pct(a[0][0],b[0][0])};
}
export function sweep(book,side,quantity){
  if(!book||!Number.isFinite(quantity)||quantity<=0)return {qty:0,usd:0,avg:null};
  let qty=0,usd=0;const levels=[];
  for(const [p,q] of (side==='BUY'?book.asks:book.bids)){
    const take=Math.min(q,quantity-qty);qty+=take;usd+=take*p;if(take>0)levels.push([p,take]);if(quantity-qty<quantity*1e-9)break;
  }
  return {qty,usd,avg:qty?usd/qty:null,levels,bookAt:book.at,exchangeAt:book.exchangeAt};
}
// Counterfactual debit of previously used displayed quantities. Only newer
// snapshots can replenish availability; disappearance outside depth is unknown.
export function exitLiquiditySweep(book,side,quantity,ledger=null){
  const rows=book?.[side==='BUY'?'asks':'bids']??[];
  const previous=ledger??{version:1,exchangeAt:null,debits:[]};
  if(!rows.length||!Number.isFinite(book?.exchangeAt)||previous.exchangeAt!==null&&book.exchangeAt<=previous.exchangeAt)
    return {fill:{qty:0,usd:0,avg:null,levels:[],bookAt:book?.at,exchangeAt:book?.exchangeAt},ledger:previous,withheldQty:0,reason:'no_new_depth'};
  const lo=Math.min(rows[0][0],rows.at(-1)[0]),hi=Math.max(rows[0][0],rows.at(-1)[0]),visible=new Map(rows);
  const debits=new Map(previous.debits);
  // Shrink debits only on observed reduction at a price within published coverage.
  // A later displayed increase can supply fresh capacity; no inferred replenishment.
  for(const [p,q] of debits){if(p<lo||p>hi)continue;const debit=Math.min(q,visible.get(p)??0);if(debit>0)debits.set(p,debit);else debits.delete(p)}
  const available=rows.map(([p,q])=>[p,Math.max(0,q-(debits.get(p)??0))]);
  const fill=sweep({...book,[side==='BUY'?'asks':'bids']:available},side,quantity);
  const raw=sweep(book,side,quantity);
  for(const [p,q] of fill.levels??[])debits.set(p,(debits.get(p)??0)+q);
  return {fill,ledger:{version:1,exchangeAt:book.exchangeAt,debits:[...debits]},withheldQty:Math.max(0,raw.qty-fill.qty),reason:fill.qty>0?'available':'no_unused_depth'};
}
export function stressFill(fill,side,impactBps=0){
  if(!fill.avg||!fill.qty)return {...fill,impactUsd:0,observedAvg:fill.avg};
  const factor=1+(side==='BUY'?1:-1)*impactBps/10000;
  const usd=fill.usd*factor;
  return {...fill,observedAvg:fill.avg,observedUsd:fill.usd,avg:usd/fill.qty,usd,impactUsd:Math.abs(usd-fill.usd),impactBps};
}
// Compare only prices that are still inside the published depth range.
export function wallChanges(previous,next,level,traded=new Map()){
  const key=level.side==='LONG'?'bids':'asks',a=previous?.[key]??[],b=next?.[key]??[];
  if(!a.length||!b.length)return {removed:0,matched:0,unexplained:0,replenished:0,added:0,unknown:0};
  const lo=Math.max(Math.min(a[0][0],a.at(-1)[0]),Math.min(b[0][0],b.at(-1)[0]));
  const hi=Math.min(Math.max(a[0][0],a.at(-1)[0]),Math.max(b[0][0],b.at(-1)[0]));
  const before=new Map(a),after=new Map(b),out={removed:0,matched:0,unexplained:0,replenished:0,added:0,unknown:0};
  for(const p of new Set([...before.keys(),...after.keys()])){
    if(Math.abs(pct(p,level.p))>0.15)continue;
    const old=before.get(p)??0,cur=after.get(p)??0,executed=traded.get(p)??0;
    if(p<lo||p>hi){out.unknown+=Math.abs(old-cur)*p;continue}
    const loss=Math.max(0,old-cur),gain=Math.max(0,cur-old);
    out.removed+=loss*p;out.matched+=Math.min(loss,executed)*p;out.unexplained+=Math.max(0,loss-executed)*p;out.added+=gain*p;
    if(old>0&&cur>0&&executed>0)out.replenished+=Math.max(0,Math.min(executed,cur-old+executed))*p;
  }
  return out;
}
// Causal attribution: only already-received prints whose exchange timestamp belongs
// to the interval between the two observed depth updates. Late prints are not backfilled.
export function matchDepthInterval(prints,previous,next){
  const traded=new Map(),carry=[];
  let lateUsd=0,matchedWindowUsd=0,unknownUsd=0;
  const valid=previous&&next&&next.exchangeAt>previous.exchangeAt&&next.at>=previous.at&&next.at-previous.at<=500&&next.exchangeAt-previous.exchangeAt<=500;
  for(const t of prints){
    if(!valid){unknownUsd+=t.p*t.q;continue}
    if(t.exchangeAt<=previous.exchangeAt){lateUsd+=t.p*t.q;continue}
    if(t.exchangeAt>next.exchangeAt){carry.push(t);continue}
    traded.set(t.p,(traded.get(t.p)??0)+t.q);matchedWindowUsd+=t.p*t.q;
  }
  return {traded,carry,lateUsd,matchedWindowUsd,unknownUsd,valid:!!valid};
}
export function reactionType(worst,move,rebound,minRebound=0.08){
  if(worst < -0.25)return 'deep_break';
  if(worst <= -0.025)return move>=0&&rebound>=minRebound?'sweep_reclaim':'below_level';
  return move>=0&&rebound>=minRebound?'clean_bounce':'unconfirmed';
}
export function depthMetrics(book,level){
  const rows=level.side==='LONG'?book.bids:book.asks;
  const nearby=rows.filter(([p])=>Math.abs(pct(p,level.p))<=0.15);
  const typical=median(rows.map(([p,q])=>p*q));
  const nearUsd=nearby.reduce((s,[p,q])=>s+p*q,0);
  const wall=nearby.reduce((s,[p,q])=>Math.max(s,p*q),0);
  const wallPrice=nearby.reduce((best,[p,q])=>!best||p*q>best[0]*best[1]?[p,q]:best,null)?.[0]??null;
  return {nearUsd,wall,wallPrice,typicalUsd:typical,wallRatio:typical?wall/typical:0};
}
// Compare equal price-distance bands, never all levels of unequal visible depth.
export function opposingDepthEvidence(book,side,price,plan,walls,now,favorableUsd=0){
  if(!book||!['LONG','SHORT'].includes(side)||!Number.isFinite(price)||price<=0||!Number.isFinite(plan?.target)||!Number.isFinite(plan?.cost)||!Number.isFinite(plan?.risk)||plan.target<=0)return null;
  const long=side==='LONG',dir=long?1:-1,key=long?'asks':'bids',rows=book[key],mid=book.mid;
  const lower=mid*.999,upper=mid*1.001;
  const bidUsd=book.bids.reduce((n,[p,q])=>n+(p>=lower?p*q:0),0);
  const askUsd=book.asks.reduce((n,[p,q])=>n+(p<=upper?p*q:0),0);
  const bandComplete=book.bids.at(-1)[0]<=lower&&book.asks.at(-1)[0]>=upper;
  const supportUsd=long?bidUsd:askUsd,opposingUsd=long?askUsd:bidUsd;
  const requiredPct=plan.cost+Math.max(.12,plan.risk+plan.cost);
  const targetPrice=price*(1+dir*plan.target/100),requiredPrice=price*(1+dir*requiredPct/100);
  const reached=p=>dir*(rows.at(-1)[0]-p)>=0;
  const corridor=rows.filter(([p])=>dir*(p-targetPrice)<=0);
  const required=rows.filter(([p])=>dir*(p-requiredPrice)<=0);
  const threshold=walls?.thresholds[key]??null,baselineReady=(walls?.samples[key]?.length??0)>=10;
  const minObstacleUsd=Math.max(threshold??Infinity,2*Math.max(50,favorableUsd));
  const persistent=([p,q])=>{
    const w=walls?.sides[key]?.get(p);
    return baselineReady&&w&&p*q>=minObstacleUsd&&w.minUsd>=threshold&&w.updates>=3&&w.lastAt-w.firstAt>=500&&now>=w.lastAt&&now-w.lastAt<=500;
  };
  const obstacles=required.filter(persistent).map(([p,q])=>({price:p,usd:p*q,distancePct:dir*pct(p,price)}));
  const nearest=obstacles[0]??null,coverage=reached(requiredPrice)?'complete':'partial';
  return {version:'opposing_depth_v1',state:nearest?'observed_obstacle':coverage==='partial'||!baselineReady?'unknown':'no_observed_obstacle',
    bandPct:.1,bandComplete,bidUsd,askUsd,imbalance:bandComplete&&supportUsd+opposingUsd>0?(supportUsd-opposingUsd)/(supportUsd+opposingUsd):null,
    targetPrice,requiredPrice,requiredPct,targetCoverage:reached(targetPrice)?'complete':'partial',requiredCoverage:coverage,
    targetVisibleUsd:corridor.reduce((n,[p,q])=>n+p*q,0),requiredVisibleUsd:required.reduce((n,[p,q])=>n+p*q,0),baselineReady,threshold,minObstacleUsd:Number.isFinite(minObstacleUsd)?minObstacleUsd:null,nearestObstacle:nearest,obstacleCount:obstacles.length};
}
// Frozen price corridor; attribution is limited to the overlap of visible snapshots.
export function corridorChange(previous,next,side,anchor,end,threshold,prints){
  const dir=side==='LONG'?1:-1,key=dir===1?'asks':'bids';
  const m=matchDepthInterval(prints,previous,next);
  const empty={state:'unknown',valid:false,removedUsd:0,matchedUsd:0,unexplainedUsd:0,addedUsd:0,unknownDepthUsd:0,unknownTradeUsd:m.unknownUsd+m.matchedWindowUsd,lateUsd:m.lateUsd,carry:m.carry,cleared:false};
  if(!m.valid||!previous[key]?.length||!next[key]?.length)return empty;
  const a=previous[key],b=next[key],inBand=p=>dir*(p-anchor)>=0&&dir*(end-p)>=0;
  const inside=(rows,p)=>p>=Math.min(rows[0][0],rows.at(-1)[0])&&p<=Math.max(rows[0][0],rows.at(-1)[0]);
  const before=new Map(a),after=new Map(b);
  const oldWalls=a.filter(([p,q])=>inBand(p)&&p*q>=threshold);
  const newWalls=b.filter(([p,q])=>inBand(p)&&p*q>=threshold);
  let removedUsd=0,matchedUsd=0,unexplainedUsd=0,addedUsd=0,unknownDepthUsd=0,unknownOld=0,unknownNew=0,removedWalls=0,addedWalls=0;
  for(const [p,q] of oldWalls){
    if(!inside(b,p)){unknownDepthUsd+=p*q;unknownOld++;continue}
    const cur=after.get(p)??0,loss=Math.max(0,q-cur)*p,matched=Math.min(loss,(m.traded.get(p)??0)*p);
    removedUsd+=loss;matchedUsd+=matched;unexplainedUsd+=loss-matched;
    if(cur*p<threshold&&loss>=q*p*.5)removedWalls++;
  }
  for(const [p,q] of newWalls){
    if(!inside(a,p)){unknownDepthUsd+=p*q;unknownNew++;continue}
    const old=before.get(p)??0;
    if(old*p<threshold&&(q-old)*p>=q*p*.5){addedUsd+=(q-old)*p;addedWalls++}
  }
  // Best quote can pass a prior wall, but its disappearance is then unobservable.
  const coverage=dir*(b.at(-1)[0]-end)>=0;
  const cleared=oldWalls.length>0&&removedWalls===oldWalls.length&&!unknownOld&&newWalls.length===0&&coverage;
  const state=unknownOld||unknownNew?'unknown':removedWalls&&addedWalls?'redistribution_proxy':cleared?(matchedUsd>=removedUsd*.5?'trade_supported_clearance':'unexplained_clearance'):removedWalls?'wall_reduction':addedWalls?'new_obstacle':'unchanged';
  return {state,valid:true,removedUsd,matchedUsd,unexplainedUsd,addedUsd,unknownDepthUsd,unknownTradeUsd:0,lateUsd:m.lateUsd,carry:m.carry,cleared,coverage,oldWallCount:oldWalls.length,newWallCount:newWalls.length};
}
export class CorridorStudy{
  constructor(side,anchor,end,threshold,book,at){
    Object.assign(this,{side,anchor,end,threshold,previous:book,at,prints:[],transitions:{},firstClearance:null,afterClearance:null,overflowUsd:0,unknownDepthUsd:0,unknownTradeUsd:0,lateUsd:0,removedUsd:0,matchedUsd:0,unexplainedUsd:0,addedUsd:0,lastState:null});
  }
  trade(t,now){
    if(this.aborted)return;
    const dir=this.side==='LONG'?1:-1;
    if(this.firstClearance&&now>this.firstClearance.at&&!this.afterClearance){
      const move=dir*pct(t.p,this.firstClearance.price);
      if(move>=.08||move<=-.08)this.afterClearance={type:move>=.08?'favorable':'adverse',ms:now-this.firstClearance.at,movePct:move};
    }
    if(t.side!==(dir===1?'BUY':'SELL')||dir*(t.p-this.anchor)<0||dir*(this.end-t.p)<0)return;
    if(this.prints.length<4096)this.prints.push({p:t.p,q:t.q,exchangeAt:t.exchangeAt});else this.overflowUsd+=t.p*t.q;
  }
  book(book,now,lastTrade){
    if(this.aborted)return;
    const x=corridorChange(this.previous,book,this.side,this.anchor,this.end,this.threshold,this.prints);
    this.previous=book;this.prints=x.carry;
    for(const k of ['unknownDepthUsd','unknownTradeUsd','lateUsd','removedUsd','matchedUsd','unexplainedUsd','addedUsd'])this[k]+=x[k];
    if(x.state!==this.lastState){this.transitions[x.state]=(this.transitions[x.state]??0)+1;this.lastState=x.state}
    if(!x.valid){this.aborted='depth_interval_gap';return}
    if(x.cleared&&!this.firstClearance&&lastTrade&&now>=lastTrade.at&&now-lastTrade.at<=500)this.firstClearance={at:now,price:lastTrade.p,state:x.state};
  }
  snapshot(){return {version:'corridor_motion_v1',anchor:this.anchor,end:this.end,threshold:this.threshold,state:this.lastState,coverage:this.aborted?'aborted':this.previous?.at>=this.at+9500?'observed_to_horizon':'partial',observedBookMs:Math.max(0,(this.previous?.at??this.at)-this.at),transitions:{...this.transitions},firstClearance:this.firstClearance,afterClearance:this.afterClearance,removedUsd:this.removedUsd,matchedUsd:this.matchedUsd,unexplainedUsd:this.unexplainedUsd,addedUsd:this.addedUsd,unknownDepthUsd:this.unknownDepthUsd,unknownTradeUsd:this.unknownTradeUsd,lateUsd:this.lateUsd,overflowUsd:this.overflowUsd,pendingUsd:this.prints.reduce((n,t)=>n+t.p*t.q,0),aborted:this.aborted??null}}
}
// Approach excursions are recorded only from received trades, never from a future candle.
export function updateApproach(a,d,now){
  if(d>a.high)a.high=d;
  const bounce=a.high-a.low;
  if(bounce>=0.035&&d<=a.low+0.012&&now-a.lowAt>=50){
    a.bounces.push({size:bounce,at:now});if(a.bounces.length>8)a.bounces.shift();
    a.high=d;a.low=d;a.lowAt=now;
  }else if(d<a.low){a.low=d;a.high=d;a.lowAt=now}
}
export function compression(a){
  const b=a.bounces??[],x=b.slice(-3);
  const shrinking=x.length===3&&x[1].size<x[0].size*0.9&&x[2].size<x[1].size*0.9;
  const accelerating=x.length===3&&x[2].at-x[1].at<x[1].at-x[0].at;
  return {count:b.length,shrinking,accelerating,highRisk:shrinking&&accelerating};
}
export function reactionPlan({level,levels,price,extreme,spread,feeBps=6,impactBps=3,volatility=0.1,stopBufferScale=1}){
  const long=level.side==='LONG',dir=long?1:-1;
  const buffer=Math.max(0.035,spread*1.5,Math.min(0.20,Math.min(0.15,volatility*0.35)*stopBufferScale));
  const stop=extreme*(1-dir*buffer/100);
  const risk=dir*pct(price,stop)*stop/price;
  const cost=2*(feeBps+impactBps)/100+spread;
  // Historical reaction is a price-space proxy, not a forecast.
  const historical=Math.min(0.9,(level.reaction??0)*0.35);
  const opposing=levels.filter(l=>l.side!==level.side&&dir*pct(l.p,price)>0).map(l=>dir*pct(l.p,price));
  const room=opposing.length?Math.min(...opposing):null;
  const target=Math.min(historical,room===null?Infinity:Math.max(0,room-buffer));
  const netRoom=target-cost;
  return {stop,risk,target,cost,netRoom,room,buffer,eligible:risk>0&&risk<=0.35&&netRoom>=0.12&&netRoom>=risk+cost};
}
// Receive-time windows of equal duration: never compare overlapping cumulative windows.
export function flowRegime(trades,side,now,window=250){
  const dir=side==='LONG'?1:-1, bins=[0,1,2,3].map(()=>({buy:0,sell:0,count:0,first:null,last:null}));
  for(const t of trades){
    const age=now-t.at;if(age<0||age>=window*4)continue;
    const b=bins[Math.floor(age/window)];b[t.side==='BUY'?'buy':'sell']+=t.usd;b.count++;
    if(b.first===null)b.first=t.p;b.last=t.p;
  }
  const windows=bins.map(b=>{const favorable=dir===1?b.buy:b.sell,adverse=dir===1?b.sell:b.buy,total=favorable+adverse;
    return {...b,favorable,adverse,total,imbalance:total?(favorable-adverse)/total:0,progress:b.first>0?dir*pct(b.last,b.first):0}});
  const [current,previous]=windows;
  const priorAdverse=windows.slice(1).reduce((s,b)=>s+b.adverse,0)/3;
  const exhaustion=priorAdverse>0&&current.total>0&&current.adverse<=priorAdverse*0.5&&current.imbalance>0.2;
  const acceleration=current.count>=2&&previous.count>=1&&current.favorable>previous.favorable*1.5&&current.imbalance>0.35&&current.progress>=0;
  const reversal=current.count>=2&&current.imbalance<-0.35&&previous.imbalance<-0.2&&current.progress<=0;
  return {windows,priorAdverse,exhaustion,acceleration,reversal};
}
// Disjoint receive-time windows; quote turnover is not order-level market impact.
export function impulseEvidence(trades,side,now,baseline){
  const dir=side==='LONG'?1:-1,window=250,bins=Array.from({length:4},()=>({favorable:0,adverse:0,count:0,first:null,last:null,firstAt:null,lastAt:null}));
  for(const t of trades){
    const age=now-t.at;
    if(age<0||age>=1000||!Number.isFinite(t.usd)||t.usd<=0||!Number.isFinite(t.p)||t.p<=0||!['BUY','SELL'].includes(t.side))continue;
    const b=bins[Math.floor(age/window)];
    b[t.side===(dir===1?'BUY':'SELL')?'favorable':'adverse']+=t.usd;b.count++;
    if(b.firstAt===null||t.at<b.firstAt){b.first=t.p;b.firstAt=t.at}
    if(b.lastAt===null||t.at>=b.lastAt){b.last=t.p;b.lastAt=t.at}
  }
  const windows=bins.map(b=>{
    const total=b.favorable+b.adverse,span=b.lastAt===null?0:b.lastAt-b.firstAt;
    const progress=b.count>=2?dir*pct(b.last,b.first):null;
    return {...b,total,spanMs:span,progressPct:progress,
      velocityPctPerSec:progress!==null&&span>=25?progress*1000/span:null,
      favorableUsdPerSec:b.favorable*4,adverseUsdPerSec:b.adverse*4,
      imbalance:total?(b.favorable-b.adverse)/total:null,
      turnoverMultiple:baseline>0?total*4/baseline:null,
      progressPer10kUsd:progress!==null&&total>=1000?progress*10000/total:null};
  });
  const [a,b,c]=windows,ready=baseline>0&&a.count>=2&&a.spanMs>=25;
  const acceleration=ready&&b.count>=2&&a.imbalance>=.3&&a.favorable>=Math.max(b.favorable*1.5,baseline*.25)&&a.progressPct>=.025&&a.velocityPctPerSec>=.10;
  const stalled=ready&&a.favorable>=baseline*.5&&a.imbalance>=.3&&Math.abs(a.progressPct)<=.01;
  const renewedPressure=ready&&b.count>=2&&c.count>=2&&c.imbalance<=-.25&&b.imbalance>=.2&&a.imbalance<=-.35&&a.adverse>=Math.max(b.adverse*1.5,baseline*.25)&&a.progressPct<=-.015;
  const state=renewedPressure?'renewed_pressure':acceleration?'accelerating':stalled?'stalled':ready?'neutral':'insufficient';
  return {version:'impulse_v1',state,ready,acceleration,stalled,renewedPressure,windows};
}
// Directional response per quote turnover; an association, not causal order impact.
// Two disjoint 250ms windows. Require distributed prints rather than one large trade.
export function flowEfficiency(trades,side,now,baseline,spread=0,after=-Infinity){
  const dir=side==='LONG'?1:-1;
  const bins=Array.from({length:2},()=>({count:0,first:null,last:null,firstAt:Infinity,lastAt:-Infinity,favorable:0,adverse:0,maxF:0,maxA:0,fTimes:new Set(),aTimes:new Set()}));
  for(const t of trades){
    const age=now-t.at;if(age<0||age>=500||t.at<=after||!Number.isFinite(t.p)||t.p<=0||!Number.isFinite(t.usd)||t.usd<=0||!['BUY','SELL'].includes(t.side))continue;
    const b=bins[Math.floor(age/250)];b.count++;
    if(t.at<b.firstAt){b.first=t.p;b.firstAt=t.at}
    if(t.at>=b.lastAt){b.last=t.p;b.lastAt=t.at}
    if(t.side===(dir===1?'BUY':'SELL')){b.favorable+=t.usd;b.maxF=Math.max(b.maxF,t.usd);b.fTimes.add(Math.floor(t.at/25))}
    else{b.adverse+=t.usd;b.maxA=Math.max(b.maxA,t.usd);b.aTimes.add(Math.floor(t.at/25))}
  }
  const noise=Math.max(.01,Math.min(.03,Number.isFinite(spread)?spread*.5:0));
  const windows=bins.map(b=>{
    const span=b.count?b.lastAt-b.firstAt:0,progress=b.count>=2?dir*pct(b.last,b.first):null;
    const total=b.favorable+b.adverse,imbalance=total?(b.favorable-b.adverse)/total:null;
    const response=(usd,max,times,direction)=>({usd,buckets:times.size,largestShare:usd>0?max/usd:null,distributed:usd>0&&times.size>=3&&max/usd<=.6,
      progressPer10kUsd:usd>=1000&&progress!==null?direction*progress*10000/usd:null});
    return {spanMs:span,count:b.count,progressPct:progress,imbalance,favorable:response(b.favorable,b.maxF,b.fTimes,1),adverse:response(b.adverse,b.maxA,b.aTimes,-1)};
  });
  const classify=(w,sign)=>{
    const x=sign===1?w.favorable:w.adverse;
    if(!(baseline>0)||w.spanMs<80||!x.distributed||x.usd<Math.max(50,baseline*.25)||sign*w.imbalance<.3)return 'insufficient';
    const progress=sign*w.progressPct;
    return progress>=Math.max(.025,noise*2)?'effective':progress<=-noise?'opposed':Math.abs(progress)<=noise?'inefficient':'neutral';
  };
  const [a,b]=windows;
  const favorable=windows.map(w=>classify(w,1)),adverse=windows.map(w=>classify(w,-1));
  const stalled=favorable.every(x=>x==='inefficient'||x==='opposed');
  const exhaustion=favorable[1]==='effective'&&a.spanMs>=80&&a.count>=3&&a.favorable.distributed&&a.favorable.usd<=b.favorable.usd*.5&&a.favorable.usd>=Math.max(50,baseline*.1)&&a.progressPct<=noise;
  const state=adverse[0]==='effective'?'adverse_effective':stalled?'sustained_inefficiency':exhaustion?'favorable_exhaustion':favorable[0]==='effective'?'favorable_effective':favorable[0]==='insufficient'&&adverse[0]==='insufficient'?'insufficient':'neutral';
  return {version:'flow_efficiency_v1',state,noisePct:noise,favorable,adverse,windows};
}
// Stress estimate at the stop using current observable exit-side sweep slippage.
// It is deliberately NOT a prediction of depth available at the future stop.
export function stopRiskEstimate(book,{side,entry,qty,stop,feeBps=6,impactBps=3}){
  if(!book||!['LONG','SHORT'].includes(side)||![entry,qty,stop,feeBps,impactBps].every(Number.isFinite)||entry<=0||qty<=0||stop<=0||feeBps<0||impactBps<0)return null;
  const long=side==='LONG',dir=long?1:-1,exitSide=long?'SELL':'BUY';
  const best=long?book.bids[0]?.[0]:book.asks[0]?.[0];
  const fill=sweep(book,exitSide,qty);
  if(!Number.isFinite(best)||best<=0||!fill.avg||fill.qty<qty*(1-1e-9))return {available:false,visibleQty:fill.qty,requestedQty:qty};
  const slip=Math.max(0,dir*(1-fill.avg/best));
  const stressedStop=stop*(1-dir*slip)*(1-dir*impactBps/10000);
  const entryUsd=entry*qty,exitUsd=stressedStop*qty;
  const fees=(entryUsd+exitUsd)*feeBps/10000;
  const net=dir*(exitUsd-entryUsd)-fees;
  return {available:true,stopAlreadyCrossed:long?best<=stop:best>=stop,priceRiskPct:dir*(entry-stop)/entry*100,visibleSlipPct:slip*100,stressedStop,estimatedLossPct:-100*net/entryUsd,estimatedLossUsd:-net,fees,visibleQty:fill.qty,requestedQty:qty};
}
// Choose a bounded model quantity against the actual entry book. No order is sent.
export function sizeByRisk(book,order,config,budget){
  const max=config.notional,min=config.minNotional??10;
  if(!budget||![budget.lossUsd,budget.notionalUsd,max,min,order.signalPrice].every(Number.isFinite)||budget.lossUsd<=0||budget.notionalUsd<min||max<min||min<=0||order.signalPrice<=0)return null;
  const long=order.side==='LONG',side=long?'BUY':'SELL',upper=Math.min(max,budget.notionalUsd);
  function candidate(q){
    const fill=stressFill(sweep(book,side,q),side,config.impactBps??0);
    if(!fill.avg||fill.qty<q*(1-1e-9)||fill.usd>upper)return null;
    const risk=stopRiskEstimate(book,{side:order.side,entry:fill.avg,qty:fill.qty,stop:order.stop,feeBps:config.feeBps??6,impactBps:config.impactBps??0});
    if(!risk?.available||risk.stopAlreadyCrossed||risk.estimatedLossUsd<0||risk.estimatedLossUsd>budget.lossUsd)return null;
    return {qty:q,fill,risk};
  }
  let lo=0,hi=upper/order.signalPrice,best=null;
  for(let i=0;i<24;i++){
    const q=i===0?hi:(lo+hi)/2,x=candidate(q);
    if(x){best=x;lo=q;if(i===0)break}else hi=q;
  }
  if(!best||best.fill.usd<min)return null;
  return {...best,budget:{...budget},maxNotional:upper};
}
export function executableMark(book,p,config){
  const side=p.side==='LONG'?'SELL':'BUY',dir=p.side==='LONG'?1:-1;
  const raw=p.exitLiquidity?exitLiquiditySweep(book,side,p.remaining,p.exitLiquidity).fill:sweep(book,side,p.remaining);
  const fill=stressFill(raw,side,p.impactBps??config.impactBps??0);
  if(fill.qty<p.remaining*(1-1e-9)||!fill.avg)return null;
  const exitUsd=p.exitUsd+fill.usd,fees=(p.entryUsd+exitUsd)*(p.feeBps??config.feeBps??0)/10000;
  return {price:fill.avg,netUsd:dir*(exitUsd-p.entryUsd)-fees,netPct:100*(dir*(exitUsd-p.entryUsd)-fees)/p.entryUsd,fill};
}
// Receive-time one-second bars from accepted public trade prints. No synthetic gap bars.
export function appendTradeBar(bars,t,now,limit=180){
  if(!Number.isFinite(t.p)||t.p<=0||!Number.isFinite(t.q)||t.q<=0||!Number.isFinite(now))return;
  const at=Math.floor(now/1000)*1000,last=bars.at(-1);
  if(last&&at<last.at)return;
  if(last&&at===last.at){
    last.h=Math.max(last.h,t.p);last.l=Math.min(last.l,t.p);last.c=t.p;last.usd+=t.p*t.q;last.count++;
  }else{
    bars.push({at,o:t.p,h:t.p,l:t.p,c:t.p,usd:t.p*t.q,count:1});
    if(bars.length>limit)bars.splice(0,bars.length-limit);
  }
}
// Visible same-price refill is a proxy, never a hidden-order identification.
export function absorptionSpeed(c,base,now){
  const ms=Math.max(1,now-c.at),seconds=ms/1000;
  const matched=c.wallFlow?.replenished??0,adverse=c.nearAdverseUsd??0;
  const pace=adverse/seconds,ratio=base>0?pace/base:null;
  const refillRatio=adverse>0?Math.min(1,matched/adverse):null;
  const priceProgress=Math.max(0,-c.worst);
  return {elapsedMs:ms,nearAdverseUsd:adverse,adverseUsdPerSec:pace,relativePace:ratio,matchedRefillUsd:matched,refillRatio,adverseProgressPct:priceProgress,rapidAbsorptionProxy:ms>=100&&ratio!==null&&ratio>=2&&refillRatio!==null&&refillRatio>=0.4&&(c.matchedRefillCycles??0)>=2&&priceProgress<=0.12};
}
// Heuristic research score, NOT a calibrated probability. Missing evidence earns no points.
export function signalQuality(level,e,age){
  const unit=x=>Number.isFinite(x)?Math.max(0,Math.min(1,x)):0;
  const a=e.absorption??{},r=e.absorptionRate??{},f=e.flow??{},g=e.regime??{},p=e.plan??{},d=e.depth??{};
  const components={
    level:25*unit(level.score/100),
    absorption:20*(.45*unit(a.normalizedAdverse/2)+.35*unit(r.refillRatio/.6)+.2*unit(a.depthRetention)),
    reaction:20*(.5*unit(e.rebound/.16)+.3*unit(1-age/3000)+.2*unit(Number.isFinite(e.adverseProgressPct)?1-Math.max(0,-e.adverseProgressPct)/.25:NaN)),
    flow:15*(.65*unit((f.favorable-f.adverse)/Math.max(1,f.favorable+f.adverse))+.2*Number(g.exhaustion===true)+.15*Number(g.acceleration===true)),
    liquidity:10*(.5*unit(Number.isFinite(e.spread)?1-e.spread/.06:NaN)+.3*unit(d.wallRatio/5)+.2*unit(a.depthRetention)),
    room:10*(.6*unit(p.netRoom/.6)+.4*unit(p.risk>0&&p.cost>=0?p.netRoom/(p.risk+p.cost)/3:0))
  };
  const penalties={compression:e.pressure?.highRisk?15:0,adverseFlow:g.reversal?15:0,deepBreak:e.scenario==='deep_break'?25:0};
  const score=Math.round(Math.max(0,Math.min(100,Object.values(components).reduce((s,x)=>s+x,0)-Object.values(penalties).reduce((s,x)=>s+x,0))));
  return {version:'quality_v1',score,components,penalties};
}
// Use only completed receive-time bars preceding the first contact.
export function reactionProfile(bars,now,enabled=false){
  const end=Math.floor(now/1000)*1000;
  const rows=bars.filter(b=>b.at<end&&b.at>=end-60000&&[b.h,b.l,b.c].every(Number.isFinite)&&b.l>0&&b.h>=b.l);
  const ranges=rows.map(b=>pct(b.h,b.l));
  const range=median(ranges);
  const ready=rows.length>=20&&range>0;
  const factor=enabled&&ready?Math.max(.75,Math.min(1.5,range/.08)):1;
  return {version:'reaction_profile_v1',enabled,ready,samples:rows.length,medianRangePct:range,factor,
    minRebound:.08*factor,maxChase:Math.min(.25,.22*factor),maxWindowMs:3000,
    maxBreak:.25,minPostAdverse:50,spreadLimit:.06};
}
// Experimental profile v2. Use only completed seconds before contact, never the reaction itself.
export function contextualReactionProfile(bars,spreadSamples,now){
  const base=reactionProfile(bars,now,false),end=Math.floor(now/1000)*1000;
  const rows=bars.filter(b=>b.at>=end-60000&&b.at<end&&Number.isFinite(b.count)&&b.count>0&&Number.isFinite(b.h)&&Number.isFinite(b.l)&&b.l>0&&b.h>=b.l);
  const spreads=spreadSamples.filter(s=>s.at>=end-60000&&s.at<end&&Number.isFinite(s.spread)&&s.spread>=0).map(s=>s.spread);
  const range=median(rows.map(b=>pct(b.h,b.l))),rate=rows.reduce((n,b)=>n+b.count,0)/60,spread=median(spreads);
  const ready=rows.length>=30&&spreads.length>=20&&range>0;
  const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
  if(!ready)return {...base,version:'reaction_profile_v2',enabled:true,ready:false,spreadSamples:spreads.length,tradeRate:rate,fallback:true};
  const minRebound=clamp(Math.max(.06,range*.8,spread*2.5),.06,.12);
  return {...base,version:'reaction_profile_v2',enabled:true,ready:true,fallback:false,spreadSamples:spreads.length,medianSpreadPct:spread,medianRangePct:range,tradeRate:rate,
    minRebound,maxChase:clamp(minRebound*2.5,.16,.25),
    maxBreak:clamp(Math.max(range*1.6,spread*4),.12,.25),
    maxWindowMs:Math.round(clamp(3000/Math.sqrt(Math.max(.25,rate/10)),1500,4000)),
    spreadLimit:clamp(spread*2,.025,.06)};
}
// One scan for all cumulative windows, shared by both sides and all contacts.
export function tradeFlowWindows(trades,now){
  const windows={100:{buy:0,sell:0},250:{buy:0,sell:0},500:{buy:0,sell:0},1000:{buy:0,sell:0}};
  for(let i=trades.length-1;i>=0;i--){
    const t=trades[i],age=now-t.at;if(age<0||age>1000)continue;
    const side=t.side==='BUY'?'buy':'sell';
    for(const ms of [100,250,500,1000])if(age<=ms)windows[ms][side]+=t.usd;
  }
  return windows;
}
// Track visible prices only, sampling the typical per-price USD size once per second.
// Loss of visibility is not proof that an order was cancelled.
export function wallContinuity(wall,book,side){
  if(!wall||!book)return {state:'unknown',remainingRatio:null};
  const rows=side==='LONG'?book.bids:book.asks;
  if(!rows?.length)return {state:'unknown',remainingRatio:null};
  const lo=Math.min(rows[0][0],rows.at(-1)[0]),hi=Math.max(rows[0][0],rows.at(-1)[0]);
  if(wall.price<lo||wall.price>hi)return {state:'outside_visible_depth',remainingRatio:null};
  const usd=(rows.find(([p])=>p===wall.price)?.[1]??0)*wall.price;
  const remainingRatio=wall.usd>0?usd/wall.usd:null;
  return {state:remainingRatio===null?'unknown':remainingRatio>=.8?'retained':remainingRatio<=.2?'depleted_or_removed':'reduced',remainingRatio,usd};
}
export class VisibleWalls{
  constructor(){this.sides={bids:new Map(),asks:new Map()};this.samples={bids:[],asks:[]};this.bucket=null;this.lastAt=null;this.thresholds={bids:200000,asks:200000};}
  update(book,now){
    if(this.lastAt!==null&&(now<this.lastAt||now-this.lastAt>500)){this.sides.bids.clear();this.sides.asks.clear()}
    this.lastAt=now;
    const bucket=Math.floor(now/1000),sample=bucket!==this.bucket;
    for(const key of ['bids','asks']){
      const rows=book[key],map=this.sides[key],samples=this.samples[key];
      if(sample){
        this.thresholds[key]=Math.max(200000,3*median(samples));
        samples.push(median(rows.map(([p,q])=>p*q)));if(samples.length>60)samples.shift();
      }
      const present=new Set(rows.map(([p])=>p));
      for(const p of map.keys())if(!present.has(p))map.delete(p);
      for(const [p,q] of rows){
        const usd=p*q,threshold=this.thresholds[key];
        if(usd<threshold){map.delete(p);continue}
        const old=map.get(p);
        if(old){old.lastAt=now;old.usd=usd;old.minUsd=Math.min(old.minUsd,usd);old.updates++}
        else map.set(p,{price:p,usd,minUsd:usd,firstAt:now,lastAt:now,updates:1});
      }
    }
    this.bucket=bucket;
  }
  near(level,now){
    const key=level.side==='LONG'?'bids':'asks',threshold=this.thresholds[key];
    const ready=this.samples[key].length>=10;
    const walls=[...this.sides[key].values()].filter(w=>Math.abs(pct(w.price,level.p))<=.15&&now-w.lastAt<=500&&now>=w.lastAt)
      .map(w=>({...w,ageMs:w.lastAt-w.firstAt,persistent:w.lastAt-w.firstAt>=500&&w.updates>=3&&w.minUsd>=threshold}))
      .sort((a,b)=>b.usd-a.usd);
    return {threshold,baselineReady:ready,largest:walls[0]??null,persistent:walls.find(w=>w.persistent)??null};
  }
}
// Independent observation only. These candidates never enter Hunter.levels or pending orders.
export function standaloneCandidates(previous,t,book,walls,levels,now,recentTrades=[]){
  if(!previous||!book||now-previous.at>1000||now<previous.at||!Number.isFinite(previous.p)||previous.p<=0||!Number.isFinite(t.p)||t.p<=0||previous.p===t.p)return [];
  const side=t.p<previous.p?'LONG':'SHORT',dir=side==='LONG'?1:-1,key=side==='LONG'?'bids':'asks';
  const crossed=p=>{
    const before=dir*pct(previous.p,p),after=dir*pct(t.p,p);
    if(before<=0||before>.4||after>0||after<-.25)return false;
    const approached=before>=.03||recentTrades.some(x=>x.at<=previous.at&&now-x.at<=1000&&dir*pct(x.p,p)>=.03&&dir*pct(x.p,p)<=.4);
    return approached&&!levels.some(l=>l.side===side&&Math.abs(pct(p,l.p))<.12);
  };
  const out=[];
  if(walls.samples[key].length>=10){
    const threshold=walls.thresholds[key];
    const candidates=[...walls.sides[key].values()].filter(w=>w.minUsd>=threshold&&w.updates>=3&&w.lastAt-w.firstAt>=500&&w.firstAt<=previous.at&&now>=w.lastAt&&now-w.lastAt<=500&&crossed(w.price));
    candidates.sort((a,b)=>Math.abs(a.price-previous.p)-Math.abs(b.price-previous.p)||b.usd-a.usd);
    if(candidates.length){const w=candidates[0];out.push({source:'wall',side,p:w.price,wall:{...w},threshold})}
  }
  const steps=new Set([roundPriceEvidence(previous.p)?.step,roundPriceEvidence(t.p)?.step]);
  const prices=[...steps].filter(step=>step>0).map(step=>Number(((dir===1?Math.floor(previous.p/step):Math.ceil(previous.p/step))*step).toPrecision(12))).filter(p=>p>0&&crossed(p));
  prices.sort((a,b)=>Math.abs(a-previous.p)-Math.abs(b-previous.p));
  if(prices.length)out.push({source:'round',side,p:prices[0]});
  return out;
}
// Exact-price public-depth research. No order identity or hidden quantity is observable.
export function exactPriceDepth(book,side,price){
  const rows=book?.[side==='LONG'?'bids':'asks'];
  if(!rows?.length||!Number.isFinite(price)||price<=0)return null;
  const lo=Math.min(rows[0][0],rows.at(-1)[0]),hi=Math.max(rows[0][0],rows.at(-1)[0]);
  if(price<lo||price>hi)return null;
  return rows.find(([p])=>p===price)?.[1]??0;
}
// Compare adjacent disjoint groups of valid exchange-time intervals. No extrapolation
// across gaps, no prediction of future cancellations or hidden liquidity.
export function wallDepletionEvidence(intervals,currentUsd,initialUsd){
  const empty={ready:false,state:'insufficient',current:null,previous:null,secondsToExhaust:null};
  if(intervals.length<4||!Number.isFinite(currentUsd)||!(initialUsd>0))return empty;
  const rows=intervals.slice(-8),split=Math.floor(rows.length/2);
  const summarize=group=>{
    const ms=group.reduce((n,x)=>n+x.ms,0),executed=group.reduce((n,x)=>n+x.executedUsd,0),refill=group.reduce((n,x)=>n+x.refillUsd,0),removed=group.reduce((n,x)=>n+x.removedUsd,0),unexplained=group.reduce((n,x)=>n+x.unexplainedUsd,0);
    const start=group[0].oldUsd,end=group.at(-1).newUsd,netReduction=Math.max(0,start-end);
    return {ms,executedUsd:executed,refillRatio:executed>0?refill/executed:null,netReductionUsd:netReduction,drainUsdPerSec:ms>0?netReduction*1000/ms:null,unexplainedRatio:removed>0?unexplained/removed:null};
  };
  const previous=summarize(rows.slice(0,split)),current=summarize(rows.slice(split));
  if(previous.ms<150||current.ms<150||previous.executedUsd<=0||current.executedUsd<=0)return {...empty,current,previous};
  const supported=current.unexplainedRatio!==null&&current.unexplainedRatio<=.5;
  const draining=supported&&current.netReductionUsd>=initialUsd*.1&&current.refillRatio<.4;
  const accelerating=draining&&current.drainUsdPerSec>=Math.max(previous.drainUsdPerSec*1.5,initialUsd*.1);
  const weakening=draining&&previous.refillRatio>=.4;
  const state=current.unexplainedRatio!==null&&current.unexplainedRatio>.5&&current.netReductionUsd>=initialUsd*.1?'unexplained_drain':currentUsd<=initialUsd*.2&&draining?'low_visible_reserve':accelerating?'accelerating_drain':weakening?'refill_weakening':draining?'draining':'stable_or_refilling';
  return {ready:true,state,current,previous,secondsToExhaust:draining&&current.drainUsdPerSec>0?currentUsd/current.drainUsdPerSec:null};
}
export class WallStudy{
  constructor(side,price,book){
    this.side=side;this.price=price;this.previous=book;this.initialQty=exactPriceDepth(book,side,price);
    this.currentQty=this.initialQty;this.prints=[];this.totalAdverseUsd=0;this.matchedUsd=0;this.refillUsd=0;this.removedUsd=0;this.unexplainedUsd=0;this.lateUsd=0;this.unknownUsd=0;this.overflowUsd=0;this.refillCycles=0;this.validIntervals=0;this.unknownIntervals=0;this.lastInterval=null;this.segmentRefillCycles=0;this.segmentMatchedUsd=0;this.segmentRefillUsd=0;this.transitions=Object.create(null);this.lastState='insufficient';this.drainIntervals=[];
  }
  trade(t){
    if(t.p!==this.price||t.side!==(this.side==='LONG'?'SELL':'BUY')||!Number.isFinite(t.q)||t.q<=0||!Number.isFinite(t.exchangeAt))return;
    this.totalAdverseUsd+=t.p*t.q;
    if(this.prints.length<4096)this.prints.push({p:t.p,q:t.q,exchangeAt:t.exchangeAt});else this.overflowUsd+=t.p*t.q;
  }
  book(book){
    const old=exactPriceDepth(this.previous,this.side,this.price),cur=exactPriceDepth(book,this.side,this.price);
    const m=matchDepthInterval(this.prints,this.previous,book);
    const intervalMs=book.exchangeAt-this.previous.exchangeAt;
    this.previous=book;this.currentQty=cur;this.prints=m.carry;this.lateUsd+=m.lateUsd;this.unknownUsd+=m.unknownUsd;
    if(!m.valid||old===null||cur===null){this.unknownIntervals++;this.unknownUsd+=m.matchedWindowUsd;this.lastInterval=null;this.segmentRefillCycles=0;this.segmentMatchedUsd=0;this.segmentRefillUsd=0;this.drainIntervals=[];this.observeState();return}
    this.validIntervals++;
    const executed=m.traded.get(this.price)??0,removed=Math.max(0,old-cur),unexplained=Math.max(0,removed-executed);
    const refill=old>0&&cur>0?Math.max(0,Math.min(executed,cur-old+executed)):0;
    this.matchedUsd+=executed*this.price;this.removedUsd+=removed*this.price;this.unexplainedUsd+=unexplained*this.price;
    this.refillUsd+=refill*this.price;this.segmentMatchedUsd+=executed*this.price;this.segmentRefillUsd+=refill*this.price;if(refill>0){this.refillCycles++;this.segmentRefillCycles++}
    this.lastInterval={executedUsd:executed*this.price,removedUsd:removed*this.price,unexplainedUsd:unexplained*this.price,refillUsd:refill*this.price};
    this.drainIntervals.push({...this.lastInterval,ms:intervalMs,oldUsd:old*this.price,newUsd:cur*this.price});if(this.drainIntervals.length>8)this.drainIntervals.shift();
    if(cur===0){this.segmentRefillCycles=0;this.segmentMatchedUsd=0;this.segmentRefillUsd=0}
    this.observeState();
  }
  observeState(){const state=this.snapshot().state;if(state!==this.lastState){this.transitions[state]=(this.transitions[state]??0)+1;this.lastState=state}}
  snapshot(){
    const initialUsd=this.initialQty===null?null:this.initialQty*this.price,currentUsd=this.currentQty===null?null:this.currentQty*this.price;
    const remainingRatio=initialUsd>0&&currentUsd!==null?currentUsd/initialUsd:null;
    const refillRatio=this.matchedUsd>0?this.refillUsd/this.matchedUsd:null;
    let state='insufficient';
    if(this.currentQty===null)state='outside_visible_depth';
    else if(this.lastInterval&&remainingRatio!==null){
      const l=this.lastInterval;
      if(remainingRatio<=.2&&l.removedUsd>0)state=l.unexplainedUsd>l.removedUsd*.5?'unexplained_reduction':'trade_supported_depletion';
      else if(this.segmentRefillCycles>=2&&this.segmentMatchedUsd>0&&this.segmentRefillUsd/this.segmentMatchedUsd>=.4&&remainingRatio>=.5)state='repeated_refill_proxy';
      else state='visible';
    }
    return {version:'exact_wall_v1',state,depletion:wallDepletionEvidence(this.drainIntervals,currentUsd,initialUsd),initialUsd,currentUsd,remainingRatio,totalAdverseUsd:this.totalAdverseUsd,matchedUsd:this.matchedUsd,refillUsd:this.refillUsd,refillRatio,removedUsd:this.removedUsd,unexplainedUsd:this.unexplainedUsd,lateUsd:this.lateUsd,unknownUsd:this.unknownUsd,overflowUsd:this.overflowUsd,pendingUsd:this.prints.reduce((n,t)=>n+t.p*t.q,0),refillCycles:this.refillCycles,validIntervals:this.validIntervals,unknownIntervals:this.unknownIntervals,segmentRefillCycles:this.segmentRefillCycles,transitions:{...this.transitions},lastInterval:this.lastInterval};
  }
}
const standaloneHorizons=[1000,3000,5000,10000];
export class StandaloneStudies{
  constructor(emit,idFactory){this.emit=emit;this.idFactory=idFactory;this.active=new Map();this.recent=[];}
  abort(reason,now){for(const c of this.active.values())this.emit('standalone_aborted',{id:c.id,source:c.source,side:c.side,reason,samples:c.samples,at:now});this.active.clear();this.recent=[];}
  advance(now){
    for(const [id,c] of this.active){
      for(const ms of standaloneHorizons){
        const end=c.at+ms;
        if(now>end&&!Object.hasOwn(c.samples,ms)){
          const last=c.last;
          c.samples[ms]=last&&end-last.at>=0&&end-last.at<=500?{observedMs:last.at-c.at,movePct:last.movePct,peakPct:c.peak,worstPct:c.worst}:null;
        }
      }
      if(c.wallStudy)for(const ms of standaloneHorizons){const end=c.at+ms;if(now>end&&!Object.hasOwn(c.wallSamples,ms)){const at=c.wallStudy.previous?.at;c.wallSamples[ms]=Number.isFinite(at)&&at>=c.at&&end-at>=0&&end-at<=500?{observedMs:at-c.at,...c.wallStudy.snapshot()}:null}}
      if(now>c.at+10000){this.emit('standalone_outcome',{id,source:c.source,side:c.side,levelPrice:c.p,samples:c.samples,firstEvent:c.firstEvent,tradeCount:c.tradeCount,wallContinuity:c.wallContinuity,wallEvidence:c.wallStudy?.snapshot()??null,wallSamples:c.wallSamples??null,drainAlert:c.drainAlert??null,afterDrain:c.afterDrain??null,refillObserved:c.refillObserved??null,afterRefillImpulse:c.afterRefillImpulse??null,at:now});this.active.delete(id)}
    }
  }
  book(book,now){this.advance(now);for(const c of this.active.values())if(c.wall){c.wallContinuity=wallContinuity(c.wall,book,c.side);c.wallStudy.book(book);const evidence=c.wallStudy.snapshot(),x=evidence.depletion;if(!c.refillObserved&&evidence.state==='repeated_refill_proxy')c.refillObserved={at:now,ms:now-c.at};if(!c.drainAlert&&['accelerating_drain','refill_weakening','low_visible_reserve'].includes(x.state)){c.drainAlert={at:now,ms:now-c.at,state:x.state,movePct:c.last.movePct,secondsToExhaust:x.secondsToExhaust};this.emit('wall_drain_observed',{id:c.id,side:c.side,levelPrice:c.p,...c.drainAlert})}}}
  trade(previous,t,book,walls,levels,now,eligible,recentTrades=[],baseline=0){
    this.advance(now);
    for(const c of this.active.values()){
      const move=pct(t.p,c.p)*(c.side==='LONG'?1:-1);
      c.peak=Math.max(c.peak,move);c.worst=Math.min(c.worst,move);c.last={at:now,movePct:move};c.tradeCount++;c.wallStudy?.trade(t);
      if(c.drainAlert&&now>c.drainAlert.at&&!c.afterDrain){if(move<-.25&&c.drainAlert.movePct>=-.25)c.afterDrain={type:'breach',ms:now-c.drainAlert.at};else if(move>=.08&&c.drainAlert.movePct<.08)c.afterDrain={type:'reaction',ms:now-c.drainAlert.at}}
      if(c.refillObserved&&now>c.refillObserved.at&&!c.afterRefillImpulse){const x=impulseEvidence(recentTrades.filter(p=>p.at>c.refillObserved.at),c.side,now,baseline);if(x.state==='accelerating'&&move>=.08)c.afterRefillImpulse={ms:now-c.refillObserved.at,movePct:move,state:x.state}}
      if(!c.firstEvent){if(move<-.25)c.firstEvent={type:'breach',ms:now-c.at};else if(move>=.08)c.firstEvent={type:'reaction',ms:now-c.at}}
    }
    if(!eligible)return;
    this.recent=this.recent.filter(x=>now-x.at<60000);
    for(const candidate of standaloneCandidates(previous,t,book,walls,levels,now,recentTrades)){
      if(this.active.size>=8||this.recent.some(x=>x.source===candidate.source&&x.side===candidate.side&&Math.abs(pct(x.p,candidate.p))<.12))continue;
      const move=pct(t.p,candidate.p)*(candidate.side==='LONG'?1:-1);
      const c={...candidate,id:this.idFactory(),at:now,last:{at:now,movePct:move},peak:move,worst:move,tradeCount:1,firstEvent:null,samples:{},wallContinuity:candidate.wall?wallContinuity(candidate.wall,book,candidate.side):null};
      if(c.wall){c.wallSamples={};c.wallStudy=new WallStudy(c.side,c.p,book);c.wallStudy.trade(t)}
      this.active.set(c.id,c);this.recent.push({...candidate,at:now,wall:undefined});if(this.recent.length>64)this.recent.shift();
      this.emit('standalone_contact',{id:c.id,source:c.source,side:c.side,levelPrice:c.p,price:t.p,wall:c.wall??null,threshold:c.threshold??null,at:now});
    }
  }
}
// Experimental net-profit retracement trigger. A trigger is not a guaranteed fill.
export function profitProtection(peak,net){
  if(!Number.isFinite(peak)||!Number.isFinite(net)||peak<.20)return {armed:false,trigger:false,floor:null};
  const floor=Math.max(.05,peak-Math.max(.10,peak*.40));
  return {armed:true,trigger:net<=floor,floor};
}
// Experimental trailing net floor. Never loosen an already observed floor.
export function adaptiveProfitFloor(previous,peak,net,efficiency,spread,volatility,adverse=false){
  const prior=Number.isFinite(previous?.floor)?previous.floor:null;
  const strong=!adverse&&efficiency?.state==='favorable_effective'&&efficiency.favorable?.[1]==='effective';
  const weak=adverse||['adverse_effective','sustained_inefficiency','favorable_exhaustion'].includes(efficiency?.state);
  const regime=weak?'weak':strong?'strong':'neutral';
  if(!Number.isFinite(peak)||peak<.20||!Number.isFinite(net))return {floor:prior,armed:prior!==null,trigger:false,regime,hold:false,markAvailable:false};
  const noise=Math.max(.06,Math.min(.18,Math.max(Number.isFinite(spread)?spread*2:0,Number.isFinite(volatility)?volatility*.75:0)));
  const allowance=strong?Math.max(noise,peak*.45):weak?Math.max(noise*.75,peak*.20):Math.max(noise,peak*.32);
  const candidate=Math.max(.05,peak-allowance),floor=Math.max(prior??.05,candidate);
  const trigger=net<=floor;
  return {floor,armed:true,trigger,regime,hold:strong&&!trigger,markAvailable:true,noise,allowance};
}
const exitHorizons=[1000,3000,5000,10000,30000];
// Hypothetical full-position liquidation at future observed books, not actual trades.
export function postExitMark(book,p){
  const side=p.side==='LONG'?'SELL':'BUY',dir=p.side==='LONG'?1:-1;
  const fill=stressFill(sweep(book,side,p.qty),side,p.impactBps??0);
  if(!fill.avg||fill.qty<p.qty*(1-1e-9))return null;
  const net=dir*(fill.usd-p.entryUsd)-(fill.usd+p.entryUsd)*(p.feeBps??6)/10000;
  return {netPct:100*net/p.entryUsd,price:fill.avg};
}
export function updateExitStudy(study,book,now){
  // Freeze each horizon from the last observed book at or before that horizon.
  for(const ms of exitHorizons){
    const end=study.at+ms;
    if(now>end&&!Object.hasOwn(study.samples,ms)){
      const last=study.last;
      study.samples[ms]=last&&end-last.at>=0&&end-last.at<=500&&last.mark?
        {observedMs:last.at-study.at,netPct:last.mark.netPct,deltaPct:last.mark.netPct-study.realizedPct}:null;
    }
  }
  if(now<=study.at+30000&&now>=study.at){
    const mark=postExitMark(book,study.position);
    study.last={at:now,mark};
    if(mark){study.count++;const delta=mark.netPct-study.realizedPct;study.bestDeltaPct=Math.max(study.bestDeltaPct??-Infinity,delta);study.worstDeltaPct=Math.min(study.worstDeltaPct??Infinity,delta)}
  }
  return now>study.at+30000;
}
export class Hunter{
  constructor(key,emit,config){
    Object.assign(this,{key,emit,config,levels:[],book:null,trades:[],used:new Set(),usedZones:[],armed:new Set(),approaches:new Map(),contacts:new Map(),pending:null,pos:null,recovery:null,blocked:false,baseline:[],bucket:null,bucketUsd:0,lastTrade:null,priceSamples:[],lastPriceBucket:null,tradeSizes:[],sizeBucket:null,sizeBase:0,sizeReady:false,chartBars:[],spreadSamples:[],chartSegment:0,eligibility:null,flowWarmUntil:0,tradeFlowInterruptions:0,tradeBufferOverflows:0,depthCache:new Map(),depthCacheBook:null,volatilityCache:null,flowCache:null,impulseCache:null,regimeCache:null,baselineMedian:0,visibleWalls:new VisibleWalls(),exitStudies:new Map(),standalone:new StandaloneStudies((type,data)=>this.log(type,data),()=>('study-'+(this.config.idFactory??randomUUID)()))});
  }
  log(type,data={}){this.emit({type,key:this.key,...data,at:this.eventAt??Date.now()})}
  setLevels(levels,now=Date.now()){
    this.eventAt=now;
    this.config.record?.({kind:'levels',key:this.key,at:now,levels});
    this.levels=levels;
    const active=new Set(levels.filter(l=>this.levelAllowed(l)).map(l=>l.id));
    for(const id of this.armed)if(!active.has(id))this.armed.delete(id);
    for(const id of this.approaches.keys())if(!active.has(id))this.approaches.delete(id);
    if(this.pending?.kind==='entry'&&this.pending.levelId&&!active.has(this.pending.levelId)){this.log('order_rejected',{id:this.pending.id,reason:'level_invalidated',order:this.pending});this.pending=null}
    for(const c of this.contacts.values())if(!active.has(c.level.id))c.invalidated=true;
    this.log('levels',{levels});
  }
  setEligibility(e,now=Date.now()){
    this.eventAt=now;
    const previouslyExpired=this.config.marketFilter&&this.eligibility?.allowed===true&&now>=this.eligibility.until;
    this.eligibility=e;this.config.record?.({kind:'eligibility',key:this.key,at:now,eligibility:e});
    if(previouslyExpired||!this.marketAllowed(now)){
      this.standalone.abort('market_filter',now);
      for(const c of this.contacts.values())if(c.corridorStudy&&now-c.corridorStudy.at<=10000)c.corridorStudy.aborted='market_filter';
      this.armed.clear();this.approaches.clear();for(const c of this.contacts.values())c.invalidated=true;
      if(this.pending?.kind==='entry'){this.log('order_rejected',{id:this.pending.id,reason:'market_filter_interrupted',order:this.pending});this.pending=null}
    }
  }
  marketAllowed(now){return !this.config.marketFilter||(this.eligibility?.allowed===true&&now<this.eligibility.until)}
  freshBook(now){return this.book&&now>=this.book.at&&now-this.book.at<=1000&&Math.abs(now-this.book.exchangeAt)<=2500}
  flowReady(now){return now>=this.flowWarmUntil&&(this.flowWarmUntil===0||this.baseline.length>=10)}
  fresh(now){
    return this.flowReady(now)&&this.freshBook(now)&&this.lastTrade&&now>=this.lastTrade.at&&now-this.lastTrade.at<=1500&&Math.abs(now-this.lastTrade.exchangeAt)<=2500;
  }
  depthFor(l){if(this.depthCacheBook!==this.book){this.depthCacheBook=this.book;this.depthCache.clear()}const key=l.side+':'+l.p;if(!this.depthCache.has(key))this.depthCache.set(key,depthMetrics(this.book,l));return this.depthCache.get(key)}
  sampledVolatility(){if(this.volatilityCache===null)this.volatilityCache=median(this.priceSamples.slice(1).map((p,i)=>Math.abs(pct(p,this.priceSamples[i]))));return this.volatilityCache}
  levelAllowed(l){return !this.config.freshLevelsOnly||l.freshness==='fresh_observed'}
  seen(l,now){return this.used.has(l.id)||this.usedZones.some(z=>z.side===l.side&&now-z.at<86400000&&Math.abs(pct(l.p,z.p))<0.12)}
  consume(l,now){this.used.add(l.id);this.usedZones=this.usedZones.filter(z=>now-z.at<86400000);this.usedZones.push({side:l.side,p:l.p,at:now});this.armed.delete(l.id);this.approaches.delete(l.id)}
  updateBaseline(t,now){const bucket=Math.floor(now/1000);if(this.bucket!==null&&bucket>this.bucket){this.baseline.push(this.bucketUsd);for(let i=1;i<Math.min(60,bucket-this.bucket);i++)this.baseline.push(0);this.baseline=this.baseline.slice(-60);this.baselineMedian=median(this.baseline);this.bucketUsd=0}this.bucket=bucket;this.bucketUsd+=t.usd}
  restorePosition(position,now=Date.now()){
    const p={...position};
    if(!p.id||!['LONG','SHORT'].includes(p.side)||![p.entry,p.qty,p.remaining,p.entryUsd,p.exitUsd,p.at,p.stop].every(Number.isFinite)||p.entry<=0||p.qty<=0||p.remaining<0||p.remaining>p.qty||p.entryUsd<=0||p.exitUsd<0||p.stop<=0)throw Error('Invalid recovery position');
    if(p.remaining===0&&p.exitUsd<=0)throw Error('Missing recorded exit proceeds');
    if(p.chart)p.chart={...p.chart,gap:true};
    if(p.exitDecision){p.exitExecution={...p.exitExecution,interrupted:true}}
    if(p.remaining<p.qty&&!p.exitLiquidity)p.exitLiquidityStats={...p.exitLiquidityStats,legacyUnknown:true};
    this.recovery=p;this.blocked=true;this.pending=null;this.pos=null;this.eventAt=now;
    this.log('recovery_wait',{id:p.id,position:p});
  }
  reset(reason,now=Date.now()){
    this.eventAt=now;
    this.config.record?.({kind:'reset',key:this.key,at:now,reason});
    this.chartSegment++;this.chartBars=[];this.spreadSamples=[];this.standalone.abort(reason,now);this.visibleWalls=new VisibleWalls();
    for(const study of this.exitStudies.values())this.log('post_exit_aborted',{id:study.id,reason,samples:study.samples});
    this.exitStudies.clear();
    if(this.pos){if(this.pos.exitDecision)this.pos.exitExecution={...this.pos.exitExecution,interrupted:true};if(this.pos.chart)this.pos.chart.gap=true;this.log('unresolved',{reason,position:this.pos});this.blocked=true;if(this.config.recoverPositions)this.recovery={...this.pos};this.pos=null}
    if(this.pending)this.log('order_rejected',{reason,order:this.pending});
    for(const c of this.contacts.values()){if(c.corridorStudy&&now-c.corridorStudy.at<=10000)c.corridorStudy.aborted=reason;this.log('contact_aborted',{reason,id:c.id,level:c.level,samples:c.samples,signaled:c.signaled,entryEvaluations:c.entryEvaluations??0,rejectionCounts:c.rejectionCounts,lastRejectionReasons:c.lastRejectionReasons??[],corridorMotion:c.corridorStudy?.snapshot()??null})}
    this.book=null;this.depthCache.clear();this.depthCacheBook=null;this.volatilityCache=null;this.pending=null;this.contacts.clear();this.trades=[];this.flowCache=null;this.impulseCache=null;this.regimeCache=null;this.baseline=[];this.baselineMedian=0;this.bucket=null;this.bucketUsd=0;this.armed.clear();this.approaches.clear();this.lastTrade=null;this.priceSamples=[];this.lastPriceBucket=null;this.tradeSizes=[];this.sizeBucket=null;this.sizeBase=0;this.sizeReady=false;
  }
  invalidateTradeFlow(reason,now,record=true){
    this.eventAt=now;
    if(record)this.config.record?.({kind:'trade_gap',key:this.key,at:now,reason});
    this.flowWarmUntil=Math.max(this.flowWarmUntil,now+11000);this.tradeFlowInterruptions++;
    if(reason==='trade_buffer_overflow')this.tradeBufferOverflows++;
    this.standalone.abort(reason,now);
    if(this.pending?.kind==='entry'){this.log('order_rejected',{id:this.pending.id,reason,order:this.pending});this.pending=null}
    for(const c of this.contacts.values()){if(c.corridorStudy)c.corridorStudy.aborted=reason;this.log('contact_aborted',{id:c.id,reason,level:c.level,samples:c.samples,signaled:c.signaled,entryEvaluations:c.entryEvaluations??0,rejectionCounts:c.rejectionCounts,lastRejectionReasons:c.lastRejectionReasons??[],corridorMotion:c.corridorStudy?.snapshot()??null})}
    this.contacts.clear();this.armed.clear();this.approaches.clear();this.trades=[];this.lastTrade=null;
    this.flowCache=null;this.impulseCache=null;this.regimeCache=null;this.baseline=[];this.baselineMedian=0;this.bucket=null;this.bucketUsd=0;
    this.priceSamples=[];this.lastPriceBucket=null;this.volatilityCache=null;this.tradeSizes=[];this.sizeBucket=null;this.sizeBase=0;this.sizeReady=false;
    this.chartSegment++;this.chartBars=[];if(this.pos?.chart)this.pos.chart.gap=true;
    this.log('trade_flow_interrupted',{reason,warmUntil:this.flowWarmUntil,position:this.pos?.id??null});
  }
  pruneTradeWindow(now){
    let expired=0;while(expired<this.trades.length&&now-this.trades[expired].at>1000)expired++;
    if(expired){this.trades.splice(0,expired);this.flowCache=null;this.impulseCache=null;this.regimeCache=null}
  }
  onBook(book,now=Date.now()){
    this.eventAt=now;
    this.config.record?.({kind:'book',key:this.key,at:now,book});
    if(!book||Math.abs(now-book.exchangeAt)>2500){this.reset('invalid_or_stale_book',now);return}
    this.pruneTradeWindow(now);
    const previous=this.book;this.book=book;this.depthCache.clear();this.depthCacheBook=book;this.visibleWalls.update(book,now);
    if(this.config.standaloneResearch){if(!this.marketAllowed(now)||this.config.researchAllowed?.()===false)this.standalone.abort('research_not_allowed',now);else if(this.freshBook(now))this.standalone.book(book,now)}
    const spreadAt=Math.floor(now/1000)*1000;
    if(this.spreadSamples.at(-1)?.at!==spreadAt){this.spreadSamples.push({at:spreadAt,spread:book.spread});if(this.spreadSamples.length>60)this.spreadSamples.shift()}
    if(this.freshBook(now))for(const [id,study] of this.exitStudies){if(updateExitStudy(study,book,now)){this.log('post_exit_outcome',{id,exitReason:study.reason,realizedPct:study.realizedPct,samples:study.samples,count:study.count,bestDeltaPct:study.bestDeltaPct,worstDeltaPct:study.worstDeltaPct});this.exitStudies.delete(id)}}
    if(this.recovery&&this.freshBook(now)){
      this.pos=this.recovery;this.recovery=null;this.blocked=false;
      this.log('recovery_resumed',{id:this.pos.id,position:this.pos,gapUnknown:true});
      this.pending={kind:'exit',due:now+this.config.latency,reason:'recovery_exit'};
      if(this.pos.remaining<=this.pos.qty*1e-9){this.pending=null;this.closePosition('recovery_exit',this.pos);return}
    }
    if(this.blocked)return;
    for(const [id,a] of this.approaches)if(now-(a.lastAt??a.at)>30000){this.approaches.delete(id);this.armed.delete(id);this.log('approach_aborted',{levelId:id,reason:'inactive_approach'})}
    for(const c of this.contacts.values()){
      if(now-c.at>60000){this.finishContact(c);continue}
      if(c.corridorStudy&&now-c.corridorStudy.at<=10000){if(!this.marketAllowed(now)||this.config.researchAllowed?.()===false)c.corridorStudy.aborted='research_not_allowed';else if(this.freshBook(now))c.corridorStudy.book(book,now,this.lastTrade)}
      const d=this.depthFor(c.level);c.minDepth=Math.min(c.minDepth,d.nearUsd);c.maxDepth=Math.max(c.maxDepth,d.nearUsd);c.depthUpdates++;
      if(c.depthAdverse>0&&now-c.lastDepthAt<=500&&d.nearUsd>=c.lastDepth*0.9&&c.lastDepth>0){c.replenishProxy+=Math.min(c.depthAdverse,d.nearUsd);c.replenishEvents++}
      const matched=matchDepthInterval(c.depthPrints,previous,book);
      c.depthPrints=matched.carry;c.depthAttribution.lateUsd+=matched.lateUsd;c.depthAttribution.windowUsd+=matched.matchedWindowUsd;c.depthAttribution.unknownUsd+=matched.unknownUsd;
      if(matched.valid){const w=wallChanges(previous,book,c.level,matched.traded);for(const k of Object.keys(w))c.wallFlow[k]=(c.wallFlow[k]??0)+w[k];if(w.replenished>0)c.matchedRefillCycles++}
      c.depthAdverse=0;c.lastDepth=d.nearUsd;c.lastDepthAt=now;
    }
    if(this.pending?.kind==='entry'&&!this.marketAllowed(now)){this.log('order_rejected',{reason:'market_filter',order:this.pending});this.pending=null}
    if(this.pending?.kind==='entry'&&this.config.researchAllowed?.()===false){this.log('order_rejected',{reason:'storage_guard',order:this.pending});this.pending=null}
    if(this.pending?.kind==='entry'&&now>this.pending.due+1000){this.log('order_rejected',{reason:'execution_timeout',order:this.pending});this.pending=null}
    if(this.pending&&now>=this.pending.due&&(this.pending.kind==='exit'?this.freshBook(now):this.fresh(now)))this.execute(now);
    const currentMark=this.pos&&this.freshBook(now)?executableMark(book,this.pos,this.config):null;
    if(this.pos&&this.freshBook(now))this.config.markExposure?.(this.pos.id,currentMark,now);
    if(this.pos&&!this.pending&&this.freshBook(now)){
      const p=this.pos,long=p.side==='LONG',mark=long?book.bids[0][0]:book.asks[0][0],move=pct(mark,p.entry)*(long?1:-1);
      p.peak=Math.max(p.peak,move);
      const markNet=currentMark;
      if(markNet){p.peakNetPct=Math.max(p.peakNetPct??-Infinity,markNet.netPct);p.worstNetPct=Math.min(p.worstNetPct??Infinity,markNet.netPct)}
      const regime=this.regime(p.side,now);
      const adverse=regime.reversal&&markNet&&markNet.netPct>0&&p.peakNetPct-markNet.netPct>=0.06;
      const protection=profitProtection(p.peakNetPct,markNet?.netPct),impulse=this.impulse(p.side,now);
      if(p.impulseState!==impulse.state){p.impulseState=impulse.state;if(['accelerating','stalled','renewed_pressure'].includes(impulse.state)){p.impulseTransitions??={};p.impulseTransitions[impulse.state]=(p.impulseTransitions[impulse.state]??0)+1}}
      const efficiency=flowEfficiency(this.flowReady(now)?this.trades:[],p.side,now,this.baselineMedian,book.spread,p.at);
      if(p.flowEfficiencyState!==efficiency.state){p.flowEfficiencyState=efficiency.state;if(efficiency.state!=='insufficient'){p.flowEfficiencyTransitions??={};p.flowEfficiencyTransitions[efficiency.state]=(p.flowEfficiencyTransitions[efficiency.state]??0)+1}}
      const efficiencyExit=this.config.efficiencyExit&&markNet&&markNet.netPct>0&&p.peakNetPct>=.15&&p.peakNetPct-markNet.netPct>=.06&&['sustained_inefficiency','favorable_exhaustion','adverse_effective'].includes(efficiency.state);
      // A planned target must be executable for the entire remaining position.
      // Legacy/manual positions without an absolute target retain their historical rule.
      const targetReached=Number.isFinite(p.targetPrice)?!!markNet&&(long?markNet.price>=p.targetPrice:markNet.price<=p.targetPrice):move>=(p.target??0.65);
      let adaptive=null;
      if(this.config.adaptiveProfit){
        const prior=p.adaptiveProfit;
        adaptive=adaptiveProfitFloor(prior,p.peakNetPct,markNet?.netPct,efficiency,book.spread,p.profile?.medianRangePct,regime.reversal);
        p.adaptiveProfit={...adaptive,heldFades:prior?.heldFades??0};
      }
      const rawFade=p.peak>=Math.max(0.25,(p.target??0.65)*0.55)&&p.peak-move>=Math.max(0.08,(p.target??0.65)*0.28);
      // Only suppress legacy raw-price fade; never suppress stop, target, time or other enabled exits.
      const reason=(long?mark<=p.stop:mark>=p.stop)?'stop':targetReached?'target':rawFade&&!adaptive?.hold?'reaction_fade':adverse?'flow_reversal':efficiencyExit?'flow_efficiency_fade':this.config.profitProtection&&protection.trigger?'profit_retracement':adaptive?.trigger?'adaptive_profit_floor':now-p.at>=15000?'time_stop':null;
      if(!reason&&rawFade&&adaptive?.hold)p.adaptiveProfit.heldFades++;
      if(reason){p.exitDecision={at:now,reason,mark,executablePrice:markNet?.price??null,netPct:markNet?.netPct??null,remaining:p.remaining,exitUsd:p.exitUsd};p.exitExecution={attempts:0,fillCount:0,firstFillAt:null,lastFillAt:null,interrupted:false};this.log('exit_signal',{id:p.id,reason,mark,move,net:markNet?.netPct??null,regime,protection,impulse,efficiency,adaptiveProfit:p.adaptiveProfit??null,exitDecision:p.exitDecision});this.pending={kind:'exit',due:now+this.config.latency,reason}}
    }
  }
  onTrade(t,now=Date.now()){
    this.eventAt=now;
    this.config.record?.({kind:'trade',key:this.key,at:now,trade:t});
    if(![t.p,t.q,t.exchangeAt,now].every(Number.isFinite)||t.p<=0||t.q<=0||!['BUY','SELL'].includes(t.side)||Math.abs(now-t.exchangeAt)>2500)return;
    this.pruneTradeWindow(now);
    if(this.trades.length>=(this.config.maxTradePrints??16384))this.invalidateTradeFlow('trade_buffer_overflow',now,false);
    const previousTrade=this.lastTrade;
    t={...t,at:now,usd:t.p*t.q};this.lastTrade=t;
    appendTradeBar(this.chartBars,t,now);
    if(this.pos?.chart)appendTradeBar(this.pos.chart.bars,t,now);
    // Baseline sampled at most once every 50ms; excludes the current print.
    const sb=Math.floor(now/50);if(sb!==this.sizeBucket){this.sizeBucket=sb;this.sizeBase=median(this.tradeSizes);this.sizeReady=this.tradeSizes.length>=20;this.tradeSizes.push(t.usd);if(this.tradeSizes.length>120)this.tradeSizes.shift()}
    t.anomalyRatio=this.sizeBase>0?t.usd/this.sizeBase:0;t.anomalous=this.sizeReady&&t.anomalyRatio>=5;
    this.trades.push(t);this.flowCache=null;this.impulseCache=null;this.regimeCache=null;
    this.pruneTradeWindow(now);
    this.updateBaseline(t,now);
    const pb=Math.floor(now/250);if(pb!==this.lastPriceBucket){this.volatilityCache=null;this.lastPriceBucket=pb;this.priceSamples.push(t.p);if(this.priceSamples.length>40)this.priceSamples.shift()}
    if(this.blocked||!this.flowReady(now))return;
    if(this.config.standaloneResearch){
      if(!this.marketAllowed(now)||this.config.researchAllowed?.()===false)this.standalone.abort('research_not_allowed',now);
      else if(this.fresh(now))this.standalone.trade(previousTrade,t,this.book,this.visibleWalls,this.levels,now,true,this.trades,this.baselineMedian);
      else this.standalone.abort('stale_book',now);
    }
    for(const c of this.contacts.values())this.evaluate(c,t,now);
    if(!this.marketAllowed(now)){this.armed.clear();this.approaches.clear();for(const c of this.contacts.values())c.invalidated=true;return}
    if(!this.fresh(now)||this.config.researchAllowed?.()===false)return;
    for(const l of this.levels){
      if(!this.levelAllowed(l)||this.seen(l,now))continue;
      const distance=pct(t.p,l.p)*(l.side==='LONG'?1:-1);
      if(distance>0.4){this.armed.add(l.id);this.approaches.delete(l.id);continue}
      if(!this.armed.has(l.id))continue;
      if(distance<-0.25){this.consume(l,now);this.log('level_skipped',{level:l,reason:'rapid_through_level',price:t.p});continue}
      let ap=this.approaches.get(l.id);
      if(!ap){ap={at:now,price:t.p,minDistance:distance,depth:this.depthFor(l),wallEvidence:this.visibleWalls.near(l,now),ticks:0,low:distance,high:distance,lowAt:now,bounces:[]};this.approaches.set(l.id,ap);this.log('approach',{level:l,distance,price:t.p,depth:ap.depth})}
      ap.minDistance=Math.min(ap.minDistance,distance);ap.ticks++;ap.lastAt=now;updateApproach(ap,distance,now);
      // A near miss is still an approach, not a consumed test.
      if(distance>0)continue;
      this.consume(l,now);
      if(this.contacts.size>=32){this.log('level_skipped',{level:l,reason:'contact_capacity',price:t.p});continue}
      const d=this.depthFor(l);
      const c={id:(this.config.idFactory??randomUUID)(),level:l,at:now,extreme:t.p,startDepth:d,minDepth:d.nearUsd,maxDepth:d.nearUsd,depthUpdates:0,signaled:false,peak:Math.max(0,distance),worst:Math.min(0,distance),samples:{},preFlow:this.flow(l,1000,now),approach:ap,lastAt:now,lastPrice:t.p,rejectionCounts:{},tradeCount:1,postAdverse:0,postFavorable:0,latestEvidence:null,lastDepth:d.nearUsd,lastDepthAt:now,depthAdverse:0,replenishProxy:0,replenishEvents:0,depthPrints:[],depthAttribution:{lateUsd:0,windowUsd:0,unknownUsd:0,overflowUsd:0},wallFlow:{removed:0,matched:0,unexplained:0,replenished:0,added:0,unknown:0},largeAdverse:0,largeFavorable:0,nearAdverseUsd:0,matchedRefillCycles:0,profile:this.config.contextualReaction?contextualReactionProfile(this.chartBars,this.spreadSamples,now):reactionProfile(this.chartBars,now,this.config.adaptiveReaction===true)};
      this.contacts.set(c.id,c);this.log('contact',{...c,contactAt:c.at,price:t.p,spread:this.book.spread});
    }
  }
  sample(c,age){
    for(const ms of [100,250,500,1000,2000,3000,5000,10000,30000,60000])if(age>ms&&!(ms in c.samples))c.samples[ms]={observedMs:c.lastAt-c.at,peak:c.peak,worst:c.worst,lastPrice:c.lastPrice};
  }
  finishContact(c){this.sample(c,60001);const {corridorStudy,depthPrints,...row}=c;this.log('contact_outcome',{...row,pendingDepthPrints:depthPrints.length,pendingDepthUsd:depthPrints.reduce((sum,t)=>sum+t.p*t.q,0),corridorMotion:corridorStudy?.snapshot()??null,contactAt:c.at,complete:true,scenario:c.scenario??reactionType(c.worst,pct(c.lastPrice,c.level.p)*(c.level.side==='LONG'?1:-1),pct(c.lastPrice,c.extreme)*(c.level.side==='LONG'?1:-1),c.profile.minRebound)});this.contacts.delete(c.id)}
  flow(l,ms,now){
    if(!this.flowCache||this.flowCache.at!==now)this.flowCache={at:now,windows:tradeFlowWindows(this.trades,now)};
    const w=this.flowCache.windows[ms];
    if(!w)throw Error('Unsupported flow window '+ms);
    return l.side==='LONG'?{adverse:w.sell,favorable:w.buy}:{adverse:w.buy,favorable:w.sell};
  }
  regime(side,now){
    if(!this.regimeCache||this.regimeCache.at!==now)this.regimeCache={at:now,bySide:{}};
    return this.regimeCache.bySide[side]??=flowRegime(this.flowReady(now)?this.trades:[],side,now);
  }
  impulse(side,now){
    if(!this.impulseCache||this.impulseCache.at!==now)this.impulseCache={at:now,bySide:{}};
    return this.impulseCache.bySide[side]??=impulseEvidence(this.flowReady(now)?this.trades:[],side,now,this.baselineMedian);
  }
  evaluate(c,t,now){
    const l=c.level,long=l.side==='LONG',age=now-c.at;
    this.sample(c,age);
    if(age>60000){this.finishContact(c);return}
    c.extreme=long?Math.min(c.extreme,t.p):Math.max(c.extreme,t.p);
    const rebound=pct(t.p,c.extreme)*(long?1:-1),move=pct(t.p,l.p)*(long?1:-1);
    c.peak=Math.max(c.peak,move);c.worst=Math.min(c.worst,move);
    c.lastAt=now;c.lastPrice=t.p;c.tradeCount++;
    if(c.corridorStudy&&now-c.corridorStudy.at<=10000){if(!this.marketAllowed(now)||this.config.researchAllowed?.()===false||!this.fresh(now))c.corridorStudy.aborted='research_or_feed_interrupted';else c.corridorStudy.trade(t,now)}
    if(t.side===(long?'SELL':'BUY')){c.postAdverse+=t.usd;if(t.anomalous)c.largeAdverse+=t.usd;if(Math.abs(move)<=0.15){c.depthAdverse+=t.usd;c.nearAdverseUsd+=t.usd;if(c.depthPrints.length<4096)c.depthPrints.push({p:t.p,q:t.q,exchangeAt:t.exchangeAt});else c.depthAttribution.overflowUsd+=t.usd}}else {c.postFavorable+=t.usd;if(t.anomalous)c.largeFavorable+=t.usd}
    if(c.signaled&&this.pending?.kind==='entry'&&this.pending.id===c.id&&this.pending.entryTiming?.mode==='impulse'&&move<0){c.invalidated=true;this.log('order_rejected',{id:c.id,reason:'lost_reclaim_during_impulse_delay',order:this.pending});this.pending=null}
    if(c.signaled||c.invalidated||age>c.profile.maxWindowMs||age<100||!this.marketAllowed(now)||this.config.researchAllowed?.()===false)return;
    c.entryEvaluations=(c.entryEvaluations??0)+1;
    if(!this.fresh(now)){c.lastRejectionReasons=['stale_book'];c.rejectionCounts.stale_book=(c.rejectionCounts.stale_book??0)+1;return}
    const flow=this.flow(l,250,now),depth=this.depthFor(l),base=this.baselineMedian;
    // Only prints received after contact can confirm the reaction. Include the contact-second
    // stream in preFlow, but never let its favorable prints certify a post-contact reversal.
    const postFlow={favorable:0,adverse:0};
    for(const print of this.trades){if(print.at<=c.at||now-print.at>250||now<print.at)continue;postFlow[print.side===(long?'BUY':'SELL')?'favorable':'adverse']+=print.usd}
    const evidence={rebound,move,flow,postFlow,depth,windows:Object.fromEntries([100,250,500,1000].map(ms=>[ms,this.flow(l,ms,now)])),baseline:base,spread:this.book.spread,depthUpdates:c.depthUpdates,minDepth:c.minDepth,maxDepth:c.maxDepth,postAdverse:c.postAdverse,postFavorable:c.postFavorable,approachMs:c.at-c.approach.at,bookAgeMs:now-this.book.at,bookExchangeAt:this.book.exchangeAt,tradeExchangeAt:t.exchangeAt,adverseProgressPct:c.worst,wallRatio:depth.wallRatio};
    const plan=reactionPlan({level:l,levels:this.levels,price:t.p,extreme:c.extreme,spread:this.book.spread,feeBps:this.config.feeBps??6,impactBps:this.config.impactBps??3,volatility:this.sampledVolatility(),stopBufferScale:this.config.stopBufferScale??1});
    const pressure=compression(c.approach);
    const absorption={replenishProxy:c.replenishProxy,replenishEvents:c.replenishEvents,adverseUsd:c.nearAdverseUsd,normalizedAdverse:base>0?c.nearAdverseUsd/base:0,depthRetention:c.startDepth.nearUsd>0?depth.nearUsd/c.startDepth.nearUsd:0};
    const scenario=reactionType(c.worst,move,rebound,c.profile.minRebound),wallFlow={...c.wallFlow};
    const adaptiveRebound=c.profile.minRebound;
    const regime=this.regime(l.side,now);
    const replenishment={priceMatchedUsd:wallFlow.replenished,ratio:c.postAdverse>0?wallFlow.replenished/c.postAdverse:0,repeatProxy:c.replenishEvents>=2&&wallFlow.replenished>0};
    const absorptionRate=absorptionSpeed(c,base,now),impulse=this.impulse(l.side,now);
    Object.assign(evidence,{plan,pressure,absorption,absorptionRate,regime,impulse,replenishment,scenario,wallFlow,depthAttribution:{...c.depthAttribution,pendingUsd:c.depthPrints.reduce((sum,t)=>sum+t.p*t.q,0)},profile:c.profile,round:l.round??roundPriceEvidence(l.p),visibleWall:this.visibleWalls.near(l,now),approachWall:c.approach.wallEvidence,wallContinuity:wallContinuity(c.approach.wallEvidence?.persistent??c.approach.wallEvidence?.largest,this.book,l.side),largeAdverse:c.largeAdverse,largeFavorable:c.largeFavorable,tradeSizeMedian:this.sizeBase});
    evidence.quality=signalQuality(l,evidence,age);c.latestEvidence=evidence;
    // Preserve the earliest fully qualified reaction as an observation, not an order.
    // A later impulse must consist of prints strictly after that observation.
    if(c.firstQualified&&this.config.entryTiming==='impulse'){
      const later=impulseEvidence(this.trades.filter(p=>p.at>c.firstQualified.at),l.side,now,base);
      evidence.entryTiming={mode:'impulse',firstQualifiedAt:c.firstQualified.at,waitMs:now-c.firstQualified.at,impulse:later};
      if(move<0||regime.reversal||later.renewedPressure){c.invalidated=true;c.lastRejectionReasons=['reaction_failed_while_waiting'];c.rejectionCounts.reaction_failed_while_waiting=(c.rejectionCounts.reaction_failed_while_waiting??0)+1;this.log('entry_wait_aborted',{id:c.id,reason:'renewed_pressure_or_lost_reclaim',move,firstQualifiedAt:c.firstQualified.at});return}
    }
    const reasons=[];
    if(this.baseline.length<10||base<=0)reasons.push('baseline_warmup');
    if(c.preFlow.adverse<Math.max(100,base*0.35))reasons.push('weak_adverse_flow');
    if(rebound<adaptiveRebound||move<0||move>c.profile.maxChase)reasons.push('reaction_price');
    if(flow.favorable<Math.max(50,flow.adverse*1.2)||postFlow.favorable<Math.max(50,postFlow.adverse*1.2))reasons.push('flow_not_reversed');
    if(c.depthUpdates<1||c.startDepth.nearUsd<=0||depth.nearUsd<c.startDepth.nearUsd*0.8||depth.nearUsd<=0)reasons.push('depth_not_supported');
    if(this.book.spread>c.profile.spreadLimit)reasons.push('spread');
    if(c.worst<-c.profile.maxBreak)reasons.push('breakthrough');
    if(pressure.highRisk)reasons.push('compression');
    if(wallFlow.unexplained>Math.max(c.startDepth.nearUsd*0.65,wallFlow.replenished*2)&&depth.nearUsd<c.startDepth.nearUsd*0.9)reasons.push('liquidity_withdrawal_proxy');
    if(scenario==='below_level'||scenario==='deep_break')reasons.push('not_reclaimed');
    if(c.nearAdverseUsd<Math.max(50,base*0.12)||c.replenishEvents<1)reasons.push('absorption_unconfirmed');
    if(this.config.matchedAbsorptionOnly&&(c.matchedRefillCycles<1||!(absorptionRate.refillRatio>=.25)))reasons.push('matched_absorption_unconfirmed');
    if(regime.reversal)reasons.push('persistent_adverse_flow');
    if(!plan.eligible)reasons.push('insufficient_net_room');
    if(reasons.length){c.lastRejectionReasons=reasons;for(const r of reasons)c.rejectionCounts[r]=(c.rejectionCounts[r]??0)+1;return}
    evidence.flowEfficiency=flowEfficiency(this.trades,l.side,now,base,this.book.spread,c.at);
    evidence.opposingDepth=opposingDepthEvidence(this.book,l.side,t.p,plan,this.visibleWalls,now,postFlow.favorable);
    if(this.config.corridorResearch&&!c.corridorStudy&&evidence.opposingDepth?.state==='observed_obstacle')c.corridorStudy=new CorridorStudy(l.side,t.p,evidence.opposingDepth.requiredPrice,evidence.opposingDepth.minObstacleUsd,this.book,now);
    if(c.corridorStudy)evidence.corridorMotion=c.corridorStudy.snapshot();
    if(this.config.opposingWallGuard&&evidence.opposingDepth?.state==='observed_obstacle'){c.lastRejectionReasons=['opposing_wall'];c.rejectionCounts.opposing_wall=(c.rejectionCounts.opposing_wall??0)+1;return}
    if(!c.firstQualified){
      c.firstQualified={at:now,price:t.p,move,quality:evidence.quality.score};
      if(this.config.entryTiming==='impulse')this.log('entry_wait',{id:c.id,level:l,firstQualified:c.firstQualified});
    }
    if(this.config.entryTiming==='impulse'){
      if(!evidence.entryTiming?.impulse.acceleration){c.lastRejectionReasons=['waiting_for_impulse'];c.rejectionCounts.waiting_for_impulse=(c.rejectionCounts.waiting_for_impulse??0)+1;return}
    }else evidence.entryTiming={mode:'reaction',firstQualifiedAt:c.firstQualified.at,waitMs:0};
    c.lastRejectionReasons=[];c.signaled=true;c.scenario=scenario;c.signalQuality=evidence.quality;this.log('signal',{id:c.id,level:l,price:t.p,evidence});
    if(this.config.mode==='paper'){
      if((this.config.minQuality??0)>evidence.quality.score){this.log('order_rejected',{id:c.id,reason:'quality_threshold',quality:evidence.quality});return}
      if(this.pos||this.pending){this.log('order_rejected',{id:c.id,reason:'symbol_busy'});return}
      this.pending={kind:'entry',id:c.id,levelId:l.id,side:l.side,due:now+this.config.latency,signalPrice:t.p,stop:plan.stop,target:plan.target,plan,scenario,levelTf:l.tf??'unknown',levelScore:l.score??null,levelPrice:l.p,contactAt:c.at,signalAt:now,quality:evidence.quality,profile:c.profile,signalDepthUsd:depth.nearUsd,entryTiming:evidence.entryTiming,opposingDepth:evidence.opposingDepth,flowEfficiency:evidence.flowEfficiency,impulseState:impulse.state,levelContext:{tf:l.tf??'unknown',session:l.session??null,round:evidence.round?.near??false,confluence:(l.sources?.length??1)>1,historyCoverage:l.historyReview?.coverage??'unknown',freshness:l.freshness??'uncertain',actualTouches:l.actualTouches??null,touches:l.touches??null}};
    }
  }
  closePosition(reason,p){
    const gross=(p.exitUsd-p.entryUsd)*(p.side==='LONG'?1:-1),fees=(p.exitUsd+p.entryUsd)*(p.feeBps??this.config.feeBps)/10000;
    const net=gross-fees;
    if(p.exitDecision&&p.exitExecution){const x=p.exitExecution,d=p.exitDecision,comparable=!x.interrupted&&reason===d.reason&&p.entryUsd>0&&Number.isFinite(d.netPct);p.exitExecution={...x,comparable,decisionToFirstFillMs:Number.isFinite(x.firstFillAt)?x.firstFillAt-d.at:null,decisionToFinalFillMs:Number.isFinite(x.lastFillAt)?x.lastFillAt-d.at:null,netDeltaPct:comparable?100*net/p.entryUsd-d.netPct:null}}
    this.log('closed',{id:p.id,reason,gross,fees,impactUsd:p.impactUsd,net,position:p});this.pos=null;
    if(p.entryUsd>0&&p.qty>0&&Number.isFinite(net)){
      if(this.exitStudies.size>=16){const [id,old]=this.exitStudies.entries().next().value;this.log('post_exit_aborted',{id,reason:'study_capacity',samples:old.samples});this.exitStudies.delete(id)}
      this.exitStudies.set(p.id,{id:p.id,reason,at:this.eventAt,realizedPct:100*net/p.entryUsd,position:{side:p.side,qty:p.qty,entryUsd:p.entryUsd,feeBps:p.feeBps??this.config.feeBps,impactBps:p.impactBps??this.config.impactBps},samples:{},last:null,count:0,bestDeltaPct:null,worstDeltaPct:null});
    }
  }
  execute(now){
    const o=this.pending;if(!o)return;this.pending=null;
    if(o.kind==='entry'){
      if(!this.flowReady(now)){this.log('order_rejected',{id:o.id,reason:'trade_flow_warming',order:o});return}
      if(!this.marketAllowed(now)){this.log('order_rejected',{reason:'market_filter',order:o});return}
      const long=o.side==='LONG';let q=this.config.notional/o.signalPrice;
      const constrained=this.config.exchangeRules===true&&this.key.startsWith('binance:');
      const rules=this.eligibility?.rules,mark=this.eligibility?.mark;
      if(constrained&&(!validRules(rules)||!Number.isFinite(mark?.price)||mark.price<=0||!Number.isFinite(mark.at)||now<mark.at||now-mark.at>=120000)){this.log('order_rejected',{id:o.id,reason:'exchange_rules_or_mark_unavailable',order:o});return}
      let roundedPlan=null;
      if(constrained){roundedPlan=gridPlan(o.stop,o.signalPrice*(1+(long?1:-1)*o.target/100),o.side,rules);if(!roundedPlan){this.log('order_rejected',{id:o.id,reason:'exchange_price_grid',order:o});return}o.stop=roundedPlan.stop}
      if(o.levelId){
        const c=this.contacts.get(o.id),l=this.levels.find(l=>l.id===o.levelId),mark=long?this.book.bids[0][0]:this.book.asks[0][0];
        const distance=l?pct(mark,l.p)*(long?1:-1):null;
        const depth=l?this.depthFor(l):null;
        const reason=!c||c.invalidated||!l||!this.levelAllowed(l)?'level_invalidated':now-c.at>c.profile.maxWindowMs?'reaction_expired_after_signal':c.worst<-c.profile.maxBreak?'breakthrough_after_signal':distance<0?'lost_reclaim_after_signal':this.book.spread>c.profile.spreadLimit?'spread_after_signal':!depth||depth.nearUsd<=0||depth.nearUsd<o.signalDepthUsd*.8?'depth_lost_after_signal':this.regime(o.side,now).reversal?'flow_reversed_after_signal':o.entryTiming?.mode==='impulse'&&impulseEvidence(this.trades.filter(p=>p.at>o.entryTiming.firstQualifiedAt),o.side,now,this.baselineMedian).renewedPressure?'renewed_pressure_after_signal':null;
        if(reason){this.log('order_rejected',{id:o.id,reason,order:o,executionEvidence:{distance,depth,spread:this.book.spread}});return}
      }
      const side=long?'BUY':'SELL';
      let sizing=null;
      if(this.config.dynamicSizing){
        sizing=sizeByRisk(this.book,o,this.config,this.config.sizingBudget?.(now));
        if(!sizing){this.log('order_rejected',{id:o.id,reason:'dynamic_size_unavailable',order:o});return}
        q=sizing.qty;
      }
      if(constrained){q=marketQuantity(q,rules);if(q===null||q*mark.price<rules.minNotional){this.log('order_rejected',{id:o.id,reason:'exchange_market_quantity_or_notional',order:o,rules,mark});return}}
      const fill=constrained?stressFill(sweep(this.book,side,q),side,this.config.impactBps??0):sizing?.fill??stressFill(sweep(this.book,side,q),side,this.config.impactBps??0);
      if(fill.qty<q*(1-1e-9)||!fill.avg||Math.abs(pct(fill.avg,o.signalPrice))>0.20||(long?fill.avg<=o.stop:fill.avg>=o.stop)){
        this.log('order_rejected',{reason:'depth_or_price',order:o,fill});return;
      }
      if(o.levelId){
        const c=this.contacts.get(o.id),distance=pct(fill.avg,c.level.p)*(long?1:-1);
        if(distance>c.profile.maxChase){this.log('order_rejected',{id:o.id,reason:'chase_after_signal',order:o,fill,distance});return}
      }
      const dir=long?1:-1,targetPrice=roundedPlan?.targetPrice??(o.target===undefined?undefined:o.signalPrice*(1+dir*o.target/100)),target=targetPrice===undefined?undefined:dir*pct(targetPrice,fill.avg);
      const cost=2*((this.config.feeBps??6)+(this.config.impactBps??0))/100+this.book.spread,risk=Math.abs(pct(o.stop,fill.avg));
      if(o.plan&&(risk>0.35||target-cost<0.12||target-cost<risk+cost)){this.log('order_rejected',{reason:'net_room_after_delay',order:o,fill});return}
      const opposingDepth=o.plan?opposingDepthEvidence(this.book,o.side,fill.avg,{target,cost,risk},this.visibleWalls,now,this.flow({side:o.side},250,now).favorable):null;
      if(this.config.opposingWallGuard&&opposingDepth?.state==='observed_obstacle'){this.log('order_rejected',{id:o.id,reason:'opposing_wall_after_signal',order:o,opposingDepth});return}
      const stopRisk=stopRiskEstimate(this.book,{side:o.side,entry:fill.avg,qty:fill.qty,stop:o.stop,feeBps:this.config.feeBps??6,impactBps:this.config.impactBps??0});
      if(constrained&&sizing&&(!stopRisk?.available||stopRisk.estimatedLossUsd>sizing.budget.lossUsd||fill.usd>sizing.maxNotional||fill.usd<(this.config.minNotional??10))){this.log('order_rejected',{id:o.id,reason:'exchange_rounded_size_risk',order:o,stopRisk});return}
      if(o.plan){
        const best=long?this.book.bids[0][0]:this.book.asks[0][0];
        if(long?best<=o.stop:best>=o.stop){this.log('order_rejected',{id:o.id,reason:'stop_already_crossed',order:o,stopRisk});return}
        if(!stopRisk?.available){this.log('order_rejected',{id:o.id,reason:'exit_depth_unavailable',order:o,stopRisk});return}
        if((this.config.maxEstimatedStopLossPct??0)>0&&stopRisk.estimatedLossPct>this.config.maxEstimatedStopLossPct){
          this.log('order_rejected',{id:o.id,reason:'estimated_stop_risk',order:o,stopRisk});return;
        }
      }
      const denied=this.config.entryGuard?.(this.key,fill.usd,now,stopRisk);
      if(denied){this.log('order_rejected',{id:o.id,reason:denied,order:o,fill});return}
      this.pos={id:o.id,side:o.side,entry:fill.avg,qty:fill.qty,remaining:fill.qty,entryUsd:fill.usd,exitUsd:0,at:now,stop:o.stop,target,targetPrice:o.plan?targetPrice:null,peak:0,scenario:o.scenario??'unknown',levelTf:o.levelTf??'unknown',levelScore:o.levelScore??null,impactUsd:fill.impactUsd,feeBps:this.config.feeBps,impactBps:this.config.impactBps??0,levelPrice:o.levelPrice,contactAt:o.contactAt,signalAt:o.signalAt,quality:o.quality,profile:o.profile,entryImpulse:o.impulseState??'unknown',entryTiming:o.entryTiming??null,opposingDepth:opposingDepth??null,signalOpposingDepth:o.opposingDepth??null,entryFlowEfficiency:o.flowEfficiency??null,exchangeRules:constrained?{...rules}:null,entryMarkReference:constrained?{...mark}:null,stopRisk,sizing:sizing?{mode:'risk',budget:sizing.budget,maxNotional:sizing.maxNotional,actualNotional:fill.usd}:null,levelContext:o.levelContext??null,chart:{intervalMs:1000,source:'received_public_trades',gap:false,bars:this.chartBars.filter(b=>b.at>=now-60000).map(b=>({...b})),fills:[]}};
      this.log('entry',{position:this.pos,order:o,fill,delayMs:now-(o.due-this.config.latency),fee:fill.usd*this.config.feeBps/10000});
    }else if(this.pos){
      const p=this.pos,side=p.side==='LONG'?'SELL':'BUY',liquidity=exitLiquiditySweep(this.book,side,p.remaining,p.exitLiquidity),fill=stressFill(liquidity.fill,side,p.impactBps??this.config.impactBps??0);
      p.exitLiquidity=liquidity.ledger;
      p.exitLiquidityStats={withheldQty:(p.exitLiquidityStats?.withheldQty??0)+liquidity.withheldQty,emptyAttempts:(p.exitLiquidityStats?.emptyAttempts??0)+Number(fill.qty===0),legacyUnknown:p.exitLiquidityStats?.legacyUnknown??false};
      if(p.exitExecution){p.exitExecution.attempts=(p.exitExecution.attempts??0)+1;if(fill.qty>0){p.exitExecution.fillCount=(p.exitExecution.fillCount??0)+1;p.exitExecution.firstFillAt??=now;p.exitExecution.lastFillAt=now}}
      p.remaining=Math.max(0,p.remaining-fill.qty);p.exitUsd+=fill.usd;p.impactUsd=(p.impactUsd??0)+fill.impactUsd;
      if(p.chart&&fill.qty>0){p.chart.fills.push({at:now,p:fill.avg,q:fill.qty});if(p.chart.fills.length>180){p.chart.fills.shift();p.chart.fillsTruncated=true}}
      this.log('exit_fill',{id:p.id,fill,remaining:p.remaining,reason:o.reason,liquidityReason:liquidity.reason,withheldQty:liquidity.withheldQty,position:{...p}});
      if(p.remaining>p.qty*1e-9){this.pending={...o,due:now+this.config.latency};return}
      this.closePosition(o.reason,p);
    }
  }
}
