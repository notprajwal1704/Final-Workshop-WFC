import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { rotateByQuaternion } from './export-3dm.js';
import { buildDesignedTile, readTileDesign, tileColour, tileSubdivisionLevel } from './workshop-tiles.js';
import { groupDimensions, groupNames, loadWorkshopOptions, optionName, rankSevenSeed, loadRankSevenStoryboard } from './workshop-exploration-options.js';

const $ = id => document.getElementById(id);
const host = $('viewport');
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, .01, 100);
const renderer = new THREE.WebGLRenderer({ antialias:true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.domElement.setAttribute('aria-label', 'Orbitable WFC assembly preview');
host.append(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
const ground = new THREE.GridHelper(3, 12);
ground.material.transparent = true;
ground.material.opacity = .45;
scene.add(ground);
const network = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors:true }));
scene.add(network);
const voxelBoxes = new THREE.LineSegments(
  new THREE.BufferGeometry(),
  new THREE.LineBasicMaterial({ transparent: true, opacity: .24, depthWrite: false })
);
scene.add(voxelBoxes);
const surfaces = new THREE.Group();
scene.add(surfaces, new THREE.HemisphereLight(0xffffff,0xa0afc6,2));
const keyLight = new THREE.DirectionalLight(0xffffff,1.65);
keyLight.position.set(3,8,5);
scene.add(keyLight);
const geometryCache = new Map();
const displayedMeshes = new Map();
const quadMaterial = new THREE.LineBasicMaterial({color:0x28313d,transparent:true,opacity:.18,depthWrite:false});
const referenceDesign = {
  generator:'ortho', orthoHub:88, orthoPort:72, orthoSegs:2,
  orthoCaps:'flat', orthoFlush:true, orthoSubd:1,
};


