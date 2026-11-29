import {normalizeBook} from './core.mjs';
// Fixed-size histogram, lifetime totals; upper-bucket p95 is approximate.
export function latencyHistogram(bounds){
  const counts=Array(bounds.length+1).fill(0);let n=0,sum=0,max=null,min=null;
  return {add(v){if(!Number.isFinite(v))return;const i=bounds.findIndex(x=>v<=x);counts[i<0?bounds.length:i]++;n++;sum+=v;max=max===null?v:Math.max(max,v);min=min===null?v:Math.min(min,v)},
    snapshot(){let cumulative=0,p95=null;for(let i=0;i<counts.length&&n;i++){cumulative+=counts[i];if(cumulative>=Math.ceil(n*.95)){p95=bounds[i]??max;break}}return {count:n,mean:n?sum/n:null,min,max,p95Upper:p95}}};
}
// Two routed sockets per shard, not per symbol. Existing subscriptions survive additions/removals.
export function createBinancePool(emit,{capacity=20,WebSocketImpl=WebSocket,now=Date.now,interval=setInterval,clear=clearInterval,monotonic=()=>performance.now()}={}){
  if(!Number.isInteger(capacity)||capacity<1||capacity>100)throw Error('Invalid feed shard capacity');
  const shards=new Set(),owners=new Map();let stopped=false;
  const counters={depthAccepted:0,tradeAccepted:0,depthDuplicate:0,tradeDuplicate:0,depthInvalid:0,tradeInvalid:0,depthStale:0,tradeStale:0,tradeInterruptions:0,depthGaps:0,disconnects:0,symbolDepthTimeouts:0};
  const lag={depth:latencyHistogram([-1000,-250,-50,0,10,25,50,100,250,500,1000,2500]),trade:latencyHistogram([-1000,-250,-50,0,10,25,50,100,250,500,1000,2500])};
  const processing={depth:latencyHistogram([.05,.1,.25,.5,1,2,5,10,25,50,100]),trade:latencyHistogram([.05,.1,.25,.5,1,2,5,10,25,50,100])};
  function deliver(row,kind,at,exchangeAt,fn){const k=kind+'Accepted';counters[k]++;lag[kind].add(at-exchangeAt);if(counters[k]%32!==1){fn();return}const start=monotonic();try{fn()}finally{processing[kind].add(monotonic()-start)}}
  const topic=(symbol,kind)=>symbol.toLowerCase()+(kind==='depth'?'@depth20@100ms':'@aggTrade');
  function reset(row,reason,at=now()){row.depthId=null;row.depthAt=null;row.tradeAt=null;row.tradeGapPending=false;row.waitingSince=at;row.h.reset(reason,at)}
  function tradeGap(row,reason,at){row.tradeAt=null;if(row.tradeGapPending)return;row.tradeGapPending=true;counters.tradeInterruptions++;row.h.invalidateTradeFlow?.(reason,at)}
  function newShard(){
    const s={rows:new Map(),channels:new Map(),retryAt:0,retry:1000};shards.add(s);return s;
  }
  function fail(s,reason){
    if(!s.channels.size)return;
    const at=now(),channels=[...s.channels.values()];s.channels.clear();counters.disconnects++;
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
            if(!Number.isSafeInteger(d.u)||!Number.isSafeInteger(d.pu)||!Number.isFinite(+d.T)){counters.depthInvalid++;return}
            if(row.depthId!==null&&d.u<=row.depthId){counters.depthDuplicate++;return}
            if(row.depthId!==null&&d.pu!==row.depthId){counters.depthGaps++;reset(row,'binance_depth_sequence_gap',at)}
            let book;try{book=normalizeBook(d.b??[],d.a??[],at,+d.T)}catch{book=null}
            if(!book||Math.abs(at-book.exchangeAt)>2500){counters[book?'depthStale':'depthInvalid']++;reset(row,'invalid_or_stale_book',at);return}
            row.depthId=d.u;row.depthAt=at;deliver(row,kind,at,book.exchangeAt,()=>row.h.onBook(book,at));
          }else{
            if(!Number.isSafeInteger(d.a)){counters.tradeInvalid++;tradeGap(row,'trade_invalid_packet',at);return}if(d.a<=row.tradeId){counters.tradeDuplicate++;return}
            const p=+d.p,q=+(d.nq??d.q),exchangeAt=+d.T;
            if(!Number.isFinite(p)||p<=0||!Number.isFinite(q)||q<=0||!Number.isFinite(exchangeAt)){counters.tradeInvalid++;tradeGap(row,'trade_invalid_packet',at);return}if(Math.abs(at-exchangeAt)>2500){counters.tradeStale++;tradeGap(row,'trade_stale_packet',at);return}
            row.tradeId=d.a;row.tradeAt=at;row.tradeGapPending=false;deliver(row,kind,at,exchangeAt,()=>row.h.onTrade({p,q,side:d.m?'SELL':'BUY',exchangeAt},at));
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
      for(const row of s.rows.values())if(row.depthAt!==null&&at-row.depthAt>2500){counters.symbolDepthTimeouts++;reset(row,'symbol_depth_timeout',at)}
    }
  }
  const timer=interval(tick,1000);
  function add(symbol,h){
    if(stopped||owners.has(symbol))throw Error('Duplicate or stopped feed '+symbol);
    const s=[...shards].find(x=>x.rows.size<capacity)??newShard();
    const record={h,depthId:null,depthAt:null,tradeAt:null,tradeId:-1,tradeGapPending:false,waitingSince:now()};s.rows.set(symbol,record);owners.set(symbol,s);
    connect(s);
    return ()=>{
      if(owners.get(symbol)!==s||s.rows.get(symbol)!==record)return;
      const row=s.rows.get(symbol);owners.delete(symbol);s.rows.delete(symbol);reset(row,'shutdown');
      if(!s.rows.size){const channels=[...s.channels.values()];s.channels.clear();shards.delete(s);for(const c of channels)try{c.ws.close()}catch{}}
    };
  }
  return {add,tick,stats(){const at=now(),health={waitingDepth:0,waitingDepthOver15s:0,depthFresh:0,depthStale:0,tradeFresh:0,tradeMissingOrStale:0,pendingAcks:0,openSockets:0};for(const s of shards){for(const c of s.channels.values()){health.pendingAcks+=Number(!!c.pending);health.openSockets+=Number(c.ws.readyState===1)}for(const row of s.rows.values()){if(row.depthAt===null){health.waitingDepth++;if(at-row.waitingSince>15000)health.waitingDepthOver15s++}else if(at-row.depthAt<=1000)health.depthFresh++;else health.depthStale++;if(row.tradeAt!==null&&at-row.tradeAt<=1500)health.tradeFresh++;else health.tradeMissingOrStale++}}return {shards:shards.size,symbols:owners.size,sockets:[...shards].reduce((n,s)=>n+s.channels.size,0),health,counters:{...counters},exchangeLagMs:{depth:lag.depth.snapshot(),trade:lag.trade.snapshot()},handlerSampleMs:{depth:processing.depth.snapshot(),trade:processing.trade.snapshot()},handlerSampleEvery:32}},close(){if(stopped)return;stopped=true;clear(timer);for(const s of shards){const channels=[...s.channels.values()];s.channels.clear();for(const row of s.rows.values())reset(row,'shutdown');for(const c of channels)try{c.ws.close()}catch{}}shards.clear();owners.clear()}};
}
