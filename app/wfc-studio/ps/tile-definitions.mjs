import {connectionTables} from './connections.mjs';
import {buildMagicCatalogue} from './magic-cube.mjs';
const DIRS=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]],TOL=.001;
const key=p=>p.map(n=>Math.round(n*1000)).join(','),distance=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k])),compare=(a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2];
const rotate=(p,t)=>{let [x,y,z]=p;for(let i=0;i<t;i++)[x,y]=[100-y,x];return [x,y,z];};
const edgeKey=(a,b)=>a<b?`${a}:${b}`:`${b}:${a}`;
export function faceDirections(points){return DIRS.flatMap((_,d)=>points.every(p=>Math.abs(p[Math.floor(d/2)]-(d%2?0:100))<TOL)?[d]:[]);}
export function pointOnSegment(p,a,b){const delta=b.map((v,k)=>v-a[k]),sq=delta.reduce((s,v)=>s+v*v,0),t=sq?p.reduce((s,v,k)=>s+(v-a[k])*delta[k],0)/sq:0;return t>=-1e-6&&t<=1+1e-6&&distance(p,a.map((v,k)=>v+t*delta[k]))<TOL;}
function meshBoundary(mesh){const counts=new Map();for(const face of mesh.faces)for(let k=0;k<3;k++){const a=face[k],b=face[(k+1)%3],e=edgeKey(a,b);if(!counts.has(e))counts.set(e,{a,b,count:0});counts.get(e).count++;}return [...counts.values()].filter(e=>e.count===1).map(e=>[e.a,e.b]);}
function junctionTemplate(mesh,id){
 if(id==='A'){const nodes=mesh.vertices.map((position,id)=>({id,position})),es=new Map();for(const face of mesh.sourcePolygons)for(let k=0;k<face.length;k++){const a=face[k],b=face[(k+1)%face.length];es.set(edgeKey(a,b),{a:Math.min(a,b),b:Math.max(a,b)});}return {family:'D',tileFamily:id,nodes,edges:[...es.values()].map((e,i)=>({...e,id:`A:edge${i}`,geometry:[nodes[e.a].position,nodes[e.b].position],source:'original tetrahedron edge'}))};}
 const vertices=[],ids=[],map=new Map();for(const p of mesh.vertices){const k=key(p);if(!map.has(k)){map.set(k,vertices.length);vertices.push(p);}ids.push(map.get(k));}const counts=new Map();for(const face of mesh.faces){const f=face.map(i=>ids[i]);for(let j=0;j<3;j++){const a=f[j],b=f[(j+1)%3],k=edgeKey(a,b);if(!counts.has(k))counts.set(k,{a,b,count:0});counts.get(k).count++;}}const boundary=[...counts.values()].filter(e=>e.count===1),adj=new Map();for(const {a,b}of boundary)for(const [u,v]of [[a,b],[b,a]]){if(!adj.has(u))adj.set(u,[]);adj.get(u).push(v);}
 const landmarkIndices=[...adj.keys()].filter(i=>vertices[i].every(v=>Math.abs(v/50-Math.round(v/50))<1e-6)).sort((a,b)=>compare(vertices[a],vertices[b])),at=new Map(landmarkIndices.map((v,i)=>[v,i]));if(landmarkIndices.length!==(id==='B'?12:18))throw Error(`${id}: source structural landmark count changed`);for(const [i,neighbors]of adj)if(!at.has(i)&&neighbors.length!==2)throw Error('Branched source boundary sample is not a structural landmark');const edges=new Map(),covered=new Set();
 for(const start of landmarkIndices)for(const first of adj.get(start)){let prev=start,cur=first,guard=0;const geometry=[vertices[start]],segments=[];while(true){segments.push(edgeKey(prev,cur));geometry.push(vertices[cur]);if(at.has(cur))break;const next=adj.get(cur).find(n=>n!==prev);prev=cur;cur=next;if(++guard>boundary.length)throw Error('Boundary trace did not close');}let a=at.get(start),b=at.get(cur);if(a===b)throw Error('Structural self-loop');if(a>b){[a,b]=[b,a];geometry.reverse();}const k=edgeKey(a,b);if(!edges.has(k)){edges.set(k,{id:`${id}:${k}`,a,b,geometry,source:'complete source boundary chain'});segments.forEach(k=>covered.add(k));}}
 if(covered.size!==boundary.length||edges.size!==(id==='B'?12:24))throw Error('Source boundary template failed complete coverage');return {family:'D',tileFamily:id,nodes:landmarkIndices.map((i,id)=>({id,position:vertices[i]})),edges:[...edges.values()].sort((a,b)=>a.a-b.a||a.b-b.b)};
}
function connectorTemplate(quads,junction,role){const nodes=[],map=new Map(),edges=new Map(),axis=role==='H'?1:2;const add=p=>{const k=key(p);if(!map.has(k)){map.set(k,nodes.length);nodes.push({id:nodes.length,position:p.slice()});}return map.get(k);};for(const quad of quads){for(let i=0;i<4;i++){const a=quad[i],b=quad[(i+1)%4],points=[a,b];for(const n of junction.nodes)if((Math.abs(n.position[axis])<TOL||Math.abs(n.position[axis]-100)<TOL)&&pointOnSegment(n.position,a,b))points.push(n.position);points.sort((p,q)=>distance(a,p)-distance(a,q));const ids=[...new Set(points.map(add))];for(let j=1;j<ids.length;j++){const u=ids[j-1],v=ids[j];if(u===v)continue;const k=edgeKey(u,v);edges.set(k,{id:`${role}:${k}`,a:Math.min(u,v),b:Math.max(u,v),geometry:[nodes[Math.min(u,v)].position,nodes[Math.max(u,v)].position],source:'source rectangle perimeter, split at verified interface landmarks'});}}}return {family:role,tileFamily:junction.tileFamily,nodes,edges:[...edges.values()]};}
function quadMesh(quads,n){const vertices=[],faces=[];for(const q of quads){const base=vertices.length;for(let j=0;j<=n;j++){const t=j/n;vertices.push(q[0].map((v,k)=>v+(q[1][k]-v)*t));vertices.push(q[3].map((v,k)=>v+(q[2][k]-v)*t));}for(let j=0;j<n;j++){const a=base+2*j;faces.push([a,a+2,a+3],[a,a+3,a+1]);}}return {vertices,faces};}
const simplePath=points=>points.every(p=>pointOnSegment(p,points[0],points.at(-1)))?[points[0],points.at(-1)]:points;
function graphKey(graph,transform=p=>p){return graph.edges.map(e=>simplePath(e.geometry).map(p=>key(transform(p))).sort().join(':')).sort().join('|');}
function portKey(paths,axis){return paths.map(path=>simplePath(path).map(p=>key(p.map((v,k)=>k===axis?0:v))).sort().join(':')).sort().join('|');}
export function buildConnectedCubesCatalogue(){
  const templates = {
    D: { family: 'D', tileFamily: 'ConnectedCubes', nodes: [], edges: [] },
    H: { family: 'H', tileFamily: 'ConnectedCubes', nodes: [], edges: [] },
    V: { family: 'V', tileFamily: 'ConnectedCubes', nodes: [], edges: [] }
  };
  return {
    family: 'ConnectedCubes',
    name: 'Connected Cubes WFC (from Studio)',
    templates,
    meshes: { D: null, H: null, V: null },
    variants: [],
    compatible: [],
    connectionTable: [],
    mirrored: []
  };
}

