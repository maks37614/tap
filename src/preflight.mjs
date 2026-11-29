import {get} from './exchanges.mjs';
import {createBinancePool} from './binance-pool.mjs';
import {binanceRules} from './core.mjs';

const symbol='BTCUSDT';
const started=Date.now(),time=await get('binance','/fapi/v1/time'),finished=Date.now();
const offset=time.serverTime-(started+finished)/2;
if(!Number.isFinite(offset)||Math.abs(offset)>1000)throw Error('Binance/server clock offset exceeds 1000ms or is unknown; check NTP');
const info=await get('binance','/fapi/v1/exchangeInfo');
const contract=info.symbols.find(x=>x.symbol===symbol&&x.status==='TRADING'&&x.contractType==='PERPETUAL'&&x.quoteAsset==='USDT');
const rules=binanceRules(contract);
if(!rules)throw Error('Sample symbol execution filters unavailable');
const mark=await get('binance','/fapi/v1/premiumIndex?symbol='+symbol);
if(!Number.isFinite(+mark.markPrice)||+mark.markPrice<=0||!Number.isFinite(+mark.time)||Math.abs(Date.now()-+mark.time)>120000)throw Error('Sample mark missing/stale');
let depth=0,trades=0,lastDepth=null,lastTrade=null,disconnects=0;
const pool=createBinancePool(e=>{if(e.type==='feed_disconnect')disconnects++});
try{
  pool.add(symbol,{reset(){depth=0;trades=0;lastDepth=null;lastTrade=null},onBook(b,at){depth++;lastDepth=at},onTrade(t,at){trades++;lastTrade=at}});
  const deadline=Date.now()+20000;
  while(Date.now()<deadline&&(depth<2||trades<2||Date.now()-lastDepth>1000||Date.now()-lastTrade>1500))await new Promise(r=>setTimeout(r,100));
  const ok=depth>=2&&trades>=2&&Date.now()-lastDepth<=1000&&Date.now()-lastTrade<=1500;
  console.log(JSON.stringify({ok,symbol,rest:{clockOffsetMs:offset,roundTripMs:finished-started,rules,markPrice:+mark.markPrice},ws:{depth,trades,disconnects,...pool.stats()},scope:'One public sample symbol only; not a full market or profitability test.'},null,2));
  if(!ok)process.exitCode=1;
}finally{pool.close()}
