import {createReadStream,readFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createGunzip} from 'node:zlib';
import {createInterface} from 'node:readline';
import {frames,validRules} from './core.mjs';
import {historicalRow,parseKline,historicalEligibility,historicalLevels,mergeHistorical,historicalDiagnostics} from './historical-lib.mjs';
import {makeReplay} from './replay-lib.mjs';
const manifest=process.argv[2];
if(!manifest)throw Error('Usage: npm run backtest -- manifest.json');
const m=JSON.parse(readFileSync(manifest,'utf8')),base=dirname(resolve(manifest));
const start=Date.parse(m.start),end=Date.parse(m.end),symbol=m.symbol;
if(!/^[A-Z0-9]+USDT$/.test(symbol??'')||!Number.isFinite(start)||!Number.isFinite(end)||start>=end||end-start>31*86400000||!m.start.endsWith('Z')||!m.end.endsWith('Z'))throw Error('Specify a USDT symbol and explicit UTC period up to 31 days');
const constrained=validRules(m.rules)&&typeof m.mark==='string';
if(!constrained&&m.allowUnverifiedRules!==true)throw Error('Provide dated historical rules and mark CSV, or explicitly set allowUnverifiedRules:true for a reduced-fidelity research run');
async function* lines(path){
 const input=createReadStream(resolve(base,path));
 const stream=path.endsWith('.gz')?input.pipe(createGunzip()):input;
 if(stream!==input)input.on('error',e=>stream.destroy(e));
 try{for await(const line of createInterface({input:stream,crlfDelay:Infinity}))if(line.trim())yield line.trim()}finally{input.destroy();stream.destroy()}
}
async function candles(path,step){
 if(typeof path!=='string')throw Error('Missing candle CSV path');
 const rows=[];let first=true;
 for await(const line of lines(path)){if(first&&/^(open_time|open time|Open time|timestamp),/i.test(line)){first=false;continue}first=false;const row=parseKline(line,step);if(rows.length&&row.t<=rows.at(-1).t)throw Error('Klines must be chronological without duplicates');rows.push(row)}
 if(!rows.length)throw Error('Empty candle history: '+path);
 return rows;
}
const minute=await candles(m.minute,60000),history={};
for(const [tf,step] of Object.entries(frames))history[tf]=await candles(m.candles?.[tf],step*60000);
const marks=constrained?await candles(m.mark,60000):[];
const source={book:{rows:0,first:null,last:null,gaps:0},trade:{rows:0,first:null,last:null,gaps:0}};
async function* events(paths,kind){
 if(typeof paths==='string')paths=[paths];if(!Array.isArray(paths)||!paths.length)throw Error('Missing '+kind+' CSV paths');
 let last=-Infinity;
 for(const path of paths){
  let header=null;
  for await(const line of lines(path)){
   if(!header){header=line.split(',');continue}
   const e=historicalRow(header,line,symbol,kind);
   if(e.local<last)throw Error('Non-monotonic '+kind+' receive timestamps');last=e.local;
   if(e.at<start||e.at>=end)continue;
   const s=source[kind];s.rows++;s.first??=e.at;s.last=e.at;
   yield e;
  }
 }
}
const variants=[{name:'baseline',entryTiming:'reaction',adaptiveProfit:false},{name:'impulse',entryTiming:'impulse',adaptiveProfit:false},{name:'adaptive_profit',entryTiming:'reaction',adaptiveProfit:true}];
const runs=variants.map(({name,...options})=>{
 const diagnostics=historicalDiagnostics();
 const stats={signals:0,entries:0,closed:0,wins:0,net:0,fees:0,positive:0,negative:0,exits:{},rejections:{}};
 const replay=makeReplay(e=>{
  diagnostics.event(e);
  if(e.type==='signal')stats.signals++;
  if(e.type==='entry')stats.entries++;
  if(e.type==='closed'){stats.closed++;stats.wins+=Number(e.net>0);stats.net+=e.net;stats.fees+=e.fees;stats.positive+=Math.max(0,e.net);stats.negative+=Math.max(0,-e.net);stats.exits[e.reason]=(stats.exits[e.reason]??0)+1}
  if(e.type==='order_rejected')stats.rejections[e.reason]=(stats.rejections[e.reason]??0)+1;
 },{mode:'paper',...options});
 return {name,replay,stats,diagnostics};
});
let seq=0;const key='binance:'+symbol;
function put(kind,at,extra={}){const e={kind,at,seq:++seq,...extra};for(const r of runs)r.replay.apply(e)}
put('start',start,{schema:1,metadata:{config:{marketFilter:true,exchangeRules:constrained,notional:100,feeBps:6,impactBps:3,latency:150},risk:{startBalance:1000,maxPositions:3,dailyLossPct:2,drawdownPct:5}}});
put('seed',start,{key});
let lastSecond=-1,tradeGapPending=false,tradeGapEpisodes=0,gapReasons=Object.create(null),lastMinute=-1,lastLevel=-1,lastBook=null,lastAt=start,eligibleMinutes=0,checkedMinutes=0,tradeGaps=0,bookGaps=0,eventsSeen=0;
for await(const e of mergeHistorical(events(m.books,'book'),events(m.trades,'trade'))){
 const bucket=Math.floor(e.at/60000),levelBucket=Math.floor(e.at/900000);
 if(bucket!==lastMinute){const gate=historicalEligibility(minute,e.at,constrained?m.rules:null,marks);put('eligibility',e.at,{key,eligibility:gate});lastMinute=bucket;checkedMinutes++;eligibleMinutes+=Number(gate.allowed)}
 if(levelBucket!==lastLevel){put('levels',e.at,{key,levels:historicalLevels(history,e.at)});lastLevel=levelBucket}
 if(e.kind==='book'){
   if(lastBook!==null&&e.at-lastBook>2500){bookGaps++;gapReasons.historical_book_gap=(gapReasons.historical_book_gap??0)+1;tradeGapPending=false;put('reset',e.at,{key,reason:'historical_book_gap'})}
   lastBook=e.at;put('book',e.at,{key,book:e.book});
 }else if(e.kind==='trade'){tradeGapPending=false;put('trade',e.at,{key,trade:e.trade})}
 else {gapReasons[e.reason]=(gapReasons[e.reason]??0)+1;source[e.kind==='reset'?'book':'trade'].gaps++;if(e.kind==='reset'){bookGaps++;lastBook=null;tradeGapPending=false;put(e.kind,e.at,{key,reason:e.reason})}else{tradeGaps++;if(!tradeGapPending){tradeGapPending=true;tradeGapEpisodes++;put(e.kind,e.at,{key,reason:e.reason})}}}
 const second=Math.floor(e.at/1000);if(second!==lastSecond){lastSecond=second;for(const r of runs)r.diagnostics.sample(r.replay.readiness(key,e.at))}
 lastAt=e.at;eventsSeen++;
}
if(!source.book.rows||!source.trade.rows)throw Error('Both real book and trade datasets must overlap test period');
put('reset',end,{key,reason:'historical_sample_end'});put('end',end,{reason:'shutdown'});
const results=runs.map(({name,stats,replay,diagnostics})=>({name,...stats,diagnostics:diagnostics.snapshot(),winRate:stats.closed?stats.wins/stats.closed:null,profitFactor:stats.negative?stats.positive/stats.negative:null,replay:replay.summary()}));
console.log(JSON.stringify({symbol,start:m.start,end:m.end,source,eventsSeen,checkedMinutes,eligibleMinutes,bookGaps,tradeGaps,tradeGapEpisodes,gapReasons,lastAt,exchangeRules:constrained,results,warning:'One-symbol historical research, not full universe coverage. Reconstructed change-only depth trimmed to 20 levels; not identical to live partial-depth cadence. Receive timestamps are vendor observations, ties across sources trade first. Volume is a closed-minute 24h proxy; historical rules must be verified by operator. Missing intervals, unmatched exposures and data-source differences limit PnL interpretation. No real exchange fills.'},null,2));
if(results.some(r=>r.replay.unmatchedEntries.length)||source.book.first-start>2500||end-source.book.last>2500||source.trade.first-start>1500||end-source.trade.last>1500)process.exitCode=2;
