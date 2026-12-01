import test from 'node:test';
import assert from 'node:assert/strict';
import {historicalRow,parseKline,historicalEligibility,historicalLevels,mergeHistorical,historicalDiagnostics} from '../src/historical-lib.mjs';
const minute=60000,at=Date.UTC(2025,0,1);
test('historical eligibility uses only 1440 consecutive closed minutes and six-minute AV',()=>{
 const rows=Array.from({length:1440},(_,i)=>({t:at-(1440-i)*minute,usd:100000}));
 rows.push({t:at,usd:1e12});
 const e=historicalEligibility(rows,at+100);
 assert.equal(e.allowed,true);assert.equal(e.quoteVolume,144000000);assert.equal(e.av1m,100000);
 assert.equal(historicalEligibility(rows.filter((_,i)=>i!==3),at).reason,'historical_volume_unknown');
 const less=rows.map((r,i)=>i===1439?{...r,usd:99999}:r);
 assert.equal(historicalEligibility(less,at).reason,'av_below_floor');
});
test('historical data uses receive time and aggressor side, rejects wrong symbol and stale packets',()=>{
 const header='exchange,symbol,timestamp,local_timestamp,id,side,price,amount'.split(',');
 const line=['binance-futures','BTCUSDT',at*1000,(at+31)*1000+2,'1','sell','100','2'].join(',');
 const e=historicalRow(header,line,'BTCUSDT','trade');assert.equal(e.at,at+31);assert.equal(e.trade.exchangeAt,at);assert.equal(e.trade.side,'SELL');
 assert.throws(()=>historicalRow(header,line,'ETHUSDT','trade'));
 const stale=line.replace(String((at+31)*1000+2),String((at+3000)*1000));
 assert.equal(historicalRow(header,stale,'BTCUSDT','trade').kind,'trade_gap');
});
test('historical snapshots retain exactly twenty observed levels without generating prices',()=>{
 const h=['exchange','symbol','timestamp','local_timestamp'],v=['binance-futures','BTCUSDT',at*1000,at*1000];
 for(let i=0;i<25;i++)for(const [side,p] of [['asks',101+i],['bids',99-i]]){h.push(side+'['+i+'].price',side+'['+i+'].amount');v.push(p,1)}
 const e=historicalRow(h,v.join(','),'BTCUSDT','book');
 assert.equal(e.book.bids.length,20);assert.equal(e.book.asks.length,20);assert.equal(e.book.bids.at(-1)[0],80);
});
test('merge retains microsecond chronology with explicit trade-first exact ties',async()=>{
 async function* rows(a){yield* a}
 const out=[];for await(const e of mergeHistorical(rows([{local:2,kind:'book'},{local:3,kind:'book'}]),rows([{local:1,kind:'trade'},{local:2,kind:'trade'}])))out.push(e.kind+e.local);
 assert.equal(out.join(','),'trade1,trade2,book2,book3');
});
test('klines reject invalid intervals and levels ignore unclosed future confirmation',()=>{
 assert.equal(parseKline([at,100,102,99,101,5,at+59999,500].join(','),60000).usd,500);
 assert.throws(()=>parseKline([at+1,100,102,99,101,5,at+59999,500].join(','),60000));
 const rows=[102,101,98,100,101,103].map((p,i)=>({t:at+i*3600000,l:p,h:p+1,c:p+.5,o:p+.5}));
 assert.equal(historicalLevels({'1h':rows},at+5*3600000).length,0);
 assert.ok(historicalLevels({'1h':rows},at+6*3600000).some(l=>l.p===98));
});

test('diagnostics distinguish contacts, terminal outcomes, final blockers and repeated evaluations',()=>{
 const d=historicalDiagnostics(),level={tf:'4h'};
 d.event({type:'levels',levels:[level]});d.event({type:'levels',levels:[]});
 d.event({type:'contact',id:'a',level});d.event({type:'contact',id:'b',level});
 d.event({type:'contact_outcome',id:'a',level,entryEvaluations:20,rejectionCounts:{reaction_price:20,insufficient_net_room:19},lastRejectionReasons:['reaction_price']});
 d.event({type:'contact_aborted',id:'b',level,reason:'historical_stale_trade',entryEvaluations:0});
 d.sample({marketAllowed:true,flowWarming:true});d.sample({marketAllowed:true,ready:true,withLevels:true});
 const x=d.snapshot();assert.equal(x.counts.contact,2);assert.equal(x.byTf['4h'].aborted,1);assert.equal(x.levelSnapshots.empty,1);assert.equal(x.evaluations,20);assert.equal(x.withoutEvaluation,1);assert.equal(x.blockedContacts.reaction_price,1);assert.equal(x.rejectionEvaluations.reaction_price,20);assert.equal(x.finalBlockers.insufficient_net_room,undefined);assert.equal(x.coverage.ready,1);assert.equal(x.coverage.flowWarming,1);
});
