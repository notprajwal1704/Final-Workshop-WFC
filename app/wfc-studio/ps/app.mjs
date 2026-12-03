import {ConnectionDebug} from './connection-debug.mjs';
import {resolvePlacement,neighborCell} from './magic-cube.mjs';
import {drawTilePreview,bindFamilyUI} from './family-ui.mjs';
import * as THREE from 'three';
import {OrbitControls} from './vendor/OrbitControls.js';
import {makeCatalogue,COLORS} from './geometry.mjs';
import {Output} from './io.mjs';
import {PSController} from './ps-controller.mjs';
import {convertWFCProjectToPSPayload} from './graph.mjs';
import {StackUI} from './stack-ui.mjs';
const $=id=>document.getElementById(id);
const notify=message=>{$('notification').textContent=message;clearTimeout(notify.timer);notify.timer=setTimeout(()=>$('notification').textContent='',9000);};
let raw,catalogue,worker,snapshot=null,profile,playing=false,busy=false,budget=0,lastTime=0,generation=0,initialized=false,ps,stack;
let visibleLayers=new Set([0,1,2]),surfaceVisible=true,ghost=false;
const viewport=$('viewport'),scene=new THREE.Scene();scene.background=new THREE.Color('#f4f7f3');const connectionDebug=new ConnectionDebug(scene);
const camera=new THREE.PerspectiveCamera(36,1,.1,100000);camera.up.set(0,0,1);
let renderer;try{renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true,alpha:false});}catch(e){$('state').textContent='WebGL is unavailable';$('event').textContent=e.message;throw e;}
renderer.setClearColor(0xf4f7f3);renderer.setPixelRatio(Math.min(devicePixelRatio,2));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;viewport.append(renderer.domElement);
const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.dampingFactor=.08;controls.screenSpacePanning=true;controls.minDistance=30;controls.maxDistance=30000;
scene.add(new THREE.HemisphereLight(0xffffff,0xe5e7e2,2.1));const light=new THREE.DirectionalLight(0xffffff,2.2);light.castShadow=true;light.shadow.mapSize.set(2048,2048);light.shadow.normalBias=.8;light.shadow.bias=-.00015;light.shadow.radius=5;scene.add(light,light.target);
const floor=new THREE.Mesh(new THREE.PlaneGeometry(30000,30000),new THREE.ShadowMaterial({color:0x7c8c7a,opacity:.12}));floor.position.z=-1;floor.receiveShadow=true;scene.add(floor);
const surfaces=new THREE.Group(),helpers=new THREE.Group(),previewGroup=new THREE.Group();scene.add(surfaces,helpers,previewGroup);let meshes=[],magicMeshes=new Map(),outlines,grid,points;
const highlight=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(98,98,98)),new THREE.LineBasicMaterial({color:0xaab9a6,transparent:true,opacity:.3,depthTest:false}));scene.add(highlight);highlight.visible=false;
const output=new Output(notify,renderer.domElement);output.onStopped=()=>{$('record').textContent='● Record Video';$('record').classList.remove('recording');};
window._psController=ps=new PSController({scene,camera,renderer,controls,output,notify,viewport,getAssembly:()=>({catalogue,snapshot}),getAssemblyGeometryMesh:()=>surfaces.children.find(c=>c.name==='ConnectedCubes_GeometryMesh')||null,pauseWFC:()=>{playing=false;$('play').textContent='▶ Play';},setMesh:(isGhost,visible)=>{ghost=isGhost;surfaceVisible=visible;connectionDebug.group.visible=$('connection-debug').checked&&ps?.mode==='assembly';surfaces.visible=visible;if(isGhost)highlight.visible=false;const isCC=raw?.selectedFamily==='CONNECTED_CUBES'||snapshot?.kind==='connected-cubes';const userOp=$('mesh-opacity')?Number($('mesh-opacity').value)/100:(isCC?0.75:0.11);for(const m of [...meshes,...magicMeshes.values(),...surfaces.children]){if(m){m.traverse?.(node=>{if(node?.material){const mats=Array.isArray(node.material)?node.material:[node.material];for(const mat of mats){if(mat){mat.transparent=isGhost;mat.opacity=isGhost?userOp:1;mat.depthWrite=!isGhost||isCC;}}}});if(m.material){const mats=Array.isArray(m.material)?m.material:[m.material];for(const mat of mats){if(mat){mat.transparent=isGhost;mat.opacity=isGhost?userOp:1;mat.depthWrite=!isGhost||isCC;}}}}}if(outlines?.material)outlines.material.opacity=isGhost?.045:catalogue?.family==='D'?.72:.27;},floorAt:z=>{floor.position.z=z;},settingsChanged:()=>stack?.updatePresetStatus(),getConfiguration:()=>stack?.proof()});
window.ps=ps;
function resize(){const {width,height}=viewport.getBoundingClientRect();renderer.setSize(width,height);camera.aspect=width/height;camera.updateProjectionMatrix();}new ResizeObserver(resize).observe(viewport);
const position=(i,dims)=>[i%dims[0]*100,Math.floor(i/dims[0])%dims[1]*100,Math.floor(i/(dims[0]*dims[1]))*100];
function disposeGroup(group){for(const child of [...group.children]){group.remove(child);child.geometry?.dispose();if(Array.isArray(child.material))child.material.forEach(m=>m.dispose());else child.material?.dispose();child.dispose?.();}}
function gridGeometry(){const edges=new Map(),lines=[];if(!profile)return new THREE.BufferGeometry();profile.mask.forEach((active,i)=>{const z=Math.floor(i/(profile.dims[0]*profile.dims[1]));if(!active||!visibleLayers.has(z))return;const p=position(i,profile.dims);for(let axis=0;axis<3;axis++){const others=[0,1,2].filter(k=>k!==axis);for(const a of [0,100])for(const b of [0,100]){const u=p.slice();u[others[0]]+=a;u[others[1]]+=b;const v=u.slice();v[axis]+=100;const key=u.join()+':'+v.join();if(!edges.has(key)){edges.set(key,true);lines.push(...u,...v);}}}});const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(lines,3));return g;}
function updateGrid(){if(!grid)return;grid.geometry.dispose();grid.geometry=gridGeometry();grid.visible=$('grid').checked;}
function buildVisual(p){profile=p;updateConnectionDebug(null);disposeGroup(surfaces);disposeGroup(helpers);disposeGroup(previewGroup);meshes=[];magicMeshes=new Map();for(const variant of catalogue.variants){if(!variant.mesh){meshes.push(null);continue;}let g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(variant.mesh.vertices.flat(),3));g.setIndex(variant.mesh.faces.flat());if(catalogue.family==='D'){const flat=g.toNonIndexed();g.dispose();g=flat;}g.computeVertexNormals();const material=new THREE.MeshStandardMaterial({color:COLORS[variant.family],roughness:1,metalness:0,side:THREE.DoubleSide}),mesh=new THREE.InstancedMesh(g,material,p.activeCount);mesh.count=0;mesh.castShadow=true;mesh.frustumCulled=false;surfaces.add(mesh);meshes.push(mesh);}
 outlines=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:catalogue.family==='D'?0xffffff:0x66716b,vertexColors:catalogue.family==='D',transparent:true,opacity:catalogue.family==='D'?.72:.27}));surfaces.add(outlines);grid=new THREE.LineSegments(gridGeometry(),new THREE.LineBasicMaterial({color:0xbcc6c1,transparent:true,opacity:.16,depthWrite:false}));grid.visible=$('grid').checked;helpers.add(grid);
 points=new THREE.Points(new THREE.BufferGeometry(),new THREE.PointsMaterial({color:0xa7b7b5,size:2,sizeAttenuation:false,transparent:true,opacity:.45}));helpers.add(points);
 for(const l of p.layers){const geometry=new THREE.BoxGeometry(l.width*100,l.depth*100,100),material=new THREE.MeshBasicMaterial({color:0xaab9a6,transparent:true,opacity:.035,depthWrite:false}),box=new THREE.Mesh(geometry,material);box.position.set((l.x+l.width/2)*100,(l.y+l.depth/2)*100,(l.z+.5)*100);box.userData.layer=l.z;previewGroup.add(box);const line=new THREE.LineSegments(new THREE.EdgesGeometry(geometry),new THREE.LineBasicMaterial({color:0x9caba0,transparent:true,opacity:.35,depthWrite:false}));line.position.copy(box.position);line.userData.layer=l.z;previewGroup.add(line);}
 frame(p.dims);applyLayerVisibility();
}
function frame(dims){const center=new THREE.Vector3(...dims.map(n=>n*50)),diagonal=new THREE.Vector3(...dims.map(n=>n*100)).length(),distance=diagonal/(2*Math.tan(THREE.MathUtils.degToRad(camera.fov/2)))*Math.max(1,1/camera.aspect)*1.16;controls.target.copy(center);camera.position.copy(center).add(new THREE.Vector3(1.25,-1.7,1.15).normalize().multiplyScalar(distance));camera.near=Math.max(.1,diagonal/1000);camera.far=distance+diagonal*20;camera.updateProjectionMatrix();controls.update();light.position.copy(center).add(new THREE.Vector3(-diagonal*.4,-diagonal*.6,diagonal*1.8));light.target.position.copy(center);const r=diagonal*.65;Object.assign(light.shadow.camera,{left:-r,right:r,top:r,bottom:r,near:1,far:diagonal*4});light.shadow.camera.bottom=-r;light.shadow.camera.updateProjectionMatrix();floor.position.set(center.x,center.y,-1);}
function magicInstance(variant){const key=variant.openMask;if(magicMeshes.has(key))return magicMeshes.get(key);let g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(variant.mesh.vertices.flat(),3));g.setIndex(variant.mesh.faces.flat());const flat=g.toNonIndexed();g.dispose();g=flat;g.computeVertexNormals();const material=new THREE.MeshStandardMaterial({color:COLORS.D,roughness:1,metalness:0,side:THREE.DoubleSide,transparent:ghost,opacity:ghost?.11:1,depthWrite:!ghost}),mesh=new THREE.InstancedMesh(g,material,profile.activeCount);mesh.count=0;mesh.castShadow=true;mesh.frustumCulled=false;surfaces.add(mesh);magicMeshes.set(key,mesh);return mesh;}
function renderSnapshot(s){if(!s||!outlines||!s.chosen)return;const counters=meshes.map(()=>0),magicCounts=new Map(),edges=[],edgeColors=[],junctionEdges=[],junctionColors=[],unresolved=[],mat=new THREE.Matrix4();s.chosen.forEach((state,i)=>{const z=Math.floor(i/(s.dims[0]*s.dims[1]));if(!visibleLayers.has(z)||s.mask&&!s.mask[i])return;const p=position(i,s.dims);if(state<0){if(s.remaining[i]>0)unresolved.push(...p.map(v=>v+50));return;}const variant=resolvePlacement(catalogue,s.chosen,s.dims,i,s.mask);if(!variant?.mesh)return;mat.makeTranslation(...p);if(catalogue.family==='D'&&variant.family==='D'){const m=magicInstance(variant),n=magicCounts.get(variant.openMask)||0;m.setMatrixAt(n,mat);magicCounts.set(variant.openMask,n+1);}else meshes[state].setMatrixAt(counters[state]++,mat);for(const edge of variant.boundary)for(const j of edge){const target=catalogue.family==='D'&&variant.family==='D'?junctionEdges:edges;target.push(...variant.mesh.vertices[j].map((n,k)=>n+p[k]));if(catalogue.family==='D'){const c=new THREE.Color(COLORS[variant.family]);(variant.family==='D'?junctionColors:edgeColors).push(c.r,c.g,c.b);}}});meshes.forEach((m,i)=>{if(m){m.count=counters[i];m.instanceMatrix.needsUpdate=true;}});for(const v of junctionEdges)edges.push(v);for(const v of junctionColors)edgeColors.push(v);for(const [key,m]of magicMeshes){m.count=magicCounts.get(key)||0;m.instanceMatrix.needsUpdate=true;}outlines.geometry.dispose();outlines.geometry=new THREE.BufferGeometry();outlines.geometry.setAttribute('position',new THREE.Float32BufferAttribute(edges,3));if(catalogue.family==='D')outlines.geometry.setAttribute('color',new THREE.Float32BufferAttribute(edgeColors,3));points.geometry.dispose();points.geometry=new THREE.BufferGeometry();points.geometry.setAttribute('position',new THREE.Float32BufferAttribute(unresolved,3));highlight.position.set(...position(s.lastCell,s.dims).map(n=>n+50));highlight.visible=!ps.graph&&visibleLayers.has(Math.floor(s.lastCell/(s.dims[0]*s.dims[1])))&&(s.status==='running'||s.status==='ready');highlight.material.color.set(s.event.startsWith('Contradiction')?'#bc737b':'#aab9a6');surfaces.visible=surfaceVisible;updateConnectionDebug(s);}
function updateConnectionDebug(s=snapshot){const info=$('connection-debug-info'),on=$('connection-debug').checked;info.hidden=!on;if(!on){connectionDebug.clear();connectionDebug.group.visible=false;return;}connectionDebug.update(catalogue,s,visibleLayers);connectionDebug.group.visible=!ps.graph||ps.mode==='assembly';const audit=connectionDebug.audit;info.textContent=audit?audit.valid.length+' verified shared faces · '+audit.invalid.length+' invalid · '+audit.unresolved+' unresolved cells\nArrows: permitted primary directions. Green face: verified connection. Red face: invalid pair. Closed/inactive sides do not connect. Original tile coordinates only.':'Generate an assembly to inspect its directional interfaces.';info.dataset.validFaces=String(audit?.valid.length||0);info.dataset.invalidFaces=String(audit?.invalid.length||0);}
$('connection-debug').onchange=()=>updateConnectionDebug();
function applyLayerVisibility(){updateGrid();for(const object of previewGroup.children)object.visible=visibleLayers.has(object.userData.layer);ps.view.setVisibleLayers(visibleLayers);renderSnapshot(snapshot);previewGroup.visible=$('show-preview').checked;}
function drawSnapshot(s){snapshot=s;updateCubeInfo(s);ps.onWFC(s);renderSnapshot(s);$('progress').style.width=(s.resolved/s.total*100)+'%';$('state').textContent=s.status==='solved'?'Assembly complete':s.status==='ready'?'Ready to collapse':s.status==='running'?(playing?'Collapsing…':'Paused'):s.status==='limit'?'Search limit reached':'Impossible arrangement';$('event').textContent=s.event;$('counts').textContent=s.resolved+' / '+s.total+' resolved';$('stats').textContent=s.decisions+' decisions · '+s.backtracks+' backtracks · '+s.occupied+' occupied';$('export').disabled=s.status!=='solved';document.querySelector('.status').classList.toggle('error',s.event.startsWith('Contradiction')||['limit','unsatisfiable'].includes(s.status));if(['solved','unsatisfiable','limit'].includes(s.status)){playing=false;$('play').textContent='▶ Play';}stack?.updatePresetStatus();}
function updateCubeInfo(s){const info=$('cube-face-info');info.hidden=catalogue?.family!=='D';if(info.hidden)return;if(!s){info.textContent='8 original corners · 12 edges. Generate to inspect neighbour-driven openings. Cube corners have valency 3: choose manual supports before relaxation.';return;}const seed=s.preferences?.seedMode==='selected'?s.preferences.seedCell:s.dims.map((n,k)=>s.preferences?.seedMode==='top'&&k===2?n-1:Math.floor((n-1)/2)),cell=seed[0]+s.dims[0]*(seed[1]+s.dims[1]*seed[2]),v=resolvePlacement(catalogue,s.chosen,s.dims,cell,s.mask),names=['+X','−X','+Y','−Y','+Z','−Z'];info.textContent='Seed cube '+seed.map(n=>n+1).join(', ')+' · '+names.map((name,d)=>name+': '+(v?.ports[d]?'open':'closed')).join(' · ')+'\nOpen only at verified connections. Outer/void faces remain closed. Choose manual supports for original degree-3 corners.';}
function cancelGeneration(){worker?.terminate();worker=null;snapshot=null;initialized=false;playing=false;busy=false;generation++;ps.invalidate();$('export').disabled=true;highlight.visible=false;document.querySelector('.status').classList.remove('error');}
function loadConnectedCubesSnapshot(mode='geometry_edges'){
  const saved=localStorage.getItem('ps4_imported_wfc') || localStorage.getItem('wfc_cube_connected_last_outcome');
  if(saved){
    try{
      const data=JSON.parse(saved);
      if(data&&(data.geometryEdges||data.surfaceEdges||data.wireframe||data.centerline||data.vertices)){
        return {...data,status:'solved',kind:'connected-cubes',tileFamily:'ConnectedCubes',mode};
      }
      if(data&&(data.project||data.app==='WFC Studio'||data.cells||data.chosen)){
        return convertWFCProjectToPSPayload(data);
      }
    }catch(e){console.warn('Failed to parse saved WFC:',e);}
  }
  const pitchMm=25,h=pitchMm/2;
  const activeCells=[
    [0,0,0],[5,0,0],[0,3,0],[5,3,0],
    [0,0,1],[5,0,1],[0,3,1],[5,3,1],
    [0,0,2],[1,0,2],[2,0,2],[3,0,2],[4,0,2],[5,0,2],
    [0,3,2],[1,3,2],[2,3,2],[3,3,2],[4,3,2],[5,3,2],
    [0,1,2],[0,2,2],[5,1,2],[5,2,2],
    [2,1,2],[2,2,2],[3,1,2],[3,2,2]
  ];
  const vertexMap=new Map(),vertices=[];
  const getVIdx=(x,y,z)=>{
    const key=`${Math.round(x*100)}_${Math.round(y*100)}_${Math.round(z*100)}`;
    if(!vertexMap.has(key)){vertices.push([x,y,z]);vertexMap.set(key,vertices.length-1);}
    return vertexMap.get(key);
  };
  const edges=new Set();
  const addEdge=(a,b)=>{if(a===b)return;edges.add(a<b?`${a}:${b}`:`${b}:${a}`);};
  for(const [cx,cy,cz] of activeCells){
    const cX=(cx+0.5)*pitchMm,cY=(cy+0.5)*pitchMm,cZ=(cz+0.5)*pitchMm;
    const v000=getVIdx(cX-h,cY-h,cZ-h),v001=getVIdx(cX-h,cY-h,cZ+h);
    const v010=getVIdx(cX-h,cY+h,cZ-h),v011=getVIdx(cX-h,cY+h,cZ+h);
    const v100=getVIdx(cX+h,cY-h,cZ-h),v101=getVIdx(cX+h,cY-h,cZ+h);
    const v110=getVIdx(cX+h,cY+h,cZ-h),v111=getVIdx(cX+h,cY+h,cZ+h);
    addEdge(v000,v100);addEdge(v001,v101);addEdge(v010,v110);addEdge(v011,v111);
    addEdge(v000,v010);addEdge(v001,v011);addEdge(v100,v110);addEdge(v101,v111);
    addEdge(v000,v001);addEdge(v010,v011);addEdge(v100,v101);addEdge(v110,v111);
  }
  const edgeList=[...edges].map(e=>e.split(':').map(Number));
  return {
    source:'Default Connected Cubes Pavilion Arch (25mm)',
    pitchMm:25,dims:[6,4,3],activeCount:activeCells.length,status:'solved',
    kind:'connected-cubes',tileFamily:'ConnectedCubes',mode,
    geometryEdges:{vertices,edges:edgeList},
    surfaceEdges:{vertices,edges:edgeList},
    wireframe:{vertices,edges:edgeList},
    centerline:{vertices,edges:edgeList}
  };
}

