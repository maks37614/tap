import test from 'node:test';
import assert from 'node:assert/strict';
import {makeReplay} from '../src/replay-lib.mjs';
import {normalizeBook} from '../src/core.mjs';
test('ordered normalized tape restores levels and observes contact',()=>{
 const events=[],r=makeReplay(e=>events.push(e));let seq=0;
 const put=(kind,at,extra={})=>r.apply({kind,at,seq:++seq,...extra});
 put('start',1000,{schema:1});put('seed',1000,{key:'x',used:[],usedZones:[]});
 put('levels',1000,{key:'x',levels:[{id:'a',p:100,side:'LONG',reaction:3}]});
 for(const [p,at] of [[101,1100],[100,1200]]){
  put('book',at,{key:'x',book:normalizeBook([[p-.01,10]],[[p+.01,10]],at,at)});
  put('trade',at,{key:'x',trade:{p,q:5,side:'SELL',exchangeAt:at}});
 }
 assert.equal(events.filter(e=>e.type==='contact').length,1);
 put('reset',1300,{key:'x',reason:'shutdown'});put('end',1300,{reason:'shutdown'});
 assert.equal(r.summary().complete,true);assert.equal(r.summary().openContacts,0);
});
test('missing sequence and truncated recordings are not accepted as complete',()=>{
 const r=makeReplay(()=>{});r.apply({kind:'start',seq:1,at:1,schema:1});
 assert.equal(r.summary().complete,false);
 assert.throws(()=>r.apply({kind:'end',seq:3,at:2,reason:'shutdown'}));
 const cut=makeReplay(()=>{});cut.apply({kind:'start',seq:1,at:1,schema:1});
 cut.apply({kind:'end',seq:2,at:2,reason:'size_limit'});assert.equal(cut.summary().complete,false);
});
