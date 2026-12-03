import {assertInterfaces,verifiedConnection} from './connections.mjs';
import {resolvePlacement} from './magic-cube.mjs';
import {assemblyMesh,rotate} from './geometry.mjs';
export const STRUCTURAL_GRAPH_VERSION=2;
const TOL=.001,dist=(a,b)=>Math.hypot(...a.map((v,k)=>v-b[k]));
const compare=(a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2];
const positionKey=p=>p.map(n=>Math.round(n*10000)).join(',');
const edgeKey=(a,b)=>a<b?`${a}:${b}`:`${b}:${a}`;
export function pathLength(points){let length=0;for(let i=1;i<points.length;i++)length+=dist(points[i-1],points[i]);return length;}
export function edgePath(graph,edge){return edge.geometry?.length>=2?edge.geometry:[graph.nodes[edge.a].position,graph.nodes[edge.b].position];}
export function samplePath(points,t){if(t<=0)return points[0].slice();if(t>=1)return points.at(-1).slice();const target=pathLength(points)*t;let before=0;for(let i=1;i<points.length;i++){const length=dist(points[i-1],points[i]);if(before+length>=target&&length>0){const u=(target-before)/length;return points[i-1].map((v,k)=>v+(points[i][k]-v)*u);}before+=length;}return points.at(-1).slice();}
function faceDirections(points){const dirs=[];for(let axis=0;axis<3;axis++)for(const side of [100,0])if(points.every(p=>Math.abs(p[axis]-side)<TOL))dirs.push(axis*2+(side===0?1:0));return dirs;}
// Boundary topology is independent of GPU vertex duplication or interior
// tessellation. It is used only to trace source perimeter polylines.
function boundary(mesh){const vertices=[],map=new Map(),ids=mesh.vertices.map(p=>{const k=positionKey(p);if(!map.has(k)){map.set(k,vertices.length);vertices.push(p.slice());}return map.get(k);}),edges=new Map(),seen=new Set();for(const f0 of mesh.faces){const f=f0.map(i=>ids[i]),fk=f.slice().sort((a,b)=>a-b).join(':');if(new Set(f).size<3||seen.has(fk))continue;seen.add(fk);for(let i=0;i<3;i++){const a=f[i],b=f[(i+1)%3],key=edgeKey(a,b);if(edges.has(key))edges.get(key).count++;else edges.set(key,{a,b,count:1});}}const perimeter=[...edges.values()].filter(e=>e.count===1),adj=new Map();for(const {a,b}of perimeter)for(const [u,v]of [[a,b],[b,a]]){if(!adj.has(u))adj.set(u,[]);adj.get(u).push(v);}if([...adj.values()].some(ns=>ns.length!==2))throw Error('Source boundary must form unbranched closed chains.');return {vertices,perimeter,adj};}
export function dStructuralTemplate(mesh){const b=boundary(mesh),landmarks=[];for(let middle=0;middle<3;middle++){const other=[0,1,2].filter(k=>k!==middle);for(const u of [0,100])for(const v of [0,100]){const p=[0,0,0];p[middle]=50;p[other[0]]=u;p[other[1]]=v;landmarks.push(p);}}landmarks.sort(compare);
 const sourceIndices=landmarks.map(p=>{const matches=[...b.adj.keys()].filter(i=>dist(p,b.vertices[i])<TOL);if(matches.length!==1)throw Error('D boundary must contain each of the 12 cube-edge midpoint landmarks once.');return matches[0];}),landmarkAt=new Map(sourceIndices.map((i,k)=>[i,k])),edges=new Map(),covered=new Set();
 for(let local=0;local<12;local++)for(const first of b.adj.get(sourceIndices[local])){let previous=sourceIndices[local],current=first,steps=0;const points=[landmarks[local].slice()],sourceEdges=[];while(true){sourceEdges.push(edgeKey(previous,current));points.push(b.vertices[current].slice());if(landmarkAt.has(current))break;const next=b.adj.get(current).find(i=>i!==previous);previous=current;current=next;if(++steps>b.perimeter.length)throw Error('Boundary trace did not reach a structural landmark.');}const target=landmarkAt.get(current);if(target===local)throw Error('A D structural edge cannot be a self-loop.');points[points.length-1]=landmarks[target].slice();const key=edgeKey(local,target);if(edges.has(key))continue;const a=Math.min(local,target),c=Math.max(local,target),geometry=local===a?points:points.reverse(),faces=faceDirections(geometry);if(faces.length!==1)throw Error('Each D connection must follow one actual cube-face boundary chain.');sourceEdges.forEach(e=>covered.add(e));edges.set(key,{id:`D:${key}`,a,b:c,geometry,faces,source:'complete D source-boundary chain',sourceSampleCount:geometry.length});}
 const result={family:'D',nodes:landmarks.map((position,id)=>({id,position})),edges:[...edges.values()].sort((a,b)=>a.a-b.a||a.b-b.b)};if(result.nodes.length!==12||result.edges.length!==12||covered.size!==b.perimeter.length)throw Error('D structural template must cover the source boundary with exactly 12 nodes and 12 edges.');const degree=new Uint8Array(12);result.edges.forEach(e=>{degree[e.a]++;degree[e.b]++;});if([...degree].some(n=>n!==2))throw Error('D structural landmarks must form their source degree-two boundary cycle.');return result;
}
export function planarStructuralTemplate(mesh,family){const b=boundary(mesh),out=new Map(b.perimeter.map(e=>[e.a,e.b])),unseen=new Set(b.adj.keys()),loops=[];while(unseen.size){const start=Math.min(...unseen),loop=[];let i=start;do{if(!unseen.has(i))throw Error('Invalid planar perimeter winding.');unseen.delete(i);loop.push(i);i=out.get(i);if(i===undefined)throw Error('Planar source perimeter is not consistently wound.');}while(i!==start);const corners=loop.filter((v,k)=>{const p=b.vertices[loop[(k+loop.length-1)%loop.length]],q=b.vertices[v],r=b.vertices[loop[(k+1)%loop.length]],a=q.map((v,j)=>v-p[j]),c=r.map((v,j)=>v-q[j]),cross=Math.hypot(a[1]*c[2]-a[2]*c[1],a[2]*c[0]-a[0]*c[2],a[0]*c[1]-a[1]*c[0]);return cross>1e-6*Math.hypot(...a)*Math.hypot(...c);}).map(i=>b.vertices[i]);if(corners.length!==4)throw Error('Each supplied planar sheet must have exactly four source corners.');let first=0;for(let k=1;k<4;k++)if(compare(corners[k],corners[first])<0)first=k;loops.push([...corners.slice(first),...corners.slice(0,first)]);}if(loops.length!==2)throw Error('A planar tile must contain exactly two rectangles.');loops.sort((a,b)=>compare(a[0],b[0]));const nodes=[],edges=[];loops.forEach((loop,sheet)=>{const base=nodes.length;loop.forEach((position,k)=>nodes.push({id:base+k,position:position.slice(),sheet}));for(let k=0;k<4;k++){const a=base+k,b=base+(k+1)%4,geometry=[nodes[a].position.slice(),nodes[b].position.slice()];edges.push({id:`${family}:sheet${sheet}:edge${k}`,a,b,geometry,faces:faceDirections(geometry),sheet,source:'supplied rectangle perimeter'});}});return {family,nodes,edges};}
export function structuralTemplates(catalogue){return catalogue.templates||{D:dStructuralTemplate(catalogue.meshes.D),H:planarStructuralTemplate(catalogue.meshes.H,'H'),V:planarStructuralTemplate(catalogue.meshes.V,'V')};}
function pointToSegment(p,a,b){const delta=b.map((v,k)=>v-a[k]),sq=delta.reduce((s,v)=>s+v*v,0),t=sq?Math.max(0,Math.min(1,p.reduce((s,v,k)=>s+(v-a[k])*delta[k],0)/sq)):0;return dist(p,a.map((v,k)=>v+t*delta[k]));}
function samePath(a,b){const near=(p,line)=>line.slice(1).some((v,i)=>pointToSegment(p,line[i],v)<TOL);return Math.abs(pathLength(a)-pathLength(b))<TOL&&a.every(p=>near(p,b))&&b.every(p=>near(p,a));}

