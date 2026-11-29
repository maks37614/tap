import {normalizeBook,frames,binanceRules} from './core.mjs';
const hosts={binance:'https://fapi.binance.com',bybit:'https://api.bybit.com'};
const cooldown=new Map();
export async function get(venue,path){
  if(Date.now()<(cooldown.get(venue)??0))throw Error(venue+' REST cooldown');
  const r=await fetch(hosts[venue]+path,{signal:AbortSignal.timeout(12000)});
  if(r.status===429||r.status===418){
    const seconds=Number(r.headers.get('retry-after')??60);
    cooldown.set(venue,Date.now()+1000*Math.max(60,Number.isFinite(seconds)?seconds:60,r.status===418?300:0));
  }
  if(!r.ok)throw Error(venue+' HTTP '+r.status);
  const x=await r.json();if(venue==='bybit'&&x.retCode!==0)throw Error(x.retMsg);return x;
}
export async function universeRows(venue,min){
  let rows,rulesBySymbol,marks;
  if(venue==='binance'){
    const info=await get(venue,'/fapi/v1/exchangeInfo');
    const contracts=info.symbols.filter(x=>x.status==='TRADING'&&x.contractType==='PERPETUAL'&&x.quoteAsset==='USDT');
    const valid=new Set(contracts.map(x=>x.symbol));rulesBySymbol=new Map(contracts.map(x=>[x.symbol,binanceRules(x)]));
    rows=(await get(venue,'/fapi/v1/ticker/24hr')).filter(x=>valid.has(x.symbol)).map(x=>[x.symbol,+x.quoteVolume]);
    marks=new Map();try{const premium=await get(venue,'/fapi/v1/premiumIndex');if(Array.isArray(premium))marks=new Map(premium.map(x=>[x.symbol,{price:+x.markPrice,at:+x.time}]))}catch{/* Unknown mark blocks entries, not universe membership. */}
  }else{
    const valid=new Set();let cursor='';
    do{const r=(await get(venue,'/v5/market/instruments-info?category=linear&limit=1000&cursor='+encodeURIComponent(cursor))).result;
    for(const x of r.list)if(x.status==='Trading'&&x.contractType==='LinearPerpetual'&&x.settleCoin==='USDT')valid.add(x.symbol);cursor=r.nextPageCursor||''}while(cursor);
    rows=(await get(venue,'/v5/market/tickers?category=linear')).result.list.filter(x=>valid.has(x.symbol)).map(x=>[x.symbol,+x.turnover24h]);
  }
  const at=Date.now();return rows.filter(x=>Number.isFinite(x[1])&&x[1]>=min).sort((a,b)=>b[1]-a[1]).map(([symbol,quoteVolume])=>({symbol,quoteVolume,at,...(venue==='binance'?{rules:rulesBySymbol.get(symbol)??null,mark:marks.get(symbol)??null}:{})}));
}
export async function universe(venue,min,max=Infinity){return (await universeRows(venue,min)).slice(0,max).map(x=>x.symbol)}
export async function activityHistory(venue,symbol){
  const rows=venue==='binance'?await get(venue,'/fapi/v1/klines?symbol='+symbol+'&interval=1m&limit=8'):
    (await get(venue,'/v5/market/kline?category=linear&symbol='+symbol+'&interval=1&limit=8')).result.list;
  return rows.map(r=>({t:Number(r[0]),usd:Number(r[venue==='binance'?7:6])}));
}
export async function history(venue,symbol){
  const out={};
  for(const [tf,m] of Object.entries(frames)){
    const limit=tf==='5m'?600:200;
    const x=venue==='binance'?await get(venue,'/fapi/v1/klines?symbol='+symbol+'&interval='+tf+'&limit='+limit):
      (await get(venue,'/v5/market/kline?category=linear&symbol='+symbol+'&interval='+(m===1440?'D':m)+'&limit='+limit)).result.list;
    out[tf]=x.map(r=>({t:+r[0],o:+r[1],h:+r[2],l:+r[3],c:+r[4]}));
    await new Promise(r=>setTimeout(r,100));
  }
  return out;
}
export function feed(venue,symbols,hunters,emit){
  let sockets=[],timer,retryTimer,stopped=false,generation=0,retry=1000;
  const resetAll=reason=>{for(const h of hunters.values())h.reset(reason)};
  function connect(){
    if(stopped)return;
    const g=++generation,bybit=venue==='bybit',books=new Map(),last=new Map(),tradeIds=new Map();
    let opened=0;
    const fail=reason=>{
      if(g!==generation||stopped)return;
      generation++;resetAll(reason);emit({type:'feed_disconnect',venue,symbols,reason,at:Date.now()});
      for(const ws of sockets)ws.close();sockets=[];clearInterval(timer);
      retryTimer=setTimeout(connect,retry);retry=Math.min(retry*2,30000);
    };
    function unique(symbol,id){
      if(id===undefined||id===null)return false;
      let ids=tradeIds.get(symbol);if(!ids){ids=new Set();tradeIds.set(symbol,ids)}
      if(ids.has(id))return false;ids.add(id);if(ids.size>4096)ids.delete(ids.values().next().value);return true;
    }
    const make=(url,kind)=>{
      const ws=new WebSocket(url);sockets.push(ws);
      let alive=Date.now();
      ws.addEventListener('open',()=>{
        if(g!==generation)return;
        opened++;if(opened===(bybit?1:2))retry=1000;
        if(bybit)ws.send(JSON.stringify({op:'subscribe',args:symbols.flatMap(s=>['orderbook.50.'+s,'publicTrade.'+s])}));
      });
      ws.addEventListener('error',()=>fail('socket_error'));ws.addEventListener('close',()=>fail('socket_closed'));
      ws.addEventListener('message',e=>{
        if(g!==generation)return;const now=Date.now();alive=now;
        try{
          const msg=JSON.parse(e.data),d=msg.data;
          if(bybit){
            if(msg.success===false){fail('subscription_rejected');return}
            if(msg.topic?.startsWith('orderbook.')){
              const h=hunters.get(d.s);if(!h)return;
              let b=books.get(d.s);
              if(msg.type==='snapshot'){if(b)h.reset('bybit_new_snapshot',now);b={b:new Map(),a:new Map(),u:0,seq:0};books.set(d.s,b)}
              else if(msg.type!=='delta'||!b||d.u<b.u||d.seq<b.seq){fail('bybit_sequence_or_snapshot');return}
              else if(d.u===b.u&&d.seq===b.seq)return;
              for(const k of ['b','a'])for(const [p,q] of d[k]){if(+q===0)b[k].delete(p);else b[k].set(p,q)}
              b.u=d.u;b.seq=d.seq;
              h.onBook(normalizeBook([...b.b],[...b.a],now,+(msg.cts??msg.ts)),now);
            }else if(msg.topic?.startsWith('publicTrade.')){
              for(const t of d){if(t.BT||t.RPI||!unique(t.s,t.i))continue;hunters.get(t.s)?.onTrade({p:+t.p,q:+t.v,side:t.S==='Buy'?'BUY':'SELL',exchangeAt:+t.T},now)}
            }
          }else{
            const h=hunters.get(d?.s);if(!h)return;
            if(kind==='depth'){
              const prev=last.get(d.s);
              if(prev!==undefined&&d.u<=prev)return;
              if(prev!==undefined&&d.pu!==prev){h.reset('binance_depth_sequence_gap',now)}
              last.set(d.s,d.u);h.onBook(normalizeBook(d.b,d.a,now,+d.T),now);
            }else if(unique(d.s,d.a))h.onTrade({p:+d.p,q:+(d.nq??d.q),side:d.m?'SELL':'BUY',exchangeAt:+d.T},now);
          }
        }catch(err){fail('decode:'+err.message)}
      });
      return ()=>{if(Date.now()-alive>15000)fail('feed_timeout');if(bybit&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({op:'ping'}))};
    };
    const checks=bybit?[make('wss://stream.bybit.com/v5/public/linear','both')]:[
      make('wss://fstream.binance.com/public/stream?streams='+symbols.map(s=>s.toLowerCase()+'@depth20@100ms').join('/'),'depth'),
      make('wss://fstream.binance.com/market/stream?streams='+symbols.map(s=>s.toLowerCase()+'@aggTrade').join('/'),'trade')];
    timer=setInterval(()=>{if(g!==generation)return;checks.forEach(f=>f());const now=Date.now();for(const h of hunters.values())if(h.book&&now-h.book.at>2500)h.reset('symbol_depth_timeout')},5000);
  }
  connect();return ()=>{stopped=true;generation++;clearInterval(timer);clearTimeout(retryTimer);resetAll('shutdown');for(const ws of sockets)ws.close()};
}
