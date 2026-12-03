import {jointAllowed} from './line-tile-joints.js';
// A shared join is counted once; it connects both opposite faces.
export function spatialConnectivity(result,config){
 const {nx,ny,nz}=config.grid,counts={x:0,y:0,z:0},layerJoins=Array(Math.max(0,ny-1)).fill(0);
 for(let i=0;i<result.chosen.length;i++){
  const a=result.variants[result.chosen[i]];if(!a||a.module==='void')continue;
  const x=i%nx,y=Math.floor(i/(nx*nz)),z=Math.floor(i/nx)%nz;
  for(const [d,next,axis]of [[0,x+1<nx?i+1:-1,'x'],[2,y+1<ny?i+nx*nz:-1,'y'],[4,z+1<nz?i+nx:-1,'z']]){
   if(next<0||a.sockets[d]==='0')continue;const b=result.variants[result.chosen[next]];
   if(!b||b.module==='void'||!jointAllowed(a,b,d,config.jointAngles))continue;
   counts[axis]++;if(axis==='y')layerJoins[y]++;
  }
 }
 return {valid:(nx===1||counts.x>0)&&(nz===1||counts.z>0)&&layerJoins.every(n=>n>0),counts,layerJoins};
}
