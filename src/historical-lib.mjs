import {normalizeBook,levelsFrom,frames,validRules} from './core.mjs';
import {minuteActivity,marketEligibility} from './activity.mjs';

// Tardis normalized CSV contains unquoted scalar fields for these datasets.
export function historicalRow(header,line,symbol,kind){
 const values=line.split(',');
 if(values.length!==header.length)throw Error('CSV column count mismatch');
 const r=Object.fromEntries(header.map((k,i)=>[k,values[i]]));
 if(r.exchange!=='binance-futures'||r.symbol!==symbol)throw Error('Unexpected dataset exchange or symbol');
 const local=Number(r.local_timestamp),exchange=Number(r.timestamp);
 if(!Number.isSafeInteger(local)||!Number.isSafeInteger(exchange)||local<1e14||exchange<1e14)throw Error('Expected microsecond timestamps');
 const at=Math.floor(local/1000),exchangeAt=Math.floor(exchange/1000);
 if(Math.abs(at-exchangeAt)>2500)return {local,at,kind:kind==='book'?'reset':'trade_gap',reason:'historical_stale_'+kind};
 if(kind==='trade'){
   const p=+r.price,q=+r.amount;
   if(!['buy','sell'].includes(r.side)||!Number.isFinite(p)||p<=0||!Number.isFinite(q)||q<=0)return {local,at,kind:'trade_gap',reason:'historical_invalid_trade'};
   return {local,at,kind,trade:{p,q,side:r.side.toUpperCase(),exchangeAt}};
 }
 const sides={bids:[],asks:[]};
 for(const side of ['bids','asks'])for(let i=0;i<20;i++){
   const p=r[side+'['+i+'].price'],q=r[side+'['+i+'].amount'];
   if(p===undefined||q===undefined)throw Error('Missing book snapshot columns');
   if(p===''&&q==='')continue;
   if(!Number.isFinite(+p)||+p<=0||!Number.isFinite(+q)||+q<=0)throw Error('Invalid book level');
   sides[side].push([+p,+q]);
 }
 const book=normalizeBook(sides.bids,sides.asks,at,exchangeAt);
 return book?{local,at,kind,book}:{local,at,kind:'reset',reason:'historical_invalid_book'};
}
export function parseKline(line,step){
 const a=line.split(','),[t,o,h,l,c]=a.slice(0,5).map(Number),usd=Number(a[7]);
 if(!Number.isSafeInteger(t)||t<1e11||t%step||![o,h,l,c].every(x=>Number.isFinite(x)&&x>0)||h<Math.max(o,c,l)||l>Math.min(o,c,h))throw Error('Invalid historical kline');
 if(step===60000&&(!a[7]||!Number.isFinite(usd)||usd<0))throw Error('Missing quote volume');
 return {t,o,h,l,c,usd};
}
function closedBefore(rows,at,step,limit){
 let lo=0,hi=rows.length;
 while(lo<hi){const m=(lo+hi)>>1;if(rows[m].t+step<=at)lo=m+1;else hi=m}
 return rows.slice(Math.max(0,lo-limit),lo);
}
export function historicalEligibility(rows,at,rules=null,marks=[]){
 const minute=Math.floor(at/60000)*60000;
 const closed=closedBefore(rows,at,60000,1440);
 if(closed.length!==1440||closed.some((x,i)=>x.t!==minute-(1440-i)*60000||!Number.isFinite(x.usd)||x.usd<0))return {allowed:false,reason:'historical_volume_unknown',until:0};
 const ticker={at:minute,quoteVolume:closed.reduce((n,x)=>n+x.usd,0)};
 if(rules){if(!validRules(rules))throw Error('Invalid historical rules');const last=closedBefore(marks,at,60000,1)[0];ticker.rules=rules;ticker.mark=last?{price:last.c,at:last.t+60000}:null}
 return marketEligibility(ticker,minuteActivity(closed.slice(-6),at),at);
}
export function historicalLevels(candles,at){
 return levelsFrom(Object.fromEntries(Object.entries(frames).map(([tf,m])=>[tf,closedBefore(candles[tf]??[],at,m*60000,tf==='5m'?600:200)])),at);
}
// Merge the source streams by microsecond receive time, stable within each file.
// Exact ties between separate files are unknowable; use trade first conservatively.
export async function* mergeHistorical(books,trades){
 const b=books[Symbol.asyncIterator](),t=trades[Symbol.asyncIterator]();
 let x=await b.next(),y=await t.next();
 try{while(!x.done||!y.done){
   if(y.done||!x.done&&x.value.local<y.value.local){yield x.value;x=await b.next()}
   else{yield y.value;y=await t.next()}
 }}finally{await b.return?.();await t.return?.()}
}

// Bounded summaries: count contacts, not just per-print rejection evaluations.
export function historicalDiagnostics(){
 const counts=Object.create(null),byTf=Object.create(null),blockedContacts=Object.create(null),finalBlockers=Object.create(null),rejectionEvaluations=Object.create(null),skipped=Object.create(null),abortedByReason=Object.create(null),levelSnapshots={count:0,empty:0,min:null,max:null,byTf:Object.create(null)},coverage={sampledSeconds:0,marketAllowed:0,flowWarming:0,bookFresh:0,tradeFresh:0,ready:0,baselineReady:0,withLevels:0};
 let evaluations=0,withoutEvaluation=0;
 const inc=(o,k,n=1)=>o[k]=(o[k]??0)+n;
 function event(e){
  inc(counts,e.type);
  if(e.type==='levels'){
    const levels=e.levels??[];levelSnapshots.count++;levelSnapshots.empty+=Number(!levels.length);levelSnapshots.min=levelSnapshots.min===null?levels.length:Math.min(levelSnapshots.min,levels.length);levelSnapshots.max=levelSnapshots.max===null?levels.length:Math.max(levelSnapshots.max,levels.length);
    for(const l of levels)inc(levelSnapshots.byTf,l.tf??'unknown');
  }
  if(e.type==='level_skipped')inc(skipped,e.reason??'unknown');
  if(['contact','contact_outcome','contact_aborted','signal'].includes(e.type)){
    const tf=e.level?.tf??'unknown',g=byTf[tf]??={contacts:0,completed:0,aborted:0,signals:0};
    if(e.type==='contact')g.contacts++;else if(e.type==='signal')g.signals++;
    else{
      if(e.type==='contact_outcome')g.completed++;else{g.aborted++;inc(abortedByReason,e.reason??'unknown')}
      const n=e.entryEvaluations??0;evaluations+=n;withoutEvaluation+=Number(n===0);
      if(!e.signaled){
        for(const [reason,n] of Object.entries(e.rejectionCounts??{}))if(Number.isFinite(n)&&n>0){inc(blockedContacts,reason);inc(rejectionEvaluations,reason,n)}
        for(const reason of new Set(e.lastRejectionReasons??[]))inc(finalBlockers,reason);
      }
    }
  }
 }
 function sample(s){
  if(!s)return;coverage.sampledSeconds++;for(const k of Object.keys(coverage))if(k!=='sampledSeconds'&&s[k])coverage[k]++;
 }
 return {event,sample,snapshot(){return {counts,byTf,levelSnapshots,coverage,evaluations,withoutEvaluation,blockedContacts,finalBlockers,rejectionEvaluations,skipped,abortedByReason}}};
}
