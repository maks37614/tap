import {performance} from 'node:perf_hooks';
import {flowEfficiency} from './core.mjs';
const iterations=Number(process.argv[2]??2000);
if(!Number.isSafeInteger(iterations)||iterations<1||iterations>100000)throw Error('iterations must be 1..100000');
const results=[];
for(const prints of [100,1000,5000]){
  const now=1000;
  const trades=Array.from({length:prints},(_,i)=>({at:500+Math.floor(i*500/prints),p:100+(i%100)*.001,usd:50+(i%20),side:i%3?'BUY':'SELL'}));
  for(let i=0;i<100;i++)flowEfficiency(trades,'LONG',now,10000,.02);
  const start=performance.now();let check=0;
  for(let i=0;i<iterations;i++)check+=flowEfficiency(trades,i%2?'LONG':'SHORT',now,10000,.02).windows[0].count;
  const ms=performance.now()-start;
  results.push({prints,iterations,totalMs:ms,meanMs:ms/iterations,checksum:check});
}
console.log(JSON.stringify({results,warning:'Synthetic flow aggregation microbenchmark only; not end-to-end throughput, exchange latency, VPS capacity or market performance.'},null,2));
