/**
 * octa-connected-app.js
 * WFC Studio · Connected Octa Edition
 * Full application logic powering octa-connected.html with all the same systems as cube-connected.html
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';

import {
  generateOctetLattice,
  OctetWFCSolver,
  OCTET_MODULE_DEFS,
  buildOctetTileMesh
} from './octet-engine.js';

import { buildPolyhedronGeometry } from './wfc-cellular-geometry.js';

const $ = id => document.getElementById(id);

export const DEFAULT_OCTA_PROJECT_MODULES = [
  {
    id: 'oct_void',
    name: 'Octet Void (Air)',
    kind: 'void',
    color: '#94a3b8',
    weight: 0,
    prob: 0,
    form: 'solid',
    enabled: true,
    description: 'Empty negative air space tile.'
  },
  {
    id: 'oct_strut',
    name: 'Octet Truss Strut',
    kind: 'strut',
    color: '#0284c7', // Sky Blue
    weight: 180,
    prob: 75,
    form: 'solid',
    enabled: true,
    description: 'Edge-aligned space-frame linear truss member.'
  },
  {
    id: 'oct_hub',
    name: 'Octet Node Hub',
    kind: 'hub',
    color: '#10b981', // Emerald
    weight: 120,
    prob: 50,
    form: 'solid',
    enabled: true,
    description: 'Central spherical/polyhedral junction node.'
  },
  {
    id: 'oct_octa_solid',
    name: 'Faceted Octa Shell',
    kind: 'octa',
    color: '#f59e0b', // Amber
    weight: 80,
    prob: 40,
    form: 'solid',
    enabled: true,
    description: 'Solid massing polyhedron with 8 flush triangular faces.'
  },
  {
    id: 'oct_tetra_solid',
    name: 'Faceted Tetra Shell',
    kind: 'tetra',
    color: '#ec4899', // Pink
    weight: 80,
    prob: 40,
    form: 'solid',
    enabled: true,
    description: 'Solid massing polyhedron with 4 flush triangular faces.'
  }
];

export class OctaConnectedStudioApp {
  constructor() {
    this.animationTimer = null;
    this.isPlaying = false;
    this.speedMs = 70;
    this.insetGap = 0.0;
    this.highlightMating = true;

    // Viewport & Three.js
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.sceneObjects = new THREE.Group();

    // Lattice & Sizing Parameters (Master Octa Controller)
    this.cellPitchMm = 25; // 25 mm calibrated default
    this.gridParams = { cols: 4, rows: 4, layers: 3 };
    this.edgeLen = 2.5;

    // Modules
    this.modules = JSON.parse(JSON.stringify(DEFAULT_OCTA_PROJECT_MODULES));
    this.selectedModule = this.modules[1]; // Strut default

    // Outcomes
    this.outcomes = [];
    this.selectedOutcomeIndex = 0;
    this.seed = 42;

    // Lattice & Solver instances
    this.lattice = null;
    this.solver = null;

    // Materials cache & Thumbnails
    this.materials = new Map();
    this.thumbnails = new Map();
  }

  init() {
    this.initThree();
    this.initUI();
    this.buildLattice();
    this.renderModuleList();
    this.generateOutcomes(4);
    window.addEventListener('resize', () => this.onWindowResize());
  }

  initThree() {
    const container = $('viewport');
    if (!container) return;
    const width = container.clientWidth;
    const height = container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#f8fafc'); // Matching bright crisp slate theme from user screenshot

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    this.camera.position.set(24, 20, 26);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 3, 0);

    // Studio Lights
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.85);
    this.scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.9);
    dirLight1.position.set(30, 45, 25);
    dirLight1.castShadow = true;
    dirLight1.shadow.mapSize.width = 2048;
    dirLight1.shadow.mapSize.height = 2048;
    this.scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0x93c5fd, 0.35);
    dirLight2.position.set(-25, 25, -25);
    this.scene.add(dirLight2);

    // Ground Floor Grid
    const gridHelper = new THREE.GridHelper(50, 50, 0xcbd5e1, 0xe2e8f0);
    gridHelper.position.y = -0.01;
    this.scene.add(gridHelper);

    this.scene.add(this.sceneObjects);

    const animate = () => {
      requestAnimationFrame(animate);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    animate();
  }

  onWindowResize() {
    const container = $('viewport');
    if (!container) return;
    const width = container.clientWidth;
    const height = container.clientHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  buildLattice() {
    this.stopSimulation();

    // Scale edge length proportionally with cell pitch mm
    this.edgeLen = (this.cellPitchMm / 10);

    this.lattice = generateOctetLattice({
      cols: this.gridParams.cols,
      rows: this.gridParams.rows,
      layers: this.gridParams.layers,
      edgeLength: this.edgeLen
    });

    this.solver = new OctetWFCSolver({
      lattice: this.lattice,
      modules: this.modules,
      seed: this.seed
    });

    // Start with origin seed in the center cell and auto-solve
    const centerId = Math.floor(this.lattice.cells.length / 2);
    this.solver.collapseCell(centerId, 'oct_hub');
    this.solver.solveAll(2000);

    this.render3DView();
    this.updateMetrology();
    this.updateStats();
    this.updateBOM();
  }

  render3DView() {
    this.clearSceneObjects();

    this.lattice.cells.forEach(cell => {
      const state = this.solver.cellsState.get(cell.id);

      // Exact analytical mesh bounds with wireframe
      const geom = buildPolyhedronGeometry(cell.faces, this.insetGap);
      const wireMat = new THREE.MeshBasicMaterial({
        color: cell.isOcta ? 0x94a3b8 : 0x64748b,
        wireframe: true,
        transparent: true,
        opacity: 0.20
      });
      const wire = new THREE.Mesh(geom, wireMat);
      this.sceneObjects.add(wire);

      if (state && state.collapsed) {
        const modDef = this.modules.find(m => m.id === state.chosenModule) || this.modules[1];
        if (modDef && modDef.kind !== 'void' && !modDef.id.includes('void')) {
          const tileMesh = buildOctetTileMesh(cell, modDef, this.insetGap, this.materials);
          if (tileMesh) {
            this.sceneObjects.add(tileMesh);
          }
        }
      }
    });

    // Highlight shared triangular mating faces with cyan wireframe (from user's screenshot)
    if (this.highlightMating) {
      const matingMat = new THREE.MeshBasicMaterial({
        color: 0x0284c7,
        wireframe: true,
        transparent: true,
        opacity: 0.65
      });

      this.lattice.cells.forEach(cell => {
        cell.faces.forEach(face => {
          if (face.neighborId !== -1 && face.neighborId > cell.id) {
            const faceGeom = new THREE.BufferGeometry();
            const p = face.vertices;
            const pts = new Float32Array([
              p[0][0], p[0][1], p[0][2],
              p[1][0], p[1][1], p[1][2],
              p[2][0], p[2][1], p[2][2]
            ]);
            faceGeom.setAttribute('position', new THREE.BufferAttribute(pts, 3));
            faceGeom.setIndex([0, 1, 2]);
            const faceMesh = new THREE.Mesh(faceGeom, matingMat);
            this.sceneObjects.add(faceMesh);
          }
        });
      });
    }

    this.updateStats();
    this.updateBOM();
  }

  // Generate 3D Mini Thumbnail for a module
  createModuleThumbnail(mod) {
    if (this.thumbnails.has(mod.id)) return this.thumbnails.get(mod.id);

    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 64;

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    renderer.setSize(64, 64);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
    camera.position.set(2.5, 2.0, 2.8);
    camera.lookAt(0, 0, 0);

    const amb = new THREE.AmbientLight(0xffffff, 0.9);
    scene.add(amb);
    const dir = new THREE.DirectionalLight(0xffffff, 0.8);
    dir.position.set(3, 5, 4);
    scene.add(dir);

    let geom;
    if (mod.kind === 'octa') geom = new THREE.OctahedronGeometry(0.85);
    else if (mod.kind === 'tetra') geom = new THREE.TetrahedronGeometry(0.95);
    else if (mod.kind === 'hub') geom = new THREE.DodecahedronGeometry(0.8);
    else if (mod.kind === 'strut') geom = new THREE.CylinderGeometry(0.2, 0.2, 1.4, 8);
    else geom = new THREE.BoxGeometry(0.8, 0.8, 0.8);

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(mod.color),
      roughness: 0.3,
      metalness: 0.1
    });

    const mesh = new THREE.Mesh(geom, mat);
    scene.add(mesh);

    renderer.render(scene, camera);
    const dataUrl = canvas.toDataURL();
    this.thumbnails.set(mod.id, dataUrl);

    geom.dispose();
    mat.dispose();
    renderer.dispose();

    return dataUrl;
  }

  renderModuleList() {
    const listEl = $('module-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    const countEl = $('module-count');
    if (countEl) countEl.textContent = `${this.modules.length} modules`;

    this.modules.forEach(mod => {
      const card = document.createElement('div');
      card.className = `module-card ${mod === this.selectedModule ? 'selected' : ''}`;
      card.style.display = 'flex';
      card.style.alignItems = 'center';
      card.style.gap = '10px';
      card.style.padding = '8px 10px';
      card.style.borderRadius = '8px';
      card.style.background = '#ffffff';
      card.style.border = mod === this.selectedModule ? '1.5px solid #b45309' : '1.5px solid #e2e8f0';
      card.style.marginBottom = '6px';
      card.style.cursor = 'pointer';
      card.style.boxShadow = mod === this.selectedModule ? '0 2px 6px rgba(217,119,6,0.18)' : 'none';

      const thumbUrl = this.createModuleThumbnail(mod);

      card.innerHTML = `
        <div style="width:36px;height:36px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;display:flex;align-items:center;justify-content:center;overflow:hidden;">
          <img src="${thumbUrl}" style="width:100%;height:100%;object-fit:contain;" alt="${mod.name}" />
        </div>
        <div style="flex:1;">
          <div style="font-weight:700;font-size:12px;color:#1e293b;">${mod.name}</div>
          <div style="font-size:10px;color:#64748b;text-transform:uppercase;">${mod.kind} · Weight: ${mod.weight}</div>
        </div>
        <div style="font-size:11px;font-weight:700;color:#92400e;background:#fef3c7;padding:2px 7px;border-radius:10px;">
          ${mod.prob}%
        </div>
      `;

      card.addEventListener('click', () => {
        this.selectedModule = mod;
        this.renderModuleList();
        this.renderModuleEditor(mod);
      });

      listEl.appendChild(card);
    });

    if (this.selectedModule) this.renderModuleEditor(this.selectedModule);
  }

  renderModuleEditor(mod) {
    const nameInp = $('module-name');
    if (nameInp) nameInp.value = mod.name;

    const probInp = $('module-prob-input');
    const probSlider = $('module-prob-slider');
    const probDisplay = $('module-prob-display');
    if (probInp && probSlider && probDisplay) {
      probInp.value = mod.prob;
      probSlider.value = mod.prob;
      probDisplay.textContent = `${mod.prob}%`;
    }
  }

  // ==========================================
  // OUTCOMES GENERATION (Runs 1-4)
  // ==========================================
  generateOutcomes(count = 4) {
    this.outcomes = [];
    const baseSeed = this.seed;

    for (let i = 0; i < count; i++) {
      const s = new OctetWFCSolver({
        lattice: this.lattice,
        modules: this.modules,
        seed: baseSeed + i
      });
      const centerId = Math.floor(this.lattice.cells.length / 2);
      s.collapseCell(centerId, 'oct_hub');
      s.solveAll(2000);

      this.outcomes.push({
        id: i,
        seed: baseSeed + i,
        status: s.status,
        stepCount: s.stepCount,
        solver: s
      });
    }

    this.renderOutcomesUI();
  }

  renderOutcomesUI() {
    const outGrid = $('outcomes');
    if (!outGrid) return;
    outGrid.innerHTML = '';

    this.outcomes.forEach((out, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `outcome-card ${idx === this.selectedOutcomeIndex ? 'active' : ''}`;
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.alignItems = 'center';
      card.style.padding = '6px';
      card.style.borderRadius = '8px';
      card.style.background = idx === this.selectedOutcomeIndex ? '#fef3c7' : '#ffffff';
      card.style.border = idx === this.selectedOutcomeIndex ? '1.5px solid #d97706' : '1px solid #e2e8f0';
      card.style.cursor = 'pointer';

      card.innerHTML = `
        <div style="font-size:11px;font-weight:700;color:#1e293b;">Run ${idx + 1}</div>
        <div style="font-size:10px;color:#64748b;">Seed: ${out.seed}</div>
        <div style="font-size:9px;font-weight:700;color:${out.status === 'solved' ? '#15803d' : '#b45309'};margin-top:2px;">
          ${out.status.toUpperCase()}
        </div>
      `;

      card.addEventListener('click', () => {
        this.selectedOutcomeIndex = idx;
        this.solver = out.solver;
        this.render3DView();
        this.renderOutcomesUI();
      });

      outGrid.appendChild(card);
    });
  }

  // ==========================================
  // BILL OF MATERIALS (BOM) SUMMARY
  // ==========================================
  updateBOM() {
    const bomContainer = $('wfc-assembly-summary');
    const chipContainer = $('summary-module-chips');
    const headlineStats = $('summary-headline-stats');
    if (!bomContainer || !chipContainer) return;

    const counts = new Map();
    let totalPlaced = 0;

    this.solver.cellsState.forEach(state => {
      if (state.collapsed && state.chosenModule) {
        counts.set(state.chosenModule, (counts.get(state.chosenModule) || 0) + 1);
        if (state.chosenModule !== 'oct_void') totalPlaced++;
      }
    });

    if (totalPlaced > 0) {
      bomContainer.hidden = false;
      if (headlineStats) headlineStats.textContent = `${totalPlaced} polyhedra placed`;

      chipContainer.innerHTML = '';
      counts.forEach((qty, modId) => {
        if (modId === 'oct_void') return;
        const modDef = this.modules.find(m => m.id === modId) || { name: modId, color: '#64748b' };
        const pct = Math.round((qty / totalPlaced) * 100);

        const chip = document.createElement('div');
        chip.style.display = 'inline-flex';
        chip.style.alignItems = 'center';
        chip.style.gap = '6px';
        chip.style.padding = '4px 10px';
        chip.style.borderRadius = '16px';
        chip.style.background = '#f8fafc';
        chip.style.border = '1px solid #e2e8f0';
        chip.style.fontSize = '11px';
        chip.style.fontWeight = '600';
        chip.style.color = '#1e293b';

        chip.innerHTML = `
          <span style="width:10px;height:10px;border-radius:2px;background:${modDef.color};display:inline-block;"></span>
          <span>${modDef.name}:</span>
          <strong style="color:#b45309;">${qty}</strong>
          <span style="color:#64748b;font-size:10px;">(${pct}%)</span>
        `;
        chipContainer.appendChild(chip);
      });
    } else {
      bomContainer.hidden = true;
    }
  }

  // ==========================================
  // SOLVER CONTROLS
  // ==========================================
  stepSimulation() {
    const active = this.solver.step();
    this.render3DView();
    if (!active) this.stopSimulation();
  }

  solveAll() {
    this.solver.solveAll(2000);
    this.render3DView();
  }

  playSimulation() {
    if (this.isPlaying) return;
    this.isPlaying = true;
    const btn = $('play');
    if (btn) {
      btn.textContent = '⏸ Pause';
      btn.classList.add('playing');
    }

    this.animationTimer = setInterval(() => {
      this.stepSimulation();
      if (this.solver.status === 'solved' || this.solver.status === 'contradiction') {
        this.stopSimulation();
      }
    }, this.speedMs);
  }

  stopSimulation() {
    this.isPlaying = false;
    clearInterval(this.animationTimer);
    this.animationTimer = null;
    const btn = $('play');
    if (btn) {
      btn.textContent = '▶ Play';
      btn.classList.remove('playing');
    }
  }

  resetSimulation() {
    this.buildLattice();
  }

  clearSceneObjects() {
    while (this.sceneObjects.children.length > 0) {
      const obj = this.sceneObjects.children[0];
      if (obj.geometry) obj.geometry.dispose();
      this.sceneObjects.remove(obj);
    }
  }

  updateMetrology() {
    const a = this.cellPitchMm; // edge in mm
    const vTetMm3 = Math.pow(a, 3) / (6 * Math.SQRT2);
    const vOctMm3 = Math.pow(a, 3) * Math.SQRT2 / 3;

    const vTetCm3 = (vTetMm3 / 1000).toFixed(1);
    const vOctCm3 = (vOctMm3 / 1000).toFixed(1);

    const spanX = (this.gridParams.cols * a).toFixed(0);
    const spanY = (this.gridParams.layers * a * Math.sqrt(2 / 3)).toFixed(0);
    const spanZ = (this.gridParams.rows * a * Math.sqrt(3) / 2).toFixed(0);

    const metVol = $('cell-vol-display');
    if (metVol) metVol.textContent = `Tet: ${vTetCm3} cm³ · Oct: ${vOctCm3} cm³`;

    const envDisp = $('structure-envelope-display');
    if (envDisp) envDisp.textContent = `${spanX} × ${spanY} × ${spanZ} mm`;
  }

  updateStats() {
    const totalCells = this.lattice?.cells.length || 0;
    const collapsedCells = Array.from(this.solver?.cellsState.values() || []).filter(s => s.collapsed).length;
    const statusText = (this.solver?.status || 'READY').toUpperCase();

    const statTotal = $('stat-total-cells');
    if (statTotal) statTotal.textContent = totalCells;
    const statColl = $('stat-collapsed-cells');
    if (statColl) statColl.textContent = collapsedCells;
    const statStatus = $('simulation-status');
    if (statStatus) {
      statStatus.textContent = statusText;
      statStatus.style.color = statusText === 'SOLVED' ? '#15803d' : '#b45309';
    }
  }

  exportOBJ() {
    const exporter = new OBJExporter();
    const result = exporter.parse(this.sceneObjects);
    const blob = new Blob([result], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `WFC_Connected_Octa_${Date.now()}.obj`;
    link.click();
  }

  // ==========================================
  // UI INITIALIZATION & EVENT BINDINGS
  // ==========================================
  initUI() {
    // Play / Stop / Step / Reset buttons matching cube-connected.html IDs
    const btnPlay = $('play');
    if (btnPlay) {
      btnPlay.addEventListener('click', () => {
        if (this.isPlaying) this.stopSimulation();
        else this.playSimulation();
      });
    }

    const btnStop = $('stop');
    if (btnStop) {
      btnStop.addEventListener('click', () => this.stopSimulation());
    }

    const btnSingleStep = $('single-step') || $('step');
    if (btnSingleStep) {
      btnSingleStep.addEventListener('click', () => this.stepSimulation());
    }

    const btnResetSim = $('reset-simulation') || $('restart');
    if (btnResetSim) {
      btnResetSim.addEventListener('click', () => this.resetSimulation());
    }

    const btnFastRun = $('fast-run');
    if (btnFastRun) {
      btnFastRun.addEventListener('click', () => this.solveAll());
    }

    const btnGenerate = $('generate');
    if (btnGenerate) {
      btnGenerate.addEventListener('click', () => this.generateOutcomes(4));
    }

    // Master Octa Cell Controller (25 mm slider & stepper)
    const cellSizeSlider = $('cell-size-slider');
    const cellSizeMm = $('cell-size-mm');
    const cellPitchBadge = $('cell-pitch-badge');

    const updateCellSize = val => {
      this.cellPitchMm = parseInt(val, 10);
      if (cellSizeSlider) cellSizeSlider.value = val;
      if (cellSizeMm) cellSizeMm.value = val;
      if (cellPitchBadge) cellPitchBadge.textContent = `${val} mm`;
      this.buildLattice();
    };

    if (cellSizeSlider) cellSizeSlider.addEventListener('input', e => updateCellSize(e.target.value));
    if (cellSizeMm) cellSizeMm.addEventListener('change', e => updateCellSize(e.target.value));

    // Preset buttons
    document.querySelectorAll('[data-cell-pitch]').forEach(btn => {
      btn.addEventListener('click', e => {
        document.querySelectorAll('[data-cell-pitch]').forEach(b => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        updateCellSize(e.currentTarget.dataset.cellPitch);
      });
    });

    const btnForce25 = $('btn-force-25mm');
    if (btnForce25) {
      btnForce25.addEventListener('click', () => updateCellSize(25));
    }

    // Grid Dimensions
    const inpCols = $('grid-cols') || $('grid-x');
    if (inpCols) {
      inpCols.addEventListener('input', e => {
        this.gridParams.cols = parseInt(e.target.value, 10);
        this.buildLattice();
      });
    }

    const inpLayers = $('grid-layers') || $('grid-y');
    if (inpLayers) {
      inpLayers.addEventListener('input', e => {
        this.gridParams.layers = parseInt(e.target.value, 10);
        this.buildLattice();
      });
    }

    const inpRows = $('grid-rows') || $('grid-z');
    if (inpRows) {
      inpRows.addEventListener('input', e => {
        this.gridParams.rows = parseInt(e.target.value, 10);
        this.buildLattice();
      });
    }

    // Face Contact Mode
    const selContact = $('sel-contact-mode');
    if (selContact) {
      selContact.addEventListener('change', e => {
        this.insetGap = parseFloat(e.target.value);
        this.render3DView();
      });
    }

    // Probability Controls
    const probSlider = $('module-prob-slider');
    const probInput = $('module-prob-input');
    const probDisplay = $('module-prob-display');
    if (probSlider && probInput) {
      const updateProb = val => {
        const v = Math.max(0, Math.min(100, parseInt(val, 10)));
        probSlider.value = v;
        probInput.value = v;
        if (probDisplay) probDisplay.textContent = `${v}%`;
        if (this.selectedModule) {
          this.selectedModule.prob = v;
          this.selectedModule.weight = v * 2;
          this.renderModuleList();
        }
      };
      probSlider.addEventListener('input', e => updateProb(e.target.value));
      probInput.addEventListener('change', e => updateProb(e.target.value));
    }

    // Probability Presets
    document.querySelectorAll('.prob-preset-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        document.querySelectorAll('.prob-preset-btn').forEach(b => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        const v = parseInt(e.currentTarget.dataset.prob, 10);
        if (this.selectedModule) {
          this.selectedModule.prob = v;
          this.selectedModule.weight = v * 2;
          if (probSlider) probSlider.value = v;
          if (probInput) probInput.value = v;
          if (probDisplay) probDisplay.textContent = `${v}%`;
          this.renderModuleList();
        }
      });
    });

    // Structure Mode buttons (Solid, Hollow, Frame)
    document.querySelectorAll('.form-choice-btn').forEach(btn => {
      btn.addEventListener('click', e => {
        document.querySelectorAll('.form-choice-btn').forEach(b => b.classList.remove('active'));
        e.currentTarget.classList.add('active');
        const form = e.currentTarget.dataset.form;
        if (this.selectedModule) {
          this.selectedModule.form = form;
          const badge = $('module-form-badge');
          if (badge) badge.textContent = `■ ${form.toUpperCase()}`;
        }
      });
    });

    // Export OBJ buttons
    const btnExport = $('export-obj') || $('export-final');
    if (btnExport) btnExport.addEventListener('click', () => this.exportOBJ());

    // Navigation Tabs in Setup Panel
    document.querySelectorAll('.tabs button').forEach(tab => {
      tab.addEventListener('click', e => {
        const t = e.currentTarget.dataset.tab;
        document.querySelectorAll('.tabs button').forEach(b => {
          b.classList.toggle('active', b === e.currentTarget);
          b.setAttribute('aria-pressed', b === e.currentTarget ? 'true' : 'false');
        });
        document.querySelectorAll('[data-pane]').forEach(p => {
          p.hidden = p.dataset.pane !== t;
        });
      });
    });

    // Speed slider
    const spdInp = $('animation-speed');
    const spdVal = $('speed-value');
    if (spdInp) {
      spdInp.addEventListener('input', e => {
        const val = parseInt(e.target.value, 10);
        this.speedMs = Math.max(15, 300 - val * 4);
        if (spdVal) spdVal.textContent = `${val} steps/s`;
      });
    }
  }
}

// Auto-boot on load in browser
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    const app = new OctaConnectedStudioApp();
    app.init();
    window.__OCTA_CONNECTED_APP__ = app;
  });
}
