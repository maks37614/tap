import test from 'node:test';
import assert from 'node:assert/strict';
import {diskDecision} from '../src/storage.mjs';
import {selectTraining,separatePeriods} from '../src/validation.mjs';
const limits={minFreeBytes:100,maxAuditBytes:500,maxTapeBytes:1000};
test('storage policy distinguishes full tape budget from unsafe journal growth',()=>{
 const a=diskDecision({freeBytes:500,auditBytes:20,tapeBytes:1000},limits);
 assert.equal(a.tapeBlocked,true);assert.equal(a.researchBlocked,false);
 const b=diskDecision({freeBytes:99,auditBytes:20,tapeBytes:0},limits);
 assert.equal(b.reason,'disk_free_low');assert.equal(b.researchBlocked,true);
 assert.equal(diskDecision({freeBytes:500,auditBytes:500,tapeBytes:0},limits).reason,'audit_budget_reached');
 assert.equal(diskDecision({freeBytes:NaN,auditBytes:0,tapeBytes:0},limits).reason,'disk_unknown');
 assert.equal(diskDecision({freeBytes:500,auditBytes:0,tapeBytes:700},limits).tapeRemaining,300);
});
test('training selection excludes incomplete, unresolved and insufficient samples',()=>{
 const row={complete:true,unmatchedEntries:[],closed:30,net:10,drawdown:3,minQuality:60,adaptiveReaction:false};
 const selected=selectTraining([row,{...row,net:100,closed:29},{...row,net:1000,complete:false},{...row,net:200,unmatchedEntries:['x']}],30);
 assert.equal(selected.minQuality,60);assert.equal(selected.net,10);
 assert.equal(selectTraining([{...row,net:-1}],30),null);
});
test('holdout must occur strictly after training',()=>{
 assert.equal(separatePeriods({firstAt:1,lastAt:10},{firstAt:11,lastAt:20}),true);
 assert.equal(separatePeriods({firstAt:1,lastAt:10},{firstAt:10,lastAt:20}),false);
 assert.equal(separatePeriods({firstAt:1,lastAt:10},{firstAt:0,lastAt:5}),false);
});
