'use strict';
const $=id=>document.getElementById(id);
const fmt=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('uk-UA',{maximumFractionDigits:d}):'—';
const price=n=>fmt(n,10),money=n=>Number.isFinite(n)?(n<0?'−':'')+'$'+fmt(Math.abs(n)): '—';
const time=n=>Number.isFinite(n)?new Date(n).toLocaleString('uk-UA'):'—';
let state=null,busy=false,selected=null,chartData=null,chartStatus='idle',chartVersion=0;
function element(tag,text,cls){const e=document.createElement(tag);e.textContent=text??'';if(cls)e.className=cls;return e}
function table(id,rows,emptyCols){const el=$(id);el.replaceChildren();if(!rows.length){const tr=element('tr'),td=element('td','Немає даних');td.colSpan=emptyCols;tr.append(td);el.append(tr);return}for(const row of rows){const tr=element('tr');for(const val of row){const td=element('td');if(val instanceof Node)td.append(val);else td.textContent=val??'—';tr.append(td)}el.append(tr)}}
function canvas(id){const c=$(id),dpr=window.devicePixelRatio||1,w=Math.max(1,c.clientWidth),h=Math.max(1,c.clientHeight);c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);const ctx=c.getContext('2d');ctx.scale(dpr,dpr);ctx.font='11px system-ui';return {ctx,w,h}}
function lineChart(id,values,label){const {ctx,w,h}=canvas(id);if(!values.length){ctx.fillStyle='#8d9aa8';ctx.fillText('Поки немає закритих угод',12,24);return}
 const min=Math.min(...values),max=Math.max(...values),span=Math.max(max-min,0.01),left=76,top=16,right=12,bottom=22,dy=h-top-bottom,dx=Math.max(1,w-left-right);
 const y=v=>top+(max-v)/span*dy,x=i=>left+(values.length===1?dx/2:i/(values.length-1)*dx);
 for(let j=0;j<5;j++){const v=max-span*j/4,yy=y(v);ctx.strokeStyle='#28323e';ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(w-right,yy);ctx.stroke();ctx.fillStyle='#8d9aa8';ctx.fillText(label(v),4,yy+4)}
 ctx.strokeStyle='#67d9b5';ctx.lineWidth=2;ctx.beginPath();values.forEach((v,i)=>i?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v)));ctx.stroke();if(values.length===1){ctx.beginPath();ctx.arc(x(0),y(values[0]),3,0,Math.PI*2);ctx.fillStyle='#67d9b5';ctx.fill()}
}
async function selectTrade(id){
 selected=id;chartData=null;chartStatus='loading';const version=++chartVersion;renderDetail();
 $('detail').scrollIntoView({behavior:'smooth'});
 try{
  const r=await fetch('/api/trade-chart/'+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(5000)});
  if(version!==chartVersion)return;
  if(r.status===404){chartStatus='missing';return}
  if(!r.ok)throw Error('HTTP '+r.status);
  const data=await r.json();if(version!==chartVersion)return;chartData=data;chartStatus='ready';
 }catch(e){if(version===chartVersion)chartStatus='error'}
 finally{if(version===chartVersion)renderDetail()}
}
function drawTrade(t,signal,points){
 const {ctx,w,h}=canvas('tradeChart'),bars=chartData?.bars??[];
 const colors={up:'#67d9b5',down:'#ff8585',grid:'#28323e',text:'#8d9aa8'};
 if(!bars.length){
  ctx.fillStyle=colors.text;ctx.fillText(chartStatus==='loading'?'Завантаження…':chartStatus==='error'?'Помилка завантаження графіка':'Свічковий запис відсутній',12,24);
  return;
 }
 const fills=chartData.fills??[],times=[...bars.map(b=>b.at),t.entryAt,t.at,...fills.map(f=>f.at)].filter(Number.isFinite);
 const start=Math.min(...times),end=Math.max(...times)+1000,spanT=Math.max(1000,end-start);
 const vals=[...bars.flatMap(b=>[b.h,b.l]),...points.map(p=>p[1]),...fills.map(f=>f.p)].filter(Number.isFinite);
 const lo=Math.min(...vals),hi=Math.max(...vals),span=Math.max(hi-lo,Math.abs(hi)*.00002,1e-12),bottom=h-26,top=18,left=8,right=Math.max(85,w-95);
 const y=p=>top+(hi+span*.05-p)/(span*1.1)*(bottom-top),x=at=>left+(at-start)/spanT*(right-left);
 const bw=Math.max(1,Math.min(12,(right-left)*1000/spanT*.7));
 for(let i=0;i<5;i++){const p=hi-span*i/4,yy=y(p);ctx.strokeStyle=colors.grid;ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(right,yy);ctx.stroke();ctx.fillStyle=colors.text;ctx.fillText(price(p),right+5,yy+3)}
 for(const b of bars){const xx=x(b.at+500),color=b.c>=b.o?colors.up:colors.down;ctx.strokeStyle=color;ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(xx,y(b.h));ctx.lineTo(xx,y(b.l));ctx.stroke();ctx.fillRect(xx-bw/2,Math.min(y(b.o),y(b.c)),bw,Math.max(1,Math.abs(y(b.o)-y(b.c))))}
 for(const [label,p,color] of points.filter(p=>['Рівень','SL','TP'].includes(p[0]))){const yy=y(p);ctx.strokeStyle=color;ctx.setLineDash([4,3]);ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(right,yy);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=color;ctx.fillText(label,right+5,Math.max(10,Math.min(bottom,yy-3)))}
 function marker(at,p,color,label){if(!Number.isFinite(at)||!Number.isFinite(p))return;const xx=x(at),yy=y(p);ctx.fillStyle=color;ctx.beginPath();ctx.arc(xx,yy,4,0,Math.PI*2);ctx.fill();if(label)ctx.fillText(label,Math.max(left,Math.min(right-42,xx+5)),Math.max(10,yy-6))}
 marker(t.entryAt,t.entry,'#67d9b5',t.side);
 for(const f of fills)marker(f.at,f.p,'#b6c7e0','');
 if(!fills.length)marker(t.at,t.exit,'#b6c7e0','AVG EXIT');else{const last=fills.at(-1);marker(last.at,last.p,'#b6c7e0','EXIT')}
 ctx.fillStyle=colors.text;ctx.fillText(new Date(start).toLocaleTimeString('uk-UA'),left,h-5);ctx.fillText(new Date(end-1000).toLocaleTimeString('uk-UA'),Math.max(left,right-62),h-5);
}
function renderDetail(){const t=state?.view.trades.find(t=>t.id===selected);if(!t){$('detail').hidden=true;return}$('detail').hidden=false;$('detailTitle').textContent=t.key+' · '+t.side+' · '+t.scenario+' · Quality '+fmt(t.quality?.score,0)+' · '+money(t.net);
 const s=state.view.signals.find(s=>s.id===t.id),target=Number.isFinite(t.target)&&Number.isFinite(t.entry)?t.entry*(1+(t.side==='LONG'?1:-1)*t.target/100):null;
 const points=[['Рівень',t.levelPrice??s?.level?.p,'#eab308'],['Вхід',t.entry,'#67d9b5'],['Вихід',t.exit,'#b6c7e0'],['SL',t.stop,'#ff8585'],['TP',target,'#6cc4e6']].filter(x=>Number.isFinite(x[1]));
 drawTrade(t,s,points);
 $('chartNote').textContent=chartData?'1-секундні свічки з отриманих ринкових угод. Мітки — модельні виконання. Порожні секунди не домальовуються.'+(chartData.gap?' Є розрив потоку або відновлення позиції.':'')+(chartData.fillsTruncated?' Частина міток виходу обрізана.':''):'Свічки доступні лише для угод, записаних новою версією бота.';
 $('detailEvidence').textContent=s?JSON.stringify({level:s.level,evidence:s.evidence},null,2):'Докази входу відсутні у доступній історії.';
}
function render(){if(!state)return;const {account:a,view:v,diagnostics:d}=state;const x=a.exposure??{};
 $('health').textContent=(state.mode==='paper'?'PAPER':'OBSERVE')+' · '+state.symbols.filter(s=>s.status==='live').length+'/'+state.symbols.length+' live';
 $('warning').textContent='Тільки модельна торгівля. Реалізований баланс та оцінка ліквідації показані окремо.'+(x.unknown?' Не всі відкриті позиції мають актуальну оцінку.':'')+(state.auditInvalid?' УВАГА: журнал містить помилки.':'')+(a.unresolved?' Є невирішені позиції.':'')+(state.storage?.latched?' Нові входи та дослідження призупинені: ліміт диска.':'');
 $('metrics').replaceChildren();for(const [label,value,cls] of [['Баланс',money(a.cash)],['Чистий PnL',money(a.realized),a.realized>=0?'positive':'negative'],['Вільний баланс',money(a.available)],['Оцінка капіталу',money(x.equity)],['Відкритий чистий PnL',money(x.openNet)],['Оцінка сумарного стоп-ризику',money(x.estimatedStopUsd)],['Макс. поточна просадка (сесія)',money(x.markedDrawdown)],['Макс. реалізована просадка',money(a.drawdown)],['Win Rate',Number.isFinite(v.stats.winRate)?fmt(v.stats.winRate*100)+'%':'—'],['Закриті / відкриті',v.stats.closed+' / '+a.open]]){const box=element('div','', 'metric');box.append(element('span',label,'muted'),element('strong',value,cls));$('metrics').append(box)}
 lineChart('equity',v.curve.map(p=>state.startBalance+p.realized),money);$('curveNote').textContent='Максимальна реалізована просадка: '+money(a.drawdown);
 $('diag').textContent='CPU '+fmt(d.cpuPct)+'% · RSS '+fmt(d.rssMb)+' MB · Loop p95 '+fmt(d.eventLoopP95Ms)+' ms · Диск вільно '+fmt(state.storage?.freeBytes/1048576,0)+' MB · Журнал '+fmt(state.storage?.auditBytes/1048576,0)+' MB · Записи '+fmt(state.storage?.tapeBytes/1048576,0)+' MB · WS '+fmt(d.binance?.sockets,0)+' · Групи '+fmt(d.binance?.shards,0)+' · WS очікують depth '+fmt(d.binance?.health?.waitingDepth,0)+' · WS lag угод p95 ≤ '+fmt(d.binance?.exchangeLagMs?.trade?.p95Upper)+' ms · обробка p95 ≤ '+fmt(d.binance?.handlerSampleMs?.trade?.p95Upper)+' ms · пропуски depth '+fmt(d.binance?.counters?.depthGaps,0)+' · застарілі угоди '+fmt(d.binance?.counters?.tradeStale,0)+' · Після виходу '+(state.symbols??[]).reduce((n,s)=>n+(s.exitStudies??0),0)+' · Буфер угод '+fmt(d.retained?.tradePrints,0)+' · Прогрів потоку '+fmt(d.retained?.flowWarming,0)+' · Переповнення буфера '+fmt(d.retained?.tradeBufferOverflows,0)+' · Переривання угод '+fmt(d.binance?.counters?.tradeInterruptions,0)+' · Рівні журналу '+fmt(d.retained?.auditLevelIds,0)+' · ID закриттів '+fmt(d.retained?.closedLedgerIds,0);
 table('symbols',state.symbols.map(s=>[s.key,element('span',s.status,s.status),fmt(s.eligibility?.quoteVolume,0),fmt(s.eligibility?.av1m,0),price(s.price),fmt(s.bookAge,0)+' / '+fmt(s.tradeAge,0),s.nearest?s.nearest.side+' '+price(s.nearest.p)+' ('+fmt(s.nearest.distance)+'%)':'—',String(s.contacts)]),8);
 $('marketCoverage').textContent=(state.market??[]).map(m=>m.venue+': обсяг ≥ 100M — '+m.poolSize+' · останнє сканування '+(m.attempted??'—')+' · відповідають зараз '+m.qualifiedNow+' · очікують завантаження '+m.awaitingLoad+' · підключено '+m.loadedNow+' · live '+m.liveNow+' · без свіжого потоку '+m.loadedNotLive+' · без перевірки '+m.unprobed+' · прострочені '+m.expired+(m.scanning?' · сканування…':'')).join(' | ')||'Очікування повного сканування Binance';
 table('positions',state.positions.map(r=>[r.key,r.position.side,price(r.position.entry),price(r.position.remaining),price(r.position.stop),r.unresolved?'Невирішена':'Відкрита']),6);
 table('trades',v.trades.filter(t=>!$('filter').value||t.scenario===$('filter').value).map(t=>{const b=element('button',t.key);b.type='button';b.addEventListener('click',()=>selectTrade(t.id));return [time(t.at),b,t.scenario,fmt(t.quality?.score,0),t.entryImpulse??'—',price(t.entry)+' → '+price(t.exit),element('span',money(t.net),t.net>=0?'positive':'negative'),t.reason]}),8);
 table('signals',v.signals.map(s=>[time(s.at),s.key,price(s.level?.p)+' / '+(s.level?.tf??'—'),s.evidence?.scenario,fmt(s.evidence?.quality?.score,0),s.evidence?.impulse?.state??'—',fmt(s.evidence?.plan?.netRoom)+'%',(s.evidence?.regime?.acceleration?'Прискорення ':'')+(s.evidence?.regime?.exhaustion?'Виснаження ':'')+(s.evidence?.absorptionRate?.rapidAbsorptionProxy?'Швидке поглинання ':'')+(s.evidence?.round?.near?'Кругла ціна ':'')+(s.evidence?.visibleWall?.persistent?'Стійка щільність ':'')+(s.evidence?.wallContinuity?.state==='depleted_or_removed'?'Щільність зменшена':'')||'—']),8);
 table('qualityBands',Object.entries(v.qualityBands??{}).sort(([a],[b])=>a.localeCompare(b)).map(([k,g])=>[k,g.signals,g.entries,g.closed,Number.isFinite(g.winRate)?fmt(g.winRate*100)+'%':'—',money(g.net),money(g.avgNet),g.thresholdRejected]),8);
 $('rejections').replaceChildren(...Object.entries(v.rejections).sort((a,b)=>b[1]-a[1]).map(([k,n])=>element('p',k+' — '+fmt(n,0))));
 table('events',v.events.map(e=>[time(e.at),e.type,e.key,e.reason]),4);renderDetail();
}
async function poll(){if(busy)return;busy=true;try{const r=await fetch('/api/status',{cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('HTTP '+r.status);state=await r.json();render()}catch(e){$('health').textContent='Немає зв’язку з TAP';$('warning').textContent='Дані не оновлено: '+e.message+'. Попередні показники можуть бути застарілими.'}finally{busy=false}}
$('filter').addEventListener('change',render);window.addEventListener('resize',()=>{if(state){lineChart('equity',state.view.curve.map(p=>state.startBalance+p.realized),money);renderDetail()}});poll();setInterval(poll,3000);
