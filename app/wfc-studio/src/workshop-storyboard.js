import * as THREE from 'three';
import { assemblyCellPoint, buildDesignedTile, buildWeldedTileNetwork, workshopValencyColour, WORKSHOP_ORTHOGONAL_FINE } from './workshop-tiles.js';
import { storyStructure } from './workshop-story-structure.js';
import { startStoryVideo } from './workshop-story-video.js';
import { WORKSHOP_VIEW_DIRECTION, workshopFrameHeight } from './workshop-camera.js';
import { addWeldedValencies, workshopMeshGeometry } from './workshop-render-geometry.js';
import { rotationGeometryKey } from './tile-rotation-groups.js';
import { playbackOption } from './workshop-exploration-options.js';

const BACKGROUND = '#242424';
const TILE_SHOT_SECONDS = 5.5;
// Keep the presentation surfaces closed without changing the editable tile design.
const STORY_SOLID_TILE_DESIGN = { ...WORKSHOP_ORTHOGONAL_FINE, orthoCaps: 'flat' };
const UP = new THREE.Vector3(0, 1, 0);
const clamp = value => Math.min(1, Math.max(0, value));
const ease = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const cellKey = (cell, snapshot) => cell.x + snapshot.nx * (cell.z + snapshot.nz * cell.y);
const cellPosition = (cell, snapshot) => new THREE.Vector3(
  (cell.x + .5 - snapshot.nx / 2) * snapshot.size,
  (cell.y + .5) * snapshot.size,
  (cell.z + .5 - snapshot.nz / 2) * snapshot.size,
);

