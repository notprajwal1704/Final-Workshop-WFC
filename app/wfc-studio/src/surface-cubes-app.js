import {FACE_MODULE_DATA} from './face-modules-data.js';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {
  generate3DVoronoiCells,
  relaxVoronoiCells,
  generateSeeds,
  generateExtrudedVoronoiColumns,
  generateTriangulatedCells,
  generateHexagonalCells,
  buildSolidMeshData,
  buildHollowLatticeMeshData,
  buildPerforatedMeshData,
  exportCellsToOBJ,
  exportCellGraphJSON
} from './cellular-geometry.js';
import {defaultProject,validateProject,solverConfig,FACE_NAMES,DEFAULT_FUNCTIONS} from './model.js';
import {compileFunctions,compileFormula} from './expressions.js';
import {importMesh,makeCustomModule} from './meshes.js';
import {Viewer} from './viewer.js';
import {projectJSON,readProject} from './storage.js';
import {placementPreview} from './solver.js';
import {PALETTE,COLOR_FAMILIES,cellKey,cellColor,migrateProject,gradientStops,defaultGradient,defaultView} from './cells.js';
import {removeModule,configureVoids,growFromCell} from './project-actions.js';
import {RULE_COLOURS,ruleColour,ruleHex,colourCompatible,activateColourRules,simulationDelay,setColourPair,defaultColourRules} from './colour-rules.js';
import {finalLayout} from './output.js';
import {ConnectionStudio, SURROUNDING_CELLS} from './connection-studio.js';
import {CellStudio} from './cell-studio.js';

const CONNECTED_DRAFT_KEY = 'wfc_surface_cubes_draft_v5';
async function loadDraft(){
  try{
    const raw = localStorage.getItem(CONNECTED_DRAFT_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  }catch{ return null; }
}
async function saveDraft(p){
  try{
    localStorage.setItem(CONNECTED_DRAFT_KEY, JSON.stringify(p));
  }catch{}
}

function buildConnectedColumnGeometry() {
  const box = (w, h, d, px=0, py=0, pz=0) => new THREE.BoxGeometry(w, h, d).translate(px, py, pz);
  const p1 = box(0.2, 1.0, 0.2, 0, 0, 0); // vertical pillar: -0.5 to +0.5
  const p2 = box(1.0, 0.2, 0.2, 0, 0, 0); // horizontal X arm: -0.5 to +0.5
  const p3 = box(0.2, 0.2, 1.0, 0, 0, 0); // horizontal Z arm: -0.5 to +0.5
  const merged = mergeGeometries([p1, p2, p3]);
  p1.dispose(); p2.dispose(); p3.dispose();
  merged.computeVertexNormals();
  merged.computeBoundingBox();
  const pos = merged.attributes.position.array;
  const idx = merged.index ? merged.index.array : Array.from({length: pos.length/3}, (_, i) => i);
  return {
    positions: Array.from(pos),
    indices: Array.from(idx),
    is100Box: true,
    unscaled: true
  };
}

function buildVerticalGeometries() {
  const box = (w, h, d, px=0, py=0, pz=0) => new THREE.BoxGeometry(w, h, d).translate(px, py, pz);
  const toGeo = (m) => {
    m.computeVertexNormals();
    m.computeBoundingBox();
    const pos = m.attributes.position.array;
    const idx = m.index ? m.index.array : Array.from({length: pos.length/3}, (_, i) => i);
    return { positions: Array.from(pos), indices: Array.from(idx), is100Box: true, unscaled: true };
  };

  const vbeam = toGeo(box(0.2, 1.0, 0.2, 0, 0, 0));
  const velbow_up = toGeo(mergeGeometries([box(0.6, 0.2, 0.2, 0.2, 0, 0), box(0.2, 0.6, 0.2, 0, 0.2, 0)]));
  const velbow_down = toGeo(mergeGeometries([box(0.6, 0.2, 0.2, 0.2, 0, 0), box(0.2, 0.6, 0.2, 0, -0.2, 0)]));
  const vtee_col = toGeo(mergeGeometries([box(0.2, 1.0, 0.2, 0, 0, 0), box(0.5, 0.2, 0.2, 0.25, 0, 0)]));
  const vtee_rise = toGeo(mergeGeometries([box(1.0, 0.2, 0.2, 0, 0, 0), box(0.2, 0.5, 0.2, 0, 0.25, 0)]));

  return { vbeam, velbow_up, velbow_down, vtee_col, vtee_rise };
}

export function defaultConnectedProject(stage = 'all'){
  const makeMod = (id, name, kind, sockets, weight, color, rotations=true) => {
    let geometry = null;
    if (kind === 'minimal_smooth') {
      const geo = FACE_MODULE_DATA.minimal_smooth;
      if (geo) {
        geometry = {
          positions: geo.positions,
          indices: geo.indices,
          isUnitCellGeometry: true,
          is100Box: true
        };
      }
    }
    return {
      id, name, kind, sockets, weight, color, rotations,
      isUnitCellGeometry: true,
      enabled: true, formula: '1', placement: 'true', min: 0, max: null, scale: 1, geometry
    };
  };

  const modules = [
    makeMod('void', 'Open Void (0%)', 'void', ['0','0','0','0','0','0'], 0.0, '#94a3b8', false),
    makeMod('face1', '1 Face (1.stl)', 'face1', ['FACE','0','EDGE','EDGE','EDGE','EDGE'], stage === 'faces' || stage === 'all' ? 1.5 : 0.0, '#f59e0b', true),
    makeMod('face2', '2 Faces (2.stl)', 'face2', ['EDGE','EDGE','0','FACE','FACE','0'], stage === 'faces' || stage === 'all' ? 1.8 : 0.0, '#a855f7', true),
    makeMod('face3', '3 Faces (3.stl)', 'face3', ['FACE','0','0','FACE','FACE','0'], stage === 'faces' || stage === 'all' ? 1.4 : 0.0, '#06b6d4', true),
    makeMod('face4', '4 Faces (4.stl)', 'face4', ['FACE','FACE','FACE','FACE','EDGE','EDGE'], stage === 'faces' || stage === 'all' ? 1.2 : 0.0, '#22c55e', true),
    makeMod('staple', 'Staple Poly (Step 1)', 'staple', ['EDGE','EDGE','FACE','FACE','EDGE','EDGE'], stage === 'staple' || stage === 'all' ? 1.2 : 0.0, '#3b82f6', true),
    makeMod('three_up_down', '3-Up 3-Down (Step 2)', 'three_up_down', ['FACE','FACE','FACE','0','FACE','FACE'], stage === '3up3down' || stage === 'all' ? 1.2 : 0.0, '#ef4444', true),
    makeMod('bridge', 'Bridge Unit (Step 3)', 'bridge', ['FACE','FACE','EDGE','EDGE','FACE','0'], stage === 'bridge' || stage === 'all' ? 1.2 : 0.0, '#eab308', true),
    makeMod('extrude_stair', 'Extrude Stair (Step 4)', 'extrude_stair', ['FACE','0','FACE','FACE','EDGE','EDGE'], stage === 'extrude' || stage === 'all' ? 1.2 : 0.0, '#06b6d4', true),
    makeMod('perp_bridge', 'Perpendicular Bridge (Step 5)', 'perp_bridge', ['FACE','FACE','FACE','FACE','FACE','FACE'], stage === 'perp_bridge' || stage === 'all' ? 1.0 : 0.0, '#ec4899', true),
    makeMod('minimal_poster6', 'Poster Unit 6 (Tower)', 'minimal_poster6', ['FACE','FACE','FACE','FACE','FACE','FACE'], stage === 'poster_tower' || stage === 'all' ? 1.0 : 0.0, '#8b5cf6', true),
    makeMod('minimal_smooth', 'Smooth Minimal Surface (SubD)', 'minimal_smooth', ['FACE','FACE','FACE','FACE','FACE','FACE'], stage === 'subd_minimal' || stage === 'all' ? 1.0 : 0.0, '#10b981', true)
  ];

  // Adjust active flags based on stage
  modules.forEach(m => {
    if (m.id === 'void') m.enabled = false;
    else m.enabled = m.weight > 0;
  });

  const grid = stage === 'poster_tower' ? {
    nx: 2, ny: 6, nz: 2, size: 0.025, dimension: '3d', boundary: 'open'
  } : {
    nx: 6, ny: 6, nz: 6, size: 0.025, dimension: '3d', boundary: 'open'
  };

  return {
    version: 1,
    appearanceVersion: 1,
    colourRuleVersion: 1,
    colourRules: defaultColourRules(false),
    colourPins: [],
    simulation: { speed: 12 },
    cellColors: {},
    gradient: defaultGradient(),
    smoothSubD: stage === 'subd_minimal',
    view: {
      ...defaultView(),
      voids: 'hidden',
      fill: 'solid',
      lighting: 'shaded',
      shadows: true
    },
    name: 'Cube Faces Minimal Forms (25mm)',
    grid,
    seed: 42,
    outcomeCount: 4,
    functions: DEFAULT_FUNCTIONS,
    growFromPins: false,
    growthOrigin: null,
    firstCell: null,
    pins: [],
    blocked: [],
    socketPairs: [
      { a: 'FACE', b: 'EDGE' }, // Perpendicular face meets edge
      { a: 'EDGE', b: 'EDGE' }, // Coplanar faces meet along shared edge
      { a: 'FACE', b: 'FACE' }, // Shared partition face
      { a: '0', b: '0' }       // Open face meets open space
    ],
    connectedFacePairs: [],
    modules
  };
}

const $=id=>document.getElementById(id),all=selector=>[...document.querySelectorAll(selector)];
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let project = defaultConnectedProject('all');
project.view.voids = 'hidden';
let selectedModule='beam',runProject=null,displayProject=null,outcomes=[],selectedOutcome=-1,currentResult=null,selectedCell=null;
let activeFaceIndex=0,activeCellIndex=3,activeLayer=-1,activeStudioFilter='all',connectionStudioInstance=null,studioCenterModId=null,studioNeighborModId=null;
const FACE_INFO=[
  {name:'+X Right',short:'+X',title:'Right (+X) Face',desc:'Meets the Left (−X) face of the neighbor cell to the right',opposite:1},
  {name:'−X Left',short:'−X',title:'Left (−X) Face',desc:'Meets the Right (+X) face of the neighbor cell to the left',opposite:0},
  {name:'+Y Top',short:'+Y',title:'Top (+Y) Face',desc:'Meets the Bottom (−Y) face of the cell directly above',opposite:3},
  {name:'−Y Bottom',short:'−Y',title:'Bottom (−Y) Face',desc:'Meets the Top (+Y) face of the cell directly below',opposite:2},
  {name:'+Z Front',short:'+Z',title:'Front (+Z) Face',desc:'Meets the Back (−Z) face of the neighbor cell in front',opposite:5},
  {name:'−Z Back',short:'−Z',title:'Back (−Z) Face',desc:'Meets the Front (+Z) face of the neighbor cell behind',opposite:4}
];
let worker=null,requestId=0,batchRunning=false,stepSession=false,workerBusy=false,playing=false,pendingAdvance=false,revision=0,engineRevision=-1,saveTimer,noticeTimer,playTimer;
let placingFirst=false,choosingGrowth=false,simulationStopped=false;
let colourTimer;
let deletedProject=null;
const thumbnails=new Map();
let viewer;

function getModuleThumbnail(modOrId){
  if(!modOrId)return '';
  const mod=typeof modOrId==='string'
    ?(project.modules.find(m=>m.id===modOrId)||(modOrId==='void'?{id:'void',name:'Void',color:'#94a3b8',kind:'void'}:null))
    :modOrId;
  if(!mod)return '';
  const key=mod.id+(mod.color||'');
  if(!thumbnails.has(key)){
    try{
      if(viewer&&typeof viewer.thumbnail==='function'){
        thumbnails.set(key,viewer.thumbnail(mod));
      }
    }catch(e){}
  }
  return thumbnails.get(key)||'';
}

function notify(message,error=false){clearTimeout(noticeTimer);$('notice').textContent=message;$('notice').classList.toggle('error',error);$('notice').setAttribute('role',error?'alert':'status');$('notice').hidden=false;noticeTimer=setTimeout(()=>$('notice').hidden=true,error?12000:5000);}
function setStatus(text){$('simulation-status').textContent=text;}
function stopPlaying(){playing=false;clearTimeout(playTimer);$('play').textContent='▶ Play';$('play').setAttribute('aria-label','Play simulation');$('play').classList.remove('playing');}
function scheduleStep(){clearTimeout(playTimer);if(playing&&!workerBusy)playTimer=setTimeout(advanceStep,simulationDelay(project.simulation?.speed));}
function playSimulation(){if(playing)return;simulationStopped=false;playing=true;$('play').textContent='▶ Playing';$('play').classList.add('playing');if(!stepSession||engineRevision!==revision||!['ready','running'].includes(currentResult?.status))prepareStep(false);else advanceStep();updateRunButtons();}
function growthSelection(enabled){
  if(enabled){
    if(!currentResult)showResult(placementPreview(project),project,'Pick a growth origin cell');
    stopWorker();if(placingFirst)placementMode(false);colourMode(false);$('cell-inspector').hidden=true;selectedCell=null;
    if(currentResult&&currentResult.status==='placement'&&outcomes.length){const index=Math.max(0,selectedOutcome),item=outcomes[index];selectedOutcome=index;showResult(item.result,item.project,`Assembly / ${index+1} · Seed ${item.result.seed}`);renderOutcomes();}
    if(viewer.camera===viewer.ortho){viewer.setView('perspective');all('[data-view]').forEach(button=>{const active=button.dataset.view==='perspective';button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);});}
    setStatus('Click any cell in 3D · WFC branching starts from that cell');
  }
  choosingGrowth=enabled;$('growth-choice-panel').hidden=!enabled;
  if($('grow-from-cell')){$('grow-from-cell').classList.toggle('active',enabled);$('grow-from-cell').setAttribute('aria-pressed',enabled);}
  if($('pick-growth-origin')){$('pick-growth-origin').classList.toggle('active',enabled);$('pick-growth-origin').setAttribute('aria-pressed',enabled);}
  viewer.renderer.domElement.style.cursor=enabled?'crosshair':'';updateRunButtons();
}
function startGrowth(cell){
  try{
    const next=growFromCell(project,cell,currentResult,displayProject?.grid||project.grid);validateProject(next);project=next;
    growthSelection(false);if(placingFirst)placementMode(false);colourMode(false);dirty();$('grow-from-pins').checked=true;if(project.firstCell)selectedModule=project.firstCell.module;renderLibrary();renderRules();renderFirstCellSummary();
    showResult(placementPreview(project),project,`Origin set to (${cell.x}, ${cell.y}, ${cell.z}) · WFC start`);playSimulation();
  }catch(error){notify(error.message,true);}
}
function stopWorker(){worker?.terminate();worker=null;requestId++;workerBusy=false;batchRunning=false;stepSession=false;stopPlaying();updateRunButtons();if(runProject)renderOutcomes();}
const undoStack = [];
const redoStack = [];
const MAX_UNDO_STACK = 80;
let isUndoRedoing = false;
let lastUndoTime = 0;

function pushUndo(actionName = 'Action', force = false) {
  if (isUndoRedoing) return;
  const now = Date.now();
  if (!force && now - lastUndoTime < 800) {
    return;
  }
  lastUndoTime = now;
  try {
    undoStack.push({
      project: structuredClone(project),
      actionName,
      time: now
    });
    if (undoStack.length > MAX_UNDO_STACK) undoStack.shift();
    redoStack.length = 0;
    updateUndoRedoUI();
  } catch (e) {
    console.warn('pushUndo failed', e);
  }
}

function updateUndoRedoUI() {
  const btnUndo = $('btn-undo');
  const btnRedo = $('btn-redo');
  if (btnUndo) {
    btnUndo.disabled = undoStack.length === 0;
    btnUndo.title = undoStack.length > 0
      ? `Undo: ${undoStack[undoStack.length - 1].actionName} (Ctrl+Z)`
      : 'Nothing to undo (Ctrl+Z)';
  }
  if (btnRedo) {
    btnRedo.disabled = redoStack.length === 0;
    btnRedo.title = redoStack.length > 0
      ? `Redo: ${redoStack[redoStack.length - 1].actionName} (Ctrl+Y)`
      : 'Nothing to redo (Ctrl+Y)';
  }
}

function doUndo() {
  if (undoStack.length === 0) {
    notify('Nothing to undo (Ctrl+Z).');
    return;
  }
  isUndoRedoing = true;
  try {
    redoStack.push({
      project: structuredClone(project),
      actionName: 'Undone state',
      time: Date.now()
    });
    const snapshot = undoStack.pop();
    project = snapshot.project;
    revision++;
    if (batchRunning || playing || stepSession) stopWorker();
    simulationStopped = false;
    viewer.setAppearance(project);
    viewer.syncModules(project.modules);
    renderSettings();
    renderLibrary();
    renderRules();
    persist();
    if (currentResult && displayProject) {
      viewer.display(currentResult, project);
    }
    updateUndoRedoUI();
    notify(`↶ Undone: ${snapshot.actionName} (Ctrl+Z)`);
  } catch (e) {
    notify(e.message, true);
  } finally {
    isUndoRedoing = false;
  }
}

function doRedo() {
  if (redoStack.length === 0) {
    notify('Nothing to redo (Ctrl+Y).');
    return;
  }
  isUndoRedoing = true;
  try {
    undoStack.push({
      project: structuredClone(project),
      actionName: 'Redone state',
      time: Date.now()
    });
    const snapshot = redoStack.pop();
    project = snapshot.project;
    revision++;
    if (batchRunning || playing || stepSession) stopWorker();
    simulationStopped = false;
    viewer.setAppearance(project);
    viewer.syncModules(project.modules);
    renderSettings();
    renderLibrary();
    renderRules();
    persist();
    if (currentResult && displayProject) {
      viewer.display(currentResult, project);
    }
    updateUndoRedoUI();
    notify(`↷ Redone: ${snapshot.actionName} (Ctrl+Y)`);
  } catch (e) {
    notify(e.message, true);
  } finally {
    isUndoRedoing = false;
  }
}

function dirty(){
  pushUndo('Settings changed');
  clearDeletionUndo();
  revision++;if(batchRunning||playing||stepSession)stopWorker();
  simulationStopped=false;renderFirstCellSummary();
  setStatus('Settings changed · Generate to apply');updateGridCount();updateRunButtons();
  persist();
}
function persist(){
  clearTimeout(saveTimer);$('draft-status').textContent='Saving…';
  saveTimer=setTimeout(async()=>{try{validateProject(project);await saveDraft(project);$('draft-status').textContent='Saved on this device';}catch{$('draft-status').textContent='Check settings · previous draft kept';}},600);
}
function appearanceChanged(){
  pushUndo('Appearance changed');
  clearDeletionUndo();
  viewer.setAppearance(project);persist();
  clearTimeout(colourTimer);colourTimer=setTimeout(()=>{
    if(!currentResult)return;
    const saved=currentResult,config=displayProject;
    for(const item of outcomes){if(!item)continue;viewer.display(item.result,item.project);item.thumbnail=viewer.captureOutcome();}
    viewer.display(saved,config);renderOutcomes();
  },250);
}
function clearDeletionUndo(){deletedProject=null;$('module-undo').hidden=true;}
function renderVisualControls(){
  const g=project.gradient,v=project.view,colourRules=project.colourRules?.enabled;
  $('gradient-controls').hidden=colourRules;$('cell-custom-field').hidden=colourRules;$('cell-tile-field').hidden=!colourRules;
  $('colour-mode-title').textContent=colourRules?'Pin tile colours':'Colour individual cells';$('apply-cell-color').textContent=colourRules?'Pin colour':'Apply to cell';$('reset-cell-color').textContent=colourRules?'Clear colour pin':'Use module colour';
  $('colour-mode-note').textContent=colourRules?'Colour pins constrain the solver. Void is an empty tile. Click painting uses the Y layer above. Gradients are available in face socket mode.':'Paint on click uses the Y layer above. Empty cells show their colour on the cube outline.';
  $('gradient-preset').value=g.enabled?g.preset:'off';$('gradient-axis').value=g.axis;$('gradient-start').value=g.start;$('gradient-end').value=g.end;$('gradient-reverse').checked=g.reverse;
  $('gradient-axis').disabled=$('gradient-reverse').disabled=!g.enabled;$('gradient-start').disabled=$('gradient-end').disabled=!g.enabled||g.preset!=='custom';
  const stops=gradientStops(g);$('gradient-preview').style.background=`linear-gradient(90deg,${(g.reverse?[...stops].reverse():stops).join(',')})`;
  $('lighting').value=v.lighting;$('show-shadows').checked=v.shadows;$('show-shadows').disabled=v.lighting==='flat';$('void-view').value=v.voids;if($('geometry-fill'))$('geometry-fill').value=v.fill||'solid';
}
function renderVoidControls(){
  const voids=project.modules.filter(m=>m.kind==='void'),allowed=voids.some(m=>m.enabled);
  $('void-generation').value=allowed?'allowed':'excluded';$('void-weight').disabled=!allowed;$('void-weight').value=voids.find(m=>m.enabled)?.weight??.8;
}
function refreshAfterLibraryChange(title){
  clearTimeout(colourTimer);stopWorker();if(placingFirst)placementMode(false);
  outcomes=[];selectedOutcome=-1;currentResult=null;runProject=structuredClone(project);
  renderSettings();showResult(placementPreview(project),project,title);dirty();generate();
}
function deleteModule(id){
  try{
    const before=structuredClone(project),name=project.modules.find(m=>m.id===id)?.name;
    project=removeModule(project,id);refreshAfterLibraryChange('Library updated');
    deletedProject=before;$('module-undo-text').textContent=`Deleted ${name}`;$('module-undo').hidden=false;
  }catch(error){notify(error.message,true);}
}
function paletteMarkup(){
  const primaryHexes = new Set(PALETTE.map(p => p.hex.toLowerCase()));
  return `
    <div class="palette-swatch-header">
      <span class="palette-swatch-title">Quick Swatches</span>
      <span class="palette-hover-hint">8 shades · 48 hues</span>
    </div>
    <div class="palette-swatch-matrix">
      ${COLOR_FAMILIES.map(fam=>`
        <div class="palette-family-row">
          <span class="palette-family-label">${escape(fam.name)}</span>
          <div class="palette-hue-strip">
            ${fam.hues.map(h=>{
              const isPrimary = primaryHexes.has(h.hex.toLowerCase());
              return `<button type="button" class="palette-swatch-chip${isPrimary?' is-primary':''}" data-colour="${h.hex}" title="${escape(h.name)} (${h.hex})${isPrimary?' • Reference color':''}" aria-label="${escape(h.name)} ${h.hex}" aria-pressed="false" style="background:${h.hex};"></button>`;
            }).join('')}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}
function markPalette(id,hex){
  const el=$(id);if(!el||!hex)return;
  const target=hex.toLowerCase();
  el.querySelectorAll('[data-colour]').forEach(b=>{
    const active=b.dataset.colour?.toLowerCase()===target;
    b.classList.toggle('active',active);
    b.setAttribute('aria-pressed',active?'true':'false');
  });
}
function colourMode(enabled){
  if(enabled&&choosingGrowth)growthSelection(false);
  if(enabled&&placingFirst)placementMode(false);
  if(!enabled&&viewer){viewer.clearHighlight();$('cell-inspector').hidden=true;}
  $('colour-controls').hidden=!enabled;$('cell-colours').classList.toggle('active',enabled);$('cell-colours').setAttribute('aria-pressed',enabled);
  viewer.paintMode=enabled&&$('paint-on-click').checked;viewer.paintLayer=Number($('colour-y').value)||0;
  viewer.renderer.domElement.style.cursor=viewer.paintMode?'crosshair':'';
  const grid=displayProject?.grid||project.grid;for(const [id,max] of [['colour-x',grid.nx],['colour-y',grid.ny],['colour-z',grid.nz]])$(id).max=max-1;
}
function colourCell(reset=false){
  const cell={x:Number($('colour-x').value),y:Number($('colour-y').value),z:Number($('colour-z').value)},grid=displayProject?.grid||project.grid;
  if([cell.x,cell.y,cell.z].some((n,i)=>!Number.isInteger(n)||n<0||n>=[grid.nx,grid.ny,grid.nz][i])){notify('Enter cell coordinates inside the displayed grid.',true);return;}
  if(project.colourRules?.enabled){
    const previous=project.colourPins;project.colourPins=previous.filter(p=>p.x!==cell.x||p.y!==cell.y||p.z!==cell.z);
    if(!reset)project.colourPins.push({...cell,colour:$('cell-tile').value});
    try{validateProject(project);}catch(error){project.colourPins=previous;notify(error.message,true);return;}
    renderRules();dirty();prepareStep(false);$('colour-status').textContent=`(${cell.x}, ${cell.y}, ${cell.z}) · ${reset?'colour pin cleared':$('cell-tile').value+' pinned'} · Press Play to collapse`;return;
  }
  const key=cellKey(cell);if(reset)delete project.cellColors[key];else project.cellColors[key]=$('cell-color').value.toUpperCase();
  try{validateProject(project);}catch(error){notify(error.message,true);return;}
  appearanceChanged();viewer.highlightCell(cell.x+grid.nx*(cell.z+grid.nz*cell.y));
  $('colour-status').textContent=`Cell (${cell.x}, ${cell.y}, ${cell.z}) · ${reset?'using module colour':project.cellColors[key]} · ${Object.keys(project.cellColors).length} custom cells`;
}
function updateGridCount(){const {nx,ny,nz}=project.grid;$('cell-total').textContent=(nx*ny*nz).toLocaleString();}
function updateRunButtons(){
  $('generate').innerHTML=batchRunning?'Cancel generation <span>×</span>':`Generate ${project.outcomeCount} outcome${project.outcomeCount===1?'':'s'} <span>↗</span>`;
  $('single-step').disabled=batchRunning||workerBusy||placingFirst||choosingGrowth;$('play').disabled=batchRunning||playing||workerBusy||placingFirst||choosingGrowth;$('reset-simulation').disabled=batchRunning||placingFirst||choosingGrowth;
  $('stop').disabled=(!playing&&!batchRunning&&!workerBusy)||simulationStopped;
  $('quick-generate').textContent=batchRunning?'Cancel':'Generate';
  $('export-final').disabled=batchRunning||currentResult?.status!=='solved'||engineRevision!==revision;
}
function setTab(tab){all('[data-tab]').forEach(button=>{const active=button.dataset.tab===tab;button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);});all('[data-pane]').forEach(pane=>pane.hidden=pane.dataset.pane!==tab);}

