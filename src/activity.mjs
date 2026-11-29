// Closed-minute activity is a causal proxy, not a live rolling 60-second tape.
export function minuteActivity(rows,now=Date.now()){
  const end=Math.floor(now/60000)*60000;
  const byTime=new Map(rows.filter(x=>Number.isFinite(x.t)&&Number.isFinite(x.usd)&&x.usd>=0&&x.t<end).map(x=>[x.t,x.usd]));
  const values=Array.from({length:6},(_,i)=>byTime.get(end-(6-i)*60000));
  if(values.some(x=>x===undefined))return null;
  const prior=values.slice(0,5).sort((a,b)=>a-b),last=values[5],baseline=prior[2];
  return {at:end,lastUsd:last,av1m:values.reduce((a,b)=>a+b,0)/6,baselineUsd:baseline,spike:baseline>0?last/baseline:null};
}
export function probeBatch(symbols,cursor,count){
  if(!symbols.length)return {symbols:[],cursor:0};
  const n=Math.min(count,symbols.length),start=((cursor%symbols.length)+symbols.length)%symbols.length;
  return {symbols:Array.from({length:n},(_,i)=>symbols[(start+i)%symbols.length]),cursor:(start+n)%symbols.length};
}
export function rankActivity(symbols,cache,now,minAv=0){
  return symbols.map((symbol,index)=>{
    const a=cache.get(symbol);
    const fresh=a&&now-a.at>=0&&now-a.at<=300000;
    if(!fresh)return {symbol,index,activity:null,score:null};
    if(a.av1m<minAv)return {symbol,index,activity:a,score:-1};
    const score=Math.log1p(a.av1m)+Math.log(Math.max(1,Math.min(8,a.spike??1)))*0.6;
    return {symbol,index,activity:a,score};
  }).sort((a,b)=>(b.score??-2)-(a.score??-2)||a.index-b.index);
}

export const MARKET_MIN_VOLUME=100_000_000,MARKET_MIN_AV=100_000,ACTIVITY_MAX_AGE=120_000;
export function marketEligibility(ticker,activity,now){
  if(!ticker||!Number.isFinite(ticker.quoteVolume)||ticker.quoteVolume<MARKET_MIN_VOLUME)return {allowed:false,reason:'volume_below_floor',until:0};
  if(!Number.isFinite(ticker.at)||now<ticker.at||now-ticker.at>=ACTIVITY_MAX_AGE)return {allowed:false,reason:'ticker_stale',until:0};
  if(!activity||!Number.isFinite(activity.av1m)||!Number.isFinite(activity.at)||now<activity.at||now-activity.at>=ACTIVITY_MAX_AGE)return {allowed:false,reason:'av_unknown_or_stale',until:0};
  if(activity.av1m<MARKET_MIN_AV)return {allowed:false,reason:'av_below_floor',until:0};
  return {allowed:true,reason:null,until:Math.min(ticker.at,activity.at)+ACTIVITY_MAX_AGE,quoteVolume:ticker.quoteVolume,av1m:activity.av1m,...(Object.hasOwn(ticker,'rules')?{rules:ticker.rules,mark:ticker.mark}:{})};
}
export function marketCoverage(pool,eligibility,now){
  return pool.filter(s=>{const e=eligibility.get(s);return e?.allowed&&now<e.until});
}

// Each failed REST request yields a denied result, not an aborted market-wide scan.
export async function probeMarketBatch(symbols,tickers,fetchRows,clock=Date.now){
  return Promise.all(symbols.map(async symbol=>{
    try{
      const rows=await fetchRows(symbol),now=clock();
      return {symbol,failed:false,eligibility:marketEligibility(tickers.get(symbol),minuteActivity(rows,now),now)};
    }catch{
      return {symbol,failed:true,eligibility:{allowed:false,reason:'av_probe_failed',until:0}};
    }
  }));
}

// Current coverage, not the previous completed scan. Pending and expired are not below-floor.
export function coverageSnapshot(pool,eligibility,hunters,now){
 const out={poolSize:pool.length,qualifiedNow:0,loadedNow:0,liveNow:0,awaitingLoad:0,loadedNotLive:0,unprobed:0,expired:0,deniedByReason:Object.create(null)};
 for(const symbol of pool){
   const e=eligibility.get(symbol);
   if(!e){out.unprobed++;continue}
   if(e.allowed&&now>=e.until){out.expired++;continue}
   if(!e.allowed){const reason=e.reason??'unknown';out.deniedByReason[reason]=(out.deniedByReason[reason]??0)+1;continue}
   out.qualifiedNow++;
   const h=hunters.get(symbol);if(!h){out.awaitingLoad++;continue}
   out.loadedNow++;
   if(!h.blocked&&h.fresh(now))out.liveNow++;else out.loadedNotLive++;
 }
 return out;
}
