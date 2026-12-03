import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  FUNICULAR_MODULES,
  FunicularWFCSolver
} from './funicular-wfc-solver.js';
import {
  weldQuadAssembly,
  buildThreeMeshFromQuadCage,
  exportQuadAssemblyToOBJ,
  QUADRANT_COLORS
} from './funicular-geometry.js';

// Application State
const state = {
  nx: 6,
  ny: 1,
  nz: 6,
  cellSize: 100, // mm
  seed: 42,
  speed: 16, // steps per second
  boundary: 'open',
  allowCantilever: true,
  weights: {
    quarter_nw: 50,
    quarter_ne: 50,
    quarter_sw: 50,
    quarter_se: 50,
    horizontal: 50,
    vertical_x: 20,
    vertical_z: 20,
    void: 35
  },
  // Seed columns placed before WFC collapse
  seedColumns: [
    { cx: 1, cy: 0, cz: 1 },
    { cx: 3, cy: 0, cz: 3 }
  ],
  // Minimal surface geometry parameters
  rWaist: 20,
  rFlare: 46,
  height: 80,
  nAngle: 6,
  nHeight: 6,
  nFlange: 3,
  // View settings
  colorMode: 'quadrant',
  meshClosure: 'open', // 'open' or 'closed'
  thickness: 3.0,
  showWireframe: true,
  showGhostGrid: true,
  // Solver runtime
  solver: null,
  isPlaying: false,
  timerId: null,
  activeTiles: [],
  currentWeldedCage: null,
  // Outcomes gallery
  outcomes: [],
  activeOutcomeIndex: 0
};

// Three.js Scene Setup
let scene, camera, renderer, controls;
let surfaceMeshGroup, ghostGridGroup, shadowPlane;

function initThree() {
  const container = document.getElementById('viewport-container');
  if (!container) return;

  scene = new THREE.Scene();
  scene.background = new THREE.Color('#f6f4eb');

  const width = container.clientWidth || 800;
  const height = container.clientHeight || 560;

  camera = new THREE.PerspectiveCamera(40, width / height, 1, 10000);
  camera.position.set(450, 360, 520);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI / 2 - 0.02; // Don't go below ground
  controls.target.set(300, 40, 300);

  // Lighting
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.72);
  scene.add(ambientLight);

  const dirLight = new THREE.DirectionalLight(0xfffaed, 0.95);
  dirLight.position.set(400, 750, 450);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 2048;
  dirLight.shadow.mapSize.height = 2048;
  dirLight.shadow.camera.near = 50;
  dirLight.shadow.camera.far = 2500;
  dirLight.shadow.camera.left = -800;
  dirLight.shadow.camera.right = 800;
  dirLight.shadow.camera.top = 800;
  dirLight.shadow.camera.bottom = -800;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);

  const fillLight = new THREE.DirectionalLight(0xbad2e8, 0.45);
  fillLight.position.set(-400, 300, -350);
  scene.add(fillLight);

  // Ground plane receiving soft shadows
  const planeGeo = new THREE.PlaneGeometry(3000, 3000);
  const planeMat = new THREE.ShadowMaterial({ opacity: 0.16 });
  shadowPlane = new THREE.Mesh(planeGeo, planeMat);
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.2;
  shadowPlane.receiveShadow = true;
  scene.add(shadowPlane);

  // Groups
  surfaceMeshGroup = new THREE.Group();
  scene.add(surfaceMeshGroup);

  ghostGridGroup = new THREE.Group();
  scene.add(ghostGridGroup);

  // Resize listener
  window.addEventListener('resize', onWindowResize);

  // Render loop
  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }
  animate();
}