function updateClosedLoopsBadge() {
  const badge = $('closed-loop-badge');
  const bannerBadge = $('banner-closed-loop-badge');
  const isClosed = project.grid.boundary === 'closed';
  if (badge) {
    badge.textContent = isClosed ? 'Closed Loops Active' : 'Open Ends Allowed';
    badge.style.color = isClosed ? '#15803d' : '#475569';
    badge.style.background = isClosed ? '#dcfce7' : '#f1f5f9';
    badge.style.borderColor = isClosed ? '#86efac' : '#cbd5e1';
  }
  if (bannerBadge) {
    bannerBadge.textContent = isClosed ? '🔄 100% Closed Loops (No Loose Ends)' : '⚠️ Open Ports Allowed';
    bannerBadge.style.color = isClosed ? '#15803d' : '#9a3412';
    bannerBadge.style.background = isClosed ? '#dcfce7' : '#ffedd5';
    bannerBadge.style.borderColor = isClosed ? '#86efac' : '#fed7aa';
  }
  if ($('boundary')) $('boundary').value = project.grid.boundary;
}

function updateVerticalBadge() {
  const badge = $('vertical-mode-badge');
  if (!badge) return;
  const vertIds = ['vbeam', 'velbow_up', 'velbow_down', 'vtee_col', 'vtee_rise'];
  const isVertActive = project.modules.some(m => vertIds.includes(m.id) && m.enabled);
  if (isVertActive) {
    badge.textContent = 'Vertical Active';
    badge.style.color = '#1d4ed8';
    badge.style.background = '#dbeafe';
    badge.style.borderColor = '#93c5fd';
  } else {
    badge.textContent = 'Planar Only';
    badge.style.color = '#475569';
    badge.style.background = '#f1f5f9';
    badge.style.borderColor = '#cbd5e1';
  }
}

function renderSettings(){
  $('project-name').value=project.name||'Untitled assembly';$('grid-x').value=project.grid.nx;$('grid-y').value=project.grid.ny;$('grid-z').value=project.grid.nz;
  viewer.setAppearance(project);
  $('grid-y').disabled=false;
  const {nx,ny,nz}=project.grid;
  for(const [id,max]of [['origin-x',nx],['origin-y',ny],['origin-z',nz],['first-x',nx],['first-y',ny],['first-z',nz],['pin-x',nx],['pin-y',ny],['pin-z',nz],['colour-x',nx],['colour-y',ny],['colour-z',nz]]){if($(id))$(id).max=max-1;}
  const mm=Math.round((project.grid.size||0.1)*1000);
  if($('cell-size-mm'))$('cell-size-mm').value=mm;
  if($('cell-size'))$('cell-size').value=`${mm} × ${mm} × ${mm} mm`;
  $('boundary').value=project.grid.boundary;$('seed').value=project.seed;$('outcome-count').value=project.outcomeCount;$('functions-source').value=project.functions;
  $('grow-from-pins').checked=project.growFromPins!==false;
  if($('lock-all-rotations'))$('lock-all-rotations').checked=!!project.lockAllRotations;
  $('rule-mode').value=$('rule-mode-rules').value=project.colourRules?.enabled?'colour':'sockets';
  $('rule-mode-hint').textContent=project.colourRules?.enabled?'Orange and purple stack vertically, but cannot touch sideways. Both adjacent and top-down rules are editable.':'Match face socket labels to connect modules.';
  $('animation-speed').value=project.simulation.speed;$('speed-value').textContent=`${project.simulation.speed} steps/s`;
  renderVisualControls();renderVoidControls();renderEnvelopeControls();
  all('[data-dimension]').forEach(button=>{const active=button.dataset.dimension===project.grid.dimension;button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);});
  updateGridCount();updateVerticalBadge();updateClosedLoopsBadge();updateRunButtons();renderLibrary();renderRules();renderFirstCellSummary();
}
function renderFirstCellSummary(){
  const first=project.firstCell,module=first?project.modules.find(m=>m.id===first.module):null;
  const origin=project.growthOrigin;
  $('first-cell-summary').textContent=origin?`Growth origin: (${origin.x}, ${origin.y}, ${origin.z}) · ${module?.name||'Solver picks starting tile'}`:first?`${module?.name||'Missing module'} at (${first.x}, ${first.y}, ${first.z}) · ${first.turn*90}°`:'Choose a starting cell or set X, Y, Z coordinates.';
  $('clear-first-cell').disabled=!first&&!origin;
  $('growth-source-label').textContent=origin?`Origin (${origin.x}, ${origin.y}, ${origin.z})`:'';
  if(origin){
    if($('origin-x'))$('origin-x').value=origin.x;
    if($('origin-y'))$('origin-y').value=origin.y;
    if($('origin-z'))$('origin-z').value=origin.z;
    if(first&&$('origin-module'))$('origin-module').value=first.module;
    if(first&&$('origin-rotation'))$('origin-rotation').value=String(first.turn);
  }
}
function fillFirstCellControls(){
  const first=project.firstCell,preferred=first?.module||selectedModule;
  $('first-module').innerHTML=project.modules.map(module=>`<option value="${escape(module.id)}" ${!module.enabled||module.weight<=0?'disabled':''}>${escape(module.name)}</option>`).join('');
  $('first-module').value=preferred;
  if(!$('first-module').value||$('first-module').selectedOptions[0]?.disabled)$('first-module').value=project.modules.find(m=>m.enabled&&m.weight>0)?.id||'';
  $('first-rotation').value=first?String(first.turn):'0';
  const {nx,ny,nz}=project.grid;
  $('first-x').value=first?.x??Math.floor(nx/2);$('first-y').value=first?.y??0;$('first-z').value=first?.z??Math.floor(nz/2);
  for(const [id,max]of [['first-x',nx],['first-y',ny],['first-z',nz]])$(id).max=max-1;
  $('first-y').disabled=project.grid.dimension==='2d';updatePlacementTool();
}
function updatePlacementTool(){
  const module=project.modules.find(m=>m.id===$('first-module').value);
  $('first-rotation').disabled=!module?.rotations;if(!module?.rotations)$('first-rotation').value='0';
  if(placingFirst)viewer.setPlacementMode(true,{module:module?.id,turn:Number($('first-rotation').value),layer:Math.max(0,Math.min(project.grid.ny-1,Number($('first-y').value)||0))});
}
function placementMode(enabled){
  if(enabled){
    if(choosingGrowth)growthSelection(false);
    colourMode(false);
    try{checkedConfig();}catch(error){notify(error.message,true);return;}
    stopWorker();placingFirst=true;simulationStopped=false;runProject=structuredClone(project);
    showResult(placementPreview(project),project,'Choose a first cell');
    viewer.setView('top');all('[data-view]').forEach(button=>{const active=button.dataset.view==='top';button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);});
    fillFirstCellControls();setStatus('Choose a module and click a cell on the grid');
  }else{placingFirst=false;viewer.setPlacementMode(false);setStatus(project.firstCell?'First cell selected · Press Play to simulate':'Press Play to simulate, or choose a first cell');}
  $('first-cell-controls').hidden=!placingFirst;$('place-first-cell').classList.toggle('active',placingFirst);$('place-first-cell').setAttribute('aria-pressed',placingFirst);updateRunButtons();
}
function placeFirstCell(x,y,z){
  const first={x,y,z,module:$('first-module').value,turn:Number($('first-rotation').value)},previous=project.firstCell;
  const previousOrigin=project.growthOrigin;project.firstCell=first;project.growthOrigin={x,y,z};project.growFromPins=true;
  try{validateProject(project);}catch(error){project.firstCell=previous;project.growthOrigin=previousOrigin;notify(error.message,true);return;}
  $('first-x').value=x;$('first-y').value=y;$('first-z').value=z;
  placementMode(false);dirty();simulationStopped=false;prepareStep(false);
}
function stopSimulation(){
  if(batchRunning){stopWorker();setStatus('Generation stopped · Completed outcomes are kept');return;}
  stopPlaying();pendingAdvance=false;simulationStopped=true;
  const s=currentResult?.stats;setStatus(s?`Stopped · ${s.resolved}/${s.total} cells resolved`:'Simulation stopped');updateRunButtons();
}
function renderLibrary(){
  if(!project.modules.some(module=>module.id===selectedModule))selectedModule=project.modules[0].id;
  renderVoidControls();
  viewer.syncModules(project.modules);
  $('module-count').textContent=`${project.modules.length} modules`;
  const counts=currentResult?.stats?.counts;
  $('module-list').innerHTML=project.modules.map(module=>{
    const thumb=getModuleThumbnail(module);
    const count=counts?.[module.id];
    const usageTag=count>0?`<span class="module-usage-tag" title="${count} cells placed in current assembly">${count} used</span>`:'';
    return `<div class="module-item" style="position:relative;display:flex;flex-direction:column;gap:3px;margin-bottom:8px;">
      <div style="position:relative;width:100%;">
        <button class="module-card ${selectedModule===module.id?'active':''} ${module.enabled?'':'off'}" data-module="${escape(module.id)}" aria-pressed="${selectedModule===module.id}" aria-label="Edit ${escape(module.name)}"><img src="${thumb}" alt="${escape(module.name)} module"><span>${escape(module.name)}</span><span class="module-prob-tag" style="font-size:9px;font-weight:700;padding:1px 5px;border-radius:6px;background:${module.enabled?'#ecfdf5':'#f1f5f9'};color:${module.enabled?'#065f46':'#64748b'};position:absolute;top:4px;left:4px;border:1px solid ${module.enabled?'#a7f3d0':'#cbd5e1'};">${Math.round((module.weight??0.5)*100)}%</span>${usageTag}</button>
        <button class="delete-module-card" data-delete-module="${escape(module.id)}" aria-label="Delete ${escape(module.name)}" title="Delete ${escape(module.name)}" ${project.modules.length<=1?'disabled':''}>×</button>
      </div>
      <button type="button" class="module-cube-btn" data-open-3d-mod="${escape(module.id)}" style="font-size:9px;padding:3px 4px;margin:0;line-height:1.2;" title="Open 3D 3×3×3 Rules for ${escape(module.name)}">🧊 3D 3×3×3 Rules</button>
    </div>`;
  }).join('');
  if($('origin-module')){
    const currentVal=$('origin-module').value;
    $('origin-module').innerHTML='<option value="">Automatic (solver picks)</option>'+project.modules.map(module=>`<option value="${escape(module.id)}" ${!module.enabled||module.weight<=0?'disabled':''}>${escape(module.name)}</option>`).join('');
    if(project.firstCell?.module)$('origin-module').value=project.firstCell.module;
    else if(project.modules.some(m=>m.id===currentVal))$('origin-module').value=currentVal;
  }
  renderModuleEditor();
  if(placingFirst){showResult(placementPreview(project),project,'Choose a first cell');fillFirstCellControls();}
}

function ensureFaceSocketMode(){
  if(project.colourRules?.enabled){
    project.colourRules.enabled=false;
    if($('rule-mode'))$('rule-mode').value='sockets';
    if($('rule-mode-rules'))$('rule-mode-rules').value='sockets';
  }
}

function populatePairDropdowns(){
  const sel1=$('pair-module-1'),sel2=$('pair-module-2');
  if(!sel1||!sel2)return;
  const curr1=sel1.value,curr2=sel2.value;
  const opts=project.modules.map(m=>`<option value="${escape(m.id)}">${escape(m.name)}</option>`).join('');
  sel1.innerHTML=opts;
  sel2.innerHTML=opts;
  if(curr1&&project.modules.some(m=>m.id===curr1))sel1.value=curr1;
  else sel1.value=selectedModule||project.modules[0]?.id||'';
  if(curr2&&project.modules.some(m=>m.id===curr2))sel2.value=curr2;
  else {
    const other=project.modules.find(m=>m.id!==sel1.value);
    sel2.value=other?other.id:sel1.value;
  }
}

function renderActiveConnectedPairs(){
  const container=$('active-pairs-list');
  const countEl=$('active-pairs-count');
  if(!container)return;
  if(!Array.isArray(project.connectedFacePairs)){
    project.connectedFacePairs=[
      {mod1:'beam',face1:0,mod2:'beam',face2:1},
      {mod1:'beam',face1:0,mod2:'elbow',face2:0},
      {mod1:'beam',face1:0,mod2:'tee',face2:1},
      {mod1:'column',face1:2,mod2:'column',face2:3}
    ].filter(p=>project.modules.some(m=>m.id===p.mod1)&&project.modules.some(m=>m.id===p.mod2));
  }
  const pairs=project.connectedFacePairs;
  if(countEl)countEl.textContent=`${pairs.length} connection${pairs.length===1?'':'s'}`;
  if(pairs.length===0){
    container.innerHTML='<p class="hint" style="margin:4px 0;">No direct face pairs connected yet. Pick 2 faces above and click Connect.</p>';
    return;
  }
  container.innerHTML=pairs.map((pair,idx)=>{
    const m1=project.modules.find(m=>m.id===pair.mod1);
    const m2=project.modules.find(m=>m.id===pair.mod2);
    if(!m1||!m2)return '';
    const f1Info=FACE_INFO[pair.face1]||{name:'Face '+pair.face1,short:''+pair.face1};
    const f2Info=FACE_INFO[pair.face2]||{name:'Face '+pair.face2,short:''+pair.face2};
    return `<div class="active-pair-item">
      <div class="active-pair-names">
        <i class="face-module-swatch" style="background:${m1.color};width:10px;height:10px;border-radius:2px;display:inline-block;"></i>
        <span>${escape(m1.name)} <strong style="color:var(--green)">${f1Info.short}</strong></span>
        <span class="active-pair-arrow">⇄</span>
        <i class="face-module-swatch" style="background:${m2.color};width:10px;height:10px;border-radius:2px;display:inline-block;"></i>
        <span>${escape(m2.name)} <strong style="color:var(--green)">${f2Info.short}</strong></span>
      </div>
      <button type="button" class="disconnect-btn" data-disconnect-pair-idx="${idx}" title="Disconnect these 2 faces">✕ Disconnect</button>
    </div>`;
  }).filter(Boolean).join('');
}

function connectTwoFaces(modId1,face1,modId2,face2){
  const m1=project.modules.find(m=>m.id===modId1);
  const m2=project.modules.find(m=>m.id===modId2);
  if(!m1||!m2){notify('Selected module not found.',true);return;}
  let socketTag='A';
  if(m1.sockets[face1]&&m1.sockets[face1]!=='0'&&m1.sockets[face1]!=='*')socketTag=m1.sockets[face1];
  else if(m2.sockets[face2]&&m2.sockets[face2]!=='0'&&m2.sockets[face2]!=='*')socketTag=m2.sockets[face2];
  m1.sockets[face1]=socketTag;
  m2.sockets[face2]=socketTag;
  project.blocked=(project.blocked||[]).filter(r=>!(
    (r.a===modId1&&r.b===modId2&&(r.dir===-1||r.dir===face1))||
    (r.a===modId2&&r.b===modId1&&(r.dir===-1||r.dir===face2))
  ));
  if(!Array.isArray(project.connectedFacePairs))project.connectedFacePairs=[];
  const exists=project.connectedFacePairs.some(p=>
    (p.mod1===modId1&&p.face1===face1&&p.mod2===modId2&&p.face2===face2)||
    (p.mod1===modId2&&p.face1===face2&&p.mod2===modId1&&p.face2===face1)
  );
  if(!exists){
    project.connectedFacePairs.push({mod1:modId1,face1,mod2:modId2,face2});
  }
  ensureFaceSocketMode();
  renderModuleEditor();
  renderRules();
  dirty();
  generate();
  notify(`Connected ${m1.name} (${FACE_INFO[face1].name}) ⇄ ${m2.name} (${FACE_INFO[face2].name})`);
}

function disconnectTwoFaces(modId1,face1,modId2,face2){
  const m1=project.modules.find(m=>m.id===modId1);
  const m2=project.modules.find(m=>m.id===modId2);
  project.connectedFacePairs=(project.connectedFacePairs||[]).filter(p=>!(
    (p.mod1===modId1&&p.face1===face1&&p.mod2===modId2&&p.face2===face2)||
    (p.mod1===modId2&&p.face1===face2&&p.mod2===modId1&&p.face2===face1)
  ));
  if(!Array.isArray(project.blocked))project.blocked=[];
  const alreadyBlocked=project.blocked.some(r=>r.a===modId1&&r.b===modId2&&r.dir===face1);
  if(!alreadyBlocked){
    project.blocked.push({a:modId1,b:modId2,dir:face1});
  }
  ensureFaceSocketMode();
  renderModuleEditor();
  renderRules();
  dirty();
  generate();
  notify(`Disconnected ${m1?.name||modId1} (${FACE_INFO[face1]?.name||face1}) and ${m2?.name||modId2} (${FACE_INFO[face2]?.name||face2})`);
}

function linkSelfTwoFaces(face1,face2){
  const mod=project.modules.find(m=>m.id===selectedModule);
  if(!mod)return;
  if(face1===face2){notify('Please choose two different faces to route through this piece.',true);return;}
  for(let i=0;i<6;i++){
    mod.sockets[i]=(i===face1||i===face2)?'A':'0';
  }
  ensureFaceSocketMode();
  renderModuleEditor();
  renderRules();
  dirty();
  generate();
  notify(`Routed ${mod.name}: ${FACE_INFO[face1].name} ⇄ ${FACE_INFO[face2].name} (other faces closed).`);
}

function renderFaceControls(){
  const module=project.modules.find(m=>m.id===selectedModule)||project.modules[0];
  if(!module)return;
  populatePairDropdowns();
  renderActiveConnectedPairs();
  if($('face-rules-mode-banner'))$('face-rules-mode-banner').style.display=project.colourRules?.enabled?'flex':'none';
  all('.cube-face-btn').forEach(btn=>{
    const idx=Number(btn.dataset.faceIdx);
    const active=idx===activeFaceIndex;
    btn.classList.toggle('active',active);
    btn.setAttribute('aria-pressed',active);
    const tag=btn.querySelector('.face-tag');
    if(tag){
      const sock=module.sockets[idx]||'0';
      tag.textContent=sock;
      tag.className='face-tag '+(sock==='0'?'wall':sock==='*'?'any':'conn');
    }
  });
  const info=FACE_INFO[activeFaceIndex]||FACE_INFO[0];
  if($('inspect-face-title'))$('inspect-face-title').textContent=`${module.name} · ${info.title}`;
  if($('inspect-face-desc'))$('inspect-face-desc').textContent=info.desc;
  const currentSocket=module.sockets[activeFaceIndex]||'0';
  if($('inspect-socket-input'))$('inspect-socket-input').value=currentSocket;
  all('.face-type-toggles button').forEach(btn=>{
    const type=btn.dataset.setFaceType;
    const active=(type==='conn'&&currentSocket==='A')||(type==='wall'&&currentSocket==='0')||(type==='any'&&currentSocket==='*');
    btn.classList.toggle('active',active);
  });
  const list=$('face-allowed-modules-list');
  if(list){
    const pairs=project.socketPairs||[];
    const match=(a,b)=>a===b||a==='*'||b==='*'||pairs.some(p=>(p.a===a&&p.b===b)||(p.a===b&&p.b===a));
    list.innerHTML=project.modules.map(m=>{
      const targetOppositeSocket=m.sockets[info.opposite]||'0';
      const socketMatch=match(currentSocket,targetOppositeSocket)&&currentSocket!=='0'&&targetOppositeSocket!=='0';
      const isBlocked=project.blocked.some(rule=>(rule.a===module.id&&rule.b===m.id&&(rule.dir===-1||rule.dir===activeFaceIndex))||(rule.a===m.id&&rule.b===module.id&&(rule.dir===-1||rule.dir===info.opposite)));
      const isAllowed=!isBlocked&&socketMatch;
      const statusClass=isBlocked?'status-blocked':socketMatch?'status-connects':'status-mismatch';
      const statusText=isBlocked?'Blocked':socketMatch?`Connects (${currentSocket} ↔ ${targetOppositeSocket})`:`No socket (${currentSocket} ≠ ${targetOppositeSocket})`;
      const actionBtn=isAllowed
        ? `<button type="button" class="disconnect-btn" data-quick-disconnect="${escape(m.id)}" title="Disconnect from this face">✕ Disconnect</button>`
        : `<button type="button" class="quick-connect-btn" data-quick-connect="${escape(m.id)}" title="Connect these 2 faces now">🔗 Connect</button>`;
      const thumbUrl=getModuleThumbnail(m);
      return `<div class="face-module-row" style="display:flex;align-items:center;justify-content:space-between;padding:4px 0;border-bottom:1px solid #f0f4f0;">
        <label style="display:flex;align-items:center;gap:7px;cursor:pointer;margin:0;">
          <input type="checkbox" data-target-module="${escape(m.id)}" ${isAllowed?'checked':''}>
          <span class="studio-mod-thumb-box" style="width:26px;height:22px;" title="${escape(m.name)}">
            ${thumbUrl ? `<img src="${thumbUrl}" alt="${escape(m.name)}">` : `<i style="background:${m.color||'#3b82f6'};width:12px;height:12px;border-radius:2px;display:inline-block;"></i>`}
            <i class="studio-mod-color-pip" style="background:${m.color||'#3b82f6'};width:7px;height:7px;"></i>
          </span>
          <span style="font-size:11px;font-weight:600;">${escape(m.name)}</span>
        </label>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="face-module-status ${statusClass}" style="font-size:10px;">${statusText}</span>
          ${actionBtn}
        </div>
      </div>`;
    }).join('');
  }
}

function unlockTopAndBottom(modId){
  const targetId=modId||studioCenterModId||selectedModule;
  const mod=project.modules.find(m=>m.id===targetId);
  if(!mod)return;
  mod.sockets[2]='A';mod.sockets[3]='A';
  project.modules.forEach(m=>{
    if(m.kind!=='void'){
      if(m.sockets[2]==='0')m.sockets[2]='A';
      if(m.sockets[3]==='0')m.sockets[3]='A';
    }
  });
  project.blocked=(project.blocked||[]).filter(r=>r.dir!==2&&r.dir!==3);
  if(project.colourRules){
    for(const a of RULE_COLOURS)for(const b of RULE_COLOURS){
      project.colourRules=setColourPair(project.colourRules,'vertical',a.id,b.id,true);
    }
  }
  ensureFaceSocketMode();dirty();generate();renderModuleEditor();renderRules();
  if(connectionStudioInstance)connectionStudioInstance.update(project,studioCenterModId);
  renderStudioSideInspector(activeCellIndex);
  notify(`Top (+Y) and Bottom (−Y) unlocked and connected for ${mod.name} and library modules.`);
}

function applyFacePreset(preset){
  if(preset==='unlock_vertical'){unlockTopAndBottom(selectedModule);return;}
  const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
  if(preset==='cross3d')module.sockets=['A','A','A','A','A','A'];
  else if(preset==='linear')module.sockets=['A','A','0','0','0','0'];
  else if(preset==='column')module.sockets=['0','0','A','A','0','0'];
  else if(preset==='planar')module.sockets=['A','A','0','0','A','A'];
  else if(preset==='closed')module.sockets=['0','0','0','0','0','0'];
  ensureFaceSocketMode();
  renderModuleEditor();renderRules();dirty();generate();
}