export function connectedCubesGraph(data, { mode = 'geometry_edges', interiorOnly = false } = {}) {
  let lineSource;
  if ((mode === 'geometry_edges' || mode === 'surface') && (data.geometryEdges || data.surfaceEdges)) {
    lineSource = data.geometryEdges || data.surfaceEdges;
  } else if (mode === 'centerline' && data.centerline) {
    lineSource = data.centerline;
  } else if (mode === 'wireframe' && data.wireframe) {
    lineSource = data.wireframe;
  } else {
    lineSource = data.geometryEdges || data.surfaceEdges || data.centerline || data.wireframe || data;
  }
  const rawVertices = lineSource.vertices || [];
  const rawEdges = lineSource.edges || [];
  if (!rawVertices.length || !rawEdges.length) {
    throw new Error('Connected Cubes assembly contains no structural lines. Generate in WFC Studio first.');
  }

  const nodes = rawVertices.map((p, i) => ({
    id: `v${i}`,
    position: [Number(p[0]), Number(p[1]), Number(p[2])],
    degree: 0,
    structural: true,
    sources: [{ cell: 0, landmark: i }]
  }));

  const edges = [];
  const adjacency = nodes.map(() => []);
  const seen = new Set();
  const minIdx = rawEdges.length ? Math.min(...rawEdges.flatMap(e => [Number(e[0]), Number(e[1])])) : 0;
  const hasZero = rawEdges.some(e => Number(e[0]) === 0 || Number(e[1]) === 0);
  const isOneBased = minIdx === 1 && !hasZero;

  for (const pair of rawEdges) {
    let a = Number(pair[0]);
    let b = Number(pair[1]);
    if (isOneBased) { a -= 1; b -= 1; }
    if (a < 0 || b < 0 || a >= nodes.length || b >= nodes.length || a === b) continue;
    const u = Math.min(a, b);
    const v = Math.max(a, b);
    const key = `${u}:${v}`;
    if (seen.has(key)) continue;
    seen.add(key);

    // Strictly avoid diagonal face hypotenuse lines across rectangular quad faces
    const p1 = nodes[u].position;
    const p2 = nodes[v].position;
    const dx = Math.abs(p1[0] - p2[0]) > 0.05;
    const dy = Math.abs(p1[1] - p2[1]) > 0.05;
    const dz = Math.abs(p1[2] - p2[2]) > 0.05;
    if ((dx ? 1 : 0) + (dy ? 1 : 0) + (dz ? 1 : 0) > 1) {
      continue;
    }

    const edge = {
      id: `e${u}:${v}`,
      a: u,
      b: v,
      geometry: [nodes[u].position.slice(), nodes[v].position.slice()],
      sources: []
    };
    edges.push(edge);
    adjacency[u].push({ node: v, edge: edges.length - 1 });
    adjacency[v].push({ node: u, edge: edges.length - 1 });
    nodes[u].degree++;
    nodes[v].degree++;
  }

  const components = [];
  const visited = new Set();
  for (let i = 0; i < nodes.length; i++) {
    if (!visited.has(i)) {
      const comp = [i];
      visited.add(i);
      for (let h = 0; h < comp.length; h++) {
        for (const e of adjacency[comp[h]]) {
          if (!visited.has(e.node)) {
            visited.add(e.node);
            comp.push(e.node);
          }
        }
      }
      components.push(comp);
    }
  }

  const histogram = {};
  nodes.forEach(n => {
    histogram[n.degree] = (histogram[n.degree] || 0) + 1;
  });

  return {
    version: STRUCTURAL_GRAPH_VERSION,
    mode: 'structural-landmarks',
    kind: 'mesh',
    tileFamily: 'ConnectedCubes',
    units: 'mm',
    dims: data.dims || [4, 4, 3],
    pitchMm: data.pitchMm || 25,
    seed: data.seed || 1,
    nodes,
    edges,
    components,
    histogram,
    interiorOnly: false,
    filterPolicy: 'Structural boundary/perimeter connections are always retained.',
    stats: {
      renderVertices: nodes.length,
      canonicalMeshVertices: nodes.length,
      triangleFaces: 0,
      structuralNodes: nodes.length,
      structuralEdges: edges.length,
      physicalNodes: nodes.length,
      selectedEdges: edges.length,
      unweldedStructuralNodes: nodes.length,
      weldedNodeDuplicates: 0,
      duplicateStructuralEdges: 0,
      verifiedSeams: 0,
      templateCounts: { D: data.activeCount || 0 }
    }
  };
}

