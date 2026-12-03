import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { WFCSolver } from './solver.js';
import { solverConfig } from './model.js';

// --- Default Configuration for Pure Connected Cubes ---
const DEFAULT_CONFIG = {
  grid: { nx: 6, ny: 6, nz: 6, size: 0.025 },
  seed: 42,
  pitchMm: 25,
  style: 'pipes', // 'pipes' | 'solid' | 'hollow' | 'frame'
  weights: {
    beam: 200,
    elbow: 150,
    tee: 100,
    hub: 60,
    column: 80,
    junction: 40,
    velbow: 60,
    vtee: 60
  }
};

let state = structuredClone(DEFAULT_CONFIG);
let scene, camera, renderer, controls, assemblyGroup, gridHelper;
let currentResult = null;

// --- Module Definitions ---
function getConnectedModules(weights) {
  const makeMod = (id, name, kind, sockets, weight, color, rotations = true) => ({
    id, name, kind, sockets, weight: weight / 100, color, rotations,
    enabled: weight > 0, formula: '1', placement: 'true', min: 0, max: null, scale: 1
  });

  return [
    makeMod('beam', 'Linear (180°)', 'beam', ['A','A','0','0','0','0'], weights.beam, '#f59e0b', true),
    makeMod('elbow', 'Elbow (90°)', 'elbow', ['A','0','0','0','A','0'], weights.elbow, '#a855f7', true),
    makeMod('tee', 'T-Junction', 'tee', ['A','A','0','0','A','0'], weights.tee, '#22c55e', true),
    makeMod('hub', 'Cross (4-Way)', 'hub', ['A','A','0','0','A','A'], weights.hub, '#06b6d4', false),
    makeMod('column', 'Vertical Column', 'column', ['0','0','A','A','0','0'], weights.column, '#3b82f6', false),
    makeMod('junction', '3D Hub (6-Way)', 'junction', ['A','A','A','A','A','A'], weights.junction, '#ec4899', false),
    makeMod('velbow_up', 'Vertical Elbow (Up)', 'velbow_up', ['A','0','A','0','0','0'], weights.velbow, '#d97706', true),
    makeMod('velbow_down', 'Vertical Elbow (Down)', 'velbow_down', ['A','0','0','A','0','0'], weights.velbow, '#9333ea', true),
    makeMod('vtee_col', 'Vertical T-Column', 'vtee_col', ['A','0','A','A','0','0'], weights.vtee, '#16a34a', true),
    makeMod('vtee_rise', 'Vertical T-Riser', 'vtee_rise', ['A','A','A','0','0','0'], weights.vtee, '#0891b2', true)
  ];
}

// --- Geometry Builder ---
function box(w, h, d, px = 0, py = 0, pz = 0) {
  return new THREE.BoxGeometry(w, h, d).translate(px, py, pz);
}