function applyModuleAlignPreset(preset){
  const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
  const size=module.geometry?.originalSize||[100,100,100];
  if(preset==='center'){
    module.offsetX=0;module.offsetY=0;module.offsetZ=0;
  }else if(preset==='bottom'){
    module.offsetY=-Math.round(50 - size[1]/2);
  }else if(preset==='top'){
    module.offsetY=Math.round(50 - size[1]/2);
  }else if(preset==='left'){
    module.offsetX=-Math.round(50 - size[0]/2);
  }else if(preset==='right'){
    module.offsetX=Math.round(50 - size[0]/2);
  }else if(preset==='back'){
    module.offsetZ=-Math.round(50 - size[2]/2);
  }else if(preset==='front'){
    module.offsetZ=Math.round(50 - size[2]/2);
  }else if(preset==='corner_xz_min'){
    module.offsetX=-Math.round(50 - size[0]/2);
    module.offsetZ=-Math.round(50 - size[2]/2);
  }else if(preset==='corner_xz_max'){
    module.offsetX=Math.round(50 - size[0]/2);
    module.offsetZ=Math.round(50 - size[2]/2);
  }else if(preset==='floor_corner'){
    module.offsetY=-Math.round(50 - size[1]/2);
    module.offsetX=-Math.round(50 - size[0]/2);
    module.offsetZ=-Math.round(50 - size[2]/2);
  }else if(preset==='shift50'){
    module.offsetX=-50;
    module.offsetY=-50;
    module.offsetZ=-50;
  }
  if($('module-offset-x'))$('module-offset-x').value=module.offsetX||0;
  if($('module-offset-y'))$('module-offset-y').value=module.offsetY||0;
  if($('module-offset-z'))$('module-offset-z').value=module.offsetZ||0;
  viewer.syncModules(project.modules);
  appearanceChanged();dirty();generate();
  if(connectionStudioInstance)connectionStudioInstance.update(project,studioCenterModId);
  notify(`Snapped ${module.name} to ${preset}: offset (${module.offsetX||0}, ${module.offsetY||0}, ${module.offsetZ||0}) mm`);
}

function setModuleOffset(axis,val){
  const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
  module[axis]=Number(val)||0;
  viewer.syncModules(project.modules);
  appearanceChanged();dirty();generate();
  if(connectionStudioInstance)connectionStudioInstance.update(project,studioCenterModId);
}

function alignAll100Modules(){
  project.grid.size=0.1;
  project.lockAllRotations=true;
  if($('lock-all-rotations'))$('lock-all-rotations').checked=true;
  if($('cell-size-mm'))$('cell-size-mm').value=100;
  if($('cell-size'))$('cell-size').value='100 × 100 × 100 mm';
  project.modules.forEach(m=>{
    if(m.kind==='custom'){
      m.preserveScale=true;
      m.scale=1;
      m.rotations=false;
      m.fixedTurn=0;
      if(m.geometry)m.geometry.unscaled=true;
      if(m.sockets[2]==='0')m.sockets[2]='A';
      if(m.sockets[3]==='0')m.sockets[3]='A';
    }
  });
  viewer.configure(project);
  viewer.syncModules(project.modules);
  if(connectionStudioInstance){
    connectionStudioInstance.setGap(0);
    connectionStudioInstance.update(project,studioCenterModId);
    if($('studio-gap-slider'))$('studio-gap-slider').value=0;
    if($('studio-gap-value'))$('studio-gap-value').textContent='0%';
  }
  appearanceChanged();dirty();generate();renderSettings();renderLibrary();renderModuleEditor();
  notify('All 100×100×100 mm modules aligned: Grid 100mm, scale 1:1, rotations locked, vertical sockets unlocked.');
}

function setFaceSocket(faceIdx,socketVal){
  const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
  module.sockets[faceIdx]=socketVal.trim()||'0';
  ensureFaceSocketMode();
  renderModuleEditor();renderRules();dirty();generate();
}



function mirrorOppositeFace(){
  const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
  const opp=FACE_INFO[activeFaceIndex].opposite;
  module.sockets[opp]=module.sockets[activeFaceIndex];
  ensureFaceSocketMode();
  renderModuleEditor();renderRules();dirty();generate();
}



function toggleFaceModuleAllowed(targetModId,allow){
  const module=project.modules.find(m=>m.id===selectedModule);
  const target=project.modules.find(m=>m.id===targetModId);
  if(!module||!target)return;
  const dir=activeFaceIndex,opp=FACE_INFO[dir].opposite;
  project.blocked=project.blocked.filter(r=>!((r.a===module.id&&r.b===target.id&&(r.dir===-1||r.dir===dir))||(r.a===target.id&&r.b===module.id&&(r.dir===-1||r.dir===opp))));
  if(!allow){
    project.blocked.push({a:module.id,b:target.id,dir});
  }else{
    if(module.sockets[dir]==='0')module.sockets[dir]='A';
    if(target.sockets[opp]==='0')target.sockets[opp]='A';
  }
  ensureFaceSocketMode();
  renderModuleEditor();renderRules();dirty();generate();
}



function setAllFaceModules(allow){
  const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
  const dir=activeFaceIndex,opp=FACE_INFO[dir].opposite;
  project.blocked=project.blocked.filter(r=>!((r.a===module.id&&(r.dir===-1||r.dir===dir))||(r.b===module.id&&(r.dir===-1||r.dir===opp))));
  if(!allow){
    project.modules.forEach(m=>project.blocked.push({a:module.id,b:m.id,dir}));
  }else{
    if(module.sockets[dir]==='0')module.sockets[dir]='A';
  }
  ensureFaceSocketMode();
  renderModuleEditor();renderRules();dirty();generate();
}



function renderMatrixDialog(){
  const tbody=$('matrix-dialog-tbody');if(!tbody)return;
  tbody.innerHTML=project.modules.map(mod=>`<tr>
    <td style="text-align:left;font-weight:600;display:flex;align-items:center;gap:6px;">
      <i style="display:inline-block;width:12px;height:12px;background:${mod.color};border-radius:3px;"></i>
      ${escape(mod.name)}
    </td>
    ${mod.sockets.map((sock,faceIdx)=>{
      const isConn=sock!=='0';
      return `<td><button type="button" class="matrix-cell-btn face-tag ${isConn?'conn':'wall'}" data-matrix-mod="${escape(mod.id)}" data-matrix-face="${faceIdx}">${escape(sock)}</button></td>`;
    }).join('')}
  </tr>`).join('');
}

function renderStudioLayerGrid(layer){
  if(layer===undefined)layer=activeLayer;
  activeLayer=layer;
  all('.layer-tab-btn').forEach(btn=>{
    const l=Number(btn.dataset.layer);
    btn.classList.toggle('active',l===layer);
    btn.setAttribute('aria-pressed',l===layer);
  });

  const gridContainer=$('studio-layer-grid');
  if(!gridContainer)return;

  const zValues=[-1, 0, 1];
  const xValues=[-1, 0, 1];
  let html='';
  for(const z of zValues){
    for(const x of xValues){
      if(x===0 && layer===0 && z===0){
        html+=`<div class="studio-layer-cell-btn center-cell" title="Center Module (At 0,0,0)">⭐ Center</div>`;
      } else {
        const cellIdx=SURROUNDING_CELLS.findIndex(c=>c.dx===x && c.dy===layer && c.dz===z);
        if(cellIdx>=0){
          const cell=SURROUNDING_CELLS[cellIdx];
          const isAct=cellIdx===activeCellIndex;
          html+=`<button type="button" class="studio-layer-cell-btn ${isAct?'active':''}" data-layer-cell-idx="${cellIdx}" title="${escape(cell.name)} (${cell.type})">${escape(cell.short)}</button>`;
        }
      }
    }
  }
  gridContainer.innerHTML=html;
}

function renderStudioSideInspector(cellIdx){
  if(cellIdx===undefined)cellIdx=activeCellIndex;
  activeCellIndex=cellIdx;
  const centerMod=project.modules.find(m=>m.id===studioCenterModId)||project.modules[0];
  if(!centerMod)return;

  const cell=SURROUNDING_CELLS[cellIdx]||SURROUNDING_CELLS[3];
  activeLayer=cell.layer;
  if(cell.type==='face')activeFaceIndex=cell.faceDir;

  if($('studio-center-name'))$('studio-center-name').textContent=centerMod.name;
  if($('studio-center-swatch')){
    const centerThumb=getModuleThumbnail(centerMod);
    $('studio-center-swatch').style.background='transparent';
    $('studio-center-swatch').style.width='32px';
    $('studio-center-swatch').style.height='28px';
    $('studio-center-swatch').innerHTML=`
      <span class="studio-mod-thumb-box" style="width:32px;height:28px;border-color:#166534;" title="${escape(centerMod.name)}">
        ${centerThumb ? `<img src="${centerThumb}" alt="${escape(centerMod.name)}">` : `<i style="background:${centerMod.color||'#3b82f6'};width:16px;height:16px;border-radius:3px;display:inline-block;"></i>`}
        <i class="studio-mod-color-pip" style="background:${centerMod.color||'#3b82f6'};width:8px;height:8px;"></i>
      </span>
    `;
  }

  renderStudioLayerGrid(activeLayer);

  if($('studio-inspect-type-pill')){
    $('studio-inspect-type-pill').textContent=`${cell.type.toUpperCase()} NEIGHBOR`;
    $('studio-inspect-type-pill').style.background=cell.type==='face'?'#e8f4eb':cell.type==='edge'?'#ecfdf5':'#f0fdfa';
    $('studio-inspect-type-pill').style.color=cell.type==='face'?'#166534':cell.type==='edge'?'#065f46':'#0f766e';
  }

  if($('studio-inspect-title'))$('studio-inspect-title').textContent=`${cell.name} Rules`;
  if($('studio-inspect-desc'))$('studio-inspect-desc').textContent=`${cell.desc} · offset (${cell.dx}, ${cell.dy}, ${cell.dz})`;

  const isFace=cell.type==='face';
  if($('studio-face-controls'))$('studio-face-controls').style.display=isFace?'block':'none';
  if($('studio-surrounding-controls'))$('studio-surrounding-controls').style.display=isFace?'none':'block';
  if($('studio-allowed-section-title'))$('studio-allowed-section-title').textContent=isFace?'ALLOWED MODULES ON THIS SIDE':'ALLOWED MODULES IN THIS CELL';

  if(!project.surroundingRules)project.surroundingRules={};
  if(!project.surroundingRules[centerMod.id])project.surroundingRules[centerMod.id]={};

  if(isFace){
    const currentSocket=centerMod.sockets[cell.faceDir]||'0';
    const opp=cell.oppFace;

    const badge=$('studio-inspect-socket-badge');
    if(badge){
      badge.textContent=currentSocket;
      badge.className='face-tag '+(currentSocket==='0'?'wall':currentSocket==='*'?'any':'conn');
    }

    if($('studio-socket-tag-input'))$('studio-socket-tag-input').value=currentSocket;
    if($('studio-type-conn'))$('studio-type-conn').classList.toggle('active',currentSocket!=='0'&&currentSocket!=='*');
    if($('studio-type-wall'))$('studio-type-wall').classList.toggle('active',currentSocket==='0');
    if($('studio-type-any'))$('studio-type-any').classList.toggle('active',currentSocket==='*');

    const list=$('studio-allowed-modules-list');
    if(list){
      const pairs=project.socketPairs||[];
      const match=(a,b)=>a===b||a==='*'||b==='*'||pairs.some(p=>(p.a===a&&p.b===b)||(p.a===b&&p.b===a));

      list.innerHTML=project.modules.map(m=>{
        const targetOppSocket=m.sockets[opp]||'0';
        const isBlocked=(project.blocked||[]).some(rule=>
          (rule.a===centerMod.id&&rule.b===m.id&&(rule.dir===-1||rule.dir===cell.faceDir))||
          (rule.a===m.id&&rule.b===centerMod.id&&(rule.dir===-1||rule.dir===opp))
        );

        let isAllowed=false,statusText='',statusClass='';
        if(currentSocket==='0'){
          isAllowed=false;statusText='Solid wall (0 closed)';statusClass='status-blocked';
        }else if(currentSocket==='*'){
          isAllowed=!isBlocked;statusText=isBlocked?'Blocked (* restricted)':'Connects (* Any)';statusClass=isBlocked?'status-blocked':'status-connects';
        }else{
          const socketMatches=match(currentSocket,targetOppSocket)&&targetOppSocket!=='0';
          isAllowed=!isBlocked&&socketMatches;
          statusText=isBlocked?'Blocked':socketMatches?`Connects (${currentSocket} ↔ ${targetOppSocket})`:`No socket (${currentSocket} ≠ ${targetOppSocket})`;
          statusClass=isBlocked?'status-blocked':socketMatches?'status-connects':'status-mismatch';
        }

        const quickBtn=isAllowed
          ?`<button type="button" class="disconnect-btn" data-studio-quick-toggle="${escape(m.id)}" title="Disconnect module ${escape(m.name)}" style="padding:2px 6px;font-size:10px;">✕</button>`
          :`<button type="button" class="quick-connect-btn" data-studio-quick-toggle="${escape(m.id)}" title="Connect module ${escape(m.name)}" style="padding:2px 6px;font-size:10px;">🔗</button>`;

        const thumbUrl=getModuleThumbnail(m);
        return `<div class="studio-module-row ${isAllowed?'allowed':'blocked'}">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin:0;flex:1;min-width:0;">
            <input type="checkbox" data-studio-mod-check="${escape(m.id)}" ${isAllowed?'checked':''}>
            <span class="studio-mod-thumb-box" title="${escape(m.name)}">
              ${thumbUrl ? `<img src="${thumbUrl}" alt="${escape(m.name)}">` : `<i style="background:${m.color||'#3b82f6'};width:14px;height:14px;border-radius:2px;display:inline-block;"></i>`}
              <i class="studio-mod-color-pip" style="background:${m.color||'#3b82f6'};"></i>
            </span>
            <span class="studio-mod-name" style="font-size:12px;font-weight:700;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escape(m.name)}">${escape(m.name)}</span>
          </label>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <span class="face-module-status ${statusClass}" style="font-size:9px;">${statusText}</span>
            ${quickBtn}
          </div>
        </div>`;
      }).join('');
      if ($('studio-allowed-count')) {
        const allowed = list.querySelectorAll('.studio-module-row.allowed').length;
        $('studio-allowed-count').textContent = `${allowed} / ${project.modules.length} allowed`;
      }
      if ($('studio-mod-filter-input')?.value) {
        const q = $('studio-mod-filter-input').value.toLowerCase().trim();
        list.querySelectorAll('.studio-module-row').forEach(r => {
          const name = (r.querySelector('.studio-mod-name')?.textContent || r.querySelector('label')?.textContent || '').toLowerCase();
          r.style.display = (!q || name.includes(q)) ? 'flex' : 'none';
        });
      }
    }
  } else {
    const rule=project.surroundingRules[centerMod.id][cell.id]||{mode:'any',allowedModules:project.modules.map(m=>m.id)};
    const mode=rule.mode||'any';

    const badge=$('studio-inspect-socket-badge');
    if(badge){
      badge.textContent=cell.type.toUpperCase();
      badge.className='face-tag any';
    }

    if($('studio-surr-allowed'))$('studio-surr-allowed').classList.toggle('active',mode==='custom');
    if($('studio-surr-any'))$('studio-surr-any').classList.toggle('active',mode==='any');
    if($('studio-surr-void'))$('studio-surr-void').classList.toggle('active',mode==='void');
    if($('studio-surr-blocked'))$('studio-surr-blocked').classList.toggle('active',mode==='blocked');

    const list=$('studio-allowed-modules-list');
    if(list){
      list.innerHTML=project.modules.map(m=>{
        let isAllowed=false,statusText='',statusClass='';
        if(mode==='blocked'){
          isAllowed=false;statusText='Blocked (None)';statusClass='status-blocked';
        }else if(mode==='void'){
          isAllowed=m.kind==='void';statusText=isAllowed?'Allowed (Void)':'Blocked (Void only)';statusClass=isAllowed?'status-connects':'status-blocked';
        }else if(mode==='any'){
          isAllowed=m.enabled;statusText='Allowed (* Any)';statusClass='status-connects';
        }else{
          isAllowed=(rule.allowedModules||[]).includes(m.id);statusText=isAllowed?'Allowed':'Blocked';statusClass=isAllowed?'status-connects':'status-blocked';
        }

        const quickBtn=isAllowed
          ?`<button type="button" class="disconnect-btn" data-studio-quick-toggle="${escape(m.id)}" title="Block module ${escape(m.name)}" style="padding:2px 6px;font-size:10px;">✕</button>`
          :`<button type="button" class="quick-connect-btn" data-studio-quick-toggle="${escape(m.id)}" title="Allow module ${escape(m.name)}" style="padding:2px 6px;font-size:10px;">🔗</button>`;

        const thumbUrl=getModuleThumbnail(m);
        return `<div class="studio-module-row ${isAllowed?'allowed':'blocked'}">
          <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin:0;flex:1;min-width:0;">
            <input type="checkbox" data-studio-mod-check="${escape(m.id)}" ${isAllowed?'checked':''}>
            <span class="studio-mod-thumb-box" title="${escape(m.name)}">
              ${thumbUrl ? `<img src="${thumbUrl}" alt="${escape(m.name)}">` : `<i style="background:${m.color||'#3b82f6'};width:14px;height:14px;border-radius:2px;display:inline-block;"></i>`}
              <i class="studio-mod-color-pip" style="background:${m.color||'#3b82f6'};"></i>
            </span>
            <span class="studio-mod-name" style="font-size:12px;font-weight:700;color:#0f172a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escape(m.name)}">${escape(m.name)}</span>
          </label>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
            <span class="face-module-status ${statusClass}" style="font-size:9px;">${statusText}</span>
            ${quickBtn}
          </div>
        </div>`;
      }).join('');
      if ($('studio-allowed-count')) {
        const allowed = list.querySelectorAll('.studio-module-row.allowed').length;
        $('studio-allowed-count').textContent = `${allowed} / ${project.modules.length} allowed`;
      }
      if ($('studio-mod-filter-input')?.value) {
        const q = $('studio-mod-filter-input').value.toLowerCase().trim();
        list.querySelectorAll('.studio-module-row').forEach(r => {
          const name = (r.querySelector('.studio-mod-name')?.textContent || r.querySelector('label')?.textContent || '').toLowerCase();
          r.style.display = (!q || name.includes(q)) ? 'flex' : 'none';
        });
      }
    }
  }
}

function setStudioFaceType(type){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  if(!centerMod)return;
  const dir=activeFaceIndex;

  if(type==='wall'){
    centerMod.sockets[dir]='0';
  }else if(type==='any'){
    centerMod.sockets[dir]='*';
    const opp=FACE_INFO[dir].opposite;
    project.blocked=(project.blocked||[]).filter(r=>!(
      (r.a===centerMod.id&&(r.dir===-1||r.dir===dir))||
      (r.b===centerMod.id&&(r.dir===-1||r.dir===opp))
    ));
  }else if(type==='conn'){
    if(centerMod.sockets[dir]==='0'||centerMod.sockets[dir]==='*'){
      centerMod.sockets[dir]='A';
    }
  }

  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
}

function toggleStudioFaceModuleAllowed(targetModId,allow){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  const targetMod=project.modules.find(m=>m.id===targetModId);
  if(!centerMod||!targetMod)return;

  const dir=activeFaceIndex;
  const opp=FACE_INFO[dir].opposite;

  project.blocked=(project.blocked||[]).filter(r=>!(
    (r.a===centerMod.id&&r.b===targetMod.id&&(r.dir===-1||r.dir===dir))||
    (r.a===targetMod.id&&r.b===centerMod.id&&(r.dir===-1||r.dir===opp))
  ));

  if(!allow){
    project.blocked.push({a:centerMod.id,b:targetMod.id,dir});
    project.blocked.push({a:targetMod.id,b:centerMod.id,dir:opp});
    project.connectedFacePairs=(project.connectedFacePairs||[]).filter(p=>!(
      (p.mod1===centerMod.id&&p.face1===dir&&p.mod2===targetMod.id&&p.face2===opp)||
      (p.mod1===targetMod.id&&p.face1===opp&&p.mod2===centerMod.id&&p.face2===dir)
    ));
  }else{
    if(centerMod.sockets[dir]==='0')centerMod.sockets[dir]='A';
    const sock=centerMod.sockets[dir]==='*'?'A':centerMod.sockets[dir];

    if(targetMod.sockets[opp]==='0'||(targetMod.sockets[opp]!=='*'&&targetMod.sockets[opp]!==sock)){
      targetMod.sockets[opp]=sock;
    }

    if(!Array.isArray(project.connectedFacePairs))project.connectedFacePairs=[];
    const exists=project.connectedFacePairs.some(p=>
      (p.mod1===centerMod.id&&p.face1===dir&&p.mod2===targetMod.id&&p.face2===opp)||
      (p.mod1===targetMod.id&&p.face1===opp&&p.mod2===centerMod.id&&p.face2===dir)
    );
    if(!exists){
      project.connectedFacePairs.push({mod1:centerMod.id,face1:dir,mod2:targetMod.id,face2:opp});
    }
  }

  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
}

function setStudioAllFaceModules(allow){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  if(!centerMod)return;
  const dir=activeFaceIndex;
  const opp=FACE_INFO[dir].opposite;

  project.blocked=(project.blocked||[]).filter(r=>!(
    (r.a===centerMod.id&&(r.dir===-1||r.dir===dir))||
    (r.b===centerMod.id&&(r.dir===-1||r.dir===opp))
  ));

  if(!allow){
    project.modules.forEach(m=>{
      project.blocked.push({a:centerMod.id,b:m.id,dir});
      project.blocked.push({a:m.id,b:centerMod.id,dir:opp});
    });
  }else{
    if(centerMod.sockets[dir]==='0')centerMod.sockets[dir]='A';
    const sock=centerMod.sockets[dir]==='*'?'A':centerMod.sockets[dir];
    project.modules.forEach(m=>{
      if(m.sockets[opp]==='0')m.sockets[opp]=sock;
    });
  }

  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
}

function setStudioSurroundingType(type){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  if(!centerMod)return;
  const cell=SURROUNDING_CELLS[activeCellIndex];
  if(!cell)return;

  if(!project.surroundingRules)project.surroundingRules={};
  if(!project.surroundingRules[centerMod.id])project.surroundingRules[centerMod.id]={};

  if(type==='any'){
    project.surroundingRules[centerMod.id][cell.id]={mode:'any',allowedModules:project.modules.map(m=>m.id)};
  }else if(type==='void'){
    project.surroundingRules[centerMod.id][cell.id]={mode:'void',allowedModules:project.modules.filter(m=>m.kind==='void').map(m=>m.id)};
  }else if(type==='blocked'){
    project.surroundingRules[centerMod.id][cell.id]={mode:'blocked',allowedModules:[]};
  }else if(type==='custom'){
    project.surroundingRules[centerMod.id][cell.id]={mode:'custom',allowedModules:project.modules.filter(m=>m.enabled).map(m=>m.id)};
  }

  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
}

function toggleStudioSurroundingModule(targetModId,allow){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  if(!centerMod)return;
  const cell=SURROUNDING_CELLS[activeCellIndex];
  if(!cell)return;

  if(!project.surroundingRules)project.surroundingRules={};
  if(!project.surroundingRules[centerMod.id])project.surroundingRules[centerMod.id]={};

  const current=project.surroundingRules[centerMod.id][cell.id];
  let allowed=current&&Array.isArray(current.allowedModules)?[...current.allowedModules]:project.modules.map(m=>m.id);

  if(allow){
    if(!allowed.includes(targetModId))allowed.push(targetModId);
  }else{
    allowed=allowed.filter(id=>id!==targetModId);
  }

  project.surroundingRules[centerMod.id][cell.id]={mode:'custom',allowedModules:allowed};

  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
}

function setStudioAllSurroundingModules(allow){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  if(!centerMod)return;
  const cell=SURROUNDING_CELLS[activeCellIndex];
  if(!cell)return;

  if(!project.surroundingRules)project.surroundingRules={};
  if(!project.surroundingRules[centerMod.id])project.surroundingRules[centerMod.id]={};

  project.surroundingRules[centerMod.id][cell.id]={
    mode:allow?'any':'blocked',
    allowedModules:allow?project.modules.map(m=>m.id):[]
  };

  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
}

function mirrorStudioOppositeFace(){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  if(!centerMod)return;
  const cell=SURROUNDING_CELLS[activeCellIndex];
  if(!cell||cell.type!=='face')return;
  const opp=cell.oppFace;
  centerMod.sockets[opp]=centerMod.sockets[cell.faceDir];
  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
  notify(`Mirrored ${cell.name} socket '${centerMod.sockets[cell.faceDir]}' to opposite face.`);
}

function setStudioSocketTag(tag){
  const centerMod=project.modules.find(m=>m.id===studioCenterModId);
  if(!centerMod)return;
  const cell=SURROUNDING_CELLS[activeCellIndex];
  if(!cell||cell.type!=='face')return;
  centerMod.sockets[cell.faceDir]=tag.trim()||'0';
  ensureFaceSocketMode();
  dirty();
  generate();
  renderModuleEditor();
  renderRules();
  if(connectionStudioInstance){
    connectionStudioInstance.update(project,studioCenterModId);
  }
  renderStudioSideInspector(activeCellIndex);
}

function open3DConnectionStudio(modId){
  studioCenterModId=modId||selectedModule||project.modules[0]?.id;
  selectedModule=studioCenterModId;
  activeCellIndex=3; // Default to Bottom (-Y)
  activeLayer=-1;
  activeFaceIndex=3;

  const selCenter=$('studio-center-module');
  if(selCenter){
    selCenter.innerHTML=project.modules.map(m=>`<option value="${escape(m.id)}">${escape(m.name)}</option>`).join('');
    selCenter.value=studioCenterModId;
  }

  const dialog=$('connection-3d-dialog');
  if(dialog)dialog.showModal();

  setTimeout(()=>{
    if(!connectionStudioInstance){
      const canvasContainer=$('studio-3d-canvas');
      connectionStudioInstance=new ConnectionStudio(canvasContainer,cellIdx=>{
        activeCellIndex=cellIdx;
        renderStudioSideInspector(cellIdx);
      });
    }
    connectionStudioInstance.resize();
    connectionStudioInstance.selectedCellIndex=activeCellIndex;
    connectionStudioInstance.filterType=activeStudioFilter;
    connectionStudioInstance.update(project,studioCenterModId);
    connectionStudioInstance.fitView();
    renderStudioSideInspector(activeCellIndex);
  },50);
}

