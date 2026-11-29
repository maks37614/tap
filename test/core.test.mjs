import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBook,binanceRules,marketQuantity,gridPlan,sweep,exitLiquiditySweep,levelsFrom,depthMetrics,opposingDepthEvidence,corridorChange,CorridorStudy,Hunter,sessionLevels,reactionPlan,compression,updateApproach,stressFill,wallChanges,reactionType,flowRegime,executableMark,appendTradeBar,absorptionSpeed,signalQuality,reactionProfile,contextualReactionProfile,reviewLevel,reviewHistory,tradeFlowWindows,roundPriceEvidence,VisibleWalls,standaloneCandidates,StandaloneStudies,WallStudy,exactPriceDepth,wallDepletionEvidence,wallContinuity,matchDepthInterval,profitProtection,adaptiveProfitFloor,postExitMark,updateExitStudy,impulseEvidence,flowEfficiency,stopRiskEstimate,sizeByRisk} from '../src/core.mjs';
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

test('depth changes distinguish observed trades from unexplained removal and unknown range',()=>{
 const a=normalizeBook([[100,10],[99.9,10],[99.8,1]],[[101,1]],0,0);
 const b=normalizeBook([[100,5],[99.9,10],[99.8,1]],[[101,1]],10,10);
 const x=wallChanges(a,b,{side:'LONG',p:100},new Map([[100,3]]));
 assert.equal(x.matched,300);assert.equal(x.unexplained,200);
 const c=normalizeBook([[99.9,10],[99.8,1]],[[101,1]],20,20);
 assert.equal(wallChanges(a,c,{side:'LONG',p:100}).unknown,1000);
});
test('sweep reclaim differs from clean bounce and deep break',()=>{
 assert.equal(reactionType(-.1,.02,.12),'sweep_reclaim');
 assert.equal(reactionType(0,.12,.12),'clean_bounce');
 assert.equal(reactionType(-.3,.02,.4),'deep_break');
 assert.equal(reactionType(-.1,-.02,.08),'below_level');
});
function replaySweep(reclaim,extra={}){
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',notional:100,feeBps:6,impactBps:3,latency:150,...extra});
 h.setLevels([{id:'a',p:100,side:'LONG',reaction:3}]);
 const book=(p,t)=>h.onBook(normalizeBook([[p-.01,100],[99.98,100],[99.95,100]].filter(([x],i)=>i===0||x<p-.01),[[p+.01,100]],t,t),t);
 const trade=(p,t,side='SELL',q=2)=>h.onTrade({p,q,side,exchangeAt:t},t);
 for(let i=1;i<=12;i++){book(101,1000*i);trade(101,1000*i)}
 book(100.2,12100);trade(100.2,12100);
 book(100,12200);trade(100,12200,'SELL',5);
 book(reclaim?99.96:99.6,12300);trade(reclaim?99.96:99.6,12300,'SELL',5);
 book(100,12400);book(100.09,12500);trade(100.09,12500,'BUY',30);
 return {events,h,book};
}
test('synthetic reclaim reaches a delayed paper entry',()=>{
 const {events,h,book}=replaySweep(true);
 assert.equal(events.find(e=>e.type==='signal').evidence.scenario,'sweep_reclaim');
 assert.equal(h.pos,null);book(100.09,12649);assert.equal(h.pos,null);
 book(100.09,12650);assert.ok(h.pos);assert.ok(h.pos.entry>100.09);
});
test('synthetic deep breakthrough never signals even after reclaim',()=>{
 const {events,h}=replaySweep(false);assert.equal(h.pending,null);assert.ok(!events.some(e=>e.type==='signal'));
});

test('portfolio denial at delayed execution cannot create a paper position',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',notional:100,latency:150,feeBps:6,entryGuard:()=> 'max_positions'});
 h.lastTrade={at:1000,exchangeAt:1000};h.pending={kind:'entry',id:'x',side:'LONG',signalPrice:100,stop:99,due:1150};
 h.onBook(normalizeBook([[99.99,10]],[[100,10]],1150,1150),1150);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='max_positions'));assert.ok(!events.some(e=>e.type==='entry'));
});

test('flow regimes compare disjoint windows and detect exhaustion plus acceleration',()=>{
 const t=[{at:200,p:100,usd:100,side:'SELL'},{at:600,p:100,usd:100,side:'BUY'},{at:900,p:100,usd:200,side:'BUY'},{at:950,p:100.1,usd:200,side:'BUY'}];
 const r=flowRegime(t,'LONG',1000);
 assert.ok(r.exhaustion);assert.ok(r.acceleration);assert.equal(r.windows.reduce((s,b)=>s+b.count,0),4);
 assert.equal(flowRegime(t,'SHORT',1000).acceleration,false);
});
test('persistent adverse flow requires two windows',()=>{
 const t=[{at:600,p:100,usd:100,side:'SELL'},{at:900,p:100,usd:200,side:'SELL'},{at:950,p:99.9,usd:200,side:'SELL'}];
 assert.ok(flowRegime(t,'LONG',1000).reversal);assert.equal(flowRegime(t.slice(1),'LONG',1000).reversal,false);
});
test('net mark uses executable depth, impact and both fees',()=>{
 const book=normalizeBook([[101,1],[100,1]],[[102,2]],1000,1000);
 const p={side:'LONG',remaining:2,entryUsd:200,exitUsd:0};
 const x=executableMark(book,p,{feeBps:6,impactBps:3});
 const exit=201*.9997,expected=exit-200-(exit+200)*.0006;
 assert.ok(Math.abs(x.netUsd-expected)<1e-9);
 assert.equal(executableMark(book,{...p,remaining:3},{feeBps:6}),null);
});
test('event timestamps follow replay time rather than wall clock',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'observe'});
 h.setLevels([],100);h.reset('gap',150);
 assert.equal(events[0].at,100);
});

test('recovery preserves partial proceeds and closes only on later valid book',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',recoverPositions:true,feeBps:6,latency:150});
 h.restorePosition({id:'a',side:'LONG',entry:100,qty:2,remaining:1,entryUsd:200,exitUsd:101,at:1000,stop:99},2000);
 h.onBook(normalizeBook([[98,10]],[[99,10]],2100,2100),2100);
 assert.equal(h.pending.reason,'recovery_exit');assert.ok(!events.some(e=>e.type==='closed'));
 h.reset('gap',2150);assert.equal(h.recovery.remaining,1);
 h.onBook(normalizeBook([[98,10]],[[99,10]],2200,2200),2200);
 h.onBook(normalizeBook([[98,10]],[[99,10]],2350,2350),2350);
 const c=events.find(e=>e.type==='closed');assert.ok(c);assert.ok(Math.abs(c.net-(-1-399*.0006))<1e-9);
 assert.equal(h.pos,null);assert.equal(h.recovery,null);
});
test('zero remaining recovery settles recorded fills without inventing more fills',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',recoverPositions:true,feeBps:6,latency:150});
 h.restorePosition({id:'a',side:'LONG',entry:100,qty:2,remaining:0,entryUsd:200,exitUsd:202,at:1000,stop:99},2000);
 h.onBook(normalizeBook([[50,10]],[[51,10]],2100,2100),2100);
 assert.equal(events.filter(e=>e.type==='exit_fill').length,0);
 assert.ok(Math.abs(events.find(e=>e.type==='closed').net-(2-402*.0006))<1e-9);
});

test('received-trade candles preserve OHLC and gaps without synthetic prices',()=>{
 const bars=[];appendTradeBar(bars,{p:100,q:2},1000);appendTradeBar(bars,{p:101,q:3},1500);appendTradeBar(bars,{p:99,q:1},4000);
 assert.equal(bars.length,2);assert.equal(bars[0].h,101);assert.equal(bars[0].usd,503);assert.equal(bars[1].at,4000);
 appendTradeBar(bars,{p:77,q:1},2000);assert.equal(bars.length,2);
 appendTradeBar(bars,{p:102,q:1},5000,2);assert.equal(bars[0].at,4000);
});
test('absorption speed requires baseline, repeated same-price replenishment and limited progress',()=>{
 const c={at:1000,nearAdverseUsd:1000,worst:-.03,wallFlow:{replenished:600},matchedRefillCycles:2};
 assert.ok(absorptionSpeed(c,1000,1250).rapidAbsorptionProxy);
 assert.equal(absorptionSpeed(c,0,1250).rapidAbsorptionProxy,false);
 assert.equal(absorptionSpeed({...c,worst:-.2},1000,1250).rapidAbsorptionProxy,false);
 assert.equal(absorptionSpeed({...c,matchedRefillCycles:1},1000,1250).rapidAbsorptionProxy,false);
});
test('model trade stores recorded candles and actual modeled exit fill markers',()=>{
 const {events,h,book}=replaySweep(true);
 book(100.09,12650);
 assert.ok(h.pos.chart.bars.length>0);
 h.onTrade({p:100.2,q:2,side:'BUY',exchangeAt:13000},13000);
 h.pending={kind:'exit',due:13150,reason:'test'};
 book(100.3,13150);
 const p=events.find(e=>e.type==='closed').position;
 assert.equal(p.chart.fills.length,1);assert.equal(p.chart.fills[0].at,13150);
 assert.equal(p.chart.bars.at(-1).c,100.2);
 assert.equal(p.levelPrice,100);
});

test('quality score is bounded and missing observations are not rewarded',()=>{
 const q=signalQuality({}, {}, undefined);assert.equal(q.score,0);
 const e={absorption:{normalizedAdverse:2,depthRetention:1},absorptionRate:{refillRatio:.6},flow:{favorable:1000,adverse:10},regime:{exhaustion:true,acceleration:true},plan:{netRoom:.6,risk:.1,cost:.18},depth:{wallRatio:5},rebound:.16,adverseProgressPct:0,spread:.01};
 const a=signalQuality({score:90},e,200);assert.ok(a.score>=90&&a.score<=100);
 assert.equal(a.version,'quality_v1');
 assert.ok(signalQuality({score:90},{...e,pressure:{highRisk:true}},200).score<a.score);
 assert.ok(signalQuality({score:40},e,200).score<a.score);
});
test('quality threshold is optional and does not erase research signals',()=>{
 const {events,h,book}=replaySweep(true);const signal=events.find(e=>e.type==='signal');assert.ok(signal.evidence.quality.score>0);
 book(100.09,12650);assert.equal(h.pos.quality.score,signal.evidence.quality.score);
});