function onWindowResize() {
  const container = document.getElementById('viewport-container');
  if (!container || !renderer || !camera) return;
  const width = container.clientWidth;
  const height = container.clientHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

/**
 * Initialize / Reset Solver
 */
function resetSolver() {
  stopPlayback();

  state.solver = new FunicularWFCSolver({
    nx: state.nx,
    ny: state.ny,
    nz: state.nz,
    seed: state.seed,
    weights: state.weights,
    allowCantilever: state.allowCantilever,
    boundary: state.boundary
  });

  // Apply seed columns
  state.seedColumns.forEach(sc => {
    state.solver.pinColumn(sc.cx, sc.cy || 0, sc.cz);
  });

  updateSceneGeometry();
  updateUIStats();
  renderSeedColumnsList();
  render2DGridMatrix();
}

/**
 * Perform a single step of WFC collapse
 */
function stepSolver() {
  if (!state.solver) resetSolver();
  const res = state.solver.step();
  updateSceneGeometry();
  updateUIStats();
  render2DGridMatrix();
  if (res.done) {
    stopPlayback();
    if (res.status === 'contradiction') {
      showStatusMessage('Contradiction encountered. Backtracking limit reached or rules over-constrained.', 'error');
    } else {
      showStatusMessage('WFC collapse complete! Funicular minimal surfaces fully welded.', 'success');
    }
  }
}

/**
 * Run full WFC solve synchronously
 */
function solveAll() {
  if (!state.solver) resetSolver();
  const res = state.solver.solve(8000);
  updateSceneGeometry();
  updateUIStats();
  render2DGridMatrix();
  if (res.status === 'contradiction') {
    showStatusMessage('Contradiction encountered during collapse.', 'error');
  } else {
    showStatusMessage(`WFC solved in ${res.decisions} decisions! All funicular surfaces continuous.`, 'success');
  }
}

function startPlayback() {
  if (state.isPlaying) return;
  state.isPlaying = true;
  document.getElementById('btn-play-pause')?.classList.add('active');
  const btn = document.getElementById('btn-play-pause');
  if (btn) btn.innerHTML = '⏸ Pause';

  const intervalMs = Math.max(16, Math.round(1000 / state.speed));
  state.timerId = setInterval(() => {
    if (!state.solver || state.solver.status === 'collapsed' || state.solver.status === 'contradiction') {
      stopPlayback();
      return;
    }
    stepSolver();
  }, intervalMs);
}

function stopPlayback() {
  state.isPlaying = false;
  if (state.timerId) {
    clearInterval(state.timerId);
    state.timerId = null;
  }
  const btn = document.getElementById('btn-play-pause');
  if (btn) {
    btn.classList.remove('active');
    btn.innerHTML = '▶ Play Collapse';
  }
}

/**
 * Generate 4 Seed Variations for the Outcome Gallery
 */
function generateOutcomes(count = 4) {
  state.outcomes = [];
  const baseSeed = state.seed;

  for (let i = 0; i < count; i++) {
    const seed = baseSeed + i;
    const testSolver = new FunicularWFCSolver({
      nx: state.nx,
      ny: state.ny,
      nz: state.nz,
      seed,
      weights: state.weights,
      allowCantilever: state.allowCantilever,
      boundary: state.boundary
    });

    state.seedColumns.forEach(sc => {
      testSolver.pinColumn(sc.cx, sc.cy || 0, sc.cz);
    });

    const res = testSolver.solve(8000);
    const tiles = testSolver.getAssemblyTiles();

    // Stats
    let cols = 0, slabs = 0, voids = 0;
    tiles.forEach(t => {
      if (t.type === 'quarter') cols++;
      else if (t.type === 'horizontal') slabs++;
      else if (t.type === 'null') voids++;
    });

    state.outcomes.push({
      seed,
      index: i,
      status: res.status,
      decisions: res.decisions,
      columnsCount: Math.round(cols / 4),
      slabsCount: slabs,
      voidsCount: voids,
      tiles
    });
  }

  renderOutcomesGallery();
}

/**
 * Update 3D Geometry and Wireframe
 */
function updateSceneGeometry() {
  // Clear previous meshes
  while (surfaceMeshGroup.children.length > 0) {
    const c = surfaceMeshGroup.children.pop();
    if (c.geometry) c.geometry.dispose();
  }
  while (ghostGridGroup.children.length > 0) {
    const c = ghostGridGroup.children.pop();
    if (c.geometry) c.geometry.dispose();
  }

  if (!state.solver) return;

  const tiles = state.solver.getAssemblyTiles();
  state.activeTiles = tiles;

  // Filter non-null tiles for welding
  const solidTiles = tiles.filter(t => t.type !== 'null');
  if (solidTiles.length === 0) {
    updateGhostGrid();
    return;
  }

  // Weld into continuous quad cage
  const cage = weldQuadAssembly(solidTiles, {
    S: state.cellSize,
    H: state.height,
    rWaist: state.rWaist,
    rFlare: state.rFlare,
    nAngle: state.nAngle,
    nHeight: state.nHeight,
    nFlange: state.nFlange
  });
  state.currentWeldedCage = cage;

  // Build Three.js surface mesh
  let uniformCol = '#8ba89f';
  if (state.colorMode === 'clay') uniformCol = '#ded9c9';
  else if (state.colorMode === 'uniform') uniformCol = '#8ba89f';

  const { surfaceGeometry, wireMesh } = buildThreeMeshFromQuadCage(cage, {
    colorMode: state.colorMode,
    meshClosure: state.meshClosure,
    thickness: state.thickness,
    uniformColor: uniformCol,
    wireColor: '#2b3a36'
  });

  const material = new THREE.MeshStandardMaterial({
    vertexColors: state.colorMode === 'quadrant',
    color: state.colorMode === 'quadrant' ? 0xffffff : new THREE.Color(uniformCol),
    roughness: 0.35,
    metalness: 0.05,
    side: THREE.DoubleSide
  });

  const mainMesh = new THREE.Mesh(surfaceGeometry, material);
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  surfaceMeshGroup.add(mainMesh);

  if (state.showWireframe) {
    surfaceMeshGroup.add(wireMesh);
  }

  // Adjust camera target to center of grid
  const centerX = (state.nx * state.cellSize) / 2;
  const centerY = (state.ny * state.height) / 2;
  const centerZ = (state.nz * state.cellSize) / 2;
  controls.target.set(centerX, centerY, centerZ);

  updateGhostGrid();
}

/**
 * Render subtle uncollapsed cell bounding boxes / ghost grid
 */
function updateGhostGrid() {
  if (!state.showGhostGrid || !state.solver) return;

  const boxGeo = new THREE.BoxGeometry(state.cellSize, state.height, state.cellSize);
  const edgesGeo = new THREE.EdgesGeometry(boxGeo);

  for (let i = 0; i < state.solver.total; i++) {
    const rem = state.solver.remaining[i];
    if (rem > 1) {
      // Cell is in superposition
      const { x, y, z } = state.solver.cellCoord(i);
      const wireMat = new THREE.LineBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: Math.min(0.5, 0.1 + (rem / state.solver.numModules) * 0.4)
      });
      const wire = new THREE.LineSegments(edgesGeo, wireMat);
      wire.position.set(
        x * state.cellSize + state.cellSize / 2,
        y * state.height + state.height / 2,
        z * state.cellSize + state.cellSize / 2
      );
      ghostGridGroup.add(wire);
    }
  }
}