function renderModuleEditor(){
  let module=project.modules.find(m=>m.id===selectedModule);if(!module){module=project.modules[0];selectedModule=module.id;}
  const mapping={name:'name',weight:'weight',color:'color',scale:'scale',formula:'formula',placement:'placement',min:'min',max:'max'};
  for(const [id,key] of Object.entries(mapping))if($('module-'+id))$('module-'+id).value=module[key]??'';
  const formVal=module.form||'solid';
  if($('module-form-badge'))$('module-form-badge').textContent=formVal==='hollow'?'▢ Hollow Tube':formVal==='frame'?'⚡ Open Frame':'■ Solid';
  all('.form-choice-btn').forEach(btn=>btn.classList.toggle('active',btn.dataset.form===formVal));
  const probVal=Math.round((module.weight??0.5)*100);
  if($('module-prob-display'))$('module-prob-display').textContent=`${probVal}%`;
  if($('module-prob-slider'))$('module-prob-slider').value=probVal;
  if($('module-prob-input'))$('module-prob-input').value=probVal;
  all('.prob-preset-btn').forEach(btn=>btn.classList.toggle('active',Number(btn.dataset.prob)===probVal));
  if($('module-scale-slider'))$('module-scale-slider').value=module.scale??1;
  markPalette('module-palette',module.color);
  $('module-enabled').checked=module.enabled;
  const isAuto=!project.lockAllRotations&&!!module.rotations;
  const fixedTurn=module.fixedTurn??0;
  if($('module-rotations'))$('module-rotations').checked=isAuto;
  if($('btn-rot-fixed'))$('btn-rot-fixed').classList.toggle('active',!isAuto);
  if($('btn-rot-auto'))$('btn-rot-auto').classList.toggle('active',isAuto);
  if($('fixed-turn-container'))$('fixed-turn-container').style.display=isAuto?'none':'flex';
  if($('rotation-badge')){
    $('rotation-badge').textContent=isAuto?'🔄 Auto-Rotate (4 ways)':`🔒 Fixed (${fixedTurn*90}°)`;
    $('rotation-badge').style.background=isAuto?'#eef2ff':'#e8f4eb';
    $('rotation-badge').style.color=isAuto?'#3b49df':'#1e623b';
  }
  if($('rotation-status-text')){
    $('rotation-status-text').innerHTML=isAuto
      ?'Solver is allowed to rotate this module by <strong>0°, 90°, 180°, or 270°</strong>.'
      :`This piece is strictly locked at <strong>${fixedTurn*90}°</strong>. The solver will NEVER rotate it.`;
  }
  all('[data-turn-choice]').forEach(btn=>{
    const active=Number(btn.dataset.turnChoice)===fixedTurn;
    btn.classList.toggle('active',active);
    btn.setAttribute('aria-pressed',active);
  });
  $('module-rule-colour').value=ruleColour(module);$('module-rule-colour').disabled=module.kind==='void';
  for(const option of $('module-rule-colour').options)option.disabled=option.value==='void'&&module.kind!=='void';
  $('module-color').disabled=!!project.colourRules?.enabled;
  if($('module-socket-controls'))$('module-socket-controls').hidden=false;
  $('module-rule-note').textContent=project.colourRules?.enabled?'This tile colour determines the mesh colour and allowed neighbours.':'Tile colours are used when Your colour rules is enabled.';
  if($('face-inputs'))$('face-inputs').innerHTML=FACE_NAMES.map((name,index)=>`<label class="field">${name}<input data-face="${index}" aria-label="${name} face socket" maxlength="24" value="${escape(module.sockets[index])}"></label>`).join('');
  renderFaceControls();
  if($('module-offset-x'))$('module-offset-x').value=module.offsetX||0;
  if($('module-offset-y'))$('module-offset-y').value=module.offsetY||0;
  if($('module-offset-z'))$('module-offset-z').value=module.offsetZ||0;
  if($('module-alignment-panel'))$('module-alignment-panel').style.display=module.geometry?'block':'none';
  const dims=module.geometry?.originalSize?`${module.geometry.originalSize[0].toFixed(1)} × ${module.geometry.originalSize[1].toFixed(1)} × ${module.geometry.originalSize[2].toFixed(1)} mm`:null;
  $('mesh-info').textContent=module.geometry?`${module.sourceName||'Custom mesh'} · ${(module.geometry.indices.length/3).toLocaleString()} triangles${dims?` · Original dimensions: ${dims} (1:1 unscaled)`:' · 1:1 exact scale preserved'}`:`100 mm cell envelope · ${project.colourRules?.enabled?'colour tile rules active':'face rules are editable'}`;
  $('remove-module').disabled=project.modules.length<=1;
  $('delete-selected-module').disabled=project.modules.length<=1;
}
function makeMatrixHTML(dirTitle,dirKey,dirCode){
  return `<table class="colour-matrix"><caption>${dirTitle} · check to allow</caption><thead><tr><th scope="col">Tile</th>${RULE_COLOURS.map(c=>`<th scope="col" title="${c.name}"><i style="background:${c.hex}">${c.name[0]}</i></th>`).join('')}</tr></thead><tbody>${RULE_COLOURS.map(a=>`<tr><th scope="row">${a.name}</th>${RULE_COLOURS.map(b=>{const allowed=colourCompatible(a.id,b.id,dirCode,project.colourRules);return `<td class="${allowed?'allowed':'blocked'}"><input type="checkbox" data-rule-dir="${dirKey}" data-rule-a="${a.id}" data-rule-b="${b.id}" aria-label="${a.name} / ${b.name} ${dirTitle}" ${allowed?'checked':''}></td>`;}).join('')}</tr>`).join('')}</tbody></table>`;
}
function renderRules(){
  const active=!!project.colourRules?.enabled;$('colour-rule-panel').hidden=!active;$('face-rule-controls').hidden=active;
  if($('colour-rule-matrix-horizontal'))$('colour-rule-matrix-horizontal').innerHTML=makeMatrixHTML('Adjacent sideways · X / Z','horizontal',0);
  if($('colour-rule-matrix-vertical'))$('colour-rule-matrix-vertical').innerHTML=makeMatrixHTML('Top-down vertical · Y','vertical',2);
  if($('colour-rule-matrix')){
    const direction=$('rule-direction')?.value==='vertical'?2:0;
    $('colour-rule-matrix').innerHTML=makeMatrixHTML(direction===2?'Up / down (vertical Y)':'Sideways (adjacent X/Z)',direction===2?'vertical':'horizontal',direction);
  }
  $('colour-pin-list').innerHTML=(project.colourPins||[]).map((pin,i)=>`<div class="rule-item"><span>(${pin.x}, ${pin.y}, ${pin.z}) → ${pin.colour}</span><button data-remove-colour-pin="${i}" aria-label="Remove colour pin at ${pin.x}, ${pin.y}, ${pin.z}">×</button></div>`).join('')||'<p class="hint">No pinned tile colours.</p>';
  const options=project.modules.map(m=>`<option value="${escape(m.id)}">${escape(m.name)}</option>`).join('');
  for(const id of ['block-a','block-b','pin-module']){const value=$(id).value;$(id).innerHTML=options;if(project.modules.some(m=>m.id===value))$(id).value=value;}
  const name=id=>project.modules.find(m=>m.id===id)?.name||'Missing module';
  $('socket-pairs').innerHTML=project.socketPairs.map((pair,i)=>`<div class="rule-item"><span>${escape(pair.a)} ↔ ${escape(pair.b)}</span><button data-remove-pair="${i}" aria-label="Remove socket match">×</button></div>`).join('');
  $('blocked-list').innerHTML=project.blocked.map((rule,i)=>`<div class="rule-item"><span>${escape(name(rule.a))} / ${rule.dir<0?'any face':FACE_NAMES[rule.dir]} / ${escape(name(rule.b))}</span><button data-remove-block="${i}" aria-label="Remove neighbor restriction">×</button></div>`).join('');
  $('pin-list').innerHTML=project.pins.map((pin,i)=>`<div class="rule-item"><span>(${pin.x}, ${pin.y}, ${pin.z}) → ${escape(name(pin.module))}${pin.turn===undefined?'':` · ${pin.turn*90}°`}</span><button data-remove-pin="${i}" aria-label="Remove pinned cell">×</button></div>`).join('');
}

function renderOutcomes(){
  const total=batchRunning?runProject.outcomeCount:outcomes.length;
  $('outcomes').style.gridTemplateColumns=`repeat(${Math.min(Math.max(total,1),4)},minmax(0,1fr))`;
  $('outcomes').innerHTML=Array.from({length:total},(_,index)=>{
    const item=outcomes[index],seed=item?.result.seed??runProject.seed+index;
    return `<button class="outcome-card ${selectedOutcome===index?'active':''}" data-outcome="${index}" ${item?'':'disabled'} aria-pressed="${selectedOutcome===index}" aria-label="View outcome ${index+1}, seed ${seed}"><span class="ordinal">${String(index+1).padStart(2,'0')}</span>${item?`<img src="${item.thumbnail}" alt="Generated assembly for seed ${seed}">`:'<div class="result-placeholder">Waiting…</div>'}<span class="outcome-caption"><span class="${item&&item.result.status!=='solved'?'failure':''}">${item?(item.result.status==='solved'?`${item.result.stats.placed} placed`:item.result.status):'Generating'}</span><span class="seed-label">S ${seed}</span></span></button>`;
  }).join('');
  $('outcome-summary').textContent=batchRunning?'Generating variations…':`${outcomes.filter(Boolean).length} seeded variation${outcomes.length===1?'':'s'}`;
}
function updateLibraryUsageBadges(counts){
  all('#module-list .module-card').forEach(card=>{
    const modId=card.dataset.module;
    let badge=card.querySelector('.module-usage-tag');
    const count=counts?.[modId]??0;
    if(count>0){
      if(!badge){
        badge=document.createElement('span');
        badge.className='module-usage-tag';
        card.appendChild(badge);
      }
      badge.textContent=`${count} used`;
      badge.title=`${count} cells placed in current assembly`;
      badge.style.display='inline-block';
    }else if(badge){
      badge.style.display='none';
    }
  });
}

