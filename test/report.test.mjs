import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
test('report groups scenarios and does not count duplicate or unmatched positions as closed',()=>{
 const dir=mkdtempSync(join(tmpdir(),'tap-report-')),file=join(dir,'events.ndjson');
 try{
  const rows=[
   {type:'contact',id:'a',level:{tf:'4h'}},
   {type:'signal',id:'a',evidence:{scenario:'sweep_reclaim'}},
   {type:'entry',key:'binance:A',position:{id:'a',scenario:'sweep_reclaim'}},
   {type:'closed',id:'a',key:'binance:A',net:1,gross:1.2,fees:.2,reason:'flow_reversal',position:{peakNetPct:1.5,worstNetPct:-.2}},
   {type:'closed',id:'a',key:'binance:A',net:1,gross:1.2,fees:.2,reason:'flow_reversal'},
   {type:'signal',id:'b',evidence:{scenario:'clean_bounce'}},
   {type:'entry',key:'bybit:B',position:{id:'b'}}
  ];
  writeFileSync(file,rows.map(x=>JSON.stringify(x)).join('\n')+'\n');
  const r=spawnSync(process.execPath,['src/report.mjs',file],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const o=JSON.parse(r.stdout);
  assert.equal(o.closed,1);assert.equal(o.duplicates,1);assert.equal(o.byScenario.sweep_reclaim.net,1);
  assert.equal(o.byScenario.sweep_reclaim.avgPeakNetPct,1.5);assert.equal(o.byExit.flow_reversal.closed,1);
  assert.equal(o.unmatchedEntries.length,1);assert.equal(o.byScenario.clean_bounce.entries,1);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