/**
 * Update UI Stats
 */
function updateUIStats() {
  if (!state.solver) return;
  const total = state.solver.total;
  let resolved = 0;
  for (let i = 0; i < total; i++) {
    if (state.solver.remaining[i] <= 1) resolved++;
  }

  const statResolved = document.getElementById('stat-resolved');
  if (statResolved) statResolved.textContent = `${resolved} / ${total}`;

  const pct = Math.round((resolved / total) * 100);
  const statProgress = document.getElementById('stat-progress-bar');
  if (statProgress) statProgress.style.width = `${pct}%`;

  const statDecisions = document.getElementById('stat-decisions');
  if (statDecisions) statDecisions.textContent = `${state.solver.decisions}`;

  const statBacktracks = document.getElementById('stat-backtracks');
  if (statBacktracks) statBacktracks.textContent = `${state.solver.backtracks}`;

  if (state.currentWeldedCage) {
    const statVerts = document.getElementById('stat-vertices');
    if (statVerts) statVerts.textContent = `${state.currentWeldedCage.vertices.length}`;
    const statQuads = document.getElementById('stat-quads');
    if (statQuads) statQuads.textContent = `${state.currentWeldedCage.quads.length}`;
  }

  // Count complete columns
  let quarterCount = 0;
  state.activeTiles.forEach(t => {
    if (t.type === 'quarter') quarterCount++;
  });
  const statCols = document.getElementById('stat-columns');
  if (statCols) statCols.textContent = `${Math.floor(quarterCount / 4)}`;

  const badge = document.getElementById('status-badge');
  if (badge) {
    if (state.solver.status === 'collapsed') {
      badge.textContent = '✓ Collapsed (Continuous Surface)';
      badge.className = 'status-badge success';
    } else if (state.solver.status === 'contradiction') {
      badge.textContent = '⚠ Contradiction';
      badge.className = 'status-badge error';
    } else if (state.solver.status === 'solving') {
      badge.textContent = '⟳ Collapsing...';
      badge.className = 'status-badge solving';
    } else {
      badge.textContent = '● Superposition Ready';
      badge.className = 'status-badge ready';
    }
  }
}

function showStatusMessage(msg, type = 'info') {
  const el = document.getElementById('live-status-message');
  if (!el) return;
  el.textContent = msg;
  el.className = `status-bar-message ${type}`;
  setTimeout(() => {
    if (el.textContent === msg) el.className = 'status-bar-message';
  }, 4500);
}

/**
 * 2D Plan Grid Matrix
 */