export function buildTileCatalogue(raw,family=raw.selectedFamily||'B'){
 if(family==='CONNECTED_CUBES'||family==='ConnectedCubes')return buildConnectedCubesCatalogue();
 if(family==='D')return buildMagicCatalogue();const source=raw.families?.[family];if(!source)throw Error('Select Rhino tile family A, B or C');const D={vertices:source.junction.vertices.map(p=>p.slice()),faces:source.junction.faces.map(f=>f.slice()),sourcePolygons:source.junction.sourcePolygons};const samples=family==='B'?50/13:family==='C'?12.5:100;
 for(const i of new Set(meshBoundary(D).flat())){const p=D.vertices[i],q=p.map(n=>Math.round(n/samples)*samples);if(distance(p,q)>.001)throw Error('Source boundary exceeds permitted Rhino noise correction');D.vertices[i]=q;}
 const J=junctionTemplate(D,family),H=connectorTemplate(source.H,J,'H'),V=connectorTemplate(source.V,J,'V'),templates={D:J,H,V},meshes={D,H:quadMesh(source.H,family==='B'?13:family==='C'?8:1),V:quadMesh(source.V,family==='B'?13:family==='C'?8:1)},variants=[];
 for(const role of ['D','H','V'])for(let turn=0;turn<4;turn++){const axis=role==='H'?(1+turn)%2:2,ports=DIRS.map((_,d)=>role==='D'||Math.floor(d/2)===axis),template=templates[role],graph={...template,nodes:template.nodes.map(n=>({...n,position:rotate(n.position,turn)})),edges:template.edges.map(e=>({...e,geometry:e.geometry.map(p=>rotate(p,turn))}))},mesh={vertices:meshes[role].vertices.map(p=>rotate(p,turn)),faces:meshes[role].faces};const profiles=ports.map((active,d)=>active?graph.edges.filter(e=>faceDirections(e.geometry).includes(d)).map(e=>e.geometry):[]);if(profiles.some((p,d)=>ports[d]&&!p.length))throw Error('Missing source interface');const signature=profiles.map((p,d)=>portKey(p,Math.floor(d/2))).join('/'),geometrySignature=mesh.vertices.map(key).sort().join(';');if(variants.some(v=>v.family===role&&v.signature===signature&&v.geometrySignature===geometrySignature))continue;variants.push({family:role,tileFamily:family,turn,mesh,ports,profiles,graph,boundary:family==='A'&&role==='D'?J.edges.map(e=>[e.a,e.b]):meshBoundary(mesh),signature,geometrySignature,weight:role==='D'?1.5:1});}
 variants.push({family:'Void',tileFamily:family,turn:0,ports:DIRS.map(()=>false),profiles:DIRS.map(()=>[]),weight:4,signature:'void'});if(variants.length>30)throw Error('Too many grid-aligned states');const {compatible,connectionTable}=connectionTables(variants);
 const mirrored=variants.map(a=>variants.map(b=>a.family===b.family&&(a.family==='Void'||graphKey(a.graph,p=>[100-p[0],p[1],p[2]])===graphKey(b.graph))));
 return {family,name:source.name,source:source.source,templates,meshes,variants,compatible,connectionTable,mirrored,maxBoundarySnapMm:.001};
}