function renderAssemblySummary(result,config){
  const summaryCard=$('wfc-assembly-summary');
  if(!summaryCard)return;

  if(!result||!result.stats||result.status==='placement'){
    summaryCard.hidden=true;
    return;
  }

  const s=result.stats;
  const counts=s.counts||{};
  const totalCells=s.total||(config?.grid?.nx*config?.grid?.ny*config?.grid?.nz)||1;
  const placedCells=s.placed??0;
  const voidCells=Math.max(0,totalCells-placedCells);

  summaryCard.hidden=false;

  const headlineEl=$('summary-headline-stats');
  if(headlineEl){
    const pct=totalCells>0?Math.round((placedCells/totalCells)*100):0;
    headlineEl.innerHTML=`<strong>${placedCells}</strong> / ${totalCells} cells placed (${pct}% density)${voidCells>0?` · <span style="color:#64748b;font-weight:600;">${voidCells} void cells</span>`:''}`;
  }

  const seedInfoEl=$('summary-seed-info');
  if(seedInfoEl){
    const statusLabel=result.status==='solved'?'✓ Solved':result.status;
    seedInfoEl.textContent=`${statusLabel} · Seed ${result.seed} · ${s.decisions??0} decisions · ${s.backtracks??0} backtracks`;
  }

  const chipsEl=$('summary-module-chips');
  if(chipsEl){
    const modules=config?.modules||project.modules||[];
    const usedEntries=[];

    modules.forEach(m=>{
      const count=counts[m.id]||0;
      if(count>0||(m.enabled&&m.kind!=='void')){
        usedEntries.push({
          module:m,
          count,
          pctPlaced:placedCells>0?((count/placedCells)*100).toFixed(1):'0.0',
          pctTotal:totalCells>0?((count/totalCells)*100).toFixed(1):'0.0'
        });
      }
    });

    if(counts['void']&&!modules.some(m=>m.id==='void')){
      const voidCount=counts['void'];
      usedEntries.push({
        module:{id:'void',name:'Void',color:'#94a3b8',kind:'void'},
        count:voidCount,
        pctPlaced:'0.0',
        pctTotal:totalCells>0?((voidCount/totalCells)*100).toFixed(1):'0.0'
      });
    }

    usedEntries.sort((a,b)=>b.count-a.count);

    chipsEl.innerHTML=usedEntries.map(entry=>{
      const m=entry.module;
      const count=entry.count;
      const thumb=getModuleThumbnail(m);
      const isZero=count===0;

      return `
        <div class="summary-module-card ${isZero?'unused':'used'}" data-summary-mod="${escape(m.id)}" title="${escape(m.name)}: ${count} placed (${entry.pctPlaced}% of placed, ${entry.pctTotal}% of grid) · Click to edit in library">
          <div class="summary-card-thumb">
            ${thumb?`<img src="${thumb}" alt="${escape(m.name)}">`:`<i style="background:${m.color||'#3b82f6'};width:18px;height:18px;border-radius:3px;display:inline-block;"></i>`}
            <i class="studio-mod-color-pip" style="background:${m.color||'#3b82f6'};width:8px;height:8px;"></i>
          </div>
          <div class="summary-card-details">
            <span class="summary-card-name">${escape(m.name)}</span>
            <div class="summary-card-count-row">
              <strong class="summary-card-qty">${count}×</strong>
              <span class="summary-card-pct">${entry.pctPlaced}%</span>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }
}

function showResult(result,config,title){
  currentResult=result;displayProject=config;viewer.display(result,config);$('empty-state').hidden=true;$('view-title').textContent=title;
  const s=result.stats;$('result-metrics').textContent=`${s.resolved}/${s.total} cells · ${s.placed} placed`;
  $('cell-inspector').hidden=true;selectedCell=null;
  $('export-final').disabled=batchRunning||result.status!=='solved'||engineRevision!==revision;
  renderAssemblySummary(result,config);
  updateLibraryUsageBadges(s?.counts);
  try { viewer.fit(); } catch(e){}
}
function chooseOutcome(index){
  const item=outcomes[index];if(!item)return;
  if(placingFirst)placementMode(false);
  if(!batchRunning){stopPlaying();stepSession=false;worker?.terminate();worker=null;workerBusy=false;}
  selectedOutcome=index;showResult(item.result,item.project,`Assembly / ${String(index+1).padStart(2,'0')} · Seed ${item.result.seed}`);
  setStatus(item.result.status==='solved'?`Solved · ${item.result.stats.decisions} decisions · ${item.result.stats.backtracks} backtracks`:item.result.message);renderOutcomes();updateRunButtons();
}
function newWorker(){
  worker?.terminate();worker=new Worker(new URL('./solver-worker.js',import.meta.url),{type:'module'});requestId++;
  worker.onmessage=({data})=>{
    if(data.request!==requestId)return;
    if(data.type==='error'){stopWorker();setStatus('Check your rules');notify(data.message,true);return;}
    if(data.type==='progress'){setStatus(`Generating ${data.index+1} / ${data.count} · Seed ${data.seed}`);return;}
    if(data.type==='outcome'){
      viewer.display(data.result,runProject);const thumbnail=viewer.captureOutcome();outcomes[data.index]={result:data.result,thumbnail,project:runProject};
      if(selectedOutcome<0){selectedOutcome=data.index;showResult(data.result,runProject,`Assembly / 01 · Seed ${data.result.seed}`);}
      else {const selected=outcomes[selectedOutcome];viewer.display(selected.result,selected.project);}
      renderOutcomes();return;
    }
    if(data.type==='done'){
      batchRunning=false;workerBusy=false;renderOutcomes();updateRunButtons();
      const complete=outcomes.filter(o=>o?.result.status==='solved').length;setStatus(`${complete} of ${outcomes.length} outcomes solved · Select a result to inspect`);
      if(complete<outcomes.length)notify('Some outcomes could not satisfy the rules. Select one to see its status, or relax a constraint.',true);
      return;
    }
    if(data.type==='step'){
      workerBusy=false;showResult(data.result,runProject,`Live collapse · Seed ${data.result.seed}`);
      const s=data.result.stats;
      setStatus(simulationStopped?`Stopped · ${s.resolved}/${s.total} cells resolved`:data.result.status==='solved'?`Solved · ${s.decisions} decisions · ${s.backtracks} backtracks`:s.decisions===0&&runProject.firstCell?'First cell placed · Press Play to simulate':`${s.resolved}/${s.total} cells resolved · ${s.decisions} decisions`);
      if(!simulationStopped&&s.growingFromPins&&['ready','running'].includes(data.result.status))setStatus(`Growing from ${s.seedCount} pinned seed${s.seedCount===1?'':'s'} · ${s.resolved}/${s.total} cells resolved`);
      if(s.branching&&['ready','running'].includes(data.result.status)){const o=s.growthOrigin;setStatus(`${simulationStopped?'Stopped':'Branching'} from (${o.x}, ${o.y}, ${o.z}) · ${s.grown}/${s.total} cells reached`);}
      if(!['ready','running'].includes(data.result.status)){stopPlaying();if(data.result.status!=='solved')notify(data.result.message,true);}
      else if(pendingAdvance){pendingAdvance=false;advanceStep();}
      else if(playing)scheduleStep();
      updateRunButtons();
    }
  };
  worker.onerror=error=>{stopWorker();notify(error.message||'The solver could not start.',true);setStatus('Simulation stopped');};
}
function checkedConfig(){validateProject(project);compileFunctions(project.functions);return solverConfig(project);}
function generate(){
  if(batchRunning){stopWorker();renderOutcomes();setStatus('Generation cancelled');return;}
  try{
    const config=checkedConfig();if(choosingGrowth)growthSelection(false);if(placingFirst)placementMode(false);simulationStopped=false;stopPlaying();newWorker();runProject=structuredClone(project);engineRevision=revision;outcomes=[];selectedOutcome=-1;stepSession=false;batchRunning=true;workerBusy=true;
    renderOutcomes();updateRunButtons();$('empty-state').hidden=true;setStatus('Preparing solver…');
    worker.postMessage({type:'batch',request:requestId,config,seed:project.seed,count:project.outcomeCount});
  }catch(error){notify(error.message,true);}
}
function prepareStep(advance=false){
  simulationStopped=false;
  try{const config=checkedConfig();newWorker();runProject=structuredClone(project);engineRevision=revision;stepSession=true;workerBusy=true;pendingAdvance=advance;selectedOutcome=-1;renderOutcomes();updateRunButtons();worker.postMessage({type:'prepare',request:requestId,config,seed:project.seed});}
  catch(error){stopPlaying();notify(error.message,true);}
}
function advanceStep(){
  if(workerBusy)return;
  if(!stepSession||engineRevision!==revision||!['ready','running'].includes(currentResult?.status)){prepareStep(true);return;}
  workerBusy=true;updateRunButtons();worker.postMessage({type:'step',request:requestId});
}
function selectCell(cell){
  if(choosingGrowth){startGrowth(cell);return;}
  if(placingFirst){placeFirstCell(cell.x,cell.y,cell.z);return;}
  for(const axis of ['x','y','z'])$('colour-'+axis).value=cell[axis];
  colourMode(true);
  if(viewer.paintMode){colourCell();return;}
  selectedCell=cell;const chosen=currentResult.chosen[cell.index],variant=chosen>=0?currentResult.variants[chosen]:null;
  const module=variant?viewer.modules.get(variant.module):null;
  if(project.colourRules?.enabled)$('cell-tile').value=module?ruleColour(module):(project.colourPins.find(p=>p.x===cell.x&&p.y===cell.y&&p.z===cell.z)?.colour||'orange');
  $('cell-color').value=cellColor(project,displayProject.grid,cell.index,module);markPalette('cell-palette',$('cell-color').value);
  $('colour-status').textContent=`Cell (${cell.x}, ${cell.y}, ${cell.z}) · ${$('cell-color').value.toUpperCase()} · 100 × 100 × 100 mm`;
  $('cell-detail').textContent=`(${cell.x}, ${cell.y}, ${cell.z}) · ${module?module.name+' · '+variant.turn*90+'°':currentResult.remaining[cell.index]+' possible orientations'}`;
  $('cell-inspector').hidden=false; updateCellularInspector();
}
function addPin(x,y,z,module,turn=undefined){
  const pin={x,y,z,module},previous=project.pins;
  if(turn!==undefined)pin.turn=turn;
  project.pins=project.pins.filter(p=>p.x!==x||p.y!==y||p.z!==z);project.pins.push(pin);
  try{validateProject(project);}catch(error){project.pins=previous;notify(error.message,true);return;}
  renderRules();dirty();
}

function download(content,name,type='text/plain'){
  const url=typeof content==='string'&&content.startsWith('data:')?content:URL.createObjectURL(new Blob([content],{type}));
  const link=document.createElement('a');link.href=url;link.download=name;document.body.appendChild(link);link.click();link.remove();if(url.startsWith('blob:'))setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function openSelectiveExportDialog(){
  if(!currentResult){notify('Generate an outcome first.',true);return;}
  if(currentResult.status!=='solved'){notify('Finish the collapse before exporting.',true);return;}
  const dialog=$('selective-export-dialog');
  if(!dialog)return;

  // Populate module checkboxes
  const container=$('export-module-checkboxes');
  if(container){
    container.innerHTML='';
    const placedCounts=currentResult.stats?.counts||{};
    project.modules.forEach(m=>{
      const count=placedCounts[m.id]||0;
      if(count<=0&&m.kind==='void')return;
      const label=document.createElement('label');
      label.style.cssText='display:flex;align-items:center;gap:6px;font-size:11px;padding:5px 8px;border-radius:4px;background:#f3f7f3;cursor:pointer;border:1px solid #dcdfdc;';
      label.innerHTML=`
        <input type="checkbox" class="export-mod-chk" value="${escape(m.id)}" ${count>0?'checked':''} style="accent-color:var(--green);cursor:pointer;">
        <span style="width:12px;height:12px;border-radius:3px;background:${m.color};display:inline-block;border:1px solid rgba(0,0,0,0.15);"></span>
        <strong style="color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:110px;">${escape(m.name)}</strong>
        <span class="quiet" style="font-size:10px;margin-left:auto;font-weight:600;">${count} placed</span>
      `;
      container.appendChild(label);
    });
  }

  // Populate layer selector
  const layerSelect=$('export-single-layer-select');
  if(layerSelect){
    layerSelect.innerHTML='';
    for(let y=0;y<project.grid.ny;y++){
      const opt=document.createElement('option');
      opt.value=y;
      opt.textContent=`Story / Level ${y} (Y=${y})`;
      layerSelect.appendChild(opt);
    }
  }

  dialog.showModal();
}

function exportResult(format){
  $('export-options').hidden=true;$('export-open').setAttribute('aria-expanded','false');
  const name=currentResult?`WFC_Seed_${currentResult.seed}`:'WFC_Export';
  try{
    if(format==='single-module'){
      const mod=project.modules.find(m=>m.id===selectedModule)||project.modules[0];
      if(!mod)throw new Error('No module selected to export.');
      download(viewer.exportModuleOBJ(mod),`Module_${mod.name.replace(/\s+/g,'_')}.obj`);
      notify(`Exported single module "${mod.name}" as OBJ mesh.`);
      return;
    }
    if(!currentResult){notify('Generate an outcome first.',true);return;}
    if((format==='obj'||format==='single-obj'||format==='layout')&&engineRevision!==revision)throw new Error('Generate an outcome with your updated rules before exporting.');
    if(format==='closed-obj'){
      if(currentResult.status!=='solved')throw new Error('Finish the collapse before exporting.');
      download(viewer.exportOBJ({singleMesh:true,groupBy:'single',meshClosure:'closed'}),name+'_ClosedWatertight.obj');
      notify('Exported assembly as 100% closed watertight manifold OBJ (3D printing ready).');
      return;
    }
    if(format==='open-obj'){
      if(currentResult.status!=='solved')throw new Error('Finish the collapse before exporting.');
      download(viewer.exportOBJ({singleMesh:true,groupBy:'single',meshClosure:'open'}),name+'_OpenShell.obj');
      notify('Exported assembly as open shell mesh with open connection ports.');
      return;
    }
    if(format==='selective-modal'){
      openSelectiveExportDialog();
      return;
    }
    if(format==='module-grouped-obj'){
      if(currentResult.status!=='solved')throw new Error('Finish the collapse before exporting.');
      download(viewer.exportOBJ({groupBy:'module'}),name+'_SeparatedByModule.obj');
      notify('Exported assembly separated by module type (Rhino / Blender layers).');
      return;
    }
    if(format==='single-obj'){
      if(currentResult.status!=='solved')throw new Error('Finish the collapse before exporting the final mesh.');
      download(viewer.exportOBJ({singleMesh:true,groupBy:'single'}),name+'_SingleMesh.obj');
      notify('Exported entire assembly as a single merged mesh OBJ.');
    }
    else if(format==='obj'){
      if(currentResult.status!=='solved')throw new Error('Finish the collapse before exporting.');
      download(viewer.exportOBJ({singleMesh:false}),name+'_MultiObject.obj');
      notify('Exported assembly as multi-object OBJ.');
    }
    else if(format==='layout')download(JSON.stringify(finalLayout(currentResult,displayProject,project),null,2),name+'_Cells.json','application/json');
    else if(format==='png')download(viewer.capture(),name+'.png','image/png');
    else if(format==='csv'){
      const quote=value=>'"'+String(value).replace(/"/g,'""')+'"';
      let csv='Module,Count,Seed,Status\n';for(const [id,count]of Object.entries(currentResult.stats.counts))csv+=`${quote(viewer.modules.get(id)?.name||id)},${count},${currentResult.seed},${currentResult.status}\n`;
      download(csv,name+'.csv','text/csv');
    }
  }catch(error){notify(error.message,true);}
}

async function importFiles(files){
  const supported=[...files];if(!supported.length)return;
  stopWorker();let added=0;
  for(const file of supported){
    if(project.modules.length>=128){notify('The library supports up to 128 modules.',true);break;}
    try{setStatus(`Importing ${file.name}…`);const result=await importMesh(file);const module=makeCustomModule(file.name.replace(/\.[^.]+$/,''),result.geometry,result.sourceName);project.modules.push(module);selectedModule=module.id;added++;}
    catch(error){notify(`${file.name}: ${error.message}`,true);}
  }
  if(added){
    ensureFaceSocketMode();
    const cx=Math.floor(project.grid.nx/2), cy=0, cz=Math.floor(project.grid.nz/2);
    project.growthOrigin={x:cx,y:cy,z:cz};
    project.firstCell={x:cx,y:cy,z:cz,module:selectedModule,turn:0};
    viewer.syncModules(project.modules);
    renderLibrary();
    renderRules();
    dirty();
    generate();
    notify(`${added} mesh module${added===1?'':'s'} imported and placed in 3D grid. Exact proportions preserved.`);
  }else{
    renderLibrary();
    setStatus('Import stopped');
  }
  $('mesh-file').value='';
}

function allocateAndGrow(){
  const {nx,ny,nz}=project.grid;
  const x=Math.max(0,Math.min(nx-1,Number($('origin-x')?.value)||0));
  const y=Math.max(0,Math.min(ny-1,Number($('origin-y')?.value)||0));
  const z=Math.max(0,Math.min(nz-1,Number($('origin-z')?.value)||0));
  const modId=$('origin-module')?.value;
  const turn=Number($('origin-rotation')?.value)||0;
  
  project.growthOrigin={x,y,z};
  if(modId){
    project.firstCell={x,y,z,module:modId,turn};
    selectedModule=modId;
  } else {
    project.firstCell=null;
  }
  project.growFromPins=true;
  if($('grow-from-pins'))$('grow-from-pins').checked=true;
  validateProject(project);
  dirty();
  renderLibrary();
  renderRules();
  renderFirstCellSummary();
  showResult(placementPreview(project),project,`Origin at (${x}, ${y}, ${z}) · WFC start`);
  playSimulation();
  notify(`Allocated cell (${x}, ${y}, ${z}) as growth origin. WFC collapse started.`);
}


let sculptingEnvelope = false;
let sculptLayerIndex = 0;
let sculptCurrentAction = 'add';

let cellStudioInstance = null;
let csSelectedCell = { x: 0, y: 0, z: 0 };
let csCurrentFloor = 0;
let csBrushMode = 'add';
let csBrushSize = 1;
let csPinTurn = 0;

function initEnvelope(proj = project) {
  const { nx, ny, nz } = proj.grid;
  const allCells = [];
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) allCells.push(x + ',' + y + ',' + z);
  return { enabled: true, activeCells: allCells };
}

function renderEnvelopeControls() {
  const { nx, ny, nz } = project.grid, total = nx * ny * nz;
  const env = project.envelope;
  const activeCount = env?.enabled && Array.isArray(env.activeCells) ? env.activeCells.length : total;
  const isFull = !env?.enabled || activeCount === total;
  const badge = $('envelope-badge');
  if (badge) {
    badge.textContent = isFull ? 'Full Grid (100%)' : `Sculpted (${activeCount}/${total} cells · ${Math.round(activeCount / total * 100)}%)`;
    badge.style.background = isFull ? '#e2ece2' : '#ecfdf5';
    badge.style.color = isFull ? '#1e3a1e' : '#065f46';
  }
  const countEl = $('sculpt-count');
  if (countEl) {
    countEl.textContent = isFull ? `All ${total} cells active` : `${activeCount} / ${total} active cells (${Math.round(activeCount / total * 100)}%)`;
  }
  if ($('sculpt-layer-display')) $('sculpt-layer-display').textContent = sculptLayerIndex;
  if ($('sculpt-layer-max')) $('sculpt-layer-max').textContent = Math.max(0, ny - 1);
  if ($('btn-sculpt-mode')) $('btn-sculpt-mode').classList.toggle('active', sculptingEnvelope);

  // Update Studio Dialog header and footer stats if open
  const csHeader = $('cs-header-count');
  if (csHeader) {
    csHeader.textContent = isFull ? 'Full Grid (100%)' : `${activeCount} / ${total} active (${Math.round(activeCount / total * 100)}%)`;
  }
  const csFooter = $('cs-footer-stats');
  if (csFooter) {
    const pinCount = (project.pins || []).length;
    csFooter.textContent = `Grid: ${nx} × ${ny} × ${nz} · ${activeCount} active · ${total - activeCount} void · ${pinCount} pinned`;
  }
}

function toggleSculptMode(enabled) {
  if (enabled) {
    openCellStudio();
  } else {
    sculptingEnvelope = false;
    if ($('sculpt-hud')) $('sculpt-hud').hidden = true;
    viewer.setSculptMode(false, { envelope: project.envelope });
    renderEnvelopeControls();
  }
}

function handleSculptCell(cell) {
  if (!project.envelope || !project.envelope.enabled) {
    project.envelope = initEnvelope(project);
  }
  const key = cell.x + ',' + cell.y + ',' + cell.z;
  const set = new Set(project.envelope.activeCells);
  if (sculptCurrentAction === 'add') set.add(key);
  else if (sculptCurrentAction === 'erase') set.delete(key);
  else if (sculptCurrentAction === 'toggle') { if (set.has(key)) set.delete(key); else set.add(key); }
  project.envelope.activeCells = [...set];
  viewer.updateEnvelopeVisuals(project.envelope, project.grid);
  renderEnvelopeControls();
  dirty();
}

function applyEnvelopePreset(type) {
  const { nx, ny, nz } = project.grid;
  let activeCells = [];
  const midX = Math.floor(nx / 2), midZ = Math.floor(nz / 2);

  if (type === 'full') {
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) activeCells.push(x + ',' + y + ',' + z);
    project.envelope = { enabled: false, activeCells };
  } else if (type === 'empty') {
    project.envelope = { enabled: true, activeCells: [] };
  } else if (type === 'l_shape') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (x < Math.ceil(nx * 0.55) || z < Math.ceil(nz * 0.55)) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'u_shape') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (x < Math.ceil(nx * 0.35) || x >= Math.floor(nx * 0.65) || z < Math.ceil(nz * 0.4)) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'h_shape') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (x < Math.ceil(nx * 0.35) || x >= Math.floor(nx * 0.65) || (z >= Math.floor(nz * 0.38) && z < Math.ceil(nz * 0.62))) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'atrium') {
    const minX = Math.floor(nx * 0.25), maxX = Math.ceil(nx * 0.75);
    const minZ = Math.floor(nz * 0.25), maxZ = Math.ceil(nz * 0.75);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (!(x >= minX && x < maxX && z >= minZ && z < maxZ)) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'cross') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (Math.abs(x - midX) <= 1 || Math.abs(z - midZ) <= 1) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 't_shape') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (z < Math.ceil(nz * 0.35) || Math.abs(x - midX) <= 1) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'stepped') {
    for (let y = 0; y < ny; y++) {
      const margin = Math.min(Math.floor(nx / 2) - 1, Math.floor(nz / 2) - 1, y);
      for (let x = margin; x < nx - margin; x++) for (let z = margin; z < nz - margin; z++) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'tower') {
    const radX = Math.max(1, Math.floor(nx * 0.25)), radZ = Math.max(1, Math.floor(nz * 0.25));
    for (let y = 0; y < ny; y++) for (let x = midX - radX; x <= midX + radX; x++) for (let z = midZ - radZ; z <= midZ + radZ; z++) {
      if (x >= 0 && x < nx && z >= 0 && z < nz) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'twin_towers') {
    const tWidth = Math.max(1, Math.floor(nx * 0.28));
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        for (let z = 0; z < nz; z++) {
          const isLeft = x < tWidth;
          const isRight = x >= nx - tWidth;
          const isBridge = y === ny - 1 && z >= Math.floor(nz * 0.3) && z < Math.ceil(nz * 0.7);
          if (isLeft || isRight || isBridge) activeCells.push(x + ',' + y + ',' + z);
        }
      }
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'checkerboard') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if ((x + y + z) % 2 === 0) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'wedge') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (y <= Math.floor((nx - 1 - x) / nx * ny)) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'perimeter') {
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) for (let z = 0; z < nz; z++) {
      if (x === 0 || x === nx - 1 || z === 0 || z === nz - 1) activeCells.push(x + ',' + y + ',' + z);
    }
    project.envelope = { enabled: true, activeCells };
  }

  if (cellStudioInstance) {
    cellStudioInstance.update(project, csCurrentFloor);
  }
  viewer.updateEnvelopeVisuals(project.envelope, project.grid);
  renderFloorMatrix();
  renderEnvelopeControls();
  dirty();
  notify(`Applied ${type.replace('_', ' ')} preset.`);
}

function applyEnvelopeOperation(op) {
  if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
  const { nx, ny, nz } = project.grid;
  const currentSet = new Set(project.envelope.activeCells);
  let nextSet = new Set();

  if (op === 'mirror_x') {
    currentSet.forEach(k => {
      const [x, y, z] = k.split(',').map(Number);
      nextSet.add(k);
      nextSet.add((nx - 1 - x) + ',' + y + ',' + z);
    });
  } else if (op === 'mirror_z') {
    currentSet.forEach(k => {
      const [x, y, z] = k.split(',').map(Number);
      nextSet.add(k);
      nextSet.add(x + ',' + y + ',' + (nz - 1 - z));
    });
  } else if (op === 'invert') {
    for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) for (let z = 0; z < nz; z++) {
      const k = x + ',' + y + ',' + z;
      if (!currentSet.has(k)) nextSet.add(k);
    }
  } else if (op === 'extrude_up') {
    currentSet.forEach(k => nextSet.add(k));
    for (let x = 0; x < nx; x++) {
      for (let z = 0; z < nz; z++) {
        if (currentSet.has(x + ',' + csCurrentFloor + ',' + z) && csCurrentFloor + 1 < ny) {
          nextSet.add(x + ',' + (csCurrentFloor + 1) + ',' + z);
        }
      }
    }
  } else if (op === 'expand') {
    currentSet.forEach(k => {
      const [x, y, z] = k.split(',').map(Number);
      nextSet.add(k);
      for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        const ax = x + dx, ay = y + dy, az = z + dz;
        if (ax >= 0 && ax < nx && ay >= 0 && ay < ny && az >= 0 && az < nz) {
          nextSet.add(ax + ',' + ay + ',' + az);
        }
      }
    });
  } else if (op === 'shrink') {
    currentSet.forEach(k => {
      const [x, y, z] = k.split(',').map(Number);
      let neighbors = 0;
      for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        const ax = x + dx, ay = y + dy, az = z + dz;
        if (ax >= 0 && ax < nx && ay >= 0 && ay < ny && az >= 0 && az < nz && currentSet.has(ax + ',' + ay + ',' + az)) {
          neighbors++;
        }
      }
      if (neighbors >= 4) nextSet.add(k);
    });
  }

  project.envelope.activeCells = [...nextSet];
  if (cellStudioInstance) cellStudioInstance.update(project, csCurrentFloor);
  viewer.updateEnvelopeVisuals(project.envelope, project.grid);
  renderFloorMatrix();
  renderEnvelopeControls();
  dirty();
  notify(`Operation: ${op.replace('_', ' ')} applied.`);
}

function setSculptLayer(layer) {
  const { ny } = project.grid;
  sculptLayerIndex = Math.max(0, Math.min(ny - 1, layer));
  csCurrentFloor = sculptLayerIndex;
  viewer.sculptLayer = sculptLayerIndex;
  viewer.updateSculptGuide();
  if (cellStudioInstance) {
    cellStudioInstance.activeLayer = csCurrentFloor;
    cellStudioInstance.update(project, csCurrentFloor);
  }
  if ($('cs-floor-display')) $('cs-floor-display').textContent = csCurrentFloor;
  renderFloorMatrix();
  renderEnvelopeControls();
}

function fillSculptLayer(layer, fill = true) {
  if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
  const { nx, nz } = project.grid;
  const set = new Set(project.envelope.activeCells);
  for (let x = 0; x < nx; x++) {
    for (let z = 0; z < nz; z++) {
      const key = x + ',' + layer + ',' + z;
      if (fill) set.add(key); else set.delete(key);
    }
  }
  project.envelope.activeCells = [...set];
  if (cellStudioInstance) cellStudioInstance.update(project, csCurrentFloor);
  viewer.updateEnvelopeVisuals(project.envelope, project.grid);
  renderFloorMatrix();
  renderEnvelopeControls();
  dirty();
}

function copyCurrentFloorToAll() {
  if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
  const { nx, ny, nz } = project.grid;
  const set = new Set();
  const floorSet = new Set();
  project.envelope.activeCells.forEach(k => {
    const [x, y, z] = k.split(',').map(Number);
    if (y === csCurrentFloor) floorSet.add(x + ',' + z);
  });
  for (let y = 0; y < ny; y++) {
    floorSet.forEach(xz => set.add(xz.split(',')[0] + ',' + y + ',' + xz.split(',')[1]));
  }
  project.envelope.activeCells = [...set];
  if (cellStudioInstance) cellStudioInstance.update(project, csCurrentFloor);
  viewer.updateEnvelopeVisuals(project.envelope, project.grid);
  renderFloorMatrix();
  renderEnvelopeControls();
  dirty();
  notify('Copied floor layout to all layers.');
}

function renderFloorMatrix() {
  const container = $('cs-floor-matrix-container');
  if (!container || !project.grid) return;
  const { nx, nz } = project.grid;
  const env = project.envelope;
  const activeSet = env?.enabled && Array.isArray(env.activeCells) ? new Set(env.activeCells) : null;
  const pinMap = new Map((project.pins || []).filter(p => p.y === csCurrentFloor).map(p => [p.x + ',' + p.z, p]));

  let html = `<div class="cs-matrix-grid" style="grid-template-columns: repeat(${nx}, 22px);">`;
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const key = x + ',' + csCurrentFloor + ',' + z;
      const isActive = !activeSet || activeSet.has(key);
      const isPinned = pinMap.has(x + ',' + z);
      const isSelected = csSelectedCell.x === x && csSelectedCell.y === csCurrentFloor && csSelectedCell.z === z;
      const cls = ['cs-matrix-cell', isActive ? 'active' : 'inactive', isPinned ? 'pinned' : '', isSelected ? 'selected' : ''].filter(Boolean).join(' ');
      const label = isPinned ? '📌' : '';
      html += `<div class="${cls}" data-cs-cell="${x},${csCurrentFloor},${z}" title="Cell (${x}, ${csCurrentFloor}, ${z}) ${isActive ? 'Active' : 'Void'}">${label}</div>`;
    }
  }
  html += '</div>';
  container.innerHTML = html;
}

function updateCellStudioInspector(x, y, z) {
  csSelectedCell = { x, y, z };
  if ($('cs-cell-coord-badge')) $('cs-cell-coord-badge').textContent = `(${x}, ${y}, ${z})`;
  const env = project.envelope;
  const activeSet = env?.enabled && Array.isArray(env.activeCells) ? new Set(env.activeCells) : null;
  const isActive = !activeSet || activeSet.has(x + ',' + y + ',' + z);

  const toggleBtn = $('cs-cell-toggle-active');
  if (toggleBtn) {
    toggleBtn.textContent = isActive ? 'Set as Carved Void (−)' : 'Set as Active Cell (+)';
    toggleBtn.style.background = isActive ? '#ef4444' : '#10b981';
    toggleBtn.style.borderColor = isActive ? '#dc2626' : '#059669';
  }

  const existingPin = (project.pins || []).find(p => p.x === x && p.y === y && p.z === z);
  if ($('cs-cell-pin-module')) {
    if (existingPin) $('cs-cell-pin-module').value = existingPin.module;
  }
  if ($('cs-cell-remove-pin')) $('cs-cell-remove-pin').disabled = !existingPin;
  renderFloorMatrix();
}

function handleStudioCellClick(cell, mode, size = 1) {
  if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
  const { nx, ny, nz } = project.grid;
  const set = new Set(project.envelope.activeCells);

  for (let dx = 0; dx < size; dx++) {
    for (let dz = 0; dz < size; dz++) {
      const cx = cell.x + dx, cy = cell.y, cz = cell.z + dz;
      if (cx >= 0 && cx < nx && cy >= 0 && cy < ny && cz >= 0 && cz < nz) {
        const key = cx + ',' + cy + ',' + cz;
        if (mode === 'add') set.add(key);
        else if (mode === 'erase') set.delete(key);
        else if (mode === 'toggle') { if (set.has(key)) set.delete(key); else set.add(key); }
        else if (mode === 'pin') {
          set.add(key);
          const modId = $('cs-cell-pin-module')?.value || selectedModule;
          addPin(cx, cy, cz, modId, csPinTurn);
        }
      }
    }
  }

  project.envelope.activeCells = [...set];
  updateCellStudioInspector(cell.x, cell.y, cell.z);
  if (cellStudioInstance) cellStudioInstance.update(project, csCurrentFloor);
  viewer.updateEnvelopeVisuals(project.envelope, project.grid);
  renderEnvelopeControls();
  dirty();
}

function openCellStudio() {
  const dialog = $('cell-studio-dialog');
  if (!dialog) return;

  if (!project.envelope || !project.envelope.enabled) {
    project.envelope = initEnvelope(project);
  }

  dialog.showModal();

  const canvasContainer = $('cell-studio-canvas');
  if (!cellStudioInstance && canvasContainer) {
    cellStudioInstance = new CellStudio(
      canvasContainer,
      (cell, mode, size) => handleStudioCellClick(cell, csBrushMode, csBrushSize),
      hoverCell => {
        const badge = $('cs-hover-badge');
        const text = $('cs-hover-coord');
        if (badge && text) {
          if (hoverCell) {
            badge.style.display = 'block';
            text.textContent = `Cell (${hoverCell.x}, ${hoverCell.y}, ${hoverCell.z})`;
          } else {
            badge.style.display = 'none';
          }
        }
      }
    );
  }

  // Populate pin module dropdown
  const pinSel = $('cs-cell-pin-module');
  if (pinSel) {
    pinSel.innerHTML = project.modules.map(m => `<option value="${escape(m.id)}">${escape(m.name)}</option>`).join('');
    pinSel.value = selectedModule || project.modules[0]?.id || '';
  }

  csCurrentFloor = sculptLayerIndex || 0;
  if ($('cs-floor-display')) $('cs-floor-display').textContent = csCurrentFloor;

  if (cellStudioInstance) {
    cellStudioInstance.brushMode = csBrushMode;
    cellStudioInstance.brushSize = csBrushSize;
    cellStudioInstance.activeLayer = csCurrentFloor;
    cellStudioInstance.resize();
    cellStudioInstance.update(project, csCurrentFloor);
    cellStudioInstance.fitView();
  }
  requestAnimationFrame(() => {
    if (cellStudioInstance) {
      cellStudioInstance.resize();
      cellStudioInstance.fitView();
    }
  });
  setTimeout(() => {
    if (cellStudioInstance) cellStudioInstance.resize();
  }, 80);

  renderFloorMatrix();
  updateCellStudioInspector(csSelectedCell.x, csCurrentFloor, csSelectedCell.z);
  renderEnvelopeControls();
}


// ==========================================
// CELLULAR SPACE & INDIVIDUAL CELL ACTIONS
// ==========================================
const cellularState = {
  activeSystem: 'orthogonal', // 'orthogonal', 'voronoi_3d', 'voronoi_column', 'triangulated', 'hexagonal'
  seedCount: 24,
  distribution: 'jittered_grid',
  lloydIterations: 2,
  renderMode: 'solid', // 'solid', 'lattice', 'perforated'
  gap: 0.03,
  strutRadius: 0.08,
  holeRatio: 0.55,
  selectedCellId: null,
  cells: [],
  cellProbabilities: new Map(), // id -> number 0..100
  cellRoles: new Map(),         // id -> 'active' | 'void' | 'pinned'
  cellPins: new Map(),          // id -> { module, turn }
  cellColors: new Map()         // id -> hex
};

function getCellularBounds() {
  const g = project.grid;
  const s = g.size || 0.1;
  return {
    min: [-g.nx * s / 2, 0, -g.nz * s / 2],
    max: [g.nx * s / 2, g.ny * s, g.nz * s / 2]
  };
}

function getCellularCellColor(cellId) {
  // If selected: golden amber
  if (cellularState.selectedCellId === cellId) {
    return new THREE.Color(0xf59e0b);
  }

  // If neighbor of selected: cyan
  if (cellularState.selectedCellId !== null) {
    const sel = cellularState.cells.find(c => c.id === cellularState.selectedCellId);
    if (sel && sel.neighbors && sel.neighbors.includes(cellId)) {
      return new THREE.Color(0x06b6d4);
    }
  }

  // Custom cell color
  if (cellularState.cellColors.has(cellId)) {
    return new THREE.Color(cellularState.cellColors.get(cellId));
  }

  // Role: void -> dark gray translucent
  const role = cellularState.cellRoles.get(cellId) || 'active';
  if (role === 'void') {
    return new THREE.Color(0x94a3b8);
  }
  if (role === 'pinned') {
    return new THREE.Color(0x8b5cf6); // Purple for pinned
  }

  // Biomimetic palette by ID
  const pal = [0x0d9488, 0x059669, 0x10b981, 0x14b8a6, 0x047857, 0x0f766e, 0x2dd4bf, 0x0284c7];
  return new THREE.Color(pal[cellId % pal.length]);
}

function generateCellularLattice() {
  if (cellularState.activeSystem === 'orthogonal') {
    if (viewer) {
      viewer.clearCellularMesh();
      viewer.group.visible = true;
      viewer.gridGroup.visible = true;
    }
    return;
  }

  if (viewer) {
    viewer.group.visible = false;
  }

  const bounds = getCellularBounds();

  if (cellularState.activeSystem === 'voronoi_3d') {
    const rawSeeds = generateSeeds(cellularState.seedCount, bounds, cellularState.distribution);
    let cells = generate3DVoronoiCells(rawSeeds, bounds);
    for (let i = 0; i < cellularState.lloydIterations; i++) {
      cells = relaxVoronoiCells(cells, bounds, 0.55);
    }
    cellularState.cells = cells;
  } else if (cellularState.activeSystem === 'voronoi_column') {
    cellularState.cells = generateExtrudedVoronoiColumns(cellularState.seedCount, bounds, 0.5);
  } else if (cellularState.activeSystem === 'triangulated') {
    const nx = Math.max(2, Math.round(Math.cbrt(cellularState.seedCount)));
    const ny = Math.max(2, Math.round(Math.cbrt(cellularState.seedCount)));
    const nz = Math.max(2, Math.round(cellularState.seedCount / (nx * ny * 2)));
    cellularState.cells = generateTriangulatedCells(nx, ny, nz, bounds);
  } else if (cellularState.activeSystem === 'hexagonal') {
    const rings = Math.max(1, Math.round(Math.sqrt(cellularState.seedCount / 7)));
    const r = (bounds.max[0] - bounds.min[0]) / (rings * 3.5);
    cellularState.cells = generateHexagonalCells(r, rings, bounds.max[1] - bounds.min[1], bounds);
  }

  rebuildCellularMesh();
  updateCellularInspector();
}

function rebuildCellularMesh() {
  if (!viewer || cellularState.activeSystem === 'orthogonal') return;

  const activeCells = cellularState.cells.filter(c => c.active && (cellularState.cellRoles.get(c.id) !== 'void'));

  let meshData = null;
  if (cellularState.renderMode === 'lattice') {
    meshData = buildHollowLatticeMeshData(activeCells.length ? activeCells : cellularState.cells, cellularState.strutRadius);
  } else if (cellularState.renderMode === 'perforated') {
    meshData = buildPerforatedMeshData(activeCells.length ? activeCells : cellularState.cells, cellularState.holeRatio, cellularState.gap);
  } else {
    meshData = buildSolidMeshData(cellularState.cells, cellularState.gap);
  }

  viewer.setCellularMesh(meshData, getCellularCellColor);
}

function handleSelectCellular(cellId) {
  cellularState.selectedCellId = cellId;
  rebuildCellularMesh();
  updateCellularInspector();
  setTab('cells');
}

function updateCellularInspector() {
  const emptyCard = $('cell-action-empty');
  const contentCard = $('cell-action-content');
  const badgeId = $('badge-selected-cell-id');
  if (!emptyCard || !contentCard) return;

  // Populate module dropdown
  const modSelect = $('act-cell-module');
  if (modSelect && project.modules) {
    modSelect.innerHTML = project.modules.map(m => `<option value="${m.id}">${escape(m.name)}</option>`).join('');
  }

  if (cellularState.selectedCellId === null) {
    // If orthogonal cell is selected, show that
    if (selectedCell) {
      emptyCard.style.display = 'none';
      contentCard.style.display = 'block';
      if (badgeId) badgeId.textContent = `Cell (${selectedCell.x},${selectedCell.y},${selectedCell.z})`;
      $('act-cell-title').textContent = `Orthogonal Cell (${selectedCell.x}, ${selectedCell.y}, ${selectedCell.z})`;
      $('act-cell-type-badge').textContent = '100mm Voxel';
      const cellKeyStr = `${selectedCell.x},${selectedCell.y},${selectedCell.z}`;
      const curStyle = project.cellStyles?.[cellKeyStr] || project.globalCellStyle || 'wireframe';
      if ($('act-cell-box-style')) $('act-cell-box-style').value = curStyle;
      const s = project.grid.size || 0.1;
      const vol = (s * s * s * 1000000).toFixed(0);
      $('act-cell-vol').textContent = `${vol} cm³`;
      $('act-cell-pos').textContent = `(${(selectedCell.x * s).toFixed(2)}, ${(selectedCell.y * s).toFixed(2)}, ${(selectedCell.z * s).toFixed(2)})`;

      // Active role
      const isVoid = project.envelope?.enabled && !project.envelope.activeCells.includes(`${selectedCell.x},${selectedCell.y},${selectedCell.z}`);
      const pin = project.pins?.find(p => p.x === selectedCell.x && p.y === selectedCell.y && p.z === selectedCell.z);
      $('act-cell-role').value = pin ? 'pinned' : isVoid ? 'void' : 'active';
      $('act-cell-pin-fields').style.display = pin ? 'block' : 'none';
      if (pin && modSelect) {
        modSelect.value = pin.module;
        $('act-cell-rotation').value = pin.turn !== undefined ? String(pin.turn) : '0';
      }
      $('act-cell-neighbors').innerHTML = `
        <span class="pill">X±1</span> <span class="pill">Y±1</span> <span class="pill">Z±1</span>
      `;
      return;
    }

    emptyCard.style.display = 'block';
    contentCard.style.display = 'none';
    if (badgeId) badgeId.textContent = 'Click 3D Cell';
    return;
  }

  const cell = cellularState.cells.find(c => c.id === cellularState.selectedCellId);
  if (!cell) {
    cellularState.selectedCellId = null;
    updateCellularInspector();
    return;
  }

  emptyCard.style.display = 'none';
  contentCard.style.display = 'block';
  if (badgeId) badgeId.textContent = `Cell #${cell.id}`;
  $('act-cell-title').textContent = `Cell #${cell.id}`;
  $('act-cell-type-badge').textContent = cell.type || 'Voronoi';
  $('act-cell-vol').textContent = `${cell.volume.toFixed(2)} m³`;
  const c = cell.centroid || [0, 0, 0];
  $('act-cell-pos').textContent = `(${c[0].toFixed(2)}, ${c[1].toFixed(2)}, ${c[2].toFixed(2)})`;

  // Role
  const role = cellularState.cellRoles.get(cell.id) || (cell.active ? 'active' : 'void');
  $('act-cell-role').value = role;
  $('act-cell-pin-fields').style.display = role === 'pinned' ? 'block' : 'none';

  // Probability
  const prob = cellularState.cellProbabilities.has(cell.id) ? cellularState.cellProbabilities.get(cell.id) : 50;
  $('act-cell-prob').value = prob;
  $('val-act-prob').textContent = `${prob}%`;

  // Color
  if (cellularState.cellColors.has(cell.id)) {
    $('act-cell-color').value = cellularState.cellColors.get(cell.id);
  }

  // Neighbors
  if (cell.neighbors && cell.neighbors.length > 0) {
    $('act-cell-neighbors').innerHTML = cell.neighbors.map(nId =>
      `<button type="button" class="pill" data-nav-cell="${nId}" style="cursor:pointer;background:#f1f5f9;border:1px solid #cbd5e1;padding:2px 6px;border-radius:10px;font-size:10px;">#${nId}</button>`
    ).join(' ');
    $('act-cell-neighbors').querySelectorAll('[data-nav-cell]').forEach(btn => {
      btn.addEventListener('click', () => {
        handleSelectCellular(Number(btn.dataset.navCell));
      });
    });
  } else {
    $('act-cell-neighbors').innerHTML = '<span class="quiet">None</span>';
  }
}

function bindCellularStudio() {
  // Cell Box Scope & Global Style
  $('cell-box-scope')?.addEventListener('change', (e) => {
    project.cellBoxScope = e.target.value;
    viewer.appearance = project;
    viewer.refreshColors();
    notify(`Cell Box Envelopes: ${e.target.options[e.target.selectedIndex].text}`);
  });

  $('cell-box-global-style')?.addEventListener('change', (e) => {
    project.globalCellStyle = e.target.value;
    viewer.appearance = project;
    viewer.refreshColors();
    notify(`Global Cell Geometry: ${e.target.value.toUpperCase()}`);
  });

  // Individual Cell Box Style (Wireframe, Triangulated X-Brace, Space Truss)
  $('act-cell-box-style')?.addEventListener('change', (e) => {
    const style = e.target.value;
    if (selectedCell) {
      project.cellStyles = project.cellStyles || {};
      const key = `${selectedCell.x},${selectedCell.y},${selectedCell.z}`;
      project.cellStyles[key] = style;
      // Ensure cell is in cellColors or colourPins so its box is drawn
      if (!project.cellColors?.[key] && (!project.colourPins || !project.colourPins.find(p=>p.x===selectedCell.x&&p.y===selectedCell.y&&p.z===selectedCell.z))) {
        project.cellColors = project.cellColors || {};
        project.cellColors[key] = '#F8B878'; // Orange default
      }
      viewer.appearance = project;
      viewer.refreshColors();
      notify(`Cell (${selectedCell.x},${selectedCell.y},${selectedCell.z}) is now ${style.toUpperCase()}`);
      return;
    }
    if (cellularState.selectedCellId !== null) {
      notify(`Cell #${cellularState.selectedCellId} style set to ${style}`);
    }
  });

  // 1. System selector
  $('cell-lattice-system')?.addEventListener('change', (e) => {
    cellularState.activeSystem = e.target.value;
    const isOrtho = cellularState.activeSystem === 'orthogonal';
    $('cellular-gen-controls').style.display = isOrtho ? 'none' : 'block';
    generateCellularLattice();
  });

  // 2. Count, pattern, relaxation
  $('cell-sys-count')?.addEventListener('input', (e) => {
    cellularState.seedCount = Math.max(4, Number(e.target.value) || 24);
  });
  $('cell-sys-count')?.addEventListener('change', generateCellularLattice);

  $('cell-sys-pattern')?.addEventListener('change', (e) => {
    cellularState.distribution = e.target.value;
    generateCellularLattice();
  });

  $('cell-sys-lloyd')?.addEventListener('input', (e) => {
    cellularState.lloydIterations = Number(e.target.value) || 0;
  });
  $('cell-sys-lloyd')?.addEventListener('change', generateCellularLattice);

  $('btn-cell-sys-relax')?.addEventListener('click', () => {
    if (!cellularState.cells.length) return;
    const bounds = getCellularBounds();
    cellularState.cells = relaxVoronoiCells(cellularState.cells, bounds, 0.55);
    rebuildCellularMesh();
    updateCellularInspector();
    notify('Relaxed cells 1 step towards centroids');
  });

  $('btn-re-generate-cells')?.addEventListener('click', generateCellularLattice);

  // 3. Render mode (solid vs lattice vs perforated)
  $('cell-sys-render-mode')?.addEventListener('change', (e) => {
    cellularState.renderMode = e.target.value;
    $('cell-group-gap').style.display = cellularState.renderMode === 'solid' ? 'block' : 'none';
    $('cell-group-strut').style.display = cellularState.renderMode === 'lattice' ? 'block' : 'none';
    $('cell-group-hole').style.display = cellularState.renderMode === 'perforated' ? 'block' : 'none';
    rebuildCellularMesh();
  });

  $('cell-sys-gap')?.addEventListener('input', (e) => {
    cellularState.gap = Number(e.target.value) / 100;
    $('val-cell-gap').textContent = `${e.target.value}%`;
    rebuildCellularMesh();
  });

  $('cell-sys-strut')?.addEventListener('input', (e) => {
    cellularState.strutRadius = Number(e.target.value) / 100;
    $('val-cell-strut').textContent = `${(cellularState.strutRadius).toFixed(2)}m`;
    rebuildCellularMesh();
  });

  $('cell-sys-hole')?.addEventListener('input', (e) => {
    cellularState.holeRatio = Number(e.target.value) / 100;
    $('val-cell-hole').textContent = `${e.target.value}%`;
    rebuildCellularMesh();
  });

  // 4. Individual Cell Role & Actions
  $('act-cell-role')?.addEventListener('change', (e) => {
    const role = e.target.value;
    $('act-cell-pin-fields').style.display = role === 'pinned' ? 'block' : 'none';

    if (cellularState.activeSystem === 'orthogonal' && selectedCell) {
      if (role === 'void') {
        if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
        project.envelope.activeCells = project.envelope.activeCells.filter(k => k !== `${selectedCell.x},${selectedCell.y},${selectedCell.z}`);
        project.pins = (project.pins || []).filter(p => !(p.x === selectedCell.x && p.y === selectedCell.y && p.z === selectedCell.z));
      } else if (role === 'active') {
        if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
        project.envelope.activeCells = [...new Set([...project.envelope.activeCells, `${selectedCell.x},${selectedCell.y},${selectedCell.z}`])];
        project.pins = (project.pins || []).filter(p => !(p.x === selectedCell.x && p.y === selectedCell.y && p.z === selectedCell.z));
      }
      dirty();
      generate();
      return;
    }

    if (cellularState.selectedCellId !== null) {
      cellularState.cellRoles.set(cellularState.selectedCellId, role);
      const cell = cellularState.cells.find(c => c.id === cellularState.selectedCellId);
      if (cell) cell.active = role !== 'void';
      rebuildCellularMesh();
      notify(`Set Cell #${cellularState.selectedCellId} to ${role.toUpperCase()}`);
    }
  });

  // Pin Module to Cell
  $('act-cell-module')?.addEventListener('change', applyCellPin);
  $('act-cell-rotation')?.addEventListener('change', applyCellPin);

  function applyCellPin() {
    const modId = $('act-cell-module')?.value;
    const turn = Number($('act-cell-rotation')?.value) || 0;
    if (!modId) return;

    if (cellularState.activeSystem === 'orthogonal' && selectedCell) {
      addPin(selectedCell.x, selectedCell.y, selectedCell.z, modId, turn);
      notify(`Pinned ${modId} at (${selectedCell.x}, ${selectedCell.y}, ${selectedCell.z})`);
      return;
    }

    if (cellularState.selectedCellId !== null) {
      cellularState.cellRoles.set(cellularState.selectedCellId, 'pinned');
      cellularState.cellPins.set(cellularState.selectedCellId, { module: modId, turn });
      rebuildCellularMesh();
      notify(`Pinned ${modId} to Cell #${cellularState.selectedCellId}`);
    }
  }

  // Probability Slider & 50% Button
  $('act-cell-prob')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    $('val-act-prob').textContent = `${val}%`;
    if (cellularState.selectedCellId !== null) {
      cellularState.cellProbabilities.set(cellularState.selectedCellId, val);
    }
  });

  $('btn-act-set-50')?.addEventListener('click', () => {
    $('act-cell-prob').value = 50;
    $('val-act-prob').textContent = '50%';
    if (cellularState.selectedCellId !== null) {
      cellularState.cellProbabilities.set(cellularState.selectedCellId, 50);
      notify(`Set Cell #${cellularState.selectedCellId} probability to 50%`);
    } else {
      notify('Set probability to 50%');
    }
  });

  // Color Apply
  $('btn-act-apply-color')?.addEventListener('click', () => {
    const col = $('act-cell-color')?.value || '#10b981';
    if (cellularState.activeSystem === 'orthogonal' && selectedCell) {
      $('cell-color').value = col;
      colourCell();
      return;
    }
    if (cellularState.selectedCellId !== null) {
      cellularState.cellColors.set(cellularState.selectedCellId, col);
      rebuildCellularMesh();
      notify(`Applied color ${col} to Cell #${cellularState.selectedCellId}`);
    }
  });

  $('btn-act-clear-color')?.addEventListener('click', () => {
    if (cellularState.selectedCellId !== null) {
      cellularState.cellColors.delete(cellularState.selectedCellId);
      rebuildCellularMesh();
      notify(`Reset color on Cell #${cellularState.selectedCellId}`);
    }
  });

  // Grow from this Cell
  $('btn-act-grow')?.addEventListener('click', () => {
    if (cellularState.activeSystem === 'orthogonal' && selectedCell) {
      startGrowth(selectedCell);
      return;
    }
    if (cellularState.selectedCellId !== null) {
      notify(`WFC growth frontier seeded from Cell #${cellularState.selectedCellId}`);
    }
  });

  // Toggle Void
  $('btn-act-toggle-void')?.addEventListener('click', () => {
    if (cellularState.activeSystem === 'orthogonal' && selectedCell) {
      if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
      const key = `${selectedCell.x},${selectedCell.y},${selectedCell.z}`;
      if (project.envelope.activeCells.includes(key)) {
        project.envelope.activeCells = project.envelope.activeCells.filter(k => k !== key);
      } else {
        project.envelope.activeCells.push(key);
      }
      dirty();
      generate();
      updateCellularInspector();
      return;
    }

    if (cellularState.selectedCellId !== null) {
      const curRole = cellularState.cellRoles.get(cellularState.selectedCellId) || 'active';
      const newRole = curRole === 'void' ? 'active' : 'void';
      cellularState.cellRoles.set(cellularState.selectedCellId, newRole);
      const cell = cellularState.cells.find(c => c.id === cellularState.selectedCellId);
      if (cell) cell.active = newRole !== 'void';
      rebuildCellularMesh();
      updateCellularInspector();
      notify(`Cell #${cellularState.selectedCellId} is now ${newRole.toUpperCase()}`);
    }
  });

  // Batch 50% probability across all modules / cells
  $('btn-batch-50-prob')?.addEventListener('click', () => {
    if (project.modules) {
      for (const m of project.modules) {
        m.weight = 50;
      }
      renderSettings();
      renderModules();
      dirty();
    }
    if (cellularState.cells) {
      for (const c of cellularState.cells) {
        cellularState.cellProbabilities.set(c.id, 50);
      }
    }
    $('act-cell-prob').value = 50;
    $('val-act-prob').textContent = '50%';
    notify('Balanced all modules and individual cells to 50% probability factor');
  });

  $('btn-batch-open-sculpt')?.addEventListener('click', () => {
    openCellStudio();
  });

  $('btn-batch-reset-active')?.addEventListener('click', () => {
    applyEnvelopePreset('full');
    if (cellularState.cells) {
      for (const c of cellularState.cells) {
        c.active = true;
        cellularState.cellRoles.set(c.id, 'active');
      }
      rebuildCellularMesh();
    }
    notify('Reset all cells to 100% active envelope');
  });

  // Cellular Exports
  $('btn-cell-export-single')?.addEventListener('click', () => {
    if (cellularState.activeSystem === 'orthogonal') {
      $('export-final')?.click();
      return;
    }
    if (!cellularState.cells.length) {
      notify('Generate cells first', true);
      return;
    }
    const objText = exportCellsToOBJ(cellularState.cells, {
      singleMesh: true,
      mode: cellularState.renderMode,
      gap: cellularState.gap,
      strutThickness: cellularState.strutRadius,
      holeRatio: cellularState.holeRatio
    });
    download(objText, `cellular_merged_${cellularState.activeSystem}.obj`);
  });

  $('btn-cell-export-sep')?.addEventListener('click', () => {
    if (cellularState.activeSystem === 'orthogonal') {
      openSelectiveExportDialog();
      return;
    }
    if (!cellularState.cells.length) {
      notify('Generate cells first', true);
      return;
    }
    const objText = exportCellsToOBJ(cellularState.cells, {
      singleMesh: false,
      mode: cellularState.renderMode,
      gap: cellularState.gap,
      strutThickness: cellularState.strutRadius,
      holeRatio: cellularState.holeRatio
    });
    download(objText, `cellular_separated_by_cells_${cellularState.activeSystem}.obj`);
  });

  $('btn-cell-export-graph')?.addEventListener('click', () => {
    if (!cellularState.cells.length) {
      notify('Generate cells first', true);
      return;
    }
    const jsonText = exportCellGraphJSON(cellularState.cells);
    download(jsonText, `cellular_graph_topology_${cellularState.activeSystem}.json`, 'application/json');
  });
}


function loadStagePreset(stage) {
  const newProj = defaultConnectedProject(stage);
  project = newProj;
  dirty();
  renderSettings();
  renderLibrary();
  renderRules();
  viewer.configure(project);
  viewer.setAppearance(project);
  showResult(placementPreview(project), project, 'Stage: ' + stage);
  viewer.fit();
  generate();
  notify('Loaded stage: ' + stage);
}

function bind(){
  all('[data-tab]').forEach(button=>button.addEventListener('click',()=>setTab(button.dataset.tab)));
  $('project-name').addEventListener('input',event=>{project.name=event.target.value;dirty();});
  for(const id of ['rule-mode','rule-mode-rules'])$(id).addEventListener('change',event=>{if(event.target.value==='colour')project=activateColourRules(project);else project.colourRules.enabled=false;renderSettings();dirty();generate();});
  $('rule-direction')?.addEventListener('change',renderRules);
  const handleMatrixChange=event=>{
    const target=event.target;if(!target.dataset.ruleA||!target.dataset.ruleB)return;
    const dir=target.dataset.ruleDir||$('rule-direction')?.value||'horizontal';
    project.colourRules=setColourPair(project.colourRules,dir,target.dataset.ruleA,target.dataset.ruleB,target.checked);
    renderRules();dirty();generate();
  };
  $('colour-rule-panel')?.addEventListener('change',handleMatrixChange);
  all('#rule-view-toggle button').forEach(button=>button.addEventListener('click',()=>{
    all('#rule-view-toggle button').forEach(b=>{const active=b===button;b.classList.toggle('active',active);b.setAttribute('aria-pressed',active);});
    const view=button.dataset.ruleView;
    if($('section-horizontal-rules'))$('section-horizontal-rules').hidden=view==='vertical';
    if($('section-vertical-rules'))$('section-vertical-rules').hidden=view==='horizontal';
  }));
  $('unlock-all-matrix-master')?.addEventListener('click',()=>{
    if(!project.colourRules?.enabled)project=activateColourRules(project);
    for(const a of RULE_COLOURS)for(const b of RULE_COLOURS){
      project.colourRules=setColourPair(project.colourRules,'horizontal',a.id,b.id,true);
      project.colourRules=setColourPair(project.colourRules,'vertical',a.id,b.id,true);
    }
    renderSettings();renderRules();dirty();generate();notify('All horizontal and vertical connection rules unlocked.');
  });
  $('allow-all-horizontal')?.addEventListener('click',()=>{
    if(!project.colourRules?.enabled)project=activateColourRules(project);
    for(const a of RULE_COLOURS)for(const b of RULE_COLOURS)project.colourRules=setColourPair(project.colourRules,'horizontal',a.id,b.id,true);
    renderSettings();renderRules();dirty();generate();notify('All horizontal (X/Z) connections unlocked.');
  });
  $('allow-all-vertical')?.addEventListener('click',()=>{
    if(!project.colourRules?.enabled)project=activateColourRules(project);
    for(const a of RULE_COLOURS)for(const b of RULE_COLOURS)project.colourRules=setColourPair(project.colourRules,'vertical',a.id,b.id,true);
    renderSettings();renderRules();dirty();generate();notify('All vertical Top-Down (Y) stacking unlocked.');
  });
  $('btn-start-wfc-growth')?.addEventListener('click',allocateAndGrow);
  $('reset-colour-rules').addEventListener('click',()=>{project.colourRules=defaultColourRules(true);renderRules();dirty();generate();});
  $('colour-pin-list').addEventListener('click',event=>{const button=event.target.closest('[data-remove-colour-pin]');if(button){project.colourPins.splice(Number(button.dataset.removeColourPin),1);renderRules();dirty();prepareStep(false);}});
  $('animation-speed').addEventListener('input',event=>{project.simulation.speed=Number(event.target.value);$('speed-value').textContent=`${project.simulation.speed} steps/s`;persist();scheduleStep();});
  const updateCellSize = (rawMm) => {
    const val = Math.max(10, Math.min(5000, Number(rawMm) || 100));
    project.grid.size = val / 1000;
    if ($('cell-size-mm')) $('cell-size-mm').value = val;
    if ($('cell-size-slider')) $('cell-size-slider').value = val;
    if ($('cell-pitch-badge')) $('cell-pitch-badge').textContent = `${val} mm`;
    if ($('cell-size')) $('cell-size').value = `${val} × ${val} × ${val} mm`;
    const volCm3 = Math.round((val / 10) ** 3);
    const volLiters = (volCm3 / 1000).toFixed(2);
    if ($('cell-vol-display')) $('cell-vol-display').textContent = `${volCm3.toLocaleString()} cm³ (${volLiters} L)`;
    const totalX = (project.grid.nx * val).toFixed(0);
    const totalY = (project.grid.ny * val).toFixed(0);
    const totalZ = (project.grid.nz * val).toFixed(0);
    if ($('structure-envelope-display')) $('structure-envelope-display').textContent = `${totalX} × ${totalY} × ${totalZ} mm`;
    if ($('structure-envelope-meters')) $('structure-envelope-meters').textContent = `(${(totalX/1000).toFixed(2)} × ${(totalY/1000).toFixed(2)} × ${(totalZ/1000).toFixed(2)} m)`;
    
    all('[data-cell-pitch]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.cellPitch) === val);
    });
    
    viewer.configure(project);
    if (snapshot) viewer.display(snapshot, project);
    appearanceChanged();
    dirty();
  };

  $('cell-size-mm')?.addEventListener('input', event => updateCellSize(event.target.value));
  $('cell-size-slider')?.addEventListener('input', event => updateCellSize(event.target.value));
  all('[data-cell-pitch]').forEach(btn => {
    btn.addEventListener('click', () => updateCellSize(btn.dataset.cellPitch));
  });
  $('btn-force-25mm')?.addEventListener('click', () => {
    updateCellSize(25);
    notify('All cells calibrated to 25 mm pitch (0.025 m).');
  });

  const updateVerticalMode = (enable) => {
    const vertGeos = buildVerticalGeometries();
    const makeMod = (id, name, kind, sockets, weight, color, rotations=true, geo=null) => ({
      id, name, kind, sockets, weight, color, rotations,
      enabled: true, formula: '1', placement: 'true', min: 0, max: null, scale: 1, geometry: geo
    });
    const vertIds = ['vbeam', 'velbow_up', 'velbow_down', 'vtee_col', 'vtee_rise'];

    if (enable) {
      for (const m of project.modules) {
        if (vertIds.includes(m.id)) {
          m.enabled = true;
        }
      }
      const existingIds = new Set(project.modules.map(m => m.id));
      const vertDefs = [
        makeMod('vbeam', 'Linear (Vertical)', 'vbeam', ['0','0','A','A','0','0'], 1.5, '#f97316', false, null),
        makeMod('velbow_up', 'Elbow (Vertical Up)', 'velbow_up', ['A','0','A','0','0','0'], 1.2, '#d946ef', true, null),
        makeMod('velbow_down', 'Elbow (Vertical Down)', 'velbow_down', ['A','0','0','A','0','0'], 1.2, '#c026d3', true, null),
        makeMod('vtee_col', 'T-junction (Vertical Column)', 'vtee_col', ['A','0','A','A','0','0'], 1.0, '#10b981', true, null),
        makeMod('vtee_rise', 'T-junction (Vertical Riser)', 'vtee_rise', ['A','A','A','0','0','0'], 1.0, '#059669', true, null)
      ];
      for (const vMod of vertDefs) {
        if (!existingIds.has(vMod.id)) {
          project.modules.push(vMod);
        }
      }
      updateVerticalBadge();
      notify('📶 Full 3D Vertical Mode Active: Vertical linear risers, elbows & T-junctions enabled.');
    } else {
      for (const m of project.modules) {
        if (vertIds.includes(m.id)) {
          m.enabled = false;
        }
      }
      updateVerticalBadge();
      notify('Planar Only Mode: Vertical riser modules disabled.');
    }
    renderLibrary();
    dirty();
    generate();
  };

  $('btn-toggle-vertical-mode')?.addEventListener('click', () => updateVerticalMode(true));
  $('btn-reset-horizontal-mode')?.addEventListener('click', () => updateVerticalMode(false));

  $('btn-toggle-closed-loops')?.addEventListener('click', () => {
    project.grid.boundary = 'closed';
    updateClosedLoopsBadge();
    dirty();
    generate();
    notify('🔄 Closed Loops Mode Active: Zero open loose ends. All pipes form continuous closed circuits.');
  });
  $('btn-allow-open-ends')?.addEventListener('click', () => {
    project.grid.boundary = 'open';
    updateClosedLoopsBadge();
    dirty();
    generate();
    notify('Open Ends Allowed: Pipes can terminate outward at exterior boundary faces.');
  });

  all('[data-vert-grid]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.vertGrid;
      if (mode === 'tower') {
        project.grid.nx = 6;
        project.grid.ny = 16;
        project.grid.nz = 6;
      } else if (mode === 'cube') {
        project.grid.nx = 8;
        project.grid.ny = 8;
        project.grid.nz = 8;
      } else if (mode === 'slab') {
        project.grid.nx = 10;
        project.grid.ny = 4;
        project.grid.nz = 10;
      }
      project.grid.dimension = '3d';
      all('[data-dimension]').forEach(b => {
        const active = b.dataset.dimension === '3d';
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active);
      });
      $('grid-x').value = project.grid.nx;
      $('grid-y').value = project.grid.ny;
      $('grid-z').value = project.grid.nz;
      $('cell-total').textContent = (project.grid.nx * project.grid.ny * project.grid.nz).toLocaleString();
      renderSettings();
      viewer.fit();
      dirty();
      generate();
      notify(`Vertical Grid Preset: ${btn.textContent.trim()} (${project.grid.nx}×${project.grid.ny}×${project.grid.nz})`);
    });
  });
  $('chk-scale-modules-cell')?.addEventListener('change', event => {
    project.grid.scaleWithCell = event.target.checked;
    viewer.configure(project);
    if (snapshot) viewer.display(snapshot, project);
    appearanceChanged();
    dirty();
  });
  const updateModuleProbability = (pct) => {
    const val = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    const module = project.modules.find(m => m.id === selectedModule);
    if (!module) return;
    module.weight = val / 100;
    if ($('module-weight')) $('module-weight').value = module.weight;
    if ($('module-prob-display')) $('module-prob-display').textContent = `${val}%`;
    if ($('module-prob-slider')) $('module-prob-slider').value = val;
    if ($('module-prob-input')) $('module-prob-input').value = val;
    all('.prob-preset-btn').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.prob) === val);
    });
    renderLibrary();
    dirty();
    generate();
  };

  $('geometry-fill')?.addEventListener('change', () => {
    project.view.fill = $('geometry-fill').value;
    appearanceChanged();
    dirty();
  });

  document.addEventListener('click', e => {
    const formBtn = e.target.closest('.form-choice-btn');
    if (formBtn && formBtn.dataset.form) {
      const module = project.modules.find(m => m.id === selectedModule);
      if (module) {
        module.form = formBtn.dataset.form;
        viewer.syncModules(project.modules);
        thumbnails.delete(module.id + module.color);
        renderLibrary();
        renderModuleEditor();
        appearanceChanged();
        dirty();
        generate();
        notify(`Module "${module.name}" set to ${module.form==='hollow'?'hollow tube':module.form==='frame'?'open frame':'solid fill'}.`);
      }
      return;
    }
    if (e.target.closest('#btn-make-all-hollow')) {
      for (const m of project.modules) {
        if (m.kind !== 'void') m.form = 'hollow';
      }
      viewer.syncModules(project.modules);
      thumbnails.clear();
      renderLibrary();
      renderModuleEditor();
      appearanceChanged();
      dirty();
      generate();
      notify('All modular pieces converted to open hollow tubes.');
      return;
    }
    if (e.target.closest('#btn-make-all-solid')) {
      for (const m of project.modules) {
        if (m.kind !== 'void') m.form = 'solid';
      }
      viewer.syncModules(project.modules);
      thumbnails.clear();
      renderLibrary();
      renderModuleEditor();
      appearanceChanged();
      dirty();
      generate();
      notify('All modular pieces set to solid fill.');
      return;
    }
  });

  $('module-prob-slider')?.addEventListener('input', e => updateModuleProbability(e.target.value));
  $('module-prob-input')?.addEventListener('input', e => updateModuleProbability(e.target.value));

  document.addEventListener('click', e => {
    const presetBtn = e.target.closest('.prob-preset-btn');
    if (presetBtn && presetBtn.dataset.prob !== undefined) {
      updateModuleProbability(presetBtn.dataset.prob);
      return;
    }
    if (e.target.closest('#btn-balance-all-50') || e.target.closest('#btn-balance-all-50-top')) {
      for (const m of project.modules) {
        if (m.kind !== 'void') m.weight = 0.5;
      }
      renderModuleEditor();
      renderLibrary();
      dirty();
      generate();
      notify('All modules balanced to 50% probability factor.');
    }
  });

  $('module-scale-slider')?.addEventListener('input',event=>{
    const val=Math.max(0.05,Math.min(1,Number(event.target.value)||1));
    const module=project.modules.find(m=>m.id===selectedModule);
    if(module){
      module.scale=val;
      if($('module-scale'))$('module-scale').value=val;
      viewer.syncModules(project.modules);
      appearanceChanged();
      dirty();
    }
  });
  $('export-final').addEventListener('click',()=>exportResult('single-obj'));
  $('btn-export-this-module')?.addEventListener('click',()=>exportResult('single-module'));
  $('btn-undo')?.addEventListener('click', doUndo);
  $('btn-redo')?.addEventListener('click', doRedo);

  // Global Ctrl+Z and Ctrl+Y (or Cmd+Z / Cmd+Y) keyboard shortcut
  window.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName?.toLowerCase();
    const isInput = activeTag === 'input' || activeTag === 'textarea';

    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'z') {
        if (e.shiftKey) {
          if (!isInput) {
            e.preventDefault();
            doRedo();
          }
        } else {
          if (!isInput) {
            e.preventDefault();
            doUndo();
          }
        }
      } else if (key === 'y') {
        if (!isInput) {
          e.preventDefault();
          doRedo();
        }
      }
    }
  });

  // Reload / Replace Module 3D Geometry
  $('btn-reload-module-mesh')?.addEventListener('click', () => {
    $('reload-module-file')?.click();
  });
  $('reload-module-file')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { geometry, sourceName } = await importMesh(file);
      let target = project.modules.find(m => m.id === selectedModule);
      if (!target) return;
      target.geometry = geometry;
      target.sourceName = sourceName;
      target.kind = 'custom';
      thumbnails.delete(target.id + target.color);
      viewer.syncModules(project.modules);
      if (currentResult && displayProject) {
        viewer.display(currentResult, displayProject);
      }
      renderLibrary();
      renderModuleEditor();
      dirty();
      notify(`✓ Reloaded 3D geometry for "${target.name}" from ${file.name} — all rules, sockets, probability weights & rotations kept!`);
    } catch (err) {
      notify(err.message, true);
    } finally {
      e.target.value = '';
    }
  });

  // Selective Export Dialog Event Listeners
  $('btn-export-select-all')?.addEventListener('click', () => {
    all('.export-mod-chk').forEach(chk => { chk.checked = true; });
  });
  $('btn-export-deselect-all')?.addEventListener('click', () => {
    all('.export-mod-chk').forEach(chk => { chk.checked = false; });
  });
  all('input[name="export-layer-mode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const isSingle = document.querySelector('input[name="export-layer-mode"]:checked')?.value === 'single';
      const sel = $('export-single-layer-select');
      if (sel) sel.disabled = !isSingle;
    });
  });
  $('btn-cancel-selective-export')?.addEventListener('click', () => {
    $('selective-export-dialog')?.close();
  });
  $('selective-export-close')?.addEventListener('click', () => {
    $('selective-export-dialog')?.close();
  });
  $('select-global-closure')?.addEventListener('change', (e) => {
    const val = e.target.value;
    viewer.setMeshClosure(val);
    notify(val === 'solid'
      ? '■ Assembly deployed as Closed Meshes (Watertight Solids with end-caps)'
      : val === 'hollow'
      ? '▢ Assembly deployed as Open Meshes (Hollow channels with open ports)'
      : val === 'frame'
      ? '⚡ Assembly deployed as Open Skeletal Frames'
      : '↺ Assembly deployed with individual module default forms'
    );
  });

  $('btn-execute-selective-export')?.addEventListener('click', () => {
    try {
      if (!currentResult || currentResult.status !== 'solved') {
        throw new Error('Finish the collapse before exporting.');
      }
      const checkedBoxes = Array.from(document.querySelectorAll('.export-mod-chk:checked'));
      if (!checkedBoxes.length) {
        throw new Error('Please select at least one module checkbox to export.');
      }
      const includeModuleIds = checkedBoxes.map(chk => chk.value);
      const layerMode = document.querySelector('input[name="export-layer-mode"]:checked')?.value || 'all';
      const includeLayers = layerMode === 'single' ? [Number($('export-single-layer-select')?.value || 0)] : null;
      const structureMode = document.querySelector('input[name="export-structure-mode"]:checked')?.value || 'single';
      const closureMode = document.querySelector('input[name="export-closure-mode"]:checked')?.value || 'closed';

      const objText = viewer.exportOBJ({
        singleMesh: structureMode === 'single',
        groupBy: structureMode,
        includeModuleIds,
        includeLayers,
        meshClosure: closureMode
      });
      const baseName = currentResult ? `WFC_Seed_${currentResult.seed}` : 'WFC_Export';
      const closureSuffix = closureMode === 'closed' ? '_Closed' : (closureMode === 'open' ? '_Open' : '');
      const suffix = (structureMode === 'single' ? 'SingleMesh' : (structureMode === 'module' ? 'SeparatedByModule' : 'MultiObject')) + closureSuffix;
      download(objText, `${baseName}_${suffix}.obj`);
      $('selective-export-dialog')?.close();
      notify(`✓ Exported custom filtered assembly (${structureMode} structure) as OBJ!`);
    } catch (err) {
      notify(err.message, true);
    }
  });
  for(const [id,key]of [['grid-x','nx'],['grid-y','ny'],['grid-z','nz']])$(id).addEventListener('input',event=>{
    const val=Math.max(1,Math.min(64,Number(event.target.value)||1));
    project.grid[key]=val;
    if(key==='ny'){
      project.grid.dimension=val>1?'3d':'2d';
      all('[data-dimension]').forEach(b=>{const active=b.dataset.dimension===project.grid.dimension;b.classList.toggle('active',active);b.setAttribute('aria-pressed',active);});
    }
    const {nx,ny,nz}=project.grid;
    for(const [cid,max]of [['origin-x',nx],['origin-y',ny],['origin-z',nz],['first-x',nx],['first-y',ny],['first-z',nz],['pin-x',nx],['pin-y',ny],['pin-z',nz],['colour-x',nx],['colour-y',ny],['colour-z',nz]]){if($(cid))$(cid).max=max-1;}
    dirty();
  });
  $('boundary').addEventListener('change',event=>{project.grid.boundary=event.target.value;dirty();});
  $('grow-from-pins').addEventListener('change',event=>{project.growFromPins=event.target.checked;dirty();});
  $('lock-all-rotations')?.addEventListener('change',event=>{
    project.lockAllRotations=event.target.checked;
    renderModuleEditor();dirty();generate();
    notify(project.lockAllRotations?'Locked all module rotations (No auto-rotate mode).':'Module auto-rotations enabled.');
  });
  $('seed').addEventListener('input',event=>{project.seed=Number(event.target.value);dirty();});$('outcome-count').addEventListener('input',event=>{project.outcomeCount=Number(event.target.value);dirty();});
  all('[data-dimension]').forEach(button=>button.addEventListener('click',()=>{
    project.grid.dimension=button.dataset.dimension;
    project.grid.ny=button.dataset.dimension==='2d'?1:Math.max(2,project.grid.ny===1?4:project.grid.ny);
    $('grid-y').value=project.grid.ny;
    const {nx,ny,nz}=project.grid;
    for(const [cid,max]of [['origin-x',nx],['origin-y',ny],['origin-z',nz],['first-x',nx],['first-y',ny],['first-z',nz],['pin-x',nx],['pin-y',ny],['pin-z',nz],['colour-x',nx],['colour-y',ny],['colour-z',nz]]){if($(cid))$(cid).max=max-1;}
    renderSettings();dirty();
  }));
  $('generate').addEventListener('click',generate);$('quick-generate').addEventListener('click',generate);
  all('[data-jump]').forEach(button=>button.addEventListener('click',()=>document.querySelector('.'+button.dataset.jump).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'})));
  $('single-step').addEventListener('click',()=>{stopPlaying();simulationStopped=false;advanceStep();});
  $('play').addEventListener('click',playSimulation);
  $('grow-from-cell').addEventListener('click',()=>growthSelection(!choosingGrowth));$('pick-growth-origin').addEventListener('click',()=>growthSelection(true));$('growth-choice-cancel').addEventListener('click',()=>growthSelection(false));
  $('grow-selected').addEventListener('click',()=>{if(selectedCell)startGrowth(selectedCell);});
  $('stop').addEventListener('click',stopSimulation);
  $('reset-simulation').addEventListener('click',()=>{stopPlaying();simulationStopped=false;prepareStep(false);});
  $('place-first-cell').addEventListener('click',()=>placementMode(!placingFirst));$('edit-first-cell')?.addEventListener('click',()=>{placementMode(true);$('first-cell-controls').scrollIntoView({block:'nearest'});});
  $('placement-done').addEventListener('click',()=>placementMode(false));
  $('first-module').addEventListener('change',()=>{$('first-rotation').value='0';updatePlacementTool();});$('first-rotation').addEventListener('change',updatePlacementTool);$('first-y').addEventListener('input',updatePlacementTool);
  $('first-apply').addEventListener('click',()=>placeFirstCell(Number($('first-x').value),Number($('first-y').value),Number($('first-z').value)));
  $('clear-first-cell').addEventListener('click',()=>{project.firstCell=null;project.growthOrigin=null;renderFirstCellSummary();dirty();if(placingFirst){fillFirstCellControls();showResult(placementPreview(project),project,'Choose a first cell');updatePlacementTool();}else prepareStep(false);});
  all('[data-view]').forEach(button=>button.addEventListener('click',()=>{all('[data-view]').forEach(b=>{const selected=b===button;b.classList.toggle('active',selected);b.setAttribute('aria-pressed',selected);});viewer.setView(button.dataset.view);}));
  $('fit-view').addEventListener('click',()=>viewer.fit());$('show-grid').addEventListener('change',event=>{viewer.gridGroup.visible=event.target.checked;viewer.dirty=true;});
  $('show-cell-boxes').addEventListener('change',event=>{viewer.cellBoxes.visible=event.target.checked;viewer.dirty=true;});
  $('cell-colours').addEventListener('click',()=>colourMode($('colour-controls').hidden));$('colour-done').addEventListener('click',()=>colourMode(false));
  $('cell-palette').innerHTML=paletteMarkup();$('module-palette').innerHTML=paletteMarkup();markPalette('cell-palette',$('cell-color').value);markPalette('module-palette',$('module-color').value);
  $('cell-palette').addEventListener('click',event=>{
    const button=event.target.closest('[data-colour]');
    if(button){
      const hex=button.dataset.colour;
      $('cell-color').value=hex;
      const rc=RULE_COLOURS.find(c=>c.hex.toLowerCase()===hex.toLowerCase());
      if(rc&&$('cell-tile'))$('cell-tile').value=rc.id;
      markPalette('cell-palette',hex);
    }
  });
  $('cell-tile').addEventListener('change',event=>{$('cell-color').value=ruleHex(event.target.value);markPalette('cell-palette',$('cell-color').value);});
  $('module-palette').addEventListener('click',event=>{
    const button=event.target.closest('[data-colour]');
    if(button){
      const hex=button.dataset.colour;
      if(project.colourRules?.enabled){
        const rc=RULE_COLOURS.find(c=>c.hex.toLowerCase()===hex.toLowerCase());
        if(rc&&$('module-rule-colour')){
          $('module-rule-colour').value=rc.id;
          $('module-rule-colour').dispatchEvent(new Event('input',{bubbles:true}));
        }else{
          $('module-color').value=hex;
          $('module-color').dispatchEvent(new Event('input',{bubbles:true}));
        }
      }else{
        $('module-color').value=hex;
        $('module-color').dispatchEvent(new Event('input',{bubbles:true}));
      }
      markPalette('module-palette',hex);
    }
  });
  $('cell-color').addEventListener('input',event=>markPalette('cell-palette',event.target.value));
  $('paint-on-click').addEventListener('change',()=>colourMode(true));$('colour-y').addEventListener('input',()=>viewer.paintLayer=Number($('colour-y').value)||0);
  $('apply-cell-color').addEventListener('click',()=>colourCell());$('reset-cell-color').addEventListener('click',()=>colourCell(true));
  for(const id of ['lighting','show-shadows','void-view'])$(id).addEventListener('change',()=>{project.view={lighting:$('lighting').value,shadows:$('show-shadows').checked,voids:$('void-view').value};renderVisualControls();appearanceChanged();});
  for(const id of ['gradient-preset','gradient-axis','gradient-start','gradient-end','gradient-reverse'])$(id).addEventListener('input',()=>{const preset=$('gradient-preset').value;project.gradient={enabled:preset!=='off',preset:preset==='off'?project.gradient.preset:preset,axis:$('gradient-axis').value,start:$('gradient-start').value,end:$('gradient-end').value,reverse:$('gradient-reverse').checked};renderVisualControls();appearanceChanged();});
  $('void-generation').addEventListener('change',()=>{try{project=configureVoids(project,$('void-generation').value==='allowed');renderSettings();dirty();}catch(error){renderVoidControls();notify(error.message,true);}});
  $('void-weight').addEventListener('input',event=>{for(const module of project.modules)if(module.kind==='void')module.weight=Number(event.target.value);if(project.modules.find(m=>m.id===selectedModule)?.kind==='void')$('module-weight').value=event.target.value;dirty();});
  $('module-list').addEventListener('click',event=>{
    const remove=event.target.closest('[data-delete-module]');if(remove){deleteModule(remove.dataset.deleteModule);return;}
    const cubeBtn=event.target.closest('[data-open-3d-mod]');if(cubeBtn){open3DConnectionStudio(cubeBtn.dataset.open3dMod);return;}
    const button=event.target.closest('[data-module]');if(button){selectedModule=button.dataset.module;renderLibrary();}
  });
  $('module-editor').addEventListener('submit',event=>event.preventDefault());
  $('module-editor').addEventListener('input',event=>{
    const module=project.modules.find(m=>m.id===selectedModule),target=event.target;if(!module)return;
    if(target.id==='module-rule-colour'){
      if(module.kind==='void'||target.value==='void')return;module.ruleColour=target.value;
      if(project.colourRules?.enabled)module.color=ruleHex(module.ruleColour);
      renderLibrary();dirty();generate();return;
    }
    if(target.dataset.face!==undefined){
      module.sockets[Number(target.dataset.face)]=target.value.trim()||'0';
      renderFaceControls();
    }
    else {
      const key=target.id.replace('module-','');
      if(['enabled','rotations'].includes(key))module[key]=target.checked;
      else if(['weight','scale','min','max'].includes(key)){
        module[key]=key==='max'&&target.value===''?null:Number(target.value);
        if(key==='scale'&&$('module-scale-slider'))$('module-scale-slider').value=target.value;
      }
      else if(['name','color','formula','placement'].includes(key))module[key]=target.value;
      else return;
    }
    if(['module-name','module-enabled','module-color'].includes(target.id)){
      viewer.syncModules(project.modules);const key=module.id+module.color;if(!thumbnails.has(key))thumbnails.set(key,viewer.thumbnail(module));
      const button=all('#module-list [data-module]').find(b=>b.dataset.module===module.id);if(button){button.querySelector('span').textContent=module.name;button.querySelector('img').src=thumbnails.get(key);button.classList.toggle('off',!module.enabled);}
      if(target.id==='module-name')renderRules();
    }
    renderVoidControls();if(target.id==='module-color'){markPalette('module-palette',module.color);appearanceChanged();}else dirty();
  });
  $('remove-module').addEventListener('click',()=>deleteModule(selectedModule));$('delete-selected-module').addEventListener('click',()=>deleteModule(selectedModule));
  $('undo-delete').addEventListener('click',()=>{if(!deletedProject)return;project=deletedProject;refreshAfterLibraryChange('Module restored');notify('Module restored with its previous rules and pins.');});
  $('functions-source').addEventListener('input',event=>{project.functions=event.target.value;$('functions-status').textContent='Changes apply on your next generation.';dirty();});
  $('validate-functions').addEventListener('click',()=>{
    try{const functions=compileFunctions(project.functions),context={x:0,y:0,z:0,nx:project.grid.nx,ny:project.grid.ny,nz:project.grid.nz,u:.5,v:.5,w:.5,seed:project.seed,rotation:0,module:0};for(const module of project.modules){compileFormula(module.formula||'1',functions)(context);compileFormula(module.placement||'true',functions)(context);}$('functions-status').textContent=`${functions.size} functions parsed. Module formulas evaluate successfully.`;}
    catch(error){$('functions-status').textContent=error.message;notify(error.message,true);}
  });
  $('add-socket-pair').addEventListener('click',()=>{const a=$('socket-a').value.trim(),b=$('socket-b').value.trim();if(!a||!b){notify('Enter both socket labels.',true);return;}if(!project.socketPairs.some(p=>(p.a===a&&p.b===b)||(p.a===b&&p.b===a)))project.socketPairs.push({a,b});$('socket-a').value='';$('socket-b').value='';renderRules();dirty();});
  $('add-block').addEventListener('click',()=>{project.blocked.push({a:$('block-a').value,b:$('block-b').value,dir:Number($('block-direction').value)});renderRules();dirty();});
  $('add-pin').addEventListener('click',()=>addPin(Number($('pin-x').value),Number($('pin-y').value),Number($('pin-z').value),$('pin-module').value,$('pin-rotation').value===''?undefined:Number($('pin-rotation').value)));
  for(const [container,attribute,key]of [['socket-pairs','removePair','socketPairs'],['blocked-list','removeBlock','blocked'],['pin-list','removePin','pins']])$(container).addEventListener('click',event=>{const button=event.target.closest('button');if(button?.dataset[attribute]!==undefined){project[key].splice(Number(button.dataset[attribute]),1);renderRules();dirty();}});
  $('pin-selected').addEventListener('click',()=>{if(!selectedCell)return;const choice=currentResult.chosen[selectedCell.index],variant=choice>=0?currentResult.variants[choice]:null,module=variant?variant.module:selectedModule,turn=variant?.turn;const {x,y,z}=selectedCell;$('pin-x').value=x;$('pin-y').value=y;$('pin-z').value=z;$('pin-module').value=module;$('pin-rotation').value=turn===undefined?'':String(turn);setTab('rules');addPin(x,y,z,module,turn);notify(`Pinned (${x}, ${y}, ${z})${turn===undefined?'':` at ${turn*90}°`}. Press Play to grow from this geometry.`);});
  $('close-inspector').addEventListener('click',()=>{$('cell-inspector').hidden=true;viewer.highlight.visible=false;viewer.dirty=true;});
  $('outcomes').addEventListener('click',event=>{const button=event.target.closest('[data-outcome]');if(button)chooseOutcome(Number(button.dataset.outcome));});
  $('add-mesh').addEventListener('click',()=>$('mesh-file').click());$('mesh-file').addEventListener('change',event=>importFiles(event.target.files));
  const drop=$('mesh-drop');drop.addEventListener('click',()=>$('mesh-file').click());drop.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();$('mesh-file').click();}});
  drop.addEventListener('dragover',event=>{event.preventDefault();drop.classList.add('dragging');});drop.addEventListener('dragleave',()=>drop.classList.remove('dragging'));drop.addEventListener('drop',event=>{event.preventDefault();drop.classList.remove('dragging');importFiles(event.dataTransfer.files);});
  $('save-project').addEventListener('click',()=>{try{validateProject(project);download(projectJSON(project),(project.name||'WFC_Studio').replace(/[^A-Za-z0-9_-]+/g,'_')+'.json','application/json');}catch(error){notify(error.message,true);}});
  $('open-project').addEventListener('click',()=>$('project-file').click());$('project-file').addEventListener('change',async event=>{
    const file=event.target.files[0];if(!file)return;
    try{if(file.size>80*1024*1024)throw new Error('Use a project smaller than 80 MB.');const next=readProject(await file.text());validateProject(next);compileFunctions(next.functions);stopWorker();project=next;selectedModule=project.modules[0].id;outcomes=[];currentResult=null;selectedOutcome=-1;viewer.geometries.forEach(g=>g?.dispose());viewer.geometries.clear();thumbnails.clear();renderSettings();dirty();generate();notify('Project loaded, including its custom meshes and rules.');}catch(error){notify(error.message,true);}event.target.value='';
  });
  $('export-open').addEventListener('click',()=>{$('export-options').hidden=!$('export-options').hidden;$('export-open').setAttribute('aria-expanded',!$('export-options').hidden);});all('[data-export]').forEach(button=>button.addEventListener('click',()=>exportResult(button.dataset.export)));
  document.addEventListener('click',event=>{if(!event.target.closest('.export-menu')){$('export-options').hidden=true;$('export-open').setAttribute('aria-expanded','false');}});
  $('help-open').addEventListener('click',()=>$('help-dialog').showModal());for(const id of ['help-close','help-done'])$(id).addEventListener('click',()=>$('help-dialog').close());

  $('btn-rot-fixed')?.addEventListener('click',()=>{
    const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
    module.rotations=false;
    renderModuleEditor();dirty();generate();
    notify(`Rotation locked for ${module.name} at ${(module.fixedTurn||0)*90}°.`);
  });
  $('btn-rot-auto')?.addEventListener('click',()=>{
    const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
    module.rotations=true;
    if(project.lockAllRotations){
      project.lockAllRotations=false;
      if($('lock-all-rotations'))$('lock-all-rotations').checked=false;
    }
    renderModuleEditor();dirty();generate();
    notify(`Enabled 4-way auto-rotation for ${module.name}.`);
  });
  all('[data-turn-choice]').forEach(btn=>btn.addEventListener('click',()=>{
    const module=project.modules.find(m=>m.id===selectedModule);if(!module)return;
    module.rotations=false;
    module.fixedTurn=Number(btn.dataset.turnChoice);
    renderModuleEditor();dirty();generate();
    notify(`Set ${module.name} fixed orientation to ${module.fixedTurn*90}°.`);
  }));

  all('[data-align-preset]').forEach(btn=>btn.addEventListener('click',()=>applyModuleAlignPreset(btn.dataset.alignPreset)));
  $('module-offset-x')?.addEventListener('input',event=>setModuleOffset('offsetX',event.target.value));
  $('module-offset-y')?.addEventListener('input',event=>setModuleOffset('offsetY',event.target.value));
  $('module-offset-z')?.addEventListener('input',event=>setModuleOffset('offsetZ',event.target.value));
  $('btn-align-100-all')?.addEventListener('click',alignAll100Modules);

  // 2-Face Direct Linker tab switching
  $('tab-btn-pair')?.addEventListener('click',()=>{
    $('tab-btn-pair').classList.add('active');
    $('tab-btn-cube')?.classList.remove('active');
    if($('panel-two-face-connect'))$('panel-two-face-connect').style.display='block';
    if($('panel-cube-net-view'))$('panel-cube-net-view').style.display='none';
  });
  $('tab-btn-cube')?.addEventListener('click',()=>{
    $('tab-btn-cube').classList.add('active');
    $('tab-btn-pair')?.classList.remove('active');
    if($('panel-cube-net-view'))$('panel-cube-net-view').style.display='block';
    if($('panel-two-face-connect'))$('panel-two-face-connect').style.display='none';
  });

  // Face 1 change auto-selects opposite face for Face 2
  $('pair-face-1')?.addEventListener('change',event=>{
    const f1=Number(event.target.value);
    if($('pair-face-2'))$('pair-face-2').value=FACE_INFO[f1].opposite;
  });

  // Connect 2 faces button
  $('btn-connect-pair')?.addEventListener('click',()=>{
    const m1=$('pair-module-1')?.value;
    const f1=Number($('pair-face-1')?.value||0);
    const m2=$('pair-module-2')?.value;
    const f2=Number($('pair-face-2')?.value||1);
    if(m1&&m2)connectTwoFaces(m1,f1,m2,f2);
  });

  // Connect 2 faces on the same piece (internal route)
  $('btn-connect-self-2faces')?.addEventListener('click',()=>{
    const f1=Number($('self-face-1')?.value||0);
    const f2=Number($('self-face-2')?.value||1);
    linkSelfTwoFaces(f1,f2);
  });

  // Disconnect button in active pairs list
  $('active-pairs-list')?.addEventListener('click',event=>{
    const btn=event.target.closest('[data-disconnect-pair-idx]');
    if(!btn)return;
    const idx=Number(btn.dataset.disconnectPairIdx);
    const pair=(project.connectedFacePairs||[])[idx];
    if(pair)disconnectTwoFaces(pair.mod1,pair.face1,pair.mod2,pair.face2);
  });

  // Quick connect / disconnect in allowed modules list
  $('face-allowed-modules-list')?.addEventListener('click',event=>{
    const qConn=event.target.closest('[data-quick-connect]');
    if(qConn){
      const targetId=qConn.dataset.quickConnect;
      const opp=FACE_INFO[activeFaceIndex].opposite;
      connectTwoFaces(selectedModule,activeFaceIndex,targetId,opp);
      return;
    }
    const qDisc=event.target.closest('[data-quick-disconnect]');
    if(qDisc){
      const targetId=qDisc.dataset.quickDisconnect;
      const opp=FACE_INFO[activeFaceIndex].opposite;
      disconnectTwoFaces(selectedModule,activeFaceIndex,targetId,opp);
      return;
    }
  });

  all('.cube-face-btn').forEach(btn=>btn.addEventListener('click',()=>{activeFaceIndex=Number(btn.dataset.faceIdx);renderFaceControls();}));
  all('[data-preset]').forEach(btn=>btn.addEventListener('click',()=>applyFacePreset(btn.dataset.preset)));
  all('[data-set-face-type]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const type=btn.dataset.setFaceType;
      setFaceSocket(activeFaceIndex,type==='conn'?'A':type==='wall'?'0':'*');
    });
  });
  $('inspect-socket-input')?.addEventListener('input',event=>setFaceSocket(activeFaceIndex,event.target.value));
  $('btn-sync-opposite-face')?.addEventListener('click',mirrorOppositeFace);
  $('btn-activate-face-rules')?.addEventListener('click',()=>{ensureFaceSocketMode();renderSettings();dirty();generate();});
  $('btn-allow-all-face-modules')?.addEventListener('click',()=>setAllFaceModules(true));
  $('btn-block-all-face-modules')?.addEventListener('click',()=>setAllFaceModules(false));
  $('face-allowed-modules-list')?.addEventListener('change',event=>{
    const modId=event.target.dataset.targetModule;
    if(modId)toggleFaceModuleAllowed(modId,event.target.checked);
  });
  $('btn-open-matrix-dialog')?.addEventListener('click',()=>{renderMatrixDialog();$('connection-matrix-dialog')?.showModal();});
  $('matrix-dialog-close')?.addEventListener('click',()=>$('connection-matrix-dialog')?.close());
  $('matrix-dialog-done')?.addEventListener('click',()=>{
    $('connection-matrix-dialog')?.close();
    ensureFaceSocketMode();
    renderModuleEditor();renderRules();dirty();generate();
  });
  $('matrix-dialog-tbody')?.addEventListener('click',event=>{
    const btn=event.target.closest('[data-matrix-mod]');
    if(!btn)return;
    const mod=project.modules.find(m=>m.id===btn.dataset.matrixMod);
    if(!mod)return;
    const face=Number(btn.dataset.matrixFace);
    mod.sockets[face]=mod.sockets[face]==='0'?'A':'0';
    renderMatrixDialog();
    renderFaceControls();
    dirty();
  });

  // 3D Connection Studio
  $('btn-open-3d-studio')?.addEventListener('click',()=>open3DConnectionStudio(selectedModule));
  $('tab-btn-3d')?.addEventListener('click',()=>open3DConnectionStudio(selectedModule));
  $('btn-open-module-cube-studio')?.addEventListener('click',()=>open3DConnectionStudio(selectedModule));
  $('studio-3d-close')?.addEventListener('click',()=>$('connection-3d-dialog')?.close());
  $('studio-3d-done')?.addEventListener('click',()=>$('connection-3d-dialog')?.close());
  $('studio-3d-fit')?.addEventListener('click',()=>connectionStudioInstance?.fitView());

  $('studio-gap-slider')?.addEventListener('input',event=>{
    const val=Number(event.target.value);
    if($('studio-gap-value'))$('studio-gap-value').textContent=Math.round(val*100)+'%';
    if(connectionStudioInstance)connectionStudioInstance.setGap(val);
  });
  $('studio-zero-gap-btn')?.addEventListener('click',()=>{
    if(connectionStudioInstance){
      connectionStudioInstance.setGap(0);
      connectionStudioInstance.update(project,studioCenterModId);
    }
    if($('studio-gap-slider'))$('studio-gap-slider').value=0;
    if($('studio-gap-value'))$('studio-gap-value').textContent='0%';
    notify('Explosion gap set to 0%: surrounding modules snapped flush face-to-face.');
  });

  $('studio-center-module')?.addEventListener('change',event=>{
    studioCenterModId=event.target.value;
    selectedModule=studioCenterModId;
    if(connectionStudioInstance)connectionStudioInstance.update(project,studioCenterModId);
    renderStudioSideInspector(activeFaceIndex);
    renderModuleEditor();
  });

  all('[data-studio-filter]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const filter=btn.dataset.studioFilter;
      activeStudioFilter=filter;
      all('[data-studio-filter]').forEach(b=>b.classList.toggle('active',b===btn));
      if(connectionStudioInstance)connectionStudioInstance.setFilter(filter);
      if($('studio-cubes-count')){
        const counts={all:'26 Cubes',faces:'6 Face Cubes',edges:'12 Edge Cubes',corners:'8 Corner Cubes'};
        $('studio-cubes-count').textContent=counts[filter]||'26 Cubes';
      }
    });
  });

  all('.layer-tab-btn').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const l=Number(btn.dataset.layer);
      activeLayer=l;
      renderStudioLayerGrid(l);
    });
  });

  $('studio-layer-grid')?.addEventListener('click',event=>{
    const btn=event.target.closest('[data-layer-cell-idx]');
    if(!btn)return;
    const idx=Number(btn.dataset.layerCellIdx);
    activeCellIndex=idx;
    if(connectionStudioInstance)connectionStudioInstance.setSide(idx);
    renderStudioSideInspector(idx);
  });

  $('studio-type-conn')?.addEventListener('click',()=>setStudioFaceType('conn'));
  $('studio-type-wall')?.addEventListener('click',()=>setStudioFaceType('wall'));
  $('studio-type-any')?.addEventListener('click',()=>setStudioFaceType('any'));
  $('studio-unlock-vertical-btn')?.addEventListener('click',()=>unlockTopAndBottom(studioCenterModId));

  $('studio-socket-tag-input')?.addEventListener('input',event=>setStudioSocketTag(event.target.value));
  $('studio-mirror-opposite')?.addEventListener('click',mirrorStudioOppositeFace);

  all('[data-surr-type]').forEach(btn=>{
    btn.addEventListener('click',()=>setStudioSurroundingType(btn.dataset.surrType));
  });

  $('studio-allow-all-btn')?.addEventListener('click',()=>{
    const cell=SURROUNDING_CELLS[activeCellIndex];
    if(cell?.type==='face')setStudioAllFaceModules(true);
    else setStudioAllSurroundingModules(true);
  });
  $('studio-block-all-btn')?.addEventListener('click',()=>{
    const cell=SURROUNDING_CELLS[activeCellIndex];
    if(cell?.type==='face')setStudioAllFaceModules(false);
    else setStudioAllSurroundingModules(false);
  });

  $('studio-allowed-modules-list')?.addEventListener('change',event=>{
    const chk=event.target.closest('[data-studio-mod-check]');
    if(!chk)return;
    const cell=SURROUNDING_CELLS[activeCellIndex];
    if(cell?.type==='face')toggleStudioFaceModuleAllowed(chk.dataset.studioModCheck,chk.checked);
    else toggleStudioSurroundingModule(chk.dataset.studioModCheck,chk.checked);
  });

  $('studio-allowed-modules-list')?.addEventListener('click',event=>{
    const btn=event.target.closest('[data-studio-quick-toggle]');
    if(!btn)return;
    const targetModId=btn.dataset.studioQuickToggle;
    const chk=document.querySelector(`[data-studio-mod-check="${targetModId}"]`);
    const newAllowed=chk?!chk.checked:true;
    const cell=SURROUNDING_CELLS[activeCellIndex];
    if(cell?.type==='face')toggleStudioFaceModuleAllowed(targetModId,newAllowed);
    else toggleStudioSurroundingModule(targetModId,newAllowed);
  });

  $('btn-toggle-expand-modules')?.addEventListener('click', () => {
    const list = $('studio-allowed-modules-list');
    if (!list) return;
    const isExpanded = list.classList.toggle('expanded');
    const btn = $('btn-toggle-expand-modules');
    if (btn) {
      btn.textContent = isExpanded ? '⤡ Compact View' : '⤢ Expand View';
      btn.style.background = isExpanded ? '#dcfce7' : '#eff6ff';
      btn.style.borderColor = isExpanded ? '#86efac' : '#93c5fd';
      btn.style.color = isExpanded ? '#15803d' : '#1d4ed8';
    }
  });

  $('studio-mod-filter-input')?.addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase().trim();
    const rows = all('#studio-allowed-modules-list .studio-module-row');
    rows.forEach(r => {
      const name = r.querySelector('label span')?.textContent?.toLowerCase() || '';
      r.style.display = (!q || name.includes(q)) ? 'flex' : 'none';
    });
  });

  $('btn-sculpt-mode')?.addEventListener('click',()=>toggleSculptMode(!sculptingEnvelope));
  $('btn-open-sculpt-pane')?.addEventListener('click',()=>toggleSculptMode(true));
  $('btn-reset-envelope')?.addEventListener('click',()=>applyEnvelopePreset('full'));
  $('sculpt-close')?.addEventListener('click',()=>toggleSculptMode(false));
  $('sculpt-apply')?.addEventListener('click',()=>{toggleSculptMode(false);generate();});
  
  all('[data-sculpt-action]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      all('[data-sculpt-action]').forEach(b=>b.classList.toggle('active',b===btn));
      sculptCurrentAction=btn.dataset.sculptAction;
      viewer.sculptAction=sculptCurrentAction;
    });
  });
  
  $('sculpt-layer-down')?.addEventListener('click',()=>setSculptLayer(sculptLayerIndex-1));
  $('sculpt-layer-up')?.addEventListener('click',()=>setSculptLayer(sculptLayerIndex+1));
  $('sculpt-fill-layer')?.addEventListener('click',()=>fillSculptLayer(sculptLayerIndex,true));
  $('sculpt-clear-layer')?.addEventListener('click',()=>fillSculptLayer(sculptLayerIndex,false));

  all('[data-envelope-preset]').forEach(btn=>{
    btn.addEventListener('click',()=>applyEnvelopePreset(btn.dataset.envelopePreset));
  });

  
  // Full-Window 3D Cell & Envelope Studio Listeners
  $('btn-sculpt-mode')?.addEventListener('click', openCellStudio);
  $('btn-open-sculpt-pane')?.addEventListener('click', openCellStudio);
  $('cs-dialog-close')?.addEventListener('click', () => $('cell-studio-dialog')?.close());
  $('cs-footer-cancel')?.addEventListener('click', () => $('cell-studio-dialog')?.close());
  $('cs-footer-reset')?.addEventListener('click', () => applyEnvelopePreset('full'));
  $('cs-footer-apply')?.addEventListener('click', () => {
    $('cell-studio-dialog')?.close();
    dirty();
    generate();
    notify('Applied 3D envelope and generated WFC assembly!');
  });

  all('[data-cs-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      all('[data-cs-mode]').forEach(b => b.classList.toggle('active', b === btn));
      csBrushMode = btn.dataset.csMode;
      if (cellStudioInstance) cellStudioInstance.brushMode = csBrushMode;
    });
  });

  all('[data-cs-size]').forEach(btn => {
    btn.addEventListener('click', () => {
      all('[data-cs-size]').forEach(b => b.classList.toggle('active', b === btn));
      csBrushSize = Number(btn.dataset.csSize) || 1;
      if (cellStudioInstance) cellStudioInstance.brushSize = csBrushSize;
    });
  });

  $('cs-cam-fit')?.addEventListener('click', () => cellStudioInstance?.fitView());
  $('cs-cam-top')?.addEventListener('click', () => {
    all('#cs-cam-top, #cs-cam-persp').forEach(b => b.classList.toggle('active', b === $('cs-cam-top')));
    cellStudioInstance?.setView('top');
  });
  $('cs-cam-persp')?.addEventListener('click', () => {
    all('#cs-cam-top, #cs-cam-persp').forEach(b => b.classList.toggle('active', b === $('cs-cam-persp')));
    cellStudioInstance?.setView('perspective');
  });

  $('cs-floor-down')?.addEventListener('click', () => setSculptLayer(csCurrentFloor - 1));
  $('cs-floor-up')?.addEventListener('click', () => setSculptLayer(csCurrentFloor + 1));
  $('cs-floor-fill')?.addEventListener('click', () => fillSculptLayer(csCurrentFloor, true));
  $('cs-floor-clear')?.addEventListener('click', () => fillSculptLayer(csCurrentFloor, false));
  $('cs-floor-copy-all')?.addEventListener('click', copyCurrentFloorToAll);

  all('[data-cs-preset]').forEach(btn => {
    btn.addEventListener('click', () => applyEnvelopePreset(btn.dataset.csPreset));
  });

  $('cs-op-mirror-x')?.addEventListener('click', () => applyEnvelopeOperation('mirror_x'));
  $('cs-op-mirror-z')?.addEventListener('click', () => applyEnvelopeOperation('mirror_z'));
  $('cs-op-invert')?.addEventListener('click', () => applyEnvelopeOperation('invert'));
  $('cs-op-extrude-up')?.addEventListener('click', () => applyEnvelopeOperation('extrude_up'));
  $('cs-op-expand')?.addEventListener('click', () => applyEnvelopeOperation('expand'));
  $('cs-op-shrink')?.addEventListener('click', () => applyEnvelopeOperation('shrink'));

  $('cs-floor-matrix-container')?.addEventListener('click', event => {
    const cellEl = event.target.closest('[data-cs-cell]');
    if (!cellEl) return;
    const [x, y, z] = cellEl.dataset.csCell.split(',').map(Number);
    handleStudioCellClick({ x, y, z }, csBrushMode, csBrushSize);
  });

  $('cs-cell-toggle-active')?.addEventListener('click', () => {
    handleStudioCellClick(csSelectedCell, 'toggle', 1);
  });

  all('[data-cs-pin-turn]').forEach(btn => {
    btn.addEventListener('click', () => {
      all('[data-cs-pin-turn]').forEach(b => b.classList.toggle('active', b === btn));
      csPinTurn = Number(btn.dataset.csPinTurn) || 0;
    });
  });

  $('cs-cell-apply-pin')?.addEventListener('click', () => {
    const modId = $('cs-cell-pin-module')?.value;
    if (!modId) return;
    if (!project.envelope || !project.envelope.enabled) project.envelope = initEnvelope(project);
    project.envelope.activeCells = [...new Set([...project.envelope.activeCells, csSelectedCell.x + ',' + csSelectedCell.y + ',' + csSelectedCell.z])];
    addPin(csSelectedCell.x, csSelectedCell.y, csSelectedCell.z, modId, csPinTurn);
    updateCellStudioInspector(csSelectedCell.x, csSelectedCell.y, csSelectedCell.z);
    if (cellStudioInstance) cellStudioInstance.update(project, csCurrentFloor);
    notify(`Pinned ${modId} at (${csSelectedCell.x}, ${csSelectedCell.y}, ${csSelectedCell.z})`);
  });

  $('cs-cell-remove-pin')?.addEventListener('click', () => {
    project.pins = (project.pins || []).filter(p => !(p.x === csSelectedCell.x && p.y === csSelectedCell.y && p.z === csSelectedCell.z));
    updateCellStudioInspector(csSelectedCell.x, csSelectedCell.y, csSelectedCell.z);
    if (cellStudioInstance) cellStudioInstance.update(project, csCurrentFloor);
    renderRules();
    dirty();
    notify(`Unpinned cell (${csSelectedCell.x}, ${csSelectedCell.y}, ${csSelectedCell.z})`);
  });

  $('summary-module-chips')?.addEventListener('click', event => {
    const card = event.target.closest('[data-summary-mod]');
    if (card && card.dataset.summaryMod) {
      const modId = card.dataset.summaryMod;
      if (project.modules.some(m => m.id === modId)) {
        selectedModule = modId;
        renderLibrary();
        renderModuleEditor();
        $('module-editor')?.scrollIntoView({ behavior: 'smooth' });
      }
    }
  });

  $('btn-export-summary-csv')?.addEventListener('click', () => {
    if (!currentResult || !currentResult.stats || !currentResult.stats.counts) {
      notify('Generate or solve an assembly first before exporting summary.', true);
      return;
    }
    let csv = 'Module ID,Module Name,Placed Count,Percentage of Placed,Seed,Status\n';
    const totalPlaced = currentResult.stats.placed || 1;
    for (const [id, count] of Object.entries(currentResult.stats.counts)) {
      const mod = viewer.modules.get(id) || project.modules.find(m => m.id === id);
      const modName = mod ? mod.name : (id === 'void' ? 'Void' : id);
      const pct = ((count / totalPlaced) * 100).toFixed(1) + '%';
      csv += `"${id}","${modName}",${count},"${pct}",${currentResult.seed},"${currentResult.status}"\n`;
    }
    download(csv, (project.name || 'wfc-assembly') + '-module-bom.csv', 'text/csv');
    notify('Module BOM CSV exported successfully.');
  });

  // Big Viewport & Theater Mode Controls
  $('select-viewport-size')?.addEventListener('change', e => {
    setViewportSize(e.target.value);
  });

  $('btn-viewport-expand')?.addEventListener('click', () => {
    const sequence = ['standard', 'tall', 'huge', 'theater'];
    const nextIdx = (sequence.indexOf(currentViewportSize) + 1) % sequence.length;
    setViewportSize(sequence[nextIdx]);
  });

  $('btn-toggle-theater')?.addEventListener('click', () => {
    setViewportSize(currentViewportSize === 'theater' ? 'tall' : 'theater');
  });

  $('btn-exit-theater')?.addEventListener('click', () => {
    setViewportSize('tall');
  });

  // Open Pictorial Rules in Another Window
  $('btn-open-pictorial-rules')?.addEventListener('click', openPictorialRulesWindow);
  $('btn-open-pictorial-quick')?.addEventListener('click', openPictorialRulesWindow);
  $('btn-header-pictorial-rules')?.addEventListener('click', openPictorialRulesWindow);

  bindCellularStudio();
  window.addEventListener('beforeunload',()=>{worker?.terminate();try{validateProject(project);if(saveTimer)saveDraft(project).catch(()=>{});}catch{}});
}