function render2DGridMatrix() {
  const matrixContainer = document.getElementById('plan-matrix');
  if (!matrixContainer || !state.solver) return;

  matrixContainer.innerHTML = '';
  matrixContainer.style.display = 'grid';
  matrixContainer.style.gridTemplateColumns = `repeat(${state.nx}, 1fr)`;
  matrixContainer.style.gap = '2px';

  for (let z = 0; z < state.nz; z++) {
    for (let x = 0; x < state.nx; x++) {
      const idx = state.solver.cellIndex(x, 0, z);
      const rem = state.solver.remaining[idx];
      const modIdx = state.solver.chosen[idx];

      const cellDiv = document.createElement('div');
      cellDiv.className = 'matrix-cell';
      cellDiv.title = `Cell (${x}, ${z}): ${rem} possible modules`;

      if (rem > 1) {
        cellDiv.classList.add('superposition');
        cellDiv.innerHTML = `<span class="cell-num">${rem}</span>`;
      } else if (modIdx >= 0) {
        const mod = state.solver.modules[modIdx];
        cellDiv.classList.add(`mod-${mod.type}`);
        if (mod.type === 'quarter') {
          cellDiv.style.backgroundColor = mod.color;
          cellDiv.innerHTML = `<span class="cell-icon"> quarter</span>`;
        } else if (mod.type === 'horizontal') {
          cellDiv.style.backgroundColor = '#8ba89f';
          cellDiv.innerHTML = `<span class="cell-icon"> slab</span>`;
        } else if (mod.type === 'null') {
          cellDiv.style.backgroundColor = '#f1f5f9';
          cellDiv.innerHTML = `<span class="cell-icon quiet">∅</span>`;
        }
      }

      // Check if this cell is part of a seed column
      const isSeed = state.seedColumns.some(sc => {
        return (x === sc.cx || x === sc.cx + 1) && (z === sc.cz || z === sc.cz + 1);
      });
      if (isSeed) {
        cellDiv.classList.add('seed-cell');
      }

      // Click to place/remove seed column
      cellDiv.addEventListener('click', () => {
        toggleSeedColumn(x, z);
      });

      matrixContainer.appendChild(cellDiv);
    }
  }
}

// Funicular WFC Undo / Redo Subsystem
const wfcUndoStack = [];
const wfcRedoStack = [];
const MAX_WFC_UNDO = 50;
let isWfcUndoRedoing = false;

function snapshotWfcState(action = 'Change') {
  return {
    action,
    seedColumns: JSON.parse(JSON.stringify(state.seedColumns)),
    weights: { ...state.weights },
    nx: state.nx,
    ny: state.ny,
    nz: state.nz,
    seed: state.seed,
    rWaist: state.rWaist,
    rFlare: state.rFlare,
    height: state.height
  };
}

function pushWfcUndo(action = 'Action') {
  if (isWfcUndoRedoing) return;
  wfcUndoStack.push(snapshotWfcState(action));
  if (wfcUndoStack.length > MAX_WFC_UNDO) wfcUndoStack.shift();
  wfcRedoStack.length = 0;
  updateWfcUndoUI();
}

function updateWfcUndoUI() {
  const btnUndo = document.getElementById('btn-wfc-undo');
  const btnRedo = document.getElementById('btn-wfc-redo');
  if (btnUndo) {
    btnUndo.disabled = wfcUndoStack.length === 0;
    btnUndo.title = wfcUndoStack.length > 0
      ? `Undo: ${wfcUndoStack[wfcUndoStack.length - 1].action} (Ctrl+Z)`
      : 'Nothing to undo (Ctrl+Z)';
  }
  if (btnRedo) {
    btnRedo.disabled = wfcRedoStack.length === 0;
    btnRedo.title = wfcRedoStack.length > 0
      ? `Redo: ${wfcRedoStack[wfcRedoStack.length - 1].action} (Ctrl+Y)`
      : 'Nothing to redo (Ctrl+Y)';
  }
}

function doWfcUndo() {
  if (wfcUndoStack.length === 0) {
    showStatusMessage('Nothing to undo (Ctrl+Z).');
    return;
  }
  isWfcUndoRedoing = true;
  try {
    wfcRedoStack.push(snapshotWfcState('Redo state'));
    const prev = wfcUndoStack.pop();
    state.seedColumns = prev.seedColumns;
    Object.assign(state.weights, prev.weights);
    state.nx = prev.nx;
    state.ny = prev.ny;
    state.nz = prev.nz;
    state.seed = prev.seed;
    state.rWaist = prev.rWaist;
    state.rFlare = prev.rFlare;
    state.height = prev.height;

    // Update inputs
    const inNx = document.getElementById('input-grid-x');
    const inNz = document.getElementById('input-grid-z');
    const inNy = document.getElementById('input-grid-y');
    const inSeed = document.getElementById('input-seed');
    if (inNx) inNx.value = state.nx;
    if (inNz) inNz.value = state.nz;
    if (inNy) inNy.value = state.ny;
    if (inSeed) inSeed.value = state.seed;

    updateWeightSlidersFromState();
    resetSolver();
    solveAll();
    updateWfcUndoUI();
    showStatusMessage(`↶ Undone: ${prev.action} (Ctrl+Z)`);
  } catch (err) {
    showStatusMessage(err.message, 'error');
  } finally {
    isWfcUndoRedoing = false;
  }
}