let tileDesign = readTileDesign();
const root = document.documentElement;
let selectedGroup = 0;
let selectedOption = 0;
let groups = [];
let stepIndex = 0;
let playing = false;
let nextStepTime = 0;
let topView = false;
const collapsed = new Map();
function active() { return groups[selectedGroup]?.options[selectedOption]; }
function layerColour(y, ny) {
  const hue = (.57 + y / ny * .85) % 1;
  return new THREE.Color().setHSL(hue, .57, root.dataset.theme === 'dark' ? .63 : .40, THREE.SRGBColorSpace);
}
function variantColour(base, id) {
  const hash = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) | 0, 0);
  return base.clone().lerp(new THREE.Color(hash & 1 ? '#ffffff' : '#000000'), (Math.abs(hash >>> 1) % 4) * .095);
}
function worldPoint(point, cell, snapshot) {
  const offset = [cell.x + .5 - snapshot.nx / 2, cell.y + .5, cell.z + .5 - snapshot.nz / 2];
  return rotateByQuaternion(point, cell.quaternion).map((p, axis) => (p + offset[axis]) * snapshot.size);
}
function moduleSurface(module, snapshot) {
  if (!geometryCache.has(module.id)) {
    const lines = module.geometry.lines.map(({a,b})=>({
      a:a.map(value=>value*snapshot.size), b:b.map(value=>value*snapshot.size),
    }));
    const params = $('geometry-mode').value === 'reference' ? referenceDesign : tileDesign;
    const level = tileSubdivisionLevel(params);
    const subdivision = snapshot.cells.length > 80 ? Math.min(level,2) : level;
    const mesh = buildDesignedTile(lines,params,subdivision);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(mesh.positions,3));
    geometry.setIndex(mesh.indices);
    geometry.computeVertexNormals();
    const edges = [], seen = new Set();
    for(const face of mesh.faces)for(let side=0;side<face.length;side++){
      const a=face[side], b=face[(side+1)%face.length];
      const key=a<b?`${a},${b}`:`${b},${a}`;
      if(seen.has(key))continue;
      seen.add(key);
      edges.push(...mesh.verts[a],...mesh.verts[b]);
    }
    const quads = new THREE.BufferGeometry();
    quads.setAttribute('position',new THREE.Float32BufferAttribute(edges,3));
    geometryCache.set(module.id,{geometry, quads});
  }
  return geometryCache.get(module.id);
}
function clearSurfaces() {
  for(const mesh of displayedMeshes.values())mesh.material.dispose();
  displayedMeshes.clear();
  surfaces.clear();
  for(const {geometry,quads} of geometryCache.values()){geometry.dispose();quads.dispose();}
  geometryCache.clear();
}
function updateSurface(index, module, cell, snapshot, colour) {
  const { geometry, quads } = moduleSurface(module,snapshot);
  let mesh=displayedMeshes.get(index);
  if (!mesh) {
    mesh = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
      roughness:.78, metalness:0, side:THREE.DoubleSide,
    }));
    mesh.add(new THREE.LineSegments(quads,quadMaterial));
    surfaces.add(mesh);
    displayedMeshes.set(index,mesh);
  } else {
    mesh.geometry=geometry;
    mesh.children[0].geometry=quads;
  }
  mesh.material.color.copy(colour);
  mesh.position.fromArray(worldPoint([0,0,0],cell,snapshot));
  mesh.quaternion.fromArray(cell.quaternion||[0,0,0,1]);
}
function draw() {
  const option = active();
  if (!option) return;
  const { snapshot, animation } = option;
  const mode = $('colour-mode').value;
  const modules = new Map([...snapshot.modules, ...animation.modules].map(module => [module.id, module]));
  const positions = [], colours = [];
  const showSurfaces = $('geometry-mode').value!=='lines';
  surfaces.visible=showSurfaces;
  network.visible=!showSurfaces;
  if(showSurfaces){
    for(const [index,mesh] of displayedMeshes){
      if(collapsed.has(index))continue;
      surfaces.remove(mesh);
      mesh.material.dispose();
      displayedMeshes.delete(index);
    }
  }
  for (const [index,cell] of collapsed) {
    const module = modules.get(cell.module);
    const base = layerColour(cell.y, snapshot.ny);
    const colour = mode === 'valency' ? new THREE.Color(tileColour(module.valency)) : mode === 'variants' ? variantColour(base, cell.module) : base;
    if (topView && cell.y < snapshot.ny - 1) colour.lerp(scene.background,.8);
    if (showSurfaces) {
      updateSurface(index,module,cell,snapshot,colour);
      continue;
    }
    for (const line of module.geometry.lines) {
      positions.push(...worldPoint(line.a, cell, snapshot), ...worldPoint(line.b, cell, snapshot));
      colours.push(colour.r,colour.g,colour.b,colour.r,colour.g,colour.b);
    }
  }
  network.geometry.dispose();
  network.geometry = new THREE.BufferGeometry();
  network.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  network.geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours,3));
  const items = mode === 'valency'
    ? [2,3,4].map(value => ['V'+value,tileColour(value)])
    : Array.from({length:snapshot.ny},(_,index)=>[String(index+1),'#'+layerColour(index,snapshot.ny).getHexString()]);
  $('legend').replaceChildren(...items.map(([label,colour])=>{
    const item=document.createElement('span'),swatch=document.createElement('i');
    swatch.style.backgroundColor=colour;
    item.append(swatch,label);
    return item;
  }));
}
function drawVoxelBoxes({ nx, ny, nz, size }) {
  const edges = [];
  for (let x=0;x<=nx;x++) for (let y=0;y<=ny;y++) for (let z=0;z<=nz;z++) {
    const start=[(x-nx/2)*size,y*size,(z-nz/2)*size];
    [x,y,z].forEach((coordinate,axis)=>{
      if(coordinate===[nx,ny,nz][axis])return;
      const end=start.slice();
      end[axis]+=size;
      edges.push(...start,...end);
    });
  }
  voxelBoxes.geometry.dispose();
  voxelBoxes.geometry = new THREE.BufferGeometry();
  voxelBoxes.geometry.setAttribute('position',new THREE.Float32BufferAttribute(edges,3));
}
function fit() {
  const snapshot = active()?.snapshot;
  if (!snapshot) return;
  const halfWidth = snapshot.nx * snapshot.size / 2;
  const halfDepth = snapshot.nz * snapshot.size / 2;
  const box = new THREE.Box3(
    new THREE.Vector3(-halfWidth,0,-halfDepth),
    new THREE.Vector3(halfWidth,snapshot.ny*snapshot.size,halfDepth)
  );
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() / 2;
  controls.target.copy(center);
  const angle = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * Math.min(1,camera.aspect));
  const distance = radius / Math.sin(angle) * 1.12;
  const direction = topView ? new THREE.Vector3(0,1,.001) : new THREE.Vector3(1,.54,1.28).normalize();
  camera.position.copy(center).add(direction.multiplyScalar(distance));
  camera.far = distance * 4;
  camera.updateProjectionMatrix();
  controls.update();
}
function updatePlayback() {
  const count = active()?.animation.steps.length || 0;
  $('play').textContent = playing ? 'Pause collapse' : stepIndex === count ? 'Replay collapse' : 'Play collapse';
  $('step').disabled = !count || playing || stepIndex === count;
  $('play').disabled = !count;
  $('rewind').disabled = !count || stepIndex === 0;
  $('playback-status').textContent = count ? `Step ${stepIndex} / ${count} · ${collapsed.size} tiles` : '';
}
function resetPlayback(complete = false) {
  playing = false;
  collapsed.clear();
  const { snapshot, animation } = active();
  stepIndex = complete ? animation.steps.length : 0;
  if (complete) {
    for (const cell of snapshot.cells) collapsed.set(cell.x + snapshot.nx * (cell.z + snapshot.nz * cell.y), cell);
  }
  draw();
  updatePlayback();
}
function advance() {
  const { snapshot, animation } = active();
  const changes = animation.steps[stepIndex++];
  for(let i=0;i<changes.length;i+=2){
    const index = changes[i], tile = animation.tiles[changes[i+1]];
    if (!tile) collapsed.delete(index);
    else collapsed.set(index,{
      ...tile,
      x:index % snapshot.nx,
      y:Math.floor(index/(snapshot.nx*snapshot.nz)),
      z:Math.floor(index/snapshot.nx)%snapshot.nz,
    });
  }
  if(stepIndex===animation.steps.length) playing=false;
  draw();
  updatePlayback();
}
function optionButton(title, subtitle, selected, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-pressed', String(selected));
  const heading=document.createElement('strong'), detail=document.createElement('small');
  heading.textContent=title;
  detail.textContent=subtitle;
  button.append(heading,detail);
  button.onclick=action;
  return button;
}
function selectOutcome(seed, dimensions) {
  for (const [groupIndex, group] of groups.entries()) {
    const optionIndex = group.options.findIndex(({snapshot}) =>
      snapshot.seed === seed && (!dimensions ||
        (snapshot.nx === dimensions.nx && snapshot.ny === dimensions.ny && snapshot.nz === dimensions.nz)));
    if (optionIndex < 0) continue;
    if (selectedGroup !== groupIndex || selectedOption !== optionIndex) {
      selectedGroup = groupIndex;
      selectedOption = optionIndex;
      showSelection();
    }
    return true;
  }
  return false;
}

