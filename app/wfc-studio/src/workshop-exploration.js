import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { rotateByQuaternion } from './export-3dm.js';
import { buildDesignedTile, readTileDesign, workshopValencyColour, WORKSHOP_ORTHOGONAL_FINE } from './workshop-tiles.js';
import { WORKSHOP_VIEW_DIRECTION, setWorkshopOrthoFrame } from './workshop-camera.js';
import { workshopMeshGeometry } from './workshop-render-geometry.js';
import { groupDimensions, groupNames, loadWorkshopOptions, optionName, rankSevenSeed, loadRankSevenStoryboard, layTowerDown } from './workshop-exploration-options.js';

const $ = id => document.getElementById(id);
const host = $('viewport');
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 100);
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
scene.add(surfaces);
scene.add(new THREE.HemisphereLight(0xffffff,0xa0afc6,2));
const keyLight = new THREE.DirectionalLight(0xffffff,1.65);
keyLight.position.set(3,8,5);
scene.add(keyLight);
const geometryCache = new Map();
const displayedMeshes = new Map();
let tileDesign = readTileDesign();
const root = document.documentElement;
let selectedGroup = 0;
let selectedOption = 0;
let groups = [];
let stepIndex = 0;
let playing = false;
let nextStepTime = 0;
let topView = false;
let laid = new URLSearchParams(location.search).get('pose') === 'laid';
const laidOptions = new WeakMap();
let highlightedValency = 0;
let legendKey = '';
const collapsed = new Map();
function originalOption() { return groups[selectedGroup]?.options[selectedOption]; }
function viewedOption(option) {
  if (!laid || !option) return option;
  if (!laidOptions.has(option)) laidOptions.set(option, layTowerDown(option));
  return laidOptions.get(option);
}
function active() { return viewedOption(originalOption()); }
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
    const params = $('geometry-mode').value === 'tile-design' ? tileDesign : WORKSHOP_ORTHOGONAL_FINE;
    geometryCache.set(module.id, workshopMeshGeometry(buildDesignedTile(lines, params)));
  }
  return geometryCache.get(module.id);
}
function clearSurfaces() {
  for(const mesh of displayedMeshes.values())mesh.material.dispose();
  displayedMeshes.clear();
  surfaces.clear();
  for(const geometry of geometryCache.values()) geometry.dispose();
  geometryCache.clear();
}
function updateSurface(index, module, cell, snapshot, colour) {
  const geometry = moduleSurface(module,snapshot);
  let mesh=displayedMeshes.get(index);
  if (!mesh) {
    mesh = new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
      roughness:.78, metalness:0, side:THREE.DoubleSide,
    }));
    surfaces.add(mesh);
    displayedMeshes.set(index,mesh);
  } else {
    mesh.geometry=geometry;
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
    const colour = mode === 'valency' ? new THREE.Color(workshopValencyColour(module.valency)) : mode === 'variants' ? variantColour(base, cell.module) : base;
    if (highlightedValency && mode === 'valency' && module.valency !== highlightedValency) {
      colour.lerp(scene.background, .83);
    }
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
  renderLegend(mode, snapshot, option.metrics.mix);
}

