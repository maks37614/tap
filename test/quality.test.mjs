import test from 'node:test';
import assert from 'node:assert/strict';
import {qualityStats,qualityBand} from '../src/quality-stats.mjs';
const q=score=>({version:'quality_v1',score});
test('quality bands have fixed boundaries and unknown versions are unrated',()=>{
 assert.equal(qualityBand(q(39)),'00–39');assert.equal(qualityBand(q(40)),'40–59');assert.equal(qualityBand(q(75)),'75–89');assert.equal(qualityBand(q(100)),'90–100');assert.equal(qualityBand({version:'quality_v2',score:99}),'unrated');
});
test('quality cohorts separate signals, denied entries, open trades and realized results',()=>{
 const s=qualityStats();s.apply({type:'signal',id:'a',evidence:{quality:q(80)}});
 s.apply({type:'signal',id:'b',evidence:{quality:q(80)}});
 s.apply({type:'entry',position:{id:'a',quality:q(80)}});
 s.apply({type:'order_rejected',id:'b',reason:'quality_threshold'});
 s.apply({type:'closed',id:'a',net:1,fees:.2});s.apply({type:'closed',id:'a',net:1,fees:.2});
 s.apply({type:'entry',position:{id:'c',quality:q(80)}});
 const g=s.snapshot()['75–89'];assert.equal(g.signals,2);assert.equal(g.entries,2);assert.equal(g.closed,1);assert.equal(g.net,1);assert.equal(g.thresholdRejected,1);
});
