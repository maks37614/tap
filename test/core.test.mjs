import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBook,sweep,levelsFrom,depthMetrics,Hunter,sessionLevels,reactionPlan,compression,updateApproach,stressFill} from '../src/core.mjs';
test('book rejects crossing and sorts sides',()=>{assert.equal(normalizeBook([[101,2]],[[100,2]],0,0),null);const b=normalizeBook([[99,2],[100,1]],[[102,2],[101,1]],0,0);assert.equal(b.mid,100.5);assert.equal(b.bids[0][0],100)});
test('market sweep uses multiple levels and exposes partial fills',()=>{const b=normalizeBook([[99,5]],[[100,1],[101,2]],0,0);assert.equal(sweep(b,'BUY',2).avg,100.5);assert.equal(sweep(b,'BUY',5).qty,3)});
test('level cannot use unclosed candle',()=>{const candles=[102,101,98,100,101,103].map((p,i)=>({t:i*3600000,l:p,h:p+1,c:p+0.5}));assert.equal(levelsFrom({'1h':candles},5*3600000).length,0);assert.ok(levelsFrom({'1h':candles},6*3600000).some(l=>l.side==='LONG'&&l.p===98))});
test('depth ratio uses observed book',()=>{const b=normalizeBook([[100,10],[99,1],[98,1]],[[101,1]],0,0);assert.ok(depthMetrics(b,{side:'LONG',p:100}).wallRatio>9)});
test('feed gap does not fabricate exit',()=>{const events=[];const h=new Hunter('x',e=>events.push(e),{mode:'paper'});h.pos={id:'x'};h.reset('gap');assert.equal(h.blocked,true);assert.equal(events[0].type,'unresolved');assert.ok(!events.some(e=>e.type==='closed'))});
test('paper entry only executes on later book and charges fees',()=>{const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',notional:100,latency:150,feeBps:6});
h.lastTrade={at:1000,exchangeAt:1000};h.pending={kind:'entry',id:'x',side:'LONG',signalPrice:100,stop:99,due:1150};
h.onBook(normalizeBook([[99.99,10]],[[100,10]],1100,1100),1100);assert.equal(h.pos,null);
h.onBook(normalizeBook([[99.99,10]],[[100,10]],1150,1150),1150);assert.equal(h.pos.entry,100);
h.pending={kind:'exit',due:1300,reason:'test'};
h.onBook(normalizeBook([[101,10]],[[101.01,10]],1300,1300),1300);assert.equal(h.pos,null);const e=events.find(x=>x.type==='closed');assert.ok(Math.abs(e.net-(1-201*0.0006))<1e-9)});

test('session levels use only completed local session with DST and no missing bars',()=>{
  const start=Date.UTC(2026,6,1,7),rows=Array.from({length:102},(_,i)=>({t:start+i*300000,l:100,h:102,c:101}));
  assert.equal(sessionLevels(rows,start+101*300000).length,0);
  assert.equal(sessionLevels(rows,start+102*300000).filter(x=>x.session==='London').length,2);
  assert.equal(sessionLevels(rows.filter((_,i)=>i!==4),start+102*300000).length,0);
});
test('independent contacts and reaction horizon excludes later ticks',()=>{
  const events=[],h=new Hunter('x',e=>events.push(e),{mode:'observe'});
  h.setLevels([{id:'a',p:100,side:'LONG'},{id:'b',p:99.7,side:'LONG'}]);
  const tick=(p,t)=>{h.onBook(normalizeBook([[p-.01,10]],[[p+.01,10]],t,t),t);h.onTrade({p,q:5,side:'SELL',exchangeAt:t},t)};
  tick(101,1000);tick(100,2000);tick(99.7,3000);
  assert.equal(h.contacts.size,2);
  tick(100.3,4000);
  const c=[...h.contacts.values()][0];
  assert.equal(c.samples[250].observedMs,0);
  assert.equal(c.samples[250].peak,0);
  h.reset('gap');assert.equal(h.contacts.size,0);
  assert.equal(events.filter(e=>e.type==='contact_aborted').length,2);
});
test('rapid breakthrough is consumed and not rearmed under a new nearby level id',()=>{
  const events=[],h=new Hunter('x',e=>events.push(e),{mode:'observe'});
  const tick=(p,t)=>{h.onBook(normalizeBook([[p-.01,10]],[[p+.01,10]],t,t),t);h.onTrade({p,q:5,side:'SELL',exchangeAt:t},t)};
  h.setLevels([{id:'a',p:100,side:'LONG'}]);tick(101,1000);tick(99.5,2000);
  assert.ok(events.some(e=>e.reason==='rapid_through_level'));
  h.setLevels([{id:'replacement',p:100.01,side:'LONG'}]);tick(101,3000);tick(100.01,4000);
  assert.equal(h.contacts.size,0);
});
test('baseline excludes current partial second and fills quiet seconds',()=>{
  const h=new Hunter('x',()=>{},{mode:'observe'});
  h.updateBaseline({usd:20},1000);h.updateBaseline({usd:30},1100);h.updateBaseline({usd:100},4000);
  assert.equal(JSON.stringify(h.baseline),JSON.stringify([50,0,0]));assert.equal(h.bucketUsd,100);
});
test('fill evidence records actual swept price levels and exchange timestamp',()=>{
  const b=normalizeBook([[99,1]],[[100,1],[101,1]],100,90),fill=sweep(b,'BUY',2);
  assert.equal(JSON.stringify(fill.levels),JSON.stringify([[100,1],[101,1]]));assert.equal(fill.exchangeAt,90);
});
test('invalid timestamps cannot produce executable depth',()=>{assert.equal(normalizeBook([[99,1]],[[100,1]],0,NaN),null)});

test('compression requires shrinking bounces and faster returns',()=>{
  assert.ok(compression({bounces:[{size:.12,at:100},{size:.08,at:400},{size:.05,at:550}]}).highRisk);
  assert.equal(compression({bounces:[{size:.12,at:100},{size:.08,at:400},{size:.05,at:900}]}).highRisk,false);
  const a={low:.2,high:.2,lowAt:0,bounces:[]};updateApproach(a,.32,10);updateApproach(a,.19,100);assert.equal(a.bounces.length,1);
});
test('reaction plan rejects nearby opposing level and excessive costs',()=>{
  const input={level:{side:'LONG',reaction:3},levels:[],price:100,extreme:99.95,spread:.01};
  assert.ok(reactionPlan(input).eligible);
  assert.equal(reactionPlan({...input,levels:[{side:'SHORT',p:100.2}]}).eligible,false);
  assert.equal(reactionPlan({...input,feeBps:50}).eligible,false);
});
test('short reaction plan mirrors long',()=>{
  const p=reactionPlan({level:{side:'SHORT',reaction:3},levels:[],price:100,extreme:100.05,spread:.01});
  assert.ok(p.eligible);assert.ok(p.stop>100.05);
});
test('extra execution stress is adverse in both directions and separate from visible book',()=>{
  const b=normalizeBook([[99,1]],[[100,1]],0,0),f=sweep(b,'BUY',1);
  assert.ok(Math.abs(stressFill(f,'BUY',3).avg-100.03)<1e-9);
  assert.ok(Math.abs(stressFill(f,'SELL',3).avg-99.97)<1e-9);
  assert.equal(stressFill(f,'BUY',3).observedAvg,100);
});