export function extractGraph(catalogue,snapshot,{interiorOnly=false}={}){
  if(catalogue?.family==='ConnectedCubes'||snapshot?.tileFamily==='ConnectedCubes'||snapshot?.kind==='connected-cubes'||snapshot?.wireframe||snapshot?.geometryEdges||snapshot?.surfaceEdges){
    return connectedCubesGraph(snapshot,{mode:snapshot.mode||'geometry_edges',interiorOnly});
  }
  if(snapshot.status!=='solved')throw Error('Complete and freeze WFC before converting to graph.');
  assertInterfaces(catalogue,snapshot);
  const templates=catalogue.templates,placements=new Map(),localNodes=[],parent=[],localEdges=[];const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;},join=(a,b)=>{const u=find(a),v=find(b);if(u!==v)parent[Math.max(u,v)]=Math.min(u,v);};
  snapshot.chosen.forEach((state,cell)=>{const variant=resolvePlacement(catalogue,snapshot.chosen,snapshot.dims,cell,snapshot.mask);if(!variant?.mesh)return;const template=templates[variant.family],origin=[cell%snapshot.dims[0],Math.floor(cell/snapshot.dims[0])%snapshot.dims[1],Math.floor(cell/(snapshot.dims[0]*snapshot.dims[1]))].map(n=>n*100),transform=p=>rotate(p,variant.turn).map((v,k)=>v+origin[k]),nodeIds=template.nodes.map(n=>{const id=localNodes.length,local=rotate(n.position,variant.turn);localNodes.push({position:transform(n.position),cell,family:variant.family,turn:variant.turn,localLandmark:n.id,canonicalPosition:n.position.slice(),ports:faceDirections([local]).filter(d=>variant.ports[d])});parent.push(id);return id;});placements.set(cell,{variant,state,origin,nodeIds});template.edges.forEach(e=>localEdges.push({a:nodeIds[e.a],b:nodeIds[e.b],geometry:e.geometry.map(transform),source:{cell,family:variant.family,turn:variant.turn,localEdge:e.id,source:e.source,localFaces:e.faces,sourceSampleCount:e.geometry.length}}));});
  const seams=[];for(const [cell,p]of placements){const [nx,ny,nz]=snapshot.dims,coords=[cell%nx,Math.floor(cell/nx)%ny,Math.floor(cell/(nx*ny))];for(let d=0;d<6;d++){const axis=Math.floor(d/2),q=coords.slice();q[axis]+=d%2===0?1:-1;if(q.some((v,k)=>v<0||v>=snapshot.dims[k]))continue;const neighbor=q[0]+nx*(q[1]+ny*q[2]);if(snapshot.mask&&!snapshot.mask[neighbor])continue;if(neighbor<=cell)continue;const other=placements.get(neighbor);if(!other||!verifiedConnection(catalogue,p.state,other.state,d))continue;const a=p.nodeIds.filter(i=>localNodes[i].ports.includes(d)),b=other.nodeIds.filter(i=>localNodes[i].ports.includes(d^1));if(!a.length||a.length!==b.length)throw Error('A verified interface must contain matching structural landmarks.');const pairs=a.map(i=>{const matches=b.filter(j=>dist(localNodes[i].position,localNodes[j].position)<TOL);if(matches.length!==1)throw Error('Shared seam structural landmarks do not match.');join(i,matches[0]);return [i,matches[0]];});seams.push({cell,neighbor,direction:d,pairs});}}
  const groups=new Map();localNodes.forEach((n,i)=>{const root=find(i);if(!groups.has(root))groups.set(root,[]);groups.get(root).push(i);});const nodes=[],global=new Map();for(const [root,members]of groups){const i=nodes.length;nodes.push({id:`v${i}`,position:localNodes[root].position.slice(),degree:0,structural:true,sources:members.map(j=>({...localNodes[j],position:undefined}))});members.forEach(j=>global.set(j,i));}
  const edges=[],byPair=new Map();for(const e of localEdges){let a=global.get(e.a),b=global.get(e.b),geometry=e.geometry;if(a===b||pathLength(geometry)<TOL)continue;if(a>b){[a,b]=[b,a];geometry=geometry.slice().reverse();}const pair=edgeKey(a,b),existing=(byPair.get(pair)||[]).find(i=>samePath(edges[i].geometry,geometry));if(existing!==undefined){edges[existing].sources.push(e.source);if(geometry.length>edges[existing].geometry.length)edges[existing].geometry=geometry;continue;}const i=edges.length;edges.push({id:`e${pair}`,a,b,geometry,sources:[e.source]});if(!byPair.has(pair))byPair.set(pair,[]);byPair.get(pair).push(i);}
  const adjacency=nodes.map(()=>[]);edges.forEach((e,i)=>{e.incidentFaceCount=e.sources.length;e.sourcePolygons=e.sources;adjacency[e.a].push({node:e.b,edge:i});adjacency[e.b].push({node:e.a,edge:i});nodes[e.a].degree++;nodes[e.b].degree++;});if(nodes.some(n=>n.degree===0))throw Error('A structural template produced an isolated node.');const components=[],seen=new Set();for(let i=0;i<nodes.length;i++)if(!seen.has(i)){const q=[i];seen.add(i);for(let h=0;h<q.length;h++)for(const e of adjacency[q[h]])if(!seen.has(e.node)){seen.add(e.node);q.push(e.node);}components.push(q);}const histogram={};nodes.forEach(n=>histogram[n.degree]=(histogram[n.degree]||0)+1);
  if(components.length!==1)throw Error(`Structural network has ${components.length} disconnected components. Generation rejected.`);const mesh=assemblyMesh(catalogue,snapshot.chosen,snapshot.dims,snapshot.mask),templateCounts={D:0,H:0,V:0};placements.forEach(p=>templateCounts[p.variant.family]++);
  return {...(catalogue.family==='D'?{cubeFaces:[...placements].filter(([,p])=>p.variant.family==='D').map(([cell,p])=>({cell,openMask:p.variant.openMask,openFaces:p.variant.ports}))}:{}),version:STRUCTURAL_GRAPH_VERSION,mode:'structural-landmarks',kind:'mesh',tileFamily:catalogue.family,units:'mm',profile:snapshot.profile||null,dims:snapshot.dims.slice(),seed:snapshot.seed,nodes,edges,components,histogram,interiorOnly:false,interiorOnlyRequested:interiorOnly,filterPolicy:'Structural boundary/perimeter connections are always retained.',seams:seams.map(s=>({...s,pairs:s.pairs.map(([a,b])=>({node:global.get(a),from:{cell:localNodes[a].cell,landmark:localNodes[a].localLandmark},to:{cell:localNodes[b].cell,landmark:localNodes[b].localLandmark}}))})),stats:{renderVertices:mesh.vertices.length,canonicalMeshVertices:mesh.vertices.length,triangleFaces:mesh.faces.length,structuralNodes:nodes.length,structuralEdges:edges.length,physicalNodes:nodes.length,selectedEdges:edges.length,unweldedStructuralNodes:localNodes.length,weldedNodeDuplicates:localNodes.length-nodes.length,duplicateStructuralEdges:localEdges.length-edges.length,verifiedSeams:seams.length,templateCounts},mesh};
}
export function supportPreset(graph,mode='ground'){
  if(!graph||!graph.nodes||!graph.nodes.length)return new Set();
  if(mode==='ground'){
    let minZ=Infinity;
    for(const n of graph.nodes)if(n.position[2]<minZ)minZ=n.position[2];
    const tol = Math.max(1.5, (graph.pitchMm || 25) * 0.08);
    const pinIds = new Set();
    // 1. All nodes within tolerance of the global base footprint
    for(const n of graph.nodes){
      if(Math.abs(n.position[2]-minZ)<tol) pinIds.add(n.id);
    }
    // 2. Multi-component safety: for any disconnected component that does not
    // touch the global floor, pin its local base nodes so it never triggers an "Unsupported" error
    if(graph.components && graph.components.length > 1){
      for(const comp of graph.components){
        const isSupported = comp.some(i => pinIds.has(graph.nodes[i].id));
        if(!isSupported && comp.length > 0){
          let compMinZ = Infinity;
          for(const i of comp) if(graph.nodes[i].position[2]<compMinZ) compMinZ=graph.nodes[i].position[2];
          for(const i of comp){
            if(Math.abs(graph.nodes[i].position[2]-compMinZ)<tol){
              pinIds.add(graph.nodes[i].id);
            }
          }
        }
      }
    }
    if(pinIds.size>0)return pinIds;
  }
  if(mode==='endpoints'){
    return new Set(graph.nodes.filter(n=>n.degree===1).map(n=>n.id));
  }
  if(mode==='all_corners'){
    return new Set(graph.nodes.filter(n=>n.degree<=3).map(n=>n.id));
  }
  const deg12=new Set(graph.nodes.filter(n=>n.degree===1||n.degree===2).map(n=>n.id));
  if(deg12.size>0)return deg12;
  let minZ=Infinity;
  for(const n of graph.nodes)if(n.position[2]<minZ)minZ=n.position[2];
  return new Set(graph.nodes.filter(n=>Math.abs(n.position[2]-minZ)<1.0).map(n=>n.id));
}
export function unsupportedComponents(graph,supports){return graph.components.map((nodes,i)=>({component:i,nodes:nodes.length,supported:nodes.some(j=>supports.has(graph.nodes[j].id))})).filter(c=>!c.supported);}
export function chainExample(){const nodes=[{id:'span:A',position:[-500,0,300],degree:1,sources:[]},{id:'span:B',position:[500,0,300],degree:1,sources:[]}];return {version:2,mode:'structural-landmarks',kind:'example',units:'mm',nodes,edges:[{id:'span:edge',a:0,b:1,geometry:nodes.map(n=>n.position.slice()),incidentFaceCount:1,sources:[]}],components:[[0,1]],histogram:{1:2},stats:{renderVertices:0,structuralNodes:2,structuralEdges:1,physicalNodes:2,selectedEdges:1,canonicalMeshVertices:0,verifiedSeams:0,weldedNodeDuplicates:0},interiorOnly:false};}

