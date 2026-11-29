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

test('paper replay executes a sweep reclaim on later depth and closes at target',()=>{
 const events=[],r=makeReplay(e=>events.push(e),{mode:'paper'});let seq=0;
 const put=(kind,at,extra={})=>r.apply({kind,at,seq:++seq,...extra});
 put('start',1000,{schema:1});put('seed',1000,{key:'x'});
 put('levels',1000,{key:'x',levels:[{id:'a',p:100,side:'LONG',reaction:3}]});
 const book=(p,at)=>put('book',at,{key:'x',book:normalizeBook([[p-.01,100],[99.98,100],[99.95,100]].filter(([x],i)=>i===0||x<p-.01),[[p+.01,100]],at,at)});
 const trade=(p,at,side='SELL',q=2)=>put('trade',at,{key:'x',trade:{p,q,side,exchangeAt:at}});
 for(let i=1;i<=12;i++){book(101,1000*i);trade(101,1000*i)}
 book(100.2,12100);trade(100.2,12100);book(100,12200);trade(100,12200,'SELL',5);
 book(99.96,12300);trade(99.96,12300,'SELL',5);book(100,12400);book(100.09,12500);trade(100.09,12500,'BUY',30);
 book(100.09,12650);book(101.2,12800);book(101.2,12950);
 put('reset',13000,{key:'x',reason:'shutdown'});put('end',13000,{reason:'shutdown'});
 const out=r.summary();
 assert.equal(events.filter(e=>e.type==='entry').length,1);
 assert.equal(events.filter(e=>e.type==='closed').length,1);
 assert.equal(out.unmatchedEntries.length,0);
 assert.ok(out.account.realized>0);assert.equal(out.complete,true);
});

test('quality threshold rejects paper entry without removing underlying signal',()=>{
 const events=[],r=makeReplay(e=>events.push(e),{mode:'paper',minQuality:100});let seq=0;
 const put=(kind,at,extra={})=>r.apply({kind,at,seq:++seq,...extra});
 put('start',1000,{schema:1});put('seed',1000,{key:'x'});
 put('levels',1000,{key:'x',levels:[{id:'a',p:100,side:'LONG',reaction:3}]});
 const book=(p,at)=>put('book',at,{key:'x',book:normalizeBook([[p-.01,100],[99.98,100],[99.95,100]].filter(([x],i)=>i===0||x<p-.01),[[p+.01,100]],at,at)});
 const trade=(p,at,side='SELL',q=2)=>put('trade',at,{key:'x',trade:{p,q,side,exchangeAt:at}});
 for(let i=1;i<=12;i++){book(101,1000*i);trade(101,1000*i)}
 book(100.2,12100);trade(100.2,12100);book(100,12200);trade(100,12200,'SELL',5);
 book(99.96,12300);trade(99.96,12300,'SELL',5);book(100,12400);book(100.09,12500);trade(100.09,12500,'BUY',30);
 book(100.09,12650);book(101.2,12800);book(101.2,12950);
 put('reset',13000,{key:'x',reason:'shutdown'});put('end',13000,{reason:'shutdown'});
 const out=r.summary();
 assert.equal(events.filter(e=>e.type==='signal').length,1);
 assert.equal(events.filter(e=>e.type==='entry').length,0);
 assert.equal(events.filter(e=>e.type==='order_rejected'&&e.reason==='quality_threshold').length,1);
 assert.equal(events.filter(e=>e.type==='closed').length,0);
 assert.equal(out.unmatchedEntries.length,0);
 assert.equal(out.account.realized,0);assert.equal(out.complete,true);
});

test('replay respects recorded market eligibility and expiry',()=>{
 const events=[],r=makeReplay(e=>events.push(e));let seq=0;
 const put=(kind,at,extra={})=>r.apply({kind,at,seq:++seq,...extra});
 put('start',1000,{schema:1,metadata:{config:{marketFilter:true}}});
 put('seed',1000,{key:'x'});
 put('levels',1000,{key:'x',levels:[{id:'a',p:100,side:'LONG',reaction:3}]});
 const tick=(p,at)=>{put('book',at,{key:'x',book:normalizeBook([[p-.01,10]],[[p+.01,10]],at,at)});put('trade',at,{key:'x',trade:{p,q:5,side:'SELL',exchangeAt:at}})};
 tick(101,1100);tick(100,1200);
 assert.equal(events.filter(e=>e.type==='contact').length,0);
 put('eligibility',1300,{key:'x',eligibility:{allowed:true,until:2000}});
 tick(101,1400);tick(100,1500);
 assert.equal(events.filter(e=>e.type==='contact').length,1);
 put('reset',2000,{key:'x',reason:'shutdown'});put('end',2000,{reason:'shutdown'});
 assert.equal(r.summary().complete,true);
});

test('explicit tape trade gap prevents contacts until flow baseline is rebuilt',()=>{
 const events=[],r=makeReplay(e=>events.push(e));let seq=0;
 const put=(kind,at,extra={})=>r.apply({kind,at,seq:++seq,...extra});
 put('start',1000,{schema:1});put('seed',1000,{key:'x'});put('levels',1000,{key:'x',levels:[{id:'a',p:100,side:'LONG',reaction:3}]});
 const tick=(p,at)=>{put('book',at,{key:'x',book:normalizeBook([[p-.01,10]],[[p+.01,10]],at,at)});put('trade',at,{key:'x',trade:{p,q:5,side:'SELL',exchangeAt:at}})};
 tick(101,1100);put('trade_gap',1200,{key:'x',reason:'trade_stale_packet'});tick(100,1300);assert.equal(events.filter(e=>e.type==='contact').length,0);
 for(let i=2;i<=14;i++)tick(101,i*1000);
 tick(100,14100);assert.equal(events.filter(e=>e.type==='contact').length,1);
 assert.equal(events.filter(e=>e.type==='trade_flow_interrupted').length,1);
});
