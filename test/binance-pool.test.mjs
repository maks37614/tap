import test from 'node:test';
import assert from 'node:assert/strict';
import {createBinancePool} from '../src/binance-pool.mjs';
function fixture(capacity=20){
 let at=10000;const sockets=[],events=[];
 class WS{
  constructor(url){this.url=url;this.readyState=0;this.handlers={};this.sent=[];sockets.push(this)}
  addEventListener(k,fn){this.handlers[k]=fn}
  send(s){this.sent.push(JSON.parse(s))}
  fire(k,v){this.handlers[k]?.(v)}
  open(){this.readyState=1;this.fire('open')}
  close(){this.readyState=3;this.fire('close')}
  msg(data){this.fire('message',{data:JSON.stringify(data)})}
 }
 const pool=createBinancePool(e=>events.push(e),{capacity,WebSocketImpl:WS,now:()=>at,interval:()=>0,clear:()=>{}});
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