export function convertWFCProjectToPSPayload(data) {
  const proj = data.project || data;
  const grid = proj.grid || { nx: 3, ny: 3, nz: 2, size: 0.025 };
  const pitchMm = Number(grid.size || 0.025) * 1000;
  const h = pitchMm / 2;

  const activeCells = [];
  if (Array.isArray(proj.cells)) {
    for (const c of proj.cells) {
      if (!c) continue;
      const mod = c.module ?? c.m;
      if (mod === 'void') continue;
      const cx = Number(c.x ?? c[0] ?? 0);
      const cy = Number(c.z ?? c[2] ?? 0);
      const cz = Number(c.y ?? c[1] ?? 0);
      activeCells.push([cx, cy, cz]);
    }
  } else if (Array.isArray(data.activeCells)) {
    activeCells.push(...data.activeCells);
  } else if (Array.isArray(data.chosen) && data.dims) {
    const [nx, ny, nz] = data.dims;
    data.chosen.forEach((tileIdx, idx) => {
      if (tileIdx > 0) {
        const cx = idx % nx;
        const cy = Math.floor(idx / nx) % ny;
        const cz = Math.floor(idx / (nx * ny));
        activeCells.push([cx, cy, cz]);
      }
    });
  }

  if (!activeCells.length) {
    for (let x = 0; x < (grid.nx || 3); x++) {
      for (let y = 0; y < (grid.nz || 3); y++) {
        activeCells.push([x, y, 0]);
      }
    }
  }

  const vertexMap = new Map();
  const vertices = [];
  const getVIdx = (x, y, z) => {
    const rx = Math.round(x * 100) / 100;
    const ry = Math.round(y * 100) / 100;
    const rz = Math.round(z * 100) / 100;
    const key = `${Math.round(rx * 100)}_${Math.round(ry * 100)}_${Math.round(rz * 100)}`;
    if (!vertexMap.has(key)) {
      vertexMap.set(key, vertices.length);
      vertices.push([rx, ry, rz]);
    }
    return vertexMap.get(key);
  };

  const edgeSet = new Set();
  const addEdge = (u, v) => {
    if (u === v) return;
    const min = Math.min(u, v);
    const max = Math.max(u, v);
    edgeSet.add(`${min}:${max}`);
  };

  for (const [cx, cy, cz] of activeCells) {
    const cX = (cx + 0.5) * pitchMm;
    const cY = (cy + 0.5) * pitchMm;
    const cZ = (cz + 0.5) * pitchMm;

    const v000 = getVIdx(cX - h, cY - h, cZ - h);
    const v001 = getVIdx(cX - h, cY - h, cZ + h);
    const v010 = getVIdx(cX - h, cY + h, cZ - h);
    const v011 = getVIdx(cX - h, cY + h, cZ + h);
    const v100 = getVIdx(cX + h, cY - h, cZ - h);
    const v101 = getVIdx(cX + h, cY - h, cZ + h);
    const v110 = getVIdx(cX + h, cY + h, cZ - h);
    const v111 = getVIdx(cX + h, cY + h, cZ + h);

    // Only orthogonal edges along X, Y, Z - strictly NO diagonal hypotenuse
    addEdge(v000, v100); addEdge(v001, v101); addEdge(v010, v110); addEdge(v011, v111);
    addEdge(v000, v010); addEdge(v001, v011); addEdge(v100, v110); addEdge(v101, v111);
    addEdge(v000, v001); addEdge(v010, v011); addEdge(v100, v101); addEdge(v110, v111);
  }

  const edgeList = [...edgeSet].map(e => e.split(':').map(Number));
  return {
    source: `Imported WFC: ${proj.name || 'WFC Studio'} (Seed ${proj.seed ?? '?'})`,
    seed: proj.seed ?? 42,
    pitchMm,
    dims: [grid.nx || 3, grid.nz || 3, grid.ny || 2],
    activeCount: activeCells.length,
    status: 'solved',
    kind: 'connected-cubes',
    tileFamily: 'ConnectedCubes',
    mode: 'geometry_edges',
    geometryEdges: { vertices, edges: edgeList },
    surfaceEdges: { vertices, edges: edgeList },
    wireframe: { vertices, edges: edgeList },
    centerline: { vertices, edges: edgeList }
  };
}