test('reaction profile excludes current and old bars and caps adaptive thresholds',()=>{
 const bars=Array.from({length:30},(_,i)=>({at:i*1000,h:100.2,l:100,c:100.1}));
 bars.push({at:30000,h:200,l:1,c:100});
 const p=reactionProfile(bars,30001,true);
 assert.equal(p.samples,30);assert.equal(p.factor,1.5);assert.equal(p.minRebound,.12);assert.equal(p.maxChase,.25);
 assert.equal(reactionProfile(bars,30001,false).factor,1);
 assert.equal(reactionProfile(bars.slice(0,5),30001,true).factor,1);
 assert.equal(reactionType(-.03,.06,.09,p.minRebound),'below_level');
});
test('storage guard rejects pending entry but allows delayed exit',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',notional:100,feeBps:6,latency:150,researchAllowed:()=>false});
 h.pending={kind:'entry',due:1150,id:'a'};h.onBook(normalizeBook([[99,2]],[[100,2]],1150,1150),1150);
 assert.equal(h.pending,null);assert.ok(events.some(e=>e.reason==='storage_guard'));
 h.pos={id:'b',side:'LONG',entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:99,at:1000,peak:0};
 h.pending={kind:'exit',due:1300,reason:'test'};
 h.onBook(normalizeBook([[101,2]],[[102,2]],1300,1300),1300);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.type==='closed'));
});

test('market eligibility expiry denies pending entry at execution while allowing position exit',()=>{
 const events=[],h=new Hunter('binance:x',e=>events.push(e),{marketFilter:true,mode:'paper',notional:100,feeBps:6,latency:150});
 assert.equal(h.marketAllowed(1000),false);
 h.setEligibility({allowed:true,until:1150},1000);assert.equal(h.marketAllowed(1149),true);
 h.pending={kind:'entry',id:'x',side:'LONG',signalPrice:100,stop:99,due:1150};
 h.lastTrade={at:1100,exchangeAt:1100};
 h.onBook(normalizeBook([[99.99,10]],[[100,10]],1150,1150),1150);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='market_filter'));
 h.pos={id:'b',side:'LONG',entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:99,at:1000,peak:0};
 h.pending={kind:'exit',due:1300,reason:'test'};
 h.onBook(normalizeBook([[101,2]],[[102,2]],1300,1300),1300);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.type==='closed'));
});

test('fine history exposes deep wick breach even when the higher timeframe closes above level',()=>{
 const h=3600000,step=300000;
 const hourly=[102,101,98,100,101,103,100].map((p,i)=>({t:i*h,l:p,h:p+1,c:p+.5}));
 const fine=Array.from({length:12},(_,i)=>({t:6*h+i*step,l:i===4?97.7:99,h:101,c:100}));
 const baseline=levelsFrom({'1h':hourly},7*h);assert.ok(baseline.some(l=>l.side==='LONG'&&l.p===98));
 const filtered=levelsFrom({'1h':hourly,'5m':fine},7*h);assert.ok(!filtered.some(l=>l.side==='LONG'&&l.p===98));
 const l={side:'LONG',p:98,confirmed:6*h};
 assert.equal(reviewLevel(l,fine,7*h).broken,true);
 assert.equal(reviewLevel(l,fine.slice(5),7*h).coverage,'partial');
 assert.equal(reviewLevel({...l,side:'SHORT',p:100},[{t:6*h,h:100.3,l:99,c:100}],7*h).broken,true);
});
test('refresh cancels pending entry for a removed level but not an exit',()=>{
 const {h,events,book}=replaySweep(true);
 h.setLevels([],12501);
 assert.equal(h.pending,null);assert.ok(events.some(e=>e.reason==='level_invalidated'));
 book(100.09,12650);assert.equal(h.pos,null);
 h.pending={kind:'exit',due:13000};h.setLevels([],12700);assert.equal(h.pending.kind,'exit');
});
test('shared flow windows preserve boundary inclusivity and reject future timestamps',()=>{
 const trades=[{at:0,side:'BUY',usd:1},{at:500,side:'SELL',usd:2},{at:750,side:'BUY',usd:3},{at:900,side:'SELL',usd:4},{at:1000,side:'BUY',usd:5},{at:1001,side:'SELL',usd:999}];
 const w=tradeFlowWindows(trades,1000);
 assert.equal(w[100].buy,5);assert.equal(w[100].sell,4);assert.equal(w[250].buy,8);assert.equal(w[500].sell,6);assert.equal(w[1000].buy,9);
});
test('delayed entry keeps the original absolute target price for either direction',()=>{
 for(const side of ['LONG','SHORT']){
  const h=new Hunter('x',()=>{},{mode:'paper',notional:100,feeBps:6,latency:150});
  h.lastTrade={at:1000,exchangeAt:1000};h.pending={kind:'entry',side,id:'x',signalPrice:100,stop:side==='LONG'?99:101,target:.8,due:1150};
  h.onBook(normalizeBook([[99.9,10]],[[100.1,10]],1150,1150),1150);
  assert.ok(h.pos);
  const target=h.pos.entry*(1+(side==='LONG'?1:-1)*h.pos.target/100);
  assert.ok(Math.abs(target-(side==='LONG'?100.8:99.2))<1e-9);
 }
});

test('round-price evidence is scale aware and does not create a standalone level',()=>{
 assert.equal(roundPriceEvidence(99.99).price,100);
 assert.equal(roundPriceEvidence(.010001).near,true);
 assert.equal(roundPriceEvidence(103.2).near,false);
 assert.equal(roundPriceEvidence(0),null);
 assert.equal(levelsFrom({}).length,0);
});
test('wall persistence requires repeated visible snapshots and clears across a gap',()=>{
 const w=new VisibleWalls(),l={p:100,side:'LONG'};
 const book=t=>normalizeBook([[100,3000],[99.99,100],[99.98,100]],[[101,100]],t,t);
 w.update(book(1000),1000);assert.equal(w.near(l,1000).persistent,null);
 w.update(book(1250),1250);w.update(book(1500),1500);
 assert.equal(w.near(l,1500).persistent.price,100);
 assert.equal(w.near(l,2100).persistent,null);
 w.update(book(2100),2100);assert.equal(w.near(l,2100).persistent,null);
});
test('large wall threshold adapts to typical per-price quote size separately by side',()=>{
 const w=new VisibleWalls();
 for(let i=0;i<12;i++){
  const t=1000*i,b=normalizeBook([[100,1500],[99.99,1500],[99.98,1500]],[[101,10],[101.01,10]],t,t);
  w.update(b,t);
 }
 const x=w.near({p:100,side:'LONG'},11000);
 assert.ok(x.baselineReady);assert.ok(x.threshold>440000);assert.equal(x.largest,null);
 assert.equal(w.near({p:101,side:'SHORT'},11000).threshold,200000);
});
test('wall disappearance outside published depth is unknown, not cancelled',()=>{
 const wall={price:100,usd:300000};
 assert.equal(wallContinuity(wall,normalizeBook([[101,1],[100.5,1]],[[102,1]],1,1),'LONG').state,'outside_visible_depth');
 assert.equal(wallContinuity(wall,normalizeBook([[100.1,1],[99.9,1]],[[102,1]],1,1),'LONG').state,'depleted_or_removed');
 assert.equal(wallContinuity(wall,normalizeBook([[100,2900],[99.9,1]],[[102,1]],1,1),'LONG').state,'retained');
});
test('denied market eligibility invalidates existing contact permanently',()=>{
 const {h}=replaySweep(true);
 h.config.marketFilter=true;
 h.setEligibility({allowed:false,until:0},12501);
 assert.ok([...h.contacts.values()].every(c=>c.invalidated));
 h.setEligibility({allowed:true,until:13000},12502);
 assert.ok([...h.contacts.values()].every(c=>c.invalidated));
});

test('depth attribution does not use late or future prints and carries later timestamps',()=>{
 const old={at:1000,exchangeAt:900},next={at:1100,exchangeAt:1000};
 const r=matchDepthInterval([{p:100,q:1,exchangeAt:900},{p:100,q:2,exchangeAt:950},{p:100,q:3,exchangeAt:1050}],old,next);
 assert.equal(r.lateUsd,100);assert.equal(r.traded.get(100),2);assert.equal(r.matchedWindowUsd,200);assert.equal(r.carry.length,1);
 const r2=matchDepthInterval(r.carry,next,{at:1200,exchangeAt:1100});
 assert.equal(r2.traded.get(100),3);
 const r3=matchDepthInterval(r.carry,next,{at:2000,exchangeAt:1900});
 assert.equal(r3.valid,false);assert.equal(r3.unknownUsd,300);
});
test('pending reaction entry rejects spread widening even when price remains favorable',()=>{
 const {h,events}=replaySweep(true);
 h.onBook(normalizeBook([[100.04,100],[99.98,100]],[[100.14,100]],12650,12650),12650);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='spread_after_signal'));
});
test('pending reaction entry rejects loss of reclaimed level',()=>{
 const {h,events,book}=replaySweep(true);
 book(99.98,12650);assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='lost_reclaim_after_signal'));
});
test('pending reaction entry rejects loss of visible support',()=>{
 const {h,events}=replaySweep(true);
 h.onBook(normalizeBook([[100.08,.1],[99.98,.1]],[[100.1,100]],12650,12650),12650);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='depth_lost_after_signal'));
});

