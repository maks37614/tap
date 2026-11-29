import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
const file=process.argv[2];
if(!file)throw Error('Usage: npm run compare:adaptive-profit -- tape.ndjson');
const variants=[{adaptiveProfit:false},{adaptiveProfit:true}];
const runs=variants.map(settings=>{
 const stats={signals:0,entries:0,closed:0,wins:0,net:0,fees:0,notionalSum:0,orderRejections:{},contactRejections:{},exitsByReason:{},heldFadeEvaluations:0,positionsWithHeldFades:0,waitStarted:0,waitAborted:0,signalWaitSumMs:0,signalWaitSamples:0};
 const replay=makeReplay(e=>{
  if(e.type==='entry_wait')stats.waitStarted++;
  if(e.type==='entry_wait_aborted')stats.waitAborted++;
  if(e.type==='signal'){stats.signals++;const ms=e.evidence?.entryTiming?.waitMs;if(Number.isFinite(ms)){stats.signalWaitSumMs+=ms;stats.signalWaitSamples++}}
  if(e.type==='entry'){stats.entries++;stats.notionalSum+=e.position.entryUsd}
  if(e.type==='order_rejected')stats.orderRejections[e.reason]=(stats.orderRejections[e.reason]??0)+1;
  if(e.type==='contact_outcome')for(const [k,n] of Object.entries(e.rejectionCounts??{}))if(Number.isFinite(n))stats.contactRejections[k]=(stats.contactRejections[k]??0)+n;
  if(e.type==='closed'){const n=e.position?.adaptiveProfit?.heldFades??0;stats.heldFadeEvaluations+=n;stats.positionsWithHeldFades+=Number(n>0);stats.exitsByReason[e.reason]=(stats.exitsByReason[e.reason]??0)+1;stats.closed++;stats.wins+=Number(e.net>0);stats.net+=e.net;stats.fees+=e.fees}
 },{...settings,mode:'paper'});
 return {stats,replay};
});
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
 if(!line.trim())continue;
 const e=JSON.parse(line);for(const r of runs)r.replay.apply(e);
}
const results=runs.map(({stats,replay})=>({...stats,...replay.summary(),meanSignalWaitMs:stats.signalWaitSamples?stats.signalWaitSumMs/stats.signalWaitSamples:null,avgNotional:stats.entries?stats.notionalSum/stats.entries:null,winRate:stats.closed?stats.wins/stats.closed:null}));
console.log(JSON.stringify({results,warning:'Same-tape exploration with separate accounts; contact rejection counts are evaluations, not unique trades. Adaptive profit floor comparison; held-fade counts are evaluations, and floor is not a guaranteed fill price. Compare independent later captures before enabling it.'},null,2));
if(results.some(r=>!r.complete||r.unmatchedEntries.length))process.exitCode=2;