function renderLegend(mode, snapshot, mix) {
  const valencies = mode === 'valency';
  const key = valencies ? [mode, mix[2], mix[3], mix[4]].join(':') : mode + ':' + snapshot.ny;
  const legend = $('legend');
  if (legendKey !== key) {
    legendKey = key;
    const items = valencies
      ? [0, 2, 3, 4].map(degree => [degree ? 'V' + degree + ' · ' + (mix[degree] || 0) : 'All', degree ? workshopValencyColour(degree) : null, degree])
      : Array.from({ length: snapshot.ny }, (_, i) => [String(i + 1), '#' + layerColour(i, snapshot.ny).getHexString()]);
    legend.replaceChildren(...items.map(([label, colour, degree]) => {
      const item = document.createElement(valencies ? 'button' : 'span');
      if (colour) {
        const swatch = document.createElement('i');
        swatch.style.backgroundColor = colour;
        item.append(swatch);
      }
      item.append(label);
      if (valencies) {
        item.type = 'button';
        item.dataset.valency = degree;
        item.disabled = Boolean(degree && !mix[degree]);
        item.onclick = () => {
          highlightedValency = highlightedValency === degree ? 0 : degree;
          draw();
        };
      }
      return item;
    }));
  }
  for (const button of legend.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.valency) === highlightedValency));
  }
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
  controls.target.copy(center);
  const direction = topView ? new THREE.Vector3(0, 1, .001).normalize() : WORKSHOP_VIEW_DIRECTION;
  const size = box.getSize(new THREE.Vector3());
  const distance = Math.max(2, size.length() * 2);
  camera.position.copy(center).addScaledVector(direction, distance);
  camera.far = distance + size.length() * 3;
  camera.zoom = 1;
  setWorkshopOrthoFrame(camera, size, host.clientWidth / Math.max(1, host.clientHeight), direction);
  controls.update();
}
function syncPose() {
  const option = originalOption();
  if (!option) return;
  const seed = option.snapshot.seed;
  const url = new URL(location.href);
  if (laid) {
    url.searchParams.set('pose', 'laid');
    url.searchParams.set('seed', seed);
  } else {
    url.searchParams.delete('pose');
  }
  history.replaceState(null, '', url);
  parent.postMessage({ type: 'workshop:explore-pose', laid, seed }, location.origin);
}

function storyOptions() {
  return {
    initialTile: new URLSearchParams(location.search).get('tile'),
    highlightedValency: $('colour-mode').value === 'valency' ? highlightedValency : 0,
  };
}

