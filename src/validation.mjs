// Select only on training data. The holdout is never used to choose a candidate.
export function selectTraining(rows,minClosed=30){
  const eligible=rows.filter(r=>r.complete&&r.unmatchedEntries.length===0&&r.closed>=minClosed&&Number.isFinite(r.net)&&r.net>0);
  return eligible.sort((a,b)=>b.net-a.net||a.drawdown-b.drawdown||a.minQuality-b.minQuality||Number(a.adaptiveReaction)-Number(b.adaptiveReaction))[0]??null;
}
export function separatePeriods(training,holdout){
  return Number.isFinite(training.firstAt)&&Number.isFinite(training.lastAt)&&Number.isFinite(holdout.firstAt)&&Number.isFinite(holdout.lastAt)&&training.lastAt<holdout.firstAt&&training.firstAt<=training.lastAt&&holdout.firstAt<=holdout.lastAt;
}
