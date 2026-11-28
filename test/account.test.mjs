import test from 'node:test';
import assert from 'node:assert/strict';
import {accountState,applyAccount,accountSnapshot,entryGuard,markExposure,observeEquity,sizingBudget} from '../src/account.mjs';
const c={startBalance:1000,maxPositions:2,dailyLossPct:2,drawdownPct:5,feeBps:6,impactBps:3};
const now=Date.UTC(2026,10,28);
const enter=(a,id,key,entryUsd=100)=>applyAccount(a,{type:'entry',key,position:{id,entryUsd}});
const close=(a,id,net,at=now)=>applyAccount(a,{type:'closed',id,net,at});
test('account shares position and balance limits across venues',()=>{
 const a=accountState();assert.equal(entryGuard(a,c,'binance:A',100,now),null);
 enter(a,'a','binance:A',600);
 assert.equal(entryGuard(a,c,'bybit:B',500,now),'insufficient_paper_balance');
 assert.equal(entryGuard(a,c,'binance:A',100,now),'duplicate_symbol_exposure');
 enter(a,'b','bybit:B',100);assert.equal(entryGuard(a,c,'binance:C',100,now),'max_positions');
 close(a,'b',3);assert.equal(accountSnapshot(a,c,now).cash,1003);
 assert.equal(entryGuard(a,c,'binance:C',100,now),null);
});
test('unresolved positions freeze new entries globally',()=>{
 const a=accountState();enter(a,'a','binance:A');
 applyAccount(a,{type:'unresolved',position:{id:'a'}});
 assert.equal(entryGuard(a,c,'bybit:B',100,now),'unresolved_account_exposure');
});
test('daily loss threshold and realized drawdown survive closed ledger replay',()=>{
 const a=accountState();enter(a,'a','x');close(a,'a',-21);
 assert.equal(entryGuard(a,c,'y',100,now),'daily_realized_loss_limit');
 assert.equal(entryGuard(a,c,'y',100,now+86400000),null);
 enter(a,'b','x');close(a,'b',-35,now+86400000);
 assert.equal(entryGuard(a,c,'y',100,now+2*86400000),'realized_drawdown_limit');
 close(a,'b',-35,now+86400000);assert.equal(a.realized,-56);
});
test('malformed close cannot add paper cash',()=>{
 const a=accountState();close(a,'unknown',1000);assert.equal(a.realized,0);
 assert.equal(entryGuard(a,c,'x',100,now),'account_invalid');
});

test('fresh open losses affect optional daily guard; unknown marks never imply zero',()=>{
 const a=accountState(),cfg={...c,openRiskGuard:true};
 enter(a,'a','x');
 assert.equal(accountSnapshot(a,cfg,now).exposure.equity,null);
 assert.equal(entryGuard(a,cfg,'y',100,now),'open_mark_unavailable');
 markExposure(a,'a',{netUsd:-21},now);observeEquity(a,cfg,now);
 assert.equal(accountSnapshot(a,cfg,now).exposure.equity,979);
 assert.equal(entryGuard(a,cfg,'y',100,now),'daily_loss_with_open_exposure');
 assert.equal(entryGuard(a,cfg,'y',100,now+1001),'open_mark_unavailable');
 assert.equal(entryGuard(a,cfg,'y',100,now-1),'open_mark_unavailable');
 assert.equal(entryGuard(a,c,'y',100,now),null);
});
test('marked drawdown uses peak equity and never credits open gains as spendable cash',()=>{
 const a=accountState(),cfg={...c,openRiskGuard:true};
 enter(a,'a','x',600);
 markExposure(a,'a',{netUsd:100},now);observeEquity(a,cfg,now);
 assert.equal(accountSnapshot(a,cfg,now).exposure.peakMarkedEquity,1100);
 assert.equal(entryGuard(a,cfg,'y',500,now),'insufficient_paper_balance');
 markExposure(a,'a',{netUsd:10},now+100);observeEquity(a,cfg,now+100);
 assert.equal(accountSnapshot(a,cfg,now+100).exposure.markedDrawdown,90);
 assert.equal(entryGuard(a,cfg,'y',100,now+100),'marked_drawdown_limit');
});
test('portfolio stop budget denies unknown estimates and aggregates candidate risk',()=>{
 const a=accountState(),cfg={...c,maxPortfolioStopPct:1};
 const stopRisk={available:true,estimatedLossUsd:6};
 applyAccount(a,{type:'entry',key:'x',position:{id:'a',entryUsd:100,stopRisk}});
 assert.equal(entryGuard(a,cfg,'y',100,now,null),'portfolio_stop_risk_unknown');
 assert.equal(entryGuard(a,cfg,'y',100,now,stopRisk),'portfolio_stop_budget');
 assert.equal(entryGuard(a,cfg,'y',100,now,{available:true,estimatedLossUsd:4}),null);
 close(a,'a',0);
 assert.equal(entryGuard(a,cfg,'y',100,now,stopRisk),null);
});
test('partial exits and unresolved events invalidate stale liquidation marks',()=>{
 const a=accountState();enter(a,'a','x');markExposure(a,'a',{netUsd:2},now);
 applyAccount(a,{type:'exit_fill',id:'a'});
 assert.equal(accountSnapshot(a,c,now).exposure.openNet,null);
 markExposure(a,'a',{netUsd:1},now);applyAccount(a,{type:'unresolved',position:{id:'a'}});
 assert.equal(accountSnapshot(a,c,now).exposure.unknown,1);
 close(a,'a',1);observeEquity(a,c,now);
 assert.equal(accountSnapshot(a,c,now).exposure.equity,1001);
});

test('sizing budget excludes open gains and honors remaining portfolio risk',()=>{
 const a=accountState(),cfg={...c,positionRiskPct:.5,maxPortfolioStopPct:1};
 assert.equal(sizingBudget(a,cfg,now).lossUsd,5);
 applyAccount(a,{type:'entry',key:'x',position:{id:'a',entryUsd:100,stopRisk:{available:true,estimatedLossUsd:8}}});
 assert.equal(sizingBudget(a,cfg,now),null);
 markExposure(a,'a',{netUsd:100},now);
 assert.equal(sizingBudget(a,cfg,now).capital,1000);
 assert.equal(sizingBudget(a,cfg,now).lossUsd,2);
 markExposure(a,'a',{netUsd:-21},now);
 assert.equal(sizingBudget(a,cfg,now).lossUsd,0);
 assert.equal(sizingBudget(a,cfg,now+1001),null);
});
