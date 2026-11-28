import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
const file=process.argv[2]??join(process.env.DATA_DIR??'./data','events.ndjson');
const counts={},open=new Map(),closed=new Set(),unresolved=new Set(),byVenue={};let net=0,gross=0,fees=0,wins=0,losses=0,bad=0,duplicates=0;
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
  if(!line.trim())continue;
  let e;try{e=JSON.parse(line)}catch{bad++;continue}
  counts[e.type]=(counts[e.type]??0)+1;
  if(e.type==='entry'&&e.position?.id)open.set(e.position.id,{key:e.key,position:e.position});
  if(e.type==='unresolved'&&e.position?.id)unresolved.add(e.position.id);
  if(e.type==='closed'){
    if(!e.id||![e.net,e.gross,e.fees].every(Number.isFinite)){bad++;continue}
    if(closed.has(e.id)){duplicates++;continue}
    if(!open.has(e.id)){bad++;continue}
    closed.add(e.id);open.delete(e.id);unresolved.delete(e.id);
    net+=e.net;gross+=e.gross;fees+=e.fees;wins+=Number(e.net>0);losses+=Number(e.net<0);
    const v=e.key.split(':')[0],g=byVenue[v]??={closed:0,net:0,fees:0};g.closed++;g.net+=e.net;g.fees+=e.fees;
  }
}
console.log(JSON.stringify({counts,closed:closed.size,wins,losses,winRate:closed.size?wins/closed.size:null,gross,fees,net,byVenue,unmatchedEntries:[...open].map(([id,x])=>({id,...x,feedInterrupted:unresolved.has(id)})),invalidRows:bad,duplicates,warning:'Closed trade PnL only; unmatched entries are not valued. This is simulated execution, not actual exchange fills.'},null,2));