function doWfcRedo() {
  if (wfcRedoStack.length === 0) {
    showStatusMessage('Nothing to redo (Ctrl+Y).');
    return;
  }
  isWfcUndoRedoing = true;
  try {
    wfcUndoStack.push(snapshotWfcState('Undo state'));
    const next = wfcRedoStack.pop();
    state.seedColumns = next.seedColumns;
    Object.assign(state.weights, next.weights);
    state.nx = next.nx;
    state.ny = next.ny;
    state.nz = next.nz;
    state.seed = next.seed;
    state.rWaist = next.rWaist;
    state.rFlare = next.rFlare;
    state.height = next.height;

    const inNx = document.getElementById('input-grid-x');
    const inNz = document.getElementById('input-grid-z');
    const inNy = document.getElementById('input-grid-y');
    const inSeed = document.getElementById('input-seed');
    if (inNx) inNx.value = state.nx;
    if (inNz) inNz.value = state.nz;
    if (inNy) inNy.value = state.ny;
    if (inSeed) inSeed.value = state.seed;

    updateWeightSlidersFromState();
    resetSolver();
    solveAll();
    updateWfcUndoUI();
    showStatusMessage(`↷ Redone: ${next.action} (Ctrl+Y)`);
  } catch (err) {
    showStatusMessage(err.message, 'error');
  } finally {
    isWfcUndoRedoing = false;
  }
}

function toggleSeedColumn(x, z) {
  pushWfcUndo("Toggle Seed Column");
  // If clicked near edge, clamp
  const cx = Math.min(x, state.nx - 2);
  const cz = Math.min(z, state.nz - 2);
  if (cx < 0 || cz < 0) return;

  const existingIdx = state.seedColumns.findIndex(sc => sc.cx === cx && sc.cz === cz);
  if (existingIdx >= 0) {
    state.seedColumns.splice(existingIdx, 1);
    showStatusMessage(`Removed Seed Column at (${cx}, ${cz})`);
  } else {
    state.seedColumns.push({ cx, cy: 0, cz });
    showStatusMessage(`Pinned Seed 4-Quadrant Column at (${cx}, ${cz})`);
  }
  resetSolver();
}

function renderSeedColumnsList() {
  const container = document.getElementById('seed-columns-list');
  if (!container) return;
  container.innerHTML = '';

  if (state.seedColumns.length === 0) {
    container.innerHTML = '<span class="quiet" style="font-size:11px;">No columns pinned. Click on the 2D grid to stamp seed columns.</span>';
    return;
  }

  state.seedColumns.forEach((sc, idx) => {
    const item = document.createElement('div');
    item.className = 'seed-col-item';
    item.innerHTML = `
      <span>🏛 Column at (${sc.cx}, ${sc.cz})</span>
      <button type="button" class="btn-remove-seed" data-index="${idx}" title="Remove seed">✕</button>
    `;
    item.querySelector('.btn-remove-seed').addEventListener('click', e => {
      e.stopPropagation();
      state.seedColumns.splice(idx, 1);
      resetSolver();
    });
    container.appendChild(item);
  });
}

/**
 * Render Outcomes Gallery
 */
function renderOutcomesGallery() {
  const gallery = document.getElementById('outcomes-container');
  if (!gallery) return;
  gallery.innerHTML = '';

  state.outcomes.forEach((oc, idx) => {
    const card = document.createElement('div');
    card.className = `outcome-card ${idx === state.activeOutcomeIndex ? 'active' : ''}`;
    card.innerHTML = `
      <div class="oc-header">
        <strong>Var ${idx + 1}</strong>
        <span class="oc-seed">Seed ${oc.seed}</span>
      </div>
      <div class="oc-stats">
        <span>🏛 ${oc.columnsCount} Cols</span>
        <span>⬛ ${oc.slabsCount} Slabs</span>
        <span>💨 ${oc.voidsCount} Air</span>
      </div>
      <div class="oc-bar">
        <div style="width:${Math.min(100, (oc.columnsCount * 4 / (state.nx * state.nz)) * 100)}%;background:#71b9ba;"></div>
        <div style="width:${Math.min(100, (oc.slabsCount / (state.nx * state.nz)) * 100)}%;background:#8ba89f;"></div>
      </div>
    `;

    card.addEventListener('click', () => {
      state.activeOutcomeIndex = idx;
      loadOutcome(idx);
    });

    gallery.appendChild(card);
  });
}

function loadOutcome(idx) {
  const oc = state.outcomes[idx];
  if (!oc) return;
  state.seed = oc.seed;
  document.getElementById('input-seed').value = oc.seed;

  // Run solver with this seed
  resetSolver();
  solveAll();

  // Update card active classes
  const cards = document.querySelectorAll('.outcome-card');
  cards.forEach((c, i) => {
    c.classList.toggle('active', i === idx);
  });
}

/**
 * Architectural Presets
 */
