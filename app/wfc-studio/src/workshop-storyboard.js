import * as THREE from 'three';
import { assemblyCellPoint, buildDesignedTile, buildWeldedTileNetwork, readTileDesign } from './workshop-tiles.js';
import { rotationGeometryKey } from './tile-rotation-groups.js';

const BACKGROUND = '#242424';
const TILE_SHOT_SECONDS = 5.5;
const DESIGN = {
  generator: 'ortho', orthoHub: 79, orthoPort: 63, orthoSegs: 2,
  orthoFlush: true, orthoCaps: 'flat', orthoSubd: 1,
};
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
  if (!option.animation.steps.length) {
    const {snapshot}=option;
    const ordered=[...snapshot.cells].sort((a,b)=>a.y-b.y||a.z-b.z||a.x-b.x);
    for (const cell of ordered) {
      occupied.set(cellKey(cell,snapshot),{module:cell.module||cell.key,quaternion:cell.quaternion});
      frames.push(new Map(occupied));
    }
    return frames;
  }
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
    <header><h2 id="story-title">Assembly storyboard</h2><button type="button" data-close>Close</button></header>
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
      <label class="story-seek">Timeline <input aria-label="Storyboard timeline" type="range" min="0" value="0" step=".05"><output></output></label>
    </footer>`;
  document.body.append(dialog);
  return dialog;
}

export function openWorkshopStoryboard(option, variants, initialTile) {
  const { snapshot } = option;
  const dialog = makeDialog();
  const $ = selector => dialog.querySelector(selector);
  const viewport = $('.story-stage');
  const timeline = $('input');
  const playButton = $('[data-play]');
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
  const mutedIvory = new THREE.MeshStandardMaterial({ color: 0xb7b2a9, roughness: .93 });
  const violet = new THREE.MeshStandardMaterial({ color: 0xa59bc2, roughness: .88 });
  const amber = new THREE.MeshStandardMaterial({ color: 0xd4ad71, roughness: .88 });
  const ghost = new THREE.LineBasicMaterial({ color: 0xc4c2bd, transparent: true, opacity: .28 });
  function moduleGeometry(module, size) {
    const key = `${size}:${JSON.stringify(module.geometry.lines)}`;
    if (!geometryCache.has(key)) {
      const segments = module.geometry.lines.map(({a,b})=>({a:a.map(value=>value*size), b:b.map(value=>value*size)}));
      const data = buildDesignedTile(segments, DESIGN);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(data.positions, 3));
      geometry.setIndex(data.indices);
      geometry.computeVertexNormals();
      geometryCache.set(key, geometry);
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
    const mesh = makeTile(moduleById.get(cell.module || cell.key), snapshot.size);
    partsGroup.add(mesh);
    const position = cellPosition(cell, snapshot);
    const rotation = new THREE.Quaternion().fromArray(cell.quaternion || [0,0,0,1]);
    const salt = Math.sin(index * 3.719);
    const offset = new THREE.Vector3(position.x * 1.4 + .17 * salt, .2 + position.y * .21 + .11 * (cell.x + cell.z), position.z * 1.25 - .14 * salt);
    const explodedRotation = rotation.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(UP, .55 * salt));
    return { mesh, position, rotation, offset, explodedRotation, index: cellKey(cell, snapshot), order: cell.y / Math.max(1, snapshot.ny-1) };
  });
  const finalTileAt = new Map(snapshot.cells.map(cell => [cellKey(cell, snapshot), cell.module || cell.key]));
  const hasTrace = option.animation.steps.length > 0;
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
      mesh.material = finalTileAt.get(index) === variant.module ? ivory : mutedIvory;
    }
  };

  const generationGroup = group();
  const usedIds = new Set(snapshot.cells.map(cell=>cell.module || cell.key));
  const examples = snapshot.modules.filter(tile=>usedIds.has(tile.id) && tile.geometry?.lines?.length)
    .sort((a,b)=>a.valency-b.valency||a.name.localeCompare(b.name,undefined,{numeric:true}));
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
  const voxelOutline = new THREE.LineSegments(voxelGeometry, ghost);
  generationGroup.add(voxelOutline);
  const portGeometry = new THREE.SphereGeometry(voxelSize*.017, 9, 7);
  const guideMaterials = [
    new THREE.MeshBasicMaterial({color:0x85817b,transparent:true,opacity:.58}),
    new THREE.MeshBasicMaterial({color:0xf3dfc0}),
  ];
  function portMarker(position, selected = false) {
    const marker = new THREE.Mesh(portGeometry, guideMaterials[Number(selected)]);
    marker.position.fromArray(position);
    generationGroup.add(marker);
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
  const generatedFeatures = examples.map(module=>{
    const feature = new THREE.Group();
    generationGroup.add(feature);
    const lines = module.geometry.lines.map(({a,b})=>{
      const port = a.some(value=>Math.abs(value)>.499) ? a : b;
      const inner = port===a ? b : a;
      return {port:port.map(value=>value*voxelSize),inner:inner.map(value=>value*voxelSize)};
    });
    for(const {port} of lines){
      const marker = new THREE.Mesh(portGeometry, guideMaterials[1]);
      marker.position.fromArray(port);
      marker.scale.setScalar(2);
      feature.add(marker);
    }
    return {feature,lines};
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
  const smoothMaterial = new THREE.MeshStandardMaterial({color:0xe6ded1,roughness:.85,transparent:true});
  const pipeDesign = {
    generator:'multipipe',nodeSize:19,strutSize:.85,endOffset:1,segments:1,
    kinkAngle:32,cubeFit:.5,caps:'flat',multipipeOutput:'subd',subdLevel:2,
  };
  function surfaceStages(index) {
    if (generatedSurfaces.has(index)) return generatedSurfaces.get(index);
    const segments = examples[index].geometry.lines.map(({a,b})=>({
      a:a.map(value=>value*voxelSize),b:b.map(value=>value*voxelSize),
    }));
    const raw = buildDesignedTile(segments,pipeDesign,0);
    const refined = buildDesignedTile(segments,pipeDesign,2);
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
    const surfaceGeometry=new THREE.BufferGeometry();
    surfaceGeometry.setAttribute('position',new THREE.Float32BufferAttribute(refined.positions,3));
    surfaceGeometry.setIndex(refined.indices);
    surfaceGeometry.computeVertexNormals();
    const surface=new THREE.Mesh(surfaceGeometry,smoothMaterial);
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
    generatedFeatures.forEach(({feature},i)=>{feature.visible=i===index&&local>=.55&&local<cageAt;});
    guides.forEach(marker=>{marker.visible=local<cageAt;});
    voxelOutline.visible=local<smoothAt;
    branches.visible=local<cageAt;
    for(const [i,{port,inner}] of chosen.lines.entries()){
      const progress=ease((local-.85-i*.11)/1.05);
      branchPositions.set(inner,i*6);
      branchPositions.set(inner.map((value,axis)=>value+(port[axis]-value)*progress),i*6+3);
    }
    branchAttribute.needsUpdate=true;
    branches.geometry.setDrawRange(0,chosen.lines.length*2);
    for(const {cage,surface} of generatedSurfaces.values()){cage.visible=false;surface.visible=false;}
    if(local>=cageAt){
      const {cage,surface}=surfaceStages(index);
      cage.visible=local<smoothAt+.35;
      surface.visible=local>=smoothAt;
      smoothMaterial.opacity=ease((local-smoothAt)/.42);
    }
    generationGroup.rotation.y=.12*Math.sin(local*.74)+(local>=smoothAt?.15*ease((local-smoothAt)/1.7):0);
    const step=local<.55?'Available face centres and half-arm points'
      :local<.85?'Choose face ports'
      :local<cageAt?`Connect ${examples[index].valency} branches to form the V${examples[index].valency} centrelines`
      :local<smoothAt?'Build the MultiPipe quad cage'
      :'Smooth the cage into SubD';
    return `${index+1} / ${examples.length} · ${examples[index].name} · ${step}`;
  }

  const kitGroup = group();
  const kitTiles = families.map(module => makeTile(module, snapshot.size, module.valency === 4 ? amber : violet));
  kitGroup.add(...kitTiles);
  const kitsByValency = [3,4].map(valency=>
    families.flatMap((tile,index)=>tile.valency===valency?[index]:[]));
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
      mesh.material = coloured ? families[index].valency === 4 ? amber : violet : ivory;
    }
  }

  const weldedGroup = group();
  const weldedGeometries = new Map();
  const weldedSettings = readTileDesign();
  function weldedMesh(model, material) {
    if (!weldedGeometries.has(model)) {
      const modules=new Map(model.modules.map(module=>[module.id,module]));
      const lines=model.cells.flatMap(cell=>(modules.get(cell.module||cell.key)?.geometry?.lines||[]).map(({a,b})=>({
        a:assemblyCellPoint(a,cell,model),b:assemblyCellPoint(b,cell,model),
      })));
      const result=buildWeldedTileNetwork(lines,weldedSettings,model.cells.length);
      const geometry=new THREE.BufferGeometry();
      geometry.setAttribute('position',new THREE.Float32BufferAttribute(result.positions,3));
      geometry.setIndex(result.indices);
      geometry.computeVertexNormals();
      weldedGeometries.set(model,geometry);
    }
    const mesh=new THREE.Mesh(weldedGeometries.get(model),material);
    mesh.castShadow=true;
    mesh.receiveShadow=true;
    return mesh;
  }
  const variationsGroup = group();
  const variations = variants.map(() => {
    const model=new THREE.Group();
    variationsGroup.add(model);
    model.scale.setScalar(.76);
    return model;
  });

  const chapters = [
    {id:'generation', label:'Tile generation', duration:Math.max(TILE_SHOT_SECONDS,examples.length*TILE_SHOT_SECONDS), view:generationGroup, title:'Tile generation',
      copy:'Watch each tile used in this outcome. Its ports become centrelines, then a MultiPipe cage and a smooth SubD surface.'},
    {id:'selection', label:'Tile selection', duration:5, view:kitGroup, title:'Tile selection',
      copy:`The saved assembly uses ${snapshot.modules.length} tile types, represented here by ${families.length} rotation-distinct shapes. Violet marks V3. Amber marks V4.`},
    {id:'collapse', label:hasTrace?'WFC collapse':'Placement replay', duration:9, view:collapseGroup, title:hasTrace?'WFC collapse':'Placement replay',
      copy:hasTrace?'Face ports and joint angles constrain which tile can fit. This chapter replays the recorded solver steps.':'This bottom-up replay uses the exact saved tiles and rotations. The original solver order was not recorded.'},
    {id:'parts', label:'Parts', duration:6, view:partsGroup, title:'Parts',
      copy:'The solved assembly separates into individual modules, keeping each piece tied to its position.'},
    {id:'kit', label:'Tile kit', duration:Math.max(5,kitPages*2.5), view:kitGroup, title:'Tile kit',
      copy:'Each rotation-distinct shape used in this solution appears in the kit.'},
    {id:'assembly', label:'Assembly', duration:10, view:partsGroup, title:'Assembly',
      copy:'The modules settle into the solved box. The finished form uses the original WFC positions and rotations.'},
    {id:'welded', label:'Welded finish', duration:6, view:weldedGroup, title:'Welded finish',
      copy:'The assembled centrelines become one continuous surface using the current welded settings from Tile Design.'},
    {id:'variations', label:'Variations', duration:7, view:variationsGroup, title:'Variations',
      copy:'The comparable solved options use the same welded settings and are shown at a common scale.'},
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
  $('[data-kicker]').textContent = `Seed ${snapshot.seed} · ${snapshot.nx} × ${snapshot.nz} × ${snapshot.ny} · ${snapshot.cells.length} tiles`;

  function cameraFor(chapter, local) {
    const width = viewport.clientWidth;
    const tall = width < 640;
    const aspect = width / Math.max(1, viewport.clientHeight);
    const kit = chapter.id === 'selection' || chapter.id === 'kit';
    const generation = chapter.id === 'generation';
    const variation = chapter.id === 'variations';
    const spread = chapter.id === 'parts' || chapter.id === 'assembly';
    const phase = local / chapter.duration;
    const yaw = kit ? .43 : .57 + .17 * Math.sin(phase * 2.8);
    const direction = new THREE.Vector3(Math.sin(yaw), kit ? .89 : .43, Math.cos(yaw)).normalize();
    const right = new THREE.Vector3().crossVectors(UP,direction).normalize();
    const spacing = Math.hypot(snapshot.nx,snapshot.nz)*snapshot.size*.76+.4;
    const variationWidth = spacing*variations.length;
    if (variation) variations.forEach((model,index)=>{
      model.position.copy(right).multiplyScalar((index-(variations.length-1)/2)*spacing);
    });
    const framingHeight = generation ? Math.max(3.2,4.3/aspect) : kit ? Math.max(3.2, 5.8 / aspect)
      : variation ? Math.max(height*1.17,variationWidth/(aspect*.61))
      : Math.max(height*(spread ? 1.45 : 1.27), height*.65/aspect);
    const focus = new THREE.Vector3(0,generation ? stageHeight : kit ? .40 : height*(spread ? .62 : variation ? .42 : .52),0);
    if (tall) focus.y += framingHeight * .1;
    else focus.addScaledVector(right,-framingHeight*aspect*.16);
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
      const start = Math.floor(local/2.5)*3;
      const selected = kitsByValency.flatMap(items=>{
        const first = Math.min(Math.max(0,items.length-3),start);
        return items.slice(first,first+3);
      });
      updateKit(selected, local, true);
      detail = `${option.metrics.mix[3]} V3 placements · ${option.metrics.mix[4]} V4 placements`;
    }
    if (chapter.id === 'collapse') {
      const substep = Math.min(frames.length - 1, Math.floor(clamp(local/7.8)*(frames.length-1)));
      if (substep !== activeFrame) {
        setCollapse(frames[substep]);
        activeFrame = substep;
      }
      detail = `${hasTrace?'Step':'Placement'} ${substep} / ${frames.length-1} · ${frames[substep].size} / ${snapshot.cells.length} tiles`;
    }
    if (chapter.id === 'parts' || chapter.id === 'assembly') {
      const exploding = chapter.id === 'parts';
      const count = new Set();
      for (const part of parts) {
        const spread = exploding
          ? ease((local - part.order * 2.4)/2.1)
          : 1-ease((local - part.order * 6.0)/2.2);
        part.mesh.position.copy(part.position).addScaledVector(part.offset,spread);
        part.mesh.quaternion.copy(part.rotation).slerp(part.explodedRotation,spread);
        if (spread < .001) count.add(part.index);
      }
      detail = exploding ? `${snapshot.cells.length} modules · ${snapshot.modules.length} tile types` : `${count.size} / ${snapshot.cells.length} modules seated`;
    }
    if (chapter.id === 'kit') {
      const page = Math.min(kitPages-1, Math.floor(local / (chapter.duration / kitPages)));
      const selected = Array.from({length:Math.min(8,families.length-page*8)},(_,index)=>page*8+index);
      updateKit(selected,local,false);
      detail = `Kit page ${page+1} / ${kitPages} · ${families.length} shapes`;
    }
    if (chapter.id === 'welded') {
      if (!weldedGroup.children.length) weldedGroup.add(weldedMesh(snapshot,ivory));
      detail = `${snapshot.cells.length} placements · one welded network`;
    }
    if (chapter.id === 'variations') {
      variations.forEach((model,index) => {
        const variant=variants[index].snapshot;
        if (!model.children.length) model.add(weldedMesh(variant,variant===snapshot?ivory:mutedIvory));
        model.rotation.y = .08 * Math.sin(local*.66);
      });
      detail = variants.map(({snapshot:variant}) => `${variant.seed} (${variant.cells.length} tiles)`).join(' · ');
    }
    if (detail !== lastDetail) {
      $('[data-detail]').textContent = detail;
      lastDetail = detail;
    }
    cameraFor(chapter,local);
    renderer.render(scene,camera);
    timeline.value = String(time);
    $('output').value = `${clock(time)} / ${clock(total)}`;
    playButton.textContent = running ? 'Pause' : time >= total ? 'Replay' : 'Play';
  }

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
    resize.disconnect();
    renderer.setAnimationLoop(null);
    for (const geometry of [...geometryCache.values(),...weldedGeometries.values()]) geometry.dispose();
    for (const mesh of [floor, voxelOutline, branches]) mesh.geometry.dispose();
    portGeometry.dispose();
    for (const {cage,surface} of generatedSurfaces.values()){cage.geometry.dispose();surface.geometry.dispose();}
    cageMaterial.dispose();
    smoothMaterial.dispose();
    for (const material of [ivory, mutedIvory, amber, violet, ghost, floor.material, branchMaterial, ...guideMaterials]) material.dispose();
    key.shadow.dispose();
    renderer.dispose();
    dialog.remove();
  }, { once:true });
  dialog.showModal();
  renderer.setAnimationLoop(now => {
    if (running) {
      time = Math.min(total, time + (lastTime ? Math.min(.1,(now-lastTime)*.001) : 0));
      if (time >= total) running = false;
      render();
    }
    lastTime = now;
  });
  render();
  return dialog;
}
