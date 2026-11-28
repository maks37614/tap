import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {serveDashboard} from '../src/dashboard.mjs';
test('dashboard authenticates every route, denies writes and unknown paths',async()=>{
 const token='test-only-token-at-least-24-characters';
 const server=serveDashboard({host:'127.0.0.1',port:0,token,chart:id=>id==='a'?{bars:[{at:1000,o:1,h:1,l:1,c:1}]}:null,snapshot:()=>({mode:'observe',symbols:[]})});
 try{
  await once(server,'listening');
  const url='http://127.0.0.1:'+server.address().port;
  const headers={Authorization:'Basic '+Buffer.from('tap:'+token).toString('base64')};
  assert.equal((await fetch(url+'/api/status')).status,401);
  const r=await fetch(url+'/api/status',{headers});assert.equal(r.status,200);
  assert.equal((await r.json()).mode,'observe');
  assert.equal((await fetch(url+'/api/status',{method:'POST',headers})).status,405);
  assert.equal((await fetch(url+'/events.ndjson',{headers})).status,404);
  assert.equal((await fetch(url+'/api/trade-chart/a')).status,401);
  const chart=await fetch(url+'/api/trade-chart/a',{headers});assert.equal(chart.status,200);assert.equal((await chart.json()).bars.length,1);
  assert.equal((await fetch(url+'/api/trade-chart/missing',{headers})).status,404);
  const page=await fetch(url+'/',{headers});assert.equal(page.status,200);
  assert.ok((await page.text()).includes('First Reaction Hunter'));
  assert.ok(page.headers.get('content-security-policy'));
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))}
});
test('dashboard refuses unauthenticated non-loopback binding',()=>{
 assert.throws(()=>serveDashboard({host:'0.0.0.0',port:0,snapshot:()=>({})}),/requires a token/);
});
