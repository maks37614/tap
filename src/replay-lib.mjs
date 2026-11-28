import {Hunter} from './core.mjs';
// Replays normalized received events, not raw WebSocket packets.
// Observe-only: does not reconstruct paper fills or historical portfolio constraints.
export function makeReplay(emit,config={}){
  const hunters=new Map();let seq=0,started=false,ended=false,reason=null,id=0,lastAt=0,rows=0;
  function apply(e){
    if(!e||e.seq!==seq+1||!Number.isFinite(e.at)||e.at<lastAt||ended)throw Error('Invalid tape sequence/time or trailing rows');
    seq=e.seq;lastAt=e.at;rows++;
    if(!started){
      if(e.kind!=='start'||e.schema!==1)throw Error('Unsupported or missing tape header');
      started=true;config={...e.metadata?.config,...config,mode:'observe',record:undefined,entryGuard:undefined,idFactory:()=>String(++id)};return;
    }
    if(e.kind==='end'){ended=true;reason=e.reason;return}
    if(e.kind==='seed'){
      if(typeof e.key!=='string')throw Error('Invalid seed');
      const h=new Hunter(e.key,emit,config);h.used=new Set(e.used??[]);h.usedZones=e.usedZones??[];h.blocked=!!e.blocked;hunters.set(e.key,h);return;
    }
    const h=hunters.get(e.key);if(!h)throw Error('Missing symbol seed: '+e.key);
    switch(e.kind){
      case 'levels':h.setLevels(e.levels,e.at);break;
      case 'reset':h.reset(e.reason,e.at);break;
      case 'book':h.onBook(e.book,e.at);break;
      case 'trade':h.onTrade(e.trade,e.at);break;
      default:throw Error('Unknown tape kind: '+e.kind);
    }
  }
  return {apply,summary(){return {rows,ended,reason,complete:ended&&reason==='shutdown',symbols:hunters.size,openContacts:[...hunters.values()].reduce((n,h)=>n+h.contacts.size,0)}}};
}
