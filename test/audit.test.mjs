import test from 'node:test';
import assert from 'node:assert/strict';
import {reduceAudit} from '../src/audit.mjs';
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