let currentViewportSize = 'tall';


  // Stage Preset Buttons Handler
  all('.stage-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      all('.stage-btn').forEach(b => {
        b.classList.remove('active');
        b.style.borderColor = '#cbd5e1';
        b.style.background = '#fff';
        b.style.color = '#334155';
      });
      btn.classList.add('active');
      btn.style.borderColor = '#2563eb';
      btn.style.background = '#eff6ff';
      btn.style.color = '#1d4ed8';

      const stage = btn.dataset.stage;
      loadStagePreset(stage);
    });
  });

  // Smooth SubD Surface Toggle Handler
  const btnSubD = $('btn-toggle-subd');
  if (btnSubD) {
    btnSubD.addEventListener('click', () => {
      project.smoothSubD = !project.smoothSubD;
      btnSubD.style.background = project.smoothSubD ? '#7e22ce' : '#fdf4ff';
      btnSubD.style.color = project.smoothSubD ? '#ffffff' : '#7e22ce';
      btnSubD.textContent = project.smoothSubD ? '✓ Smooth SubD Active' : '✨ Smooth SubD Surface';
      viewer.setAppearance(project);
      viewer.dirty = true;
      notify(project.smoothSubD ? 'Smooth SubD minimal surface mode enabled' : 'Faceted sheets mode enabled');
    });
  }

