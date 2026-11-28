import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
const file=process.argv[2];
if(!file)throw Error('Usage: npm run compare:sizes -- tape.ndjson');
const variants=[{dynamicSizing:false},{dynamicSizing:true,risk:{positionRiskPct:.1}},{dynamicSizing:true,risk:{positionRiskPct:.25}},{dynamicSizing:true,risk:{positionRiskPct:.5}}];
const runs=variants.map(settings=>{
 const stats={signals:0,entries:0,closed:0,wins:0,net:0,fees:0,notionalSum:0,sizingRejected:0};
 const replay=makeReplay(e=>{
  if(e.type==='signal')stats.signals++;
  if(e.type==='entry'){stats.entries++;stats.notionalSum+=e.position.entryUsd}
  if(e.type==='order_rejected'&&e.reason==='dynamic_size_unavailable')stats.sizingRejected++;
  if(e.type==='closed'){stats.closed++;stats.wins+=Number(e.net>0);stats.net+=e.net;stats.fees+=e.fees}
 },{...settings,mode:'paper'});
 return {stats,replay};
});
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
 if(!line.trim())continue;
 const e=JSON.parse(line);for(const r of runs)r.replay.apply(e);
}
const results=runs.map(({stats,replay})=>({...stats,...replay.summary(),avgNotional:stats.entries?stats.notionalSum/stats.entries:null,winRate:stats.closed?stats.wins/stats.closed:null}));
console.log(JSON.stringify({results,warning:'Same-tape exploration, separate accounts. Estimated stop risk is not a bound on future losses; no live execution, no automatic parameter selection. Compare independent later records before changing defaults.'},null,2));
if(results.some(r=>!r.complete||r.unmatchedEntries.length))process.exitCode=2;