function loadConnectedCubes(autoConvert=true){
  cancelGeneration();
  const mode=$('cc-graph-mode')?.value||'geometry_edges';
  snapshot=loadConnectedCubesSnapshot(mode);
  raw.selectedFamily='CONNECTED_CUBES';
  catalogue=makeCatalogue(raw);
  drawTilePreview(catalogue);
  disposeGroup(surfaces);
  disposeGroup(helpers);
  disposeGroup(previewGroup);
  meshes = [];

  // Build the REAL 3D Geometry Mesh into surfaces group
  if (snapshot.mesh && snapshot.mesh.positions && snapshot.mesh.positions.length) {
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(snapshot.mesh.positions, 3));
    geom.userData.originalPositions = new Float32Array(snapshot.mesh.positions);
    if (snapshot.mesh.indices && snapshot.mesh.indices.length) {
      geom.setIndex(snapshot.mesh.indices);
    }
    if (snapshot.mesh.colors && snapshot.mesh.colors.length) {
      geom.setAttribute('color', new THREE.Float32BufferAttribute(snapshot.mesh.colors, 3));
    }
    if (snapshot.mesh.normals && snapshot.mesh.normals.length) {
      geom.setAttribute('normal', new THREE.Float32BufferAttribute(snapshot.mesh.normals, 3));
    } else {
      geom.computeVertexNormals();
    }
    const hasColors = !!(snapshot.mesh.colors && snapshot.mesh.colors.length);
    const userOp = $('mesh-opacity') ? Number($('mesh-opacity').value) / 100 : 0.85;
    const isSolid = userOp >= 0.98;
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: hasColors,
      color: hasColors ? 0xffffff : 0x2563eb,
      roughness: 0.45,
      metalness: 0.1,
      side: THREE.DoubleSide,
      transparent: !isSolid,
      opacity: userOp,
      depthWrite: isSolid || userOp > 0.5
    });
    const meshObj = new THREE.Mesh(geom, mat);
    meshObj.castShadow = true;
    meshObj.receiveShadow = true;
    meshObj.name = 'ConnectedCubes_GeometryMesh';
    surfaces.add(meshObj);
    meshes = [meshObj];
  } else if (snapshot.wireframe && snapshot.wireframe.vertices) {
    // Fallback: visual cell boxes if detailed mesh not present
    const h = (snapshot.pitchMm || 25) / 2;
    const boxGeom = new THREE.BoxGeometry(h * 1.8, h * 1.8, h * 1.8);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x3b82f6,
      roughness: 0.5,
      transparent: true,
      opacity: 0.65,
      depthWrite: true
    });
    const meshGroup = new THREE.Group();
    for (const v of snapshot.wireframe.vertices) {
      const box = new THREE.Mesh(boxGeom, mat);
      box.position.set(v[0], v[1], v[2]);
      meshGroup.add(box);
    }
    surfaces.add(meshGroup);
    meshes = [mat];
  }

  // Cell bounding wireframes: removed per user request (only rendered if explicitly checked)
  if ($('show-cell-boxes')?.checked && snapshot.wireframe && snapshot.wireframe.vertices && snapshot.wireframe.edges) {
    const linePositions = [];
    const verts = snapshot.wireframe.vertices;
    for (const edge of snapshot.wireframe.edges) {
      const i0 = Number(edge[0]) - 1, i1 = Number(edge[1]) - 1;
      if (verts[i0] && verts[i1]) {
        linePositions.push(verts[i0][0], verts[i0][1], verts[i0][2]);
        linePositions.push(verts[i1][0], verts[i1][1], verts[i1][2]);
      }
    }
    if (linePositions.length) {
      const lineGeom = new THREE.BufferGeometry();
      lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
      const lineMat = new THREE.LineBasicMaterial({ color: 0x059669, transparent: true, opacity: 0.35 });
      const lineObj = new THREE.LineSegments(lineGeom, lineMat);
      lineObj.name = 'ConnectedCubes_CellWireframes';
      helpers.add(lineObj);
    }
  }

  surfaces.visible = $('show-mesh')?.checked ?? true;

  if($('top-seed-badge')){
    $('top-seed-badge').textContent=`Seed ${snapshot.seed ?? '—'}`;
  }
  const ccLink=document.querySelector('a[href*="cube-connected.html"]');
  if(ccLink && snapshot.seed !== undefined){
    ccLink.href=`../cube-connected.html?seed=${snapshot.seed}`;
  }
  if($('cc-status-badge')){
    $('cc-status-badge').textContent=`${snapshot.dims.join('×')} (${snapshot.pitchMm}mm)`;
    $('cc-status-desc').textContent=`${snapshot.source||'WFC Studio'} · ${snapshot.activeCount} active cells · ${mode} mode`;
  }
  $('view-size').textContent=snapshot.dims.join(' × ');
  $('size-note').textContent=`${snapshot.dims.map(n=>n*snapshot.pitchMm).join(' × ')} mm · ${snapshot.activeCount} active cells`;
  $('state').textContent='Connected Cubes WFC Loaded';
  $('counts').textContent=snapshot.activeCount+' cells';
  $('event').textContent='3D Geometry mesh loaded · Welded graph generated';
  $('progress').style.width='100%';
  document.querySelector('.status')?.classList.remove('error');
  if($('preset-status')){
    $('preset-status').textContent='Connected Cubes WFC Lattice loaded';
    $('preset-status').classList.remove('invalid');
  }
  ps.onWFC(snapshot);
  if(autoConvert) ps.convert();
}