let stabilityPicks = [];
function renderShortcuts() {
  const selectedSeed = active()?.snapshot.seed;
  const seedButton = $('find-seed-seven');
  seedButton.disabled = false;
  $('stability-picks').replaceChildren(...stabilityPicks.map(({height,row})=>optionButton(
    height===9?'Small · 3 × 3 × 9':'Large · 3 × 3 × 18',
    `${(row.peak*1000).toFixed(2)} mm · Seed ${row.seed}`,
    selectedSeed===row.seed,
    ()=>selectOutcome(row.seed)
  )));
}

async function loadStability() {
  try {
    const response=await fetch('/workshop-stability.json');
    if (!response.ok) throw Error('Comparison unavailable.');
    const report=await response.json();
    const seeds=new Set(groups.flatMap(group=>group.options.map(({snapshot})=>snapshot.seed)));
    stabilityPicks=[9,18].flatMap(height=>{
      const row=report.heights[height]?.find(candidate=>candidate.valid&&seeds.has(candidate.seed));
      return row?[{height,row}]:[];
    });
    renderShortcuts();
    $('stability-method').textContent='Lowest peak movement at each scale under self-weight and a 10 N sideways load. Fixed base; X and Z tested separately.';
  } catch {
    $('stability-method').textContent='The saved stability comparison could not be loaded.';
  }
}
$('find-seed-seven').onclick=async()=>{
  const button=$('find-seed-seven');
  button.disabled=true;
  try {
    const {option,variants}=await loadRankSevenStoryboard();
    const {openWorkshopStoryboard}=await import('./workshop-storyboard.js');
    playing=false;
    updatePlayback();
    openWorkshopStoryboard(option,variants,new URLSearchParams(location.search).get('tile'));
  } catch(error) {
    $('status').textContent='Seed 7 storyboard could not open: '+error.message;
  } finally {
    button.disabled=false;
  }
};

