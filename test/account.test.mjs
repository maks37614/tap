import test from 'node:test';
import assert from 'node:assert/strict';
import {accountState,applyAccount,accountSnapshot,entryGuard} from '../src/account.mjs';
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