function preview(p){
  if($('tile-family').value==='CONNECTED_CUBES'){
    $('connected-cubes-panel').hidden=false;
    loadConnectedCubes(false);
    return;
  }
  if($('connected-cubes-panel'))$('connected-cubes-panel').hidden=true;
  cancelGeneration();if(!raw?.families)return;raw.selectedFamily=$('tile-family').value;catalogue=makeCatalogue(raw);drawTilePreview(catalogue);updateCubeInfo(null);visibleLayers=new Set(stack.visibleLayers);buildVisual(p);$('show-preview').checked=true;previewGroup.visible=true;$('view-size').textContent=p.dims.join(' × ');$('size-note').textContent=p.dims.map(n=>n*100).join(' × ')+' mm · '+p.activeCount+' active cells';$('state').textContent='Stacking preview';$('counts').textContent=p.activeCount+' cells';$('event').textContent='Aligned 100 mm cells · press Generate / Restart';$('stats').textContent=p.layers.map(l=>`${l.z+1}: ${l.width} × ${l.depth}`).join(' · ');$('ps-stage').textContent='STACK PREVIEW';$('progress').style.width='0%';$('play').textContent='▶ Play';}
function invalidProfile(message){cancelGeneration();disposeGroup(surfaces);disposeGroup(helpers);disposeGroup(previewGroup);meshes=[];outlines=grid=points=null;$('state').textContent='Impossible layer profile';$('event').textContent=message;$('counts').textContent='No generation';$('stats').textContent='Correct the layer settings before generating.';document.querySelector('.status').classList.add('error');notify(message);}
function restart(run=true){try{if(!catalogue)return generation;if($('tile-family')?.value==='CONNECTED_CUBES'||raw?.selectedFamily==='CONNECTED_CUBES'){loadConnectedCubes(true);return generation;}const p=stack.profile(),settings=stack.settings();raw.selectedFamily=settings.tileFamily;catalogue=makeCatalogue(raw);drawTilePreview(catalogue);cancelGeneration();const epoch=generation;visibleLayers=new Set(stack.visibleLayers);buildVisual(p);$('show-preview').checked=false;previewGroup.visible=false;busy=true;playing=run;budget=0;$('view-size').textContent=p.dims.join(' × ');$('size-note').textContent=p.dims.map(n=>n*100).join(' × ')+' mm · '+p.activeCount+' active cells';$('play').textContent=playing?'Ⅱ Pause':'▶ Play';$('state').textContent='Preparing connected WFC…';const next=new Worker(new URL('./worker.mjs',import.meta.url),{type:'module'});worker=next;next.onmessage=({data:m})=>{if(epoch!==generation)return;busy=false;if(m.type==='error'){playing=false;snapshot={status:'error'};notify(m.message);$('state').textContent='Impossible arrangement';$('event').textContent=m.message;}else{initialized=true;drawSnapshot(m.snapshot);}};next.onerror=e=>{if(epoch!==generation)return;busy=false;playing=false;snapshot={status:'error'};$('state').textContent='Solver error';notify(e.message);};next.postMessage({type:'init',raw,dims:p.dims,seed:settings.seed,profile:p,preferences:settings.preferences});return epoch;}catch(e){invalidProfile(e.message);return generation;}}
function advance(count=1){if(busy||!worker)return;busy=true;worker.postMessage({type:'advance',count});}
stack=new StackUI({ps,notify,preview,invalidProfile,generate:restart,snapshot:()=>snapshot,epoch:()=>generation,showPreview:visible=>{previewGroup.visible=visible;},setVisibleLayers:layers=>{visibleLayers=new Set(layers);applyLayerVisibility();}});
bindFamilyUI(stack,()=>catalogue);
$('generate').onclick=()=>restart(true);$('play').onclick=()=>{if($('tile-family')?.value==='CONNECTED_CUBES'){if(ps.graph){ps.run(false);return;}}if(!initialized||!snapshot||['solved','unsatisfiable','limit','error'].includes(snapshot.status)){restart(true);return;}playing=!playing;$('play').textContent=playing?'Ⅱ Pause':'▶ Play';$('state').textContent=playing?'Collapsing…':'Paused';};$('step').onclick=()=>{if(!worker){restart(false);return;}playing=false;budget=0;$('play').textContent='▶ Play';advance(1);};$('speed').oninput=()=>{$('speed-value').textContent=$('speed').value+' / s';};$('grid').onchange=()=>{if(grid)grid.visible=$('grid').checked;};$('folder').onclick=async()=>{const name=await output.selectFolder();if(name)$('save-note').textContent=name+' / exports and recordings';};$('export').onclick=async()=>{try{await output.export(catalogue,snapshot);}catch(e){notify(e.message);}};
if($('cc-reload-btn'))$('cc-reload-btn').onclick=()=>{notify('Reloaded assembly from Connected Cubes Studio');loadConnectedCubes(true);};
if($('top-reload-btn'))$('top-reload-btn').onclick=()=>{notify('Reloaded assembly from Connected Cubes Studio');loadConnectedCubes(true);};
if($('cc-convert-btn'))$('cc-convert-btn').onclick=()=>ps.convert();
if($('top-convert-btn'))$('top-convert-btn').onclick=()=>ps.convert();
if($('cc-graph-mode'))$('cc-graph-mode').onchange=()=>loadConnectedCubes(true);

