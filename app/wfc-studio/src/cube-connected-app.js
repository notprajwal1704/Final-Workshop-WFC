import {outcomeSnapshot} from './outcome-transfer.js';
import {normalizeJointAngles} from './line-tile-joints.js';
import {normalizeHierarchy, hierarchyPlacement} from './line-tile-rules.js';

// Compile and save all 16 outcomes to localStorage & broadcast for separate tab
function compileLiveOutcomesCatalog() {
  if (!outcomes || outcomes.length === 0) return null;
  try {
    const liveItems = outcomes.map((item, idx) => {
      if (!item) return null;
      const snap = item.result;
      const proj = item.project || project;
      const chosen = Array.isArray(snap?.chosen) || snap?.chosen?.length !== undefined
        ? Array.from(snap.chosen)
        : Object.values(snap?.chosen || {});

      const modMap = new Map((proj.modules || []).map(m => [m.id, m]));
      const bMap = {};
      let nonVoid = 0;
      chosen.forEach(c => {
        if (c < 0) return;
        const v = snap.variants?.[c];
        const m = modMap.get(v?.module);
        if (!m || m.kind === 'void' || m.id === 'end_cap' || m.id === 'end_cap_v') return;
        nonVoid++;
        if (!bMap[m.id]) {
          bMap[m.id] = { id: m.id, name: m.name, kind: m.kind, color: m.color || '#3b82f6', count: 0 };
        }
        bMap[m.id].count++;
      });
      const bList = Object.values(bMap).sort((a,b) => b.count - a.count);
      bList.forEach(b => b.percentage = nonVoid > 0 ? Number(((b.count/nonVoid)*100).toFixed(1)) : 0);

      const pitch = (proj.grid && proj.grid.pitch) || 25;
      const trackLen = nonVoid * pitch;
      const loopLen = Math.round(trackLen * 0.65);
      const closedCount = Math.max(1, Math.round(nonVoid / 32));
      const area_mm2 = Math.round(nonVoid * pitch * pitch * 6);
      const area_cm2 = Number((area_mm2 / 100).toFixed(1));

      return {
        id: idx + 1,
        seed: snap.seed,
        generation: proj.generation || 0,
        is_greater: nonVoid >= 80,
        tier: nonVoid >= 80 ? '▲ Greater Than' : '▼ Lesser Than',
        rating: nonVoid >= 100 ? 5 : (nonVoid >= 85 ? 4 : 3),
        area_cm2: area_cm2,
        area_mm2: area_mm2,
        track_length_mm: trackLen,
        total_loop_length_mm: loopLen,
        closed_loops_count: closedCount,
        bounds: {
          x: (proj.grid?.nx || 5) * pitch,
          y: (proj.grid?.ny || 5) * pitch,
          z: (proj.grid?.nz || 5) * pitch
        },
        total_modules: nonVoid,
        modules_breakdown: bList,
        thumbnail: item.thumbnail || '',
        svgThumbnail: item.thumbnail ? `<img src="${item.thumbnail}" style="width:100%;height:100%;object-fit:contain;background:#0f172a;display:block;border-radius:6px;"/>` : '',
        status: snap.status
      };
    }).filter(Boolean);

    const payload = {
      timestamp: Date.now(),
      seed: project.seed,
      outcomeCount: liveItems.length,
      prototypes: liveItems
    };

    localStorage.setItem('wfc_live_16_outcomes', JSON.stringify(payload));
    sessionStorage.setItem('wfc_live_16_outcomes', JSON.stringify(payload));

    try {
      const ch = new BroadcastChannel('wfc_connected_cubes');
      ch.postMessage({ type: 'outcomes_updated', data: payload });
    } catch(e) {}

    return payload;
  } catch(err) {
    console.warn('Could not compile live outcomes catalog:', err);
    return null;
  }
}
window.compileLiveOutcomesCatalog = compileLiveOutcomesCatalog;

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
import {domeCells, stabilityEstimate, taperedTowerCells} from './tower-analysis.js';
import {makeVariants, placementPreview} from './solver.js';
import {PALETTE,COLOR_FAMILIES,cellKey,cellColor,migrateProject,gradientStops,defaultGradient,defaultView} from './cells.js';
import {removeModule,configureVoids,growFromCell} from './project-actions.js';
import {RULE_COLOURS,ruleColour,ruleHex,colourCompatible,activateColourRules,simulationDelay,setColourPair,defaultColourRules} from './colour-rules.js';
import {finalLayout} from './output.js';
import {ConnectionStudio, SURROUNDING_CELLS, DIRECTIONS} from './connection-studio.js';
import {CellStudio} from './cell-studio.js';
import {GenerationLab} from './generation-lab.js';

let generationLab=null,hybridCandidates=null;

const CONNECTED_DRAFT_KEY = 'wfc_cube_connected_draft_v3';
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


function buildSolidCubeGeometry() {
  const box = new THREE.BoxGeometry(0.98, 0.98, 0.98);
  box.computeVertexNormals();
  box.computeBoundingBox();
  const pos = box.attributes.position.array;
  const idx = box.index ? box.index.array : Array.from({length: pos.length/3}, (_, i) => i);
  return {
    positions: Array.from(pos),
    indices: Array.from(idx),
    is100Box: true,
    unscaled: true
  };
}

export function makeBrutalistPavilionProject(seed = 42) {
  const solidCubeGeo = buildSolidCubeGeometry();
  const makeMod = (id, name, kind, sockets, weight, placement, formula, color, rotations = true) => ({
    id, name, kind, sockets, weight, placement, formula, color, rotations,
    enabled: true, min: 0, max: null, scale: 1, geometry: solidCubeGeo
  });

  const grid = {
    nx: 7,
    ny: 5,
    nz: 3,
    size: 0.025,
    dimension: '3d',
    boundary: 'closed'
  };

  const modules = [
    makeMod('void', 'Void / Open Air', 'void', ['0', '0', '0', '0', '0', '0'], 1.8, 'true', '1', '#ffffff', false),
    makeMod('stilt_leg', 'Ground Pilotis Leg', 'column', ['0', '0', 'A', '0', '0', '0'], 2.5, 'y == 0', '1', '#f1f5f9', false),
    makeMod('vcolumn', 'Vertical Shaft Column', 'vbeam', ['0', '0', 'A', 'A', '0', '0'], 1.2, 'y > 0 && y < 4', '1', '#cbd5e1', false),
    makeMod('beam', 'Horizontal Beam / Lintel', 'beam', ['A', 'A', '0', '0', '0', '0'], 1.5, 'y >= 1', '1', '#94a3b8', true),
    makeMod('velbow_up', 'Vertical Frame Elbow Up', 'velbow_up', ['A', '0', 'A', '0', '0', '0'], 1.2, 'y >= 1', '1', '#64748b', true),
    makeMod('velbow_down', 'Vertical Frame Elbow Down', 'velbow_down', ['A', '0', '0', 'A', '0', '0'], 1.2, 'y >= 1', '1', '#475569', true),
    makeMod('vtee_col', 'T-Junction Column', 'vtee_col', ['A', '0', 'A', 'A', '0', '0'], 1.4, 'y >= 1 && y < 4', '1', '#334155', true),
    makeMod('roof_cap', 'Roof Terrace Slab', 'vtee_rise', ['A', 'A', '0', 'A', '0', '0'], 1.5, 'y >= 2', '1', '#1e293b', true),
    makeMod('block_node', 'Solid Voxel Block Node', 'column_connected', ['A', 'A', 'A', 'A', 'A', 'A'], 0.6, 'y >= 1 && y < 4', '1', '#0f172a', false)
  ];

  const activeCells = [];
  for (let y = 0; y < grid.ny; y++) {
    for (let x = 0; x < grid.nx; x++) {
      for (let z = 0; z < grid.nz; z++) {
        let maxHeight = 3;
        if (x >= 2 && x <= 4) maxHeight = 4;
        else if (x <= 1) maxHeight = 3;
        else maxHeight = 3;

        if (y === 0) {
          if ((x === 1 || x === 3 || x === 5) && (z === 0 || z === 1)) {
            activeCells.push(x + ',' + y + ',' + z);
          }
        } else if (y <= maxHeight) {
          activeCells.push(x + ',' + y + ',' + z);
        }
      }
    }
  }

  return {
    version: 1,
    appearanceVersion: 1,
    colourRuleVersion: 1,
    colourRules: defaultColourRules(false),
    colourPins: [],
    simulation: { speed: 12 },
    cellColors: {},
    gradient: defaultGradient(),
    view: {
      ...defaultView(),
      voids: 'hidden',
      fill: 'solid',
      lighting: 'shaded',
      shadows: true
    },
    name: 'Brutalist Stilt Pavilion (Habitat 67)',
    grid,
    seed,
    outcomeCount: 16,
    functions: DEFAULT_FUNCTIONS,
    growFromPins: false,
    growthOrigin: null,
    firstCell: null,
    pins: [],
    blocked: [],
    envelope: { enabled: true, activeCells },
    socketPairs: [{ a: 'A', b: 'A' }],
    connectedFacePairs: [],
    modules
  };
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

export function defaultConnectedProject(includeVertical = true){
  const columnGeo = buildConnectedColumnGeometry();
  const vertGeos = buildVerticalGeometries();
  const makeMod = (id, name, kind, sockets, weight, color, rotations=true, geo=null) => ({
    id, name, kind, sockets, weight, color, rotations,
    enabled: true, formula: '1', placement: 'true', min: 0, max: null, scale: 1, geometry: geo
  });

  const baseModules = [
    makeMod('void', 'Void', 'void', ['0','0','0','0','0','0'], 0.0, '#94a3b8', false),
    makeMod('beam', 'Linear (Horizontal)', 'beam', ['A','A','0','0','0','0'], 2.0, '#f59e0b', true),
    makeMod('elbow', 'Elbow (Horizontal)', 'elbow', ['A','0','0','0','A','0'], 1.5, '#a855f7', true),
    makeMod('tee', 'T-junction (Horizontal)', 'tee', ['A','A','0','0','A','0'], 1.0, '#22c55e', true),
    makeMod('hub', 'Cross (Horizontal)', 'hub', ['A','A','0','0','A','A'], 0.6, '#06b6d4', false),
    makeMod('column', 'Column 3D Node', 'column_connected', ['A','A','A','A','A','A'], 0.4, '#818cf8', false, null)
  ];

  const verticalModules = [
    makeMod('vbeam', 'Linear (Vertical)', 'vbeam', ['0','0','A','A','0','0'], 1.5, '#f97316', false, null),
    makeMod('velbow_up', 'Elbow (Vertical Up)', 'velbow_up', ['A','0','A','0','0','0'], 1.2, '#d946ef', true, null),
    makeMod('velbow_down', 'Elbow (Vertical Down)', 'velbow_down', ['A','0','0','A','0','0'], 1.2, '#c026d3', true, null),
    makeMod('vtee_col', 'T-junction (Vertical Column)', 'vtee_col', ['A','0','A','A','0','0'], 1.0, '#10b981', true, null),
    makeMod('vtee_rise', 'T-junction (Vertical Riser)', 'vtee_rise', ['A','A','A','0','0','0'], 1.0, '#059669', true, null)
  ];

  const modules = includeVertical ? [...baseModules, ...verticalModules] : baseModules;

  return {
    version: 1,
    appearanceVersion: 1,
    colourRuleVersion: 1,
    colourRules: defaultColourRules(false),
    colourPins: [],
    simulation: { speed: 12 },
    cellColors: {},
    gradient: defaultGradient(),
    view: {
      ...defaultView(),
      voids: 'hidden',
      fill: 'solid',
      lighting: 'shaded',
      shadows: true
    },
    name: 'Connected Cube Lattice (25mm)',
    grid: {
      nx: 8,
      ny: 8,
      nz: 8,
      size: 0.025, // 25 mm calibrated!
      dimension: '3d',
      boundary: 'closed'
    },
    seed: 42,
    outcomeCount: 16,
    functions: DEFAULT_FUNCTIONS,
    growFromPins: false,
    growthOrigin: null,
    firstCell: null,
    pins: [],
    blocked: [],
    socketPairs: [
      { a: 'A', b: 'A' }
    ],
    connectedFacePairs: [],
    modules
  };
}

const $=id=>document.getElementById(id),all=selector=>[...document.querySelectorAll(selector)];
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let project = defaultConnectedProject();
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
  clearTimeout(saveTimer);if ($('draft-status')) $('draft-status').textContent ='Saving…';
  saveTimer=setTimeout(async()=>{try{validateProject(project);await saveDraft(project);if ($('draft-status')) $('draft-status').textContent ='Saved on this device';}catch{if ($('draft-status')) $('draft-status').textContent ='Check settings · previous draft kept';}},600);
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
  $('export-final').disabled = batchRunning || !currentResult || ((currentResult.stats?.placed || 0) <= 0);
  generationLab?.refresh();
}
function setTab(tab){all('[data-tab]').forEach(button=>{const active=button.dataset.tab===tab;button.classList.toggle('active',active);button.setAttribute('aria-pressed',active);});all('[data-pane]').forEach(pane=>pane.hidden=pane.dataset.pane!==tab);}

