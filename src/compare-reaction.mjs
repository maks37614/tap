import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
const file=process.argv[2];
if(!file)throw Error('Usage: npm run compare:reaction -- tape.ndjson');
const variants=[{adaptiveReaction:false,contextualReaction:false},{adaptiveReaction:true,contextualReaction:false},{adaptiveReaction:false,contextualReaction:true}];
const runs=variants.map(settings=>{
 const stats={signals:0,entries:0,closed:0,wins:0,net:0,fees:0,notionalSum:0,orderRejections:{},contactRejections:{},profiles:{ready:0,fallback:0}};
 const replay=makeReplay(e=>{
  if(e.type==='contact')stats.profiles[e.profile?.ready?'ready':'fallback']++;
  if(e.type==='signal')stats.signals++;
  if(e.type==='entry'){stats.entries++;stats.notionalSum+=e.position.entryUsd}
  if(e.type==='order_rejected')stats.orderRejections[e.reason]=(stats.orderRejections[e.reason]??0)+1;
  if(e.type==='contact_outcome')for(const [k,n] of Object.entries(e.rejectionCounts??{}))if(Number.isFinite(n))stats.contactRejections[k]=(stats.contactRejections[k]??0)+n;
  if(e.type==='closed'){stats.closed++;stats.wins+=Number(e.net>0);stats.net+=e.net;stats.fees+=e.fees}
 },{...settings,mode:'paper'});
 return {stats,replay};
});
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
 if(!line.trim())continue;
 const e=JSON.parse(line);for(const r of runs)r.replay.apply(e);
}
const results=runs.map(({stats,replay})=>({...stats,...replay.summary(),avgNotional:stats.entries?stats.notionalSum/stats.entries:null,winRate:stats.closed?stats.wins/stats.closed:null}));
console.log(JSON.stringify({results,warning:'Same-tape exploration with separate accounts; contact rejection counts are evaluations, not unique trades. Profile readiness refers to completed pre-contact observations. No automatic selection; use independent later captures before enabling the experimental profile.'},null,2));
if(results.some(r=>!r.complete||r.unmatchedEntries.length))process.exitCode=2;