test('profit protection uses net peak and does not arm before costs are recovered',()=>{
 assert.equal(profitProtection(.19,.01).armed,false);
 assert.equal(profitProtection(.3,.19).trigger,false);
 assert.equal(profitProtection(.3,.17).trigger,true);
 assert.equal(profitProtection(.3,NaN).armed,false);
});
test('experimental profit retracement triggers on delayed book, default remains off',()=>{
 for(const enabled of [false,true]){
  const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,impactBps:0,latency:150,profitProtection:enabled});
  h.pos={id:'a',side:'LONG',entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:99,at:1000,peak:0,target:.9};
  h.onBook(normalizeBook([[100.45,10]],[[100.46,10]],1100,1100),1100);
  h.onBook(normalizeBook([[100.30,10]],[[100.31,10]],1200,1200),1200);
  assert.equal(h.pending?.reason,enabled?'profit_retracement':undefined);
  if(enabled){h.onBook(normalizeBook([[100.28,10]],[[100.29,10]],1350,1350),1350);assert.equal(h.pos,null);assert.equal(h.exitStudies.size,1)}
 }
});
test('post-exit study uses causal horizons, net costs and missing observations',()=>{
 const p={side:'LONG',qty:1,entryUsd:100,feeBps:6,impactBps:0};
 const study={at:1000,position:p,realizedPct:.1,samples:{},last:null,count:0,bestDeltaPct:null,worstDeltaPct:null};
 const book=(price,at)=>normalizeBook([[price,2]],[[price+.01,2]],at,at);
 updateExitStudy(study,book(100.3,1900),1900);
 updateExitStudy(study,book(101,2100),2100);
 assert.equal(study.samples[1000].observedMs,900);
 assert.ok(Math.abs(study.samples[1000].netPct-(.3-200.3*.0006))<1e-9);
 updateExitStudy(study,book(102,4100),4100);
 assert.equal(study.samples[3000],null);
 assert.equal(updateExitStudy(study,book(103,31001),31001),true);
 assert.equal(study.samples[30000],null);
 assert.equal(postExitMark(normalizeBook([[100,.5]],[[101,2]],1,1),p),null);
 const short=postExitMark(normalizeBook([[99.69,2]],[[99.7,2]],1,1),{...p,side:'SHORT'});
 assert.ok(Math.abs(short.netPct-(.3-199.7*.0006))<1e-9);
});
test('feed gap aborts research without fabricating post-exit result',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6});
 h.eventAt=1000;h.closePosition('target',{id:'a',side:'LONG',qty:1,entryUsd:100,exitUsd:101});
 h.reset('gap',2000);assert.equal(h.exitStudies.size,0);
 assert.ok(events.some(e=>e.type==='post_exit_aborted'));assert.ok(!events.some(e=>e.type==='post_exit_outcome'));
});

test('impulse velocity requires genuine directional progress and sufficient observation span',()=>{
 const trades=[{at:600,p:100,usd:100,side:'BUY'},{at:700,p:100.01,usd:100,side:'BUY'},{at:800,p:100.02,usd:600,side:'BUY'},{at:950,p:100.1,usd:600,side:'BUY'}];
 const x=impulseEvidence(trades,'LONG',1000,1000);assert.equal(x.state,'accelerating');assert.ok(x.windows[0].velocityPctPerSec>.5);
 assert.equal(impulseEvidence(trades.map(t=>({...t,p:100})),'LONG',1000,1000).state,'stalled');
 assert.equal(impulseEvidence(trades,'LONG',1000,0).state,'insufficient');
 assert.equal(impulseEvidence([{...trades[2],at:950},trades[3]],'LONG',1000,1000).state,'insufficient');
 assert.equal(impulseEvidence([...trades,{at:1001,p:1,usd:1e9,side:'SELL'}],'LONG',1000,1000).state,'accelerating');
});
test('renewed pressure needs adverse favorable adverse sequence and actual adverse price move',()=>{
 const t=[{at:300,p:100.1,usd:500,side:'SELL'},{at:450,p:100,usd:500,side:'SELL'},{at:550,p:100,usd:300,side:'BUY'},{at:700,p:100.1,usd:300,side:'BUY'},{at:800,p:100.1,usd:600,side:'SELL'},{at:950,p:100,usd:600,side:'SELL'}];
 assert.equal(impulseEvidence(t,'LONG',1000,1000).state,'renewed_pressure');
 const mirror=t.map(x=>({...x,p:200-x.p,side:x.side==='BUY'?'SELL':'BUY'}));
 assert.equal(impulseEvidence(mirror,'SHORT',1000,1000).state,'renewed_pressure');
 assert.equal(impulseEvidence(t.slice(2),'LONG',1000,1000).renewedPressure,false);
});
test('impulse evidence is captured without additional hard entry gates',()=>{
 const {h,events,book}=replaySweep(true);const signal=events.find(e=>e.type==='signal');
 assert.equal(signal.evidence.impulse.version,'impulse_v1');
 book(100.09,12650);assert.ok(h.pos);assert.equal(h.pos.entryImpulse,signal.evidence.impulse.state);
});

test('stop stress includes exit-side sweep and both fees in either direction',()=>{
 const book=normalizeBook([[100,1],[99.5,1]],[[100.1,1],[100.6,1]],1000,1000);
 const a=stopRiskEstimate(book,{side:'LONG',entry:100.1,qty:2,stop:99.8,feeBps:6,impactBps:3});
 assert.ok(a.available);assert.ok(a.visibleSlipPct>.24);assert.ok(a.estimatedLossPct>a.priceRiskPct+.3);
 const b=stopRiskEstimate(book,{side:'SHORT',entry:100,qty:2,stop:100.4,feeBps:6,impactBps:3});
 assert.ok(b.available);assert.ok(b.stressedStop>100.4);assert.ok(b.estimatedLossPct>b.priceRiskPct+.3);
 assert.equal(stopRiskEstimate(book,{side:'LONG',entry:100,qty:3,stop:99}).available,false);
 assert.equal(stopRiskEstimate(book,{side:'LONG',entry:100,qty:1,stop:100}).stopAlreadyCrossed,true);
});
test('stop buffer scale changes only volatility component and never exceeds cap',()=>{
 const input={level:{side:'LONG',reaction:3},levels:[],price:100,extreme:99.95,spread:.01,volatility:.2};
 assert.ok(reactionPlan({...input,stopBufferScale:2}).stop<reactionPlan(input).stop);
 assert.ok(reactionPlan({...input,stopBufferScale:.5}).stop>reactionPlan(input).stop);
 assert.equal(reactionPlan({...input,volatility:10,stopBufferScale:2}).buffer,.2);
});
test('optional estimated loss ceiling denies entry with recorded reason, defaults remain compatible',()=>{
 const {h,events,book}=replaySweep(true);
 h.config.maxEstimatedStopLossPct=.01;
 book(100.09,12650);assert.equal(h.pos,null);
 assert.ok(events.some(e=>e.reason==='estimated_stop_risk'));
 const other=replaySweep(true);other.book(100.09,12650);
 assert.ok(other.h.pos.stopRisk.available);
 assert.equal(other.h.pos.levelContext.tf,'unknown');
});

test('dynamic size respects actual stressed notional and risk budget in both directions',()=>{
 const b=normalizeBook([[99.99,.5],[99.8,100]],[[100.01,.5],[100.2,100]],1000,1000);
 for(const side of ['LONG','SHORT']){
  const o={side,signalPrice:100,stop:side==='LONG'?99.5:100.5};
  const cfg={notional:1000,minNotional:10,feeBps:6,impactBps:3};
  const x=sizeByRisk(b,o,cfg,{lossUsd:1,notionalUsd:200});
  assert.ok(x);assert.ok(x.fill.usd<=200);assert.ok(x.risk.estimatedLossUsd<=1);assert.ok(x.fill.usd>=10);
  assert.equal(sizeByRisk(b,o,cfg,{lossUsd:.001,notionalUsd:200}),null);
  assert.equal(sizeByRisk(b,o,cfg,null),null);
 }
});
test('dynamic sizing refuses missing exit depth and crossed stop',()=>{
 const b=normalizeBook([[99,.001]],[[100,100]],1000,1000);
 const cfg={notional:100,minNotional:10,feeBps:6,impactBps:3};
 assert.equal(sizeByRisk(b,{side:'LONG',signalPrice:100,stop:98},cfg,{lossUsd:100,notionalUsd:100}),null);
 assert.equal(sizeByRisk(b,{side:'LONG',signalPrice:100,stop:99.5},cfg,{lossUsd:100,notionalUsd:100}),null);
});
test('delayed dynamic entry uses latest budget and does not fall back to fixed notional',()=>{
 const {h,events,book}=replaySweep(true);h.config.dynamicSizing=true;h.config.minNotional=10;
 h.config.sizingBudget=()=>({lossUsd:1,notionalUsd:50});
 book(100.09,12650);assert.ok(h.pos);assert.ok(h.pos.entryUsd<=50);assert.equal(h.pos.sizing.mode,'risk');
 const denied=replaySweep(true);denied.h.config.dynamicSizing=true;denied.h.config.sizingBudget=()=>null;
 denied.book(100.09,12650);assert.equal(denied.h.pos,null);assert.ok(denied.events.some(e=>e.reason==='dynamic_size_unavailable'));
});

test('cached directional regime is invalidated for each accepted trade even at identical receive time',()=>{
 const h=new Hunter('x',()=>{},{mode:'observe'});
 h.onTrade({p:100,q:1,side:'BUY',exchangeAt:1000},1000);
 const a=h.regime('LONG',1000);
 assert.equal(a,h.regime('LONG',1000));
 h.onTrade({p:100.01,q:2,side:'BUY',exchangeAt:1000},1000);
 const b=h.regime('LONG',1000);
 assert.equal(b.windows[0].count,2);
 assert.equal(h.regime('SHORT',1000).windows[0].adverse,b.windows[0].favorable);
 assert.equal(h.regime('LONG',2001).windows[0].count,0);
 h.reset('gap',2001);assert.equal(h.regime('LONG',2001).windows[0].count,0);
});
test('account mark and exit decision use identical executable liquidation estimate',()=>{
 const events=[],marks=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,impactBps:3,latency:150,markExposure:(id,m)=>marks.push(m)});
 h.pos={id:'a',side:'LONG',entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:99,at:1000,peak:0,target:.2};
 h.onBook(normalizeBook([[100.3,2]],[[100.31,2]],1100,1100),1100);
 assert.equal(marks.length,1);assert.equal(events.find(e=>e.type==='exit_signal').net,marks[0].netPct);
});