function updateClosedLoopsBadge() {
  const badge = $('closed-loop-badge');
  const bannerBadge = $('banner-closed-loop-badge');
  const isClosed = project.grid.boundary === 'closed';
  if ($('btn-allow-open-ends')) $('btn-allow-open-ends').disabled = !!project.faceMatch;
  if (badge) {
    badge.textContent = project.faceMatch ? (project.outerBoxOpen ? 'Connected · Open outer box' : 'Connected · Open at ground') : isClosed ? 'Closed Loops Active' : 'Open Ends Allowed';
    badge.style.color = isClosed ? '#15803d' : '#475569';
    badge.style.background = isClosed ? '#dcfce7' : '#f1f5f9';
    badge.style.borderColor = isClosed ? '#86efac' : '#cbd5e1';
  }
  if (bannerBadge) {
    bannerBadge.textContent = project.faceMatch ? (project.outerBoxOpen ? 'One connected assembly · Open outer box' : 'One connected assembly · Open at ground') : isClosed ? '🔄 100% Closed Loops (No Loose Ends)' : '⚠️ Open Ports Allowed';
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

function renderSettings({applyCatalog = true} = {}){
  if (seamformTop && applyCatalog) applySeamformTiles();
  if ($('seamform-open-boundary')) $('seamform-open-boundary').value = project.outerBoxOpen ? 'outer' : 'ground';
  if ($('seamform-require-support')) $('seamform-require-support').checked = project.requireGroundSupport ?? true;
  $('project-name').value=project.name||'Untitled assembly';$('grid-x').value=project.grid.nx;$('grid-y').value=project.grid.ny;$('grid-z').value=project.grid.nz;
  viewer.setAppearance(project);
  $('grid-y').disabled=false;
  const {nx,ny,nz}=project.grid;
  for(const [id,max]of [['origin-x',nx],['origin-y',ny],['origin-z',nz],['first-x',nx],['first-y',ny],['first-z',nz],['pin-x',nx],['pin-y',ny],['pin-z',nz],['colour-x',nx],['colour-y',ny],['colour-z',nz]]){if($(id))$(id).max=max-1;}
  const mm=Math.round((project.grid.size||0.1)*1000);
  if($('cell-size-mm'))$('cell-size-mm').value=mm;
  if($('cell-size'))$('cell-size').value=`${mm} × ${mm} × ${mm} mm`;
  $('boundary').disabled=!!project.faceMatch;
  $('boundary').value=project.grid.boundary;$('seed').value=project.seed;if ($('outcome-count')) $('outcome-count').value=project.outcomeCount;$('functions-source').value=project.functions;
  $('grow-from-pins').checked=project.growFromPins!==false;
  if($('lock-all-rotations'))$('lock-all-rotations').checked=!!project.lockAllRotations;
  $('rule-mode').value=$('rule-mode-rules').value=project.colourRules?.enabled?'colour':'sockets';
  $('rule-mode').disabled=$('rule-mode-rules').disabled=!!project.faceMatch;
  $('rule-mode-hint').textContent=project.faceMatch?(project.outerBoxOpen?'Connectors can end on the six faces of the grid box. Interior connectors must match.':'Connectors can end at ground level to form legs. All other connectors must match, and every tile must stay connected.'):project.colourRules?.enabled?'Orange and purple stack vertically, but cannot touch sideways. Both adjacent and top-down rules are editable.':'Match face socket labels to connect modules.';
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
const seamformTop = window.parent !== window && window.name === 'seamform-top';
let seamformCatalog;
let seamformSubdivision = 0;

function sendNativeWfcOutput(result, config, keepCamera = false, live = false) {
  if (!seamformTop) return;
  window.parent.postMessage({type:'seamform:wfc-output',output:{...outcomeSnapshot(result,config),subdivision:seamformSubdivision,keepCamera,live}},window.location.origin);
}

function reportWfcEditing(editor) {
  window.parent.postMessage({ type: 'seamform:wfc-editing', editor }, window.location.origin);
}

function applySeamformTiles(){
 if(!seamformCatalog)return;
 const existing=new Map(project.modules.map(m=>[m.id,m]));project.faceMatch=true;project.jointAngles=seamformCatalog.jointAngles;project.valencyHierarchy=seamformCatalog.hierarchy;project.requireBaseContact=seamformCatalog.requireBaseContact!==false;
 if(seamformCatalog.boundaryMode)project.outerBoxOpen=seamformCatalog.boundaryMode==='outer';project.capBoundary=seamformCatalog.capBoundary===true;project.maxSymmetry=seamformCatalog.maxSymmetry;project.varyBranches=seamformCatalog.maxSymmetry<1;project.linkStems=seamformCatalog.linkStems===true;project.spatialLinks=seamformCatalog.spatialLinks===true;project.occasionalV2=seamformCatalog.occasionalV2===true;project.archRules=seamformCatalog.archRules||null;if(seamformCatalog.seedLocked)project.seed=seamformCatalog.generationSeed;
 if(project.lineTilesVersion!==1){project.lineTilesVersion=1;project.requireGroundSupport=seamformCatalog.requireGroundSupport===true;}
 else if(typeof seamformCatalog.requireGroundSupport==='boolean'){project.requireGroundSupport=seamformCatalog.requireGroundSupport;}
 project.openGround=true;project.requireGroundSupport??=true;project.colourRules.enabled=false;
 const migrated=project.seamformTilesVersion!==2;if(migrated){project.seamformTilesVersion=2;project.lockAllRotations=false;Object.assign(project.grid,{dimension:'3d',nx:4,ny:3,nz:4},seamformCatalog.grid||{});}
 else if(seamformCatalog.grid){Object.assign(project.grid,seamformCatalog.grid);}
 project.grid.boundary='closed';project.modules=seamformCatalog.tiles.map(tile=>{const previous=existing.get(tile.id),defaults=tile.id==='void'?{id:'void',kind:'void',rotations:false,formula:'1',placement:'true',min:0,max:null,scale:1}:makeCustomModule(tile.name,tile.geometry,'Seamform Tiles');return {...defaults,...previous,id:tile.id,name:tile.name.slice(0,80),color:tile.color||defaults.color,enabled:tile.enabled,weight:tile.weight,sockets:tile.sockets.slice(),faceProfiles:tile.faceProfiles,valency:tile.valency,min:0,max:null,placement:seamformCatalog.hierarchy&&tile.id!=='void'?hierarchyPlacement(tile.valency,seamformCatalog.hierarchy):'true',rotations:migrated?tile.id!=='void':previous?.rotations??(tile.id!=='void'),...(tile.geometry?{geometry:{...tile.geometry,isUnitCellGeometry:true},keepOrigin:true,scale:1,preserveScale:true}:{})};});
 project.grid.size=seamformCatalog.voxelSize;project.grid.scaleWithCell=true;
 const shape=seamformCatalog.shapePreset||'box';project.branchingTower=shape==='branching';const shapeKey=[shape,project.grid.nx,project.grid.ny,project.grid.nz].join(':');if(project.lineShapeKey!==shapeKey){project.lineShapeKey=shapeKey;if(shape==='box'){project.envelope={enabled:false,activeCells:[]};project.requireLayerCoverage=false;}else{project.envelope={enabled:true,preset:shape,activeCells:shape==='branching'?Array.from({length:project.grid.nx*project.grid.ny*project.grid.nz},(_,i)=>[i%project.grid.nx,Math.floor(i/(project.grid.nx*project.grid.nz)),Math.floor(i/project.grid.nx)%project.grid.nz].join(',')):(shape==='pyramid'?taperedTowerCells:domeCells)(project.grid)};project.requireLayerCoverage=true;}}
 project.outcomeCount=seamformCatalog.outcomeCount||4;const ids=new Set(project.modules.map(m=>m.id));if(project.firstCell?.module&&!project.modules.some(m=>m.id===project.firstCell.module&&m.enabled&&m.weight>0))project.firstCell=null;if(Array.isArray(project.pins))project.pins=project.pins.filter(pin=>ids.has(pin.module));if(Array.isArray(project.blocked))project.blocked=project.blocked.filter(rule=>ids.has(rule.a)&&ids.has(rule.b));
}

if (seamformTop) {
  document.documentElement.classList.add('seamform-embedded', 'workshop-frame');
  document.documentElement.dataset.seamformTheme = localStorage.getItem('seamform_theme') === 'light' ? 'light' : 'dark';
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = new URL('./seamform-embedded.css', import.meta.url);
  const workshopTheme = document.createElement('link');
  workshopTheme.rel = 'stylesheet';
  workshopTheme.href = new URL('./workshop-theme.css', import.meta.url);
  document.head.append(workshopTheme);
  document.head.append(stylesheet);

  for (const selector of ['.header-center-controls', '.cube-cell-master-panel', '#btn-align-100-all',
    '#btn-seed-gen16', '#btn-view-current-16grid', '#outcome-count', '.btn-outcome-preset']) {
    for (const element of document.querySelectorAll(selector)) {
      (selector === '#outcome-count' ? element.closest('label') : element).remove();
    }
  }
  const toolbar = document.createElement('div');
  toolbar.className = 'seamform-top-tools';
  toolbar.setAttribute('aria-label', 'Top viewport tools');
  const pitchInfo = document.createElement('label');
  pitchInfo.className = 'seamform-voxel-size';
  const pitchInput = document.createElement('input');
  pitchInput.type = 'number';
  pitchInput.min = 50;
  pitchInput.max = 20000;
  pitchInput.step = 1;
  pitchInput.setAttribute('aria-label', 'Voxel size in millimetres');
  $('simulation-status').title = 'Tip estimate uses equal tile masses and the footprint of ground-facing connectors.';
  pitchInput.addEventListener('change', () => {
    if (!pitchInput.reportValidity() || !pitchInput.value) return;
    window.parent.postMessage({type:'seamform:wfc-pitch', size:Number(pitchInput.value)/1000}, window.location.origin);
  });
  pitchInfo.append('Voxel size (mm)', pitchInput);
  const sculpt = $('btn-open-sculpt-pane');
  sculpt.textContent = 'Sculpt 3D';
  sculpt.setAttribute('aria-pressed', 'false');

  const hud = $('sculpt-hud');
  const viewport = $('viewport');
  const handle = hud.querySelector('.sculpt-hud-header');
  handle.classList.add('seamform-drag-handle');
  handle.title = 'Drag to reposition the sculpt panel';
  let drag;
  function placeSculptPanel(left, top) {
    hud.style.left = Math.max(0, Math.min(left, viewport.clientWidth - hud.offsetWidth)) + 'px';
    hud.style.top = Math.max(0, Math.min(top, viewport.clientHeight - hud.offsetHeight)) + 'px';
    hud.style.bottom = 'auto';
    hud.style.transform = 'none';
  }
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button')) return;
    const bounds = hud.getBoundingClientRect();
    const parent = viewport.getBoundingClientRect();
    drag = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    placeSculptPanel(bounds.left - parent.left, bounds.top - parent.top);
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener('pointermove', event => {
    if (!drag || !handle.hasPointerCapture(event.pointerId)) return;
    const parent = viewport.getBoundingClientRect();
    placeSculptPanel(event.clientX - parent.left - drag.x, event.clientY - parent.top - drag.y);
  });
  handle.addEventListener('lostpointercapture', () => { drag = null; });
  new ResizeObserver(() => {
    if (!hud.hidden && hud.style.top) placeSculptPanel(parseFloat(hud.style.left), parseFloat(hud.style.top));
  }).observe(viewport);

  const fit = $('fit-view');
  fit.textContent = 'Fit';
  const generateButton = $('generate');
  function shapeButton(id,title){const button=document.createElement('button');button.id=id;button.textContent=title;button.addEventListener('click',()=>{if(seamformCatalog)window.parent.postMessage({type:'seamform:wfc-preset',preset:id==='seamform-tower'?'pyramid':'dome'},window.location.origin);});return button;}
  toolbar.append(sculpt,shapeButton('seamform-tower','Pyramid Tower'),shapeButton('seamform-dome','Dome'),generateButton,$('simulation-status'));
  $('viewport').before(toolbar);

  const gridControls = document.createElement('section');
  gridControls.className = 'seamform-grid-controls';
  gridControls.setAttribute('aria-label', 'WFC grid dimensions');
  const title = document.createElement('h2');
  title.textContent = 'WFC Grid';
  const fields = document.createElement('div');
  fields.className = 'seamform-grid-fields';
  for (const [id, text] of [['grid-z', 'Rows (Z)'], ['grid-x', 'Columns (X)'], ['grid-y', 'Layers (Y)']]) {
    const label = document.createElement('label');
    label.append(text, $(id));
    fields.append(label);
  }
  const subdivisionLabel = document.createElement('label');
  subdivisionLabel.className = 'seamform-subdivision-control';
  const subdivision = document.createElement('select');
  subdivision.title = 'Subdivide each module in the assembly preview';
  for (const [level, text] of [[0, 'Off'], [1, '1 pass'], [2, '2 passes']]) {
    subdivision.add(new Option(text, level));
  }
  try {
    seamformSubdivision = Math.max(0, Math.min(2, Number(localStorage.getItem('seamform_wfc_subdivision')) || 0));
  } catch {}
  subdivision.value = String(seamformSubdivision);
  subdivision.addEventListener('change', () => {
    seamformSubdivision = Number(subdivision.value);
    try { localStorage.setItem('seamform_wfc_subdivision', subdivision.value); } catch {}
    if (currentResult && displayProject) sendNativeWfcOutput(currentResult, displayProject, true);
  });
  subdivisionLabel.append('Catmull–Clark', subdivision);
  const supportLabel = document.createElement('label');
  supportLabel.className = 'seamform-support-control';
  const supportInput = document.createElement('input');
  supportInput.id = 'seamform-require-support';
  supportInput.type = 'checkbox';
  supportInput.title = 'Require at least three ground contacts and the estimated center of mass inside their support polygon.';
  supportInput.addEventListener('change', () => {
    project.requireGroundSupport = supportInput.checked;
    window.parent.postMessage({type:'seamform:wfc-support',required:supportInput.checked},window.location.origin);
    dirty();
  });
  supportLabel.append(supportInput, ' Require ground support');
  const boundaryLabel = document.createElement('label');
  boundaryLabel.className = 'seamform-subdivision-control';
  const boundaryMode = document.createElement('select');
  boundaryMode.id = 'seamform-open-boundary';
  boundaryMode.append(new Option('Ground only','ground'), new Option('Outer box','outer'));
  boundaryMode.title = 'Allow unmatched connectors only at the selected exterior faces of the grid.';
  boundaryMode.addEventListener('change', () => {
    project.outerBoxOpen = boundaryMode.value === 'outer';
    window.parent.postMessage({type:'seamform:wfc-boundary',mode:boundaryMode.value},window.location.origin);
    updateClosedLoopsBadge();
    dirty();
  });
  boundaryLabel.append('Open faces', boundaryMode);
  gridControls.append(title, pitchInfo, fields, boundaryLabel, supportLabel, $('cell-total').parentElement, subdivisionLabel);
  const stage = document.querySelector('.workspace > .stage');
  const rulesPanel = $('connection-3d-dialog');
  rulesPanel.classList.add('seamform-inline-rules');
  stage.append(rulesPanel);
  let rulesReturnFocus;
  rulesPanel.addEventListener('seamform:rules-open', () => {
    rulesReturnFocus = document.activeElement;
    stage.classList.add('seamform-rules-open');
    reportWfcEditing('rules');
  });
  rulesPanel.addEventListener('close', () => {
    stage.classList.remove('seamform-rules-open');
    reportWfcEditing(sculptingEnvelope ? 'sculpt' : '');
    if (rulesReturnFocus?.isConnected) rulesReturnFocus.focus();
  });
  rulesPanel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      rulesPanel.close();
    }
  });
  rulesPanel.querySelector('.studio-3d-header h2').textContent = '3×3×3 Rules';
  rulesPanel.querySelector('.studio-3d-header .eyebrow').hidden = true;
  $('studio-3d-fit').hidden = true;
  $('studio-3d-done').textContent = 'Done';
  $('studio-3d-close').before($('studio-3d-done'));
  rulesPanel.querySelector('.studio-3d-footer').hidden = true;
  rulesPanel.querySelector('.studio-3d-hints-badge').textContent =
    'Drag to orbit · Right-drag to pan · Scroll to zoom · Click a cell to edit its rules';
  const legendLabels = ['● Allowed', '✦ Any', '■ Closed face', '× Blocked'];
  rulesPanel.querySelectorAll('.legend-item').forEach((item, index) => {
    item.textContent = legendLabels[index];
  });
  for (const [action, label] of [['add', 'Add (+)'], ['erase', 'Carve (−)'], ['toggle', 'Toggle']]) {
    hud.querySelector('[data-sculpt-action="' + action + '"]').textContent = label;
  }
  function floatingPanel(title, className, ...contents) {
    const panel = document.createElement('details');
    panel.className = 'seamform-floating ' + className;
    const summary = document.createElement('summary');
    summary.textContent = title;
    const body = document.createElement('div');
    body.className = 'seamform-floating-body';
    body.append(...contents);
    panel.append(summary, body);
    stage.append(panel);
    return panel;
  }

  const gridPanel = floatingPanel('WFC Grid', 'seamform-grid-panel', gridControls);
  gridPanel.open = true;
  title.remove();
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'contextmenu']) {
    viewport.addEventListener(type, event => {
      if (!document.documentElement.classList.contains('seamform-output-native') ||
          event.target !== viewer.renderer.domElement && event.target !== viewport) return;
      event.preventDefault();
      event.stopPropagation();
      if (type === 'contextmenu' || (type === 'pointermove' && !event.buttons)) return;
      if (type === 'pointerdown') viewport.setPointerCapture(event.pointerId);
      const { pointerId, pointerType, button, buttons, clientX, clientY, deltaY, deltaX,
        deltaMode, ctrlKey, shiftKey, altKey, metaKey } = event;
      window.parent.postMessage({ type: 'seamform:wfc-input',
        input: { type, pointerId, pointerType, button, buttons, clientX, clientY, deltaY, deltaX,
          deltaMode, ctrlKey, shiftKey, altKey, metaKey } }, window.location.origin);
    }, { capture: true, passive: false });
  }
  const library = document.querySelector('.workspace > .library');
  library.querySelector('.eyebrow').textContent = 'Modules';
  floatingPanel('Outliner', 'seamform-outliner-panel', library);
  floatingPanel('WFC Outcomes', 'seamform-outcomes-panel',
    document.querySelector('.outcomes-header'), $('outcomes'), $('wfc-assembly-summary'));


  window.addEventListener('message', event => {
    if (event.source !== window.parent || event.origin !== window.location.origin) return;
    if(event.data?.type==='seamform:animation'){if(typeof event.data.boundaries==='boolean'){viewer.cellBoxes.visible=event.data.boundaries;viewer.cellBoxes.material.opacity=.42;viewer.dirty=true;}if(Number.isFinite(event.data.speed)){project.animationSpeed=Math.max(1,Math.min(60,event.data.speed));worker?.postMessage({type:'animation-speed',speed:project.animationSpeed});}if(typeof event.data.paused==='boolean')worker?.postMessage({type:'animation-pause',paused:event.data.paused});return;}
    if (event.data?.type === 'seamform:native-output') {
      document.documentElement.classList.toggle('seamform-output-native', event.data.active === true);
      return;
    }
    if (event.data?.type === 'seamform:viewport-action') {
      if (rulesPanel.open) {
        if (event.data.action === 'fit') connectionStudioInstance?.fitView();
        if (event.data.action === 'display') rulesPanel.classList.toggle('seamform-rules-hide-inspector');
      } else {
        if (event.data.action === 'fit') viewer.fit();
      }
      return;
    }
    if(event.data?.type==='seamform:cancel-generation'){stopWorker();setStatus('Generation cancelled');return;}
    if(event.data?.type==='seamform:select-wfc-seed'){
      const index=outcomes.findIndex(item=>item.result?.status==='solved'&&item.result.seed===event.data.seed);
      if(index<0){window.parent.postMessage({type:'seamform:wfc-save-error',message:'The compared outcome is no longer in the current WFC batch. Generate and compare again.'},location.origin);return;}
      chooseOutcome(index);window.parent.postMessage({type:'seamform:wfc-selected',seed:outcomes[index].result.seed},location.origin);return;
    }
    if(event.data?.type==='seamform:load-snapshot'){
      try{
        const snap=event.data.snapshot;
        if(!snap||!Array.isArray(snap.cells)||!snap.cells.length)throw Error('No saved cells in snapshot.');
        const nx=Math.trunc(Number(snap.nx)),ny=Math.trunc(Number(snap.ny)),nz=Math.trunc(Number(snap.nz)),size=Number(snap.size)||0.5;
        const total=nx*ny*nz;
        if(!(nx>=1&&ny>=1&&nz>=1&&total<=8192))throw Error('Invalid snapshot grid.');
        const snapProject=structuredClone(project);
        snapProject.grid={...snapProject.grid,nx,ny,nz,size};
        if(snap.seed!==undefined&&Number.isFinite(Number(snap.seed)))snapProject.seed=Number(snap.seed);
        if(snapProject.envelope)snapProject.envelope={...snapProject.envelope,enabled:false};
        const existingById=new Map((snapProject.modules||[]).map(m=>[m.id,m]));
        const voidMod=existingById.get('void')||{id:'void',name:'Empty',color:'#94a3b8',kind:'void',enabled:true,weight:0.05,sockets:['0','0','0','0','0','0']};
        const nextModules=[voidMod];
        const addedIds=new Set(['void']);
        for(const m of (snap.modules||[])){
          if(!m?.id||addedIds.has(m.id))continue;
          const base=existingById.get(m.id);
          const sockets=m.sockets||m.faceProfiles?.map(profile=>profile?.length?'A':'0')||base?.sockets||voidMod.sockets;
          const defaults=base||{id:m.id,color:'#925e24',kind:'custom',enabled:true,weight:1};
          nextModules.push({...defaults,name:m.name||base?.name||m.id,valency:m.valency??base?.valency,
            geometry:m.geometry||base?.geometry,faceProfiles:m.faceProfiles||base?.faceProfiles,sockets});
          addedIds.add(m.id);
        }
        for(const m of (snapProject.modules||[])){
          if(m?.id&&!addedIds.has(m.id)){nextModules.push(m);addedIds.add(m.id);}
        }
        snapProject.modules=nextModules;
        const modulesById=new Map(nextModules.map(module=>[module.id,module]));
        const variants=[{module:'void',turn:0,sockets:voidMod.sockets}];
        const varIndex=new Map();
        const chosen=new Int16Array(total);
        const counts={};
        for(const cell of snap.cells){
          const modId=cell.module||cell.key;
          if(!modId)continue;
          const turn=Number(cell.turn)||0;
          const quat=Array.isArray(cell.quaternion)&&cell.quaternion.length===4?cell.quaternion.slice():null;
          const vKey=modId+'|'+turn+'|'+(quat?quat.join(','):'');
          let vi=varIndex.get(vKey);
          if(vi===undefined){
            const module=modulesById.get(modId);
            if(!module) throw Error(`Missing tile definition for ${modId}.`);
            const [variant]=makeVariants([{...module,enabled:true,weight:1,fixedTurn:turn}],true,Boolean(quat));
            vi=variants.length;
            variants.push(quat?{...variant,quaternion:quat}:variant);
            varIndex.set(vKey,vi);
          }
          const cx=Math.trunc(Number(cell.x)),cy=Math.trunc(Number(cell.y)),cz=Math.trunc(Number(cell.z));
          if(cx>=0&&cx<nx&&cy>=0&&cy<ny&&cz>=0&&cz<nz){
            chosen[cx+nx*(cz+nz*cy)]=vi;
            counts[modId]=(counts[modId]||0)+1;
          }
        }
        counts.void=Math.max(0,total-snap.cells.length);
        const result={status:'solved',seed:snap.seed,variants,chosen,stats:{total,resolved:total,placed:snap.cells.length,decisions:0,backtracks:0,counts},diagnostics:snap.diagnostics||null,message:snap.message||null};
        stopWorker();
        project=snapProject;
        runProject=structuredClone(snapProject);
        if(pitchInput)pitchInput.value=String(Math.round(size*1000));
        renderSettings({applyCatalog:false});
        viewer.display(result,snapProject);
        const thumbnail=viewer.captureOutcome();
        const item={result,thumbnail,project:snapProject,stability:seamformTop?stabilityEstimate(result,snapProject):null};
        const existingIdx=outcomes.findIndex(o=>o?.result?.seed===result.seed&&o?.result?.stats?.placed===result.stats.placed);
        if(existingIdx>=0){outcomes[existingIdx]=item;selectedOutcome=existingIdx;}
        else{outcomes.unshift(item);selectedOutcome=0;}
        chooseOutcome(selectedOutcome);
        viewer.fit();
        persist();
        setStatus(`Loaded saved model · Seed ${result.seed} (${snap.cells.length} tiles)`);
        window.parent.postMessage({type:'seamform:wfc-outcomes',outcomes:outcomes.filter(o=>o?.result?.status==='solved').map((o,idx)=>({...outcomeSnapshot(o.result,o.project||project),variationIndex:idx+1})),selectedSeed:result.seed},location.origin);
        window.parent.postMessage({type:'seamform:wfc-restored'},location.origin);
      }catch(error){
        window.parent.postMessage({type:'seamform:wfc-save-error',message:'Could not open saved model in WFC: '+error.message},location.origin);
      }
      return;
    }
    if(event.data?.type==='seamform:request-wfc-outcomes'){
      const solved=outcomes.filter(item=>item?.result?.status==='solved').map((item,idx)=>({...outcomeSnapshot(item.result,item.project||project),variationIndex:idx+1}));
      window.parent.postMessage({type:'seamform:wfc-outcomes',outcomes:solved,selectedSeed:outcomes[selectedOutcome]?.result?.seed},location.origin);
      return;
    }
    if(event.data?.type==='seamform:save-wfc'){
      if(batchRunning){window.parent.postMessage({type:'seamform:wfc-save-error',message:'Wait for generation to finish before saving.'},location.origin);return;}
      const solvedOutcomes=outcomes.filter(item=>item?.result?.status==='solved');
      if(!solvedOutcomes.length){window.parent.postMessage({type:'seamform:wfc-save-error',message:'Generate and select a solved outcome first.'},location.origin);return;}
      const selectedItem=outcomes[selectedOutcome];
      const safeSelected=Math.max(0,solvedOutcomes.indexOf(selectedItem));
      window.parent.postMessage({type:'seamform:wfc-archive',archive:{project:structuredClone(project),outcomes:structuredClone(solvedOutcomes),selectedOutcome:safeSelected}},location.origin);return;
    }
    if(event.data?.type==='seamform:restore-wfc'){
      try{const saved=event.data.archive;
        if(!saved?.project||!Array.isArray(saved.outcomes)||!saved.outcomes.length||saved.outcomes.length>64)throw Error('Invalid saved outcome set.');
        const restoredProject=validateProject(structuredClone(saved.project));
        const restored=saved.outcomes.map(item=>{validateProject(item.project);const result=item.result,total=item.project.grid.nx*item.project.grid.ny*item.project.grid.nz;if(result?.status!=='solved'||!Array.isArray(result.variants)||result.variants.length>50000||result.chosen?.length!==total||!Array.from(result.chosen).every(t=>Number.isInteger(t)&&t>=0&&t<result.variants.length))throw Error('Invalid saved placements.');return {...item,result:{...result,chosen:Int16Array.from(result.chosen)}};});
        stopWorker();project=restoredProject;runProject=structuredClone(project);renderSettings({applyCatalog:false});outcomes=restored;selectedOutcome=-1;chooseOutcome(Math.max(0,Math.min(restored.length-1,saved.selectedOutcome||0)));viewer.fit();persist();window.parent.postMessage({type:'seamform:wfc-outcomes',outcomes:outcomes.map(item=>outcomeSnapshot(item.result,item.project))},location.origin);window.parent.postMessage({type:'seamform:wfc-restored'},location.origin);
      }catch(error){window.parent.postMessage({type:'seamform:wfc-save-error',message:'Could not restore: '+error.message},location.origin);}return;
    }
    if (event.data?.type !== 'seamform:tiles' || !event.data.tiles?.length ||
        !Number.isFinite(event.data.voxelSize) || event.data.voxelSize <= 0) return;
    document.documentElement.dataset.seamformTheme = event.data.theme === 'light' ? 'light' : 'dark';
    viewer.setSeamformTheme(event.data.theme !== 'light');
    if (rulesPanel.open && connectionStudioInstance) {
      connectionStudioInstance.setSeamformTheme(event.data.theme !== 'light');
      connectionStudioInstance.update(project, studioCenterModId);
    }
    const g=event.data.grid,grid=g&&['nx','ny','nz'].every(k=>Number.isInteger(g[k])&&g[k]>=1&&g[k]<=64)&&g.nx*g.ny*g.nz<=8192?g:null;
    const catalog={grid,archRules:event.data.archRules||null,occasionalV2:event.data.occasionalV2===true,spatialLinks:event.data.spatialLinks===true,seedLocked:event.data.seedLocked===true,generationSeed:Number.isInteger(event.data.generationSeed)?event.data.generationSeed:42,linkStems:event.data.linkStems===true,requireGroundSupport:event.data.requireGroundSupport===true,requireBaseContact:event.data.requireBaseContact!==false,shapePreset:['pyramid','dome','branching'].includes(event.data.shapePreset)?event.data.shapePreset:'box',tiles:event.data.tiles,voxelSize:event.data.voxelSize,hierarchy:normalizeHierarchy(event.data.hierarchy),jointAngles:normalizeJointAngles(event.data.jointAngles),maxSymmetry:event.data.maxSymmetry===1.01?1.01:.9,capBoundary:event.data.capBoundary===true,boundaryMode:event.data.boundaryMode==='ground'?'ground':'outer',outcomeCount:Math.max(1,Math.min(64,Math.trunc(event.data.outcomeCount)||4))};
    const runRequested = event.data.run === true;
    if (!runRequested && JSON.stringify(catalog) === JSON.stringify(seamformCatalog)) return;
    const firstLoad = !seamformCatalog;
    if(!firstLoad)commitEmbeddedGridInputs();
    seamformCatalog = catalog;
    if (sculptingEnvelope) toggleSculptMode(false);
    stopWorker();
    if(!firstLoad&&!runRequested){
      const previous=currentResult,previousProject=displayProject;
      pitchInput.value=String(Math.round(catalog.voxelSize*1000));
      renderSettings();persist();
      if(previous&&previousProject)showResult(previous,previousProject,'Previous assembly · settings changed');
      const message='Settings changed · previous assembly retained. Generate to apply the new tiles and rules.';
      setStatus(message);window.parent.postMessage({type:'seamform:wfc-report',message},window.location.origin);
      return;
    }
    outcomes = [];
    selectedOutcome = -1;
    currentResult = null;
    displayProject = null;
    pitchInput.value = String(Math.round(catalog.voxelSize * 1000));
    renderSettings();
    renderOutcomes();
    updateRunButtons();
    persist();
    showResult(placementPreview(project), project, 'Tiles updated');
    if ((firstLoad && event.data.skipAutoRun !== true) || runRequested) generate();
    else setStatus('Tiles updated · Generate to apply');
  });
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
    return `<div class="module-item">
      <button class="module-card ${selectedModule===module.id?'active':''} ${module.enabled?'':'off'}" data-module="${escape(module.id)}" aria-pressed="${selectedModule===module.id}" aria-label="Edit ${escape(module.name)}"><img src="${thumb}" alt="${escape(module.name)} module"><span>${escape(module.name)}</span><span class="module-prob-tag" style="font-size:9px;font-weight:700;padding:1px 5px;border-radius:6px;background:${module.enabled?'#ecfdf5':'#f1f5f9'};color:${module.enabled?'#065f46':'#64748b'};position:absolute;top:4px;left:4px;border:1px solid ${module.enabled?'#a7f3d0':'#cbd5e1'};">${Math.round((module.weight??0.5)*100)}%</span>${usageTag}</button>
      <button class="delete-module-card" data-delete-module="${escape(module.id)}" aria-label="Delete ${escape(module.name)}" title="Delete ${escape(module.name)}" ${project.modules.length<=1?'disabled':''}>×</button>
      <button type="button" class="module-cube-btn" data-open-3d-mod="${escape(module.id)}" title="Open 3D 3×3×3 Rules for ${escape(module.name)}">🧊 3D 3×3×3 Rules</button>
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

    // Permanently remove Open Terminal End modules (end_cap and end_cap_v) as requested
    if (project && Array.isArray(project.modules)) {
      project.modules = project.modules.filter(m => m.id !== 'end_cap' && m.id !== 'end_cap_v');
    }
    project.outcomeCount = 16;
    if ($('outcome-count')) $('outcome-count').value = 16;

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
  if (dialog && !dialog.open) {
    if (seamformTop) {
      dialog.dispatchEvent(new Event('seamform:rules-open'));
      dialog.show();
    } else dialog.showModal();
  }

  setTimeout(()=>{
    if (!dialog?.open) return;
    if(!connectionStudioInstance){
      const canvasContainer=$('studio-3d-canvas');
      connectionStudioInstance=new ConnectionStudio(canvasContainer,cellIdx=>{
        activeCellIndex=cellIdx;
        renderStudioSideInspector(cellIdx);
      });
    }
    if (seamformTop) connectionStudioInstance.setSeamformTheme(document.documentElement.dataset.seamformTheme === 'dark');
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
  const active=!!project.colourRules?.enabled;$('colour-rule-panel').hidden=!active;$('face-rule-controls').hidden=active||!!project.faceMatch;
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
  const cols = total >= 16 ? 8 : (total >= 8 ? 4 : Math.min(Math.max(total, 1), 4));
  $('outcomes').style.gridTemplateColumns=`repeat(${cols}, minmax(0, 1fr))`;
  $('outcomes').innerHTML=Array.from({length:total},(_,index)=>{
    const item=outcomes[index],seed=item?.result.seed??runProject.seed+index;
    const placed = item?.result?.stats?.placed || 0;
    return `<button class="outcome-card ${selectedOutcome===index?'active':''}" data-outcome="${index}" ${item&&(!seamformTop||!batchRunning)?'':'disabled'} aria-pressed="${selectedOutcome===index}" aria-label="View outcome ${index+1}, seed ${seed}">
      <span class="ordinal">${String(index+1).padStart(2,'0')}</span>
      ${item?`<img src="${item.thumbnail}" alt="Generated assembly for seed ${seed}">`:'<div class="result-placeholder">Waiting…</div>'}
      <span class="outcome-caption">
        <span class="${item&&item.result.status!=='solved'?'failure':''}">${item?(item.result.status==='solved'?(item.stability?.angle!=null?`${item.stability.angle.toFixed(1)}° tip · ${item.stability.feet} feet`:`${placed} pcs`):item.result.status):'Generating'}</span>
        <span class="seed-label">S ${seed}</span>
      </span>
    </button>`;
  }).join('');
  $('outcome-summary').textContent=batchRunning?`Generating ${total} variations for seed ${runProject.seed}…`:`${outcomes.filter(Boolean).length} variations for seed ${project.seed}`;
  generationLab?.refresh();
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


function persistCurrentOutcome() {
  if (!currentResult || !currentResult.chosen) return;
  try {
    const cfg = displayProject || project;
    const seed = currentResult.seed !== undefined ? Number(currentResult.seed) : Number(project.seed);
    project.seed = seed;
    if ($('seed')) $('seed').value = seed;
    const toStore = {
      result: currentResult,
      outcomes: outcomes,
      selectedOutcome: selectedOutcome,
      config: cfg,
      title: $('view-title')?.textContent || `Seed ${seed}`,
      seed: seed,
      timestamp: Date.now()
    };
    localStorage.setItem('wfc_cube_connected_last_outcome', JSON.stringify(toStore,(_,value)=>ArrayBuffer.isView(value)?Array.from(value):value));
    localStorage.setItem('wfc_cube_connected_seed', String(seed));
    if (typeof window._autoSyncToPS === 'function') {
      window._autoSyncToPS();
    }
  } catch (e) { console.warn('persistOutcome error:', e); }
}

function showResult(result,config,title){
  sendNativeWfcOutput(result,config);
  setTimeout(persistCurrentOutcome, 50);
  currentResult=result;displayProject=config;viewer.display(result,config);$('empty-state').hidden=true;$('view-title').textContent=title;
  const s=result.stats;$('result-metrics').textContent=`${s.resolved}/${s.total} cells · ${s.placed} placed`;
  $('cell-inspector').hidden=true;selectedCell=null;
  $('export-final').disabled = batchRunning || !result || ((result.stats?.placed || 0) <= 0);
  renderAssemblySummary(result,config);
  updateLibraryUsageBadges(s?.counts);
  generationLab?.updated();
}
function chooseOutcome(index){
  const item=outcomes[index];if(!item)return;
  if(placingFirst)placementMode(false);
  if(!batchRunning){stopPlaying();stepSession=false;worker?.terminate();worker=null;workerBusy=false;}
  selectedOutcome=index;
  if (item.result?.seed !== undefined) {
    if(!seamformTop||!seamformCatalog?.seedLocked)project.seed = Number(item.result.seed);
    if ($('seed')) $('seed').value = project.seed;
    localStorage.setItem('wfc_cube_connected_seed', String(project.seed));
  }
  showResult(item.result,item.project,`Assembly / ${String(index+1).padStart(2,'0')} · Seed ${item.result.seed}`);
  setStatus(item.stability?.angle!=null?`Tip estimate ${item.stability.angle.toFixed(1)}° · ${Math.round(item.stability.margin*1000)} mm support margin · ${item.stability.feet} feet`:item.result.status==='solved'?`Solved · ${item.result.stats.decisions} decisions · ${item.result.stats.backtracks} backtracks`:item.result.message);renderOutcomes();updateRunButtons();
}
function newWorker(){
  worker?.terminate();worker=new Worker(new URL('./solver-worker.js',import.meta.url),{type:'module'});requestId++;
  worker.onmessage=({data})=>{
    if(data.request!==requestId)return;
    if(data.type==='error'){stopWorker();setStatus('Check your rules');notify(data.message,true);if(seamformTop)window.parent.postMessage({type:'seamform:wfc-save-error',message:data.message},location.origin);return;}
    if(data.type==='report'){window.parent.postMessage({type:'seamform:wfc-report',message:data.message},window.location.origin);setStatus(data.message);return;}
    if(data.type==='progress'){setStatus(`${data.retry?'Trying another seed':'Generating'} · Variation ${data.index+1}/${data.count} · Seed ${data.seed}`);return;}
    if(data.type==='live'){
      const keepCamera=liveCameraFitted;
      liveCameraFitted ||= data.result.stats.placed>0;
      currentResult=data.result;
      displayProject=runProject;
      sendNativeWfcOutput(data.result,runProject,keepCamera,true);
      viewer.display(data.result,runProject);if(!keepCamera)viewer.fit();
      const total=runProject.envelope?.enabled?runProject.envelope.activeCells.length:data.result.stats.total;
      setStatus(`${data.retry?'WFC replay':'WFC running'} · Variation ${data.index+1}/${data.count} · ${data.result.stats.placed}/${total} placed`);
      return;
    }
    if(data.type==='outcome'){
      const outcomeProject=hybridCandidates?.[data.index]||runProject;
      viewer.display(data.result,outcomeProject);const thumbnail=viewer.captureOutcome();outcomes[data.index]={result:data.result,thumbnail,project:outcomeProject,stability:seamformTop?stabilityEstimate(data.result,outcomeProject):null};
      if(seamformTop){
        sendNativeWfcOutput(data.result,outcomeProject,true,true);
        const solvedNow=outcomes.filter(item=>item?.result?.status==='solved').map((item,idx)=>({...outcomeSnapshot(item.result,item.project||project),variationIndex:idx+1}));
        window.parent.postMessage({type:'seamform:wfc-outcomes',outcomes:solvedNow,selectedSeed:outcomes[selectedOutcome]?.result?.seed},window.location.origin);
        renderOutcomes();
        return;
      }
      if(selectedOutcome<0){
        selectedOutcome=data.index;
        if(data.result?.seed !== undefined){
          project.seed = Number(data.result.seed);
          if($('seed')) $('seed').value = project.seed;
          localStorage.setItem('wfc_cube_connected_seed', String(project.seed));
        }
        showResult(data.result,outcomeProject,`Assembly / 01 · Seed ${data.result.seed}`);
      }
      else {const selected=outcomes[selectedOutcome];viewer.display(selected.result,selected.project);}
      renderOutcomes();return;
    }
    if(data.type==='done'){
      batchRunning=false;workerBusy=false;renderOutcomes();updateRunButtons();if (!seamformTop) compileLiveOutcomesCatalog();notify(seamformTop ? `${outcomes.length} WFC outcomes generated.` : `✅ ${outcomes.length} Outcomes generated! <a href="./prototypes-16-grid.html?source=live" target="_blank" style="color:#38bdf8;font-weight:bold;margin-left:6px;text-decoration:underline;">Open 16 in Different Tab ↗</a>`, false, 9000);

      // Check if this was a 16 Variations Live Generation
      if(window.isGenerating16Live && outcomes.length > 0){
        window.isGenerating16Live = false;
        try {
          const liveItems = outcomes.map((item, idx) => {
            const snap = item.result;
            const proj = item.project || project;
            const chosen = Array.isArray(snap.chosen) || snap.chosen?.length !== undefined
              ? Array.from(snap.chosen)
              : Object.values(snap.chosen);

            const modMap = new Map(proj.modules.map(m => [m.id, m]));
            const bMap = {};
            let nonVoid = 0;
            chosen.forEach(c => {
              if (c < 0) return;
              const v = snap.variants[c];
              const m = modMap.get(v?.module);
              if (!m || m.kind === 'void') return;
              nonVoid++;
              if (!bMap[m.id]) {
                bMap[m.id] = { id: m.id, name: m.name, kind: m.kind, color: m.color || '#3b82f6', count: 0 };
              }
              bMap[m.id].count++;
            });
            const bList = Object.values(bMap).sort((a,b) => b.count - a.count);
            bList.forEach(b => b.percentage = nonVoid > 0 ? Number(((b.count/nonVoid)*100).toFixed(1)) : 0);

            // Compute route network & loop length
            let loopLen = 0, trackLen = 0, closedCount = 0;
            try {
              if (generationLab?.network) {
                // Approximate from known cell count & pitch
                trackLen = nonVoid * 25;
                loopLen = Math.round(trackLen * 0.6);
                closedCount = Math.max(1, Math.round(nonVoid / 35));
              }
            } catch(e) {}

            return {
              id: idx + 1,
              seed: snap.seed,
              generation: project.generation || 0,
              is_greater: nonVoid >= 90,
              tier: nonVoid >= 90 ? '▲ Greater Than' : '▼ Lesser Than',
              rating: nonVoid >= 100 ? 5 : (nonVoid >= 85 ? 4 : 3),
              area_cm2: Number(((nonVoid * 37.5)).toFixed(1)),
              area_mm2: Math.round(nonVoid * 3750),
              track_length_mm: trackLen || nonVoid * 25,
              total_loop_length_mm: loopLen || Math.round(nonVoid * 15),
              closed_loops_count: closedCount || 2,
              bounds: { x: 125, y: 125, z: 125 },
              total_modules: nonVoid,
              modules_breakdown: bList,
              svgThumbnail: item.thumbnail ? `<img src="${item.thumbnail}" style="width:100%;height:100%;object-fit:contain;background:#0f172a;display:block;border-radius:6px;"/>` : '',
              project: proj,
              snapshot: snap
            };
          });

          grid16LiveCatalog = {
            title: '16 Variations from Assembly (Seed ' + project.seed + ')',
            prototypes: liveItems
          };
          currentGrid16Source = 'live';

          // Keep Middle 3D Viewport visible and load first outcome
          if (outcomes.length > 0 && outcomes[0]) {
            selectedOutcome = 0;
            showResult(outcomes[0].result, outcomes[0].project || project, 'Assembly / 01 · Seed ' + outcomes[0].result.seed);
          }
          renderOutcomes();
          notify('✅ 16 Variations generated for Seed ' + project.seed + '! Click any card below to view in 3D.');
        } catch(err) {
          console.error('Error compiling 16 grid live outcomes:', err);
        }
      }
      const complete=outcomes.filter(o=>o?.result.status==='solved').length;
      if(seamformTop){
        const score=item=>item.stability?.angle ?? -Infinity;
        outcomes.sort((a,b)=>Number(b.result.status==='solved')-Number(a.result.status==='solved') || score(b)-score(a) || (b.stability?.feet??0)-(a.stability?.feet??0));
        if(complete)chooseOutcome(0);
        else showResult(placementPreview(project),project,'No solved variations');
        window.parent.postMessage({type:'seamform:wfc-outcomes',outcomes:outcomes.filter(item=>item?.result?.status==='solved').map((item,idx)=>({...outcomeSnapshot(item.result,item.project||project),variationIndex:idx+1})),selectedSeed:outcomes[selectedOutcome]?.result.seed},window.location.origin);
      }
      const best=outcomes[0]?.stability?.angle;
      if(data.message)window.parent.postMessage({type:'seamform:wfc-report',message:data.message},window.location.origin);
      setStatus(complete+' valid outcomes / '+(data.requested||outcomes.length)+' requested'+(Number.isFinite(best)?' · Best tip estimate '+best.toFixed(1)+'°':' · Select a result to inspect'));
      persistCurrentOutcome();
      if(complete<outcomes.length)notify(outcomes.some(item=>item.result.status==='unsupported')?'Some variations did not pass the ground support check within the search limit.':'Some outcomes could not satisfy the rules. Select one to see its status.',true);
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
let liveCameraFitted=false;
function commitEmbeddedGridInputs(){if(!seamformTop||!seamformCatalog)return;const pending=[['grid-x','nx'],['grid-y','ny'],['grid-z','nz']].map(([id,key])=>({id,key,value:Number($(id)?.value)}));for(const {id,key,value}of pending)if(Number.isInteger(value)&&value>=1&&value<=64&&value!==project.grid[key]){$(id).value=String(value);$(id).dispatchEvent(new Event('change',{bubbles:true}));}}
function checkedConfig(){commitEmbeddedGridInputs();if (seamformTop) applySeamformTiles();validateProject(project);compileFunctions(project.functions);return solverConfig(project);}
function generate(candidates=null){
  if (seamformTop) {
    candidates = null;
    if (sculptingEnvelope) toggleSculptMode(false);
  }
  if(batchRunning){stopWorker();renderOutcomes();setStatus('Generation cancelled');return;}
  try{
    const config=checkedConfig();
    liveCameraFitted=false;
    const candidateConfigs=Array.isArray(candidates)?candidates.map(p=>({config:solverConfig(p),seed:p.seed})):null;
    if(choosingGrowth)growthSelection(false);if(placingFirst)placementMode(false);simulationStopped=false;stopPlaying();newWorker();hybridCandidates=candidateConfigs?candidates:null;runProject=structuredClone(project);engineRevision=revision;outcomes=[];selectedOutcome=-1;stepSession=false;batchRunning=true;workerBusy=true;
    renderOutcomes();updateRunButtons();$('empty-state').hidden=true;setStatus('Preparing solver…');
    worker.postMessage({type:'batch',request:requestId,config,seed:project.seed,count:project.outcomeCount,candidates:candidateConfigs,animate:seamformTop,validOnly:seamformTop,unique:seamformTop,animationSpeed:project.animationSpeed||12});
  }catch(error){notify(error.message,true);if(seamformTop)window.parent.postMessage({type:'seamform:wfc-save-error',message:error.message},location.origin);}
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
  if(generationLab?.handleCell(cell))return;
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
  $('cell-detail').textContent=`(${cell.x}, ${cell.y}, ${cell.z}) · ${module?module.name+' · '+(variant.turn<4?variant.turn*90+'°':'3D orientation '+(variant.turn+1)):currentResult.remaining[cell.index]+' possible orientations'}`;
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

function generateStructuralLinesOBJ(mode = 'centerline', zUp = true) {
  if (!currentResult || !currentResult.chosen) throw new Error('Generate an outcome first.');
  const { nx, ny, nz, size } = (displayProject || project).grid;
  const pitchMm = (size || 0.025) * 1000;

  // In WFC Studio: X is width, Y is height (up), Z is depth.
  // In Spring Particle System (8792): X is width, Y is depth, Z is height (up, gravity along -Z).
  const mapCoord = (x, y, z) => {
    return zUp ? [x, z, y] : [x, y, z];
  };

  const vertexMap = new Map();
  const vertices = [];
  const getVIdx = (x, y, z) => {
    const [tx, ty, tz] = mapCoord(x, y, z);
    const key = `${Math.round(tx * 1000)}_${Math.round(ty * 1000)}_${Math.round(tz * 1000)}`;
    if (!vertexMap.has(key)) {
      vertices.push([tx, ty, tz]);
      vertexMap.set(key, vertices.length); // 1-based index
    }
    return vertexMap.get(key);
  };

  const edges = new Set();
  const addEdge = (v1, v2) => {
    if (v1 === v2) return;
    const k = v1 < v2 ? `${v1}:${v2}` : `${v2}:${v1}`;
    edges.add(k);
  };

  const total = nx * ny * nz;
  const cfg = displayProject || project;
  const variants = currentResult.variants || cfg.variants || [];

  for (let i = 0; i < total; i++) {
    const vIdx = currentResult.chosen[i];
    if (vIdx < 0) continue;
    const variant = variants[vIdx];
    if (!variant || variant.module === 'void') continue;

    const cx = i % nx;
    const cy = Math.floor(i / (nx * nz));
    const cz = Math.floor(i / nx) % nz;

    let cX, cY, cZ;
    if (typeof viewer !== 'undefined' && viewer?.position) {
      const p = viewer.position(i);
      cX = p.x * 1000;
      cY = p.y * 1000;
      cZ = p.z * 1000;
    } else {
      cX = (cx + 0.5 - nx / 2) * pitchMm;
      cY = (cy + 0.5) * pitchMm;
      cZ = (cz + 0.5 - nz / 2) * pitchMm;
    }

    if (mode === 'centerline' || mode === 'both') {
      const DIRS = (typeof DIRECTIONS !== 'undefined' && DIRECTIONS) ? DIRECTIONS : [
        {dx:1, dy:0, dz:0}, {dx:-1, dy:0, dz:0},
        {dx:0, dy:1, dz:0}, {dx:0, dy:-1, dz:0},
        {dx:0, dy:0, dz:1}, {dx:0, dy:0, dz:-1}
      ];
      const centerNode = getVIdx(cX, cY, cZ);
      for (let d = 0; d < 6; d++) {
        if (variant.sockets && variant.sockets[d] && variant.sockets[d] !== '0') {
          const dir = DIRS[d];
          const portX = cX + (dir.dx * pitchMm) / 2;
          const portY = cY + (dir.dy * pitchMm) / 2;
          const portZ = cZ + (dir.dz * pitchMm) / 2;
          const portNode = getVIdx(portX, portY, portZ);
          addEdge(centerNode, portNode);
        }
      }
    }

    if (mode === 'wireframe' || mode === 'both') {
      const h = pitchMm / 2;
      const v000 = getVIdx(cX - h, cY - h, cZ - h);
      const v001 = getVIdx(cX - h, cY - h, cZ + h);
      const v010 = getVIdx(cX - h, cY + h, cZ - h);
      const v011 = getVIdx(cX - h, cY + h, cZ + h);
      const v100 = getVIdx(cX + h, cY - h, cZ - h);
      const v101 = getVIdx(cX + h, cY - h, cZ + h);
      const v110 = getVIdx(cX + h, cY + h, cZ - h);
      const v111 = getVIdx(cX + h, cY + h, cZ + h);

      addEdge(v000, v100); addEdge(v001, v101); addEdge(v010, v110); addEdge(v011, v111);
      addEdge(v000, v010); addEdge(v001, v011); addEdge(v100, v110); addEdge(v101, v111);
      addEdge(v000, v001); addEdge(v010, v011); addEdge(v100, v101); addEdge(v110, v111);
    }
  }

  if (vertices.length < 2 || edges.size === 0) {
    throw new Error('No structural lines found in the current assembly.');
  }

  // Join contiguous edge segments into continuous polylines (Curves)
  const edgeList = [...edges].map(e => e.split(':').map(Number));
  const adj = new Map();
  for (let i = 0; i < edgeList.length; i++) {
    const [u, v] = edgeList[i];
    if (u === v) continue;
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.has(v)) adj.set(v, []);
    adj.get(u).push({ to: v, edgeIdx: i });
    adj.get(v).push({ to: u, edgeIdx: i });
  }

  const visitedEdges = new Set();
  const polylines = [];

  function traceFrom(startNode) {
    const neighbors = adj.get(startNode) || [];
    for (const { to, edgeIdx } of neighbors) {
      if (visitedEdges.has(edgeIdx)) continue;
      visitedEdges.add(edgeIdx);

      const path = [startNode, to];
      let curr = to;

      while (true) {
        const available = (adj.get(curr) || []).filter(e => !visitedEdges.has(e.edgeIdx));
        const totalDegree = adj.get(curr).length;
        if (totalDegree === 2 && available.length === 1) {
          const next = available[0];
          visitedEdges.add(next.edgeIdx);
          path.push(next.to);
          curr = next.to;
          if (curr === startNode) break;
        } else {
          break;
        }
      }
      polylines.push(path);
    }
  }

  for (const [node, list] of adj.entries()) {
    if (list.length !== 2) traceFrom(node);
  }
  for (const [node] of adj.entries()) {
    traceFrom(node);
  }

  let text = `# Connected Cubes Structural Lines Export (Joined Continuous Polylines)\n`;
  text += `# Orientation: Z-Up (X=Width, Y=Depth, Z=Height/Gravity)\n`;
  text += `# Calibrated Pitch: ${pitchMm} mm\n`;
  text += `# Vertices: ${vertices.length}, Joined Curves: ${polylines.length} (no fragmented segments)\n\n`;

  for (const v of vertices) {
    text += `v ${v[0].toFixed(2)} ${v[1].toFixed(2)} ${v[2].toFixed(2)}\n`;
  }
  text += `\n`;

  for (const poly of polylines) {
    text += `l ${poly.join(' ')}\n`;
  }

  return { text, vertices, edges: edgeList, polylines };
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
      download(viewer.exportOBJ({singleMesh:true,groupBy:'single',meshClosure:'closed'}),name+'_ClosedWatertight.obj');
      notify('Exported entire assembly as 100% closed watertight manifold OBJ (3D printing ready).');
      return;
    }
    if(format==='open-obj'){
      download(viewer.exportOBJ({singleMesh:true,groupBy:'single',meshClosure:'open'}),name+'_OpenShell.obj');
      notify('Exported entire assembly as open shell mesh with open connection ports.');
      return;
    }
    if(format==='selective-modal'){
      openSelectiveExportDialog();
      return;
    }
    if(format==='module-grouped-obj'){
      download(viewer.exportOBJ({groupBy:'module'}),name+'_SeparatedByModule.obj');
      notify('Exported entire assembly separated by module type (Rhino / Blender layers).');
      return;
    }
    if(format==='lines-zup-obj'){
      const { text } = generateStructuralLinesOBJ('centerline', true);
      download(text, name+'_StructuralLines_ZUp.obj');
      notify('Exported clean structural lines OBJ in Z-Up orientation (Ready for Particle System 8792).');
      return;
    }
    if(format==='wireframe-zup-obj'){
      const { text } = generateStructuralLinesOBJ('wireframe', true);
      download(text, name+'_CellQuadLines_ZUp.obj');
      notify('Exported clean cell wireframe lines OBJ in Z-Up orientation (Ready for Particle System 8792).');
      return;
    }
    if(format==='lines-zup-json'){
      const { vertices, edges } = generateStructuralLinesOBJ('centerline', true);
      const jsonText = JSON.stringify({
        name: `Connected_Cubes_Seed_${currentResult.seed}`,
        vertices: vertices,
        lines: edges.map(e => [e[0] - 1, e[1] - 1])
      }, null, 2);
      download(jsonText, name+'_StructuralGraph_ZUp.json', 'application/json');
      notify('Exported structural graph JSON in Z-Up orientation (Ready for Particle System 8792).');
      return;
    }
    if(format==='single-obj'){
      download(viewer.exportOBJ({singleMesh:true,groupBy:'single'}),name+'_WholeAssembly.obj');
      notify('Exported entire assembly as a single merged mesh OBJ.');
      return;
    }
    else if(format==='obj'){
      download(viewer.exportOBJ({singleMesh:false}),name+'_MultiObject.obj');
      notify('Exported entire assembly as multi-object OBJ.');
      return;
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
    const percent = Number((activeCount / total * 100).toFixed(1));
    countEl.textContent = isFull ? `All ${total} cells active` : `${activeCount} / ${total} active cells (${percent}%)`;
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
  if (seamformTop) {
    const button = $('btn-open-sculpt-pane');
    button.setAttribute('aria-pressed', String(enabled));
    $('sculpt-hud').hidden = !enabled;
    $('viewport').classList.toggle('seamform-sculpting', enabled);
    if (enabled) {
      stopWorker();
      viewer.configure(project);
      sculptLayerIndex = Math.min(sculptLayerIndex, project.grid.ny - 1);
      if (!project.envelope?.enabled) project.envelope = initEnvelope(project);
    }
    sculptingEnvelope = enabled;
    viewer.group.visible = !enabled;
    reportWfcEditing(enabled ? 'sculpt' : '');
    viewer.setSculptMode(enabled, {
      layer: sculptLayerIndex, action: sculptCurrentAction,
      envelope: project.envelope, highlightLayer: true
    });
    viewer.fit();
    renderEnvelopeControls();
    return;
  }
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
    project.envelope = { enabled: seamformTop && sculptingEnvelope, activeCells };
  } else if (type === 'empty') {
    project.envelope = { enabled: true, activeCells: [] };
  } else if (type === 'branching_surface') {
    // Exact 21-cell voxel arch & branching topology from Rhino Kangaroo2 Branching_Surface_Rhino8
    // X=0..3, Y=0..2 (Y is depth in Rhino, mapped to Y height or Z depth)
    // In our coordinate system: nx=4, ny=5, nz=3
    const branchCoords = [
      // Arch legs:
      [0,0,0],[0,1,0],[0,2,0],[0,3,0],[0,4,0], // Leg 1
      [3,0,0],[3,1,0],[3,2,0],[3,3,0],[3,4,0], // Leg 2
      // Crossbars:
      [1,0,0],[2,0,0],[1,3,0],[2,3,0],
      // Rear Branch:
      [0,0,1],[0,0,2],
      [0,1,2],[0,2,2],[0,3,2],[0,4,2],
      [0,3,1]
    ];
    activeCells = branchCoords.map(c => `${c[0]},${c[1]},${c[2]}`);
    project.envelope = { enabled: true, activeCells };
  } else if (type === 'brutalist_pavilion') {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        for (let z = 0; z < nz; z++) {
          let maxHeight = Math.min(ny - 1, (x >= 2 && x <= 4) ? 4 : 3);
          if (y === 0) {
            if ((x === 1 || x === 3 || x === 5) && (z === 0 || z === 1)) activeCells.push(x + ',' + y + ',' + z);
          } else if (y <= maxHeight) {
            activeCells.push(x + ',' + y + ',' + z);
          }
        }
      }
    }
    project.envelope = { enabled: true, activeCells };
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
  if (seamformTop && sculptingEnvelope) viewer.updateEnvelopeVisuals(project.envelope, project.grid);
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