function updatePlayback() {
  const animation = active()?.animation;
  const count = animation?.steps.length || 0;
  const label = animation?.placementReplay ? 'placement replay' : 'WFC animation';
  $('play').textContent = playing ? 'Pause' : stepIndex === count ? `Replay ${label === 'WFC animation' ? 'WFC' : 'placement'}` : `Play ${label}`;
  $('step').disabled = !count || playing || stepIndex === count;
  $('play').disabled = !count;
  $('rewind').disabled = !count || stepIndex === 0;
  const position = $('playback-position');
  position.max = String(count);
  position.value = String(stepIndex);
  position.disabled = !count;
  $('playback-status').textContent = count
    ? `${animation.placementReplay ? 'Placement replay' : 'WFC collapse'} · ${stepIndex} / ${count} · ${collapsed.size} tiles`
    : '';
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
function applyStep() {
  const { snapshot, animation } = active();
  if (stepIndex >= animation.steps.length) return;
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
}
function advance() {
  applyStep();
  if(stepIndex===active().animation.steps.length) playing=false;
  draw();
  updatePlayback();
}
function playFromStart() {
  resetPlayback();
  playing = true;
  nextStepTime = 0;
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
  return selectOption(({ snapshot }) => snapshot.seed === seed && (!dimensions ||
    (snapshot.nx === dimensions.nx && snapshot.ny === dimensions.ny && snapshot.nz === dimensions.nz)));
}
function selectOption(matches) {
  for (const [groupIndex, group] of groups.entries()) {
    const optionIndex = group.options.findIndex(matches);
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
  $('best-seed-seven').disabled = false;
  const reinforced = groups.find(group=>group.style==='seedSeven')?.options.find(option=>option.id==='seed-seven-1');
  const reinforcedButton = $('find-seed-seven-one');
  reinforcedButton.hidden = !reinforced;
  reinforcedButton.disabled = !reinforced;
  if (reinforced) {
    $('seed-seven-one-result').textContent = `${(reinforced.analysis.worst*1000).toFixed(2)} mm peak · ${reinforced.snapshot.cells.length} tiles`;
    reinforcedButton.setAttribute('aria-pressed', String(active()?.id==='seed-seven-1'));
  }
  $('stability-picks').replaceChildren(...stabilityPicks.map(({height,row,mixed})=>optionButton(
    mixed?'V2 / V3 / V4 · 3 × 9 × 3':height===9?'Small · 3 × 9 × 3':'Large · 3 × 18 × 3',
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
    const mixed = report.heights[9]?.find(candidate=>candidate.style==='mixed'&&candidate.valid&&seeds.has(candidate.seed));
    if (mixed) stabilityPicks.push({ height:9, row:mixed, mixed:true });
    renderShortcuts();
    $('stability-method').textContent='Lowest peak movement at each scale under self-weight and a 10 N sideways load. Fixed base; X and Z tested separately.';
  } catch {
    $('stability-method').textContent='The saved stability comparison could not be loaded.';
  }
}
async function openSeedSeven(preferStiffest) {
  const button=$(preferStiffest?'best-seed-seven':'find-seed-seven');
  button.disabled=true;
  try {
    const {option,variants,report}=await loadRankSevenStoryboard(preferStiffest);
    selectOption(candidate => candidate.id === option.id);
    $('seed-seven-result').textContent=`${(variants[0].analysis.worst*1000).toFixed(2)} mm lowest peak · ${report.voxelSize*1000} mm voxels`;
    const {openWorkshopStoryboard}=await import('./workshop-storyboard.js');
    playing=false;
    updatePlayback();
    openWorkshopStoryboard(option, variants, storyOptions());
  } catch(error) {
    $('status').textContent='Seed 7 storyboard could not open: '+error.message;
  } finally {
    button.disabled=false;
  }
}
$('find-seed-seven').onclick=()=>openSeedSeven(false);
$('best-seed-seven').onclick=()=>openSeedSeven(true);
$('find-seed-seven-one').onclick=()=>selectOption(option=>option.id==='seed-seven-1');

function showSelection() {
  const group = groups[selectedGroup];
  const option = active();
  $('groups').replaceChildren(...groups.map(({style,height,width},index)=>optionButton(
    groupNames[style],
    groupDimensions(height, width),
    index===selectedGroup,
    () => {
      selectedGroup = index;
      selectedOption = 0;
      if (laid && style === 'horizontal') {
        laid = false;
        syncPose();
      }
      showSelection();
    }
  )));
  $('options').replaceChildren(...group.options.map((item,index)=>{
    const row = document.createElement('div');
    row.className = 'option-row';
    const name = item.label || optionName(group.style,index);
    const select = () => {
      selectedOption = index;
      if (laid) syncPose();
      showSelection();
    };
    const subtitle = item.reinforcement
      ? `${(item.analysis.worst*1000).toFixed(2)} mm peak · ${item.snapshot.cells.length} tiles`
      : 'Seed '+item.snapshot.seed;
    const choice = optionButton(name, subtitle, index===selectedOption, select);
    choice.className = 'option-choice';
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'option-play';
    play.textContent = 'Animate';
    play.setAttribute('aria-label', `Animate ${name}, seed ${item.snapshot.seed}`);
    play.onclick = () => {
      select();
      playFromStart();
      $('play').focus({ preventScroll:true });
    };
    row.append(choice, play);
    return row;
  }));
  const { snapshot, metrics } = option;
  if (!metrics.mix[highlightedValency]) highlightedValency = 0;
  const lay = $('lay-tower');
  lay.disabled = originalOption().snapshot.ny <= originalOption().snapshot.nx;
  lay.setAttribute('aria-pressed', String(option.pose === 'laid'));
  lay.textContent = option.pose === 'laid' ? 'Restore tower' : 'Lay this tower down';
  $('description').textContent = option.pose === 'laid'
    ? 'Original tile arrangement laid onto its side. A beam preview requires ground contacts.'
    : option.reinforcement
      ? `One V3 brace joins three existing tiles. Simulated peak movement fell from ${(option.reinforcement.originalPeak*1000).toFixed(2)} to ${(option.analysis.worst*1000).toFixed(2)} mm under the same fixed-base loads.`
    : option.animation.placementReplay
      ? 'Saved tile positions replay from the base up.'
    : group.style === 'horizontal'
      ? 'Full horizontal WFC solved with matched joints and ground contacts.'
      : group.style==='mixed'
    ? 'All three valencies in a full, grounded box.'
    : group.style==='rhythm'
    ? `V4 spans the full base. With V3 and V4 above, the search favours petal paths on ${metrics.bloomLayers.length === 1 ? 'layer' : 'layers'} ${metrics.bloomLayers.join(', ')}.`
    : group.style==='more'
      ? `V4-heavy, with no V2. The search screened ${metrics.eligible.toLocaleString()} generated V3/V4 layouts and tested ${metrics.offsetFamiliesTried} distinct offset tile families alongside the centre-port tiles. This assembly uses ${metrics.offsetTiles} offset placements.`
      : 'A full V3/V4 box picked for its mix of generated tile types and differences in placement within the batch.';
  const joins = Number.isFinite(metrics.joins) ? ` · ${metrics.joins} matched joins` : '';
  $('status').textContent = `${[snapshot.nx, snapshot.ny, snapshot.nz].join(' × ')} · ${snapshot.cells.length} / ${snapshot.nx*snapshot.ny*snapshot.nz} voxels filled${joins} · V2 ${metrics.mix[2]} / V3 ${metrics.mix[3]} / V4 ${metrics.mix[4]}`;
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
$('lay-tower').onclick = () => {
  laid = !laid;
  topView = false;
  syncPose();
  showSelection();
};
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
$('playback-position').oninput=event=>{
  const target = Number(event.currentTarget.value);
  playing = false;
  if (target < stepIndex) {
    collapsed.clear();
    stepIndex = 0;
  }
  while (stepIndex < target) applyStep();
  draw();
  updatePlayback();
};
$('colour-mode').onchange=draw;
$('geometry-mode').onchange=()=>{clearSurfaces();draw();};
window.addEventListener('storage', event => {
  if (event.key !== 'seamform-multipipe-params-v1') return;
  tileDesign = readTileDesign();
  if ($('geometry-mode').value === 'tile-design') {
    clearSurfaces();
    draw();
  }
});
$('show-voxels').onchange=()=>{voxelBoxes.visible=$('show-voxels').checked;};
$('show-grid').onchange=()=>{ground.visible=$('show-grid').checked;};
$('watch-story').onclick=async()=>{
  const button=$('watch-story');
  const option = active(), variants = groups[selectedGroup].options.map(viewedOption);
  button.disabled=true;
  try {
    const {openWorkshopStoryboard}=await import('./workshop-storyboard.js');
    playing=false;
    updatePlayback();
    openWorkshopStoryboard(option, variants, storyOptions());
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
  const { id, pose } = active();
  link.download=`wfc-${snapshot.nx}x${snapshot.ny}x${snapshot.nz}-seed-${snapshot.seed}${id ? '-'+id : ''}${pose === 'laid' ? '-laid' : ''}.json`;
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
  const byId=Boolean(params.get('option') && selectOption(option=>option.id===params.get('option')));
  const rankSeven=!byId && Number(requested)===rankSevenSeed;
  const opened=byId||rankSeven||Boolean(requested && selectOutcome(Number(requested)));
  if (rankSeven) {
    $(params.get('variant')==='best'?'best-seed-seven':'find-seed-seven').click();
  } else if (!opened) {
    parent.postMessage({type:'workshop:request-exploration-selection'},location.origin);
  } else if (params.get('story')==='1') {
    $('watch-story').click();
  }
  loadStability();
  loadRankSevenStoryboard(true).then(({option,report})=>{
    $('seed-seven-result').textContent=`${(option.analysis.worst*1000).toFixed(2)} mm lowest peak · ${report.voxelSize*1000} mm voxels`;
  }).catch(()=>{});
} catch (error) {
  $('status').textContent = error.message;
}

