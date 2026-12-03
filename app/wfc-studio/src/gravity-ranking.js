import {frameFromOutcome,buildFrame,transient} from './frame-physics.js';
export const RANK_DEFAULTS={E:69e9,density:2700,radius:.02,poisson:.33,support:'fixed',damping:.04,push:10};
export function assessOutcome(snapshot,parameters=RANK_DEFAULTS){
 parameters={...RANK_DEFAULTS,...parameters};if(!Number.isFinite(parameters.push)||parameters.push<0||!Number.isFinite(parameters.damping)||parameters.damping<0||parameters.damping>.5)throw Error('Invalid push or damping parameters.');
 const frame=buildFrame(frameFromOutcome(snapshot),parameters);
 if(frame.mass.length>1800)throw Error('Exceeds the dynamic preview limit of 1,800 free DOFs.');
 const height=Math.max(...frame.nodes.map(p=>p[1]));if(!(height>0))throw Error('No standing structure height.');
 const displacement=u=>Math.max(...frame.positions(u).map((p,i)=>Math.hypot(...p.map((v,d)=>v-frame.nodes[i][d]))));
 const gravity=frame.solve(frame.gravity);if(!gravity.converged)throw Error('Gravity solve failed or the support model has a mechanism.');
 const gravityDeflection=displacement(gravity.u),peaks=[],staticCombined=[];
 for(const axis of [0,2]){
  const push=frame.lateralForce(parameters.push,axis),combined=Float64Array.from(frame.gravity,(v,i)=>v+push[i]),response=frame.solve(combined);
  if(!response.converged)throw Error('Lateral-load solve failed.');staticCombined.push(displacement(response.u));
  const motion=transient(frame,{damping:parameters.damping});let peak=0;
  for(let step=0;step<180;step++){
   const force=Float64Array.from(frame.gravity,(v,i)=>v+(step>=60&&step<75?push[i]:0));
   peak=Math.max(peak,displacement(motion.step(force)));
   if(peak>.05*height)throw Error('Movement exceeded 5% height; outside the linear model range.');
  }
  peaks.push(peak);
 }
 const worst=Math.max(gravityDeflection,...staticCombined,...peaks),score=worst/height;
 if(score>.05)throw Error('Static displacement exceeded 5% height; outside the linear model range.');
 return {valid:true,seed:snapshot.seed,score,worst,gravityDeflection,peakX:peaks[0],peakZ:peaks[1],staticX:staticCombined[0],staticZ:staticCombined[1],height,mass:frame.totalMass,nodes:frame.nodes.length,members:frame.members.length,supports:frame.supports};
}