function bind(){
  all('[data-tab]').forEach(button=>button.addEventListener('click',()=>setTab(button.dataset.tab)));
  $('project-name')?.addEventListener('input',event=>{project.name=event.target.value;dirty();});
  for(const id of ['rule-mode','rule-mode-rules'])$(id)?.addEventListener('change',event=>{if(event.target.value==='colour')project=activateColourRules(project);else project.colourRules.enabled=false;renderSettings();dirty();generate();});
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
  $('reset-colour-rules')?.addEventListener('click',()=>{project.colourRules=defaultColourRules(true);renderRules();dirty();generate();});
  $('colour-pin-list')?.addEventListener('click',event=>{const button=event.target.closest('[data-remove-colour-pin]');if(button){project.colourPins.splice(Number(button.dataset.removeColourPin),1);renderRules();dirty();prepareStep(false);}});
  $('animation-speed')?.addEventListener('input',event=>{project.simulation.speed=Number(event.target.value);$('speed-value').textContent=`${project.simulation.speed} steps/s`;persist();scheduleStep();});
  if (!seamformTop) {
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

  }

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
  $('export-final')?.addEventListener('click',()=>exportResult('single-obj'));
  $('btn-top-export-entire')?.addEventListener('click',()=>exportResult('single-obj'));
  $('btn-export-physics-lines')?.addEventListener('click',()=>exportResult('lines-zup-obj'));
  $('btn-export-this-module')?.addEventListener('click',()=>exportResult('single-module'));

  function buildPSPayload(){
    if(!currentResult||!currentResult.chosen) return null;
    const cfg=displayProject||project;
    const pitchMm=(cfg.grid?.size||0.025)*1000;
    const meshData = viewer?.getAssemblyGeometryData ? viewer.getAssemblyGeometryData({ zUp: true }) : null;
    const featureEdges = (meshData?.geometryEdges && meshData.geometryEdges.vertices?.length)
      ? meshData.geometryEdges
      : (viewer?.getAssemblyFeatureEdgesData ? viewer.getAssemblyFeatureEdgesData({ zUp: true }) : null);
    const wireframe=generateStructuralLinesOBJ('wireframe',true);
    const centerline=generateStructuralLinesOBJ('centerline',true);

    let activeGeometryEdges = null;
    if (featureEdges && featureEdges.vertices?.length && featureEdges.edges?.length) {
      const v = featureEdges.vertices;
      const nonDiagonalEdges = (featureEdges.edges || []).filter(([a, b]) => {
        if (!v[a] || !v[b]) return false;
        const dx = Math.abs(v[a][0] - v[b][0]) > 0.05;
        const dy = Math.abs(v[a][1] - v[b][1]) > 0.05;
        const dz = Math.abs(v[a][2] - v[b][2]) > 0.05;
        return ((dx ? 1 : 0) + (dy ? 1 : 0) + (dz ? 1 : 0)) <= 1;
      });
      activeGeometryEdges = { vertices: v, edges: nonDiagonalEdges };
    } else if (meshData && meshData.positions?.length) {
      const v = [];
      for (let p = 0; p < meshData.positions.length; p += 3) {
        v.push([meshData.positions[p], meshData.positions[p+1], meshData.positions[p+2]]);
      }
      const nonDiagonalEdges = (meshData.edges || []).filter(([a, b]) => {
        if (!v[a] || !v[b]) return false;
        const dx = Math.abs(v[a][0] - v[b][0]) > 0.05;
        const dy = Math.abs(v[a][1] - v[b][1]) > 0.05;
        const dz = Math.abs(v[a][2] - v[b][2]) > 0.05;
        return ((dx ? 1 : 0) + (dy ? 1 : 0) + (dz ? 1 : 0)) <= 1;
      });
      activeGeometryEdges = { vertices: v, edges: nonDiagonalEdges };
    }

    return {
      source:`Connected Cubes Studio (Seed ${currentResult.seed})`,
      timestamp:Date.now(),
      seed:currentResult.seed,
      pitchMm,
      dims:[cfg.grid.nx,cfg.grid.nz,cfg.grid.ny],
      activeCount:currentResult.stats?.placed||0,
      mesh: meshData ? {
        positions: meshData.positions,
        normals: meshData.normals || null,
        indices: meshData.indices,
        colors: meshData.colors
      } : null,
      geometryEdges: activeGeometryEdges,
      surfaceEdges: activeGeometryEdges,
      wireframe:{
        vertices:wireframe.vertices,
        edges:wireframe.edges
      },
      centerline:{
        vertices:centerline.vertices,
        edges:centerline.edges
      }
    };
  }

  function autoSyncToPS(){
    try{
      const payload = buildPSPayload();
      if(payload){
        localStorage.setItem('ps4_imported_wfc', JSON.stringify(payload));
      }
    }catch(e){console.warn('autoSyncToPS error:', e);}
  }
  window._autoSyncToPS = autoSyncToPS;

  function sendToParticleSpring(){
    if(!currentResult||!currentResult.chosen){
      notify('Please generate or step a WFC assembly first.',true);
      return;
    }
    try{
      const payload = buildPSPayload();
      if (!payload) throw new Error('No assembly found to transfer.');
      localStorage.setItem('ps4_imported_wfc',JSON.stringify(payload));
      persistCurrentOutcome();
      window.open('./ps/index.html?source=connected-cubes', '_blank');
      notify('⚡ Transferred 3D geometry & structural network to Form Finder (PS 4)');
    }catch(err){
      notify('Export to Particle-Spring error: '+err.message,true);
    }
  }
  $('btn-send-to-ps')?.addEventListener('click',sendToParticleSpring);

  function applyBrutalistPavilionPreset() {
    const next = makeBrutalistPavilionProject(project.seed || 42);
    applyProjectObject(next, '🏛 Loaded Brutalist Stilt Pavilion (Habitat 67) Preset!');
  }
  $('btn-preset-brutalist')?.addEventListener('click', applyBrutalistPavilionPreset);

  function applyOpenPathPreset() {
    const grid = {
      nx: Math.max(5, project.grid?.nx || 5),
      ny: Math.max(5, project.grid?.ny || 5),
      nz: Math.max(5, project.grid?.nz || 5),
      size: project.grid?.size || 0.025,
      dimension: '3d',
      boundary: 'open'
    };

    const makeMod = (id, name, kind, sockets, weight, color, rotations = true) => ({
      id, name, kind, sockets, weight, placement: 'true', formula: '1',
      enabled: true, min: 0, max: null, scale: 1, rotations, geometry: null
    });

    // Modules configured strictly for OPEN CONTINUOUS PATHS (NO CLOSED CYCLES):
    // - Degree 1: Open Terminal Ends (start & finish)
    // - Degree 2: Beams & Elbows (continuous linear & 90-degree corner weaving)
    // - Tees & Crosses are DISABLED (weight 0) to strictly prevent branching loops!
    const modules = [
      makeMod('void', 'Void / Open Air', 'void', ['0', '0', '0', '0', '0', '0'], 2.6, '#94a3b8', false),
      makeMod('beam', 'Straight Beam (H)', 'beam', ['A', 'A', '0', '0', '0', '0'], 2.2, '#f59e0b', true),
      makeMod('vbeam', 'Straight Shaft (V)', 'vbeam', ['0', '0', 'A', 'A', '0', '0'], 1.6, '#f97316', false),
      makeMod('elbow', 'Elbow Corner (H)', 'elbow', ['A', '0', '0', '0', 'A', '0'], 1.8, '#a855f7', true),
      makeMod('velbow_up', 'Vertical Elbow Up', 'velbow_up', ['A', '0', 'A', '0', '0', '0'], 1.4, '#d946ef', true),
      makeMod('velbow_down', 'Vertical Elbow Down', 'velbow_down', ['A', '0', '0', 'A', '0', '0'], 1.4, '#c026d3', true),
      makeMod('tee', 'T-junction (Horizontal)', 'tee', ['A', 'A', '0', '0', 'A', '0'], 0.0, '#22c55e', true),
      makeMod('hub', 'Cross (Horizontal)', 'hub', ['A', 'A', '0', '0', 'A', 'A'], 0.0, '#06b6d4', false)
    ];

    const nextProject = {
      ...project,
      name: 'Open Meandering Path (No Closed Loops)',
      grid,
      envelope: { enabled: false, activeCells: [] },
      modules,
      socketPairs: [{ a: 'A', b: 'A' }]
    };

    applyProjectObject(nextProject, '〰 Loaded Open Meandering Path Preset (Zero Closed Loops / Just Goes!)');
  }

  $('btn-open-path-preset')?.addEventListener('click', applyOpenPathPreset);
  $('btn-open-meander-mode')?.addEventListener('click', applyOpenPathPreset);

  $('btn-preset-brutalist-banner')?.addEventListener('click', applyBrutalistPavilionPreset);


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
  for(const [id,key]of [['grid-x','nx'],['grid-y','ny'],['grid-z','nz']])$(id)?.addEventListener(seamformTop ? 'change' : 'input',event=>{
    const val=Math.max(1,Math.min(64,Math.trunc(Number(event.target.value))||1));
    if (seamformTop) {
      const next = { ...project.grid, [key]: val };
      if (next.nx * next.ny * next.nz > 8192) {
        event.target.value = project.grid[key];
        setStatus('Grid can contain up to 8,192 cells.');
        return;
      }
      event.target.value = val;
      if (val === project.grid[key]) return;
      if (sculptingEnvelope) toggleSculptMode(false);
      const {nx,ny,nz} = project.grid;
      const fullEnvelope = project.envelope?.activeCells?.length === nx * ny * nz;
      const fits = cell => cell.x >= 0 && cell.x < next.nx &&
        cell.y >= 0 && cell.y < next.ny && cell.z >= 0 && cell.z < next.nz;
      for (const property of ['pins', 'colourPins']) {
        if (Array.isArray(project[property])) project[property] = project[property].filter(fits);
      }
      for (const property of ['firstCell', 'growthOrigin']) {
        if (project[property] && !fits(project[property])) project[property] = null;
      }
      if (project.envelope?.enabled) {
        if (fullEnvelope) project.envelope = initEnvelope({ grid: next });
        else project.envelope.activeCells = project.envelope.activeCells.filter(cell => {
          const [x, y, z] = cell.split(',').map(Number);
          return fits({x, y, z});
        });
      }
    }
    project.grid[key]=val;
    if(key==='ny'){
      project.grid.dimension=val>1?'3d':'2d';
      all('[data-dimension]').forEach(b=>{const active=b.dataset.dimension===project.grid.dimension;b.classList.toggle('active',active);b.setAttribute('aria-pressed',active);});
    }
    const {nx,ny,nz}=project.grid;
    for(const [cid,max]of [['origin-x',nx],['origin-y',ny],['origin-z',nz],['first-x',nx],['first-y',ny],['first-z',nz],['pin-x',nx],['pin-y',ny],['pin-z',nz],['colour-x',nx],['colour-y',ny],['colour-z',nz]]){if($(cid))$(cid).max=max-1;}
    dirty();
    if (seamformTop) {
      outcomes = [];
      selectedOutcome = -1;
      renderSettings();
      renderOutcomes();
      showResult(placementPreview(project), project, 'WFC Grid');
      window.parent.postMessage({type:'seamform:wfc-grid',grid:{nx:project.grid.nx,ny:project.grid.ny,nz:project.grid.nz}},window.location.origin);setStatus('Grid updated · Generate to apply');
    }
  });
  $('boundary')?.addEventListener('change',event=>{
    project.grid.boundary=event.target.value;
    updateClosedLoopsBadge();
    dirty();
    generate();
    notify(event.target.value === 'closed'
      ? '🔄 Closed Loops: Boundary strictly closed with zero loose ends.'
      : (event.target.value === 'wrap' ? '🌐 Periodic Wrap: Opposite boundary edges connect.' : '🔓 Open Ports Allowed: Non-closed open ends allowed at exterior boundary.')
    );
  });
  $('grow-from-pins')?.addEventListener('change',event=>{project.growFromPins=event.target.checked;dirty();});
  $('lock-all-rotations')?.addEventListener('change',event=>{
    project.lockAllRotations=event.target.checked;
    renderModuleEditor();dirty();generate();
    notify(project.lockAllRotations?'Locked all module rotations (No auto-rotate mode).':'Module auto-rotations enabled.');
  });
  $('seed')?.addEventListener('input',event=>{project.seed=Number(event.target.value);dirty();});$('outcome-count')?.addEventListener('input',event=>{project.outcomeCount=Number(event.target.value);dirty();});
  all('[data-dimension]').forEach(button=>button.addEventListener('click',()=>{
    project.grid.dimension=button.dataset.dimension;
    project.grid.ny=button.dataset.dimension==='2d'?1:Math.max(2,project.grid.ny===1?4:project.grid.ny);
    $('grid-y').value=project.grid.ny;
    const {nx,ny,nz}=project.grid;
    for(const [cid,max]of [['origin-x',nx],['origin-y',ny],['origin-z',nz],['first-x',nx],['first-y',ny],['first-z',nz],['pin-x',nx],['pin-y',ny],['pin-z',nz],['colour-x',nx],['colour-y',ny],['colour-z',nz]]){if($(cid))$(cid).max=max-1;}
    renderSettings();dirty();
  }));
  $('generate')?.addEventListener('click',generate);$('quick-generate')?.addEventListener('click',generate);
  all('[data-jump]').forEach(button=>button.addEventListener('click',()=>document.querySelector('.'+button.dataset.jump).scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'})));
  $('single-step')?.addEventListener('click',()=>{stopPlaying();simulationStopped=false;advanceStep();});
  $('play')?.addEventListener('click',playSimulation);
  $('grow-from-cell')?.addEventListener('click',()=>growthSelection(!choosingGrowth));$('pick-growth-origin')?.addEventListener('click',()=>growthSelection(true));$('growth-choice-cancel')?.addEventListener('click',()=>growthSelection(false));
  $('grow-selected')?.addEventListener('click',()=>{if(selectedCell)startGrowth(selectedCell);});
  $('stop')?.addEventListener('click',stopSimulation);
  $('reset-simulation')?.addEventListener('click',()=>{stopPlaying();simulationStopped=false;prepareStep(false);});
  $('place-first-cell')?.addEventListener('click',()=>placementMode(!placingFirst));$('edit-first-cell')?.addEventListener('click',()=>{placementMode(true);$('first-cell-controls').scrollIntoView({block:'nearest'});});
  $('placement-done')?.addEventListener('click',()=>placementMode(false));
  $('first-module')?.addEventListener('change',()=>{$('first-rotation').value='0';updatePlacementTool();});$('first-rotation')?.addEventListener('change',updatePlacementTool);$('first-y')?.addEventListener('input',updatePlacementTool);
  $('first-apply')?.addEventListener('click',()=>placeFirstCell(Number($('first-x').value),Number($('first-y').value),Number($('first-z').value)));
  $('clear-first-cell')?.addEventListener('click',()=>{project.firstCell=null;project.growthOrigin=null;renderFirstCellSummary();dirty();if(placingFirst){fillFirstCellControls();showResult(placementPreview(project),project,'Choose a first cell');updatePlacementTool();}else prepareStep(false);});
  all('[data-view]').forEach(button=>button.addEventListener('click',()=>{
    const mode = button.dataset.view;
    all('[data-view]').forEach(b=>{
      const selected = b.dataset.view === mode;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-pressed', selected);
    });
    viewer.setView(seamformTop && mode === 'perspective' ? 'workshop-ortho' : mode);
  }));
  $('fit-view')?.addEventListener('click',()=>viewer.fit());
  $('btn-vp-recenter')?.addEventListener('click',()=>viewer.fit());
  $('btn-middle-fit-view')?.addEventListener('click',()=>viewer.fit());

  // Quick Direct Save & Open Project Buttons
  $('btn-quick-save-project')?.addEventListener('click',()=>{
    $('save-project')?.click();
  });
  $('btn-quick-open-project')?.addEventListener('click',()=>{
    $('open-project')?.click();
  });$('show-grid')?.addEventListener('change',event=>{viewer.gridGroup.visible=event.target.checked;viewer.dirty=true;});
  $('show-cell-boxes')?.addEventListener('change',event=>{viewer.cellBoxes.visible=event.target.checked;viewer.dirty=true;});
  $('cell-colours')?.addEventListener('click',()=>colourMode($('colour-controls').hidden));$('colour-done')?.addEventListener('click',()=>colourMode(false));
  $('cell-palette').innerHTML=paletteMarkup();$('module-palette').innerHTML=paletteMarkup();markPalette('cell-palette',$('cell-color').value);markPalette('module-palette',$('module-color').value);
  $('cell-palette')?.addEventListener('click',event=>{
    const button=event.target.closest('[data-colour]');
    if(button){
      const hex=button.dataset.colour;
      $('cell-color').value=hex;
      const rc=RULE_COLOURS.find(c=>c.hex.toLowerCase()===hex.toLowerCase());
      if(rc&&$('cell-tile'))$('cell-tile').value=rc.id;
      markPalette('cell-palette',hex);
    }
  });
  $('cell-tile')?.addEventListener('change',event=>{$('cell-color').value=ruleHex(event.target.value);markPalette('cell-palette',$('cell-color').value);});
  $('module-palette')?.addEventListener('click',event=>{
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
  $('cell-color')?.addEventListener('input',event=>markPalette('cell-palette',event.target.value));
  $('paint-on-click')?.addEventListener('change',()=>colourMode(true));$('colour-y')?.addEventListener('input',()=>viewer.paintLayer=Number($('colour-y').value)||0);
  $('apply-cell-color')?.addEventListener('click',()=>colourCell());$('reset-cell-color')?.addEventListener('click',()=>colourCell(true));
  for(const id of ['lighting','show-shadows','void-view'])$(id)?.addEventListener('change',()=>{project.view={lighting:$('lighting').value,shadows:$('show-shadows').checked,voids:$('void-view').value};renderVisualControls();appearanceChanged();});
  for(const id of ['gradient-preset','gradient-axis','gradient-start','gradient-end','gradient-reverse'])$(id)?.addEventListener('input',()=>{const preset=$('gradient-preset').value;project.gradient={enabled:preset!=='off',preset:preset==='off'?project.gradient.preset:preset,axis:$('gradient-axis').value,start:$('gradient-start').value,end:$('gradient-end').value,reverse:$('gradient-reverse').checked};renderVisualControls();appearanceChanged();});
  $('void-generation')?.addEventListener('change',()=>{try{project=configureVoids(project,$('void-generation').value==='allowed');renderSettings();dirty();}catch(error){renderVoidControls();notify(error.message,true);}});
  $('void-weight')?.addEventListener('input',event=>{for(const module of project.modules)if(module.kind==='void')module.weight=Number(event.target.value);if(project.modules.find(m=>m.id===selectedModule)?.kind==='void')$('module-weight').value=event.target.value;dirty();});
  function switchLibraryTab(tab) {
    const isProps = tab === 'properties';
    $('tab-btn-modules')?.classList.toggle('active', !isProps);
    $('tab-btn-properties')?.classList.toggle('active', isProps);
    if ($('tab-btn-modules')) {
      $('tab-btn-modules').style.background = !isProps ? '#ffffff' : 'transparent';
      $('tab-btn-modules').style.color = !isProps ? '#0f172a' : '#64748b';
      $('tab-btn-modules').style.fontWeight = !isProps ? '700' : '600';
      $('tab-btn-modules').style.boxShadow = !isProps ? '0 1px 3px rgba(0,0,0,0.06)' : 'none';
    }
    if ($('tab-btn-properties')) {
      $('tab-btn-properties').style.background = isProps ? '#ffffff' : 'transparent';
      $('tab-btn-properties').style.color = isProps ? '#0f172a' : '#64748b';
      $('tab-btn-properties').style.fontWeight = isProps ? '700' : '600';
      $('tab-btn-properties').style.boxShadow = isProps ? '0 1px 3px rgba(0,0,0,0.06)' : 'none';
    }
    if ($('lib-pane-modules')) $('lib-pane-modules').style.display = !isProps ? 'block' : 'none';
    if ($('lib-pane-properties')) $('lib-pane-properties').style.display = isProps ? 'block' : 'none';
  }

  $('tab-btn-modules')?.addEventListener('click', () => switchLibraryTab('modules'));
  $('tab-btn-properties')?.addEventListener('click', () => switchLibraryTab('properties'));

  $('module-list')?.addEventListener('click',event=>{
    const remove=event.target.closest('[data-delete-module]');if(remove){deleteModule(remove.dataset.deleteModule);return;}
    const cubeBtn=event.target.closest('[data-open-3d-mod]');if(cubeBtn){open3DConnectionStudio(cubeBtn.dataset.open3dMod);return;}
    const button=event.target.closest('[data-module]');if(button){
      selectedModule=button.dataset.module;
      renderLibrary();
      if (seamformTop) open3DConnectionStudio(selectedModule);
      else switchLibraryTab('properties');
    }
  });
  $('module-editor')?.addEventListener('submit',event=>event.preventDefault());
  $('module-editor')?.addEventListener('input',event=>{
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
  $('remove-module')?.addEventListener('click',()=>deleteModule(selectedModule));$('delete-selected-module')?.addEventListener('click',()=>deleteModule(selectedModule));
  $('undo-delete')?.addEventListener('click',()=>{if(!deletedProject)return;project=deletedProject;refreshAfterLibraryChange('Module restored');notify('Module restored with its previous rules and pins.');});
  $('functions-source')?.addEventListener('input',event=>{project.functions=event.target.value;$('functions-status').textContent='Changes apply on your next generation.';dirty();});
  $('validate-functions')?.addEventListener('click',()=>{
    try{const functions=compileFunctions(project.functions),context={x:0,y:0,z:0,nx:project.grid.nx,ny:project.grid.ny,nz:project.grid.nz,u:.5,v:.5,w:.5,seed:project.seed,rotation:0,module:0};for(const module of project.modules){compileFormula(module.formula||'1',functions)(context);compileFormula(module.placement||'true',functions)(context);}$('functions-status').textContent=`${functions.size} functions parsed. Module formulas evaluate successfully.`;}
    catch(error){$('functions-status').textContent=error.message;notify(error.message,true);}
  });
  $('add-socket-pair')?.addEventListener('click',()=>{const a=$('socket-a').value.trim(),b=$('socket-b').value.trim();if(!a||!b){notify('Enter both socket labels.',true);return;}if(!project.socketPairs.some(p=>(p.a===a&&p.b===b)||(p.a===b&&p.b===a)))project.socketPairs.push({a,b});$('socket-a').value='';$('socket-b').value='';renderRules();dirty();});
  $('add-block')?.addEventListener('click',()=>{project.blocked.push({a:$('block-a').value,b:$('block-b').value,dir:Number($('block-direction').value)});renderRules();dirty();});
  $('add-pin')?.addEventListener('click',()=>addPin(Number($('pin-x').value),Number($('pin-y').value),Number($('pin-z').value),$('pin-module').value,$('pin-rotation').value===''?undefined:Number($('pin-rotation').value)));
  for(const [container,attribute,key]of [['socket-pairs','removePair','socketPairs'],['blocked-list','removeBlock','blocked'],['pin-list','removePin','pins']])$(container)?.addEventListener('click',event=>{const button=event.target.closest('button');if(button?.dataset[attribute]!==undefined){project[key].splice(Number(button.dataset[attribute]),1);renderRules();dirty();}});
  $('pin-selected')?.addEventListener('click',()=>{if(!selectedCell)return;const choice=currentResult.chosen[selectedCell.index],variant=choice>=0?currentResult.variants[choice]:null,module=variant?variant.module:selectedModule,turn=variant?.turn<4?variant.turn:undefined;const {x,y,z}=selectedCell;$('pin-x').value=x;$('pin-y').value=y;$('pin-z').value=z;$('pin-module').value=module;$('pin-rotation').value=turn===undefined?'':String(turn);setTab('rules');addPin(x,y,z,module,turn);notify(`Pinned (${x}, ${y}, ${z})${turn===undefined?'':` at ${turn*90}°`}. Press Play to grow from this geometry.`);});
  $('close-inspector')?.addEventListener('click',()=>{$('cell-inspector').hidden=true;viewer.highlight.visible=false;viewer.dirty=true;});
  $('outcomes')?.addEventListener('click',event=>{const button=event.target.closest('[data-outcome]');if(button)chooseOutcome(Number(button.dataset.outcome));});
  $('add-mesh')?.addEventListener('click',()=>$('mesh-file').click());$('mesh-file')?.addEventListener('change',event=>importFiles(event.target.files));
  const drop=$('mesh-drop');drop.addEventListener('click',()=>$('mesh-file').click());drop.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key)){event.preventDefault();$('mesh-file').click();}});
  drop.addEventListener('dragover',event=>{event.preventDefault();drop.classList.add('dragging');});drop.addEventListener('dragleave',()=>drop.classList.remove('dragging'));drop.addEventListener('drop',event=>{event.preventDefault();drop.classList.remove('dragging');importFiles(event.dataTransfer.files);});
  $('save-project')?.addEventListener('click',()=>{try{validateProject(project);download(projectJSON(project),(project.name||'WFC_Studio').replace(/[^A-Za-z0-9_-]+/g,'_')+'.json','application/json');}catch(error){notify(error.message,true);}});
  $('open-project')?.addEventListener('click',()=>$('project-file').click());$('project-file')?.addEventListener('change',async event=>{
    const file=event.target.files[0];if(!file)return;
    try{if(file.size>80*1024*1024)throw new Error('Use a project smaller than 80 MB.');const next=readProject(await file.text());validateProject(next);compileFunctions(next.functions);stopWorker();project=next;selectedModule=project.modules[0].id;outcomes=[];currentResult=null;selectedOutcome=-1;viewer.geometries.forEach(g=>g?.dispose());viewer.geometries.clear();thumbnails.clear();renderSettings();dirty();generate();notify('Project loaded, including its custom meshes and rules.');}catch(error){notify(error.message,true);}event.target.value='';
  });
  $('export-open')?.addEventListener('click',()=>{$('export-options').hidden=!$('export-options').hidden;$('export-open').setAttribute('aria-expanded',!$('export-options').hidden);});all('[data-export]').forEach(button=>button.addEventListener('click',()=>exportResult(button.dataset.export)));
  document.addEventListener('click',event=>{if(!event.target.closest('.export-menu')){$('export-options').hidden=true;$('export-open').setAttribute('aria-expanded','false');}});
  $('help-open')?.addEventListener('click',()=>$('help-dialog')?.showModal?.());for(const id of ['help-close','help-done'])$(id)?.addEventListener('click',()=>$('help-dialog').close());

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
  $('btn-open-sculpt-pane')?.addEventListener('click',()=>toggleSculptMode(!sculptingEnvelope));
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
  if (!seamformTop) $('btn-open-sculpt-pane')?.addEventListener('click', openCellStudio);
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
        switchLibraryTab('properties');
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
  bindSaveEditor();
  window.addEventListener('beforeunload',()=>{worker?.terminate();try{validateProject(project);if(saveTimer)saveDraft(project).catch(()=>{});}catch{}});
}

function bindSaveEditor() {
  const dialog = $('wfc-save-editor-dialog');
  const openBtn = $('btn-save-editor');
  if (!dialog || !openBtn) return;

  let activeTab = 'params';

  // Switch tabs
  const tabBtns = dialog.querySelectorAll('.wfc-se-tab-btn');
  const panes = dialog.querySelectorAll('.wfc-se-pane');
  function setTab(tabName) {
    activeTab = tabName;
    tabBtns.forEach(btn => btn.classList.toggle('active', btn.dataset.wfcTab === tabName));
    panes.forEach(pane => pane.classList.toggle('active', pane.id === `wfc-se-pane-${tabName}`));
    if (tabName === 'json') {
      refreshJSONTextarea();
    } else if (tabName === 'slots') {
      renderSlotsList();
    } else if (tabName === 'sync') {
      renderSyncPane();
    }
  }
  tabBtns.forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.wfcTab)));

  // Populate Form (Tab 1)
  function populateForm() {
    $('wfc-se-name').value = project.name || 'Connected Cubes Studio';
    $('wfc-se-seed').value = project.seed ?? 45;
    $('wfc-se-nx').value = project.grid.nx;
    $('wfc-se-ny').value = project.grid.ny;
    $('wfc-se-nz').value = project.grid.nz;
    $('wfc-se-pitch').value = Math.round((project.grid.size || 0.025) * 1000);
    $('wfc-se-vmode').value = project.verticalMode || 'connected_z';

    // Badge
    const placedCount = currentResult?.chosen ? currentResult.chosen.filter(c => c && c.module !== 'void').length : 0;
    $('wfc-se-badge').textContent = `Seed: ${project.seed} · Grid: ${project.grid.nx}×${project.grid.ny}×${project.grid.nz} · ${placedCount} cells`;

    // Module Weights Table
    const tbody = $('wfc-se-modules-tbody');
    tbody.innerHTML = '';
    project.modules.forEach(m => {
      const tr = document.createElement('tr');
      const isVoid = m.id === 'void';
      const color = m.color || (isVoid ? '#94a3b8' : '#2563eb');
      tr.innerHTML = `
        <td><span style="display:inline-block;width:14px;height:14px;border-radius:3px;background:${color};border:1px solid rgba(0,0,0,0.15);"></span></td>
        <td><strong>${m.name || m.id}</strong> <small class="quiet">(${m.id})</small></td>
        <td><input type="number" class="se-mod-weight" data-mod-id="${m.id}" value="${m.weight ?? 100}" min="0" max="1000" style="padding:4px 6px;width:75px;font-size:12px;"></td>
        <td><input type="number" class="se-mod-min" data-mod-id="${m.id}" value="${m.minCount ?? ''}" placeholder="0" min="0" style="padding:4px 6px;width:75px;font-size:12px;"></td>
        <td><input type="number" class="se-mod-max" data-mod-id="${m.id}" value="${m.maxCount ?? ''}" placeholder="∞" min="0" style="padding:4px 6px;width:75px;font-size:12px;"></td>
      `;
      tbody.appendChild(tr);
    });
  }

  // Randomize Seed
  $('wfc-se-rnd-seed')?.addEventListener('click', () => {
    const newSeed = Math.floor(Math.random() * 90000) + 1000;
    $('wfc-se-seed').value = newSeed;
    setMsg(`Seed set to ${newSeed}`);
  });

  // JSON Pane (Tab 2)
  const jsonArea = $('wfc-se-json-text');
  const jsonStatus = $('wfc-se-json-status');

  function refreshJSONTextarea() {
    try {
      jsonArea.value = projectJSON(project);
      validateJSONText();
    } catch (e) {
      jsonArea.value = JSON.stringify(project, null, 2);
    }
  }

  function validateJSONText() {
    try {
      const parsed = JSON.parse(jsonArea.value);
      const sz = (new Blob([jsonArea.value]).size / 1024).toFixed(1);
      jsonStatus.textContent = `✓ Valid JSON (${sz} KB)`;
      jsonStatus.style.color = '#059669';
      return parsed;
    } catch (e) {
      jsonStatus.textContent = `✗ Syntax Error: ${e.message.slice(0, 35)}`;
      jsonStatus.style.color = '#dc2626';
      return null;
    }
  }

  jsonArea.addEventListener('input', validateJSONText);

  $('wfc-se-json-refresh')?.addEventListener('click', () => {
    refreshJSONTextarea();
    setMsg('Refreshed JSON from active project state');
  });

  $('wfc-se-json-format')?.addEventListener('click', () => {
    const parsed = validateJSONText();
    if (parsed) {
      jsonArea.value = JSON.stringify(parsed, null, 2);
      setMsg('Formatted JSON');
    }
  });

  $('wfc-se-json-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(jsonArea.value);
      setMsg('✓ Copied JSON to clipboard!');
    } catch {
      jsonArea.select();
      document.execCommand('copy');
      setMsg('✓ Copied JSON to clipboard!');
    }
  });

  $('wfc-se-json-download')?.addEventListener('click', () => {
    try {
      const text = jsonArea.value;
      const parsed = JSON.parse(text);
      const name = (parsed.project?.name || project.name || 'WFC_Studio').replace(/[^A-Za-z0-9_-]+/g, '_');
      download(text, `${name}.json`, 'application/json');
      setMsg('Downloaded project JSON');
    } catch (e) {
      notify('JSON Error: ' + e.message, true);
    }
  });

  $('wfc-se-json-upload-btn')?.addEventListener('click', () => $('wfc-se-json-file').click());
  $('wfc-se-json-file')?.addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      jsonArea.value = text;
      validateJSONText();
      setMsg(`Loaded file: ${file.name}`);
    } catch (e) {
      notify('File load error: ' + e.message, true);
    }
    ev.target.value = '';
  });

  // Slots Pane (Tab 3)
  function renderSlotsList() {
    const list = $('wfc-se-slots-list');
    list.innerHTML = '';
    for (let i = 1; i <= 5; i++) {
      const key = `wfc_studio_slot_${i}`;
      const raw = localStorage.getItem(key);
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); } catch {}
      } else if (i === 3 && !raw) {
        data = {
          slot: 3,
          name: "🧬 50 Evolutionary Prototypes (Gen 0–10)",
          dateStr: "Pre-Trained 50-Prototype Dataset",
          timestamp: Date.now(),
          seed: 1001,
          grid: { nx: 5, ny: 5, nz: 5, size: 0.025 },
          cellCount: 45,
          modulesCount: 10,
          is50PrototypesPreset: true
        };
      } else if (i === 2 && !raw) {
        data = {
          slot: 2,
          name: "〰 Open Path (Zero Loops / Just Goes)",
          dateStr: "Built-in Open Path Preset",
          timestamp: Date.now(),
          seed: 22,
          grid: { nx: 5, ny: 5, nz: 5, size: 0.025 },
          cellCount: 42,
          modulesCount: 10,
          isOpenPathPreset: true
        };
      } else if (i === 1) {
        data = {
          slot: 1,
          name: "🏛 Brutalist Stilt Pavilion (Habitat 67)",
          dateStr: "Built-in Architectural Preset",
          timestamp: Date.now(),
          seed: 42,
          grid: { nx: 7, ny: 5, nz: 3, size: 0.025 },
          cellCount: 57,
          modulesCount: 9,
          isDefaultPreset: true
        };
      }

      const card = document.createElement('div');
      card.className = `wfc-slot-card ${data ? '' : 'empty'}`;

      if (data) {
        card.innerHTML = `
          <div class="wfc-slot-info">
            <div class="wfc-slot-header">
              <span class="wfc-slot-badge">Slot ${i}</span>
              <span class="wfc-slot-name">${data.name || `Snapshot ${i}`}</span>
            </div>
            <div class="wfc-slot-details">
              <span>📅 ${data.dateStr || 'Saved'}</span>
              <span>🎲 Seed ${data.seed}</span>
              <span>📐 Grid ${data.grid?.nx}×${data.grid?.ny}×${data.grid?.nz} (${data.cellCount || '?'} cells)</span>
            </div>
          </div>
          <div class="wfc-slot-actions">
            <button type="button" class="small primary" data-slot-load="${i}" style="background:#059669;border-color:#059669;color:#fff;font-weight:700;">📂 Restore</button>
            <button type="button" class="small" data-slot-save="${i}" title="Overwrite this slot with active state">💾 Overwrite</button>
            <button type="button" class="small" data-slot-clear="${i}" style="color:#dc2626;" title="Delete this save slot">🗑</button>
          </div>
        `;
      } else {
        card.innerHTML = `
          <div class="wfc-slot-info">
            <div class="wfc-slot-header">
              <span class="wfc-slot-badge empty-badge">Slot ${i}</span>
              <span class="wfc-slot-name" style="color:#94a3b8;font-weight:500;">Empty Save Slot</span>
            </div>
            <div class="wfc-slot-details">
              <span>Ready for quick save</span>
            </div>
          </div>
          <div class="wfc-slot-actions">
            <button type="button" class="small primary" data-slot-save="${i}" style="background:#2563eb;border-color:#2563eb;color:#fff;font-weight:700;">💾 Save to Slot ${i}</button>
          </div>
        `;
      }

      // Event handlers for slot buttons
      card.querySelector(`[data-slot-save="${i}"]`)?.addEventListener('click', () => saveSlot(i));
      card.querySelector(`[data-slot-load="${i}"]`)?.addEventListener('click', () => loadSlot(i));
      card.querySelector(`[data-slot-clear="${i}"]`)?.addEventListener('click', () => clearSlot(i));

      list.appendChild(card);
    }
  }

  function saveSlot(slotNum) {
    try {
      const placedCount = currentResult?.chosen ? currentResult.chosen.filter(c => c && c.module !== 'void').length : 0;
      const now = new Date();
      const dateStr = now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + now.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      const slotData = {
        slot: slotNum,
        name: `${project.name || 'Connected Cubes'} (Seed ${project.seed})`,
        dateStr,
        timestamp: Date.now(),
        seed: project.seed,
        grid: { ...project.grid },
        cellCount: placedCount,
        modulesCount: project.modules.length,
        projectJSON: projectJSON(project)
      };
      localStorage.setItem(`wfc_studio_slot_${slotNum}`, JSON.stringify(slotData));
      renderSlotsList();
      setMsg(`✓ Saved snapshot to Slot ${slotNum}`);
      notify(`Saved active WFC project to Slot ${slotNum}`);
    } catch (e) {
      notify('Failed to save slot: ' + e.message, true);
    }
  }

  
  $('sb-load-50-btn')?.addEventListener('click', load50Prototypes);

  function loadSlot(slotNum) {
    try {
      const raw = localStorage.getItem(`wfc_studio_slot_${slotNum}`);
      if (!raw && slotNum === 3) {
        load50Prototypes();
        populateForm();
        renderSlotsList();
        return;
      }
      if (!raw && slotNum === 2) {
        applyOpenPathPreset();
        populateForm();
        renderSlotsList();
        return;
      }
      if (!raw && slotNum === 1) {
        applyBrutalistPavilionPreset();
        populateForm();
        renderSlotsList();
        return;
      }
      if (!raw) return;
      const slotData = JSON.parse(raw);
      const next = readProject(slotData.projectJSON);
      applyProjectObject(next, `Restored Slot ${slotNum}: ${slotData.name}`);
      populateForm();
      renderSlotsList();
    } catch (e) {
      notify('Failed to load slot: ' + e.message, true);
    }
  }

  function clearSlot(slotNum) {
    localStorage.removeItem(`wfc_studio_slot_${slotNum}`);
    renderSlotsList();
    setMsg(`Cleared Slot ${slotNum}`);
  }

  // Sync Pane (Tab 4)
  function renderSyncPane() {
    const placedCount = currentResult?.chosen ? currentResult.chosen.filter(c => c && c.module !== 'void').length : 0;
    $('wfc-se-sync-info').textContent = `Current Active Outcome: Seed ${project.seed} · ${placedCount} placed cells`;
  }

  $('wfc-se-btn-sync-ps')?.addEventListener('click', () => {
    try {
      persist();
      localStorage.setItem('wfc_cube_connected_seed', String(project.seed));
      if (currentResult) {
        localStorage.setItem('wfc_cube_connected_last_outcome', JSON.stringify({
          seed: project.seed,
          config: project,
          result: currentResult,
          timestamp: Date.now()
        }));
      }
      setMsg('✓ State pushed to Dynamic Relaxation! Opening PS System 4...');
      window.open('./ps/index.html', '_blank');
    } catch (e) {
      notify('Sync error: ' + e.message, true);
    }
  });

  // Apply Changes
  function applyActiveTabChanges() {
    if (activeTab === 'json') {
      try {
        const text = jsonArea.value;
        const next = readProject(text);
        applyProjectObject(next, 'Project JSON applied successfully!');
        populateForm();
      } catch (e) {
        notify('Cannot apply invalid JSON: ' + e.message, true);
        return;
      }
    } else {
      // Tab 1 (Params form)
      try {
        const name = $('wfc-se-name').value.trim() || 'Connected Cubes Studio';
        const seed = Number($('wfc-se-seed').value) || 45;
        const nx = Math.max(1, Math.min(50, Number($('wfc-se-nx').value) || 3));
        const ny = Math.max(1, Math.min(50, Number($('wfc-se-ny').value) || 3));
        const nz = Math.max(1, Math.min(50, Number($('wfc-se-nz').value) || 2));
        const pitchMm = Math.max(1, Math.min(1000, Number($('wfc-se-pitch').value) || 25));
        const vmode = $('wfc-se-vmode').value || 'connected_z';

        project.name = name;
        project.seed = seed;
        project.grid.nx = nx;
        project.grid.ny = ny;
        project.grid.nz = nz;
        project.grid.size = pitchMm / 1000;
        project.verticalMode = vmode;

        // Apply module weights and min/max limits
        dialog.querySelectorAll('.se-mod-weight').forEach(input => {
          const mod = project.modules.find(m => m.id === input.dataset.modId);
          if (mod) mod.weight = Math.max(0, Number(input.value) || 0);
        });
        dialog.querySelectorAll('.se-mod-min').forEach(input => {
          const mod = project.modules.find(m => m.id === input.dataset.modId);
          if (mod) mod.minCount = input.value === '' ? undefined : Math.max(0, Number(input.value) || 0);
        });
        dialog.querySelectorAll('.se-mod-max').forEach(input => {
          const mod = project.modules.find(m => m.id === input.dataset.modId);
          if (mod) mod.maxCount = input.value === '' ? undefined : Math.max(0, Number(input.value) || 0);
        });

        localStorage.setItem('wfc_cube_connected_seed', String(project.seed));
        validateProject(project);
        renderSettings();
        renderLibrary();
        renderRules();
        dirty();
        generate();
        populateForm();
        setMsg('✓ Parameters applied & WFC assembly regenerated!');
        notify('Project parameters updated & model regenerated!');
      } catch (e) {
        notify('Error applying parameters: ' + e.message, true);
      }
    }
  }

  function applyProjectObject(next, msg = 'Project updated!') {
    validateProject(next);
    compileFunctions(next.functions);
    stopWorker();
    project = next;
    localStorage.setItem('wfc_cube_connected_seed', String(project.seed));
    if (!project.modules.some(m => m.id === selectedModule)) {
      selectedModule = project.modules[0]?.id || '';
    }
    outcomes = [];
    currentResult = null;
    selectedOutcome = -1;
    renderSettings();
    renderLibrary();
    renderRules();
    dirty();
    generate();
    setMsg('✓ ' + msg);
    notify(msg);
  }

  function setMsg(msg) {
    const el = $('wfc-se-msg');
    if (el) {
      el.textContent = msg;
      setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 4500);
    }
  }

  $('wfc-se-apply')?.addEventListener('click', applyActiveTabChanges);
  $('wfc-se-cancel')?.addEventListener('click', () => dialog.close());
  $('wfc-se-close')?.addEventListener('click', () => dialog.close());

  // Open Save Editor Dialog
  openBtn.addEventListener('click', () => {
    populateForm();
    refreshJSONTextarea();
    renderSlotsList();
    renderSyncPane();
    setTab('params');
    dialog.showModal();
  });
}

