import {assertInterfaces} from './connections.mjs';
import {magicAssemblyMesh} from './magic-cube.mjs';
import {buildTileCatalogue} from './tile-definitions.mjs';
export const DIRS=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
export const COLORS={D:'#CDA5AE',H:'#9CAEB8',V:'#AAB9A6'};
export const rotate=(p,t)=>{let [x,y,z]=p;for(let i=0;i<t;i++)[x,y]=[100-y,x];return [x,y,z];};
export function boundaryEdges(mesh){const edges=new Map();for(const f of mesh.faces)for(let i=0;i<3;i++){const a=f[i],b=f[(i+1)%3],key=[a,b].sort((a,b)=>a-b).join(',');if(edges.has(key))edges.get(key).count++;else edges.set(key,{a,b,count:1});}return [...edges.values()].filter(e=>e.count===1).map(e=>[e.a,e.b]);}
const dist=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
export function makeCatalogue(raw){return buildTileCatalogue(raw);}
export function assemblyMesh(catalogue,chosen,dims,mask){assertInterfaces(catalogue,{chosen,dims,mask});if(catalogue.family==='D')return magicAssemblyMesh(catalogue,chosen,dims,mask);const vertices=[],faces=[],materials=[],map=new Map(),seen=new Set();
  chosen.forEach((s,i)=>{if(s<0)return;const v=catalogue.variants[s];if(!v.mesh)return;const cell=[i%dims[0],Math.floor(i/dims[0])%dims[1],Math.floor(i/(dims[0]*dims[1]))];const ids=v.mesh.vertices.map(p=>{const q=p.map((n,k)=>n+cell[k]*100),key=q.map(n=>Math.round(n*10000)).join(',');if(!map.has(key)){map.set(key,vertices.length);vertices.push(q);}return map.get(key);});for(const f of v.mesh.faces){const t=f.map(j=>ids[j]),key=t.slice().sort((a,b)=>a-b).join(',');if(new Set(t).size<3||seen.has(key))continue;seen.add(key);faces.push(t);materials.push(v.family);}});
  const mesh={vertices,faces,materials};orientAssembly(mesh);return mesh;
}
export function orientAssembly(mesh){const edgeMap=new Map(),adj=mesh.faces.map(()=>[]);mesh.faces.forEach((f,i)=>f.forEach((a,k)=>{const b=f[(k+1)%3],key=[a,b].sort((a,b)=>a-b).join(',');if(!edgeMap.has(key))edgeMap.set(key,[]);edgeMap.get(key).push([i,a,b]);}));for(const es of edgeMap.values())if(es.length===2){const [a,b]=es,same=a[1]===b[1];adj[a[0]].push([b[0],same]);adj[b[0]].push([a[0],same]);}const flips=new Map();for(let i=0;i<mesh.faces.length;i++)if(!flips.has(i)){flips.set(i,false);const q=[i];for(let h=0;h<q.length;h++)for(const [j,same]of adj[q[h]]){const flip=flips.get(q[h])!==same;if(flips.has(j)){if(flips.get(j)!==flip)throw Error('Assembly surface cannot be oriented consistently');}else{flips.set(j,flip);q.push(j);}}}mesh.faces=mesh.faces.map((f,i)=>flips.get(i)?[f[0],f[2],f[1]]:f);return mesh;}
export function objText(mesh,mtlName='schwarz.mtl'){let out='# Schwarz WFC | millimetres | Rhino Z-up\nmtllib '+mtlName+'\n';for(const p of mesh.vertices)out+='v '+p.map(n=>Number(n.toFixed(7))).join(' ')+'\n';if(mesh.lines)out+='o TileSurfaces\n';out+='s 1\n';let last='';mesh.faces.forEach((f,i)=>{if(last!==mesh.materials[i]){last=mesh.materials[i];out+='usemtl '+last+'\n';}out+='f '+f.map(n=>n+1).join(' ')+'\n';});if(mesh.lines){out+='o StructuralFramework\n';mesh.lines.forEach((edge,i)=>{out+='usemtl '+mesh.lineMaterials[i]+'\n'+'l '+edge.map(j=>j+1).join(' ')+'\n';});}return out;}
export const mtlText=()=>Object.entries(COLORS).map(([name,hex])=>{const rgb=[1,3,5].map(i=>(parseInt(hex.slice(i,i+2),16)/255).toFixed(6)).join(' ');return `newmtl ${name}\nKd ${rgb}\nKa ${rgb}\nKs 0 0 0\nNs 1\nd 1\nillum 1\n`;}).join('\n');


