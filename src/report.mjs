import {qualityStats} from './quality-stats.mjs';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
const quality=qualityStats();
const standalone=Object.create(null),standaloneSeen=new Set();
const exactWalls={drainAlerts:Object.create(null),refillToImpulse:{observedRefill:0,followedByImpulse:0,latencySumMs:0,meanLatencyMs:null},studies:0,missingEvidence:0,states:Object.create(null),transitions:Object.create(null),horizons:Object.create(null)};
function wallOutcome(e){
  if(e.source!=='wall'||e.type!=='standalone_outcome')return;
  const w=e.wallEvidence;
  if(w?.version!=='exact_wall_v1'){exactWalls.missingEvidence++;return}
  exactWalls.studies++;
  const alert=e.drainAlert;
  if(['accelerating_drain','refill_weakening','low_visible_reserve'].includes(alert?.state)){
    const g=exactWalls.drainAlerts[alert.state]??={studies:0,breach:0,reaction:0,neitherObserved:0,latencyCount:0,latencySumMs:0};g.studies++;
    const after=e.afterDrain;if(after?.type==='breach'||after?.type==='reaction'){g[after.type]++;if(Number.isFinite(after.ms)&&after.ms>=0){g.latencyCount++;g.latencySumMs+=after.ms}}else g.neitherObserved++;
  }
  if(e.refillObserved){const g=exactWalls.refillToImpulse;g.observedRefill++;if(Number.isFinite(e.afterRefillImpulse?.ms)&&e.afterRefillImpulse.ms>=0){g.followedByImpulse++;g.latencySumMs+=e.afterRefillImpulse.ms;g.meanLatencyMs=g.latencySumMs/g.followedByImpulse}}
  const states=['insufficient','visible','outside_visible_depth','repeated_refill_proxy','trade_supported_depletion','unexplained_reduction'];
  const state=states.includes(w.state)?w.state:'unknown';
  exactWalls.states[state]=(exactWalls.states[state]??0)+1;
  for(const k of states)if(Number.isSafeInteger(w.transitions?.[k])&&w.transitions[k]>0)exactWalls.transitions[k]=(exactWalls.transitions[k]??0)+1;
  for(const ms of [1000,3000,5000,10000]){
    const h=exactWalls.horizons[ms]??={observed:0,missing:0,states:Object.create(null)};
    const x=e.wallSamples?.[ms];
    if(x?.version!=='exact_wall_v1'){h.missing++;continue}
    const k=states.includes(x.state)?x.state:'unknown';h.observed++;h.states[k]=(h.states[k]??0)+1;
  }
}
function standaloneGroup(source){return standalone[source==='wall'?'wall':source==='round'?'round':'unknown']??={contacts:0,completed:0,aborted:0,firstReaction:0,firstBreach:0,neither:0,horizons:{}}}
function standaloneOutcome(e){if(!e.id||standaloneSeen.has(e.id))return;standaloneSeen.add(e.id);wallOutcome(e);const g=standaloneGroup(e.source);if(e.type==='standalone_aborted'){g.aborted++;return}g.completed++;if(e.firstEvent?.type==='reaction')g.firstReaction++;else if(e.firstEvent?.type==='breach')g.firstBreach++;else g.neither++;for(const ms of [1000,3000,5000,10000]){const h=g.horizons[ms]??={observed:0,missing:0,sumMove:0,sumPeak:0,sumWorst:0};const x=e.samples?.[ms];if(!x||![x.movePct,x.peakPct,x.worstPct].every(Number.isFinite)){h.missing++;continue}h.observed++;h.sumMove+=x.movePct;h.sumPeak+=x.peakPct;h.sumWorst+=x.worstPct}}