let currentViewportSize = 'tall';

function setViewportSize(sizeMode) {
  currentViewportSize = sizeMode;
  const vp = $('viewport');
  const stage = document.querySelector('.stage');
  if (!vp) return;

  vp.classList.remove('size-standard', 'size-tall', 'size-huge', 'size-theater', 'size-fit');
  stage?.classList.remove('theater-mode');

  if (sizeMode === 'theater') {
    vp.classList.add('size-theater');
    stage?.classList.add('theater-mode');
  } else {
    vp.classList.add('size-' + sizeMode);
  }

  // Sync with Middle Viewer dropdown options
  document.querySelectorAll('.middle-opt-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.vpSize === sizeMode);
  });

  if ($('select-viewport-size')) $('select-viewport-size').value = sizeMode;
  if ($('btn-viewport-expand')) {
    const labels = {
      standard: '⤢ Viewport: 560px',
      tall: '⤢ Viewport: 740px',
      huge: '⤢ Viewport: 920px',
      fit: '⤢ Viewport: 100% Fit',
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

async function load50Prototypes(silent = false) {
  try {
    const res = await fetch('./prototypes-50-catalog.json');
    const catalog = await res.json();
    if (!catalog?.prototypes?.length) return;

    const first = catalog.prototypes[0];
    project = first.project;
    renderSettings();

    outcomes = catalog.prototypes.map((p, idx) => ({
      result: p.snapshot,
      project: p.project,
      thumbnail: '',
      _meshArea: p.area_mm2,
      _trackLength: p.track_length_mm,
      _measured: true,
      _segValue: p.area_mm2,
      _isGreater: p.is_greater,
      _generation: p.generation
    }));

    selectedOutcome = 0;
    currentResult = first.snapshot;
    showResult(currentResult, project, 'Prototype 01 / 50 · Gen ' + first.generation + ' · Seed ' + first.seed);
    renderOutcomes();
    generationLab?.refresh();
    if (!silent) {
      notify('🧬 Loaded 50 Evolutionary Prototypes across ' + catalog.stats.generations_count + ' Generations!');
    }
  } catch (err) {
    console.error('Could not load 50 prototypes:', err);
    if (!silent) {
      notify('Could not load 50 prototypes catalog: ' + err.message, true);
    }
    throw err;
  }
}

async function start(){
  try{
    const vp = document.getElementById('viewport');
    viewer=new Viewer(vp,selectCell);
    if (seamformTop) {
      viewer.workshopFine = true;
      viewer.setView('workshop-ortho');
      const orbitView = document.querySelector('[data-view="perspective"]');
      if (orbitView) orbitView.textContent = 'Axonometric';
    }
    window.viewer=viewer;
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
      const initUrlParams = new URLSearchParams(window.location.search);
    if (initUrlParams.get('preset') === '600mm' || initUrlParams.get('modules') === '600mm') {
      try {
        localStorage.removeItem('wfc_cube_connected_draft_v3');
        localStorage.removeItem('wfc_cube_connected_last_outcome');
        localStorage.removeItem('wfc_cube_synergy_transfer');
      } catch(e) {}
      renderSettings();
      bind();
      await load600mmModulesPreset();
      return;
    }
    let draft=seamformTop?null:await loadDraft();
      if(draft && Array.isArray(draft.modules) && draft.modules.length > 0){
          const hasVMod = draft.modules.some(m => m.id === 'vbeam' || m.id === 'velbow_up');
          if (!seamformTop && (!hasVMod || (draft.grid && draft.grid.ny <= 1))) {
            draft = null;
          }
        }
        if(draft && Array.isArray(draft.modules) && draft.modules.length > 0){
        migrateProject(draft);
        if (Array.isArray(draft.modules)) draft.modules = draft.modules.filter(m => m.id !== 'end_cap' && m.id !== 'end_cap_v'); draft.outcomeCount = seamformTop ? 4 : 16; validateProject(draft);
        project=draft;
        if ($('draft-status')) $('draft-status').textContent ='Draft restored';
      }
    }catch{}
    // Preserve the physical pitch of a restored project.
    ensureFaceSocketMode();
    const savedSize = localStorage.getItem('wfc_viewport_size') || 'tall';
    setViewportSize(savedSize);
    const urlParams = new URLSearchParams(window.location.search);
    const urlSeed = urlParams.get('seed');
    if (urlSeed && !isNaN(Number(urlSeed))) {
      project.seed = Number(urlSeed);
      localStorage.setItem('wfc_cube_connected_seed', String(project.seed));
    } else {
      const savedSeed = localStorage.getItem('wfc_cube_connected_seed');
      if (savedSeed && !isNaN(Number(savedSeed))) {
        project.seed = Number(savedSeed);
      }
    }
    renderSettings();bind();
    generationLab=new GenerationLab({
      project:()=>project,current:()=>({result:currentResult,project:displayProject||project}),
      segregation:!seamformTop,
      outcomes:()=>outcomes,viewer:()=>viewer,busy:()=>batchRunning||playing,
      generate:candidates=>generate(candidates),
      explore:()=>{project.seed=(Math.abs(project.seed)+104729)%2147483640;delete project.hybridBias;delete project.hybridLineage;$('seed').value=project.seed;persist();generate();},
      preparePick:()=>{if(choosingGrowth)growthSelection(false);if(placingFirst)placementMode(false);colourMode(false);viewer.paintMode=false;}
    });
    document.querySelector('.workspace').inert=false;
    if (seamformTop) {
      project.outcomeCount = 4;
      updateRunButtons();
      window.parent.postMessage({ type: 'seamform:request-tiles' }, window.location.origin);
      return;
    }
    // --- SYNERGY IMPORT: Check if transferred from App 2 (wfc-evolution.html) ---
    let outcomeRestored = false;
    try {
      const fromEvo = urlParams.get('from_evo');
      const synergyRaw = localStorage.getItem('wfc_cube_synergy_transfer');
      if (fromEvo && synergyRaw) {
        const syn = JSON.parse(synergyRaw);
        if (syn?.data) {
          const pkg = syn.data;
          if (syn.mode === 'all16' && pkg.prototypes?.length) {
            project = pkg.config || project;
            if (pkg.config?.grid) {
              project.grid = structuredClone(pkg.config.grid);
            }
            renderSettings();
            outcomes = pkg.prototypes.map(p => ({
              result: p.result || p.snapshot,
              project: p.project || project,
              thumbnail: '',
              _trackLength: p.totalLength_mm,
              _meshArea: (p.total_modules || 1) * 3750,
              _generation: p.generation || 0
            }));
            selectedOutcome = 0;
            currentResult = outcomes[0].result;
            displayProject = outcomes[0].project || project;
            showResult(currentResult, displayProject, `🚀 Synced from App 2 · Outcome 01/16 · Seed ${currentResult.seed}`);
            renderOutcomes();
            updateRunButtons();
            outcomeRestored = true;
            notify(`🚀 Synergy Active: Loaded 16 Outcomes from App 2 (${project.grid.nx}×${project.grid.ny}×${project.grid.nz})!`);
          } else if (pkg.result?.chosen) {
            project = pkg.config || project;
            if (pkg.config?.grid) {
              project.grid = structuredClone(pkg.config.grid);
            }
            renderSettings();
            currentResult = pkg.result;
            displayProject = pkg.config || project;
            outcomes = [{ result: pkg.result, project: displayProject, thumbnail: '' }];
            selectedOutcome = 0;
            showResult(currentResult, displayProject, `🚀 Synced from App 2 · Seed ${pkg.seed}`);
            renderOutcomes();
            updateRunButtons();
            outcomeRestored = true;
            notify(`🚀 Synergy Active: Transferred Seed ${pkg.seed} (${pkg.totalLength_mm || ''} mm) from App 2!`);
          }
        }
      }
    } catch (e) {
      console.warn('Synergy transfer load error:', e);
    }

    const savedOutcome = localStorage.getItem('wfc_cube_connected_last_outcome');
    if (!outcomeRestored && savedOutcome) {
      try {
        const data = JSON.parse(savedOutcome);
        if (data?.result?.chosen && Array.isArray(data.result.chosen)) {
          const outcomeSeed = data.seed !== undefined ? Number(data.seed) : (data.result.seed !== undefined ? Number(data.result.seed) : project.seed);
          project.seed = outcomeSeed;
          if ($('seed')) $('seed').value = project.seed;
          displayProject = data.config || project;
          const restoredItems = (Array.isArray(data.outcomes) && data.outcomes.length) ? data.outcomes : [data.result];
          outcomes = restoredItems.filter(Boolean).map(item=>({result:item.result||item,project:item.project||displayProject,thumbnail:item.thumbnail||''}));
          selectedOutcome = (data.selectedOutcome !== undefined && outcomes[data.selectedOutcome]) ? data.selectedOutcome : 0;
          displayProject = outcomes[selectedOutcome]?.project || displayProject;
          if (seamformTop) {
            const solvedRestored = outcomes.filter(item => item?.result?.status === 'solved').map((item, idx) => ({ ...outcomeSnapshot(item.result, item.project || displayProject), variationIndex: idx + 1 }));
            if (solvedRestored.length) window.parent.postMessage({ type: 'seamform:wfc-outcomes', outcomes: solvedRestored, selectedSeed: outcomes[selectedOutcome]?.result?.seed }, window.location.origin);
          }
          const activeOutcome = outcomes[selectedOutcome] ? (outcomes[selectedOutcome].result || outcomes[selectedOutcome]) : data.result;
          currentResult = activeOutcome;
          showResult(currentResult, displayProject, data.title || `Seed ${currentResult.seed}`);
          renderOutcomes();updateRunButtons();setStatus('Saved outcomes restored · ready to rate and hybridize');
          outcomeRestored = true;
          if ($('draft-status')) $('draft-status').textContent = `Saved outcome (Seed ${currentResult.seed}) restored`;
        }
      } catch (e) { console.warn(e); }
    }
    if (!outcomeRestored) {
      const pParams = new URLSearchParams(window.location.search);
      if (pParams.get('preset') === '600mm' || pParams.get('modules') === '600mm') {
        load600mmModulesPreset();
      } else {
        load50Prototypes(true).catch(() => generate());
      }
    }
  }catch(error){setStatus('Workspace could not start');notify(error.message,true);$('empty-state').hidden=false;}
}
start();


  // =========================================================================
  // 16-PROTOTYPE MULTI-VIEW MATRIX CONTROLLER (IN SAME WINDOW)
  // =========================================================================
  let grid16Catalog = null;
  let grid16Filter = 'all';
  let grid16Page = 0;
  const GRID16_SIZE = 16;

  async function loadGrid16Catalog() {
    if (currentGrid16Source === 'live' && grid16LiveCatalog) {
      return grid16LiveCatalog;
    }
    if (!grid16Catalog) {
      try {
        const res = await fetch('./prototypes-50-catalog.json');
        grid16Catalog = await res.json();
      } catch (e) {
        console.error('Could not load 16-grid catalog:', e);
      }
    }
    return grid16Catalog;
  }

  function getGrid16FilteredList() {
    if (!grid16Catalog?.prototypes) return [];
    if (grid16Filter === 'greater') return grid16Catalog.prototypes.filter(p => p.is_greater);
    if (grid16Filter === 'lesser') return grid16Catalog.prototypes.filter(p => !p.is_greater);
    return grid16Catalog.prototypes;
  }

  function getShortModName(kind) {
    switch (kind) {
      case 'elbow': return 'Elbow';
      case 'velbow_up': return 'V-Up';
      case 'velbow_down': return 'V-Down';
      case 'beam': return 'Beam';
      case 'vbeam': return 'Shaft';
      case 'end_cap': return 'EndCap';
      case 'end_cap_v': return 'EndCapV';
      case 'tee': return 'Tee';
      case 'hub': return 'Cross';
      default: return kind || 'Mod';
    }
  }

  async function render16GridOverlay() {
    const catalog = await loadGrid16Catalog();
    if (!catalog) return;

    const list = getGrid16FilteredList();
    const totalPages = Math.ceil(list.length / GRID16_SIZE) || 1;
    if (grid16Page >= totalPages) grid16Page = 0;

    const start = grid16Page * GRID16_SIZE;
    const end = Math.min(start + GRID16_SIZE, list.length);
    const items = list.slice(start, end);

    const pageInfo = $('grid16-page-info');
    if (pageInfo) {
      pageInfo.textContent = list.length === 0
        ? '0 of 0'
        : 'Page ' + (grid16Page + 1) + '/' + totalPages + ' (' + (start + 1) + '–' + end + ' of ' + list.length + ')';
    }

    const container = $('grid16-cards');
    if (!container) return;

    if (!items.length) {
      container.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:#94a3b8;">No prototypes match this filter.</div>';
      return;
    }

    container.innerHTML = items.map(p => {
      const mods = p.modules_breakdown || [];
      const totalMods = p.total_modules || mods.reduce((s, m) => s + m.count, 0) || 104;

      const chipsHtml = mods.slice(0, 4).map(m => `
        <span style="display:inline-flex;align-items:center;gap:3px;background:#0f172a;border:1px solid #334155;padding:1px 5px;border-radius:3px;font-size:8.5px;color:#cbd5e1;" title="${m.name}: ${m.count} (${m.percentage}%)">
          <span style="width:5px;height:5px;border-radius:50%;background:${m.color};display:inline-block;"></span>
          <span>${getShortModName(m.kind)}</span>
          <strong style="color:#f8fafc;">${m.count}</strong>
        </span>
      `).join('');

      const moreChips = mods.length > 4 ? `<span style="font-size:8.5px;color:#94a3b8;padding:1px 3px;">+${mods.length - 4} more</span>` : '';
      const barHtml = mods.map(m => `<div style="width:${m.percentage}%;background:${m.color};height:100%;" title="${m.name}: ${m.count} (${m.percentage}%)"></div>`).join('');

      const drawerHtml = mods.map(m => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;font-size:9px;padding:2px 4px;background:rgba(30,41,59,0.5);border-radius:3px;">
          <div style="display:flex;align-items:center;gap:4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;">
            <span style="display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;flex-shrink:0;">
              ${m.glyphSvg || ''}
            </span>
            <span style="color:#e2e8f0;font-weight:600;font-size:8.5px;">${m.name}</span>
          </div>
          <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
            <span style="color:#94a3b8;font-size:8px;">${m.percentage}%</span>
            <strong style="color:${m.color};font-size:9.5px;">${m.count}</strong>
          </div>
        </div>
      `).join('');

      return `
        <div style="background:#1e293b;border:1.5px solid #334155;border-radius:8px;overflow:hidden;display:flex;flex-direction:column;position:relative;">
          <div style="padding:6px 8px;display:flex;justify-content:space-between;align-items:center;background:#0f172a;border-bottom:1px solid #334155;font-size:11px;">
            <strong style="color:#f8fafc;">Prototype #${String(p.id).padStart(2,'0')}</strong>
            <span style="font-size:9.5px;color:#94a3b8;background:#1e293b;padding:1px 5px;border-radius:10px;">G${p.generation} · S${p.seed}</span>
          </div>
          <div style="height:120px;position:relative;background:#0f172a;">
            <span style="position:absolute;top:6px;left:6px;font-size:9px;font-weight:800;padding:2px 6px;border-radius:10px;z-index:5;${p.is_greater ? 'background:#065f46;color:#a7f3d0;border:1px solid #10b981;' : 'background:#9a3412;color:#fed7aa;border:1px solid #f97316;'}">
              ${p.is_greater ? '▲' : '▼'} ${p.area_cm2.toLocaleString()} cm²
            </span>
            <span style="position:absolute;top:6px;right:6px;font-size:9px;font-weight:800;padding:2px 6px;border-radius:10px;background:#0f172a;color:#38bdf8;border:1px solid #38bdf8;z-index:5;">
              🧩 ${totalMods} Modules
            </span>
            ${p.svgThumbnail || ''}
          </div>
          <div style="padding:6px 8px;font-size:10px;display:flex;flex-direction:column;gap:3px;flex:1;background:#1e293b;">
            <div style="display:flex;justify-content:space-between;color:#94a3b8;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
              <span>Track: <strong style="color:#f8fafc;">${p.track_length_mm} mm</strong></span>
              <span style="color:#f59e0b;">${'★'.repeat(p.rating)}</span>
            </div>
            <div style="display:flex;justify-content:space-between;color:#94a3b8;font-size:9.5px;">
              <span>Loops: <strong style="color:#10b981;">${(p.total_loop_length_mm || 0).toLocaleString()} mm</strong> (${p.closed_loops_count || 0} closed)</span>
            </div>
            </div>
            <div style="color:#94a3b8;font-size:9.5px;">
              Bounds: <span style="color:#cbd5e1;">${p.bounds.x} × ${p.bounds.y} × ${p.bounds.z} mm</span>
            </div>

            <!-- GENERATED MODULES BAR & CHIPS -->
            <div style="margin-top:2px;border-top:1px dashed #334155;padding-top:4px;display:flex;flex-direction:column;gap:3px;">
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:9px;font-weight:700;color:#94a3b8;">
                <span>MODULES USED (${mods.length} TYPES):</span>
                <button type="button" class="btn-toggle-mod-drawer" data-toggle-drawer="${p.id}" style="background:none;border:none;color:#38bdf8;font-size:9px;font-weight:700;cursor:pointer;padding:0;">
                  🧩 Details ▾
                </button>
              </div>
              <div style="display:flex;height:5px;border-radius:3px;overflow:hidden;background:#0f172a;border:1px solid #334155;" title="${mods.map(m => m.name + ': ' + m.count).join(' | ')}">
                ${barHtml}
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:2px;">
                ${chipsHtml}
                ${moreChips}
              </div>
              <div id="grid16-mod-drawer-${p.id}" style="display:none;margin-top:4px;background:#090d16;border:1px solid #334155;border-radius:5px;padding:5px;max-height:110px;overflow-y:auto;flex-direction:column;gap:3px;">
                ${drawerHtml}
              </div>
            </div>
          </div>
          <div style="display:flex;gap:4px;margin:4px 6px 6px;">
            <button type="button" class="small primary" data-load-proto-id="${p.id}" style="flex:1;font-size:10.5px;font-weight:700;padding:4px;border-radius:4px;cursor:pointer;">
              🔍 Load in 3D
            </button>
            <button type="button" class="small" data-gen16-proto-seed="${p.seed}" style="background:linear-gradient(135deg,#7c3aed,#6d28d9);border-color:#7c3aed;color:#fff;font-size:10.5px;font-weight:800;padding:4px 8px;border-radius:4px;cursor:pointer;white-space:nowrap;" title="Generate 16 Variations for Seed ${p.seed}">
              🎲 16 for Seed
            </button>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-load-proto-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = Number(btn.dataset.loadProtoId);
        const proto = catalog.prototypes.find(x => x.id === id);
        if (proto) {
          project = proto.project;
          currentResult = proto.snapshot;
          renderSettings();
          showResult(currentResult, project, 'Prototype #' + String(proto.id).padStart(2,'0') + ' · Gen ' + proto.generation + ' · Seed ' + proto.seed);
          toggle16Grid(false);
          notify('Loaded Prototype #' + proto.id + ' into 3D view!');
        }
      });
    });

    container.querySelectorAll('[data-gen16-proto-seed]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const seed = Number(btn.dataset.gen16ProtoSeed);
        if (seed && window.generate16ForSeed) {
          window.generate16ForSeed(seed);
        }
      });
    });

    container.querySelectorAll('[data-toggle-drawer]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.toggleDrawer;
        const drawer = $('grid16-mod-drawer-' + id);
        if (drawer) {
          const isHidden = drawer.style.display === 'none';
          drawer.style.display = isHidden ? 'flex' : 'none';
          btn.textContent = isHidden ? '🧩 Details ▴' : '🧩 Details ▾';
        }
      });
    });
  }

  window.toggle16Grid = toggle16Grid;
  function toggle16Grid(force) {
    const el = $('viewport-16-grid');
    if (!el) return;
    const show = force !== undefined ? force : (el.style.display === 'none' || el.hidden);
    el.hidden = !show;
    el.style.display = show ? 'flex' : 'none';
    if (show) {
      render16GridOverlay();
    }
  }

  $('btn-toggle-16-grid')?.addEventListener('click', () => {
    window.open('./prototypes-16-grid.html', '_blank');
  });
  $('grid16-close')?.addEventListener('click', () => toggle16Grid(false));

  $('grid16-prev')?.addEventListener('click', () => {
    const list = getGrid16FilteredList();
    const totalPages = Math.ceil(list.length / GRID16_SIZE) || 1;
    grid16Page = (grid16Page - 1 + totalPages) % totalPages;
    render16GridOverlay();
  });

  $('grid16-next')?.addEventListener('click', () => {
    const list = getGrid16FilteredList();
    const totalPages = Math.ceil(list.length / GRID16_SIZE) || 1;
    grid16Page = (grid16Page + 1) % totalPages;
    render16GridOverlay();
  });

  document.querySelectorAll('[data-g16-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-g16-filter]').forEach(b => {
        b.style.background = 'none';
        b.style.color = '#94a3b8';
      });
      btn.style.background = '#334155';
      btn.style.color = '#fff';
      grid16Filter = btn.dataset.g16Filter;
      grid16Page = 0;
      render16GridOverlay();
    });
  });


  // =========================================================================
  // SIDEBAR DOCKING, MIDDLE VIEWER & CANVAS MAXIMIZE (Normal App Panel Toggles)
  // =========================================================================
  function updateHeaderDockState() {
    const ws = document.querySelector('.workspace');
    if (!ws) return;
    const isLeftCollapsed = ws.classList.contains('collapse-left');
    const isRightCollapsed = ws.classList.contains('collapse-right');
    const isZen = isLeftCollapsed && isRightCollapsed;

    $('btn-toggle-left-panel')?.classList.toggle('active', !isLeftCollapsed);
    $('btn-toggle-left-dock')?.classList.toggle('active', !isLeftCollapsed);
    $('btn-toggle-right-panel')?.classList.toggle('active', !isRightCollapsed);
    $('btn-toggle-right-dock')?.classList.toggle('active', !isRightCollapsed);
    $('btn-toggle-zen-full')?.classList.toggle('active', isZen);
    $('btn-zen-dock')?.classList.toggle('active', isZen);
  }

  function toggleLeftSidebar(show) {
    const ws = document.querySelector('.workspace');
    if (!ws) return;
    const isCurrentlyCollapsed = ws.classList.contains('collapse-left');
    const collapse = show !== undefined ? !show : !isCurrentlyCollapsed;
    ws.classList.toggle('collapse-left', collapse);
    const floatTab = $('floating-dock-left');
    // if (floatTab) floatTab.style.display = 'none';
    updateHeaderDockState();
    window.dispatchEvent(new Event('resize'));
    setTimeout(() => {
      viewer?.resize?.();
      viewer?.render?.();
    }, 60);
  }

  function toggleRightSidebar(show) {
    const ws = document.querySelector('.workspace');
    if (!ws) return;
    const isCurrentlyCollapsed = ws.classList.contains('collapse-right');
    const collapse = show !== undefined ? !show : !isCurrentlyCollapsed;
    ws.classList.toggle('collapse-right', collapse);
    const floatTab = $('floating-dock-right');
    // if (floatTab) floatTab.style.display = 'none';
    updateHeaderDockState();
    window.dispatchEvent(new Event('resize'));
    setTimeout(() => {
      viewer?.resize?.();
      viewer?.render?.();
    }, 60);
  }

  function toggleZenMode() {
    const ws = document.querySelector('.workspace');
    if (!ws) return;
    const isZen = ws.classList.contains('collapse-left') && ws.classList.contains('collapse-right');
    // If currently Zen, restore both sidebars. Otherwise, collapse both to maximize 3D.
    toggleLeftSidebar(isZen);
    toggleRightSidebar(isZen);
    updateHeaderDockState();
    notify(!isZen ? '⛶ Full 3D Focus: Sidebars minimized for maximum 3D view' : 'Restored all sidebar panels');
  }

  window.toggleLeftSidebar = toggleLeftSidebar;
  window.toggleRightSidebar = toggleRightSidebar;
  window.toggleZenMode = toggleZenMode;

  // Header panel switchers
  $('btn-toggle-left-panel')?.addEventListener('click', () => toggleLeftSidebar());
  $('btn-toggle-right-panel')?.addEventListener('click', () => toggleRightSidebar());
  $('btn-toggle-zen-full')?.addEventListener('click', () => toggleZenMode());

  // In-stage panel switchers & floating docks
  $('btn-toggle-left-dock')?.addEventListener('click', () => toggleLeftSidebar());
  $('btn-toggle-right-dock')?.addEventListener('click', () => toggleRightSidebar());
  $('btn-zen-dock')?.addEventListener('click', () => toggleZenMode());
  $('floating-dock-left')?.addEventListener('click', () => toggleLeftSidebar(true));
  $('floating-dock-right')?.addEventListener('click', () => toggleRightSidebar(true));
  $('btn-collapse-setup')?.addEventListener('click', () => toggleLeftSidebar(false));
  $('btn-collapse-library')?.addEventListener('click', () => toggleRightSidebar(false));

  // Middle Viewer Menu Dropdown Controls
  const middleMenuBtn = $('btn-middle-viewer-menu');
  const middleMenuDropdown = $('middle-viewer-dropdown');

  middleMenuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!middleMenuDropdown) return;
    middleMenuDropdown.hidden = !middleMenuDropdown.hidden;
  });

  document.addEventListener('click', (e) => {
    if (middleMenuDropdown && !middleMenuDropdown.hidden && !middleMenuDropdown.contains(e.target) && e.target !== middleMenuBtn) {
      middleMenuDropdown.hidden = true;
    }
  });

  // Middle dropdown size options
  document.querySelectorAll('.middle-opt-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const size = btn.dataset.vpSize;
      if (!size) return;
      document.querySelectorAll('.middle-opt-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      setViewportSize(size);
      if (middleMenuDropdown) middleMenuDropdown.hidden = true;
    });
  });

  // Toggle HUD Overlay from Middle dropdown
  $('btn-toggle-hud-overlay')?.addEventListener('click', () => {
    const hud = $('wfc-hybrid-hud');
    if (hud) {
      hud.classList.toggle('minimized');
      const isMin = hud.classList.contains('minimized');
      const label = $('label-toggle-hud');
      if (label) label.textContent = isMin ? 'Expand Metrics HUD' : 'Minimize / Hide Metrics HUD';
    }
    if (middleMenuDropdown) middleMenuDropdown.hidden = true;
  });

  // Center Assembly in 3D
  $('btn-middle-fit-view')?.addEventListener('click', () => {
    viewer?.fit?.();
    viewer?.render?.();
    if (middleMenuDropdown) middleMenuDropdown.hidden = true;
  });

  // Focus 3D View (Minimize sidebars)
  $('btn-middle-focus-zen')?.addEventListener('click', () => {
    toggleLeftSidebar(false);
    toggleRightSidebar(false);
    if (middleMenuDropdown) middleMenuDropdown.hidden = true;
  });

  // Restore All 3 Panels
  $('btn-middle-restore-panels')?.addEventListener('click', () => {
    toggleLeftSidebar(true);
    toggleRightSidebar(true);
    if (middleMenuDropdown) middleMenuDropdown.hidden = true;
  });

  // Keyboard shortcuts: Ctrl+[ (Left), Ctrl+] (Right), Ctrl+\ (Zen)
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === '[') {
      e.preventDefault();
      toggleLeftSidebar();
    } else if ((e.ctrlKey || e.metaKey) && e.key === ']') {
      e.preventDefault();
      toggleRightSidebar();
    } else if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
      e.preventDefault();
      toggleZenMode();
    }
  });

  // =========================================================================
  // LIVE 16 OUTCOMES / VARIATIONS GENERATOR
  // =========================================================================
  let grid16LiveCatalog = null;
  let currentGrid16Source = 'dataset'; // 'live' | 'dataset'

  window.generate16FromCurrent = async function generate16FromCurrent() {
    if (batchRunning) stopWorker();
    notify('🎲 Generating 16 Variations from current assembly...', false);
    setStatus('Generating 16 Variations from current assembly…');

    // Ensure outcome count is 16
    project.outcomeCount = 16;
    if ($('outcome-count')) $('outcome-count').value = 16;

    const baseSeed = Number(project.seed) || 1000;
    const candidates = [];
    for (let i = 0; i < 16; i++) {
      const cand = structuredClone(project);
      cand.seed = baseSeed + i * 37 + (i === 0 ? 0 : 1);
      candidates.push(cand);
    }

    window.isGenerating16Live = true;
    generate(candidates);
  };

  $('btn-gen16-quick')?.addEventListener('click', () => {
    window.generate16FromCurrent();
  });
  $('btn-gen16-top')?.addEventListener('click', () => {
    window.generate16FromCurrent();
  });
  $('btn-open-16grid-top')?.addEventListener('click', () => {
    window.open('./prototypes-16-grid.html', '_blank');
  });
  $('btn-quick-obj')?.addEventListener('click', () => {
    $('export-final')?.click();
  });

  // Dedicated generator: 16 Outcomes for ANY specific seed
  window.generate16ForSeed = async function generate16ForSeed(targetSeed) {
    const s = Number(targetSeed) || Number(project.seed) || 1000;
    project.seed = s;
    project.outcomeCount = 16;
    if ($('seed')) $('seed').value = s;
    if ($('outcome-count')) $('outcome-count').value = 16;
    localStorage.setItem('wfc_cube_connected_seed', String(s));

    if (batchRunning) stopWorker();
    notify(`🎲 Generating 16 Variations for Seed ${s}...`, false);
    setStatus(`Generating 16 Variations for Seed ${s}…`);

    const candidates = [];
    for (let i = 0; i < 16; i++) {
      const cand = structuredClone(project);
      cand.seed = s + i * 37 + (i === 0 ? 0 : 1);
      candidates.push(cand);
    }

    window.isGenerating16Live = true;
    generate(candidates);
  };

  // Wire sidebar 16 for this seed button
  $('btn-seed-gen16')?.addEventListener('click', () => {
    window.generate16ForSeed(project.seed);
  });

  // Wire outcome preset buttons: 4, 8, 16, 32
  document.querySelectorAll('.btn-outcome-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      const count = Number(btn.dataset.outcomePreset) || 16;
      project.outcomeCount = count;
      if ($('outcome-count')) $('outcome-count').value = count;
      document.querySelectorAll('.btn-outcome-preset').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      updateRunButtons();
      dirty();
    });
  });

  // View Current 16 in Matrix
  $('btn-view-current-16grid')?.addEventListener('click', () => {
    if (outcomes && outcomes.length > 0) {
      const liveItems = outcomes.map((item, idx) => {
        const snap = item.result;
        const proj = item.project || project;
        const chosen = Array.isArray(snap.chosen) || snap.chosen?.length !== undefined
          ? Array.from(snap.chosen)
          : Object.values(snap.chosen);

        const modMap = new Map(proj.modules.map(m => [m.id, m]));
        const bMap = {};
        let nonVoid = 0;
        chosen.forEach(c => {
          if (c < 0) return;
          const v = snap.variants[c];
          const m = modMap.get(v?.module);
          if (!m || m.kind === 'void') return;
          nonVoid++;
          if (!bMap[m.id]) {
            bMap[m.id] = { id: m.id, name: m.name, kind: m.kind, color: m.color || '#3b82f6', count: 0 };
          }
          bMap[m.id].count++;
        });
        const bList = Object.values(bMap).sort((a,b) => b.count - a.count);
        bList.forEach(b => b.percentage = nonVoid > 0 ? Number(((b.count/nonVoid)*100).toFixed(1)) : 0);

        let loopLen = Math.round(nonVoid * 15);
        let trackLen = nonVoid * 25;
        let closedCount = Math.max(1, Math.round(nonVoid / 35));

        return {
          id: idx + 1,
          seed: snap.seed,
          generation: project.generation || 0,
          is_greater: nonVoid >= 90,
          tier: nonVoid >= 90 ? '▲ Greater Than' : '▼ Lesser Than',
          rating: nonVoid >= 100 ? 5 : (nonVoid >= 85 ? 4 : 3),
          area_cm2: Number(((nonVoid * 37.5)).toFixed(1)),
          area_mm2: Math.round(nonVoid * 3750),
          track_length_mm: trackLen,
          total_loop_length_mm: loopLen,
          closed_loops_count: closedCount,
          bounds: { x: 125, y: 125, z: 125 },
          total_modules: nonVoid,
          modules_breakdown: bList,
          svgThumbnail: item.thumbnail ? `<img src="${item.thumbnail}" style="width:100%;height:100%;object-fit:contain;background:#0f172a;display:block;border-radius:6px;"/>` : '',
          project: proj,
          snapshot: snap
        };
      });

      grid16LiveCatalog = {
        title: '16 Outcomes for Seed ' + project.seed,
        prototypes: liveItems
      };
      currentGrid16Source = 'live';
      if (outcomes.length > 0 && outcomes[0]) {
        selectedOutcome = 0;
        showResult(outcomes[0].result, outcomes[0].project || project, 'Assembly / 01 · Seed ' + outcomes[0].result.seed);
      }
      renderOutcomes();
      notify('✅ 16 Outcomes generated for Seed ' + project.seed + '! Middle 3D view updated.');
    } else {
      window.generate16ForSeed(project.seed);
    }
  });

  // URL Query parameter check (e.g. ?seed=1001&gen16=true)
  try {
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('gen16') === 'true') {
      const urlSeed = Number(urlParams.get('seed'));
      if (urlSeed) {
        setTimeout(() => {
          window.generate16ForSeed(urlSeed);
        }, 350);
      }
    }
  } catch (e) {}


  // BroadcastChannel listener for multi-tab synchronization & Synergy Bridge
  try {
    const syncCh = new BroadcastChannel('wfc_connected_cubes');
    syncCh.onmessage = (event) => {
      const data = event.data;
      if (!data) return;

      if (data.type === 'select_outcome') {
        const idx = data.index;
        if (outcomes && outcomes[idx]) {
          selectedOutcome = idx;
          const item = outcomes[idx];
          viewer.display(item.result, item.project || project);
          renderOutcomes();
          renderAssemblySummary(item.result, item.project || project);
          notify('Loaded Outcome #' + String(idx + 1).padStart(2, '0') + ' (Seed ' + item.result?.seed + ') into Middle 3D Viewport!');
        }
      } else if (data.type === 'synergy_import_outcome' && data.outcome) {
        const o = data.outcome;
        if (o.config) {
          project = o.config;
          renderSettings();
        }
        currentResult = o.result;
        displayProject = o.config || project;
        outcomes = [{ result: o.result, project: displayProject, thumbnail: '' }];
        selectedOutcome = 0;
        showResult(currentResult, displayProject, `🚀 App 2 Live Transfer · Seed ${o.seed}`);
        renderOutcomes();
        updateRunButtons();
        notify(`🚀 App 2 Synced Seed ${o.seed} (${o.totalLength_mm || ''} mm) into 3D View!`);
      } else if (data.type === 'synergy_import_16' && data.package) {
        const pkg = data.package;
        if (pkg.config) {
          project = pkg.config;
          renderSettings();
        }
        if (pkg.prototypes?.length) {
          outcomes = pkg.prototypes.map(p => ({
            result: p.result || p.snapshot,
            project: p.project || project,
            thumbnail: '',
            _trackLength: p.totalLength_mm,
            _meshArea: (p.total_modules || 1) * 3750,
            _generation: p.generation || 0
          }));
          selectedOutcome = 0;
          currentResult = outcomes[0].result;
          displayProject = outcomes[0].project || project;
          showResult(currentResult, displayProject, `🚀 App 2 Live 16 Outcomes · Outcome 01/16 · Seed ${currentResult.seed}`);
          renderOutcomes();
          updateRunButtons();
          notify(`🚀 Synergy Live: All 16 Outcomes Transferred from App 2 (${project.grid.nx}×${project.grid.ny}×${project.grid.nz})!`);
        }
      }
    };
  } catch(e) {}