function mergeBuffers(geos) {
  let posCount = 0;
  for (const g of geos) posCount += g.attributes.position.count;
  const positions = new Float32Array(posCount * 3);
  let offset = 0;
  for (const g of geos) {
    positions.set(g.attributes.position.array, offset);
    offset += g.attributes.position.array.length;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.computeVertexNormals();
  return merged;
}

function createCubeGeometry(kind, style) {
  // Unit cell [-0.5, 0.5]^3
  const t = 0.28; // beam thickness
  const w = 0.28;
  const h = 0.28;

  if (style === 'solid_cubes') {
    return new THREE.BoxGeometry(0.96, 0.96, 0.96);
  }

  if (style === 'cube_faces') {
    // Renders the exact orange face modules (1-4 faces) with edge-to-edge attachment
    // as modeled in user's 1.stl, 2.stl, 3.stl, 4.stl
    const fThick = 0.03;
    const fSpan = 0.98;
    const fPos = 0.5 - fThick / 2;
    const faceXPos = box(fThick, fSpan, fSpan, fPos, 0, 0);
    const faceXNeg = box(fThick, fSpan, fSpan, -fPos, 0, 0);
    const faceYPos = box(fSpan, fThick, fSpan, 0, fPos, 0);
    const faceYNeg = box(fSpan, fThick, fSpan, 0, -fPos, 0);
    const faceZPos = box(fSpan, fSpan, fThick, 0, 0, fPos);
    const faceZNeg = box(fSpan, fSpan, fThick, 0, 0, -fPos);

    if (kind === 'beam') {
      // 1 face or opposite faces
      return mergeBuffers([faceXPos, faceXNeg]);
    } else if (kind === 'elbow' || kind === 'velbow_up' || kind === 'velbow_down') {
      // 2 faces sharing an edge (L-fold matching 2.stl)
      return mergeBuffers([faceXPos, faceYPos]);
    } else if (kind === 'tee' || kind === 'vtee_col' || kind === 'vtee_rise') {
      // 3 faces sharing edges (matching 3.stl)
      return mergeBuffers([faceXPos, faceYPos, faceZPos]);
    } else if (kind === 'hub' || kind === 'column') {
      // 4 faces tube (matching 4.stl)
      return mergeBuffers([faceXPos, faceXNeg, faceZPos, faceZNeg]);
    } else {
      // junction 6-way or 5 faces
      return mergeBuffers([faceXPos, faceXNeg, faceYPos, faceYNeg, faceZPos]);
    }
  }

  if (style === 'frame') {
    const s = 0.9, e = 0.05, f = s / 2;
    const parts = [
      box(s,e,e,0,f,f), box(s,e,e,0,f,-f), box(s,e,e,0,-f,f), box(s,e,e,0,-f,-f),
      box(e,e,s,f,f,0), box(e,e,s,-f,f,0), box(e,e,s,f,-f,0), box(e,e,s,-f,-f,0),
      box(e,s,e,f,0,f), box(e,s,e,-f,0,f), box(e,s,e,f,0,-f), box(e,s,e,-f,0,-f)
    ];
    return mergeBuffers(parts);
  }

  if (style === 'hollow') {
    const wall = 0.04;
    const makeHollowX = (L, px = 0, py = 0, pz = 0) => [
      box(L, wall, w, px, py + (h - wall) / 2, pz),
      box(L, wall, w, px, py - (h - wall) / 2, pz),
      box(L, h - 2 * wall, wall, px, py, pz + (w - wall) / 2),
      box(L, h - 2 * wall, wall, px, py, pz - (w - wall) / 2)
    ];
    const makeHollowZ = (L, px = 0, py = 0, pz = 0) => [
      box(w, wall, L, px, py + (h - wall) / 2, pz),
      box(w, wall, L, px, py - (h - wall) / 2, pz),
      box(wall, h - 2 * wall, L, px + (w - wall) / 2, py, pz),
      box(wall, h - 2 * wall, L, px - (w - wall) / 2, py, pz)
    ];
    const makeHollowY = (H, px = 0, py = 0, pz = 0) => [
      box(w, H, wall, px, py, pz + (w - wall) / 2),
      box(w, H, wall, px, py, pz - (w - wall) / 2),
      box(wall, H, w - 2 * wall, px + (w - wall) / 2, py, pz),
      box(wall, H, w - 2 * wall, px - (w - wall) / 2, py, pz)
    ];

    let parts = [];
    switch (kind) {
      case 'beam': parts = makeHollowX(1.0); break;
      case 'elbow': parts = [...makeHollowX(0.64, 0.18, 0, 0), ...makeHollowZ(0.64, 0, 0, 0.18)]; break;
      case 'tee': parts = [...makeHollowX(1.0), ...makeHollowZ(0.5, 0, 0, 0.25)]; break;
      case 'hub': parts = [...makeHollowX(1.0), ...makeHollowZ(1.0)]; break;
      case 'column': parts = makeHollowY(1.0); break;
      case 'junction': parts = [...makeHollowX(1.0), ...makeHollowY(1.0), ...makeHollowZ(1.0)]; break;
      case 'velbow_up': parts = [...makeHollowX(0.64, 0.18, 0, 0), ...makeHollowY(0.64, 0, 0.18, 0)]; break;
      case 'velbow_down': parts = [...makeHollowX(0.64, 0.18, 0, 0), ...makeHollowY(0.64, 0, -0.18, 0)]; break;
      case 'vtee_col': parts = [...makeHollowY(1.0), ...makeHollowX(0.5, 0.25, 0, 0)]; break;
      case 'vtee_rise': parts = [...makeHollowX(1.0), ...makeHollowY(0.5, 0, 0.25, 0)]; break;
      default: parts = [box(0.3, 0.3, 0.3)]; break;
    }
    return mergeBuffers(parts);
  }

  // Default: 'pipes' (solid orthogonal beams with clean rounded junctions)
  let parts = [];
  switch (kind) {
    case 'beam': parts = [box(1.0, h, w, 0, 0, 0)]; break;
    case 'elbow': parts = [box(0.64, h, w, 0.18, 0, 0), box(w, h, 0.64, 0, 0, 0.18)]; break;
    case 'tee': parts = [box(1.0, h, w, 0, 0, 0), box(w, h, 0.5, 0, 0, 0.25)]; break;
    case 'hub': parts = [box(1.0, h, w, 0, 0, 0), box(w, h, 1.0, 0, 0, 0)]; break;
    case 'column': parts = [box(w, 1.0, w, 0, 0, 0)]; break;
    case 'junction': parts = [box(1.0, h, w, 0, 0, 0), box(w, 1.0, w, 0, 0, 0), box(w, h, 1.0, 0, 0, 0)]; break;
    case 'velbow_up': parts = [box(0.64, h, w, 0.18, 0, 0), box(w, 0.64, w, 0, 0.18, 0)]; break;
    case 'velbow_down': parts = [box(0.64, h, w, 0.18, 0, 0), box(w, 0.64, w, 0, -0.18, 0)]; break;
    case 'vtee_col': parts = [box(w, 1.0, w, 0, 0, 0), box(0.5, h, w, 0.25, 0, 0)]; break;
    case 'vtee_rise': parts = [box(1.0, h, w, 0, 0, 0), box(w, 0.5, w, 0, 0.25, 0)]; break;
    default: parts = [box(0.3, 0.3, 0.3)]; break;
  }
  return mergeBuffers(parts);
}

// Color map for each module kind
const MODULE_COLORS = {
  beam: '#f59e0b',       // Amber
  elbow: '#a855f7',      // Purple
  tee: '#22c55e',        // Emerald Green
  hub: '#06b6d4',        // Cyan
  column: '#3b82f6',     // Blue
  junction: '#ec4899',   // Rose / Pink
  velbow_up: '#d97706',  // Ochre
  velbow_down: '#9333ea',// Violet
  vtee_col: '#16a34a',   // Dark Green
  vtee_rise: '#0891b2'   // Ocean Teal
};

// --- WFC Solver Execution ---
function solveAssembly() {
  const modules = getConnectedModules(state.weights);
  const project = {
    version: 1, appearanceVersion: 1, colourRuleVersion: 1,
    name: 'Pure Connected Cubes',
    outcomeCount: 1,
    functions: '',
    grid: {
      nx: state.grid.nx,
      ny: state.grid.ny,
      nz: state.grid.nz,
      size: state.pitchMm / 1000,
      dimension: '3d',
      boundary: 'open'
    },
    seed: state.seed,
    pins: [],
    blocked: [],
    socketPairs: [
      { a: 'A', b: 'A' },
      { a: '0', b: '0' }
    ],
    modules
  };

  const config = solverConfig(project);
  const solver = new WFCSolver(config, state.seed);
  const res = solver.solve(35000);
  return { res, config, project };
}

// --- Render 3D Scene ---
function renderScene(solveData) {
  const { res, config } = solveData;
  currentResult = solveData;

  // Clear previous assembly
  while (assemblyGroup.children.length > 0) {
    const obj = assemblyGroup.children[0];
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
      else obj.material.dispose();
    }
    assemblyGroup.remove(obj);
  }

  const pitch = state.pitchMm / 1000; // in meters for 3D world
  const nx = state.grid.nx;
  const ny = state.grid.ny;
  const nz = state.grid.nz;

  // Center offset
  const ox = -((nx - 1) * pitch) / 2;
  const oy = pitch / 2; // sit on ground
  const oz = -((nz - 1) * pitch) / 2;

  // Update ground grid
  const maxSpan = Math.max(nx, nz) * pitch * 1.5;
  if (gridHelper) scene.remove(gridHelper);
  gridHelper = new THREE.GridHelper(maxSpan, Math.max(nx, nz) * 2, 0x94a3b8, 0xe2e8f0);
  gridHelper.position.y = 0;
  scene.add(gridHelper);

  const materials = new Map();
  function getMaterial(colorHex) {
    if (!materials.has(colorHex)) {
      materials.set(colorHex, new THREE.MeshStandardMaterial({
        color: new THREE.Color(colorHex),
        roughness: 0.35,
        metalness: 0.15,
        side: THREE.DoubleSide
      }));
    }
    return materials.get(colorHex);
  }

  // Cache template geometries for module kinds
  const geoCache = new Map();
  function getCachedGeo(kind) {
    if (!geoCache.has(kind)) {
      geoCache.set(kind, createCubeGeometry(kind, state.style));
    }
    return geoCache.get(kind);
  }

  // Iterate over placed cells
  const counts = {};
  let placedCount = 0;
  const total = nx * ny * nz;

  const wireMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.25 });
  const wireTemplate = new THREE.WireframeGeometry(new THREE.BoxGeometry(pitch * 0.999, pitch * 0.999, pitch * 0.999));

  for (let idx = 0; idx < total; idx++) {
    const variantIndex = res.chosen ? res.chosen[idx] : -1;
    if (variantIndex < 0) continue;

    const variant = res.variants ? res.variants[variantIndex] : null;
    if (!variant || variant.module === 'void') continue;

    const modId = variant.module;
    const x = idx % nx;
    const y = Math.floor(idx / (nx * nz));
    const z = Math.floor(idx / nx) % nz;

    counts[modId] = (counts[modId] || 0) + 1;
    placedCount++;

    const templateGeo = getCachedGeo(modId);
    if (!templateGeo) continue;

    const geo = templateGeo.clone();
    // Scale to cell pitch
    geo.scale(pitch, pitch, pitch);

    // Apply rotation around Y
    const turn = variant?.turn ?? 0;
    if (turn > 0) {
      geo.rotateY(-turn * (Math.PI / 2));
    }

    const colHex = state.style === 'cube_faces' ? '#ea580c' : (MODULE_COLORS[modId] || '#3b82f6');
    const mesh = new THREE.Mesh(geo, getMaterial(colHex));
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    mesh.position.set(
      ox + x * pitch,
      oy + y * pitch,
      oz + z * pitch
    );

    assemblyGroup.add(mesh);

    // Optional white cell bounding frame if in cube_faces or frame mode
    if (state.style === 'cube_faces') {
      const wire = new THREE.LineSegments(wireTemplate, wireMat);
      wire.position.set(ox + x * pitch, oy + y * pitch, oz + z * pitch);
      assemblyGroup.add(wire);
    }
  }

  // Update DOM stats
  updateStats(placedCount, total, counts);
}