// Viewport View & Zoom Controls (Matching WFC Studio)
function updateViewButtons(activeId) {
  for (const id of ['btn-cam-persp', 'btn-cam-top', 'btn-cam-front']) {
    const el = $(id);
    if (el) el.classList.toggle('active', id === activeId);
  }
}

function zoom(factor) {
  const target = controls.target;
  const offset = camera.position.clone().sub(target);
  offset.multiplyScalar(factor);
  const dist = offset.length();
  if (dist < 10) offset.setLength(10);
  if (dist > 50000) offset.setLength(50000);
  camera.position.copy(target).add(offset);
  controls.update();
}

function setViewPerspective() {
  const target = controls.target;
  const dist = Math.max(camera.position.distanceTo(target), 50) || 300;
  const dir = new THREE.Vector3(1.25, -1.7, 1.15).normalize();
  camera.position.copy(target).addScaledVector(dir, dist);
  camera.up.set(0, 0, 1);
  camera.lookAt(target);
  controls.update();
  updateViewButtons('btn-cam-persp');
}

function setViewTop() {
  const target = controls.target;
  const dist = Math.max(camera.position.distanceTo(target), 50) || 300;
  camera.position.set(target.x, target.y, target.z + dist);
  camera.up.set(0, 1, 0); // Model oriented with +Y pointing up on screen
  camera.lookAt(target);
  controls.update();
  updateViewButtons('btn-cam-top');
}