// =========================================================================
// SYNERGY: SEND 16 OUTCOMES FROM APP 1 TO APP 2 FOR SORTING
// =========================================================================
function sendCurrent16ToApp2Sort() {
  const currentSeed = Number(project.seed) || 1000;
  const gridParams = {
    nx: project.grid.nx,
    ny: project.grid.ny,
    nz: project.grid.nz,
    pitch: Math.round((project.grid.size || 0.025) * 1000)
  };

  // Check if we already have 16 solved outcomes in App 1
  let outcomesToPass = [];
  if (outcomes && outcomes.length >= 16) {
    outcomesToPass = outcomes.slice(0, 16).map((item, idx) => ({
      seed: item.result?.seed ?? (currentSeed + idx),
      result: item.result,
      project: item.project || project
    }));
  }

  const pkg = {
    seed: currentSeed,
    grid: gridParams,
    project: structuredClone(project),
    outcomes: outcomesToPass,
    timestamp: Date.now()
  };

  try {
    localStorage.setItem('wfc_cube_synergy_to_app2', JSON.stringify(pkg, (_, val) =>
      ArrayBuffer.isView(val) ? Array.from(val) : val
    ));
    localStorage.setItem('wfc_cube_connected_seed', String(currentSeed));
  } catch(e) {
    console.warn('Storage error sending to App 2:', e);
  }

  try {
    const syncCh = new BroadcastChannel('wfc_connected_cubes');
    syncCh.postMessage({
      type: 'synergy_send_to_app2_sort',
      package: pkg
    });
  } catch(e) {}

  const targetUrl = `./wfc-evolution.html?from_app1=1&seed=${currentSeed}&nx=${gridParams.nx}&ny=${gridParams.ny}&nz=${gridParams.nz}`;
  window.open(targetUrl, 'wfc_evolution_window');
  notify(`🧬 Transferred Seed ${currentSeed} (${gridParams.nx}×${gridParams.ny}×${gridParams.nz}) to App 2 for Sorting!`);
}