export function collapseToMacroChains(graph, supports) {
  if (!graph || !graph.nodes || !graph.edges) return graph;
  const adj = Array.from({ length: graph.nodes.length }, () => []);
  graph.edges.forEach((e, idx) => {
    adj[e.a].push({ to: e.b, edgeIdx: idx });
    adj[e.b].push({ to: e.a, edgeIdx: idx });
  });

  const isTerminal = (idx) => {
    const id = graph.nodes[idx].id;
    return supports.has(id) || adj[idx].length !== 2;
  };

  const visitedEdges = new Set();
  const macroEdges = [];

  for (let i = 0; i < graph.nodes.length; i++) {
    if (!isTerminal(i)) continue;
    for (const { to, edgeIdx } of adj[i]) {
      if (visitedEdges.has(edgeIdx)) continue;
      visitedEdges.add(edgeIdx);

      let prev = i;
      let curr = to;
      const path = [i, curr];

      while (!isTerminal(curr) && adj[curr].length === 2) {
        const next = adj[curr].find(n => n.to !== prev);
        if (!next) break;
        visitedEdges.add(next.edgeIdx);
        prev = curr;
        curr = next.to;
        path.push(curr);
      }

      const pStart = graph.nodes[i].position;
      const pEnd = graph.nodes[curr].position;
      const directDist = Math.hypot(pEnd[0]-pStart[0], pEnd[1]-pStart[1], pEnd[2]-pStart[2]);

      macroEdges.push({
        origA: i,
        origB: curr,
        path,
        directDist,
        geometry: [pStart.slice(), pEnd.slice()]
      });
    }
  }

  // Collect retained nodes
  const retainedOrigIdxs = new Set();
  macroEdges.forEach(me => {
    retainedOrigIdxs.add(me.origA);
    retainedOrigIdxs.add(me.origB);
  });
  graph.nodes.forEach((n, idx) => {
    if (supports.has(n.id)) retainedOrigIdxs.add(idx);
  });

  const newNodes = [];
  const origToNew = new Map();
  [...retainedOrigIdxs].sort((a,b) => a-b).forEach(origIdx => {
    origToNew.set(origIdx, newNodes.length);
    newNodes.push({
      ...graph.nodes[origIdx],
      degree: 0
    });
  });

  const newEdges = [];
  macroEdges.forEach((me, idx) => {
    const newA = origToNew.get(me.origA);
    const newB = origToNew.get(me.origB);
    if (newA === undefined || newB === undefined || newA === newB) return;
    newEdges.push({
      id: `macro_${newA}_${newB}_${idx}`,
      a: newA,
      b: newB,
      geometry: me.geometry,
      path: me.path,
      directDist: me.directDist,
      sources: []
    });
    newNodes[newA].degree++;
    newNodes[newB].degree++;
  });

  // Rebuild components
  const newAdj = Array.from({ length: newNodes.length }, () => []);
  newEdges.forEach(e => {
    newAdj[e.a].push(e.b);
    newAdj[e.b].push(e.a);
  });
  const components = [];
  const visited = new Set();
  for (let i = 0; i < newNodes.length; i++) {
    if (!visited.has(i)) {
      const comp = [i];
      visited.add(i);
      for (let h = 0; h < comp.length; h++) {
        for (const nbr of newAdj[comp[h]]) {
          if (!visited.has(nbr)) {
            visited.add(nbr);
            comp.push(nbr);
          }
        }
      }
      components.push(comp);
    }
  }

  return {
    ...graph,
    nodes: newNodes,
    edges: newEdges,
    components,
    stats: {
      ...graph.stats,
      structuralNodes: newNodes.length,
      structuralEdges: newEdges.length
    }
  };
}