function updateStats(placed, total, counts) {
  const countEl = document.getElementById('stat-total-placed');
  if (countEl) countEl.textContent = `${placed} / ${total} Cubes`;

  const pctEl = document.getElementById('stat-density-pct');
  if (pctEl) pctEl.textContent = `${Math.round((placed / total) * 100)}% Filled`;

  const listEl = document.getElementById('placed-breakdown-list');
  if (listEl) {
    const items = Object.entries(counts).map(([id, cnt]) => {
      const color = MODULE_COLORS[id] || '#3b82f6';
      const pct = Math.round((cnt / placed) * 100);
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 6px;background:#f8fafc;border-radius:6px;font-size:11px;border:1px solid #e2e8f0;">
          <div style="display:flex;align-items:center;gap:6px;">
            <i style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${color};"></i>
            <span style="font-weight:600;color:#1e293b;text-transform:capitalize;">${id.replace('velbow_', 'V-Elbow ').replace('vtee_', 'V-Tee ')}</span>
          </div>
          <span style="font-weight:700;color:#0f172a;font-family:monospace;">${cnt} <small style="color:#64748b;font-weight:400;">(${pct}%)</small></span>
        </div>
      `;
    }).join('');
    listEl.innerHTML = items || '<span style="color:#64748b;font-size:11px;">No cubes placed</span>';
  }
}

// --- Camera & View Control ---
function fitView() {
  if (!assemblyGroup || assemblyGroup.children.length === 0) return;
  const box = new THREE.Box3().setFromObject(assemblyGroup);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const maxDim = Math.max(size.x, size.y, size.z, 0.05);
  const fov = camera.fov * (Math.PI / 180);
  let cameraZ = Math.abs(maxDim / 2 / Math.tan(fov / 2)) * 1.8;

  camera.position.set(center.x + cameraZ * 0.8, center.y + cameraZ * 0.6, center.z + cameraZ * 0.8);
  camera.lookAt(center);
  controls.target.copy(center);
  controls.update();
}

function setTopView() {
  if (!assemblyGroup || assemblyGroup.children.length === 0) return;
  const box = new THREE.Box3().setFromObject(assemblyGroup);
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(box.getSize(new THREE.Vector3()).x, box.getSize(new THREE.Vector3()).z, 0.05);
  camera.position.set(center.x, center.y + maxDim * 2.2, center.z);
  camera.lookAt(center);
  controls.target.copy(center);
  controls.update();
}

// --- Export OBJ ---
function exportAssemblyOBJ() {
  if (!assemblyGroup || assemblyGroup.children.length === 0) {
    alert('Please generate an assembly first before exporting.');
    return;
  }
  const exporter = new OBJExporter();
  const result = exporter.parse(assemblyGroup);
  const blob = new Blob([result], { type: 'text/plain' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `Connected_Cubes_${state.grid.nx}x${state.grid.ny}x${state.grid.nz}_${state.pitchMm}mm_Seed${state.seed}.obj`;
  link.click();
}

// --- Application Startup ---
export function startApp() {
  const container = document.getElementById('viewport-container');
  if (!container) return;

  // Three.js Setup
  scene = new THREE.Scene();
  scene.background = new THREE.Color('#f8fafc');

  const width = container.clientWidth;
  const height = container.clientHeight;

  camera = new THREE.PerspectiveCamera(45, width / height, 0.001, 100);
  camera.position.set(0.3, 0.25, 0.35);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.05;

  // Lighting
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.65);
  scene.add(ambientLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 0.85);
  dirLight.position.set(2, 4, 2);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.width = 1024;
  dirLight.shadow.mapSize.height = 1024;
  dirLight.shadow.bias = -0.0001;
  scene.add(dirLight);

  const dirLight2 = new THREE.DirectionalLight(0x93c5fd, 0.3);
  dirLight2.position.set(-2, 2, -2);
  scene.add(dirLight2);

  assemblyGroup = new THREE.Group();
  scene.add(assemblyGroup);

  // Resize handler
  window.addEventListener('resize', () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  // Animation Loop
  function animate() {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  }
  animate();

  // Bind UI Controls
  bindUI();

  // Initial Solve & Render
  runSolve();
}

function runSolve() {
  const solveData = solveAssembly();
  renderScene(solveData);
  fitView();
}

function bindUI() {
  // Grid size inputs
  const inputX = document.getElementById('grid-nx');
  const inputY = document.getElementById('grid-ny');
  const inputZ = document.getElementById('grid-nz');

  if (inputX) inputX.addEventListener('change', () => { state.grid.nx = Math.max(1, parseInt(inputX.value, 10)); runSolve(); });
  if (inputY) inputY.addEventListener('change', () => { state.grid.ny = Math.max(1, parseInt(inputY.value, 10)); runSolve(); });
  if (inputZ) inputZ.addEventListener('change', () => { state.grid.nz = Math.max(1, parseInt(inputZ.value, 10)); runSolve(); });

  // Grid Presets
  document.querySelectorAll('[data-grid-preset]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-grid-preset]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const [x, y, z] = btn.dataset.gridPreset.split('x').map(Number);
      state.grid.nx = x; state.grid.ny = y; state.grid.nz = z;
      if (inputX) inputX.value = x;
      if (inputY) inputY.value = y;
      if (inputZ) inputZ.value = z;
      runSolve();
    });
  });

  // Cell Pitch Slider & Input
  const sliderPitch = document.getElementById('cell-pitch-slider');
  const numPitch = document.getElementById('cell-pitch-num');
  const badgePitch = document.getElementById('cell-pitch-badge');

  function updatePitch(val) {
    state.pitchMm = val;
    state.grid.size = val / 1000;
    if (sliderPitch) sliderPitch.value = val;
    if (numPitch) numPitch.value = val;
    if (badgePitch) badgePitch.textContent = `${val} mm`;
    document.querySelectorAll('[data-pitch-preset]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.pitchPreset) === val);
    });
    if (currentResult) {
      renderScene(currentResult);
      fitView();
    }
  }

  if (sliderPitch) sliderPitch.addEventListener('input', e => updatePitch(Number(e.target.value)));
  if (numPitch) numPitch.addEventListener('change', e => updatePitch(Number(e.target.value)));

  document.querySelectorAll('[data-pitch-preset]').forEach(btn => {
    btn.addEventListener('click', () => updatePitch(Number(btn.dataset.pitchPreset)));
  });

  // Style buttons
  document.querySelectorAll('[data-style]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-style]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.style = btn.dataset.style;
      if (currentResult) {
        renderScene(currentResult);
      }
    });
  });

  // Seed Controls
  const inputSeed = document.getElementById('input-seed');
  const btnRandomSeed = document.getElementById('btn-random-seed');
  const btnGenerate = document.getElementById('btn-generate');

  if (btnRandomSeed) {
    btnRandomSeed.addEventListener('click', () => {
      const nextSeed = Math.floor(Math.random() * 100000);
      state.seed = nextSeed;
      if (inputSeed) inputSeed.value = nextSeed;
      runSolve();
    });
  }

  if (inputSeed) {
    inputSeed.addEventListener('change', () => {
      state.seed = parseInt(inputSeed.value, 10) || 42;
      runSolve();
    });
  }

  if (btnGenerate) {
    btnGenerate.addEventListener('click', () => runSolve());
  }

  // Camera buttons
  const btnFit = document.getElementById('btn-fit-view');
  if (btnFit) btnFit.addEventListener('click', () => fitView());

  const btnTop = document.getElementById('btn-top-view');
  if (btnTop) btnTop.addEventListener('click', () => setTopView());

  // Export
  const btnExport = document.getElementById('btn-export-obj');
  if (btnExport) btnExport.addEventListener('click', () => exportAssemblyOBJ());

  // Module weight sliders
  ['beam', 'elbow', 'tee', 'hub', 'column', 'junction'].forEach(id => {
    const slider = document.getElementById(`weight-${id}`);
    const display = document.getElementById(`weight-val-${id}`);
    if (slider) {
      slider.addEventListener('input', e => {
        const val = Number(e.target.value);
        state.weights[id] = val;
        if (display) display.textContent = `${val}%`;
      });
      slider.addEventListener('change', () => runSolve());
    }
  });
}

if (typeof document !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => startApp());
}
