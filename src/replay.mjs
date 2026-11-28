import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
const file=process.argv[2];
const mode=process.argv[3]??'observe';
if(!file||!['observe','paper'].includes(mode))throw Error('Usage: node src/replay.mjs path/to/tape.ndjson [observe|paper]');
const counts={},scenarios={},rejections={};let signals=0,closed=0,wins=0,net=0,fees=0,positive=0,negative=0;
const replay=makeReplay(e=>{
  counts[e.type]=(counts[e.type]??0)+1;
  if(e.type==='signal'){signals++;const s=e.evidence?.scenario??'unknown';scenarios[s]=(scenarios[s]??0)+1}
  if(e.type==='closed'){closed++;wins+=Number(e.net>0);net+=e.net;fees+=e.fees;positive+=Math.max(0,e.net);negative+=Math.max(0,-e.net)}
  if(e.type==='contact_outcome')for(const [r,n] of Object.entries(e.rejectionCounts??{}))rejections[r]=(rejections[r]??0)+n;
},{mode});
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
  if(line.trim())replay.apply(JSON.parse(line));
}
const result=replay.summary();
console.log(JSON.stringify({ ...result,counts,signals,scenarios,rejections,closed,wins,net,fees,profitFactor:negative?positive/negative:null,warning:'Counterfactual replay of recorded normalized events, not actual exchange fills. Starts a separate account; original watchlist and seeds constrain the sample. Unmatched entries are not included in realized PnL.'},null,2));
if(!result.complete)process.exitCode=2;
