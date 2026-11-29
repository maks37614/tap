import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {makeReplay} from './replay-lib.mjs';
import {selectTraining,separatePeriods} from './validation.mjs';
const [trainFile,holdoutFile,minArg]=process.argv.slice(2);
const minClosed=Number(minArg??30);
if(!trainFile||!holdoutFile||!Number.isInteger(minClosed)||minClosed<1)throw Error('Usage: node src/validate.mjs train.ndjson later-holdout.ndjson [minClosed=30]');
const baseline={minQuality:0,adaptiveReaction:false};
const variants=[false,true].flatMap(adaptiveReaction=>[0,60,75,90].map(minQuality=>({minQuality,adaptiveReaction})));
async function run(file,variants){
 const runs=variants.map(options=>{
  const stats={closed:0,net:0,wins:0,signals:0,entries:0,positive:0,negative:0};
  const replay=makeReplay(e=>{
   if(e.type==='signal')stats.signals++;
   if(e.type==='entry')stats.entries++;
   if(e.type==='closed'){stats.closed++;stats.net+=e.net;stats.wins+=Number(e.net>0);stats.positive+=Math.max(0,e.net);stats.negative+=Math.max(0,-e.net)}
  },{...options,mode:'paper'});
  return {options,stats,replay};
 });
 for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
  if(line.trim())for(const x of runs)x.replay.apply(JSON.parse(line));
 }
 return runs.map(({options,stats:s,replay})=>{const r=replay.summary();return {...options,...s,...r,drawdown:r.account?.drawdown??null,winRate:s.closed?s.wins/s.closed:null,profitFactor:s.negative?s.positive/s.negative:null}});
}
const train=await run(trainFile,variants),selected=selectTraining(train,minClosed);
const trainBase=train[0];
const holdout=await run(holdoutFile,selected&&(selected.minQuality!==0||selected.adaptiveReaction)?[baseline,{minQuality:selected.minQuality,adaptiveReaction:selected.adaptiveReaction}]:[baseline]);
const sameSettings=(a,b)=>['notional','feeBps','impactBps','latency','profitProtection','stopBufferScale','maxEstimatedStopLossPct','dynamicSizing','minNotional','freshLevelsOnly','matchedAbsorptionOnly','marketFilter','contextualReaction','entryTiming','opposingWallGuard','efficiencyExit','exchangeRules','adaptiveProfit','maxTradePrints'].every(k=>a.config?.[k]===b.config?.[k])&&['startBalance','maxPositions','dailyLossPct','drawdownPct','openRiskGuard','maxPortfolioStopPct','positionRiskPct'].every(k=>a.risk?.[k]===b.risk?.[k]);
const validPeriods=separatePeriods(trainBase,holdout[0]),validSettings=sameSettings(trainBase,holdout[0]);
const complete=([...train,...holdout]).every(r=>r.complete&&r.unmatchedEntries.length===0);
const candidate=selected?holdout.at(-1):null;
const sufficient=!!candidate&&candidate.closed>=minClosed;
console.log(JSON.stringify({minClosed,validPeriods,validSettings,complete,train,selected:selected?{minQuality:selected.minQuality,adaptiveReaction:selected.adaptiveReaction}:null,holdout,sufficient,holdoutComparison:validPeriods&&validSettings&&complete&&sufficient?{netDifference:candidate.net-holdout[0].net,drawdownDifference:candidate.drawdown-holdout[0].drawdown}:null,warning:'One chronological holdout is limited evidence, not proof of profitability. The comparison does not deploy or change live settings. No conclusion when samples are insufficient, captures overlap, settings differ, or positions are unresolved.'},null,2));
if(!validPeriods||!validSettings||!complete||!sufficient)process.exitCode=2;