function setViewFront() {
  const target = controls.target;
  const dist = Math.max(camera.position.distanceTo(target), 50) || 300;
  camera.position.set(target.x, target.y - dist, target.z);
  camera.up.set(0, 0, 1);
  camera.lookAt(target);
  controls.update();
  updateViewButtons('btn-cam-front');
}

function resetView() {
  const target = controls.target;
  const dir = new THREE.Vector3(1.25, -1.7, 1.15).normalize();
  camera.position.copy(target).addScaledVector(dir, 350);
  camera.up.set(0, 0, 1);
  camera.lookAt(target);
  controls.update();
  ps.fit(true);
  updateViewButtons('btn-cam-persp');
}

$('btn-cam-persp')?.addEventListener('click', () => setViewPerspective());
$('btn-cam-top')?.addEventListener('click', () => setViewTop());
$('btn-cam-front')?.addEventListener('click', () => setViewFront());
$('btn-cam-fit')?.addEventListener('click', () => ps.fit(true));
$('btn-zoom-in')?.addEventListener('click', () => zoom(0.75));
$('btn-zoom-out')?.addEventListener('click', () => zoom(1.25));
$('btn-cam-reset')?.addEventListener('click', () => resetView());

controls.addEventListener('start', () => {
  if ($('btn-cam-top')?.classList.contains('active') || $('btn-cam-front')?.classList.contains('active')) {
    updateViewButtons('btn-cam-persp');
  }
});
$('show-cell-boxes')?.addEventListener('change', () => loadConnectedCubes(false));
$('tile-family').addEventListener('change',()=>{
  if($('tile-family').value==='CONNECTED_CUBES'){
    if($('connected-cubes-panel'))$('connected-cubes-panel').hidden=false;
    loadConnectedCubes(true);
  }else{
    if($('connected-cubes-panel'))$('connected-cubes-panel').hidden=true;
  }
});
$('export-jpeg').onclick=async()=>{try{renderer.render(scene,camera);const blob=await new Promise(resolve=>renderer.domElement.toBlob(resolve,'image/jpeg',.95));if(!blob)throw Error('JPEG encoding failed');output.lastJPEG=blob;notify(await output.save(blob,'ps4-scene-'+Date.now()+'.jpg','exports'));}catch(e){notify(e.message);}};
$('record').onclick=()=>{try{if(output.recorder){output.stop();return;}output.start();$('record').textContent='■ Stop Recording';$('record').classList.add('recording');if(ps.state)ps.beginRecording();else if(!ps.graph)restart(true);}catch(e){notify(e.message);}};
function animate(time){requestAnimationFrame(animate);const dt=Math.min((time-lastTime)/1000,.1);lastTime=time;if(playing&&!busy&&snapshot){budget+=dt*Number($('speed').value);if(budget>=1){const n=Math.min(12,Math.floor(budget));budget-=n;advance(n);}}ps.tick(dt);controls.update();renderer.render(scene,camera);}requestAnimationFrame(animate);
window.addEventListener('beforeunload',()=>{worker?.terminate();connectionDebug.clear();ps.dispose();output.dispose();renderer.dispose();});
try{const response=await fetch('./assets/tile-families.json');if(!response.ok)throw Error('Missing converted tile assets');raw=await response.json();raw.selectedFamily=$('tile-family').value;catalogue=makeCatalogue(raw);resize();if($('tile-family').value==='CONNECTED_CUBES'){loadConnectedCubes(true);}else{preview(stack.profile());}}catch(e){$('state').textContent='Geometry loading failed';$('event').textContent=e.message;notify('Could not load supplied geometry. No substitute tiles were created.');}
window.schwarz={get snapshot(){return snapshot;},get catalogue(){return catalogue;},get raw(){return raw;},get initialized(){return initialized;},get playing(){return playing;},get profile(){return profile;},get visibleLayers(){return [...visibleLayers];},output,renderer,scene,camera,controls,restart,advance,frame:()=>frame(profile.dims),preview:()=>preview(stack.profile())};
window.psStudio=ps;window.stackStudio=stack;

