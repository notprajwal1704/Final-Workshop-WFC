import {CUBE_ORIENTATIONS} from './cube-orientations.js';
export function tilePorts(module){return [...new Map((module.geometry?.lines||[]).flatMap(line=>[line.a,line.b]).filter(p=>p.some(v=>Math.abs(Math.abs(v)-.5)<1e-7)).map(p=>[p.map(v=>v.toFixed(7)).join(','),p.slice()])).values()];}
export function modelPoint(point,config){
 const reference=Number(config.reference);if(!Number.isFinite(reference)||reference<=0)throw new Error('Reference voxel size must be positive.');
 let p=point.map(v=>v/reference);if(config.up==='z')p=[p[0],p[2],-p[1]];
 const faces=CUBE_ORIENTATIONS[Number(config.turn)||0]?.faces;if(!faces)throw new Error('Invalid cube orientation.');
 return [0,2,4].map(axis=>{const from=faces[axis];return (from%2?-1:1)*p[from>>1];});
}
export function sourceTemplatePorts(module,config){return tilePorts(module).map(p=>(config.up==='z'?[p[0],-p[2],p[1]]:p).map(v=>v*Number(config.reference)||0));}
export function validateRegistration(module,sourceAnchors,config,tolerance=1e-4){
 if(!Array.isArray(sourceAnchors)||!sourceAnchors.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))return {valid:false,message:'Connector centres must be a JSON array of [x,y,z] coordinates.'};
 const target=tilePorts(module),anchors=sourceAnchors.map(p=>modelPoint(p,config));
 if(anchors.length!==target.length)return {valid:false,anchors,message:target.length+' connector centres are required; the model has '+anchors.length+'.'};
 const unused=new Set(target.map((_,i)=>i));let maxError=0;
 for(const point of anchors){let best=-1,distance=Infinity;for(const i of unused){const d=Math.hypot(...point.map((v,k)=>v-target[i][k]));if(d<distance){distance=d;best=i;}}if(best<0||distance>tolerance)return {valid:false,anchors,message:'Connector mismatch after orientation/scale. Align the model anchors or choose a compatible rotation.'};unused.delete(best);maxError=Math.max(maxError,distance);}
 return {valid:true,anchors,maxError,message:'All '+target.length+' connector centres match the tile template.'};
}
export function normalizedMesh(raw,config){if(!Array.isArray(raw.positions)||raw.positions.length<9||raw.positions.length%3||!raw.positions.every(Number.isFinite))throw new Error('Invalid mesh positions.');if(!Array.isArray(raw.indices)||raw.indices.length%3||!raw.indices.length||!raw.indices.every(i=>Number.isInteger(i)&&i>=0&&i<raw.positions.length/3))throw new Error('Invalid mesh triangles.');const positions=[];for(let i=0;i<raw.positions.length;i+=3)positions.push(...modelPoint(raw.positions.slice(i,i+3),config));return {positions,indices:raw.indices.slice()};}