test('depth-only updates release expired trade prints but preserve inclusive window boundary',()=>{
 const h=new Hunter('x',()=>{},{mode:'observe'});
 h.onTrade({p:100,q:1,side:'BUY',exchangeAt:1000},1000);
 h.onTrade({p:100,q:2,side:'SELL',exchangeAt:1100},1100);
 h.onBook(normalizeBook([[99.99,1]],[[100.01,1]],2100,2100),2100);
 assert.equal(h.trades.length,1);assert.equal(h.trades[0].at,1100);
 assert.equal(h.flow({side:'LONG'},1000,2100).adverse,200);
 h.onBook(normalizeBook([[99.99,1]],[[100.01,1]],2101,2101),2101);
 assert.equal(h.trades.length,0);
});

test('near miss does not consume a level, actual trade at level does',()=>{
 const h=new Hunter('x',()=>{},{mode:'observe'});h.setLevels([{id:'a',p:100,side:'LONG'}],0);
 const tick=(p,t)=>{h.onBook(normalizeBook([[p-.01,10]],[[p+.01,10]],t,t),t);h.onTrade({p,q:5,side:'SELL',exchangeAt:t},t)};
 tick(101,1000);tick(100.02,1100);assert.equal(h.contacts.size,0);assert.equal(h.used.size,0);
 tick(100,1200);assert.equal(h.contacts.size,1);assert.equal(h.used.size,1);
});
test('execution beyond maximum chase rejects even if price drift from signal is modest',()=>{
 const {h,events}=replaySweep(true);
 h.onBook(normalizeBook([[100.18,100],[100.1,100],[99.98,100],[99.95,100]],[[100.21,100]],12650,12650),12650);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='chase_after_signal'));
});
test('reaction deadline also applies to delayed entry',()=>{
 const {h,events,book}=replaySweep(true);
 const c=[...h.contacts.values()][0];c.profile={...c.profile,maxWindowMs:449};
 book(100.09,12650);assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='reaction_expired_after_signal'));
});
test('favorable flow before contact cannot confirm the later reaction',()=>{
 const {h,events}=replaySweep(true),c=[...h.contacts.values()][0];
 h.pending=null;c.signaled=false;c.at=12400;c.rejectionCounts={};
 h.trades=[{at:12399,p:100,usd:3000,side:'BUY'},{at:12500,p:100.09,usd:1,side:'BUY'}];
 h.flowCache=null;h.regimeCache=null;h.impulseCache=null;
 h.evaluate(c,{p:100.09,q:.01,usd:1,side:'BUY',exchangeAt:12500},12500);
 assert.equal(c.rejectionCounts.flow_not_reversed,1);assert.equal(c.signaled,false);
});

test('planned fixed-size entry also requires sufficient observable exit depth',()=>{
 const {h,events}=replaySweep(true);
 const c=[...h.contacts.values()][0];h.pending.signalDepthUsd=1;
 h.onBook(normalizeBook([[100.08,.1],[99.98,.1]],[[100.1,100]],12650,12650),12650);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='exit_depth_unavailable'));
});
test('short near miss does not consume high before actual trade reaches it',()=>{
 const h=new Hunter('x',()=>{},{mode:'observe'});h.setLevels([{id:'a',p:100,side:'SHORT'}],0);
 const tick=(p,t)=>{h.onBook(normalizeBook([[p-.01,10]],[[p+.01,10]],t,t),t);h.onTrade({p,q:5,side:'BUY',exchangeAt:t},t)};
 tick(99,1000);tick(99.98,1100);assert.equal(h.contacts.size,0);tick(100,1200);assert.equal(h.contacts.size,1);
});

test('historical near misses are not actual tests; contiguous exact tests are counted once',()=>{
 const l={p:100,side:'LONG',confirmed:0},step=300000;
 const rows=[100.05,100.04,100.5,100,99.98,100.5,100].map((low,i)=>({t:i*step,l:low,h:101,c:100.5}));
 const r=reviewHistory(l,rows,7*step,step);
 assert.equal(r.coverage,'complete');assert.equal(r.touches,3);assert.equal(r.actualTouches,2);
 assert.equal(reviewHistory(l,rows.slice(1),7*step,step).coverage,'partial');
 const short=reviewHistory({p:100,side:'SHORT',confirmed:0},[{t:0,h:100.4,l:99,c:99.8}],step,step);
 assert.equal(short.broken,true);
});
test('deep wick during pivot confirmation invalidates even when the candle closes back inside',()=>{
 const h=3600000,rows=[102,101,98,100,101,97.6,100].map((p,i)=>({t:i*h,l:p,h:i===5?104:p+1,c:i===5?100:p+.5}));
 assert.ok(!levelsFrom({'1h':rows},7*h).some(l=>l.side==='LONG'&&l.p===98));
});
test('fresh local 5m pivot can corroborate 1h but cannot become an independent entry level',()=>{
 const h=3600000,step=300000,hourly=[102,101,98,100,101,103,100].map((p,i)=>({t:i*h,l:p,h:p+1,c:p+.5}));
 const fine=Array.from({length:84},(_,i)=>{const p=hourly[Math.floor(i/12)].l,low=i===27?98:p===98?98.7:p+.1;return {t:i*step,l:low,h:p+1,c:p+.9}});
 const all=levelsFrom({'1h':hourly,'5m':fine},7*h),level=all.find(l=>l.side==='LONG'&&l.p===98);
 assert.ok(level);assert.ok(level.sources.some(s=>s.tf==='5m'));assert.equal(level.freshness,'fresh_observed');assert.equal(level.actualTouches,0);
 assert.ok(!levelsFrom({'5m':fine},7*h).some(l=>l.tf==='5m'));
 assert.equal(levelsFrom({'1h':hourly},7*h).find(l=>l.side==='LONG'&&l.p===98).freshness,'uncertain');
});
test('strict freshness mode blocks retested and unknown levels, including delayed entries',()=>{
 const h=new Hunter('x',()=>{},{mode:'observe',freshLevelsOnly:true});
 assert.equal(h.levelAllowed({freshness:'fresh_observed'}),true);assert.equal(h.levelAllowed({freshness:'retested'}),false);assert.equal(h.levelAllowed({}),false);
 const run=replaySweep(true);run.h.config.freshLevelsOnly=true;run.book(100.09,12650);
 assert.equal(run.h.pos,null);assert.ok(run.events.some(e=>e.reason==='level_invalidated'));
});
test('strict matched absorption mode requires price-matched refill evidence, not just broad retention',()=>{
 const {h}=replaySweep(true),c=[...h.contacts.values()][0];
 h.pending=null;c.signaled=false;c.rejectionCounts={};c.wallFlow.replenished=0;c.matchedRefillCycles=0;
 h.config.matchedAbsorptionOnly=true;
 h.onTrade({p:100.09,q:30,side:'BUY',exchangeAt:12501},12501);
 assert.equal(c.rejectionCounts.matched_absorption_unconfirmed,1);assert.equal(c.signaled,false);
});

test('contextual reaction profile adapts to completed volatility, spread and trade rate within safety bounds',()=>{
 const rows=(range,count)=>Array.from({length:60},(_,i)=>({at:i*1000,h:100+range,l:100,c:100,count}));
 const spreads=Array.from({length:60},(_,i)=>({at:i*1000,spread:.01}));
 const slow=contextualReactionProfile(rows(.04,2),spreads,60000),fast=contextualReactionProfile(rows(.2,40),spreads,60000);
 assert.equal(slow.ready,true);assert.equal(slow.minRebound,.06);assert.equal(slow.maxBreak,.12);assert.equal(slow.maxWindowMs,4000);
 assert.equal(fast.minRebound,.12);assert.equal(fast.maxBreak,.25);assert.equal(fast.maxWindowMs,1500);assert.equal(fast.maxChase,.25);
 assert.equal(fast.spreadLimit,.025);
 const contaminated=contextualReactionProfile([...rows(.04,2),{at:60000,h:200,l:100,c:100,count:10000}],[...spreads,{at:60000,spread:10}],60001);
 assert.equal(contaminated.minRebound,slow.minRebound);assert.equal(contaminated.tradeRate,slow.tradeRate);
 const missing=contextualReactionProfile(rows(.04,2),[],60000);
 assert.equal(missing.ready,false);assert.equal(missing.maxBreak,.25);assert.equal(missing.maxWindowMs,3000);
});
test('contextual penetration and spread thresholds remain frozen until delayed execution',()=>{
 const run=replaySweep(true),c=[...run.h.contacts.values()][0];
 c.profile={...c.profile,maxBreak:.12};c.worst=-.13;
 run.book(100.09,12650);assert.equal(run.h.pos,null);assert.ok(run.events.some(e=>e.reason==='breakthrough_after_signal'));
 const wide=replaySweep(true),w=[...wide.h.contacts.values()][0];
 w.profile={...w.profile,spreadLimit:.025};
 wide.h.onBook(normalizeBook([[100.08,100],[99.98,100],[99.95,100]],[[100.12,100]],12650,12650),12650);
 assert.equal(wide.h.pos,null);assert.ok(wide.events.some(e=>e.reason==='spread_after_signal'));
});

test('expired eligibility cannot revive pending entry on renewal without a market event',()=>{
 const {h,events}=replaySweep(true);
 h.config.marketFilter=true;h.setEligibility({allowed:true,until:12550},12501);
 h.setEligibility({allowed:true,until:20000},12600);
 assert.equal(h.pending,null);assert.ok([...h.contacts.values()].every(c=>c.invalidated));assert.ok(events.some(e=>e.reason==='market_filter_interrupted'));
 h.pending={kind:'exit',due:12700};h.setEligibility({allowed:false,until:0},12601);
 assert.equal(h.pending.kind,'exit');
});

