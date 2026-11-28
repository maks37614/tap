import {readdirSync,statSync,statfsSync} from 'node:fs';
import {join} from 'node:path';
export function diskDecision({freeBytes,auditBytes,tapeBytes},{minFreeBytes,maxAuditBytes,maxTapeBytes}){
  if(![freeBytes,auditBytes,tapeBytes].every(x=>Number.isFinite(x)&&x>=0))return {researchBlocked:true,tapeBlocked:true,reason:'disk_unknown'};
  const reason=freeBytes<minFreeBytes?'disk_free_low':auditBytes>=maxAuditBytes?'audit_budget_reached':null;
  const tapeReason=reason??(tapeBytes>=maxTapeBytes?'tape_budget_reached':null);
  return {researchBlocked:!!reason,tapeBlocked:!!tapeReason,reason,tapeReason,tapeRemaining:Math.max(0,Math.min(maxTapeBytes-tapeBytes,freeBytes-minFreeBytes))};
}
export function inspectDisk(dir){
  const fs=statfsSync(dir);
  const freeBytes=Number(fs.bavail)*Number(fs.bsize);
  let auditBytes=0,tapeBytes=0;
  for(const e of readdirSync(dir,{withFileTypes:true})){
    if(!e.isFile()||(e.name!=='events.ndjson'&&!/^tape-.*\.ndjson$/.test(e.name)))continue;
    const size=statSync(join(dir,e.name)).size;
    if(e.name==='events.ndjson')auditBytes=size;else tapeBytes+=size;
  }
  return {freeBytes,auditBytes,tapeBytes};
}
