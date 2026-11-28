import {randomUUID} from 'node:crypto';
export const pct=(p,q)=>(p/q-1)*100;
const median=a=>{const s=[...a].sort((a,b)=>a-b);return s.length?s[Math.floor(s.length/2)]:0};
export const frames={'5m':5,'15m':15,'1h':60,'4h':240,'1d':1440};
export function levelsFrom(candles,now=Date.now()){
  const out=[];
  for(const [tf,rows] of Object.entries(candles)){
    const mins=frames[tf]; if(!mins)continue;
    const c=rows.filter(x=>x.t+mins*60000<=now && x.l>0 && x.h>=x.l).sort((a,b)=>a.t-b.t);
    for(let i=2;i<c.length-3;i++){
      const x=c[i], adjacent=[...c.slice(i-2,i),...c.slice(i+1,i+3)];
      for(const side of ['LONG','SHORT']){
        const long=side==='LONG', p=long?x.l:x.h;
        if(!adjacent.every(y=>long?y.l>p:y.h<p))continue;
        const reaction=long?pct(Math.max(...c.slice(i+1,i+4).map(y=>y.h)),p):-pct(Math.min(...c.slice(i+1,i+4).map(y=>y.l)),p);
        if(reaction<0.3)continue;
        let touches=0,lastTouch=-Infinity,inside=false,broken=false;
        for(const y of c.slice(i+3)){
          if(long?y.c<p*0.997:y.c>p*1.003){broken=true;break}
          const near=long?y.l<=p*1.0008:y.h>=p*0.9992;
          if(near&&!inside&&y.t-lastTouch>=mins*120000){touches++;lastTouch=y.t}
          inside=near;
        }
        if(broken)continue;
        const age=(now-x.t)/(mins*60000);
        const score=Math.max(0,Math.min(100,({5:25,15:35,60:55,240:70,1440:80}[mins])+Math.min(15,reaction*4)-Math.min(20,touches*5)-Math.min(12,age/35)));
        if(score>=40)out.push({id:tf+':'+x.t+':'+side,tf,side,p,score,touches,reaction,created:x.t});
      }
    }
  }
  const result=[];
  for(const l of out.sort((a,b)=>b.score-a.score)){
    if(!result.some(x=>x.side===l.side&&Math.abs(pct(l.p,x.p))<0.12))result.push(l);
  }
  return result;
}
export function normalizeBook(bids,asks,at,exchangeAt){
  const clean=(rows,sign)=>rows.map(([p,q])=>[Number(p),Number(q)]).filter(([p,q])=>Number.isFinite(p)&&Number.isFinite(q)&&p>0&&q>0).sort((a,b)=>sign*(a[0]-b[0]));
  const b=clean(bids,-1),a=clean(asks,1);
  if(!b.length||!a.length||b[0][0]>=a[0][0])return null;
  return {bids:b,asks:a,at,exchangeAt,mid:(b[0][0]+a[0][0])/2,spread:pct(a[0][0],b[0][0])};
}
export function sweep(book,side,quantity){
  if(!book||!Number.isFinite(quantity)||quantity<=0)return {qty:0,usd:0,avg:null};
  let qty=0,usd=0;
  for(const [p,q] of (side==='BUY'?book.asks:book.bids)){
    const take=Math.min(q,quantity-qty);qty+=take;usd+=take*p;if(quantity-qty<quantity*1e-9)break;
  }
  return {qty,usd,avg:qty?usd/qty:null};
}
export function depthMetrics(book,level){
  const rows=level.side==='LONG'?book.bids:book.asks;
  const nearby=rows.filter(([p])=>Math.abs(pct(p,level.p))<=0.15);
  const typical=median(rows.map(([p,q])=>p*q));
  const nearUsd=nearby.reduce((s,[p,q])=>s+p*q,0);
  const wall=nearby.reduce((s,[p,q])=>Math.max(s,p*q),0);
  return {nearUsd,wall,wallRatio:typical?wall/typical:0};
}
export class Hunter{
  constructor(key,emit,config){
    Object.assign(this,{key,emit,config,levels:[],book:null,trades:[],used:new Set(),armed:new Set(),contact:null,pending:null,pos:null,blocked:false,baseline:[],lastTrade:null});
  }
  log(type,data={}){this.emit({type,key:this.key,at:Date.now(),...data})}
  setLevels(levels){
    this.levels=levels;
    this.log('levels',{levels});
  }
  freshBook(now){return this.book&&now-this.book.at<=1000&&Math.abs(now-this.book.exchangeAt)<=2500}
  fresh(now){
    return this.freshBook(now)&&this.lastTrade&&now-this.lastTrade.at<=1500&&Math.abs(now-this.lastTrade.exchangeAt)<=2500;
  }
  reset(reason){
    if(this.pos){this.log('unresolved',{reason,position:this.pos});this.blocked=true;this.pos=null}
    if(this.pending)this.log('order_rejected',{reason,order:this.pending});
    if(this.contact)this.log('contact_aborted',{reason,id:this.contact.id});
    this.book=null;this.pending=null;this.contact=null;this.trades=[];this.baseline=[];this.armed.clear();this.lastTrade=null;
  }
  onBook(book,now=Date.now()){
    if(!book||Math.abs(now-book.exchangeAt)>2500){this.reset('invalid_or_stale_book');return}
    this.book=book;
    if(this.blocked)return;
    if(this.pending?.kind==='entry'&&now>this.pending.due+1000){this.log('order_rejected',{reason:'execution_timeout',order:this.pending});this.pending=null}
    if(this.pending&&now>=this.pending.due&&(this.pending.kind==='exit'?this.freshBook(now):this.fresh(now)))this.execute(now);
    if(this.pos&&!this.pending&&this.freshBook(now)){
      const p=this.pos,long=p.side==='LONG',mark=long?book.bids[0][0]:book.asks[0][0],move=pct(mark,p.entry)*(long?1:-1);
      p.peak=Math.max(p.peak,move);
      const reason=(long?mark<=p.stop:mark>=p.stop)?'stop':move>=0.65?'target':(p.peak>=0.35&&p.peak-move>=0.18)?'reaction_fade':now-p.at>=15000?'time_stop':null;
      if(reason)this.pending={kind:'exit',due:now+this.config.latency,reason};
    }
  }
  onTrade(t,now=Date.now()){
    if(!Number.isFinite(t.p)||!Number.isFinite(t.q)||t.p<=0||t.q<=0||Math.abs(now-t.exchangeAt)>2500)return;
    t={...t,at:now,usd:t.p*t.q};this.lastTrade=t;
    this.trades.push(t);while(this.trades.length&&now-this.trades[0].at>1000)this.trades.shift();
    if(!this.fresh(now)||this.blocked)return;
    const bucket=Math.floor(now/1000);
    if(this.bucket!==bucket){this.bucket=bucket;this.baseline.push(this.trades.reduce((s,x)=>s+x.usd,0));if(this.baseline.length>60)this.baseline.shift()}
    if(this.contact){this.evaluate(t,now);return}
    for(const l of this.levels){
      if(this.used.has(l.id))continue;
      const distance=pct(t.p,l.p)*(l.side==='LONG'?1:-1);
      if(distance>0.4)this.armed.add(l.id);
      if(distance<-0.25&&this.armed.has(l.id)){this.used.add(l.id);this.log('level_skipped',{level:l,reason:'rapid_through_level',price:t.p})}
    }
    const l=this.levels.find(x=>this.armed.has(x.id)&&!this.used.has(x.id)&&pct(t.p,x.p)*(x.side==='LONG'?1:-1)<=0.03&&pct(t.p,x.p)*(x.side==='LONG'?1:-1)>=-0.25);
    if(!l)return;
    this.used.add(l.id);
    this.contact={id:randomUUID(),level:l,at:now,extreme:t.p,startDepth:depthMetrics(this.book,l),signaled:false,peak:0,worst:0,samples:{},preFlow:this.flow(l,1000,now)};
    this.log('contact',{...this.contact,price:t.p,spread:this.book.spread});
  }
  flow(l,ms,now){
    let adverse=0,favorable=0;
    for(const t of this.trades){if(now-t.at>ms)continue;if(t.side===(l.side==='LONG'?'SELL':'BUY'))adverse+=t.usd;else favorable+=t.usd}
    return {adverse,favorable};
  }
  evaluate(t,now){
    const c=this.contact,l=c.level,long=l.side==='LONG',age=now-c.at;
    c.extreme=long?Math.min(c.extreme,t.p):Math.max(c.extreme,t.p);
    const rebound=pct(t.p,c.extreme)*(long?1:-1),move=pct(t.p,l.p)*(long?1:-1);
    c.peak=Math.max(c.peak,move);c.worst=Math.min(c.worst,move);
    for(const ms of [250,500,1000,2000,3000,5000,10000,30000,60000])if(age>=ms&&!(ms in c.samples))c.samples[ms]={observedMs:age,peak:c.peak,worst:c.worst};
    if(age>=60000){this.log('contact_outcome',{...c});this.contact=null;return}
    if(c.signaled||age>3000||age<100||this.pos||this.pending)return;
    const flow=this.flow(l,250,now),depth=depthMetrics(this.book,l),base=median(this.baseline);
    const evidence={rebound,move,flow,depth,windows:Object.fromEntries([100,250,500,1000].map(ms=>[ms,this.flow(l,ms,now)])),baseline:base,spread:this.book.spread};
    if(this.baseline.length<10||c.preFlow.adverse<Math.max(100,base*0.35)||rebound<0.08||move<0||move>0.22||flow.favorable<Math.max(50,flow.adverse*1.2)||depth.nearUsd<c.startDepth.nearUsd*0.8||depth.nearUsd<=0||this.book.spread>0.06||pct(c.extreme,l.p)*(long?1:-1)<-0.25)return;
    c.signaled=true;this.log('signal',{id:c.id,level:l,price:t.p,evidence});
    if(this.config.mode==='paper')this.pending={kind:'entry',id:c.id,side:l.side,due:now+this.config.latency,signalPrice:t.p,stop:c.extreme*(long?0.9995:1.0005)};
  }
  execute(now){
    const o=this.pending;if(!o)return;this.pending=null;
    if(o.kind==='entry'){
      const long=o.side==='LONG',q=this.config.notional/o.signalPrice;
      const fill=sweep(this.book,long?'BUY':'SELL',q);
      if(fill.qty<q*(1-1e-9)||!fill.avg||Math.abs(pct(fill.avg,o.signalPrice))>0.20||(long?fill.avg<=o.stop:fill.avg>=o.stop)){
        this.log('order_rejected',{reason:'depth_or_price',order:o,fill});return;
      }
      this.pos={id:o.id,side:o.side,entry:fill.avg,qty:fill.qty,remaining:fill.qty,entryUsd:fill.usd,exitUsd:0,at:now,stop:o.stop,peak:0};
      this.log('entry',{position:this.pos,delayMs:now-(o.due-this.config.latency),fee:fill.usd*this.config.feeBps/10000});
    }else if(this.pos){
      const p=this.pos,fill=sweep(this.book,p.side==='LONG'?'SELL':'BUY',p.remaining);
      p.remaining=Math.max(0,p.remaining-fill.qty);p.exitUsd+=fill.usd;
      this.log('exit_fill',{id:p.id,fill,remaining:p.remaining,reason:o.reason});
      if(p.remaining>p.qty*1e-9){this.pending={...o,due:now+this.config.latency};return}
      const gross=(p.exitUsd-p.entryUsd)*(p.side==='LONG'?1:-1),fees=(p.exitUsd+p.entryUsd)*this.config.feeBps/10000;
      this.log('closed',{id:p.id,reason:o.reason,gross,fees,net:gross-fees,position:p});this.pos=null;
    }
  }
}