test('standalone wall requires a warmed baseline, prior persistence, actual crossing and no historical overlap',()=>{
 const w=new VisibleWalls(),p={p:100.1,at:10000},t={p:100,at:10100};
 const b=normalizeBook([[100,3000],[99.99,10]],[[100.11,10]],10000,10000);
 w.samples.bids=Array(10).fill(1000);w.thresholds.bids=200000;
 w.sides.bids.set(100,{price:100,usd:300000,minUsd:300000,firstAt:9400,lastAt:10000,updates:4});
 assert.ok(standaloneCandidates(p,t,b,w,[],10100).some(x=>x.source==='wall'));
 assert.equal(standaloneCandidates(p,t,b,w,[{side:'LONG',p:100}],10100).length,0);
 assert.equal(standaloneCandidates(p,{p:100.01},b,w,[],10100).length,0);
 w.sides.bids.get(100).firstAt=9900;
 assert.ok(!standaloneCandidates(p,t,b,w,[],10100).some(x=>x.source==='wall'));
 w.samples.bids=[];assert.ok(!standaloneCandidates(p,t,b,w,[],10100).some(x=>x.source==='wall'));
});
test('standalone round test recognizes gradual crossing symmetrically, not a near miss',()=>{
 const w=new VisibleWalls(),b=normalizeBook([[99.99,10]],[[100.01,10]],1000,1000);
 for(const [side,prior,previous,p] of [['LONG',100.1,100.01,100],['SHORT',99.9,99.99,100]]){
  const a=standaloneCandidates({p:previous,at:900},{p},b,w,[],1000,[{p:prior,at:500}]);
  assert.ok(a.some(x=>x.source==='round'&&x.side===side&&x.p===100));
 }
});
test('standalone research never creates a paper order and finalizes causal horizons with missing data',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',standaloneResearch:true,latency:150,feeBps:6,notional:100});
 const tick=(p,t)=>{h.onBook(normalizeBook([[p-.01,10]],[[p+.01,10]],t,t),t);h.onTrade({p,q:1,side:'SELL',exchangeAt:t},t)};
 tick(100.1,1000);tick(100,1100);assert.equal(h.standalone.active.size,1);
 tick(100.1,2000);tick(100.2,2200);
 h.onBook(normalizeBook([[100.19,10]],[[100.21,10]],11101,11101),11101);
 const e=events.find(x=>x.type==='standalone_outcome');
 assert.ok(e);assert.equal(e.firstEvent.type,'reaction');assert.equal(e.samples[1000].observedMs,900);assert.equal(e.samples[3000],null);
 assert.equal(h.pos,null);assert.equal(h.pending,null);assert.ok(!events.some(x=>x.type==='entry'||x.type==='signal'));
});
test('standalone observation aborts on feed reset rather than manufacturing outcome',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'observe',standaloneResearch:true});
 for(const [p,t] of [[100.1,1000],[100,1100]]){h.onBook(normalizeBook([[p-.01,10]],[[p+.01,10]],t,t),t);h.onTrade({p,q:1,side:'SELL',exchangeAt:t},t)}
 assert.equal(h.standalone.active.size,1);h.reset('gap',1200);
 assert.equal(h.standalone.active.size,0);assert.ok(events.some(e=>e.type==='standalone_aborted'));assert.ok(!events.some(e=>e.type==='standalone_outcome'));
});

test('exact wall replenishment tracks only adverse prints at the precise price in valid depth intervals',()=>{
 const book=(q,at)=>normalizeBook([[100,q],[99.99,1]],[[100.01,10]],at,at);
 const w=new WallStudy('LONG',100,book(3000,1000));
 w.trade({p:100,q:1000,side:'SELL',exchangeAt:1050});
 w.trade({p:99.99,q:9999,side:'SELL',exchangeAt:1050});
 w.trade({p:100,q:9999,side:'BUY',exchangeAt:1050});
 w.book(book(2900,1100));
 w.trade({p:100,q:1000,side:'SELL',exchangeAt:1150});w.book(book(2800,1200));
 const x=w.snapshot();assert.equal(x.matchedUsd,200000);assert.equal(x.refillUsd,180000);
 assert.equal(x.refillCycles,2);assert.equal(x.state,'repeated_refill_proxy');assert.equal(x.unexplainedUsd,0);
});
test('wall depletion distinguishes supported reduction from unknown execution and loss of visibility',()=>{
 const b=(q,at)=>normalizeBook([[100.01,1],...(q?[[100,q]]:[]),[99.99,1]],[[100.02,10]],at,at);
 const a=new WallStudy('LONG',100,b(3000,1000));a.trade({p:100,q:2900,side:'SELL',exchangeAt:1050});a.book(b(100,1100));
 assert.equal(a.snapshot().state,'trade_supported_depletion');
 const w=new WallStudy('LONG',100,b(3000,1000));w.book(b(0,1100));assert.equal(w.snapshot().state,'unexplained_reduction');
 assert.equal(exactPriceDepth(b(0,1100),'LONG',100),0);
 const outside=normalizeBook([[99.99,10],[99.98,10]],[[100.01,10]],1200,1200);
 w.book(outside);assert.equal(w.snapshot().state,'outside_visible_depth');assert.equal(w.snapshot().currentUsd,null);
});
test('wall study rejects late or future trades, interval gaps and mirrors short',()=>{
 const b=(q,at)=>normalizeBook([[99.99,10]],[[100,q],[100.01,1]],at,at);
 const w=new WallStudy('SHORT',100,b(3000,1000));
 w.trade({p:100,q:100,side:'BUY',exchangeAt:1000});w.trade({p:100,q:200,side:'BUY',exchangeAt:1150});
 w.book(b(3000,1100));assert.equal(w.snapshot().lateUsd,10000);assert.equal(w.snapshot().pendingUsd,20000);assert.equal(w.snapshot().matchedUsd,0);
 w.book(b(3000,1200));assert.equal(w.snapshot().matchedUsd,20000);
 w.trade({p:100,q:500,side:'BUY',exchangeAt:1500});w.book(b(3000,2000));
 assert.equal(w.snapshot().unknownUsd,50000);assert.equal(w.snapshot().state,'insufficient');
});

test('wall refill continuity resets at unknown intervals and retains observed transition counts',()=>{
 const b=(q,at)=>normalizeBook([[100,q],[99.99,1]],[[100.01,10]],at,at);
 const w=new WallStudy('LONG',100,b(3000,1000));
 for(const at of [1100,1200]){w.trade({p:100,q:1000,side:'SELL',exchangeAt:at-50});w.book(b(3000,at))}
 assert.equal(w.snapshot().state,'repeated_refill_proxy');assert.equal(w.snapshot().transitions.repeated_refill_proxy,1);
 w.book(b(3000,2000));assert.equal(w.snapshot().segmentRefillCycles,0);
 w.trade({p:100,q:1000,side:'SELL',exchangeAt:2050});w.book(b(3000,2100));
 assert.equal(w.snapshot().state,'visible');assert.equal(w.snapshot().refillCycles,3);
});
test('standalone wall horizons exclude future book evidence and preserve exact-price study',()=>{
 const events=[],w=new VisibleWalls();w.samples.bids=Array(10).fill(1000);w.thresholds.bids=200000;
 w.sides.bids.set(100,{price:100,usd:300000,minUsd:300000,firstAt:400,lastAt:1000,updates:4});
 const b=(q,at)=>normalizeBook([[100,q],[99.99,1]],[[100.01,10]],at,at);
 let id=0;const study=new StandaloneStudies((type,e)=>events.push({type,...e}),()=>String(++id));
 study.trade({p:100.1,at:1000},{p:100,q:10,side:'SELL',exchangeAt:1050},b(3000,1000),w,[],1100,true);
 for(const at of [1200,1400,1600,1800,2000])study.book(b(3000,at),at);
 study.book(b(100,2200),2200);
 const c=[...study.active.values()].find(c=>c.source==='wall');
 assert.equal(c.wallSamples[1000].currentUsd,300000);assert.equal(c.wallStudy.snapshot().currentUsd,10000);
 study.book(b(100,11101),11101);
 const e=events.find(e=>e.type==='standalone_outcome'&&e.source==='wall');assert.ok(e);assert.equal(e.wallSamples[3000],null);
});

test('depletion acceleration uses disjoint valid intervals and distinguishes unexplained reduction',()=>{
 const row=(oldUsd,newUsd,executedUsd,refillUsd,unexplainedUsd=0)=>({oldUsd,newUsd,executedUsd,refillUsd,removedUsd:Math.max(0,oldUsd-newUsd),unexplainedUsd,ms:100});
 const rows=[row(300000,295000,50000,45000),row(295000,290000,50000,45000),row(290000,240000,50000,0),row(240000,190000,50000,0)];
 const e=wallDepletionEvidence(rows,190000,300000);
 assert.equal(e.ready,true);assert.equal(e.state,'accelerating_drain');assert.equal(e.current.drainUsdPerSec,500000);assert.equal(e.secondsToExhaust,.38);
 const unknown=rows.map((x,i)=>i<2?x:{...x,unexplainedUsd:x.removedUsd});
 assert.equal(wallDepletionEvidence(unknown,190000,300000).state,'unexplained_drain');
 assert.equal(wallDepletionEvidence(rows.slice(1),190000,300000).ready,false);
});
test('depletion history clears across missing depth and does not infer remaining time',()=>{
 const b=(q,at)=>normalizeBook([[100,q],[99.99,1]],[[100.01,10]],at,at);
 const w=new WallStudy('LONG',100,b(3000,1000));
 for(const [at,q,executed] of [[1100,2950,500],[1200,2900,500],[1300,2400,500],[1400,1900,500]]){
   w.trade({p:100,q:executed,side:'SELL',exchangeAt:at-50});w.book(b(q,at));
 }
 assert.equal(w.snapshot().depletion.state,'accelerating_drain');
 w.book(b(1900,2100));assert.equal(w.snapshot().depletion.ready,false);assert.equal(w.snapshot().depletion.secondsToExhaust,null);
});

test('impulse timing waits for new acceleration after fully qualified reaction',()=>{
 const {h,events,book}=replaySweep(true,{entryTiming:'impulse'});
 const c=[...h.contacts.values()][0];
 assert.equal(c.firstQualified.at,12500);assert.equal(h.pending,null);
 assert.ok(events.some(e=>e.type==='entry_wait'));assert.ok(!events.some(e=>e.type==='signal'));
 const tick=(p,at,q)=>{book(p,at);h.onTrade({p,q,side:'BUY',exchangeAt:at},at)};
 tick(100.09,12550,2);tick(100.10,12600,2);
 tick(100.11,12800,20);tick(100.145,12850,20);
 const signal=events.find(e=>e.type==='signal');
 assert.ok(signal);assert.equal(signal.evidence.entryTiming.mode,'impulse');assert.equal(signal.evidence.entryTiming.firstQualifiedAt,12500);assert.ok(signal.evidence.entryTiming.waitMs>0);
 assert.equal(h.pos,null);book(100.145,13000);assert.ok(h.pos);assert.equal(h.pos.entryTiming.mode,'impulse');
});
test('lost reclaim while waiting permanently cancels experimental impulse entry',()=>{
 const {h,events,book}=replaySweep(true,{entryTiming:'impulse'});const c=[...h.contacts.values()][0];
 book(99.99,12550);h.onTrade({p:99.99,q:20,side:'SELL',exchangeAt:12550},12550);
 assert.equal(c.invalidated,true);assert.ok(events.some(e=>e.type==='entry_wait_aborted'));
 book(100.1,12900);h.onTrade({p:100.1,q:100,side:'BUY',exchangeAt:12900},12900);
 assert.equal(h.pending,null);assert.ok(!events.some(e=>e.type==='signal'));
});
test('baseline timing records first qualifying reaction without extra wait',()=>{
 const {events}=replaySweep(true);const s=events.find(e=>e.type==='signal');
 assert.equal(s.evidence.entryTiming.mode,'reaction');assert.equal(s.evidence.entryTiming.waitMs,0);
});

