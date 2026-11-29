import test from 'node:test';
import assert from 'node:assert/strict';
import {createBinancePool,latencyHistogram} from '../src/binance-pool.mjs';
function fixture(capacity=20){
 let at=10000,mono=0;const sockets=[],events=[];
 class WS{
  constructor(url){this.url=url;this.readyState=0;this.handlers={};this.sent=[];sockets.push(this)}
  addEventListener(k,fn){this.handlers[k]=fn}
  send(s){this.sent.push(JSON.parse(s))}
  fire(k,v){this.handlers[k]?.(v)}
  open(){this.readyState=1;this.fire('open')}
  close(){this.readyState=3;this.fire('close')}
  msg(data){this.fire('message',{data:JSON.stringify(data)})}
 }
 const pool=createBinancePool(e=>events.push(e),{capacity,WebSocketImpl:WS,now:()=>at,interval:()=>0,clear:()=>{},monotonic:()=>++mono});
 function hunter(){return {books:[],trades:[],resets:[],reset(r){this.resets.push(r)},onBook(b){this.books.push(b)},onTrade(t){this.trades.push(t)}}}
 return {pool,sockets,events,hunter,setTime(t){at=t}};
}
test('101 symbols fit into six independent two-socket shards without top-N truncation',()=>{
 const f=fixture();
 for(let i=0;i<101;i++)f.pool.add('S'+i,f.hunter());
 assert.equal(f.pool.stats().symbols,101);assert.equal(f.pool.stats().shards,6);assert.equal(f.sockets.length,12);
 f.pool.close();assert.equal(f.pool.stats().sockets,0);
});
test('dynamic subscription does not reconnect existing symbols; duplicate trades and depth ignored',()=>{
 const f=fixture(),a=f.hunter(),b=f.hunter();
 f.pool.add('AUSDT',a);f.sockets.forEach(s=>s.open());
 const remove=f.pool.add('BUSDT',b);f.pool.tick();assert.equal(f.sockets.length,2);
 for(const s of f.sockets){const m=s.sent.at(-1);assert.equal(m.method,'SUBSCRIBE');s.msg({result:null,id:m.id})}
 const [depth,trade]=f.sockets;
 const book={s:'BUSDT',u:2,pu:1,T:10000,b:[['99','1']],a:[['101','1']]};
 depth.msg({data:book});depth.msg({data:book});assert.equal(b.books.length,1);
 const print={s:'BUSDT',a:1,T:10000,p:'100',q:'2',m:false};
 trade.msg({data:print});trade.msg({data:print});assert.equal(b.trades.length,1);assert.equal(a.trades.length,0);
 remove();f.pool.tick();assert.equal(f.sockets.length,2);assert.equal(depth.sent.at(-1).method,'UNSUBSCRIBE');
 f.pool.close();
});
test('one shard disconnect resets its symbols only; depth watchdog is per symbol',()=>{
 const f=fixture(2),a=f.hunter(),b=f.hunter(),c=f.hunter();
 f.pool.add('A',a);f.pool.add('B',b);f.pool.add('C',c);
 f.sockets.forEach(s=>s.open());
 f.sockets[0].msg({data:{s:'A',u:1,pu:0,T:10000,b:[[99,1]],a:[[101,1]]}});
 f.setTime(12600);f.pool.tick();assert.equal(a.resets.at(-1),'symbol_depth_timeout');assert.equal(b.resets.length,0);
 f.sockets[0].close();assert.equal(b.resets.at(-1),'socket_closed');assert.equal(c.resets.length,0);
 f.setTime(14000);f.pool.tick();assert.equal(f.sockets.length,6);assert.equal(f.pool.stats().symbols,3);
 f.pool.close();
});

test('bounded histogram uses signed latency and reports upper bucket p95',()=>{
 const h=latencyHistogram([-10,0,10,100]);for(let i=0;i<95;i++)h.add(4);for(let i=0;i<5;i++)h.add(80);h.add(NaN);
 const x=h.snapshot();assert.equal(x.count,100);assert.equal(x.p95Upper,10);assert.equal(x.max,80);
 const signed=latencyHistogram([-10,0,10]);signed.add(-5);assert.equal(signed.snapshot().mean,-5);
});
test('feed diagnostics distinguish accepted, stale, duplicate, gap and waiting subscriptions',()=>{
 const f=fixture(),a=f.hunter(),b=f.hunter();f.pool.add('A',a);f.pool.add('B',b);f.sockets.forEach(x=>x.open());
 const [depth,trade]=f.sockets;
 depth.msg({data:{s:'A',u:1,pu:0,T:9990,b:[[99,1]],a:[[101,1]]}});
 depth.msg({data:{s:'A',u:1,pu:0,T:9990,b:[[99,1]],a:[[101,1]]}});
 depth.msg({data:{s:'A',u:3,pu:2,T:9995,b:[[99,1]],a:[[101,1]]}});
 trade.msg({data:{s:'A',a:1,T:9950,p:100,q:2,m:false}});
 trade.msg({data:{s:'A',a:1,T:9950,p:100,q:2,m:false}});
 trade.msg({data:{s:'A',a:2,T:7000,p:100,q:2,m:false}});
 const x=f.pool.stats();assert.equal(x.counters.depthAccepted,2);assert.equal(x.counters.depthDuplicate,1);assert.equal(x.counters.depthGaps,1);assert.equal(x.counters.tradeAccepted,1);assert.equal(x.counters.tradeDuplicate,1);assert.equal(x.counters.tradeStale,1);
 assert.equal(x.exchangeLagMs.trade.mean,50);assert.equal(x.handlerSampleMs.trade.mean,1);assert.equal(x.health.depthFresh,1);assert.equal(x.health.waitingDepth,1);assert.equal(x.health.tradeFresh,0);
 f.setTime(26000);assert.equal(f.pool.stats().health.waitingDepthOver15s,1);
 f.pool.close();
});

test('stale trade packets interrupt only their symbol once until a valid print arrives',()=>{
 const f=fixture(),a=f.hunter(),b=f.hunter(),gaps=[];a.invalidateTradeFlow=(reason,at)=>gaps.push({reason,at});
 f.pool.add('A',a);f.pool.add('B',b);f.sockets.forEach(x=>x.open());
 const t=f.sockets[1],send=(id,T)=>t.msg({data:{s:'A',a:id,T,p:100,q:1,m:false}});
 send(1,7000);send(2,7000);assert.equal(gaps.length,1);assert.equal(a.resets.length,0);assert.equal(b.resets.length,0);
 send(3,10000);assert.equal(a.trades.length,1);send(4,7000);assert.equal(gaps.length,2);
 assert.equal(f.pool.stats().counters.tradeInterruptions,2);assert.equal(f.pool.stats().counters.tradeStale,3);f.pool.close();
});
