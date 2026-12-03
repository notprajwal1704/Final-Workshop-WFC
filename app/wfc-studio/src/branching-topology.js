import {DIRECTIONS} from './model.js';
import {jointAllowed} from './line-tile-joints.js';
// Count real matched joins, excluding capped exterior endpoints.
export function branchingTopology(result,config){
 const {nx,ny,nz}=config.grid,start=Math.ceil(ny/3),graph=new Map(),edges=[];
 result.chosen.forEach((t,i)=>{if(result.variants[t]?.module!=='void'&&Math.floor(i/(nx*nz))>=start)graph.set(i,[]);});
 for(const i of graph.keys()){const x=i%nx,y=Math.floor(i/(nx*nz)),z=Math.floor(i/nx)%nz,a=result.variants[result.chosen[i]];for(const d of [0,2,4]){const dir=DIRECTIONS[d],xx=x+dir.dx,yy=y+dir.dy,zz=z+dir.dz;if(xx>=nx||yy>=ny||zz>=nz||a.sockets[d]==='0')continue;const j=xx+nx*(zz+nz*yy);if(!graph.has(j)||!jointAllowed(a,result.variants[result.chosen[j]],d,config.jointAngles))continue;graph.get(i).push(j);graph.get(j).push(i);edges.push([i,j,d]);}}
 const lateral=edges.filter(e=>e[2]!==2),junctions=[...graph].filter(([,neighbours])=>neighbours.length>=3).length;
 let reconnects=false;
 for(const [a,b,d]of edges){if(d!==2)continue;const seen=new Set([a]),queue=[a];for(let h=0;h<queue.length&&!seen.has(b);h++)for(const j of graph.get(queue[h])){if((queue[h]===a&&j===b)||(queue[h]===b&&j===a)||seen.has(j))continue;seen.add(j);queue.push(j);}if(seen.has(b)){reconnects=true;break;}}
 const middleLinks=lateral.filter(([i])=>Math.floor(i/(nx*nz))<Math.ceil(2*ny/3)).length,topLinks=lateral.length-middleLinks;
 return {valid:lateral.length>=2&&junctions>=2&&reconnects&&(!config.linkStems||(middleLinks>0&&topLinks>0)),middleLinks,topLinks,lateralJoins:lateral.length,upperJunctions:junctions,reconnects};
}
