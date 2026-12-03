import {rotatePoint} from './assembly-diversity.js';
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=a=>Math.hypot(...a),unit=a=>a.map(v=>v/norm(a));
export function frameFromOutcome(snapshot){
 const nodes=[],members=[],memberValencies=[],memberLayers=[],points=new Map(),edges=new Set(),modules=new Map(snapshot.modules.map(m=>[m.id,m]));
 const node=p=>{const key=p.map(v=>Math.round(v*1e7)).join(',');if(!points.has(key)){points.set(key,nodes.length);nodes.push(p);}return points.get(key);};
 for(const cell of snapshot.cells){const module=modules.get(cell.module)||modules.get(cell.key);for(const line of module?.geometry?.lines||[]){const ends=[line.a,line.b].map(p=>node(rotatePoint(p,cell.quaternion).map((v,i)=>(v+[cell.x+.5-snapshot.nx/2,cell.y+.5,cell.z+.5-snapshot.nz/2][i])*snapshot.size)));const key=ends.slice().sort((a,b)=>a-b).join(':');if(ends[0]!==ends[1]&&!edges.has(key)){edges.add(key);members.push(ends);memberValencies.push(module.valency||module.geometry.lines.length);memberLayers.push(cell.y);}}}
 return {nodes,members,memberValencies,memberLayers};
}
export function buildFrame({nodes,members,memberValencies=[],memberLayers=[]},{E=69e9,density=2700,radius=.01,poisson=.33,support='fixed'}={}){
 if(!(E>0&&density>0&&radius>0&&poisson>0&&poisson<.5))throw Error('Enter positive material and section values.');
 const fixed=new Set();nodes.forEach((p,i)=>{if(Math.abs(p[1])<1e-6)for(let d=0;d<(support==='pinned'?3:6);d++)fixed.add(6*i+d);});
 if(!fixed.size)throw Error('No line endpoints touch the ground. Generate a grounded outcome first.');
 if(nodes.length>1200)throw Error('This preview supports up to 1,200 connected nodes. Use a smaller grid.');
 const map=new Int32Array(nodes.length*6).fill(-1);let count=0;for(let i=0;i<map.length;i++)if(!fixed.has(i))map[i]=count++;
 const rows=Array.from({length:count},()=>new Map()),mass=new Float64Array(count),gravity=new Float64Array(count);let totalMass=0;
 const A=Math.PI*radius**2,I=Math.PI*radius**4/4,J=2*I,G=E/(2*(1+poisson));
 for(const [a,b]of members){const delta=nodes[b].map((v,i)=>v-nodes[a][i]),L=norm(delta);if(L<1e-8)continue;const x=unit(delta),z=unit(cross(x,Math.abs(x[1])<.9?[0,1,0]:[1,0,0])),y=cross(z,x),R=[x,y,z],k=Array.from({length:12},()=>new Float64Array(12));
  const pair=(a,b,v)=>{k[a][a]+=v;k[b][b]+=v;k[a][b]-=v;k[b][a]-=v;};pair(0,6,E*A/L);pair(3,9,G*J/L);
  for(const [ids,sign]of [[[1,5,7,11],1],[[2,4,8,10],-1]]){const a=12*E*I/L**3,b=sign*6*E*I/L**2,c=4*E*I/L,d=2*E*I/L,B=[[a,b,-a,b],[b,c,-b,d],[-a,-b,a,-b],[b,d,-b,c]];ids.forEach((r,i)=>ids.forEach((c,j)=>k[r][c]+=B[i][j]));}
  const dofs=Array.from({length:12},(_,i)=>6*(i<6?a:b)+i%6),m=density*A*L;totalMass+=m;
  for(let i=0;i<12;i++){const r=map[dofs[i]];if(r<0)continue;mass[r]+=i%6<3?m/2:m*L*L/24;if(i%6===1)gravity[r]-=m*9.81/2;for(let j=0;j<12;j++){const c=map[dofs[j]];if(c<0)continue;let value=0;for(let u=0;u<3;u++)for(let v=0;v<3;v++)value+=R[u][i%3]*k[3*Math.floor(i/3)+u][3*Math.floor(j/3)+v]*R[v][j%3];if(Math.abs(value)>1e-14)rows[r].set(c,(rows[r].get(c)||0)+value);}}
 }
 const sparse=rows.map(row=>[...row]),diagonal=Float64Array.from(rows.map((r,i)=>r.get(i)||0));
 const multiply=(vector,kScale=1,mScale=0)=>Float64Array.from(sparse.map((row,i)=>kScale*row.reduce((s,[j,v])=>s+v*vector[j],0)+mScale*mass[i]*vector[i]));
 const factors=new Map();
 function direct(force,kScale,mScale){
  const key=kScale+':'+mScale;let factor=factors.get(key);
  if(!factor){const scale=Float64Array.from(diagonal,(v,i)=>Math.sqrt(kScale*v+mScale*mass[i])),L=new Float64Array(count*count);for(let i=0;i<count;i++){for(const [j,v]of sparse[i])if(j<=i)L[i*count+j]=kScale*v/(scale[i]*scale[j]);L[i*count+i]+=mScale*mass[i]/scale[i]**2;}
   for(let i=0;i<count;i++)for(let j=0;j<=i;j++){let value=L[i*count+j];for(let k=0;k<j;k++)value-=L[i*count+k]*L[j*count+k];if(i===j){if(!(value>1e-12))return {u:new Float64Array(count),converged:false,error:Infinity,iterations:0};L[i*count+j]=Math.sqrt(value);}else L[i*count+j]=value/L[j*count+j];}factor={L,scale};factors.set(key,factor);
  }
  const {L,scale}=factor,y=new Float64Array(count),u=new Float64Array(count);for(let i=0;i<count;i++){let sum=force[i]/scale[i];for(let j=0;j<i;j++)sum-=L[i*count+j]*y[j];y[i]=sum/L[i*count+i];}for(let i=count-1;i>=0;i--){let sum=y[i];for(let j=i+1;j<count;j++)sum-=L[j*count+i]*u[j];u[i]=sum/L[i*count+i];}for(let i=0;i<count;i++)u[i]/=scale[i];const residual=multiply(u,kScale,mScale).map((v,i)=>force[i]-v),error=norm(residual)/Math.max(norm(force),1e-12);return {u,error,iterations:1,converged:error<1e-5&&u.every(Number.isFinite)};
 }
 function solve(force,{kScale=1,mScale=0,initial,maxIterations=15000,tolerance=1e-7}={}){
  if(count<=1800)return direct(force,kScale,mScale);
  const u=initial?Float64Array.from(initial):new Float64Array(count),Au=multiply(u,kScale,mScale),r=Float64Array.from(force,(v,i)=>v-Au[i]),scale=Math.max(norm(force),1e-12),z=Float64Array.from(r,(v,i)=>v/(kScale*diagonal[i]+mScale*mass[i]||1)),p=Float64Array.from(z);let rz=dot(r,z),error=norm(r)/scale,iteration=0;
  while(error>tolerance&&iteration++<maxIterations){const Ap=multiply(p,kScale,mScale),den=dot(p,Ap);if(!(den>0)||!Number.isFinite(den))break;const alpha=rz/den;for(let i=0;i<count;i++){u[i]+=alpha*p[i];r[i]-=alpha*Ap[i];z[i]=r[i]/(kScale*diagonal[i]+mScale*mass[i]||1);}const next=dot(r,z),beta=next/rz;for(let i=0;i<count;i++)p[i]=z[i]+beta*p[i];rz=next;error=norm(r)/scale;}
  return {u,error,iterations:iteration,converged:error<=tolerance&&u.every(Number.isFinite)};
 }
 function positions(u,scale=1){return nodes.map((p,n)=>p.map((v,d)=>v+(map[6*n+d]<0?0:u[map[6*n+d]]*scale)));}
 function lateralForce(newtons,axis=0){const f=new Float64Array(count),indices=nodes.map((p,i)=>({p,i})).filter(({p,i})=>p[1]>0&&map[i*6+axis]>=0);const sum=indices.reduce((s,{p})=>s+p[1],0);for(const {p,i}of indices)f[map[i*6+axis]]=newtons*p[1]/sum;return f;}
 return {nodes,members,memberValencies,memberLayers,map,mass,gravity,totalMass,multiply,solve,positions,lateralForce,supports:fixed.size/(support==='pinned'?3:6)};
}
export function transient(frame,{damping=.04}={}){
 const n=frame.mass.length,dt=1/60,a0=4/dt**2,a1=2/dt,alpha=2*damping*2*Math.PI,beta=damping/(2*Math.PI);let u=new Float64Array(n),v=new Float64Array(n),a=new Float64Array(n);
 return {step(force){const mu=Float64Array.from(u,(x,i)=>a0*x+4/dt*v[i]+a[i]),cu=Float64Array.from(u,(x,i)=>a1*x+v[i]),Kcu=frame.multiply(cu),rhs=Float64Array.from(force,(f,i)=>f+frame.mass[i]*mu[i]+alpha*frame.mass[i]*cu[i]+beta*Kcu[i]);const solved=frame.solve(rhs,{kScale:1+a1*beta,mScale:a0+a1*alpha,initial:u,maxIterations:300,tolerance:1e-6});if(!solved.converged)throw Error('Dynamic solve did not converge. Check supports or simplify the model.');const next=solved.u,na=Float64Array.from(next,(x,i)=>a0*(x-u[i])-4/dt*v[i]-a[i]);v=Float64Array.from(v,(x,i)=>x+dt/2*(a[i]+na[i]));u=next;a=na;return u;}};
}