test('impulse entry cannot revive after a transient loss of reclaim during execution delay',()=>{
 const {h,events,book}=replaySweep(true,{entryTiming:'impulse'});
 const tick=(p,at,q,side='BUY')=>{book(p,at);h.onTrade({p,q,side,exchangeAt:at},at)};
 tick(100.09,12550,2);tick(100.10,12600,2);tick(100.11,12800,20);tick(100.145,12850,20);
 assert.ok(h.pending);tick(99.99,12900,2,'SELL');assert.equal(h.pending,null);
 book(100.145,13000);assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='lost_reclaim_during_impulse_delay'));
});

test('opposing depth uses equal midprice bands and detects only persistent obstacles before required reward',()=>{
 const b=normalizeBook([[99.99,100],[99.95,100],[99.8,1]],[[100.01,100],[100.05,3000],[100.2,1],[101,5000]],1000,1000);
 const w=new VisibleWalls();w.samples.asks=Array(10).fill(1000);
 w.sides.asks.set(100.05,{price:100.05,usd:300150,minUsd:300150,firstAt:400,lastAt:1000,updates:4});
 w.sides.asks.set(101,{price:101,usd:505000,minUsd:505000,firstAt:400,lastAt:1000,updates:4});
 const plan={target:.9,cost:.18,risk:.1},x=opposingDepthEvidence(b,'LONG',100,plan,w,1000,1000);
 assert.equal(x.state,'observed_obstacle');assert.equal(x.nearestObstacle.price,100.05);assert.equal(x.obstacleCount,1);
 assert.equal(x.bandComplete,true);assert.ok(x.imbalance<0);assert.equal(x.targetCoverage,'complete');
 assert.equal(opposingDepthEvidence(b,'LONG',100,plan,w,1000,200000).state,'no_observed_obstacle');
 w.sides.asks.get(100.05).firstAt=900;
 assert.equal(opposingDepthEvidence(b,'LONG',100,plan,w,1000,1000).state,'no_observed_obstacle');
});
test('partial depth never implies a complete favorable corridor or comparable imbalance',()=>{
 const b=normalizeBook([[99.99,10]],[[100.01,10]],1000,1000),w=new VisibleWalls();
 w.samples.bids=Array(10).fill(1000);
 const x=opposingDepthEvidence(b,'SHORT',100,{target:.9,cost:.18,risk:.1},w,1000,50);
 assert.equal(x.state,'unknown');assert.equal(x.targetCoverage,'partial');assert.equal(x.requiredCoverage,'partial');assert.equal(x.imbalance,null);
});
test('opposing wall detection mirrors short and does not count stale or unobserved wall quantities',()=>{
 const b=normalizeBook([[99.99,100],[99.95,3000],[99,1]],[[100.01,100],[100.05,100],[100.2,1]],1000,1000);
 const w=new VisibleWalls();w.samples.bids=Array(10).fill(1000);
 w.sides.bids.set(99.95,{price:99.95,usd:299850,minUsd:299850,firstAt:400,lastAt:1000,updates:4});
 const plan={target:.9,cost:.18,risk:.1};
 assert.equal(opposingDepthEvidence(b,'SHORT',100,plan,w,1000,50).state,'observed_obstacle');
 assert.equal(opposingDepthEvidence(b,'SHORT',100,plan,w,1600,50).state,'no_observed_obstacle');
 const thin=normalizeBook([[99.99,100],[99.95,1],[99,1]],[[100.01,100],[100.2,1]],1000,1000);
 assert.equal(opposingDepthEvidence(thin,'SHORT',100,plan,w,1000,50).state,'no_observed_obstacle');
});
test('optional opposing guard rechecks actual book after delayed entry; default remains observational',()=>{
 for(const enabled of [true,false]){
  const {h,events}=replaySweep(true);h.config.opposingWallGuard=enabled;
  h.visibleWalls.samples.asks=Array(10).fill(1000);
  h.visibleWalls.sides.asks.set(100.1,{price:100.1,usd:400400,minUsd:400400,firstAt:12000,lastAt:12500,updates:4});
  h.onBook(normalizeBook([[100.08,100],[99.98,100],[99.95,100]],[[100.1,4000],[100.8,100]],12650,12650),12650);
  if(enabled){assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason==='opposing_wall_after_signal'))}
  else {assert.ok(h.pos);assert.equal(h.pos.opposingDepth.state,'observed_obstacle')}
 }
});

test('opposing guard denies a qualified signal with a persistent visible obstacle',()=>{
 const {h,events}=replaySweep(true),c=[...h.contacts.values()][0];
 h.pending=null;c.signaled=false;c.firstQualified=null;h.config.opposingWallGuard=true;
 h.visibleWalls.samples.asks=Array(10).fill(1000);
 h.visibleWalls.sides.asks.set(100.1,{price:100.1,usd:400400,minUsd:400400,firstAt:12000,lastAt:12500,updates:4});
 h.onBook(normalizeBook([[100.08,100],[99.98,100],[99.95,100]],[[100.1,4000],[100.8,100]],12501,12501),12501);
 h.onTrade({p:100.09,q:30,side:'BUY',exchangeAt:12502},12502);
 assert.equal(c.rejectionCounts.opposing_wall,1);assert.equal(c.signaled,false);assert.equal(h.pending,null);
 assert.equal(events.filter(e=>e.type==='signal').length,1);
});

test('corridor clearance separates matched turnover from unexplained reduction',()=>{
 const b=(qty,at)=>normalizeBook([[99.99,1]],[[100.01,1],...(qty?[[100.1,qty]]:[]),[100.5,1]],at,at);
 const a=b(3000,1000),next=b(0,1100),prints=[{p:100.1,q:2500,exchangeAt:1050}];
 const x=corridorChange(a,next,'LONG',100,100.4,200000,prints);
 assert.equal(x.state,'trade_supported_clearance');assert.equal(x.cleared,true);assert.equal(x.matchedUsd,250250);
 assert.equal(corridorChange(a,next,'LONG',100,100.4,200000,[]).state,'unexplained_clearance');
 const partial=normalizeBook([[99.99,1]],[[100.01,1],[100.2,1]],1100,1100);
 assert.equal(corridorChange(a,partial,'LONG',100,100.4,200000,prints).cleared,false);
});
test('corridor detects redistribution without assuming the same owner and ignores loss of visibility',()=>{
 const a=normalizeBook([[99.99,1]],[[100.01,1],[100.1,3000],[100.5,1]],1000,1000);
 const b=normalizeBook([[99.99,1]],[[100.01,1],[100.2,3000],[100.5,1]],1100,1100);
 assert.equal(corridorChange(a,b,'LONG',100,100.4,200000,[]).state,'redistribution_proxy');
 const outside=normalizeBook([[100.14,1]],[[100.15,1],[100.5,1]],1100,1100);
 const x=corridorChange(a,outside,'LONG',100,100.4,200000,[]);
 assert.equal(x.state,'unknown');assert.equal(x.cleared,false);assert.equal(x.removedUsd,0);assert.ok(x.unknownDepthUsd>0);
});
test('short corridor mirrors long; only post-clearance trades establish outcome',()=>{
 const a=normalizeBook([[99.99,1],[99.9,3000],[99.5,1]],[[100.01,1]],1000,1000);
 const b=normalizeBook([[99.99,1],[99.5,1]],[[100.01,1]],1100,1100);
 const c=new CorridorStudy('SHORT',100,99.6,200000,a,1000);
 c.trade({p:99.9,q:3000,side:'SELL',exchangeAt:1050},1050);
 c.book(b,1100,{p:100,at:1050});
 assert.equal(c.snapshot().firstClearance.state,'trade_supported_clearance');
 c.trade({p:99.8,q:1,side:'SELL',exchangeAt:1100},1100);assert.equal(c.snapshot().afterClearance,null);
 c.trade({p:99.8,q:1,side:'SELL',exchangeAt:1150},1150);assert.equal(c.snapshot().afterClearance.type,'favorable');
});
test('corridor study aborts across invalid depth interval and cannot infer later clearance',()=>{
 const a=normalizeBook([[99.99,1]],[[100.01,1],[100.1,3000],[100.5,1]],1000,1000);
 const b=normalizeBook([[99.99,1]],[[100.01,1],[100.5,1]],2000,2000);
 const c=new CorridorStudy('LONG',100,100.4,200000,a,1000);
 c.trade({p:100.1,q:3000,side:'BUY',exchangeAt:1500},1500);
 c.book(b,2000,{p:100.1,at:2000});assert.equal(c.snapshot().aborted,'depth_interval_gap');
 assert.equal(c.snapshot().firstClearance,null);assert.ok(c.snapshot().unknownTradeUsd>0);
 c.trade({p:100.5,q:1,side:'BUY',exchangeAt:2100},2100);assert.equal(c.snapshot().afterClearance,null);
});

