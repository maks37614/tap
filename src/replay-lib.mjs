import {Hunter} from './core.mjs';
import {accountState,applyAccount,accountSnapshot,entryGuard,markExposure,observeEquity,sizingBudget} from './account.mjs';
// Counterfactual replay on normalized received events, starting a separate account.
export function makeReplay(emit,options={}){
  const hunters=new Map(),account=accountState();
  let config,risk,seq=0,started=false,ended=false,reason=null,id=0,firstAt=null,lastAt=0,rows=0;
  const mode=options.mode??'observe';
  if(!['observe','paper'].includes(mode))throw Error('Invalid replay mode');
  function onEvent(e){applyAccount(account,e);if(e.type==='closed')observeEquity(account,risk,e.at);emit(e)}
  function apply(e){
    if(!e||e.seq!==seq+1||!Number.isFinite(e.at)||e.at<lastAt||ended)throw Error('Invalid tape sequence/time or trailing rows');
    seq=e.seq;lastAt=e.at;rows++;
    if(!started){
      if(e.kind!=='start'||e.schema!==1)throw Error('Unsupported or missing tape header');
      started=true;firstAt=e.at;
      config={maxTradePrints:16384,adaptiveProfit:false,exchangeRules:false,efficiencyExit:false,corridorResearch:false,opposingWallGuard:false,entryTiming:'reaction',standaloneResearch:false,contextualReaction:false,freshLevelsOnly:false,matchedAbsorptionOnly:false,dynamicSizing:false,minNotional:10,stopBufferScale:1,maxEstimatedStopLossPct:0,profitProtection:false,adaptiveReaction:false,minQuality:0,notional:100,feeBps:6,impactBps:3,latency:150,...e.metadata?.config,...options,mode,record:undefined,idFactory:()=>String(++id)};
      for(const k of ['notional','feeBps','impactBps','latency'])if(!Number.isFinite(config[k])||config[k]<0||k==='notional'&&config[k]===0)throw Error('Invalid replay '+k);
      if(!Number.isFinite(config.stopBufferScale)||config.stopBufferScale<.5||config.stopBufferScale>2||!Number.isFinite(config.maxEstimatedStopLossPct)||config.maxEstimatedStopLossPct<0||config.maxEstimatedStopLossPct>5)throw Error('Invalid replay stop settings');
      if(!Number.isFinite(config.minQuality)||config.minQuality<0||config.minQuality>100)throw Error('Invalid replay minQuality');
      risk={positionRiskPct:.25,openRiskGuard:false,maxPortfolioStopPct:0,startBalance:1000,maxPositions:3,dailyLossPct:2,drawdownPct:5,...e.metadata?.risk,...options.risk,feeBps:config.feeBps,impactBps:config.impactBps};
      for(const k of ['startBalance','maxPositions','dailyLossPct','drawdownPct'])if(!Number.isFinite(risk[k])||risk[k]<=0)throw Error('Invalid replay risk '+k);
      if(typeof risk.openRiskGuard!=='boolean'||!Number.isFinite(risk.maxPortfolioStopPct)||risk.maxPortfolioStopPct<0||risk.maxPortfolioStopPct>100)throw Error('Invalid portfolio risk settings');
      if(!Number.isSafeInteger(config.maxTradePrints)||config.maxTradePrints<1024||config.maxTradePrints>65536)throw Error('Invalid trade buffer capacity');
      if(typeof config.adaptiveProfit!=='boolean')throw Error('Invalid adaptiveProfit');
      if(typeof config.exchangeRules!=='boolean')throw Error('Invalid exchangeRules');
      if(typeof config.efficiencyExit!=='boolean')throw Error('Invalid efficiency exit setting');
      if(typeof config.corridorResearch!=='boolean')throw Error('Invalid corridor research setting');
      if(typeof config.opposingWallGuard!=='boolean')throw Error('Invalid opposing wall guard');
      if(!['reaction','impulse'].includes(config.entryTiming))throw Error('Invalid replay entryTiming');
      if(typeof config.standaloneResearch!=='boolean')throw Error('Invalid standalone research setting');
      if(typeof config.contextualReaction!=='boolean')throw Error('Invalid contextual reaction setting');
      if(typeof config.freshLevelsOnly!=='boolean'||typeof config.matchedAbsorptionOnly!=='boolean')throw Error('Invalid entry research settings');
      if(typeof config.dynamicSizing!=='boolean'||!Number.isFinite(config.minNotional)||config.minNotional<1||config.dynamicSizing&&config.minNotional>config.notional||!Number.isFinite(risk.positionRiskPct)||risk.positionRiskPct<.01||risk.positionRiskPct>5)throw Error('Invalid sizing settings');
      config.sizingBudget=now=>sizingBudget(account,risk,now);
      config.entryGuard=(key,notional,now,stopRisk)=>entryGuard(account,risk,key,notional,now,stopRisk);
      config.markExposure=(id,mark,now)=>{markExposure(account,id,mark,now);observeEquity(account,risk,now)};return;
    }
    if(e.kind==='end'){ended=true;reason=e.reason;return}
    if(e.kind==='seed'){
      if(typeof e.key!=='string')throw Error('Invalid seed');
      const old=hunters.get(e.key);if(old?.pos||old?.pending||old?.recovery||old?.exitStudies.size||old?.standalone.active.size)old.reset('reseed_with_exposure',e.at);
      const h=new Hunter(e.key,onEvent,config);
      h.used=new Set(e.used??[]);h.usedZones=e.usedZones??[];
      h.blocked=!!e.blocked||[...account.open.values()].some(p=>p.key===e.key);
      hunters.set(e.key,h);return;
    }
    const h=hunters.get(e.key);if(!h)throw Error('Missing symbol seed: '+e.key);
    switch(e.kind){
      case 'eligibility':h.setEligibility(e.eligibility,e.at);break;
      case 'levels':h.setLevels(e.levels,e.at);break;
      case 'reset':h.reset(e.reason,e.at);break;
      case 'trade_gap':h.invalidateTradeFlow(e.reason,e.at,false);break;
      case 'book':h.onBook(e.book,e.at);break;
      case 'trade':h.onTrade(e.trade,e.at);break;
      default:throw Error('Unknown tape kind: '+e.kind);
    }
  }
  return {apply,readiness(key,at=lastAt){const h=hunters.get(key);if(!h)return null;return {marketAllowed:h.marketAllowed(at),flowWarming:!h.flowReady(at),bookFresh:!!h.freshBook(at),tradeFresh:!!h.lastTrade&&at>=h.lastTrade.at&&at-h.lastTrade.at<=1500&&Math.abs(at-h.lastTrade.exchangeAt)<=2500,ready:!!h.fresh(at)&&!h.blocked&&h.marketAllowed(at),baselineReady:h.baseline.length>=10&&h.baselineMedian>0,withLevels:h.levels.length>0}},summary(){
    const open=[...account.open].map(([id,p])=>({id,...p}));
    return {rows,firstAt,lastAt,ended,reason,complete:ended&&reason==='shutdown',mode,symbols:hunters.size,openContacts:[...hunters.values()].reduce((n,h)=>n+h.contacts.size,0),openExitStudies:[...hunters.values()].reduce((n,h)=>n+h.exitStudies.size,0),openStandaloneStudies:[...hunters.values()].reduce((n,h)=>n+h.standalone.active.size,0),
      risk:risk??null,account:mode==='paper'&&risk?accountSnapshot(account,risk,lastAt):null,unmatchedEntries:open,config:config?{maxTradePrints:config.maxTradePrints,adaptiveProfit:config.adaptiveProfit,exchangeRules:config.exchangeRules,efficiencyExit:config.efficiencyExit,corridorResearch:config.corridorResearch,opposingWallGuard:config.opposingWallGuard,entryTiming:config.entryTiming,standaloneResearch:config.standaloneResearch,contextualReaction:config.contextualReaction,freshLevelsOnly:config.freshLevelsOnly,matchedAbsorptionOnly:config.matchedAbsorptionOnly,marketFilter:config.marketFilter??false,dynamicSizing:config.dynamicSizing,minNotional:config.minNotional,stopBufferScale:config.stopBufferScale,maxEstimatedStopLossPct:config.maxEstimatedStopLossPct,profitProtection:config.profitProtection,adaptiveReaction:config.adaptiveReaction,minQuality:config.minQuality,notional:config.notional,feeBps:config.feeBps,impactBps:config.impactBps,latency:config.latency}:null};
  }};
}
