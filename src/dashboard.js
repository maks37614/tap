'use strict';
const $=id=>document.getElementById(id);
const fmt=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('uk-UA',{maximumFractionDigits:d}):'—';
const price=n=>fmt(n,10),money=n=>Number.isFinite(n)?(n<0?'−':'')+'$'+fmt(Math.abs(n)): '—';
const time=n=>Number.isFinite(n)?new Date(n).toLocaleString('uk-UA'):'—';
let state=null,busy=false,selected=null;
function element(tag,text,cls){const e=document.createElement(tag);e.textContent=text??'';if(cls)e.className=cls;return e}
function table(id,rows,emptyCols){const el=$(id);el.replaceChildren();if(!rows.length){const tr=element('tr'),td=element('td','Немає даних');td.colSpan=emptyCols;tr.append(td);el.append(tr);return}for(const row of rows){const tr=element('tr');for(const val of row){const td=element('td');if(val instanceof Node)td.append(val);else td.textContent=val??'—';tr.append(td)}el.append(tr)}}
function canvas(id){const c=$(id),dpr=window.devicePixelRatio||1,w=Math.max(1,c.clientWidth),h=Math.max(1,c.clientHeight);c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);const ctx=c.getContext('2d');ctx.scale(dpr,dpr);ctx.font='11px system-ui';return {ctx,w,h}}
function lineChart(id,values,label){const {ctx,w,h}=canvas(id);if(!values.length){ctx.fillStyle='#8d9aa8';ctx.fillText('Поки немає закритих угод',12,24);return}
 const min=Math.min(...values),max=Math.max(...values),span=Math.max(max-min,0.01),left=76,top=16,right=12,bottom=22,dy=h-top-bottom,dx=Math.max(1,w-left-right);
 const y=v=>top+(max-v)/span*dy,x=i=>left+(values.length===1?dx/2:i/(values.length-1)*dx);
 for(let j=0;j<5;j++){const v=max-span*j/4,yy=y(v);ctx.strokeStyle='#28323e';ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(w-right,yy);ctx.stroke();ctx.fillStyle='#8d9aa8';ctx.fillText(label(v),4,yy+4)}
 ctx.strokeStyle='#67d9b5';ctx.lineWidth=2;ctx.beginPath();values.forEach((v,i)=>i?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v)));ctx.stroke();if(values.length===1){ctx.beginPath();ctx.arc(x(0),y(values[0]),3,0,Math.PI*2);ctx.fillStyle='#67d9b5';ctx.fill()}
}
function renderDetail(){const t=state?.view.trades.find(t=>t.id===selected);if(!t){$('detail').hidden=true;return}$('detail').hidden=false;$('detailTitle').textContent=t.key+' · '+t.side+' · '+t.scenario+' · '+money(t.net);
 const s=state.view.signals.find(s=>s.id===t.id),target=Number.isFinite(t.target)&&Number.isFinite(t.entry)?t.entry*(1+(t.side==='LONG'?1:-1)*t.target/100):null;
 const points=[['Рівень',s?.level?.p,'#eab308'],['Вхід',t.entry,'#67d9b5'],['Вихід',t.exit,'#b6c7e0'],['SL',t.stop,'#ff8585'],['TP',target,'#6cc4e6']].filter(x=>Number.isFinite(x[1]));
 const {ctx,w,h}=canvas('tradeChart');if(points.length){const min=Math.min(...points.map(p=>p[1])),max=Math.max(...points.map(p=>p[1])),span=Math.max(max-min,Math.abs(max)*.00001,1e-12);points.sort((a,b)=>b[1]-a[1]);for(let i=0;i<points.length;i++){const [label,p,color]=points[i],y=15+(max-p)/span*(h-30);ctx.strokeStyle=color;ctx.beginPath();ctx.moveTo(100,y);ctx.lineTo(Math.max(101,w-8),y);ctx.stroke();ctx.fillStyle=color;ctx.fillText(label+' '+price(p),3,Math.max(12,Math.min(h-5,y+4)));}}
 $('detailEvidence').textContent=s?JSON.stringify({level:s.level,evidence:s.evidence},null,2):'Докази входу відсутні у доступній історії.';
}
function render(){if(!state)return;const {account:a,view:v,diagnostics:d}=state;
 $('health').textContent=(state.mode==='paper'?'PAPER':'OBSERVE')+' · '+state.symbols.filter(s=>s.status==='live').length+'/'+state.symbols.length+' live';
 $('warning').textContent='Тільки модельна торгівля. Реалізований баланс не враховує незакриті збитки.'+(state.auditInvalid?' УВАГА: журнал містить помилки.':'')+(a.unresolved?' Є невирішені позиції.':'');
 $('metrics').replaceChildren();for(const [label,value,cls] of [['Баланс',money(a.cash)],['Чистий PnL',money(a.realized),a.realized>=0?'positive':'negative'],['Вільний баланс',money(a.available)],['Макс. реалізована просадка',money(a.drawdown)],['Win Rate',Number.isFinite(v.stats.winRate)?fmt(v.stats.winRate*100)+'%':'—'],['Закриті / відкриті',v.stats.closed+' / '+a.open]]){const box=element('div','', 'metric');box.append(element('span',label,'muted'),element('strong',value,cls));$('metrics').append(box)}
 lineChart('equity',v.curve.map(p=>state.startBalance+p.realized),money);$('curveNote').textContent='Максимальна реалізована просадка: '+money(a.drawdown);
 $('diag').textContent='CPU '+fmt(d.cpuPct)+'% · RSS '+fmt(d.rssMb)+' MB · Loop p95 '+fmt(d.eventLoopP95Ms)+' ms';
 table('symbols',state.symbols.map(s=>[s.key,element('span',s.status,s.status),price(s.price),fmt(s.bookAge,0)+' / '+fmt(s.tradeAge,0),s.nearest?s.nearest.side+' '+price(s.nearest.p)+' ('+fmt(s.nearest.distance)+'%)':'—',String(s.contacts)]),6);
 table('positions',state.positions.map(r=>[r.key,r.position.side,price(r.position.entry),price(r.position.remaining),price(r.position.stop),r.unresolved?'Невирішена':'Відкрита']),6);
 table('trades',v.trades.filter(t=>!$('filter').value||t.scenario===$('filter').value).map(t=>{const b=element('button',t.key);b.type='button';b.addEventListener('click',()=>{selected=t.id;renderDetail();$('detail').scrollIntoView({behavior:'smooth'})});return [time(t.at),b,t.scenario,price(t.entry)+' → '+price(t.exit),element('span',money(t.net),t.net>=0?'positive':'negative'),t.reason]}),6);
 table('signals',v.signals.map(s=>[time(s.at),s.key,price(s.level?.p)+' / '+(s.level?.tf??'—'),s.evidence?.scenario,fmt(s.evidence?.plan?.netRoom)+'%',(s.evidence?.regime?.acceleration?'Прискорення ':'')+(s.evidence?.regime?.exhaustion?'Виснаження':'')||'—']),6);
 $('rejections').replaceChildren(...Object.entries(v.rejections).sort((a,b)=>b[1]-a[1]).map(([k,n])=>element('p',k+' — '+fmt(n,0))));
 table('events',v.events.map(e=>[time(e.at),e.type,e.key,e.reason]),4);renderDetail();
}
async function poll(){if(busy)return;busy=true;try{const r=await fetch('/api/status',{cache:'no-store',signal:AbortSignal.timeout(5000)});if(!r.ok)throw Error('HTTP '+r.status);state=await r.json();render()}catch(e){$('health').textContent='Немає зв’язку з TAP';$('warning').textContent='Дані не оновлено: '+e.message+'. Попередні показники можуть бути застарілими.'}finally{busy=false}}
$('filter').addEventListener('change',render);window.addEventListener('resize',()=>{if(state){lineChart('equity',state.view.curve.map(p=>state.startBalance+p.realized),money);renderDetail()}});poll();setInterval(poll,3000);
