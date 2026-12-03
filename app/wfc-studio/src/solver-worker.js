import {spatialConnectivity} from './spatial-connectivity.js';
import {evaluateArchitecturalForm} from './architectural-rules.js';
import {branchRepetition} from './branch-repetition.js';
import {branchingTopology} from './branching-topology.js';
import {groundConnectivity} from './ground-connectivity.js';
import {assemblyDiversity} from './assembly-diversity.js';
import {recoveryConfig,failureExplanation,catalogueWarnings} from './solver-recovery.js';
import {WFCSolver} from './solver.js';
import {passesGroundSupport,stabilityEstimate} from './tower-analysis.js';
let animationSpeed=12,animationPaused=false;
const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,1000/animationSpeed));while(animationPaused)await new Promise(resolve=>setTimeout(resolve,50));};
function* collapseFrames(solver, budget) {
  const stride=Math.max(1,Math.ceil(solver.activeTotal/180));
  solver.deadline=Infinity;
  let remaining=budget;
  for(let frame=0;frame<240 && ["ready","running"].includes(solver.status);frame++){
    const started=performance.now();solver.deadline=started+remaining;
    for(let step=0;step<stride;step++)solver.advance();
    remaining-=performance.now()-started;
    yield solver.snapshot();
    if(remaining<=0)break;
  }
}
let engine=null;
self.onmessage=async event=>{
  const {type,config,seed,count,request,candidates,animate}=event.data;
  if(type==='animation-speed'){animationSpeed=Math.max(1,Math.min(60,event.data.speed));return;}
  if(type==='animation-pause'){animationPaused=event.data.paused===true;return;}
  if(type==='batch'){animationPaused=false;animationSpeed=event.data.animationSpeed||12;}
  try{
    if(type==='batch'){
      if(event.data.validOnly){
        const target=Math.max(1,Math.min(64,count||4)),seen=new Set(),maxAttempts=Math.max(60,target*30);let found=0,tried=0,rejected=0,duplicates=0,symmetric=0,topologyRejected=0,repetitionRejected=0,spatialRejected=0,mixRejected=0,formRejected=0,lastResult,lastSettings=config;
        while(found<target&&tried<maxAttempts){
          const attempt=tried++,attemptSeed=seed+attempt*104729;
          const settings={...recoveryConfig(config,Math.floor(attempt/4)),varietySeed:attemptSeed};lastSettings=settings;
          self.postMessage({type:'progress',request,index:found,count:target,seed:attemptSeed,retry:attempt>0});
          const solver=new WFCSolver(settings,attemptSeed),frames=animate?[...collapseFrames(solver,1500)]:[];
          let result=solver.solve(1500);lastResult=result;
          if(result.status==='unsatisfiable')break;
          if(result.status!=='solved'||!result.stats.placed){await new Promise(r=>setTimeout(r,0));continue;}
          if(settings.occasionalV2){const v2=result.chosen.reduce((n,t)=>n+(settings.modules.find(m=>m.id===result.variants[t].module)?.valency===2?1:0),0),available=settings.modules.some(m=>m.enabled&&m.weight>0&&m.valency===2);if(v2>Math.max(1,Math.floor(result.stats.placed*.2))||(available&&result.stats.total>=8&&v2<1)){mixRejected++;continue;}}
          if(settings.requireBaseContact&&!groundConnectivity(result,settings).valid){rejected++;await new Promise(r=>setTimeout(r,0));continue;}
          if(settings.requireGroundSupport&&!passesGroundSupport(stabilityEstimate(result,settings))){rejected++;await new Promise(r=>setTimeout(r,0));continue;}
          if(settings.spatialLinks&&!spatialConnectivity(result,settings).valid){spatialRejected++;await new Promise(r=>setTimeout(r,0));continue;}
          if(settings.branchingTower&&!branchingTopology(result,settings).valid){topologyRejected++;await new Promise(r=>setTimeout(r,0));continue;}
          if(settings.varyBranches&&!branchRepetition(result,settings).valid){repetitionRejected++;await new Promise(r=>setTimeout(r,0));continue;}
          const archForm=settings.faceMatch?evaluateArchitecturalForm(result,settings):null;
          if(archForm&&!archForm.valid&&tried<maxAttempts*0.65){formRejected++;await new Promise(r=>setTimeout(r,0));continue;}
          const diversity=assemblyDiversity(result,settings);
          if(event.data.unique&&seen.has(diversity.key)){duplicates++;continue;}
          if(event.data.unique&&diversity.symmetry>=(settings.maxSymmetry??.9)){symmetric++;continue;}
          seen.add(diversity.key);
          const topology=settings.branchingTower?branchingTopology(result,settings):null;
          const warnings=catalogueWarnings(settings),explanation='Accepted valid, distinct outcome after '+tried+' attempts. '+(archForm?'Base '+archForm.baseCount+'/'+(settings.grid.nx*settings.grid.nz)+' · '+archForm.emptyCount+' empty voxels · layers ['+archForm.layerCounts.join(' → ')+']. ':'')+(settings.capBoundary&&!settings.outerBoxOpen?'Closed exterior endpoints are capped; interior joins remain strict. ':'')+'Unused tiles remain in the library.'+(warnings.length?' '+warnings.join(' '):'')+(topology?' Upper network: '+topology.upperJunctions+' junctions, '+topology.lateralJoins+' sideways joins and a reconnecting loop.'+(settings.linkStems?' Middle links: '+topology.middleLinks+'; upper links: '+topology.topLinks+'.':''):'');
          result={...result,diagnostics:{attempts:tried,explanation,warnings,rulesPreserved:true,grounding:settings.requireBaseContact?groundConnectivity(result,settings):null,branching:topology,spatial:spatialConnectivity(result,settings),repetition:branchRepetition(result,settings),symmetry:diversity.symmetry}};
          for(const frame of frames){self.postMessage({type:'live',request,index:found,count:target,result:frame,retry:attempt>0});await pause();}
          self.postMessage({type:'outcome',request,index:found,result});found++;
          await new Promise(r=>setTimeout(r,0));
        }
        const message=found===target?found+' valid distinct outcomes generated from '+tried+' attempts; skipped '+rejected+' unsupported, '+duplicates+' repeated and '+symmetric+' highly symmetric candidates.'+(config.occasionalV2?' Skipped '+mixRejected+' candidates outside the occasional V2 mix.':'')+(config.spatialLinks?' Skipped '+spatialRejected+' candidates missing directional or layer links.':'')+(config.varyBranches?' Skipped '+repetitionRejected+' repeating upper zigzag stacks.':'')+(config.branchingTower?' Skipped '+topologyRejected+' candidates without upper split-and-reconnect paths.':''):lastResult?.status==='unsatisfiable'?failureExplanation(lastSettings,lastResult):'Found '+found+' valid distinct outcomes from '+tried+' attempts. No failed attempts were added. '+(topologyRejected?'The upper network needs two junctions and a loop spanning different heights. Enable compatible V3/V4 tiles above the base or adjust the height hierarchy.':'Try more tile options, lower the symmetry filter, or adjust ground support.');
        self.postMessage({type:'report',request,message});self.postMessage({type:'done',request,requested:target,message});return;
      }
      for(let i=0;i<count;i++){
        self.postMessage({type:'progress',request,index:i,count,seed:seed+i});
        const candidate=candidates?.[i];
        const settings=candidate?.config||config;
        const initialSeed=candidate?.seed??seed+i;
        const requiresSupport=settings.faceMatch && settings.requireGroundSupport;
        const evaluateSupport=result=>requiresSupport && result.status==='solved' &&
          !passesGroundSupport(stabilityEstimate(result,settings));
        const progress=(result,retry=false)=>self.postMessage({type:'live',request,index:i,count,result,retry});
        const attempts=[];
        const solver=new WFCSolver(recoveryConfig(settings,0),initialSeed);
        if(animate)for(const frame of collapseFrames(solver,3000)){
          progress(frame);
          await pause();
        }
        let result=solver.solve(3000);
        attempts.push({seed:initialSeed,status:result.status,placed:result.stats.placed});
        let rejected=evaluateSupport(result), sawRejected=rejected;
        const retries=requiresSupport?8:4;
        for(let retry=1;retry<=retries && (rejected || result.status==='limit');retry++){
          const retrySeed=initialSeed+count*retry;
          if(animate)self.postMessage({type:'progress',request,index:i,count,seed:retrySeed,retry:true});
          const retrySolver=new WFCSolver(recoveryConfig(settings,retry),retrySeed);
          const frames=animate ? [...collapseFrames(retrySolver,1500)] : [];
          result=retrySolver.solve(1500);
          attempts.push({seed:retrySeed,status:result.status,placed:result.stats.placed});
          if(result.status==='solved' && !evaluateSupport(result)){
            for(const frame of frames){
              progress(frame,true);
              await pause();
            }
          }
          rejected=evaluateSupport(result);
          sawRejected ||= rejected;
        }
        if(sawRejected && (rejected || result.status!=='solved')){
          result={...result,status:'unsupported', message:'No candidate passed the ground support check within the search limit.',
            chosen:new Int16Array(result.chosen.length).fill(-1),stats:{...result.stats,placed:0,counts:{}}};
        }
        const solved=result.status==='solved';
        const warnings=catalogueWarnings(settings);
        const explanation=(solved
          ? (attempts.length>1?'Recovered after '+attempts.length+' search attempts; endpoint, angle and support rules were preserved.':'Solved using a subset of the available tiles. Unused tiles remain in the library.')
          : failureExplanation(settings,result,rejected||result.status==='unsupported'))+(warnings.length?' '+warnings.join(' '):'');
        result={...result,message:solved?result.message:explanation,diagnostics:{attempts:attempts.length,history:attempts,explanation,warnings,rulesPreserved:true}};
        self.postMessage({type:'outcome',request,index:i,result});
      }
      self.postMessage({type:'done',request});
    }else if(type==='prepare'){
      engine=new WFCSolver(config,seed);self.postMessage({type:'step',request,result:engine.snapshot()});
    }else if(type==='step'){
      if(!engine)throw new Error('Start a new step simulation first.');
      engine.deadline=performance.now()+3000;engine.advance();self.postMessage({type:'step',request,result:engine.snapshot()});
    }
  }catch(error){self.postMessage({type:'error',request,message:error.message});}
};
