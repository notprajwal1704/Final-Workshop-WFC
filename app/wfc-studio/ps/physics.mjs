import {ACCEPTANCE,measureEquilibrium} from './equilibrium.mjs';
import {unsupportedComponents,edgePath,pathLength,samplePath} from './graph.mjs';
export const DEFAULTS={gravity:-9.81,stiffness:100,damping:.08,slack:1.08,targetMm:10,subdivision:'segments',segments:8,forceTolerance:.001,density:.05,zeroRest:false};
export const LIMITS={particles:60000,springs:120000};
export function systemPlan(graph,supports,params={}){const p={...DEFAULTS,...params};let particles=graph.nodes.length,springs=0;const segments=graph.edges.map(e=>{const a=graph.nodes[e.a],b=graph.nodes[e.b],lengthMm=pathLength(edgePath(graph,e)),n=p.subdivision==='segments'?Number(p.segments):Math.max(2,Math.ceil(lengthMm/p.targetMm),supports.has(a.id)&&supports.has(b.id)?8:2);particles+=n-1;springs+=n;return {n,lengthMm};});return {particles,springs,segments,withinLimit:particles<=LIMITS.particles&&springs<=LIMITS.springs};}
export class SpringSystem{
 constructor(graph,supports,params={}){this.graph=graph;this.supports=new Set(supports);this.params={...DEFAULTS,...params};const p=this.params;if(!Number.isFinite(p.forceTolerance)||p.forceTolerance<=0||p.forceTolerance>100||!['segments','length'].includes(p.subdivision)||!Number.isInteger(p.segments)||p.segments<2||p.segments>64||!Number.isFinite(p.density)||p.density<=0||!Number.isFinite(p.gravity)||p.gravity>0||p.gravity< -30||!(p.stiffness>=.01&&p.stiffness<=10000)||!(p.slack>=1&&p.slack<=2)||!(p.targetMm>=1&&p.targetMm<=200)||!(p.damping>=0&&p.damping<1))throw Error('Invalid spring parameters');this.plan=systemPlan(graph,this.supports,p);if(!this.plan.withinLimit)throw Error(`Predicted ${this.plan.particles.toLocaleString()} particles / ${this.plan.springs.toLocaleString()} springs. Limit is 60,000 / 120,000. Use a coarser resolution or smaller WFC grid.`);if(!graph.edges.length)throw Error('The selected graph has no physical edges.');
  this.count=this.plan.particles;this.originalCount=graph.nodes.length;this.initial=new Float64Array(this.count*3);this.positions=new Float64Array(this.count*3);this.velocities=new Float64Array(this.count*3);this.fixed=new Uint8Array(this.count);this.physicalMass=new Float64Array(this.count);this.solverMass=new Float64Array(this.count);this.forces=new Float64Array(this.count*3);this.chains=[];this.springs=[];this.ids=graph.nodes.map(n=>n.id);graph.nodes.forEach((n,i)=>{this.initial.set(n.position.map(v=>v*.001),i*3);this.fixed[i]=supports.has(n.id)?1:0;});let cursor=graph.nodes.length;
  graph.edges.forEach((edge,ei)=>{const {n,lengthMm}=this.plan.segments[ei],geometry=edgePath(graph,edge),chain=[edge.a],restReference=lengthMm*.001*(p.zeroRest?1:p.slack)/n;
   for(let j=1;j<n;j++){const i=cursor++;this.initial.set(samplePath(geometry,j/n).map(v=>v*.001),i*3);this.ids.push(`${edge.id}:sample${j}/${n}`);chain.push(i);}chain.push(edge.b);
   const stiffness=p.stiffness/restReference,rest=p.zeroRest?0:restReference,mass=p.density*(lengthMm*.001*p.slack)/n;for(let j=0;j<n;j++){const a=chain[j],b=chain[j+1];this.springs.push({a,b,rest,stiffness,physicalMass:mass,edge:ei});this.physicalMass[a]+=mass/2;this.physicalMass[b]+=mass/2;this.solverMass[a]+=stiffness;this.solverMass[b]+=stiffness;}this.chains.push({edgeId:edge.id,particles:chain,originalLengthMm:lengthMm,restLengthM:rest*n,effectiveStiffness:stiffness/n});
  });this.algorithm='Dynamic Relaxation: viscous and kinetic damping';this.dt=1/120;for(let i=0;i<this.count;i++)this.solverMass[i]=Math.max(1e-8,this.solverMass[i]*this.dt*this.dt/.8);this.totalPhysicalMass=this.physicalMass.reduce((a,b)=>a+b,0);this.unsupported=unsupportedComponents(graph,this.supports);this.positions.set(this.initial);this.steps=0;this.consecutive=0;this.status=this.unsupported.length?'Unsupported':'Ready';this.previousEnergy=0;this.kineticRising=false;this.maxIterations=300000;this.evaluate();this.initialResidual=this.metrics.residualMax;this.history=[];
 }
 evaluate(){const f=this.forces;f.fill(0);const gz=this.params.gravity;for(let i=0;i<this.count;i++)f[3*i+2]=this.physicalMass[i]*gz;let elasticEnergy=0;for(const e of this.springs){const a=e.a*3,b=e.b*3,dx=this.positions[b]-this.positions[a],dy=this.positions[b+1]-this.positions[a+1],dz=this.positions[b+2]-this.positions[a+2],l=Math.hypot(dx,dy,dz),extension=Math.max(0,l-e.rest);if(l<1e-15||!extension)continue;const t=e.stiffness*extension/l;elasticEnergy+=.5*e.stiffness*extension*extension;f[a]+=dx*t;f[a+1]+=dy*t;f[a+2]+=dz*t;f[b]-=dx*t;f[b+1]-=dy*t;f[b+2]-=dz*t;}
  let residualMax=0,residualSq=0,speedMax=0,kineticEnergy=0,physicalKineticEnergy=0;const residualSum=[0,0,0],reaction=[0,0,0];for(let i=0;i<this.count;i++){const j=i*3;if(this.fixed[i]){for(let k=0;k<3;k++)reaction[k]-=f[j+k];continue;}const r=Math.hypot(f[j],f[j+1],f[j+2]),v2=this.velocities[j]**2+this.velocities[j+1]**2+this.velocities[j+2]**2;residualMax=Math.max(residualMax,r);residualSq+=r*r;speedMax=Math.max(speedMax,Math.sqrt(v2));kineticEnergy+=.5*this.solverMass[i]*v2;physicalKineticEnergy+=.5*this.physicalMass[i]*v2;for(let k=0;k<3;k++)residualSum[k]+=f[j+k];}this.metrics={residualMax,residualL2:Math.sqrt(residualSq),residualSum,speedMax,kineticEnergy,physicalKineticEnergy,elasticEnergy,reaction,totalWeightN:this.totalPhysicalMass*Math.abs(gz),steps:this.steps};Object.assign(this.metrics,measureEquilibrium(this));return this.metrics;
 }
 step(){if(['Unsupported','Unstable','Equilibrium reached','Not converged'].includes(this.status))return false;this.status='Running';const dt=this.dt,decay=1-this.params.damping;let maxMove=0;for(let i=0;i<this.count;i++){const j=i*3;if(this.fixed[i]){for(let k=0;k<3;k++){this.positions[j+k]=this.initial[j+k];this.velocities[j+k]=0;}continue;}for(let k=0;k<3;k++){const v=decay*this.velocities[j+k]+dt*this.forces[j+k]/this.solverMass[i],move=dt*v;this.velocities[j+k]=v;this.positions[j+k]+=move;maxMove=Math.max(maxMove,Math.abs(move));if(!Number.isFinite(this.positions[j+k])||Math.abs(this.positions[j+k])>10000||!Number.isFinite(v)){this.positions.set(this.initial);this.velocities.fill(0);this.status='Unstable';this.error='Nonfinite or unbounded state; reset to the repeatable initial geometry.';return false;}}}
  this.steps++;const m=this.evaluate();m.maxDisplacement=maxMove;
  // Kinetic damping removes oscillatory energy at a peak, without changing
  // self-weight or the undamped residual used to decide equilibrium.
  if(m.kineticEnergy<this.previousEnergy&&this.kineticRising){this.velocities.fill(0);this.kineticRising=false;}else if(m.kineticEnergy>this.previousEnergy)this.kineticRising=true;this.previousEnergy=m.kineticEnergy;
  return this.acceptStep(maxMove);
 }
 advance(n=1){for(let i=0;i<n;i++)if(!this.step())break;return this.snapshot();}
 relaxStep(){return this.step();}
 acceptStep(maxMove){this.status='Running';const m=this.metrics;m.maxDisplacement=maxMove;this.consecutive=m.criteriaSatisfied?this.consecutive+1:0;if(this.consecutive>=ACCEPTANCE.consecutiveSteps)this.status='Equilibrium reached';else if(m.residualMax<=m.forceTolerance*30)this.status='Converging';if(this.steps>=this.maxIterations&&this.status!=='Equilibrium reached')this.status='Not converged';if(this.steps%10===0)this.history.push({steps:this.steps,residual:m.residualMax,speed:m.speedMax,forceImbalanceN:m.forceImbalanceN,momentImbalanceNm:m.momentImbalanceNm,criteriaSatisfied:m.criteriaSatisfied});if(this.history.length>6000)this.history.shift();return !['Equilibrium reached','Not converged'].includes(this.status);} reset(){this.error='';this.memory=[];this.algorithm='Dynamic Relaxation: viscous and kinetic damping';this.positions.set(this.initial);this.velocities.fill(0);this.steps=0;this.consecutive=0;this.previousEnergy=0;this.kineticRising=false;this.status=this.unsupported.length?'Unsupported':'Ready';this.history=[];this.evaluate();return this.snapshot();}
  snapshot(){
    if(!this._cachedPos || this._cachedPos.length !== this.count * 3){
      this._cachedPos = new Float32Array(this.count * 3);
      this._cachedRes = new Float32Array(this.count);
    }
    const pos = this._cachedPos;
    const src = this.positions;
    for(let i = 0; i < this.count * 3; i++) pos[i] = src[i] * 1000;
    const res = this._cachedRes;
    const f = this.forces;
    for(let i = 0; i < this.count; i++){
      if(this.fixed[i]) res[i] = 0;
      else {
        const j = i * 3;
        res[i] = Math.hypot(f[j], f[j+1], f[j+2]);
      }
    }
    return {status:this.status,error:this.error||'',positions:Array.from(pos),metrics:this.metrics,steps:this.steps,consecutive:this.consecutive,count:this.count,originalCount:this.originalCount,residuals:Array.from(res),springCount:this.springs.length,unsupported:this.unsupported,totalPhysicalMass:this.totalPhysicalMass};
  }
 export(){return {version:3,algorithm:this.algorithm,acceptance:ACCEPTANCE,profile:this.graph.profile,units:'mm',physicsUnits:'m, kg, s, N',model:this.params.zeroRest?'zero-rest geometric relaxation':'self-weight tension-only cable network',parameters:this.params,originalGraph:this.graph.nodes.map((n,i)=>({...n,particle:i,fixed:!!this.fixed[i]})),edges:this.graph.edges,chains:this.chains,particles:this.ids.map((id,i)=>({id,original:i<this.originalCount,fixed:!!this.fixed[i],initial:Array.from(this.initial.slice(3*i,3*i+3),v=>v*1000),position:Array.from(this.positions.slice(3*i,3*i+3),v=>v*1000),velocityMPerS:Array.from(this.velocities.slice(3*i,3*i+3)),physicalMassKg:this.physicalMass[i],solverMassKg:this.solverMass[i]})),springs:this.springs,metrics:this.metrics,status:this.status,steps:this.steps,consecutive:this.consecutive,originalCount:this.originalCount,unsupported:this.unsupported,history:this.history};}
}