function showSelection() {
  const group = groups[selectedGroup];
  const option = active();
  $('groups').replaceChildren(...groups.map(({style,height},index)=>optionButton(
    groupNames[style],
    `${groupDimensions(height)} · ${height===9?'Basic':'Large scale'}`,
    index===selectedGroup,
    ()=>{selectedGroup=index;selectedOption=0;showSelection();}
  )));
  $('options').replaceChildren(...group.options.map((item,index)=>optionButton(
    optionName(group.style,index,item.snapshot.seed), 'Seed '+item.snapshot.seed, index===selectedOption,
    ()=>{selectedOption=index;showSelection();}
  )));
  const { snapshot, metrics } = option;
  $('description').textContent = group.style==='rhythm'
    ? `V4 spans the full base. With V3 and V4 above, the search favours petal paths on ${metrics.bloomLayers.length === 1 ? 'layer' : 'layers'} ${metrics.bloomLayers.join(', ')}.`
    : group.style==='more'
      ? `V4-heavy, with no V2. The search screened ${metrics.eligible.toLocaleString()} generated V3/V4 layouts and tested ${metrics.offsetFamiliesTried} distinct offset tile families alongside the centre-port tiles. This assembly uses ${metrics.offsetTiles} offset placements.`
      : 'A full V3/V4 box picked for its mix of generated tile types and differences in placement within the batch.';
  $('status').textContent = `3 × 3 × ${group.height} · ${snapshot.cells.length} / ${snapshot.nx*snapshot.ny*snapshot.nz} voxels filled · ${metrics.joins} matched joins · V2 ${metrics.mix[2]} / V3 ${metrics.mix[3]} / V4 ${metrics.mix[4]}`;
  renderShortcuts();
  $('watch-story').disabled=false;
  $('open-design').disabled=false;
  $('download').disabled=false;
  clearSurfaces();
  drawVoxelBoxes(snapshot);
  resetPlayback(true);
  fit();
}
function applyTheme() {
  const dark = root.dataset.theme === 'dark';
  scene.background = new THREE.Color(dark ? '#18191e' : '#fff');
  voxelBoxes.material.color.set(dark ? '#a2a5bb' : '#667085');
  draw();
}
new MutationObserver(applyTheme).observe(root,{attributes:true,attributeFilter:['data-theme']});
applyTheme();
new ResizeObserver(() => {
  const { clientWidth,clientHeight } = host;
  if (!clientWidth || !clientHeight) return;
  renderer.setSize(clientWidth,clientHeight,false);
  camera.aspect=clientWidth/clientHeight;
  camera.updateProjectionMatrix();
  if(active()) fit();
}).observe(host);
renderer.setAnimationLoop(time => {
  if(playing && time >= nextStepTime){
    advance();
    nextStepTime=time+1000/Number($('playback-speed').value);
  }
  controls.update();
  renderer.render(scene,camera);
});
new IntersectionObserver(([entry])=>{
  if(!entry.isIntersecting && playing){playing=false;updatePlayback();}
}).observe(host);
$('fit').onclick=()=>{topView=false;draw();fit();};
$('top-view').onclick=()=>{topView=true;draw();fit();};
$('play').onclick=()=>{
  if(playing) playing=false;
  else{
    if(stepIndex===active().animation.steps.length) resetPlayback();
    playing=true;
    nextStepTime=0;
  }
  updatePlayback();
};
$('step').onclick=advance;
$('rewind').onclick=()=>resetPlayback();
$('colour-mode').onchange=draw;
$('geometry-mode').onchange=()=>{clearSurfaces();draw();};
window.addEventListener('storage', event => {
  if (event.key !== 'seamform-multipipe-params-v1') return;
  tileDesign = readTileDesign();
  if ($('geometry-mode').value === 'surfaces') {
    clearSurfaces();
    draw();
  }
});
$('show-voxels').onchange=()=>{voxelBoxes.visible=$('show-voxels').checked;};
$('show-grid').onchange=()=>{ground.visible=$('show-grid').checked;};
$('watch-story').onclick=async()=>{
  const button=$('watch-story');
  const option=active(), variants=groups[selectedGroup].options;
  button.disabled=true;
  try {
    const {openWorkshopStoryboard}=await import('./workshop-storyboard.js');
    playing=false;
    updatePlayback();
    openWorkshopStoryboard(option,variants,new URLSearchParams(location.search).get('tile'));
  } catch(error) {
    $('status').textContent='Storyboard could not open: '+error.message;
  } finally {
    button.disabled=false;
  }
};
$('open-design').onclick=()=>parent.postMessage({type:'workshop:explore-tile-design',snapshot:active().snapshot},location.origin);
$('download').onclick=()=>{
  const { snapshot } = active();
  const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;
  link.download=`wfc-${groups[selectedGroup].style}-${snapshot.ny}-seed-${snapshot.seed}.json`;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== parent || event.data?.type !== 'workshop:select-exploration') return;
  selectOutcome(event.data.seed,event.data);
});
try {
  groups = await loadWorkshopOptions();
  const params=new URLSearchParams(location.search);
  const requested=params.get('seed');
  showSelection();
  const rankSeven=Number(requested)===rankSevenSeed;
  const opened=rankSeven||Boolean(requested && selectOutcome(Number(requested)));
  if (rankSeven) {
    $('find-seed-seven').click();
  } else if (!opened) {
    parent.postMessage({type:'workshop:request-exploration-selection'},location.origin);
  } else if (params.get('story')==='1') {
    $('watch-story').click();
  }
  loadStability();
} catch (error) {
  $('status').textContent = error.message;
}

