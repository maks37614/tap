import test from 'node:test';
import assert from 'node:assert/strict';
import {makeView,symbolStatus} from '../src/view.mjs';
test('dashboard caps histories, deduplicates closes and computes realized curve',()=>{
 const v=makeView(2);
 for(let i=0;i<3;i++)v.apply({type:'closed',id:String(i),at:i,key:'x',net:i===1?-2:1,fees:.1,position:{qty:1,exitUsd:100,entry:99,scenario:'clean_bounce'}});
 v.apply({type:'closed',id:'2',net:999});
 const s=v.snapshot();assert.equal(s.trades.length,2);assert.equal(s.stats.closed,3);assert.equal(s.stats.realized,0);assert.equal(s.curve[1].drawdown,2);assert.equal(s.scenarios.clean_bounce.closed,3);
});
test('dashboard status distinguishes stale and blocked feeds and finds nearest level',()=>{
 const h={key:'x',book:{at:100,exchangeAt:90},lastTrade:{p:100,at:100,exchangeAt:95},levels:[{p:99,side:'LONG'},{p:100.2,side:'SHORT'}],contacts:new Map(),approaches:new Map(),fresh:()=>false};
 const a=symbolStatus(h,200);assert.equal(a.status,'stale');assert.equal(a.bookAge,100);assert.equal(a.nearest.p,100.2);
 h.blocked=true;assert.equal(symbolStatus(h,200).status,'quarantined');
});

test('trade charts are bounded and excluded from status snapshots',()=>{
 const v=makeView(1),chart={bars:[{at:1000,o:1,h:1,l:1,c:1}],fills:[]};
 v.apply({type:'closed',id:'a',net:1,position:{chart}});
 assert.equal(v.chart('a').bars.length,1);assert.equal(v.snapshot().trades[0].hasChart,true);assert.equal(v.snapshot().trades[0].chart,undefined);
 v.apply({type:'closed',id:'b',net:1,position:{chart}});
 assert.equal(v.chart('a'),null);assert.equal(v.chart('b').bars.length,1);
});