test('flow response distinguishes distributed effective buying from large volume without progress',()=>{
 const rows=[510,610,710,760,860,960].map((at,i)=>({at,p:100+i*.025,usd:400,side:'BUY'}));
 assert.equal(flowEfficiency(rows,'LONG',1000,1000,.02).state,'favorable_effective');
 const stalled=rows.map(t=>({...t,p:100}));
 assert.equal(flowEfficiency(stalled,'LONG',1000,1000,.02).state,'sustained_inefficiency');
 const concentrated=stalled.map((t,i)=>({...t,usd:i%3===0?100000:1}));
 assert.equal(flowEfficiency(concentrated,'LONG',1000,1000,.02).state,'insufficient');
 assert.equal(flowEfficiency(stalled.map(t=>({...t,at:950})),'LONG',1000,1000,.02).state,'insufficient');
});
test('efficiency exhaustion needs earlier effective progress and later distributed reduced flow; mirrors short',()=>{
 const rows=[510,610,710,760,860,960].map((at,i)=>({at,p:i<3?100-i*.025:99.95,usd:i<3?1000:200,side:'SELL'}));
 assert.equal(flowEfficiency(rows,'SHORT',1000,1000,.02).state,'favorable_exhaustion');
 assert.equal(flowEfficiency(rows,'LONG',1000,1000,.02).state,'neutral');
 assert.equal(flowEfficiency(rows,'SHORT',1000,1000,.02,750).state,'neutral');
 assert.equal(flowEfficiency(rows,'SHORT',1000,1000,.02,850).state,'insufficient');
 assert.equal(flowEfficiency(rows.slice(0,3),'SHORT',1000,1000,.02).state,'insufficient');
});
test('experimental efficiency fade requires positive executable net, post-entry evidence and opt-in',()=>{
 for(const enabled of [false,true]){
  const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,impactBps:0,latency:150,efficiencyExit:enabled});
  h.pos={id:'a',side:'LONG',entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:99,at:1000,peak:0,target:.9};
  h.onBook(normalizeBook([[100.4,10]],[[100.41,10]],1100,1100),1100);
  h.baseline=Array(12).fill(1000);h.baselineMedian=1000;h.bucket=1;
  for(const at of [1510,1610,1710,1760,1860,1960])h.onTrade({p:100.32,q:4,side:'BUY',exchangeAt:at},at);
  h.onBook(normalizeBook([[100.32,10]],[[100.33,10]],2000,2000),2000);
  assert.equal(h.pending?.reason,enabled?'flow_efficiency_fade':undefined);
  if(enabled){assert.equal(events.find(e=>e.type==='exit_signal').efficiency.state,'sustained_inefficiency');h.onBook(normalizeBook([[100.31,10]],[[100.32,10]],2150,2150),2150);assert.equal(h.pos,null);assert.ok(events.some(e=>e.type==='closed'&&e.net>0))}
 }
});

test('linear flow efficiency retains receive-time endpoints including equal-time prints',()=>{
 const a=[{at:960,p:100.1,usd:400,side:'BUY'},{at:760,p:100,usd:400,side:'BUY'},{at:860,p:100.05,usd:400,side:'BUY'},{at:960,p:100.12,usd:100,side:'BUY'}];
 const x=flowEfficiency(a,'LONG',1000,1000,.02);
 assert.equal(x.state,'favorable_effective');assert.equal(x.windows[0].spanMs,200);assert.equal(x.windows[0].count,4);
 assert.ok(Math.abs(x.windows[0].progressPct-.12)<1e-9);
});
test('contact diagnostics count evaluations independently of overlapping rejection reasons and compact raw pending prints',()=>{
 const {h,events}=replaySweep(true,{entryTiming:'impulse'}),c=[...h.contacts.values()][0];
 assert.ok(c.entryEvaluations>=1);assert.equal(c.lastRejectionReasons[0],'waiting_for_impulse');
 c.depthPrints=[{p:100,q:2,exchangeAt:12500}];h.finishContact(c);
 const row=events.find(e=>e.type==='contact_outcome');
 assert.equal(row.pendingDepthPrints,1);assert.equal(row.pendingDepthUsd,200);assert.equal(row.depthPrints,undefined);
 assert.ok(row.entryEvaluations>=1);assert.equal(row.signaled,false);
});

test('planned take profit needs full executable size at target, mirrored long and short',()=>{
 for(const side of ['LONG','SHORT']){
  const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,impactBps:0,latency:150});
  const long=side==='LONG',targetPrice=long?100.5:99.5;
  h.pos={id:'a',side,entry:100,entryUsd:200,exitUsd:0,qty:2,remaining:2,stop:long?99:101,at:1000,peak:0,target:.5,targetPrice};
  const book=(good,t)=>normalizeBook(long?(good?[[100.51,2]]:[[100.51,.1],[100.4,2]]):[[99.48,2]],long?[[100.52,2]]:(good?[[99.49,2]]:[[99.49,.1],[99.6,2]]),t,t);
  h.onBook(book(false,1100),1100);assert.equal(h.pending,null);
  h.onBook(book(true,1200),1200);assert.equal(h.pending.reason,'target');
  h.onBook(book(true,1350),1350);const e=events.find(e=>e.type==='closed');assert.ok(e);assert.equal(e.position.exitExecution.comparable,true);assert.equal(e.position.exitExecution.decisionToFinalFillMs,150);assert.ok(Math.abs(e.position.exitExecution.netDeltaPct)<1e-9);
 }
});
test('stop retains priority despite partial depth and measures partial fills and net drift',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,impactBps:0,latency:150});
 h.pos={id:'a',side:'LONG',entry:100,entryUsd:200,exitUsd:0,qty:2,remaining:2,stop:99,at:1000,peak:0,target:.5,targetPrice:100.5};
 h.onBook(normalizeBook([[98.99,2]],[[99,2]],1100,1100),1100);
 assert.equal(h.pending.reason,'stop');
 h.onBook(normalizeBook([[98.9,1]],[[99,2]],1250,1250),1250);assert.equal(h.pos.remaining,1);
 h.onBook(normalizeBook([[98.8,1]],[[99,2]],1400,1400),1400);
 const e=events.find(e=>e.type==='closed'),x=e.position.exitExecution;
 assert.equal(x.fillCount,2);assert.equal(x.decisionToFirstFillMs,150);assert.equal(x.decisionToFinalFillMs,300);assert.ok(x.netDeltaPct<0);
});
test('stop triggers even when full executable mark is unavailable',()=>{
 const h=new Hunter('x',()=>{},{mode:'paper',feeBps:6,latency:150});
 h.pos={id:'a',side:'LONG',entry:100,entryUsd:200,exitUsd:0,qty:2,remaining:2,stop:99,at:1000,peak:0,target:.5,targetPrice:100.5};
 h.onBook(normalizeBook([[98.9,.1]],[[99,2]],1100,1100),1100);
 assert.equal(h.pending.reason,'stop');assert.equal(h.pos.exitDecision.netPct,null);
});

test('exit liquidity debits prevent repeated consumption of unchanged snapshots in both directions',()=>{
 for(const side of ['SELL','BUY']){
  const b=(q,at,ex=at)=>normalizeBook(side==='SELL'?[[100,q],[99,1]]:[[99,1]],side==='BUY'?[[100,q],[101,1]]:[[101,1]],at,ex);
  const a=exitLiquiditySweep(b(2,1000),side,5);
  assert.equal(a.fill.qty,3);
  const duplicate=exitLiquiditySweep(b(8,1100,1000),side,2,a.ledger);
  assert.equal(duplicate.fill.qty,0);assert.equal(duplicate.reason,'no_new_depth');
  const same=exitLiquiditySweep(b(2,1200),side,2,a.ledger);
  assert.equal(same.fill.qty,0);assert.equal(same.withheldQty,2);
  const more=exitLiquiditySweep(b(3,1300),side,2,same.ledger);
  assert.equal(more.fill.qty,1);
  assert.equal(exitLiquiditySweep(b(3,1400),side,1,more.ledger).fill.qty,0);
 }
});
test('exit debit survives loss of visibility and credits only observed decreases followed by increases',()=>{
 const b=(rows,at)=>normalizeBook(rows,[[102,10]],at,at);
 const a=exitLiquiditySweep(b([[100,2],[99,1]],1000),'SELL',2);
 const outside=exitLiquiditySweep(b([[99,1],[98,1]],1100),'SELL',0,a.ledger);
 assert.equal(new Map(outside.ledger.debits).get(100),2);
 const back=exitLiquiditySweep(b([[100,2],[99,1]],1200),'SELL',1,outside.ledger);
 assert.equal(back.fill.avg,99);
 const absent=exitLiquiditySweep(b([[101,1],[99,1]],1300),'SELL',0,back.ledger);
 assert.equal(new Map(absent.ledger.debits).has(100),false);
 const replenished=exitLiquiditySweep(b([[100,2],[99,1]],1400),'SELL',1,absent.ledger);
 assert.equal(replenished.fill.avg,100);
});
test('partial exit cannot complete on repeated identical depth and resumes only with new displayed capacity',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,impactBps:0,latency:150});
 h.pos={id:'a',side:'LONG',entry:100,entryUsd:300,exitUsd:0,qty:3,remaining:3,stop:99,at:1000,peak:0,target:.5,targetPrice:100.5};
 h.onBook(normalizeBook([[98.9,1]],[[99,2]],1100,1100),1100);
 h.onBook(normalizeBook([[98.9,1]],[[99,2]],1250,1250),1250);assert.equal(h.pos.remaining,2);
 h.onBook(normalizeBook([[98.9,1]],[[99,2]],1400,1400),1400);assert.equal(h.pos.remaining,2);
 assert.equal(events.filter(e=>e.type==='exit_fill').at(-1).liquidityReason,'no_unused_depth');
 assert.equal(executableMark(normalizeBook([[98.9,1]],[[99,2]],1450,1450),h.pos,h.config),null);
 h.onBook(normalizeBook([[98.9,3]],[[99,2]],1550,1550),1550);
 const e=events.find(e=>e.type==='closed');assert.ok(e);assert.equal(h.pos,null);assert.equal(e.position.exitLiquidityStats.emptyAttempts,1);assert.equal(e.position.exitLiquidityStats.withheldQty,1);
 assert.ok(Math.abs(e.gross-(3*98.9-300))<1e-9);
});

