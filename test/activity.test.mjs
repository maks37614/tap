import test from 'node:test';
import assert from 'node:assert/strict';
import {minuteActivity,probeBatch,rankActivity} from '../src/activity.mjs';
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
