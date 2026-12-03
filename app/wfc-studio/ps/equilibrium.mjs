export const ACCEPTANCE={relativeForce:.001,relativeMoment:.001,speedMPerS:.0001,consecutiveSteps:60,fixedDriftM:1e-12};
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export function criteriaSatisfied(m){return m.finite&&m.supported&&m.fixedDriftM<=ACCEPTANCE.fixedDriftM&&m.fixedSpeedMPerS===0&&m.residualMax<m.forceTolerance&&m.speedMax<ACCEPTANCE.speedMPerS&&m.forceImbalanceN<=m.globalForceToleranceN&&m.momentImbalanceNm<=m.momentToleranceNm;}
export function measureEquilibrium(s){
 if(!s.balanceOriginM){const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];for(let i=0;i<s.initial.length;i++){const k=i%3;lo[k]=Math.min(lo[k],s.initial[i]);hi[k]=Math.max(hi[k],s.initial[i]);}s.balanceOriginM=lo.map((v,k)=>(v+hi[k])/2);s.modelSpanM=Math.max(.1,Math.hypot(...hi.map((v,k)=>v-lo[k])));}
 const reactionMoment=[0,0,0],weightMoment=[0,0,0];let fixedDriftM=0,fixedSpeedMPerS=0,finite=true;
 for(let i=0;i<s.count;i++){const j=3*i,p=[0,1,2].map(k=>s.positions[j+k]-s.balanceOriginM[k]);for(let k=0;k<3;k++)if(!Number.isFinite(s.positions[j+k])||!Number.isFinite(s.velocities[j+k]))finite=false;
  const wm=cross(p,[0,0,s.physicalMass[i]*s.params.gravity]);for(let k=0;k<3;k++)weightMoment[k]+=wm[k];
  if(s.fixed[i]){const rm=cross(p,[0,1,2].map(k=>-s.forces[j+k]));for(let k=0;k<3;k++){reactionMoment[k]+=rm[k];fixedDriftM=Math.max(fixedDriftM,Math.abs(s.positions[j+k]-s.initial[j+k]));fixedSpeedMPerS=Math.max(fixedSpeedMPerS,Math.abs(s.velocities[j+k]));}}
 }
 const appliedForceN=[0,0,s.totalPhysicalMass*s.params.gravity],netForceN=s.metrics.reaction.map((v,k)=>v+appliedForceN[k]),netMomentNm=reactionMoment.map((v,k)=>v+weightMoment[k]),forceImbalanceN=Math.hypot(...netForceN),momentImbalanceNm=Math.hypot(...netMomentNm),weight=s.metrics.totalWeightN;
 const ratio=(v,scale)=>scale>0?v/scale*100:v===0?0:Infinity;
 const result={finite,supported:s.unsupported.length===0,appliedForceN,netForceN,reactionMomentNm:reactionMoment,appliedMomentNm:weightMoment,netMomentNm,forceImbalanceN,momentImbalanceNm,forceTolerance:s.params.forceTolerance,globalForceToleranceN:weight*ACCEPTANCE.relativeForce,momentToleranceNm:weight*s.modelSpanM*ACCEPTANCE.relativeMoment,speedToleranceMPerS:ACCEPTANCE.speedMPerS,requiredConsecutive:ACCEPTANCE.consecutiveSteps,fixedDriftM,fixedSpeedMPerS,modelSpanM:s.modelSpanM,balanceOriginM:s.balanceOriginM,freeForceErrorPercent:ratio(s.metrics.residualMax,weight),forceImbalancePercent:ratio(forceImbalanceN,weight),momentImbalancePercent:ratio(momentImbalanceNm,weight*s.modelSpanM)};
 result.criteriaSatisfied=criteriaSatisfied({...s.metrics,...result});return result;
}