const testRules={minPrice:.01,maxPrice:100000,tickSize:.01,minQty:.003,maxQty:10,stepSize:.003,minNotional:5};
test('Binance market filters use explicit grids, not precision and never increase requested size',()=>{
 const r=binanceRules({pricePrecision:8,quantityPrecision:8,filters:[{filterType:'PRICE_FILTER',minPrice:'.01',maxPrice:'100000',tickSize:'.01'},{filterType:'MARKET_LOT_SIZE',minQty:'.003',maxQty:'10',stepSize:'.003'},{filterType:'MIN_NOTIONAL',notional:'5'}]});
 assert.equal(r.tickSize,.01);assert.equal(r.stepSize,.003);assert.equal(marketQuantity(.010,r),.009);assert.equal(marketQuantity(.002,r),null);assert.equal(marketQuantity(100,r),9.999);
 assert.equal(binanceRules({filters:[]}),null);
 assert.equal(gridPlan(99.971,100.619,'LONG',r).stop,99.98);assert.equal(gridPlan(99.971,100.619,'LONG',r).targetPrice,100.61);
 assert.equal(gridPlan(100.029,99.381,'SHORT',r).stop,100.02);assert.equal(gridPlan(100.029,99.381,'SHORT',r).targetPrice,99.39);
});
test('Binance model rejects missing or stale rules, below-minimum notional and collapsed target',()=>{
 for(const [mark,rules,notional,target,expected] of [
  [null,testRules,100,.9,'exchange_rules_or_mark_unavailable'],
  [{price:100,at:-120000},testRules,100,.9,'exchange_rules_or_mark_unavailable'],
  [{price:100,at:0},null,100,.9,'exchange_rules_or_mark_unavailable'],
  [{price:100,at:0},testRules,4,.9,'exchange_market_quantity_or_notional'],
  [{price:100,at:0},testRules,100,.001,'net_room_after_delay']
 ]){
  const events=[],h=new Hunter('binance:X',e=>events.push(e),{mode:'paper',notional,feeBps:6,impactBps:0,latency:150,exchangeRules:true});
  h.eligibility={allowed:true,until:10000,mark,rules};h.lastTrade={at:1000,exchangeAt:1000};
  h.pending={kind:'entry',side:'LONG',id:'a',signalPrice:100,stop:99.9,target,due:1150,plan:{}};
  h.onBook(normalizeBook([[99.99,10]],[[100,10]],1150,1150),1150);
  assert.equal(h.pos,null);assert.ok(events.some(e=>e.reason===expected));
 }
});
test('Binance model executes rounded quantity and rounded absolute stop/target then recomputes risk',()=>{
 const events=[],h=new Hunter('binance:X',e=>events.push(e),{mode:'paper',notional:100,feeBps:6,impactBps:0,latency:150,exchangeRules:true});
 h.eligibility={allowed:true,until:10000,mark:{price:100,at:1000},rules:testRules};h.lastTrade={at:1000,exchangeAt:1000};
 h.pending={kind:'entry',side:'LONG',id:'a',signalPrice:100,stop:99.901,target:.901,due:1150,plan:{}};
 h.onBook(normalizeBook([[99.99,10]],[[100,10]],1150,1150),1150);
 assert.ok(h.pos);assert.equal(h.pos.qty,.999);assert.equal(h.pos.stop,99.91);assert.equal(h.pos.targetPrice,100.9);assert.equal(h.pos.entryMarkReference.price,100);
});

test('adaptive profit floor never falls, and strong distributed flow allows wider initial retracement',()=>{
 const strong={state:'favorable_effective',favorable:['effective','effective']},weak={state:'favorable_exhaustion'};
 const a=adaptiveProfitFloor(null,.4,.3,strong,.02,.08);
 assert.equal(a.regime,'strong');assert.equal(a.hold,true);assert.ok(Math.abs(a.floor-.22)<1e-9);
 const b=adaptiveProfitFloor(a,.4,.3,weak,.02,.08);
 assert.ok(b.floor>a.floor);assert.equal(b.trigger,true);
 const c=adaptiveProfitFloor(b,.4,.31,strong,.05,.2);
 assert.equal(c.floor,b.floor);assert.equal(c.hold,false);
 const missing=adaptiveProfitFloor(c,.4,null,strong,.02,.08);
 assert.equal(missing.floor,c.floor);assert.equal(missing.hold,false);assert.equal(missing.trigger,false);
 assert.equal(adaptiveProfitFloor(null,.19,.15,strong,.02,.08).armed,false);
});
test('adaptive profit protects net on weakness in both directions and never disables protective stop',()=>{
 for(const side of ['LONG','SHORT']){
  const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,impactBps:0,latency:150,adaptiveProfit:true});
  const d=side==='LONG'?1:-1;
  h.pos={id:'a',side,entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:100-d,at:1000,peak:0,target:.9};
  const book=(move,at)=>h.onBook(normalizeBook([[100+d*move-(d===1?0:.01),10]],[[100+d*move+(d===1?.01:0),10]],at,at),at);
  book(.4,1100);assert.ok(h.pos.adaptiveProfit.armed);assert.equal(h.pending,null);
  book(.30,1200);assert.equal(h.pending.reason,'adaptive_profit_floor');
  book(.29,1350);assert.ok(events.some(e=>e.type==='closed'));
  const h2=new Hunter('x',()=>{},{mode:'paper',feeBps:6,impactBps:0,latency:150,adaptiveProfit:true});
  h2.pos={id:'b',side,entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:100-d,at:1000,peak:0,target:.9};
  h2.onBook(normalizeBook([[100-d*1.1-(d===1?0:.01),10]],[[100-d*1.1+(d===1?.01:0),10]],1100,1100),1100);
  assert.equal(h2.pending.reason,'stop');
 }
});
test('adaptive hold defers raw fade only on fresh sustained favorable flow, never hard time stop',()=>{
 for(const enabled of [false,true]){
  const h=new Hunter('x',()=>{},{mode:'paper',feeBps:6,impactBps:0,latency:150,adaptiveProfit:enabled});
  h.pos={id:'a',side:'LONG',entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:99,at:1000,peak:.8,peakNetPct:.65,target:.9};
  h.baselineMedian=1000;h.baseline=Array(12).fill(1000);
  h.trades=[1510,1610,1710,1760,1860,1960].map((at,i)=>({at,p:100.40+i*.025,usd:400,side:'BUY'}));
  h.onBook(normalizeBook([[100.53,10]],[[100.54,10]],2000,2000),2000);
  if(enabled){assert.equal(h.pending,null);assert.equal(h.pos.adaptiveProfit.heldFades,1);
   h.pos.at=-15000;
   h.trades=[2010,2110,2210,2260,2360,2460].map((at,i)=>({at,p:100.40+i*.025,usd:400,side:'BUY'}));
   h.onBook(normalizeBook([[100.53,10]],[[100.54,10]],2500,2500),2500);assert.equal(h.pending.reason,'time_stop');
  }else assert.equal(h.pending.reason,'reaction_fade');
 }
});

test('depth cache is shared within a book but invalidates on new depth, price or side',()=>{
 const h=new Hunter('x',()=>{},{mode:'observe'}),l={p:100,side:'LONG'};
 h.onBook(normalizeBook([[100,1],[99,2]],[[100.1,10]],1000,1000),1000);
 const a=h.depthFor(l);assert.equal(h.depthFor({...l}),a);
 assert.ok(h.depthFor({...l,p:99})!==a);assert.ok(h.depthFor({...l,side:'SHORT'})!==a);
 h.onBook(normalizeBook([[100,3],[99,2]],[[100.1,10]],1100,1100),1100);
 const b=h.depthFor(l);assert.ok(b!==a);assert.ok(b.nearUsd>a.nearUsd);
 h.reset('gap',1200);assert.equal(h.depthCache.size,0);assert.equal(h.depthCacheBook,null);
});
test('sampled volatility only changes with sampled price updates and resets',()=>{
 const h=new Hunter('x',()=>{},{mode:'observe'});
 const tick=(p,at)=>h.onTrade({p,q:1,side:'BUY',exchangeAt:at},at);
 tick(100,1000);assert.equal(h.sampledVolatility(),0);
 tick(101,1100);assert.equal(h.sampledVolatility(),0);
 tick(102,1250);assert.ok(Math.abs(h.sampledVolatility()-2)<1e-9);
 tick(103,1500);assert.ok(Math.abs(h.sampledVolatility()-2)<1e-9);
 tick(104,1750);assert.ok(h.sampledVolatility()<2);
 h.reset('gap',1800);assert.equal(h.sampledVolatility(),0);
});

test('overflow bounds trade window, cancels entries, aborts contacts and rewarms before new setups',()=>{
 const {h,events,book}=replaySweep(true);assert.ok(h.pending);
 const c=[...h.contacts.values()][0];h.config.maxTradePrints=3;
 h.onTrade({p:100.09,q:2,side:'BUY',exchangeAt:12501},12501);
 assert.equal(h.pending,null);assert.equal(h.contacts.size,0);assert.equal(h.trades.length,1);assert.equal(h.tradeBufferOverflows,1);
 assert.ok(events.some(e=>e.type==='contact_aborted'&&e.id===c.id));
 assert.ok(h.used.has(c.level.id));assert.equal(h.flowReady(23501),false);
 for(let i=1;i<=12;i++){const at=12501+i*1000;book(101,at);h.onTrade({p:101,q:2,side:'BUY',exchangeAt:at},at)}
 assert.equal(h.flowReady(24501),true);assert.ok(h.trades.length<=3);
});
test('trade-only gap preserves open position, fresh book and pending protective exit',()=>{
 const events=[],h=new Hunter('x',e=>events.push(e),{mode:'paper',feeBps:6,latency:150});
 h.pos={id:'a',side:'LONG',entry:100,entryUsd:100,exitUsd:0,qty:1,remaining:1,stop:99,at:1000,peak:0,target:.9};
 h.onBook(normalizeBook([[98.9,2]],[[99,2]],1100,1100),1100);
 assert.equal(h.pending.reason,'stop');h.invalidateTradeFlow('trade_stale_packet',1150);
 assert.equal(h.pending.reason,'stop');assert.ok(h.pos);assert.equal(h.freshBook(1150),true);assert.equal(h.fresh(1150),false);
 h.onBook(normalizeBook([[98.8,2]],[[99,2]],1250,1250),1250);
 assert.equal(h.pos,null);assert.ok(events.some(e=>e.type==='closed'&&e.reason==='stop'));assert.ok(!events.some(e=>e.type==='unresolved'));
});
