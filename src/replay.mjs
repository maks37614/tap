import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
const file=process.argv[2];
if(!file)throw Error('Usage: node src/replay.mjs path/to/tape.ndjson');
const counts={},scenarios={},rejections={};let signals=0;
const replay=makeReplay(e=>{
  counts[e.type]=(counts[e.type]??0)+1;
  if(e.type==='signal'){signals++;const s=e.evidence?.scenario??'unknown';scenarios[s]=(scenarios[s]??0)+1}
  if(e.type==='contact_outcome')for(const [r,n] of Object.entries(e.rejectionCounts??{}))rejections[r]=(rejections[r]??0)+n;
});
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
  if(line.trim())replay.apply(JSON.parse(line));
}
const result=replay.summary();
console.log(JSON.stringify({ ...result,counts,signals,scenarios,rejections,warning:'Observe-only replay of normalized received events; not paper execution, actual exchange fills or proof of profitability.'},null,2));
if(!result.complete)process.exitCode=2;