export const PRESETS = {
  reference: {
    name: 'Reference 4-Quadrant Assembly',
    nx: 4,
    nz: 4,
    seedColumns: [{ cx: 1, cy: 0, cz: 1 }],
    weights: {
      quarter_nw: 50, quarter_ne: 50, quarter_sw: 50, quarter_se: 50,
      horizontal: 70, vertical_x: 0, vertical_z: 0, void: 20
    }
  },
  hypostyle: {
    name: 'Hypostyle Vault Hall (2 Columns)',
    nx: 6,
    nz: 6,
    seedColumns: [{ cx: 1, cy: 0, cz: 1 }, { cx: 3, cy: 0, cz: 3 }],
    weights: {
      quarter_nw: 50, quarter_ne: 50, quarter_sw: 50, quarter_se: 50,
      horizontal: 55, vertical_x: 15, vertical_z: 15, void: 30
    }
  },
  canopy: {
    name: 'Expansive Pavilion Canopy',
    nx: 8,
    nz: 8,
    seedColumns: [
      { cx: 1, cy: 0, cz: 1 },
      { cx: 5, cy: 0, cz: 1 },
      { cx: 1, cy: 0, cz: 5 },
      { cx: 5, cy: 0, cz: 5 }
    ],
    weights: {
      quarter_nw: 50, quarter_ne: 50, quarter_sw: 50, quarter_se: 50,
      horizontal: 60, vertical_x: 10, vertical_z: 10, void: 35
    }
  },
  tower: {
    name: '2-Story Stacked Pavilion',
    nx: 4,
    ny: 2,
    nz: 4,
    seedColumns: [{ cx: 1, cy: 0, cz: 1 }],
    weights: {
      quarter_nw: 50, quarter_ne: 50, quarter_sw: 50, quarter_se: 50,
      horizontal: 60, vertical_x: 20, vertical_z: 20, void: 25
    }
  }
};

function applyPreset(presetKey) {
  pushWfcUndo("Preset: " + presetKey);
  const p = PRESETS[presetKey];
  if (!p) return;
  state.nx = p.nx;
  state.ny = p.ny || 1;
  state.nz = p.nz;
  state.seedColumns = p.seedColumns ? JSON.parse(JSON.stringify(p.seedColumns)) : [];
  if (p.weights) {
    Object.assign(state.weights, p.weights);
  }

  // Update inputs
  const inNx = document.getElementById('input-grid-x');
  const inNz = document.getElementById('input-grid-z');
  const inNy = document.getElementById('input-grid-y');
  if (inNx) inNx.value = state.nx;
  if (inNz) inNz.value = state.nz;
  if (inNy) inNy.value = state.ny;

  updateWeightSlidersFromState();
  resetSolver();
  solveAll();
  generateOutcomes(4);
}

function updateWeightSlidersFromState() {
  const map = {
    'slider-weight-quarter': state.weights.quarter_nw,
    'slider-weight-slab': state.weights.horizontal,
    'slider-weight-wall': state.weights.vertical_x,
    'slider-weight-void': state.weights.void
  };
  for (const [id, val] of Object.entries(map)) {
    const slider = document.getElementById(id);
    if (slider) slider.value = val;
    const txt = document.getElementById(`val-${id.replace('slider-', '')}`);
    if (txt) txt.textContent = `${val}%`;
  }
}

/**
 * Setup Event Listeners
 */
