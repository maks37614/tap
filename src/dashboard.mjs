import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {timingSafeEqual} from 'node:crypto';
import {monitorEventLoopDelay,performance} from 'node:perf_hooks';
const page=readFileSync(new URL('./dashboard.html',import.meta.url),'utf8');
const script=readFileSync(new URL('./dashboard.js',import.meta.url),'utf8');
const css=readFileSync(new URL('./dashboard.css',import.meta.url),'utf8');
export function diagnostics(){
  const delay=monitorEventLoopDelay({resolution:20});delay.enable();
  let lastCpu=process.cpuUsage(),lastTime=performance.now(),last={cpuPct:null,eventLoopP95Ms:null};
  const timer=setInterval(()=>{
    const now=performance.now(),cpu=process.cpuUsage(lastCpu);
    last={cpuPct:100*(cpu.user+cpu.system)/1000/Math.max(1,now-lastTime),eventLoopP95Ms:delay.percentile(95)/1e6};
    lastCpu=process.cpuUsage();lastTime=now;delay.reset();
  },5000);timer.unref();
  return {snapshot(){const m=process.memoryUsage();return {...last,rssMb:m.rss/1048576,heapMb:m.heapUsed/1048576,uptimeSec:process.uptime()}},close(){clearInterval(timer);delay.disable()}};
}
export function serveDashboard({host='127.0.0.1',port=8787,token='',snapshot,chart=()=>null,onError=console.error}){
  if(!['127.0.0.1','::1','localhost'].includes(host)&&token.length<24)throw Error('Non-loopback dashboard requires a token of at least 24 characters');
  const expected=Buffer.from('Basic '+Buffer.from('tap:'+token).toString('base64'));
  const server=createServer((req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if(!token&&!/^(localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/i.test(req.headers.host??'')){res.writeHead(403);res.end('Loopback host required');return}
    if(token){
      const supplied=Buffer.from(req.headers.authorization??'');
      if(supplied.length!==expected.length||!timingSafeEqual(supplied,expected)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="TAP", charset="UTF-8"'});res.end('Authentication required');return}
    }
    if(req.method!=='GET'){res.writeHead(405,{'Allow':'GET'});res.end('Read-only');return}
    const path=req.url?.split('?')[0];
    try{
      if(path==='/api/status'){res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(snapshot()));return}
      if(path?.startsWith('/api/trade-chart/')){
        const id=path.slice('/api/trade-chart/'.length);
        if(!/^[A-Za-z0-9_-]{1,80}$/.test(id)){res.writeHead(400);res.end('Invalid trade ID');return}
        const data=chart(id);
        if(!data){res.writeHead(404);res.end('Chart unavailable');return}
        res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));return
      }
      const assets={'/':[page,'text/html'],'/dashboard.js':[script,'text/javascript'],'/dashboard.css':[css,'text/css']};
      if(Object.hasOwn(assets,path)){const [body,type]=assets[path];res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});res.end(body);return}
      res.writeHead(404);res.end('Not found');
    }catch(e){onError(e);if(!res.headersSent)res.writeHead(500);res.end('Dashboard error')}
  });
  server.requestTimeout=5000;server.headersTimeout=5000;server.keepAliveTimeout=3000;server.maxConnections=20;
  server.on('error',onError);server.listen(port,host);
  return server;
}