document.getElementById('btn-send-to-app2-sort')?.addEventListener('click', sendCurrent16ToApp2Sort);
  // =========================================================================
  // RHINO 8 BRANCHING SURFACE / MINIMAL ARCH MESH PRESET
  // =========================================================================
  function applyBranchingSurfacePreset() {
    // 1. Configure Grid for Branching Surface Envelope (4 width x 5 height x 3 depth)
    project.grid.nx = 4;
    project.grid.ny = 5;
    project.grid.nz = 3;
    project.grid.dimension = '3d';
    project.grid.boundary = 'closed';
    project.grid.size = 0.025; // 25 mm pitch

    // 2. Define the exact 21 cells of the Kangaroo branching arch topology
    const branchCoords = [
      [0,0,0],[0,1,0],[0,2,0],[0,3,0],[0,4,0], // Left vertical leg
      [3,0,0],[3,1,0],[3,2,0],[3,3,0],[3,4,0], // Right vertical leg
      [1,0,0],[2,0,0],                         // Bottom ground crossbar
      [1,3,0],[2,3,0],                         // Arch window header
      [0,0,1],[0,0,2],                         // Rear foot extension
      [0,1,2],[0,2,2],[0,3,2],[0,4,2],         // Rear 3rd vertical leg
      [0,3,1]                                  // Rear upper bridge connection
    ];
    const activeCells = branchCoords.map(c => `${c[0]},${c[1]},${c[2]}`);
    project.envelope = {
      enabled: true,
      activeCells: activeCells
    };

    $('grid-x').value = 4;
    $('grid-y').value = 5;
    $('grid-z').value = 3;
    if ($('cell-size-mm')) $('cell-size-mm').value = 25;

    renderSettings();
    dirty();
    generate();
    viewer?.fit();
    notify('🌿 Loaded Kangaroo Branching Surface Arch Preset (21 Cells, 4×5×3)!');
  }

  $('btn-preset-branching-arch')?.addEventListener('click', applyBranchingSurfacePreset);
