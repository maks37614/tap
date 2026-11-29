import test from 'node:test';
import assert from 'node:assert/strict';
import {reduceAudit,pruneConsumed} from '../src/audit.mjs';
import {accountState} from '../src/account.mjs';
import {Hunter,normalizeBook} from '../src/core.mjs';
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

test('invalid fill and premature close cannot mutate or erase real ledger exposure',()=>{
 const now=200000000,state={open:new Map(),consumed:new Map(),invalid:0,account:accountState()};
 const p={id:'a',side:'LONG',entry:100,qty:2,remaining:2,entryUsd:200,exitUsd:0,at:now,stop:99,feeBps:6};
 assert.equal(reduceAudit(state,{type:'entry',key:'x',position:p},now),true);
 assert.equal(reduceAudit(state,{type:'exit_fill',key:'x',id:'a',fill:{qty:1,usd:101},remaining:1,position:{id:'a',exitUsd:999}},now),false);
 assert.equal(state.open.get('a').position.remaining,2);
 assert.equal(reduceAudit(state,{type:'closed',key:'x',id:'a',at:now,gross:2,fees:.24,net:1.76},now),false);
 assert.equal(state.account.realized,0);assert.ok(state.open.has('a'));assert.ok(state.account.open.has('a'));
 assert.equal(reduceAudit(state,{type:'exit_fill',key:'x',id:'a',fill:{qty:2,usd:202},remaining:0},now),true);
 assert.equal(reduceAudit(state,{type:'closed',key:'x',id:'a',at:now,gross:2,fees:.2412,net:1.7588},now),true);
 assert.equal(state.open.size,0);assert.equal(state.account.open.size,0);assert.equal(state.account.realized,1.7588);
 assert.equal(reduceAudit(state,{type:'closed',key:'x',id:'a',at:now,gross:2,fees:.2412,net:1.7588},now),false);
 assert.equal(state.account.realized,1.7588);
});

test('generated model entry and exit reconcile through strict audit reducer',()=>{
 const state={open:new Map(),consumed:new Map(),invalid:0,account:accountState()};
 const h=new Hunter('binance:X',e=>reduceAudit(state,e,e.at),{mode:'paper',notional:100,feeBps:6,impactBps:3,latency:150});
 h.lastTrade={at:1000,exchangeAt:1000};h.pending={kind:'entry',id:'model',side:'LONG',signalPrice:100,stop:99,due:1150};
 h.onBook(normalizeBook([[99.99,10]],[[100,10]],1150,1150),1150);
 assert.ok(h.pos);assert.equal(state.open.size,1);
 h.pending={kind:'exit',due:1300,reason:'test'};
 h.onBook(normalizeBook([[101,10]],[[101.01,10]],1300,1300),1300);
 assert.equal(h.pos,null);assert.equal(state.open.size,0);assert.equal(state.account.open.size,0);assert.equal(state.invalid,0);assert.equal(state.account.invalid,0);assert.ok(state.account.realized>0);
});

test('partial exit debit survives audit recovery, identical liquidity is not reused',()=>{
 const state={open:new Map(),consumed:new Map(),invalid:0,account:accountState()};
 const config={mode:'paper',notional:300,feeBps:6,impactBps:0,latency:150,recoverPositions:true};
 const h=new Hunter('binance:X',e=>reduceAudit(state,JSON.parse(JSON.stringify(e)),e.at),config);
 h.lastTrade={at:1000,exchangeAt:1000};h.pending={kind:'entry',id:'model',side:'LONG',signalPrice:100,stop:99,due:1150};
 h.onBook(normalizeBook([[99.99,10]],[[100,10]],1150,1150),1150);
 h.pending={kind:'exit',due:1300,reason:'stop'};
 h.onBook(normalizeBook([[98.9,1]],[[99,2]],1300,1300),1300);
 assert.equal(state.open.get('model').position.remaining,2);
 assert.equal(state.open.get('model').position.exitLiquidity.debits[0][1],1);
 const restored=new Hunter('binance:X',e=>reduceAudit(state,JSON.parse(JSON.stringify(e)),e.at),config);
 restored.restorePosition(state.open.get('model').position,1400);
 restored.onBook(normalizeBook([[98.9,1]],[[99,2]],1450,1450),1450);
 restored.onBook(normalizeBook([[98.9,1]],[[99,2]],1600,1600),1600);
 assert.equal(restored.pos.remaining,2);
 restored.onBook(normalizeBook([[98.9,3]],[[99,2]],1750,1750),1750);
 assert.equal(restored.pos,null);assert.equal(state.open.size,0);assert.equal(state.invalid,0);assert.equal(state.account.invalid,0);
});
test('audit rejects malformed debit or a positive fill on reused exchange timestamp',()=>{
 const state={open:new Map(),consumed:new Map(),invalid:0},now=200000000;
 reduceAudit(state,{type:'entry',key:'x',position:{id:'a',qty:3,remaining:3,entryUsd:300,exitUsd:0}},now);
 const event={type:'exit_fill',key:'x',id:'a',fill:{qty:1,usd:99,levels:[[99,1]],exchangeAt:1000},remaining:2,position:{id:'a',remaining:2,exitUsd:99,exitLiquidity:{version:1,exchangeAt:1000,debits:[[99,1]]}}};
 assert.equal(reduceAudit(state,event,now),true);
 assert.equal(reduceAudit(state,{...event,remaining:1,position:{...event.position,remaining:1,exitUsd:198}},now),false);
 assert.equal(reduceAudit(state,{...event,fill:{...event.fill,exchangeAt:1100},remaining:1,position:{...event.position,remaining:1,exitUsd:198,exitLiquidity:{version:1,exchangeAt:1100,debits:[[99,-1]]}}},now),false);
 assert.equal(state.open.get('a').position.remaining,2);
});
