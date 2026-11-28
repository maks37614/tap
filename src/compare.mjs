import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
const file=process.argv[2],thresholds=(process.argv[3]??'0,60,75,90').split(',').map(Number);
if(!file||thresholds.length>8||thresholds.some(x=>!Number.isInteger(x)||x<0||x>100))throw Error('Usage: node src/compare.mjs tape.ndjson 0,60,75,90');
const runs=[...new Set(thresholds)].map(minQuality=>{
  const stats={signals:0,entries:0,closed:0,wins:0,net:0,fees:0,positive:0,negative:0,thresholdRejected:0};
  const replay=makeReplay(e=>{
    if(e.type==='signal')stats.signals++;
    if(e.type==='entry')stats.entries++;
    if(e.type==='order_rejected'&&e.reason==='quality_threshold')stats.thresholdRejected++;
    if(e.type==='closed'){stats.closed++;stats.wins+=Number(e.net>0);stats.net+=e.net;stats.fees+=e.fees;stats.positive+=Math.max(0,e.net);stats.negative+=Math.max(0,-e.net)}
  },{mode:'paper',minQuality});
  return {minQuality,stats,replay};
});
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
 if(!line.trim())continue;for(const r of runs)r.replay.apply(JSON.parse(line));
}
const results=runs.map(({minQuality,stats:s,replay})=>({...s,minQuality,winRate:s.closed?s.wins/s.closed:null,avgNet:s.closed?s.net/s.closed:null,profitFactor:s.negative?s.positive/s.negative:null,...replay.summary()}));
console.log(JSON.stringify({results,warning:'Exploratory same-tape comparison, not independent validation. Each run has its own account. Open exposure is excluded from realized PnL; sample selection, gaps and portfolio path dependence can alter results. Validate any selected threshold on separate later tapes.'},null,2));
if(results.some(r=>!r.complete||r.unmatchedEntries.length))process.exitCode=2;
