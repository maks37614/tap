import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
const file=process.argv[2];
if(!file)throw Error('Usage: npm run compare:stops -- tape.ndjson');
const variants=[{stopBufferScale:1,maxEstimatedStopLossPct:0},{stopBufferScale:.75,maxEstimatedStopLossPct:0},{stopBufferScale:1.5,maxEstimatedStopLossPct:0},{stopBufferScale:1,maxEstimatedStopLossPct:.5},{stopBufferScale:1,maxEstimatedStopLossPct:.6}];
const runs=variants.map(settings=>{
 const stats={signals:0,entries:0,closed:0,stops:0,wins:0,net:0,fees:0,estimatedRiskRejected:0};
 const replay=makeReplay(e=>{
  if(e.type==='signal')stats.signals++;
  if(e.type==='entry')stats.entries++;
  if(e.type==='order_rejected'&&e.reason==='estimated_stop_risk')stats.estimatedRiskRejected++;
  if(e.type==='closed'){stats.closed++;stats.stops+=Number(e.reason==='stop');stats.wins+=Number(e.net>0);stats.net+=e.net;stats.fees+=e.fees}
 },{...settings,mode:'paper'});
 return {settings,stats,replay};
});
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
 if(!line.trim())continue;
 const event=JSON.parse(line);for(const r of runs)r.replay.apply(event);
}
const results=runs.map(({settings,stats,replay})=>({...settings,...stats,...replay.summary(),winRate:stats.closed?stats.wins/stats.closed:null,avgNet:stats.closed?stats.net/stats.closed:null}));
console.log(JSON.stringify({results,warning:'Same-tape exploratory comparison only. Current depth is not future stop depth. No automatic selection or configuration change. Validate candidates on independent later recordings.'},null,2));
if(results.some(r=>!r.complete||r.unmatchedEntries.length))process.exitCode=2;
