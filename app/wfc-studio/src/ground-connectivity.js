import {DIRECTIONS} from './model.js';
import {jointAllowed} from './line-tile-joints.js';
export function groundConnectivity(result,config){
 const {nx,ny,nz}=config.grid,solid=new Set(),roots=[],badBottom=[];
 result.chosen.forEach((choice,index)=>{const v=result.variants[choice];if(!v||v.module==='void')return;solid.add(index);if(Math.floor(index/(nx*nz))===0){if(v.sockets[3]!=='0')roots.push(index);else badBottom.push(index);}});
 const seen=new Set(roots),queue=[...roots];for(let head=0;head<queue.length;head++){const index=queue[head],x=index%nx,y=Math.floor(index/(nx*nz)),z=Math.floor(index/nx)%nz,a=result.variants[result.chosen[index]];for(let d=0;d<6;d++){if(a.sockets[d]==='0')continue;const dir=DIRECTIONS[d],xx=x+dir.dx,yy=y+dir.dy,zz=z+dir.dz;if(xx<0||xx>=nx||yy<0||yy>=ny||zz<0||zz>=nz)continue;const next=xx+nx*(zz+nz*yy);if(!solid.has(next)||seen.has(next))continue;const b=result.variants[result.chosen[next]];if(jointAllowed(a,b,d,config.jointAngles)){seen.add(next);queue.push(next);}}}
 const foundationColumns=[];const depth=Math.min(3,ny);
 for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){let connected=true;for(let y=0;y<depth;y++){const i=x+nx*(z+nz*y),a=result.variants[result.chosen[i]];if(!solid.has(i)||(y===0&&a.sockets[3]==='0')){connected=false;break;}if(y<depth-1){const j=i+nx*nz,b=result.variants[result.chosen[j]];if(!solid.has(j)||a.sockets[2]==='0'||!jointAllowed(a,b,2,config.jointAngles)){connected=false;break;}}}if(connected)foundationColumns.push({x,z,layers:depth});}
 const ungrounded=[...solid].filter(index=>!seen.has(index));return {valid:solid.size>0&&roots.length>0&&foundationColumns.length>0&&!badBottom.length&&!ungrounded.length,foundationColumns,rootCount:roots.length,placed:solid.size,connected:seen.size,ungrounded,badBottom};
}