function setViewportSize(sizeMode) {
  currentViewportSize = sizeMode;
  const vp = $('viewport');
  const stage = document.querySelector('.stage');
  if (!vp) return;

  vp.classList.remove('size-standard', 'size-tall', 'size-huge', 'size-theater');
  stage?.classList.remove('theater-mode');

  if (sizeMode === 'theater') {
    vp.classList.add('size-theater');
    stage?.classList.add('theater-mode');
  } else {
    vp.classList.add('size-' + sizeMode);
  }

  if ($('select-viewport-size')) $('select-viewport-size').value = sizeMode;
  if ($('btn-viewport-expand')) {
    const labels = {
      standard: '⤢ Viewport: 560px',
      tall: '⤢ Viewport: 740px',
      huge: '⤢ Viewport: 920px',
      theater: '⛶ Theater View'
    };
    $('btn-viewport-expand').textContent = labels[sizeMode] || '⤢ Big Viewport';
  }

  try {
    localStorage.setItem('wfc_viewport_size', sizeMode);
  } catch (e) {}

  setTimeout(() => {
    viewer?.resize();
    viewer?.render();
  }, 60);
}

function openPictorialRulesWindow() {
  try {
    localStorage.setItem('wfc_pictorial_project', JSON.stringify(project));
  } catch (e) {}
  window.open('assembly_rules.html?v=' + Date.now(), 'wfc_pictorial_rules_window', 'width=1400,height=920,resizable=yes,scrollbars=yes');
  notify('Pictorial rules window opened in separate view.');
}

