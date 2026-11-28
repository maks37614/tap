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