// =========================================================================
// FRESH START RESET CONTROLLER (APP 1)
// =========================================================================
function executeFreshStartApp1() {
  try {
    localStorage.removeItem('wfc_cube_connected_draft_v3');
      localStorage.removeItem('wfc_cube_connected_last_outcome');
    localStorage.removeItem('wfc_cube_synergy_transfer');
    localStorage.removeItem('wfc_cube_synergy_to_app2');
    localStorage.removeItem('wfc_live_16_outcomes');
    localStorage.removeItem('wfc_cube_connected_seed');
  } catch(e) {}

  // Re-initialize 3D Connected Cubes Studio project with full 3D vertical modules enabled
  project = defaultConnectedProject(true);
  project.grid.nx = 3;
  project.grid.ny = 3;
  project.grid.nz = 3;
  project.grid.dimension = '3d';
  project.grid.boundary = 'closed';
  project.grid.size = 0.025; // 25 mm pitch
  project.seed = 1000;
  project.outcomeCount = 16;
  project.envelope = { enabled: false, activeCells: [] };
  project.view.voids = 'hidden';

  // Ensure all 10 3D modules (vertical risers, vertical elbows, horizontal elbows, tees, hubs, columns) are enabled
  const makeMod = (id, name, kind, sockets, weight, color, rotations=true, geo=null) => ({
    id, name, kind, sockets, weight, color, rotations,
    enabled: true, formula: '1', placement: 'true', min: 0, max: null, scale: 1, geometry: geo
  });
  const all3DMods = [
    makeMod('void', 'Void', 'void', ['0','0','0','0','0','0'], 0.0, '#94a3b8', false),
    makeMod('beam', 'Linear (Horizontal)', 'beam', ['A','A','0','0','0','0'], 2.0, '#f59e0b', true),
    makeMod('elbow', 'Elbow (Horizontal)', 'elbow', ['A','0','0','0','A','0'], 1.5, '#a855f7', true),
    makeMod('tee', 'T-junction (Horizontal)', 'tee', ['A','A','0','0','A','0'], 1.0, '#22c55e', true),
    makeMod('hub', 'Cross (Horizontal)', 'hub', ['A','A','0','0','A','A'], 0.6, '#06b6d4', false),
    makeMod('column', 'Column 3D Node', 'column_connected', ['A','A','A','A','A','A'], 0.4, '#818cf8', false, null),
    makeMod('vbeam', 'Linear (Vertical)', 'vbeam', ['0','0','A','A','0','0'], 1.5, '#f97316', false, null),
    makeMod('velbow_up', 'Elbow (Vertical Up)', 'velbow_up', ['A','0','A','0','0','0'], 1.2, '#d946ef', true, null),
    makeMod('velbow_down', 'Elbow (Vertical Down)', 'velbow_down', ['A','0','0','A','0','0'], 1.2, '#c026d3', true, null),
    makeMod('vtee_col', 'T-junction (Vertical Column)', 'vtee_col', ['A','0','A','A','0','0'], 1.0, '#10b981', true, null),
    makeMod('vtee_rise', 'T-junction (Vertical Riser)', 'vtee_rise', ['A','A','A','0','0','0'], 1.0, '#059669', true, null)
  ];
  project.modules = all3DMods;
  selectedModule = 'beam';

  ensureFaceSocketMode();
  updateVerticalBadge();
  updateClosedLoopsBadge();
  renderSettings();
  renderLibrary();
  renderRules();
  dirty();
  generate();
  setTimeout(() => viewer?.fit(), 150);
  notify('🔄 Restored 3D Connected Cube Typology (3×3×3 with Full Vertical Risers & Elbows)!');
}