async function start(){
  try{
    viewer=new Viewer($('viewport'),selectCell);
    viewer.onSculptCell=handleSculptCell;
    viewer.onSelectCellular=handleSelectCellular;
    viewer.onDeselect=()=>{ $('cell-inspector').hidden=true; };
    window.addEventListener('keydown',event=>{
      if(event.key==='Escape'){
        viewer?.clearHighlight();
        $('cell-inspector').hidden=true;
      }
    });
    try{
      const draft=await loadDraft();
      if(draft && Array.isArray(draft.modules) && draft.modules.length === 6){
        migrateProject(draft);
        validateProject(draft);
        project=draft;
        $('draft-status').textContent='Draft restored';
      }
    }catch{}
    project.grid.size = 0.025; // Default to 25 mm
    ensureFaceSocketMode();
    const savedSize = localStorage.getItem('wfc_viewport_size') || 'tall';
    setViewportSize(savedSize);
    renderSettings();bind();document.querySelector('.workspace').inert=false;
    viewer.configure(project);
    showResult(placementPreview(project), project, 'Assembly / 01 · Initializing');
    viewer.fit();
    generate();
  }catch(error){setStatus('Workspace could not start');notify(error.message,true);$('empty-state').hidden=false;}
}
if (typeof document !== "undefined") start();
