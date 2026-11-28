import test from 'node:test';
import assert from 'node:assert/strict';
import {reduceAudit,pruneConsumed} from '../src/audit.mjs';
test('audit restores only recent consumed levels and retains unmatched entries',()=>{
  const now=200000000,state={open:new Map(),consumed:new Map(),invalid:0};
  reduceAudit(state,{type:'entry',key:'binance:A',position:{id:'x'}},now);
  reduceAudit(state,{type:'entry',key:'binance:B',position:{id:'y'}},now);
  reduceAudit(state,{type:'closed',id:'y'},now);
  reduceAudit(state,{type:'contact',key:'binance:A',at:now-100,level:{id:'l',p:100,side:'LONG'}},now);
  reduceAudit(state,{type:'level_skipped',key:'binance:A',at:now-86400001,level:{id:'old'}},now);
  assert.equal(state.open.size,1);assert.equal(state.open.get('x').key,'binance:A');
  assert.equal(state.consumed.get('binance:A').size,1);assert.ok(state.consumed.get('binance:A').has('l'));
});

test('audit replays each partial exit once into remaining position state',()=>{
 const state={open:new Map(),consumed:new Map(),invalid:0},now=200000000;
 reduceAudit(state,{type:'entry',key:'x',position:{id:'a',qty:2,remaining:2,entryUsd:200,exitUsd:0,impactUsd:0}},now);
 reduceAudit(state,{type:'exit_fill',key:'x',id:'a',fill:{qty:1,usd:101,impactUsd:0.03},remaining:1},now);
 assert.equal(state.open.get('a').position.remaining,1);
 assert.equal(state.open.get('a').position.exitUsd,101);
 reduceAudit(state,{type:'exit_fill',key:'x',id:'a',fill:{qty:1,usd:101,impactUsd:0.03},remaining:1},now);
 assert.equal(state.invalid,1);assert.equal(state.open.get('a').position.exitUsd,101);
});

test('periodic audit cache pruning removes expired levels without touching exposure',()=>{
 const now=200000000,state={open:new Map([['position',{key:'x'}]]),consumed:new Map([['x',new Map([['old',{at:now-86400000}],['fresh',{at:now-86399999}]])],['y',new Map([['old',{at:now-86400001}]])]]),invalid:0};
 assert.equal(pruneConsumed(state,now),2);
 assert.equal(state.consumed.size,1);assert.ok(state.consumed.get('x').has('fresh'));assert.equal(state.open.size,1);
 assert.equal(pruneConsumed(state,now+1),1);assert.equal(state.consumed.size,0);
});