const levelCohorts=Object.create(null),levelSignals=new Set(),levelContacts=new Set();
function levelGroups(l){
  const tf=['5m','15m','1h','4h','1d','session'].includes(l?.tf)?l.tf:'unknown';
  const keys=['tf:'+tf];
  if(l?.session==='London'||l?.session==='NewYork')keys.push('session:'+l.session);
  if(typeof l?.round==='boolean')keys.push('round:'+l.round);
  if(typeof l?.confluence==='boolean')keys.push('confluence:'+l.confluence);
  if(['complete','partial','unknown'].includes(l?.historyCoverage))keys.push('history:'+l.historyCoverage);
  return keys.map(k=>levelCohorts[k]??={contacts:0,signals:0,entries:0,closed:0,wins:0,stops:0,net:0,fees:0,estimatedSamples:0,estimatedSum:0,stopCompareSamples:0,stopErrorSum:0});
}
const fromLevel=l=>({tf:l?.tf,session:l?.session,round:l?.round?.near,confluence:Array.isArray(l?.sources)?l.sources.length>1:undefined,historyCoverage:l?.historyReview?.coverage});
const corridorMotion={studies:0,aborted:0,partial:0,observedToHorizon:0,clearances:0,transitions:Object.create(null),byClearance:Object.create(null)},corridorSeen=new Set();
function corridorOutcome(e){
 const x=e.corridorMotion;if(!e.id||corridorSeen.has(e.id)||x?.version!=='corridor_motion_v1')return;
 corridorSeen.add(e.id);corridorMotion.studies++;
 if(x.aborted){corridorMotion.aborted++;return}
 if(x.coverage==='observed_to_horizon')corridorMotion.observedToHorizon++;else corridorMotion.partial++;
 for(const k of ['unknown','redistribution_proxy','trade_supported_clearance','unexplained_clearance','wall_reduction','new_obstacle','unchanged'])if(Number.isSafeInteger(x.transitions?.[k])&&x.transitions[k]>0)corridorMotion.transitions[k]=(corridorMotion.transitions[k]??0)+1;
 const state=x.firstClearance?.state;
 if(!['trade_supported_clearance','unexplained_clearance'].includes(state))return;
 corridorMotion.clearances++;const g=corridorMotion.byClearance[state]??={studies:0,favorable:0,adverse:0,neitherObserved:0,latencySumMs:0,latencyCount:0};
 g.studies++;const a=x.afterClearance;if(a?.type==='favorable'||a?.type==='adverse'){g[a.type]++;if(Number.isFinite(a.ms)&&a.ms>=0){g.latencySumMs+=a.ms;g.latencyCount++}}else g.neitherObserved++;
}
const byOpposingDepth=Object.create(null),opposingSignals=new Set();
function opposingGroup(evidence){
  const state=['observed_obstacle','unknown','no_observed_obstacle'].includes(evidence?.state)?evidence.state:'legacy_missing';
  return byOpposingDepth[state]??={signals:0,entries:0,closed:0,wins:0,net:0,fees:0};
}
const entryDiagnostics={contacts:0,completed:0,aborted:0,openAtEnd:0,signaled:0,completedWithoutSignal:0,completedWithoutEvaluation:0,unknownEvaluationCount:0,evaluations:0,blockedContactsByReason:Object.create(null),finalBlockers:Object.create(null),skippedBeforeContact:Object.create(null),orderRejectEvents:0,orderRejectedContacts:0};
const entryContactIds=new Set(),entryFinished=new Set(),entrySignaled=new Set(),entryRejected=new Set();
function entryOutcome(e){
 if(!e.id||entryFinished.has(e.id))return;
 entryFinished.add(e.id);
 if(e.type==='contact_aborted'){entryDiagnostics.aborted++;return}
 entryDiagnostics.completed++;
 if(Number.isSafeInteger(e.entryEvaluations)&&e.entryEvaluations>=0)entryDiagnostics.evaluations+=e.entryEvaluations;else entryDiagnostics.unknownEvaluationCount++;
 if(entrySignaled.has(e.id)||e.signaled===true)return;
 entryDiagnostics.completedWithoutSignal++;
 if(e.entryEvaluations===0)entryDiagnostics.completedWithoutEvaluation++;
 for(const [reason,n] of Object.entries(e.rejectionCounts??{}))if(Number.isFinite(n)&&n>0)entryDiagnostics.blockedContactsByReason[reason]=(entryDiagnostics.blockedContactsByReason[reason]??0)+1;
 if(Array.isArray(e.lastRejectionReasons))for(const reason of new Set(e.lastRejectionReasons))if(typeof reason==='string')entryDiagnostics.finalBlockers[reason]=(entryDiagnostics.finalBlockers[reason]??0)+1;
}
const exitLiquidity={observedClosed:0,legacyUnknown:0,missing:0,positionsWithWithheldDepth:0,positionsWithEmptyAttempts:0,emptyAttempts:0};
function recordExitLiquidity(e){
 const x=e.position?.exitLiquidityStats;
 if(!x){exitLiquidity.missing++;return}
 if(x.legacyUnknown)exitLiquidity.legacyUnknown++;
 else exitLiquidity.observedClosed++;
 if(Number.isFinite(x.withheldQty)&&x.withheldQty>0)exitLiquidity.positionsWithWithheldDepth++;
 if(Number.isSafeInteger(x.emptyAttempts)&&x.emptyAttempts>0){exitLiquidity.positionsWithEmptyAttempts++;exitLiquidity.emptyAttempts+=x.emptyAttempts}
}
const adaptiveProfitStats={observedClosed:0,armedClosed:0,positionsWithHeldFades:0,heldFadeEvaluations:0,floorExits:0,net:0,negativeNetFloorExits:0};
function recordAdaptiveProfit(e){
 const x=e.position?.adaptiveProfit;if(!x)return;
 adaptiveProfitStats.observedClosed++;adaptiveProfitStats.armedClosed+=Number(x.armed===true);
 if(Number.isSafeInteger(x.heldFades)&&x.heldFades>0){adaptiveProfitStats.positionsWithHeldFades++;adaptiveProfitStats.heldFadeEvaluations+=x.heldFades}
 if(e.reason==='adaptive_profit_floor'){adaptiveProfitStats.floorExits++;adaptiveProfitStats.negativeNetFloorExits+=Number(e.net<0)}
 adaptiveProfitStats.net+=e.net;
}
const exitExecution=Object.create(null);
function recordExitExecution(e){
 const x=e.position?.exitExecution,d=e.position?.exitDecision;
 const reason=e.reason??'unknown',g=exitExecution[reason]??={closed:0,missing:0,interrupted:0,comparable:0,partialFills:0,negativeDrift:0,netDeltaSumPct:0,firstFillSamples:0,firstFillSumMs:0,finalFillSamples:0,finalFillSumMs:0};
 g.closed++;if(!x||!d){g.missing++;return}
 if(x.interrupted){g.interrupted++;return}
 if(x.fillCount>1)g.partialFills++;
 if(Number.isFinite(x.decisionToFirstFillMs)&&x.decisionToFirstFillMs>=0){g.firstFillSamples++;g.firstFillSumMs+=x.decisionToFirstFillMs}
 if(Number.isFinite(x.decisionToFinalFillMs)&&x.decisionToFinalFillMs>=0){g.finalFillSamples++;g.finalFillSumMs+=x.decisionToFinalFillMs}
 if(x.comparable&&Number.isFinite(x.netDeltaPct)){g.comparable++;g.netDeltaSumPct+=x.netDeltaPct;g.negativeDrift+=Number(x.netDeltaPct<0)}
}
const byFlowEfficiency=Object.create(null),efficiencySignals=new Set();
const efficiencyStates=['adverse_effective','sustained_inefficiency','favorable_exhaustion','favorable_effective','insufficient','neutral'];
function efficiencyGroup(evidence){
 const state=efficiencyStates.includes(evidence?.state)?evidence.state:'legacy_missing';
 return byFlowEfficiency[state]??={signals:0,entries:0,closed:0,wins:0,net:0,fees:0,efficiencyExits:0,observedTransitions:{}};
}
const byImpulse=Object.create(null),impulseSignals=new Set();
const impulseGroup=state=>byImpulse[['accelerating','stalled','renewed_pressure','neutral','insufficient'].includes(state)?state:'unknown']??={signals:0,entries:0,closed:0,wins:0,net:0,fees:0,transitions:{accelerating:0,stalled:0,renewed_pressure:0}};
const orderRejections=Object.create(null),timing=Object.create(null),postExit=Object.create(null),studied=new Set();let postExitAborted=0;
function exitStudy(e){
  if(!e.id||studied.has(e.id))return;studied.add(e.id);
  const g=postExit[e.exitReason??'unknown']??={completed:0,horizons:Object.create(null)};g.completed++;
  for(const ms of [1000,3000,5000,10000,30000]){
    const h=g.horizons[ms]??={observed:0,missing:0,sumDeltaPct:0,better:0};const x=e.samples?.[ms];
    if(!Number.isFinite(x?.deltaPct)){h.missing++;continue}h.observed++;h.sumDeltaPct+=x.deltaPct;h.better+=Number(x.deltaPct>0);
  }
}
function duration(name,value){if(!Number.isFinite(value)||value<0)return;const t=timing[name]??={count:0,sum:0,max:0};t.count++;t.sum+=value;t.max=Math.max(t.max,value)}
const file=process.argv[2]??join(process.env.DATA_DIR??'./data','events.ndjson');
const counts={},open=new Map(),closed=new Set(),unresolved=new Set(),byVenue={},rejections={},byLevel={},byScenario={},byExit={},contacts=new Map(),signalsById=new Map();let net=0,gross=0,fees=0,wins=0,losses=0,positive=0,negative=0,bad=0,duplicates=0,completeContacts=0,abortedContacts=0;
for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
  if(!line.trim())continue;
  let e;try{e=JSON.parse(line)}catch{bad++;continue}
  if(!e||typeof e.type!=='string'){bad++;continue}
  quality.apply(e);
  counts[e.type]=(counts[e.type]??0)+1;
  if(e.type==='contact'&&e.id)entryContactIds.add(e.id);
  if(e.type==='level_skipped'){const reason=e.reason??'unknown';entryDiagnostics.skippedBeforeContact[reason]=(entryDiagnostics.skippedBeforeContact[reason]??0)+1}
  if(e.type==='contact'&&e.id&&!levelContacts.has(e.id)){levelContacts.add(e.id);for(const g of levelGroups(fromLevel(e.level)))g.contacts++}
  if(e.type==='contact'&&e.id){const tf=e.level?.tf??'unknown';contacts.set(e.id,tf);const g=byLevel[tf]??={contacts:0,signals:0,closed:0,net:0,outcomes:0};g.contacts++}
  if(e.type==='signal'){
    if(e.id)entrySignaled.add(e.id);
    if(e.id&&!levelSignals.has(e.id)){levelSignals.add(e.id);for(const g of levelGroups(fromLevel(e.level)))g.signals++}
    if(e.id&&!opposingSignals.has(e.id)){opposingSignals.add(e.id);opposingGroup(e.evidence?.opposingDepth).signals++}
    if(e.id&&!efficiencySignals.has(e.id)){efficiencySignals.add(e.id);efficiencyGroup(e.evidence?.flowEfficiency).signals++}
    if(e.id&&!impulseSignals.has(e.id)){impulseSignals.add(e.id);impulseGroup(e.evidence?.impulse?.state).signals++}
    if(contacts.has(e.id))byLevel[contacts.get(e.id)].signals++;
    if(e.id&&!signalsById.has(e.id)){
      const scenario=e.evidence?.scenario??'unknown';signalsById.set(e.id,scenario);
      const g=byScenario[scenario]??={signals:0,entries:0,closed:0,wins:0,losses:0,net:0,positive:0,negative:0,fees:0,netExcursionSamples:0,peakNetPctSum:0,worstNetPctSum:0};
      g.signals++;
    }
  }
  if(e.type==='contact_outcome'){entryOutcome(e);corridorOutcome(e);completeContacts++;if(contacts.has(e.id))byLevel[contacts.get(e.id)].outcomes++;for(const [r,n] of Object.entries(e.rejectionCounts??{}))if(Number.isFinite(n))rejections[r]=(rejections[r]??0)+n}
  if(e.type==='contact_aborted'){entryOutcome(e);corridorOutcome(e);abortedContacts++}
  if(e.type==='standalone_contact')standaloneGroup(e.source).contacts++;
  if(e.type==='standalone_outcome'||e.type==='standalone_aborted')standaloneOutcome(e);
  if(e.type==='post_exit_outcome')exitStudy(e);
  if(e.type==='post_exit_aborted')postExitAborted++;
  if(e.type==='order_rejected'){entryDiagnostics.orderRejectEvents++;const id=e.id??e.order?.id;if(id)entryRejected.add(id);const reason=e.reason??'unknown';orderRejections[reason]=(orderRejections[reason]??0)+1}
  if(e.type==='entry'&&e.position?.id&&!open.has(e.position.id)&&!closed.has(e.position.id)){
    duration('contactToSignalMs',e.position.signalAt-e.position.contactAt);duration('signalToEntryMs',e.position.at-e.position.signalAt);duration('contactToEntryMs',e.position.at-e.position.contactAt);
    for(const g of levelGroups(e.position.levelContext??{tf:e.position.levelTf})){g.entries++;const x=e.position.stopRisk;if(x?.available&&Number.isFinite(x.estimatedLossPct)){g.estimatedSamples++;g.estimatedSum+=x.estimatedLossPct}}
    opposingGroup(e.position.signalOpposingDepth).entries++;efficiencyGroup(e.position.entryFlowEfficiency).entries++;
    open.set(e.position.id,{key:e.key,position:e.position});impulseGroup(e.position.entryImpulse).entries++;
    const scenario=e.position.scenario??signalsById.get(e.position.id)??'unknown';
    const g=byScenario[scenario]??={signals:0,entries:0,closed:0,wins:0,losses:0,net:0,positive:0,negative:0,fees:0,netExcursionSamples:0,peakNetPctSum:0,worstNetPctSum:0};g.entries++;
  }
  if(e.type==='unresolved'&&e.position?.id)unresolved.add(e.position.id);
  if(e.type==='closed'){
    if(!e.id||![e.net,e.gross,e.fees].every(Number.isFinite)){bad++;continue}
    if(closed.has(e.id)){duplicates++;continue}
    if(!open.has(e.id)){bad++;continue}
    const entry=open.get(e.id);recordExitExecution(e);recordExitLiquidity(e);recordAdaptiveProfit(e);
    for(const g of levelGroups(entry.position.levelContext??{tf:entry.position.levelTf})){g.closed++;g.wins+=Number(e.net>0);g.net+=e.net;g.fees+=e.fees;if(e.reason==='stop'){g.stops++;const x=entry.position.stopRisk;if(x?.available&&Number.isFinite(x.estimatedLossPct)&&entry.position.entryUsd>0){g.stopCompareSamples++;g.stopErrorSum+=-100*e.net/entry.position.entryUsd-x.estimatedLossPct}}}
    const og=opposingGroup(entry.position.signalOpposingDepth);og.closed++;og.wins+=Number(e.net>0);og.net+=e.net;og.fees+=e.fees;
    const fg=efficiencyGroup(entry.position.entryFlowEfficiency);fg.closed++;fg.wins+=Number(e.net>0);fg.net+=e.net;fg.fees+=e.fees;fg.efficiencyExits+=Number(e.reason==='flow_efficiency_fade');for(const k of efficiencyStates)if(Number.isSafeInteger(e.position?.flowEfficiencyTransitions?.[k])&&e.position.flowEfficiencyTransitions[k]>0)fg.observedTransitions[k]=(fg.observedTransitions[k]??0)+1;
    const ig=impulseGroup(entry.position.entryImpulse);ig.closed++;ig.net+=e.net;ig.fees+=e.fees;ig.wins+=Number(e.net>0);
    for(const k of Object.keys(ig.transitions)){const n=e.position?.impulseTransitions?.[k];if(Number.isSafeInteger(n)&&n>=0)ig.transitions[k]+=n}
    const scenario=e.position?.scenario??entry.position.scenario??signalsById.get(e.id)??'unknown';
    const gScenario=byScenario[scenario]??={signals:0,entries:0,closed:0,wins:0,losses:0,net:0,positive:0,negative:0,fees:0,netExcursionSamples:0,peakNetPctSum:0,worstNetPctSum:0};
    gScenario.closed++;gScenario.wins+=Number(e.net>0);gScenario.losses+=Number(e.net<0);gScenario.net+=e.net;gScenario.positive+=Math.max(0,e.net);gScenario.negative+=Math.max(0,-e.net);gScenario.fees+=e.fees;
    if(Number.isFinite(e.position?.peakNetPct)&&Number.isFinite(e.position?.worstNetPct)){gScenario.netExcursionSamples++;gScenario.peakNetPctSum+=e.position.peakNetPct;gScenario.worstNetPctSum+=e.position.worstNetPct}
    const exit=byExit[e.reason??'unknown']??={closed:0,net:0,wins:0};exit.closed++;exit.net+=e.net;exit.wins+=Number(e.net>0);
    closed.add(e.id);open.delete(e.id);unresolved.delete(e.id);
    net+=e.net;gross+=e.gross;fees+=e.fees;wins+=Number(e.net>0);losses+=Number(e.net<0);positive+=Math.max(0,e.net);negative+=Math.max(0,-e.net);
    if(contacts.has(e.id)){const g=byLevel[contacts.get(e.id)];g.closed++;g.net+=e.net}
    const v=e.key.split(':')[0],g=byVenue[v]??={closed:0,net:0,fees:0};g.closed++;g.net+=e.net;g.fees+=e.fees;
  }
}
for(const g of Object.values(byScenario)){g.winRate=g.closed?g.wins/g.closed:null;g.profitFactor=g.negative?g.positive/g.negative:null;g.avgPeakNetPct=g.netExcursionSamples?g.peakNetPctSum/g.netExcursionSamples:null;g.avgWorstNetPct=g.netExcursionSamples?g.worstNetPctSum/g.netExcursionSamples:null}
for(const g of Object.values(postExit))for(const h of Object.values(g.horizons)){h.meanDeltaPct=h.observed?h.sumDeltaPct/h.observed:null;h.betterRate=h.observed?h.better/h.observed:null;delete h.sumDeltaPct}
for(const g of Object.values(byOpposingDepth)){g.winRate=g.closed?g.wins/g.closed:null;g.avgNet=g.closed?g.net/g.closed:null}
for(const g of Object.values(byFlowEfficiency)){g.winRate=g.closed?g.wins/g.closed:null;g.avgNet=g.closed?g.net/g.closed:null}
for(const g of Object.values(byImpulse)){g.winRate=g.closed?g.wins/g.closed:null;g.avgNet=g.closed?g.net/g.closed:null}
for(const g of Object.values(levelCohorts)){g.winRate=g.closed?g.wins/g.closed:null;g.avgNet=g.closed?g.net/g.closed:null;g.meanEstimatedLossPct=g.estimatedSamples?g.estimatedSum/g.estimatedSamples:null;g.meanStopLossEstimationErrorPct=g.stopCompareSamples?g.stopErrorSum/g.stopCompareSamples:null;delete g.estimatedSum;delete g.stopErrorSum}
for(const g of Object.values(standalone))for(const h of Object.values(g.horizons)){h.meanMovePct=h.observed?h.sumMove/h.observed:null;h.meanPeakPct=h.observed?h.sumPeak/h.observed:null;h.meanWorstPct=h.observed?h.sumWorst/h.observed:null;delete h.sumMove;delete h.sumPeak;delete h.sumWorst}
for(const g of Object.values(exactWalls.drainAlerts))g.meanLatencyMs=g.latencyCount?g.latencySumMs/g.latencyCount:null;
for(const g of Object.values(corridorMotion.byClearance))g.meanLatencyMs=g.latencyCount?g.latencySumMs/g.latencyCount:null;
entryDiagnostics.contacts=entryContactIds.size;entryDiagnostics.openAtEnd=[...entryContactIds].filter(id=>!entryFinished.has(id)).length;entryDiagnostics.signaled=entrySignaled.size;entryDiagnostics.orderRejectedContacts=entryRejected.size;
for(const g of Object.values(exitExecution)){g.meanNetDeltaPct=g.comparable?g.netDeltaSumPct/g.comparable:null;g.meanFirstFillMs=g.firstFillSamples?g.firstFillSumMs/g.firstFillSamples:null;g.meanFinalFillMs=g.finalFillSamples?g.finalFillSumMs/g.finalFillSamples:null}
console.log(JSON.stringify({counts,adaptiveProfitStats,exitLiquidity,exitExecution,entryDiagnostics,byFlowEfficiency,corridorMotion,byOpposingDepth,standalone,exactWalls,levelCohorts,byImpulse,closed:closed.size,wins,losses,winRate:closed.size?wins/closed.size:null,gross,fees,net,profitFactor:negative?positive/negative:null,completeContacts,abortedContacts,rejectionEvaluations:rejections,orderRejections,postExit,postExitAborted,timing:Object.fromEntries(Object.entries(timing).map(([name,t])=>[name,{count:t.count,meanMs:t.sum/t.count,maxMs:t.max}])),byLevel,byScenario,byExit,byVenue,qualityBands:quality.snapshot(),unmatchedEntries:[...open].map(([id,x])=>({id,...x,feedInterrupted:unresolved.has(id)})),invalidRows:bad,duplicates,warning:'Closed trade PnL only; unmatched entries are not valued. This is simulated execution, not actual exchange fills.'},null,2));