function setupEventListeners() {
  // WFC Solver Action Buttons
  document.getElementById('btn-solve-all')?.addEventListener('click', () => {
    solveAll();
  });
  document.getElementById('btn-step')?.addEventListener('click', () => {
    stepSolver();
  });
  document.getElementById('btn-play-pause')?.addEventListener('click', () => {
    if (state.isPlaying) stopPlayback();
    else startPlayback();
  });
  document.getElementById('btn-wfc-undo')?.addEventListener('click', doWfcUndo);
  document.getElementById('btn-wfc-redo')?.addEventListener('click', doWfcRedo);

  // Global Ctrl+Z & Ctrl+Y
  window.addEventListener('keydown', (e) => {
    const isInput = ['input', 'textarea'].includes(document.activeElement?.tagName?.toLowerCase());
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'z') {
        if (e.shiftKey) {
          if (!isInput) { e.preventDefault(); doWfcRedo(); }
        } else {
          if (!isInput) { e.preventDefault(); doWfcUndo(); }
        }
      } else if (key === 'y') {
        if (!isInput) { e.preventDefault(); doWfcRedo(); }
      }
    }
  });

  document.getElementById('btn-reset')?.addEventListener('click', () => {
    resetSolver();
  });

  // Generate Outcomes
  document.getElementById('btn-gen-outcomes')?.addEventListener('click', () => {
    generateOutcomes(4);
  });

  // Grid Dimensions
  const onGridChange = () => {
    state.nx = parseInt(document.getElementById('input-grid-x')?.value || 6, 10);
    state.nz = parseInt(document.getElementById('input-grid-z')?.value || 6, 10);
    state.ny = parseInt(document.getElementById('input-grid-y')?.value || 1, 10);
    resetSolver();
  };
  document.getElementById('input-grid-x')?.addEventListener('change', onGridChange);
  document.getElementById('input-grid-z')?.addEventListener('change', onGridChange);
  document.getElementById('input-grid-y')?.addEventListener('change', onGridChange);

  // Speed Slider
  document.getElementById('slider-speed')?.addEventListener('input', e => {
    state.speed = parseInt(e.target.value, 10);
    const valSpan = document.getElementById('val-speed');
    if (valSpan) valSpan.textContent = `${state.speed} steps/s`;
    if (state.isPlaying) {
      stopPlayback();
      startPlayback();
    }
  });

  // Seed Input & Randomize
  document.getElementById('input-seed')?.addEventListener('change', e => {
    state.seed = parseInt(e.target.value, 10) || 42;
    resetSolver();
  });
  document.getElementById('btn-random-seed')?.addEventListener('click', () => {
    state.seed = Math.floor(Math.random() * 99999);
    const inSeed = document.getElementById('input-seed');
    if (inSeed) inSeed.value = state.seed;
    resetSolver();
    solveAll();
    generateOutcomes(4);
  });

  // Module Weights
  function bindWeightSlider(sliderId, weightKeys, valId) {
    const slider = document.getElementById(sliderId);
    if (!slider) return;
    slider.addEventListener('input', e => {
      const v = parseInt(e.target.value, 10);
      weightKeys.forEach(k => { state.weights[k] = v; });
      const valSpan = document.getElementById(valId);
      if (valSpan) valSpan.textContent = `${v}%`;
      resetSolver();
    });
  }
  bindWeightSlider('slider-weight-quarter', ['quarter_nw', 'quarter_ne', 'quarter_sw', 'quarter_se'], 'val-weight-quarter');
  bindWeightSlider('slider-weight-slab', ['horizontal'], 'val-weight-slab');
  bindWeightSlider('slider-weight-wall', ['vertical_x', 'vertical_z'], 'val-weight-wall');
  bindWeightSlider('slider-weight-void', ['void'], 'val-weight-void');

  // Balance all to 50%
  document.getElementById('btn-balance-weights')?.addEventListener('click', () => {
    for (const k in state.weights) state.weights[k] = 50;
    updateWeightSlidersFromState();
    resetSolver();
    showStatusMessage('Balanced all module probabilities to 50% baseline.');
  });

  // Seed Column Helpers
  document.getElementById('btn-seed-center')?.addEventListener('click', () => {
    state.seedColumns = [{ cx: Math.floor(state.nx / 2) - 1, cy: 0, cz: Math.floor(state.nz / 2) - 1 }];
    resetSolver();
  });
  document.getElementById('btn-seed-hypostyle')?.addEventListener('click', () => {
    state.seedColumns = [{ cx: 1, cy: 0, cz: 1 }, { cx: Math.max(1, state.nx - 3), cy: 0, cz: Math.max(1, state.nz - 3) }];
    resetSolver();
  });
  document.getElementById('btn-clear-seeds')?.addEventListener('click', () => {
    state.seedColumns = [];
    resetSolver();
  });

  // Surface Parameters
  document.getElementById('slider-waist')?.addEventListener('input', e => {
    state.rWaist = parseFloat(e.target.value);
    document.getElementById('val-waist').textContent = `${state.rWaist} mm`;
    updateSceneGeometry();
  });
  document.getElementById('slider-flare')?.addEventListener('input', e => {
    state.rFlare = parseFloat(e.target.value);
    document.getElementById('val-flare').textContent = `${state.rFlare} mm`;
    updateSceneGeometry();
  });
  document.getElementById('slider-height')?.addEventListener('input', e => {
    state.height = parseFloat(e.target.value);
    document.getElementById('val-height').textContent = `${state.height} mm`;
    updateSceneGeometry();
  });

  // Presets Select
  document.getElementById('preset-select')?.addEventListener('change', e => {
    applyPreset(e.target.value);
  });

  // View Controls
  document.getElementById('btn-view-iso')?.addEventListener('click', () => {
    camera.position.set(450, 360, 520);
    controls.update();
  });
  document.getElementById('btn-view-top')?.addEventListener('click', () => {
    const cx = (state.nx * state.cellSize) / 2;
    const cz = (state.nz * state.cellSize) / 2;
    camera.position.set(cx, 850, cz + 0.001);
    controls.target.set(cx, 0, cz);
    controls.update();
  });
  document.getElementById('btn-view-front')?.addEventListener('click', () => {
    const cx = (state.nx * state.cellSize) / 2;
    const cy = (state.ny * state.height) / 2;
    camera.position.set(cx, cy, 750);
    controls.target.set(cx, cy, 0);
    controls.update();
  });

  // Color Mode & Wireframe
  document.getElementById('color-mode-select')?.addEventListener('change', e => {
    state.colorMode = e.target.value;
    updateSceneGeometry();
  });
  document.getElementById('chk-wireframe')?.addEventListener('change', e => {
    state.showWireframe = e.target.checked;
    updateSceneGeometry();
  });
  document.getElementById('chk-ghost-grid')?.addEventListener('change', e => {
    state.showGhostGrid = e.target.checked;
    updateSceneGeometry();
  });

  // Export Buttons
  document.getElementById('btn-export-obj')?.addEventListener('click', () => {
    if (!state.currentWeldedCage || state.currentWeldedCage.vertices.length === 0) {
      showStatusMessage('No geometry to export. Collapse the WFC grid first!', 'error');
      return;
    }
    const objText = exportQuadAssemblyToOBJ(state.currentWeldedCage, {
      title: `Funicular_WFC_Assembly_Seed_${state.seed}`,
      groupBy: 'single'
    });
    downloadFile(objText, `funicular_wfc_seed_${state.seed}_SingleMesh.obj`, 'text/plain');
    showStatusMessage('📦 Exported unified continuous Quad OBJ mesh for Rhino / Grasshopper!');
  });

  document.getElementById('btn-export-separated-obj')?.addEventListener('click', () => {
    if (!state.currentWeldedCage || state.currentWeldedCage.vertices.length === 0) {
      showStatusMessage('No geometry to export. Collapse the WFC grid first!', 'error');
      return;
    }
    const objText = exportQuadAssemblyToOBJ(state.currentWeldedCage, {
      title: `Funicular_WFC_Assembly_Seed_${state.seed}`,
      groupBy: 'type'
    });
    downloadFile(objText, `funicular_wfc_seed_${state.seed}_SeparatedByParts.obj`, 'text/plain');
    showStatusMessage('🧩 Exported multi-object Quad OBJ separated into Columns, Slabs, and Fins!');
  });

  document.getElementById('btn-open-selective-funicular')?.addEventListener('click', () => {
    if (!state.currentWeldedCage || state.currentWeldedCage.vertices.length === 0) {
      showStatusMessage('Collapse the WFC grid before selective export.', 'error');
      return;
    }
    const diag = document.getElementById('funicular-selective-export-dialog');
    if (diag) diag.showModal();
  });

  document.getElementById('btn-funicular-selective-close')?.addEventListener('click', () => {
    document.getElementById('funicular-selective-export-dialog')?.close();
  });
  document.getElementById('btn-funicular-selective-cancel')?.addEventListener('click', () => {
    document.getElementById('funicular-selective-export-dialog')?.close();
  });

  document.getElementById('btn-funicular-selective-download')?.addEventListener('click', () => {
    if (!state.currentWeldedCage || state.currentWeldedCage.vertices.length === 0) return;
    const includeTypes = [];
    if (document.getElementById('chk-export-quarters')?.checked) includeTypes.push('quarter');
    if (document.getElementById('chk-export-slabs')?.checked) includeTypes.push('horizontal');
    if (document.getElementById('chk-export-walls')?.checked) includeTypes.push('vertical');

    if (includeTypes.length === 0) {
      showStatusMessage('Select at least one component to export.', 'error');
      return;
    }

    const structureMode = document.querySelector('input[name="funicular-export-structure"]:checked')?.value || 'single';

    try {
      const objText = exportQuadAssemblyToOBJ(state.currentWeldedCage, {
        title: `Funicular_WFC_Assembly_Seed_${state.seed}`,
        includeTypes,
        groupBy: structureMode
      });
      downloadFile(objText, `funicular_wfc_seed_${state.seed}_${structureMode}.obj`, 'text/plain');
      document.getElementById('funicular-selective-export-dialog')?.close();
      showStatusMessage(`✓ Exported custom filtered quad assembly (${structureMode})!`);
    } catch (err) {
      showStatusMessage(err.message, 'error');
    }
  });

  document.getElementById('btn-export-json')?.addEventListener('click', () => {
    if (!state.currentWeldedCage) return;
    const json = JSON.stringify({
      generator: 'Funicular WFC Studio',
      seed: state.seed,
      grid: { nx: state.nx, ny: state.ny, nz: state.nz, size: state.cellSize, height: state.height },
      vertices: state.currentWeldedCage.vertices,
      quads: state.currentWeldedCage.quads,
      quadColors: state.currentWeldedCage.quadColors,
      tiles: state.activeTiles
    }, null, 2);
    downloadFile(json, `funicular_wfc_cage_seed_${state.seed}.json`, 'application/json');
    showStatusMessage('📄 Exported Quad Cage JSON topology.');
  });

  document.getElementById('btn-capture-png')?.addEventListener('click', () => {
    if (!renderer) return;
    const dataUrl = renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `funicular_wfc_render_seed_${state.seed}.png`;
    a.click();
    showStatusMessage('📷 High-res viewport PNG captured.');
  });
}

function downloadFile(content, filename, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Bootstrap
window.addEventListener('DOMContentLoaded', () => {
  initThree();
  setupEventListeners();
  resetSolver();
  solveAll();
  generateOutcomes(4);
});