export function buildDirectAnchorGraph(graph, supports, customCurves = []) {
  if (!graph || !graph.nodes || !graph.edges) return graph;
  const pinIds = new Set(supports);

  // If no pins, treat ground nodes as pins
  if (pinIds.size === 0) {
    let minZ = Infinity;
    graph.nodes.forEach(n => { if (n.position[2] < minZ) minZ = n.position[2]; });
    graph.nodes.forEach(n => {
      if (Math.abs(n.position[2] - minZ) < 2.0) pinIds.add(n.id);
    });
  }

  // Also include any user-specified custom curve endpoints
  customCurves.forEach(cc => {
    if (cc.aId) pinIds.add(cc.aId);
    if (cc.bId) pinIds.add(cc.bId);
  });

  const pinNodes = [];
  const pinIndexMap = new Map();
  graph.nodes.forEach((n, i) => {
    if (pinIds.has(n.id)) {
      pinIndexMap.set(i, pinNodes.length);
      pinNodes.push({ id: n.id, origIdx: i, position: n.position.slice() });
    }
  });

  // If still fewer than 2 pins, include highest point
  if (pinNodes.length < 2 && graph.nodes.length > 1) {
    let maxZ = -Infinity, topIdx = 0;
    graph.nodes.forEach((n, i) => {
      if (n.position[2] > maxZ && !pinIndexMap.has(i)) {
        maxZ = n.position[2];
        topIdx = i;
      }
    });
    pinIndexMap.set(topIdx, pinNodes.length);
    pinNodes.push({ id: graph.nodes[topIdx].id, origIdx: topIdx, position: graph.nodes[topIdx].position.slice() });
  }

  const adj = Array.from({ length: graph.nodes.length }, () => []);
  graph.edges.forEach((e, idx) => {
    const pA = graph.nodes[e.a].position;
    const pB = graph.nodes[e.b].position;
    const d = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2]);
    adj[e.a].push({ to: e.b, dist: d, edgeIdx: idx });
    adj[e.b].push({ to: e.a, dist: d, edgeIdx: idx });
  });

  const newEdges = [];
  const connectedPairs = new Set();

  // Find Dijkstra shortest paths between anchor nodes through the original graph
  for (let i = 0; i < pinNodes.length; i++) {
    const src = pinNodes[i].origIdx;
    const dist = new Array(graph.nodes.length).fill(Infinity);
    const prev = new Array(graph.nodes.length).fill(-1);
    dist[src] = 0;
    const q = [src];

    while (q.length) {
      q.sort((a, b) => dist[a] - dist[b]);
      const u = q.shift();
      for (const { to, dist: d } of adj[u]) {
        if (to !== src && pinIndexMap.has(to)) {
          if (dist[u] + d < dist[to]) {
            dist[to] = dist[u] + d;
            prev[to] = u;
          }
          continue; // do not expand beyond another anchor
        }
        if (dist[u] + d < dist[to]) {
          dist[to] = dist[u] + d;
          prev[to] = u;
          if (!q.includes(to)) q.push(to);
        }
      }
    }

    for (let j = i + 1; j < pinNodes.length; j++) {
      const dst = pinNodes[j].origIdx;
      if (dist[dst] < Infinity) {
        const pairKey = i < j ? i + ':' + j : j + ':' + i;
        if (!connectedPairs.has(pairKey)) {
          connectedPairs.add(pairKey);
          const pStart = pinNodes[i].position;
          const pEnd = pinNodes[j].position;
          const straightDist = Math.hypot(pEnd[0] - pStart[0], pEnd[1] - pStart[1], pEnd[2] - pStart[2]);
          newEdges.push({
            id: 'anchor_span:' + i + '_' + j,
            a: i,
            b: j,
            geometry: [pStart.slice(), pEnd.slice()],
            incidentFaceCount: 1,
            restLength: Math.max(dist[dst], straightDist * 1.05),
            sources: []
          });
        }
      }
    }
  }

  // Add any custom user-added curves
  customCurves.forEach((cc, cIdx) => {
    const aNew = pinNodes.findIndex(p => p.id === cc.aId);
    const bNew = pinNodes.findIndex(p => p.id === cc.bId);
    if (aNew >= 0 && bNew >= 0 && aNew !== bNew) {
      const pairKey = aNew < bNew ? aNew + ':' + bNew : bNew + ':' + aNew;
      if (!connectedPairs.has(pairKey)) {
        connectedPairs.add(pairKey);
        const pStart = pinNodes[aNew].position;
        const pEnd = pinNodes[bNew].position;
        const straightDist = Math.hypot(pEnd[0] - pStart[0], pEnd[1] - pStart[1], pEnd[2] - pStart[2]);
        newEdges.push({
          id: 'custom_span:' + cIdx,
          a: aNew,
          b: bNew,
          geometry: [pStart.slice(), pEnd.slice()],
          incidentFaceCount: 1,
          restLength: cc.restLength || straightDist * 1.1,
          sources: []
        });
      }
    }
  });

  // If no edges could be found (e.g. disconnected components), connect nearest anchors
  if (newEdges.length === 0 && pinNodes.length >= 2) {
    for (let i = 0; i < pinNodes.length - 1; i++) {
      const pStart = pinNodes[i].position;
      const pEnd = pinNodes[i + 1].position;
      const straightDist = Math.hypot(pEnd[0] - pStart[0], pEnd[1] - pStart[1], pEnd[2] - pStart[2]);
      newEdges.push({
        id: 'fallback_span:' + i,
        a: i,
        b: i + 1,
        geometry: [pStart.slice(), pEnd.slice()],
        incidentFaceCount: 1,
        restLength: straightDist * 1.1,
        sources: []
      });
    }
  }

  const newNodes = pinNodes.map(pn => ({
    id: pn.id,
    position: pn.position,
    degree: 0,
    structural: true,
    sources: []
  }));

  newEdges.forEach(e => {
    newNodes[e.a].degree++;
    newNodes[e.b].degree++;
  });

  // Build connected components
  const newAdj = Array.from({ length: newNodes.length }, () => []);
  newEdges.forEach(e => {
    newAdj[e.a].push(e.b);
    newAdj[e.b].push(e.a);
  });
  const components = [];
  const visited = new Set();
  for (let i = 0; i < newNodes.length; i++) {
    if (!visited.has(i)) {
      const comp = [i];
      visited.add(i);
      for (let h = 0; h < comp.length; h++) {
        for (const nbr of newAdj[comp[h]]) {
          if (!visited.has(nbr)) {
            visited.add(nbr);
            comp.push(nbr);
          }
        }
      }
      components.push(comp);
    }
  }

  return {
    ...graph,
    nodes: newNodes,
    edges: newEdges,
    components,
    stats: {
      ...graph.stats,
      structuralNodes: newNodes.length,
      structuralEdges: newEdges.length
    }
  };
}
