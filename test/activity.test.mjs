import test from 'node:test';
import assert from 'node:assert/strict';
import {minuteActivity,probeBatch,rankActivity,marketEligibility,marketCoverage,coverageSnapshot,probeMarketBatch} from '../src/activity.mjs';
test('activity excludes current candle and requires six complete consecutive minutes',()=>{
 const now=420000,rows=Array.from({length:7},(_,i)=>({t:(i+1)*60000,usd:i===5?600: i===6?999999:100}));
 const a=minuteActivity(rows,now);assert.equal(a.lastUsd,600);assert.equal(a.av1m,1100/6);assert.equal(a.spike,6);
 assert.equal(minuteActivity(rows.filter(x=>x.t!==120000),now),null);
});
test('probe cursor rotates and wraps without duplicating symbols',()=>{
 const a=probeBatch(['a','b','c','d'],3,3);
 assert.equal(JSON.stringify(a.symbols),JSON.stringify(['d','a','b']));assert.equal(a.cursor,2);
});
test('fresh activity outranks stale readings and minimum floor is explicit',()=>{
 const cache=new Map([['a',{at:100,av1m:999999,spike:8}],['b',{at:400000,av1m:200000,spike:3}],['c',{at:400000,av1m:1000,spike:1}]]);
 const r=rankActivity(['a','b','c'],cache,400000,10000);
 assert.equal(r[0].symbol,'b');assert.equal(r.find(x=>x.symbol==='a').activity,null);assert.equal(r.find(x=>x.symbol==='c').score,-1);
});

test('market filter accepts exact inclusive thresholds and rejects either lower value',()=>{
 const now=600000,t={quoteVolume:100000000,at:now},a={av1m:100000,at:now};
 assert.equal(marketEligibility(t,a,now).allowed,true);
 assert.equal(marketEligibility({...t,quoteVolume:99999999},a,now).allowed,false);
 assert.equal(marketEligibility(t,{...a,av1m:99999},now).allowed,false);
 assert.equal(marketEligibility(t,null,now).allowed,false);
 assert.equal(marketEligibility(t,{...a,at:now-120000},now).allowed,false);
 assert.equal(marketEligibility({...t,at:now-120000},a,now).allowed,false);
});
test('coverage includes every qualified symbol beyond former 12 and 40 caps',()=>{
 const now=600000,pool=Array.from({length:101},(_,i)=>'S'+i),gates=new Map(pool.map(s=>[s,{allowed:true,until:now+120000}]));
 gates.set('S0',{allowed:false,until:0});gates.set('S1',{allowed:true,until:now});
 const out=marketCoverage(pool,gates,now);assert.equal(out.length,99);assert.ok(out.includes('S100'));
});

test('a failed middle AV probe never blocks later qualifying symbols',async()=>{
 const now=600000,symbols=['A','B','C'];
 const tickers=new Map(symbols.map(s=>[s,{quoteVolume:100000000,at:now}]));
 const results=await probeMarketBatch(symbols,tickers,async symbol=>{
  if(symbol==='B')throw Error('HTTP 429');
  return Array.from({length:6},(_,i)=>({t:now-(6-i)*60000,usd:100000}));
 },()=>now);
 assert.equal(results.length,3);assert.equal(results[0].eligibility.allowed,true);
 assert.equal(results[1].failed,true);assert.equal(results[1].eligibility.allowed,false);
 assert.equal(results[2].eligibility.allowed,true);
});

test('market eligibility preserves execution metadata without excluding volume and AV qualified symbols',()=>{
 const now=420000,ticker={at:now,quoteVolume:100000000,rules:{tickSize:.01},mark:{price:100,at:now}};
 const e=marketEligibility(ticker,{at:now,av1m:100000},now);assert.equal(e.allowed,true);assert.equal(e.rules.tickSize,.01);assert.equal(e.mark.price,100);
 const unknown=marketEligibility({...ticker,mark:null},{at:now,av1m:100000},now);assert.equal(unknown.allowed,true);assert.equal(unknown.mark,null);
});

test('current coverage separates missing, expired, denied, loading and connected-but-stale symbols',()=>{
 const pool=['A','B','C','D','E','F'],now=1000;
 const eligibility=new Map([['A',{allowed:true,until:2000}],['B',{allowed:true,until:2000}],['C',{allowed:true,until:2000}],['D',{allowed:true,until:1000}],['E',{allowed:false,reason:'av_below_floor'}]]);
 const hunters=new Map([['A',{fresh:()=>true,blocked:false}],['B',{fresh:()=>true,blocked:true}],['D',{fresh:()=>true,blocked:false}]]);
 const x=coverageSnapshot(pool,eligibility,hunters,now);
 assert.equal(x.poolSize,6);assert.equal(x.qualifiedNow,3);assert.equal(x.loadedNow,2);assert.equal(x.liveNow,1);assert.equal(x.loadedNotLive,1);assert.equal(x.awaitingLoad,1);assert.equal(x.expired,1);assert.equal(x.unprobed,1);assert.equal(x.deniedByReason.av_below_floor,1);
});
