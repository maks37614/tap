import {createWriteStream} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
// Optional, per-run bounded recording. Stops rather than silently losing rows.
export function createTape(dir,maxBytes,metadata,notify){
  const path=join(dir,'tape-'+Date.now()+'-'+randomUUID()+'.ndjson');
  const stream=createWriteStream(path,{flags:'wx'});
  let bytes=0,seq=0,stopped=false,ended=false;
  const finish=reason=>{
    if(stopped)return;stopped=true;
    const line=JSON.stringify({kind:'end',seq:++seq,at:Date.now(),reason})+'\n';
    if(!stream.destroyed){stream.end(line);ended=true}
    notify({type:'tape_end',at:Date.now(),path,reason,bytes});
  };
  stream.on('error',e=>{if(!stopped){stopped=true;notify({type:'tape_error',at:Date.now(),path,reason:e.message})}});
  function record(e){
    if(stopped)return;
    const line=JSON.stringify({...e,seq:seq+1})+'\n',n=Buffer.byteLength(line);
    if(bytes+n>maxBytes){finish('size_limit');return}
    if(stream.writableLength>4*1024*1024){finish('backpressure');return}
    seq++;bytes+=n;stream.write(line);
  }
  record({kind:'start',at:Date.now(),schema:1,metadata});
  notify({type:'tape_start',at:Date.now(),path,maxBytes});
  return {record,path,stop:finish,close(){finish('shutdown');return ended?new Promise(resolve=>{if(stream.closed)resolve();else{stream.once('close',resolve)}}):Promise.resolve()}};
}