function usedTileFamilies(snapshot) {
  const styles = new Map();
  for (const module of snapshot.modules) {
    if (!module.geometry?.lines?.length) continue;
    const key = rotationGeometryKey(module.geometry.lines);
    if (!styles.has(key)) styles.set(key, module);
  }
  return [...styles.values()].sort((a, b) => a.valency - b.valency || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

function playbackFrames(option) {
  const occupied = new Map();
  const frames = [new Map()];
  for (const changes of option.animation.steps) {
    for (let i = 0; i < changes.length; i += 2) {
      const index = changes[i];
      const variant = option.animation.tiles[changes[i + 1]];
      if (variant) occupied.set(index, variant);
      else occupied.delete(index);
    }
    frames.push(new Map(occupied));
  }
  return frames;
}

function makeDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'workshop-story';
  dialog.setAttribute('aria-labelledby', 'story-title');
  dialog.innerHTML = `
    <header>
      <h2 id="story-title">Assembly storyboard</h2>
      <div class="story-view-controls">
        <div class="story-valencies" role="group" aria-label="Highlight by valency"></div>
      </div>
      <button type="button" data-close>Close</button>
    </header>
    <nav class="story-chapters" aria-label="Storyboard chapters"></nav>
    <div class="story-stage">
      <div class="story-copy">
        <small data-kicker></small><h3 data-title></h3><p data-copy></p><p data-detail></p>
        <button type="button" class="story-welded-action" data-open-welded hidden>Open welded in Tile Design</button>
        <div class="story-tile-controls" hidden>
          <label>Tile used in this outcome <select aria-label="Tile used in this outcome"></select></label>
          <a data-tile-link>Link to this tile animation</a>
        </div>
      </div>
    </div>
    <footer>
      <button type="button" data-play>Pause</button>
      <button type="button" data-restart>Restart</button>
      <button type="button" data-export>Download full video</button>
      <button type="button" data-export-chapter>Download chapter video</button>
      <button type="button" data-export-cancel hidden>Cancel export</button>
      <small class="story-export-status" data-export-status role="status"></small>
      <label class="story-seek">Timeline <input aria-label="Storyboard timeline" type="range" min="0" value="0" step=".05"><output></output></label>
    </footer>`;
  document.body.append(dialog);
  return dialog;
}

export function openWorkshopStoryboard(option, variants, viewOptions = {}) {
  option = playbackOption(option);
  const { initialTile } = viewOptions;
  let highlightedValency = option.metrics.mix[viewOptions.highlightedValency] ? viewOptions.highlightedValency : 0;
  const { snapshot } = option;
  const dialog = makeDialog();
  const $ = selector => dialog.querySelector(selector);
  const viewport = $('.story-stage');
  const timeline = $('input');
  const playButton = $('[data-play]');
  const horizontal = snapshot.nx > snapshot.ny;
  const length = snapshot.nx * snapshot.size;
  const height = snapshot.ny * snapshot.size;
  const families = usedTileFamilies(snapshot);
  const kitPages = Math.max(1, Math.ceil(families.length / 8));
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  } catch (error) {
    dialog.remove();
    throw error;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.setAttribute('aria-label', 'Animated storyboard of the selected WFC model');
  viewport.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BACKGROUND);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .01, 80);
  const stage = new THREE.Group();
  scene.add(stage, new THREE.HemisphereLight(0xe9e7e2, 0x393938, 1.25));
  const key = new THREE.DirectionalLight(0xfffdf7, 2.1);
  key.position.set(-6.5, 5, 7.4);
  key.target.position.set(0, 1, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {left:-12,right:12,top:13,bottom:-13,near:.1,far:49});
  key.shadow.bias = -.0002;
  key.shadow.normalBias = .012;
  scene.add(key, key.target);
  const fill = new THREE.DirectionalLight(0xdfe6f0, .22);
  fill.position.set(4, 3, -6);
  scene.add(fill);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(150, 150), new THREE.ShadowMaterial({ opacity: .71 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -.007;
  floor.receiveShadow = true;
  scene.add(floor);

  const geometryCache = new Map();
  const ivory = new THREE.MeshStandardMaterial({ color: 0xdedbd3, roughness: .93 });
  const degrees = [2, 3, 4];
  const materials = new Map(degrees.map(degree => [degree,
    new THREE.MeshStandardMaterial({ color: workshopValencyColour(degree), roughness: .88 }),
  ]));
  const faded = new THREE.MeshStandardMaterial({ color: '#5a5b63', roughness: .92 });
  const valencyMaterial = module => highlightedValency && module.valency !== highlightedValency
    ? faded : materials.get(module.valency) || ivory;
  const valencyButtons = [0, ...degrees].map(degree => {
    const button = document.createElement('button');
    button.type = 'button';
    const count = option.metrics.mix[degree] || 0;
    button.textContent = degree ? 'V' + degree + ' · ' + count : 'All';
    if (degree) button.style.setProperty('--valency-colour', workshopValencyColour(degree));
    button.onclick = () => {
      highlightedValency = highlightedValency === degree ? 0 : degree;
      activeFrame = -1;
      if (highlightedValency && chapters[activeIndex]?.id === 'generation') {
        const first = examples.findIndex(tile => tile.valency === highlightedValency);
        if (first >= 0) time = first * TILE_SHOT_SECONDS;
      }
      updateViewControls();
      render();
    };
    $('.story-valencies').append(button);
    return { button, degree, unavailable: Boolean(degree && !count) };
  });

  function updateViewControls() {
    for (const { button, degree, unavailable } of valencyButtons) {
      button.setAttribute('aria-pressed', String(degree === highlightedValency));
      button.disabled = unavailable;
    }
  }
  updateViewControls();
  const ghost = new THREE.LineBasicMaterial({ color: 0xc4c2bd, transparent: true, opacity: .28 });
  function moduleGeometry(module, size) {
    const key = `${size}:${JSON.stringify(module.geometry.lines)}`;
    if (!geometryCache.has(key)) {
      const segments = module.geometry.lines.map(({a,b})=>({a:a.map(value=>value*size), b:b.map(value=>value*size)}));
      const data = buildDesignedTile(segments, STORY_SOLID_TILE_DESIGN);
      geometryCache.set(key, workshopMeshGeometry(data));
    }
    return geometryCache.get(key);
  }
  function makeTile(module, size, material=ivory) {
    const mesh = new THREE.Mesh(moduleGeometry(module, size), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
  function group() {
    const result = new THREE.Group();
    stage.add(result);
    return result;
  }

  const moduleById = new Map([...snapshot.modules, ...option.animation.modules].map(tile => [tile.id, tile]));
  const partsGroup = group();
  const parts = snapshot.cells.map((cell, index) => {
    const module = moduleById.get(cell.module || cell.key);
    const mesh = makeTile(module, snapshot.size, valencyMaterial(module));
    partsGroup.add(mesh);
    const position = cellPosition(cell, snapshot);
    const rotation = new THREE.Quaternion().fromArray(cell.quaternion || [0,0,0,1]);
    const salt = Math.sin(index * 3.719);
    const offset = new THREE.Vector3(position.x * 1.4 + .17 * salt, .2 + position.y * .21 + .11 * (cell.x + cell.z), position.z * 1.25 - .14 * salt);
    const explodedRotation = rotation.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(UP, .55 * salt));
    return { mesh, module, position, rotation, offset, explodedRotation, index: cellKey(cell, snapshot), order: cell.y / Math.max(1, snapshot.ny-1) };
  });
  const hasTrace = !option.animation.placementReplay && option.animation.steps.length > 0;
  const frames = playbackFrames(option);
  const collapseGroup = group();
  const collapseSlots = new Map();
  const setCollapse = frame => {
    for (const [index, mesh] of collapseSlots) mesh.visible = frame.has(index);
    for (const [index, variant] of frame) {
      const module = moduleById.get(variant.module);
      let mesh = collapseSlots.get(index);
      if (!mesh) {
        mesh = makeTile(module, snapshot.size);
        mesh.position.copy(cellPosition({
          x: index % snapshot.nx,
          y: Math.floor(index / (snapshot.nx * snapshot.nz)),
          z: Math.floor(index / snapshot.nx) % snapshot.nz,
        }, snapshot));
        collapseSlots.set(index, mesh);
        collapseGroup.add(mesh);
      }
      mesh.visible = true;
      mesh.geometry = moduleGeometry(module, snapshot.size);
      mesh.quaternion.fromArray(variant.quaternion || [0,0,0,1]);
      mesh.material = valencyMaterial(module);
    }
  };

  const generationGroup = group();
  const usedIds = new Set(snapshot.cells.map(cell=>cell.module || cell.key));
  const braceId = option.reinforcement?.tileId;
  const startsWithBrace = module => Number(module.id === braceId);
  const examples = snapshot.modules.filter(tile=>usedIds.has(tile.id) && tile.geometry?.lines?.length)
    .sort((a,b)=>startsWithBrace(b)-startsWithBrace(a)||a.valency-b.valency||a.name.localeCompare(b.name,undefined,{numeric:true}));
  const tileControls = $('.story-tile-controls');
  const tilePicker = tileControls.querySelector('select');
  const tileLink = $('[data-tile-link]');
  for (const [i,module] of examples.entries()) {
    tilePicker.add(new Option(`${i+1}. ${module.name} · V${module.valency}`,module.id));
  }
  const voxelSize = snapshot.size;
  const generationScale = 3.7;
  const stageHeight = 1.45;
  const voxel = new THREE.BoxGeometry(voxelSize,voxelSize,voxelSize);
  const voxelGeometry = new THREE.EdgesGeometry(voxel);
  voxel.dispose();
  const voxelOutline = new THREE.LineSegments(voxelGeometry, new THREE.LineBasicMaterial({
    color: '#9b9ca8', transparent: true, opacity: .56, depthWrite: false,
  }));
  generationGroup.add(voxelOutline);
  const guideEdges = [];
  for (const axis of [0, 1, 2]) {
    const vertices = [[-1,-1],[1,-1],[1,1],[-1,1]].map(pair =>
      [0,1,2].map(index => index === axis ? 0 : pair[index - Number(index > axis)] * voxelSize / 2));
    vertices.forEach((point, i) => guideEdges.push(...point, ...vertices[(i + 1) % 4]));
  }
  const dashedGeometry = new THREE.BufferGeometry();
  dashedGeometry.setAttribute('position', new THREE.Float32BufferAttribute(guideEdges, 3));
  const dashedMaterial = new THREE.LineDashedMaterial({ color: '#da8984',
    dashSize: voxelSize * .011, gapSize: voxelSize * .04, transparent: true, opacity: .68 });
  const dashedPlanes = new THREE.LineSegments(dashedGeometry, dashedMaterial);
  dashedPlanes.computeLineDistances();
  voxelOutline.add(dashedPlanes);
  const portGeometry = new THREE.SphereGeometry(voxelSize*.017, 9, 7);
  const guideMaterials = [
    new THREE.MeshBasicMaterial({color:0x85817b,transparent:true,opacity:.58}),
    new THREE.MeshBasicMaterial({color:0xf3dfc0}),
  ];
  function portMarker(position, selected = false, parent = generationGroup) {
    const marker = new THREE.Mesh(portGeometry, guideMaterials[Number(selected)]);
    marker.position.fromArray(position);
    parent.add(marker);
    return marker;
  }
  const guides = [portMarker([0,0,0],true)];
  guides[0].scale.setScalar(1.5);
  for(let axis=0;axis<3;axis++) for(const direction of [-1,1]){
    const face=[0,0,0];
    face[axis]=voxelSize*direction/2;
    guides.push(portMarker(face));
    for(let transverse=0;transverse<3;transverse++){
      if(transverse===axis) continue;
      for(const sign of [-1,1]){
        const arm=face.slice();
        arm[transverse]=sign*voxelSize/4;
        guides.push(portMarker(arm));
      }
    }
  }
  const onFace = point => point.some(value => Math.abs(Math.abs(value) - .5) < 1e-7);
  const generatedFeatures = examples.map(module => {
    const feature = new THREE.Group();
    const junctions = new THREE.Group();
    generationGroup.add(feature);
    feature.add(junctions);
    const seen = new Set();
    const lines = module.geometry.lines.map(({ a, b }) => {
      const [port, inner] = onFace(b) && !onFace(a) ? [b, a] : [a, b];
      const scaledPort = port.map(value => value * voxelSize);
      const scaledInner = inner.map(value => value * voxelSize);
      if (onFace(port)) portMarker(scaledPort, true, feature).scale.setScalar(2);
      const key = inner.join(',');
      if (!onFace(inner) && !seen.has(key)) {
        portMarker(scaledInner, true, junctions).scale.setScalar(1.1);
        seen.add(key);
      }
      return { port: scaledPort, inner: scaledInner };
    });
    return { feature, junctions, lines };
  });
  const branchMaterial = new THREE.LineBasicMaterial({color:0xeee1ce});
  const branches = new THREE.LineSegments(new THREE.BufferGeometry(), branchMaterial);
  const branchPositions = new Float32Array(Math.max(0,...generatedFeatures.map(item=>item.lines.length))*6);
  const branchAttribute = new THREE.BufferAttribute(branchPositions,3);
  branches.geometry.setAttribute('position', branchAttribute);
  branches.frustumCulled = false;
  generationGroup.add(branches);
  generationGroup.scale.setScalar(generationScale);
  generationGroup.position.set(0,stageHeight,0);

  const generatedSurfaces = new Map();
  const cageMaterial = new THREE.LineBasicMaterial({color:0xf2d2a4});
  const smoothMaterial = new THREE.MeshStandardMaterial({color:0xe6ded1,roughness:.72,side:THREE.DoubleSide});
  function surfaceStages(index) {
    if (generatedSurfaces.has(index)) return generatedSurfaces.get(index);
    const segments = examples[index].geometry.lines.map(({a,b})=>({
      a:a.map(value=>value*voxelSize),b:b.map(value=>value*voxelSize),
    }));
    const raw = buildDesignedTile(segments, WORKSHOP_ORTHOGONAL_FINE, 0);
    const edges=[], seen=new Set();
    for (const face of raw.faces) for (let i=0;i<face.length;i++) {
      const a=face[i], b=face[(i+1)%face.length], id=a<b?`${a}:${b}`:`${b}:${a}`;
      if (seen.has(id)) continue;
      seen.add(id);
      edges.push(...raw.verts[a],...raw.verts[b]);
    }
    const cageGeometry=new THREE.BufferGeometry();
    cageGeometry.setAttribute('position',new THREE.Float32BufferAttribute(edges,3));
    const cage=new THREE.LineSegments(cageGeometry,cageMaterial);
    const surface = new THREE.Mesh(moduleGeometry(examples[index], voxelSize), smoothMaterial);
    surface.castShadow=true;
    generationGroup.add(cage,surface);
    generatedSurfaces.set(index,{cage,surface});
    return {cage,surface};
  }

  let activeExample = -1;
  function setTileLink(index) {
    if (activeExample===index) return;
    activeExample=index;
    tilePicker.value=examples[index].id;
    const url=new URL('/',location.origin);
    url.search=new URLSearchParams({view:'wfc','wfc-view':'explore',seed:String(snapshot.seed),story:'1',tile:examples[index].id});
    if (option.id) url.searchParams.set('option', option.id);
    else if (option.analysis && option.label !== 'Original Seed 7') url.searchParams.set('variant', 'best');
    if (option.pose === 'laid') url.searchParams.set('pose', 'laid');
    tileLink.href=url.href;
    tileLink.target='_top';
  }
  function showGeneration(time) {
    const index=Math.min(examples.length-1,Math.floor(time/TILE_SHOT_SECONDS));
    const chosen=generatedFeatures[index];
    if(!chosen) return '';
    const local=time-index*TILE_SHOT_SECONDS;
    const cageAt=2.7;
    const smoothAt=3.65;
    setTileLink(index);
    generatedFeatures.forEach(({ feature }, i) => { feature.visible = i === index && local >= .55 && local < cageAt; });
    guides.forEach((marker, i) => { marker.visible = i === 0 ? local < .55 : local < cageAt; });
    chosen.junctions.visible = local >= .85;
    dashedPlanes.visible=local<smoothAt;
    branches.visible=local<cageAt;
    const colour=workshopValencyColour(examples[index].valency);
    guideMaterials[1].color.set(colour);
    branchMaterial.color.set(colour);
    smoothMaterial.color.set(colour);
    for(const [i,{port,inner}] of chosen.lines.entries()){
      const progress=ease((local-.85-i*.11)/1.05);
      branchPositions.set(port, i * 6);
      branchPositions.set(port.map((value, axis) => value + (inner[axis] - value) * progress), i * 6 + 3);
    }
    branchAttribute.needsUpdate=true;
    branches.geometry.setDrawRange(0,chosen.lines.length*2);
    for(const {cage,surface} of generatedSurfaces.values()){cage.visible=false;surface.visible=false;}
    if(local>=cageAt){
      const {cage,surface}=surfaceStages(index);
      cage.visible=local<smoothAt+.35;
      surface.visible=local>=smoothAt;
    }
    generationGroup.rotation.y=.12*Math.sin(local*.74)+(local>=smoothAt?.15*ease((local-smoothAt)/1.7):0);
    const step=local<.55?'Available face centres and half-arm points'
      :local<.85?'Choose face ports'
      :local<cageAt?'Draw branches from the selected face points'
      :local<smoothAt?'Build the orthogonal quad cage'
      :'Smooth the cage · Catmull–Clark ×3';
    return `${index+1} / ${examples.length} · ${examples[index].name} · V${examples[index].valency} · ${step}`;
  }

  const kitGroup = group();
  const kitTiles = families.map(module => makeTile(module, snapshot.size, valencyMaterial(module)));
  kitGroup.add(...kitTiles);
  const selectionShotLength = 2.65;
  const selectionShots = degrees.flatMap(degree => {
    const indices = families.flatMap((tile, index) => tile.valency === degree ? [index] : []);
    return Array.from({ length: Math.ceil(indices.length / 8) }, (_, page) => ({
      degree, indices: indices.slice(page * 8, (page + 1) * 8), count: indices.length,
    }));
  });
  function updateKit(selected, time, coloured) {
    const count = selected.length;
    for (const [index, mesh] of kitTiles.entries()) {
      const local = selected.indexOf(index);
      mesh.visible = local >= 0;
      if (!mesh.visible) continue;
      const columns = count <= 4 ? count : 4;
      const row = Math.floor(local / columns);
      const col = local % columns;
      mesh.position.set((col-(columns-1)/2) * 1.0, .5 + .09*Math.sin(time*2+local*.7), row * 1.12 - .52);
      mesh.rotation.set(.13 + .30*Math.sin(time*.9+local*.26), .38*time + local*.35, -.18);
      mesh.material = coloured ? valencyMaterial(families[index]) : ivory;
    }
  }

  const weldedGroup = group();
  const weldedGeometries = new Map();
  const weldedMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .88, side: THREE.DoubleSide });
  function weldedMesh(model) {
    if (!weldedGeometries.has(model)) {
      const modules = new Map(model.modules.map(module => [module.id, module]));
      const lines = model.cells.flatMap(cell => (modules.get(cell.module || cell.key)?.geometry?.lines || [])
        .map(({ a,b }) => ({ a: assemblyCellPoint(a,cell,model), b: assemblyCellPoint(b,cell,model) })));
      const geometry = workshopMeshGeometry(buildWeldedTileNetwork(lines, STORY_SOLID_TILE_DESIGN));
      weldedGeometries.set(model, { geometry, paint: addWeldedValencies(geometry, model) });
    }
    const { geometry, paint } = weldedGeometries.get(model);
    const mesh = new THREE.Mesh(geometry, weldedMaterial);
    mesh.userData.paintValencies = paint;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  function showWeldedValencies(mesh) {
    mesh.userData.paintValencies(highlightedValency);
  }
  const variationsGroup = group();
  const variations = variants.map(() => {
    const model=new THREE.Group();
    variationsGroup.add(model);
    model.scale.setScalar(.76);
    return model;
  });

  const structure = storyStructure(snapshot);
  const shellMaterials = new Map(degrees.map(degree => [degree, new THREE.MeshStandardMaterial({
    color: workshopValencyColour(degree), roughness: .86, transparent: true, opacity: .145, depthWrite: false,
  })]));
  const shell = new THREE.Group();
  for (const { mesh, module, position, rotation } of parts) {
    const material = shellMaterials.get(module.valency);
    if (!material) continue;
    const reference = new THREE.Mesh(mesh.geometry, material);
    reference.position.copy(position);
    reference.quaternion.copy(rotation);
    shell.add(reference);
  }
  structure.view.add(shell);
  stage.add(structure.view);
  const pageSize = 3;
  const variationPages = Math.max(1, Math.ceil(variants.length / pageSize));
  const variationPage = (local, duration) => Math.min(variationPages - 1, Math.floor(local / (duration / variationPages)));
  const comparedPeak = option.reinforcement && option.pose !== 'laid'
    ? `Fixed-base peak movement: ${(option.reinforcement.originalPeak * 1000).toFixed(2)} → ${(option.analysis.worst * 1000).toFixed(2)} mm with self-weight and 10 N sideways.`
    : 'Fine surface reference · Beam motion under self-weight + 10 N sideways.';
  const variationCopy = variants.some(item => item.reinforcement)
    ? 'Original Seed 7, junction studies and the one-tile brace, compared at the same voxel size.'
    : option.analysis ? 'Same voxels and ports. Compared by peak movement.' : 'Solved options shown at a common scale.';

  const chapters = [
    {id:'generation', label:'Tile generation', duration:Math.max(TILE_SHOT_SECONDS,examples.length*TILE_SHOT_SECONDS), view:generationGroup, title:'Tile generation',
      copy:braceId ? 'The added V3 brace is shown first.' : 'Snap points → orthogonal quads → ×3 Fine.'},
    {id:'selection', label:'Tile selection', duration:Math.max(selectionShotLength, selectionShots.length * selectionShotLength),
      view:kitGroup, title:'Tile selection', copy:'Shapes grouped by branch count.'},
    {id:'collapse', label:hasTrace?'WFC collapse':'Placement replay', duration:9, view:collapseGroup,
      title:hasTrace ? (option.pose === 'laid' ? 'Rotated collapse replay' : 'WFC collapse') : 'Placement replay',
      copy:hasTrace ? (option.pose === 'laid' ? 'Original solver steps laid onto their side.' : 'Recorded solver steps.') :
        braceId ? 'The existing placements build up first, then the V3 brace joins three neighbours.'
          : 'Saved tile positions and rotations replayed in placement order.'},
    {id:'parts', label:'Parts', duration:6, view:partsGroup, title:'Parts',
      copy:'Exploded view of the solved modules.'},
    {id:'kit', label:'Tile kit', duration:Math.max(5,kitPages*2.5), view:kitGroup, title:'Tile kit',
      copy:'One of each used shape.'},
    {id:'assembly', label:'Assembly', duration:10, view:partsGroup, title:'Assembly',
      copy:'Modules return to their solved positions.'},
    {id:'welded', label:'Welded finish', duration:6, view:weldedGroup, title:'Welded finish',
      copy:'Continuous ×3 Fine surface, coloured by tile valency.'},
    {id:'structure', label:'Structural response', duration:7, view:structure.view, title:'Structural response',
      copy:comparedPeak},
    {id:'variations', label:'Variations', duration:Math.max(7, variationPages * 4), view:variationsGroup, title:'Variations',
      copy:variationCopy},
  ];
  let total = 0;
  for (const chapter of chapters) { chapter.start = total; total += chapter.duration; }
  const chapterButtons = chapters.map(chapter => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = chapter.label;
    button.onclick = () => { time = chapter.start; render(); };
    $('.story-chapters').append(button);
    return button;
  });
  const initialIndex = examples.findIndex(tile=>tile.id===initialTile);
  let time = initialIndex < 0 ? 0 : TILE_SHOT_SECONDS*initialIndex;
  let lastTime = 0;
  let activeIndex = -1;
  let activeFrame = -1;
  let running = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let closed = false;
  let lastDetail = '';
  timeline.max = String(total);
  const subtitle = (option.label || ('Seed ' + snapshot.seed)) + ' · ' +
    [snapshot.nx, snapshot.ny, snapshot.nz].join(' × ') + ' · ' + snapshot.size * 1000 + ' mm voxels';
  $('[data-kicker]').textContent = subtitle;
  structure.ready.then(() => render());

  function cameraFor(chapter, local) {
    const width = viewport.clientWidth;
    const tall = width < 640;
    const aspect = width / Math.max(1, viewport.clientHeight);
    const kit = chapter.id === 'selection' || chapter.id === 'kit';
    const generation = chapter.id === 'generation';
    const variation = chapter.id === 'variations';
    const sideways = horizontal && !kit && !generation;
    const direction = kit ? new THREE.Vector3(Math.sin(.43), .89, Math.cos(.43)).normalize() : WORKSHOP_VIEW_DIRECTION;
    const right = new THREE.Vector3().crossVectors(UP,direction).normalize();
    const spacing = Math.hypot(sideways ? snapshot.ny : snapshot.nx, snapshot.nz)*snapshot.size*.76+.4;
    const first = variationPage(local, chapter.duration) * pageSize;
    const visibleCount = variation ? Math.min(pageSize, variations.length - first) : 0;
    const variationWidth = spacing * visibleCount;
    if (variation) variations.forEach((model,index)=>{
      const offset = (index - first - (visibleCount - 1) / 2) * spacing;
      if (sideways) model.position.set(0, -offset, 0);
      else model.position.copy(right).multiplyScalar(offset);
    });
    const tileSpan = voxelSize * generationScale;
    const expansion = chapter.id === 'parts' ? ease(local / 2.1)
      : chapter.id === 'assembly' ? 1 - ease((local - 6) / 2.2) : 0;
    const size = new THREE.Vector3(length * (1 + 1.52 * expansion),
      height * (1 + .26 * expansion), snapshot.nz * snapshot.size * (1 + 1.36 * expansion));
    const modelHeight = workshopFrameHeight(size, aspect, direction);
    const variationFrame = sideways
      ? workshopFrameHeight(new THREE.Vector3(length * .76, height * .76 + spacing * (visibleCount - 1), size.z * .76), aspect, direction)
      : Math.max(modelHeight, variationWidth / (aspect * .8));
    const framingHeight = generation ? Math.max(tileSpan * 1.77, tileSpan * 1.52 / aspect)
      : kit ? Math.max(3.0, 5.4 / aspect) : variation ? variationFrame : modelHeight;
    const focus = new THREE.Vector3(0, generation ? stageHeight : kit ? .40
      : height * (variation ? .38 : .50 + .22 * expansion), 0);
    if (!tall && !sideways) focus.addScaledVector(right, -framingHeight * aspect * .038);
    camera.position.copy(focus).addScaledVector(direction,24);
    camera.lookAt(focus);
    camera.left = -framingHeight*aspect/2;
    camera.right = -camera.left;
    camera.top = framingHeight/2;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
  }
  function render() {
    if (closed) return;
    const index = chapters.findLastIndex(chapter => chapter.start <= time);
    const chapter = chapters[index];
    const local = time - chapter.start;
    if (activeIndex !== index) {
      activeIndex = index;
      activeFrame = -1;
      for (const view of stage.children) view.visible = view === chapter.view;
      $('[data-title]').textContent = chapter.title;
      $('[data-copy]').textContent = chapter.copy;
      tileControls.hidden = chapter.id!=='generation';
      $('[data-open-welded]').hidden=chapter.id!=='welded';
      chapterButtons.forEach((button,i) => {
        if (i === index) button.setAttribute('aria-current','step');
        else button.removeAttribute('aria-current');
      });
    }
    let detail = '';
    if (chapter.id === 'generation') detail = showGeneration(local);
    if (chapter.id === 'selection') {
      const shots = highlightedValency ? selectionShots.filter(shot => shot.degree === highlightedValency) : selectionShots;
      const shot = shots[Math.min(shots.length - 1, Math.floor(local / selectionShotLength))];
      if (shot) {
        const { degree, indices, count } = shot;
        updateKit(indices, local, true);
        detail = 'Valency ' + degree + ' · ' + degree + ' branches per tile · ' + count +
          (count === 1 ? ' shape · ' : ' shapes · ') + option.metrics.mix[degree] + ' placements';
      }
    }
    if (chapter.id === 'collapse') {
      const substep = Math.min(frames.length - 1, Math.floor(clamp(local/7.8)*(frames.length-1)));
      if (substep !== activeFrame) {
        setCollapse(frames[substep]);
        activeFrame = substep;
      }
      detail = `${hasTrace?'Step':'Placement'} ${substep} / ${frames.length-1} · ${frames[substep].size} / ${snapshot.cells.length} tiles`;
      if (braceId && substep === frames.length - 1) detail += ' · V3 brace fitted';
    }
    if (chapter.id === 'parts' || chapter.id === 'assembly') {
      const exploding = chapter.id === 'parts';
      const count = new Set();
      for (const part of parts) {
        const spread = exploding
          ? ease((local - part.order * 2.4)/2.1)
          : 1-ease((local - part.order * 6.0)/2.2);
        part.mesh.material = valencyMaterial(part.module);
        part.mesh.position.copy(part.position).addScaledVector(part.offset,spread);
        part.mesh.quaternion.copy(part.rotation).slerp(part.explodedRotation,spread);
        if (spread < .001) count.add(part.index);
      }
      detail = exploding ? `${snapshot.cells.length} modules · ${snapshot.modules.length} tile types` : `${count.size} / ${snapshot.cells.length} modules seated`;
    }
    if (chapter.id === 'kit') {
      const page = Math.min(kitPages-1, Math.floor(local / (chapter.duration / kitPages)));
      const selected = Array.from({length:Math.min(8,families.length-page*8)},(_,index)=>page*8+index);
      updateKit(selected,local,true);
      detail = `Kit page ${page+1} / ${kitPages} · ${families.length} shapes`;
    }
    if (chapter.id === 'welded') {
      if (!weldedGroup.children.length) weldedGroup.add(weldedMesh(snapshot));
      showWeldedValencies(weldedGroup.children[0]);
      detail = snapshot.cells.length + ' placements · Pastel surfaces show tile valency';
    }
    if (chapter.id === 'structure') {
      for (const [degree, material] of shellMaterials) {
        material.opacity = !highlightedValency || highlightedValency === degree ? .145 : .038;
      }
      detail = structure.update(local / chapter.duration, highlightedValency);
    }
    if (chapter.id === 'variations') {
      const first = variationPage(local, chapter.duration) * pageSize;
      const visible = variants.slice(first, first + pageSize);
      variations.forEach((model,index) => {
        model.visible = index >= first && index < first + pageSize;
        if (!model.visible) return;
        const variant = variants[index].snapshot;
        if (!model.children.length) model.add(weldedMesh(variant));
        showWeldedValencies(model.children[0]);
        model.rotation.y = .08 * Math.sin(local*.66);
      });
      detail = visible.map(item => item.analysis
        ? item.label + ' · ' + (item.analysis.worst*1000).toFixed(2) + ' mm'
        : 'Seed ' + item.snapshot.seed).join(' / ');
    }
    if (detail !== lastDetail) {
      $('[data-detail]').textContent = detail;
      lastDetail = detail;
    }
    cameraFor(chapter,local);
    renderer.render(scene,camera);
    if (recording) recording.video.frame(renderer.domElement, chapter.title, subtitle, detail, option.metrics.mix, highlightedValency);
    timeline.value = String(time);
    $('output').value = `${clock(time)} / ${clock(total)}`;
    playButton.textContent = running ? 'Pause' : time >= total ? 'Replay' : 'Play';
  }

  let recording;
  const exportStatus = $('[data-export-status]');
  const fullExport = $('[data-export]');
  const chapterExport = $('[data-export-chapter]');
  const cancelExport = $('[data-export-cancel]');
  const playbackControls = [timeline, playButton, $('[data-restart]'), tilePicker, ...chapterButtons];

  function exportState(active) {
    for (const control of [fullExport, chapterExport, ...playbackControls]) control.disabled = active;
    for (const { button, unavailable } of valencyButtons) button.disabled = active || unavailable;
    cancelExport.hidden = !active;
  }

  async function exportVideo(onlyChapter) {
    if (recording || fullExport.disabled) return;
    const chapter = chapters[activeIndex] || chapters[0];
    const begin = onlyChapter ? chapter.start : 0;
    const end = onlyChapter ? chapter.start + chapter.duration - .001 : total;
    const previous = { time, running };
    exportState(true);
    running = false;
    try {
      if (!onlyChapter || chapter.id === 'structure') {
        exportStatus.textContent = 'Preparing structural response…';
        await structure.ready;
      }
      if (closed || !fullExport.disabled) return;
      const variant = option.id ? '-' + option.id : option.analysis && option.label !== 'Original Seed 7' ? '-stiffened' : '';
      const pose = option.pose === 'laid' ? '-laid' : horizontal ? '-horizontal' : '';
      const video = startStoryVideo('wfc-seed-' + snapshot.seed + variant + pose + '-' +
        (onlyChapter ? chapter.id : 'full-sequence'));
      recording = { video, end, previous };
      time = begin;
      lastTime = 0;
      render();
      video.start();
      running = true;
      exportStatus.textContent = 'Recording ' + (onlyChapter ? chapter.label : 'full sequence') + '…';
      await video.done;
    } catch (error) {
      const current = recording;
      recording = null;
      current?.video.stop(false);
      time = previous.time;
      running = previous.running;
      exportState(false);
      exportStatus.textContent = error.message;
      render();
    }
  }
  function finishExport(download) {
    if (!recording) {
      exportState(false);
      exportStatus.textContent = '';
      return;
    }
    const { video, previous } = recording;
    recording = null;
    video.stop(download);
    time = previous.time;
    running = previous.running;
    exportState(false);
    exportStatus.textContent = download ? 'Video downloaded.' : 'Export cancelled.';
    render();
  }
  fullExport.onclick = () => exportVideo(false);
  chapterExport.onclick = () => exportVideo(true);
  cancelExport.onclick = () => finishExport(false);

  const resize = new ResizeObserver(() => {
    if (!viewport.clientWidth || !viewport.clientHeight || closed) return;
    renderer.setSize(viewport.clientWidth,viewport.clientHeight,false);
    render();
  });
  resize.observe(viewport);
  timeline.oninput = () => { time = Number(timeline.value); render(); };
  tilePicker.onchange = () => {
    const index=examples.findIndex(tile=>tile.id===tilePicker.value);
    if(index>=0){time=index*TILE_SHOT_SECONDS;render();}
  };
  playButton.onclick = () => {
    if (time >= total) time = 0;
    running = !running;
    render();
  };
  $('[data-restart]').onclick = () => { time = 0; render(); };
  $('[data-open-welded]').onclick=()=>{
    parent.postMessage({type:'workshop:explore-tile-design',snapshot,viewMode:'welded'},location.origin);
    dialog.close();
  };
  $('[data-close]').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    closed = true;
    recording?.video.stop(false);
    structure.dispose();
    for (const material of shellMaterials.values()) material.dispose();
    resize.disconnect();
    renderer.setAnimationLoop(null);
    for (const geometry of geometryCache.values()) geometry.dispose();
    for (const { geometry } of weldedGeometries.values()) geometry.dispose();
    weldedMaterial.dispose();
    for (const mesh of [floor, voxelOutline, branches]) mesh.geometry.dispose();
    voxelOutline.material.dispose();
    portGeometry.dispose();
    dashedGeometry.dispose();
    dashedMaterial.dispose();
    for (const { cage } of generatedSurfaces.values()) cage.geometry.dispose();
    cageMaterial.dispose();
    smoothMaterial.dispose();
    for (const material of [ivory, faded, ...materials.values(), ghost, floor.material, branchMaterial, ...guideMaterials]) material.dispose();
    key.shadow.dispose();
    renderer.dispose();
    dialog.remove();
  }, { once:true });
  dialog.showModal();
  renderer.setAnimationLoop(now => {
    if (running) {
      const end = recording?.end ?? total;
      time = Math.min(end, time + (lastTime ? Math.min(.1,(now-lastTime)*.001) : 0));
      if (time >= end) running = false;
      render();
      if (recording && time >= end) finishExport(true);
    }
    lastTime = now;
  });
  render();
  return dialog;
}
