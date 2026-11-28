import {normalizeBook} from './core.mjs';
// Two routed sockets per shard, not per symbol. Existing subscriptions survive additions/removals.
export function createBinancePool(emit,{capacity=20,WebSocketImpl=WebSocket,now=Date.now,interval=setInterval,clear=clearInterval}={}){
  if(!Number.isInteger(capacity)||capacity<1||capacity>100)throw Error('Invalid feed shard capacity');
  const shards=new Set(),owners=new Map();let stopped=false;
  const topic=(symbol,kind)=>symbol.toLowerCase()+(kind==='depth'?'@depth20@100ms':'@aggTrade');
  function reset(row,reason,at=now()){row.depthId=null;row.depthAt=null;row.tradeAt=null;row.h.reset(reason,at)}
  function newShard(){
    const s={rows:new Map(),channels:new Map(),retryAt:0,retry:1000};shards.add(s);return s;
  }
  function fail(s,reason){
    if(!s.channels.size)return;
    const at=now(),channels=[...s.channels.values()];s.channels.clear();
    for(const c of channels){try{c.ws.close()}catch{}}
    for(const row of s.rows.values())reset(row,reason,at);
    s.retryAt=at+s.retry;s.retry=Math.min(30000,s.retry*2);
    emit({type:'feed_disconnect',venue:'binance',symbols:[...s.rows.keys()],reason,at});
  }
  function sync(s,c,at){
    if(c.ws.readyState!==1)return;
    if(c.pending){if(at-c.pending.at>10000)fail(s,'subscription_ack_timeout');return}
    const desired=new Set([...s.rows.keys()].map(symbol=>topic(symbol,c.kind)));
    const remove=[...c.subscribed].filter(x=>!desired.has(x)),add=[...desired].filter(x=>!c.subscribed.has(x));
    const method=remove.length?'UNSUBSCRIBE':'SUBSCRIBE',params=(remove.length?remove:add).slice(0,capacity);
    if(!params.length)return;
    const id=++c.id;c.pending={id,at,method,params};
    try{c.ws.send(JSON.stringify({method,params,id}))}catch{fail(s,'subscription_send_failed')}
  }
  function connect(s){
    if(stopped||!s.rows.size||s.channels.size||now()<s.retryAt)return;
    try{
      for(const kind of ['depth','trade']){
        const route=kind==='depth'?'public':'market';
        const initial=[...s.rows.keys()].map(symbol=>topic(symbol,kind));
        const ws=new WebSocketImpl('wss://fstream.binance.com/'+route+'/stream?streams='+initial.join('/'));
        const c={ws,kind,alive:now(),id:0,subscribed:new Set(initial),pending:null};s.channels.set(kind,c);
        const active=()=>!stopped&&s.channels.get(kind)===c;
        ws.addEventListener('open',()=>{if(active()){c.alive=now();sync(s,c,c.alive)}});
        ws.addEventListener('close',()=>{if(active())fail(s,'socket_closed')});
        ws.addEventListener('error',()=>{if(active())fail(s,'socket_error')});
        ws.addEventListener('message',e=>{
          if(!active())return;const at=now();c.alive=at;
          let msg;try{msg=JSON.parse(e.data)}catch{fail(s,'decode');return}
          if(msg.code!==undefined||msg.error){fail(s,'subscription_rejected');return}
          if(c.pending&&msg.id===c.pending.id){
            if(msg.result!==null){fail(s,'subscription_rejected');return}
            for(const p of c.pending.params)c.pending.method==='SUBSCRIBE'?c.subscribed.add(p):c.subscribed.delete(p);
            c.pending=null;return;
          }
          const d=msg.data??msg,row=s.rows.get(d?.s);if(!row)return;
          if(kind==='depth'){
            if(!Number.isSafeInteger(d.u)||!Number.isSafeInteger(d.pu)||!Number.isFinite(+d.T))return;
            if(row.depthId!==null&&d.u<=row.depthId)return;
            if(row.depthId!==null&&d.pu!==row.depthId)reset(row,'binance_depth_sequence_gap',at);
            let book;try{book=normalizeBook(d.b??[],d.a??[],at,+d.T)}catch{book=null}
            if(!book||Math.abs(at-book.exchangeAt)>2500){reset(row,'invalid_or_stale_book',at);return}
            row.depthId=d.u;row.depthAt=at;row.h.onBook(book,at);
          }else{
            if(!Number.isSafeInteger(d.a)||d.a<=row.tradeId)return;
            const p=+d.p,q=+(d.nq??d.q),exchangeAt=+d.T;
            if(!Number.isFinite(p)||p<=0||!Number.isFinite(q)||q<=0||!Number.isFinite(exchangeAt)||Math.abs(at-exchangeAt)>2500)return;
            row.tradeId=d.a;row.tradeAt=at;row.h.onTrade({p,q,side:d.m?'SELL':'BUY',exchangeAt},at);
          }
          if(s.channels.size===2&&[...s.channels.values()].every(x=>x.ws.readyState===1)&&s.rows.size)s.retry=1000;
        });
      }
    }catch(e){fail(s,'connect:'+e.message);s.retryAt=now()+s.retry}
  }
  function tick(){
    const at=now();
    for(const s of shards){
      if(!s.channels.size){connect(s);continue}
      for(const c of s.channels.values()){
        if(at-c.alive>15000){fail(s,'feed_timeout');break}
        sync(s,c,at);
      }
      for(const row of s.rows.values())if(row.depthAt!==null&&at-row.depthAt>2500)reset(row,'symbol_depth_timeout',at);
    }
  }
  const timer=interval(tick,1000);
  function add(symbol,h){
    if(stopped||owners.has(symbol))throw Error('Duplicate or stopped feed '+symbol);
    const s=[...shards].find(x=>x.rows.size<capacity)??newShard();
    const record={h,depthId:null,depthAt:null,tradeAt:null,tradeId:-1};s.rows.set(symbol,record);owners.set(symbol,s);
    connect(s);
    return ()=>{
      if(owners.get(symbol)!==s||s.rows.get(symbol)!==record)return;
      const row=s.rows.get(symbol);owners.delete(symbol);s.rows.delete(symbol);reset(row,'shutdown');
      if(!s.rows.size){const channels=[...s.channels.values()];s.channels.clear();shards.delete(s);for(const c of channels)try{c.ws.close()}catch{}}
    };
  }
  return {add,tick,stats(){return {shards:shards.size,symbols:owners.size,sockets:[...shards].reduce((n,s)=>n+s.channels.size,0)}},close(){if(stopped)return;stopped=true;clear(timer);for(const s of shards){const channels=[...s.channels.values()];s.channels.clear();for(const row of s.rows.values())reset(row,'shutdown');for(const c of channels)try{c.ws.close()}catch{}}shards.clear();owners.clear()}};
}