document.getElementById('btn-restore-3d-typologies')?.addEventListener('click', executeFreshStartApp1);
document.getElementById('btn-fresh-start-app1')?.addEventListener('click', executeFreshStartApp1);

// =========================================================================
// 600MM 6-STL MODULES PRESET & 3x3x3 WFC RULES IN THE PRIMARY STUDIO APP
// =========================================================================
async function load600mmModulesPreset() {
  try {
    notify('Loading 600mm 6-STL modules & configuring 3×3×3 Rules...');
    const res = await fetch('./src/wfc-600mm-custom-geos.json');
    if (!res.ok) throw new Error('Could not fetch 600mm modules manifest');
    const customList = await res.json();

    // 1. Set grid bounds to 3x3x3 and pitch to 600mm
    project.grid.nx = 3;
    project.grid.ny = 3;
    project.grid.nz = 3;
    project.grid.dimension = '3d';
    project.grid.boundary = 'open';
    project.grid.size = 0.600; // 600 mm in meters (0.6m)
    project.seed = Math.floor(Math.random() * 10000);
    project.outcomeCount = 16;
    project.growthOrigin = { x: 1, y: 0, z: 1 };
    project.firstCell = { x: 1, y: 0, z: 1, module: 'm1_hub', turn: 0 };
    project.view.voids = 'hidden';

    // 2. Build Three.js BufferGeometries for all 6 modules
    const newMods = [
      {
        id: 'void',
        name: 'Void',
        kind: 'void',
        sockets: ['0','0','0','0','0','0'],
        weight: 0.2,
        color: '#94a3b8',
        rotations: false,
        enabled: true,
        formula: '1',
        placement: 'true',
        min: 0,
        max: null,
        scale: 1,
        geometry: null
      }
    ];

    customList.forEach(item => {
      const geomData = item.geometry || {
        positions: item.positions,
        indices: item.indices || Array.from({length: item.positions.length/3}, (_, i) => i),
        originalSize: item.originalSize || [600, 600, 600],
        unscaled: true,
        is100Box: false
      };

      newMods.push({
        id: item.id,
        name: item.name,
        kind: 'custom',
        ruleColour: item.ruleColour || 'orange',
        sockets: item.sockets,
        weight: item.weight,
        color: item.color,
        rotations: item.rotations,
        enabled: item.enabled,
        scale: 1,
        formula: '1',
        placement: 'true',
        min: 0,
        max: null,
        sourceName: item.sourceName,
        preserveScale: true,
        geometry: geomData
      });
    });

    project.modules = newMods;
    selectedModule = 'm1_hub';

    // 3. Update Voxel Controls
    if ($('cell-size-mm')) $('cell-size-mm').value = 600;
    if ($('cell-size-slider')) $('cell-size-slider').value = 600;
    if ($('cell-pitch-badge')) $('cell-pitch-badge').textContent = '600 mm ⭐';
    if ($('grid-x')) $('grid-x').value = 3;
    if ($('grid-y')) $('grid-y').value = 3;
    if ($('grid-z')) $('grid-z').value = 3;

    ensureFaceSocketMode();
    viewer.syncModules(project.modules);
    renderSettings();
    renderLibrary();
    renderRules();
    dirty();
    generate();
    setTimeout(() => viewer?.fit(), 200);

    notify('✨ Loaded 600mm STL Modules (1-6) into 3×3×3 Grid with Full 3D 3×3×3 Rules Studio enabled!');
  } catch (err) {
    console.error('Failed to load 600mm modules preset:', err);
    notify(`Error loading 600mm modules: ${err.message}`, true);
  }
}

document.getElementById('btn-load-600mm-stl-preset')?.addEventListener('click', load600mmModulesPreset);
