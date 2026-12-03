/**
 * cube-octet-app.js
 * Unified Connected Studio with Two Dedicated Sections:
 * Section 1: 🧊 Connected Cubes (Continuous Face-to-Face 6-Axis Modular Aggregation)
 * Section 2: 🔺 Connected Octa / Octet (Natural Space-Filling Triangular Face-to-Face Honeycomb)
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';

import {
  generateCubicLattice,
  CellularWFCSolver,
  DEFAULT_CELLULAR_MODULES
} from './wfc-cellular-engine.js';

import {
  generateOctetLattice,
  OctetWFCSolver,
  OCTET_MODULE_DEFS,
  buildOctetTileMesh
} from './octet-engine.js';

import { buildPolyhedronGeometry } from './wfc-cellular-geometry.js';

// DOM Selector helper
const $ = id => document.getElementById(id);

export const CUBE_SECTION_MODULES = [
  { id: 'cube_void', name: 'Void (Air)', kind: 'void', color: '#94a3b8', weight: 0, prob: 0, form: 'solid', enabled: true },
  { id: 'cube_linear', name: 'Linear (Horizontal)', kind: 'beam', color: '#f59e0b', weight: 200, prob: 75, form: 'solid', enabled: true },
  { id: 'cube_elbow', name: 'Elbow (Horizontal)', kind: 'elbow', color: '#a855f7', weight: 150, prob: 60, form: 'solid', enabled: true },
  { id: 'cube_tee', name: 'T-junction (Horizontal)', kind: 'tee', color: '#22c55e', weight: 100, prob: 50, form: 'solid', enabled: true },
  { id: 'cube_hub', name: 'Cross (Horizontal)', kind: 'hub', color: '#06b6d4', weight: 60, prob: 30, form: 'solid', enabled: true },
  { id: 'cube_col', name: 'Column 3D Node', kind: 'column', color: '#818cf8', weight: 40, prob: 25, form: 'solid', enabled: true }
];

export const OCTA_SECTION_MODULES = [
  { id: 'oct_void', name: 'Octet Void (Air)', kind: 'void', color: '#475569', weight: 80, prob: 30, form: 'solid', enabled: true },
  { id: 'oct_strut', name: 'Octet Truss Strut', kind: 'strut', color: '#0284c7', weight: 120, prob: 65, form: 'solid', enabled: true },
  { id: 'oct_hub', name: 'Octet Node Hub', kind: 'hub', color: '#10b981', weight: 60, prob: 40, form: 'solid', enabled: true },
  { id: 'oct_octa_solid', name: 'Faceted Octa Shell', kind: 'octa', color: '#f59e0b', weight: 50, prob: 35, form: 'solid', enabled: true },
  { id: 'oct_tetra_solid', name: 'Faceted Tetra Shell', kind: 'tetra', color: '#ec4899', weight: 50, prob: 35, form: 'solid', enabled: true }
];

export class CubeOctetStudioApp {
  constructor() {
    this.activeSection = 'cubes'; // 'cubes' | 'octa'
    this.animationTimer = null;
    this.isPlaying = false;
    this.speedMs = 70;
    this.insetGap = 0.0; // 0.0 = 100% flush face-to-face contact
    this.highlightMating = true;

    // Viewport & Three.js
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.sceneObjects = new THREE.Group();

    // Section 1: Cubes State
    this.cubicGrid = { x: 5, y: 5, z: 5, cellSize: 25 };
    this.cubeModules = JSON.parse(JSON.stringify(CUBE_SECTION_MODULES));
    this.selectedCubeModule = this.cubeModules[1];
    this.cubicLattice = null;
    this.cubicSolver = null;

    // Section 2: Octa / Octet State
    this.octetParams = { cols: 3, rows: 3, layers: 2, edgeLen: 2.5 };
    this.octaModules = JSON.parse(JSON.stringify(OCTA_SECTION_MODULES));
    this.selectedOctaModule = this.octaModules[1];
    this.octetLattice = null;
    this.octetSolver = null;

    // Materials cache
    this.materials = new Map();
  }

  init() {
    this.initThree();
    this.initUI();
    this.setSection('cubes');
    window.addEventListener('resize', () => this.onWindowResize());
  }

  initThree() {
    const container = $('viewport');
    const width = container.clientWidth;
    const height = container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#f8fafc'); // Clean studio light-slate theme matching cube-connected.html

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
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.82);
    this.scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.9);
    dirLight1.position.set(30, 45, 25);
    dirLight1.castShadow = true;
    dirLight1.shadow.mapSize.width = 2048;
    dirLight1.shadow.mapSize.height = 2048;
    this.scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0x93c5fd, 0.35); // Cool skylight fill
    dirLight2.position.set(-25, 25, -25);
    this.scene.add(dirLight2);

    // Floor Grid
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

  setSection(section) {
    this.stopSimulation();
    this.activeSection = section;

    $('btn-sec-cubes').classList.toggle('active', section === 'cubes');
    $('btn-sec-octa').classList.toggle('active', section === 'octa');

    $('pane-cubes-setup').hidden = section !== 'cubes';
    $('pane-octa-setup').hidden = section !== 'octa';

    if (section === 'cubes') {
      $('banner-section-badge').textContent = 'CONNECTED CUBES MODE ACTIVE:';
      $('banner-section-badge').style.color = '#1d4ed8';
      $('banner-section-text').textContent = 'Each face of every placed cube is attached to its next one with 0 gap across ±X, ±Y, ±Z. Preconfigured with exact modular library (Void 0%, Linear 200%, Elbow 150%, T-junction 100%, Cross 60%, Column 40%) & 25 mm parametric cell sizing.';
      $('banner-feature-badge').textContent = '🔄 Closed Loops (No Loose Ends)';
      $('banner-feature-badge').style.background = '#dcfce7';
      $('banner-feature-badge').style.color = '#15803d';
      $('banner-feature-badge').style.borderColor = '#86efac';

      this.buildCubicLattice();
    } else {
      $('banner-section-badge').textContent = 'CONNECTED OCTA / OCTET MODE ACTIVE:';
      $('banner-section-badge').style.color = '#b45309';
      $('banner-section-text').textContent = 'Natural face-to-face spatial packing aligning the 4 triangular faces of regular tetrahedra with the 8 triangular faces of octahedra (sharing all 3 vertices flush with 0 gap). Preconfigured with Octet Hub, Truss Strut, Faceted Octa and Tetra Shells.';
      $('banner-feature-badge').textContent = '🔺 Natural Triangular Face Alignment';
      $('banner-feature-badge').style.background = '#fef3c7';
      $('banner-feature-badge').style.color = '#b45309';
      $('banner-feature-badge').style.borderColor = '#fcd34d';

      this.buildOctetLattice();
    }

    this.renderModuleList();
    this.updateStats();
  }

  // ==========================================
  // SECTION 1: CUBIC WFC
  // ==========================================
  buildCubicLattice() {
    const { x, y, z, cellSize } = this.cubicGrid;
    const totalW = x * (cellSize / 10);
    const totalH = y * (cellSize / 10);
    const totalD = z * (cellSize / 10);

    this.cubicLattice = generateCubicLattice({
      gridX: x,
      gridY: y,
      gridZ: z,
      totalW,
      totalH,
      totalD
    });

    this.cubicSolver = new CellularWFCSolver({
      lattice: this.cubicLattice,
      modules: DEFAULT_CELLULAR_MODULES,
      growthMode: 'frontier'
    });

    const centerId = Math.floor(this.cubicLattice.cells.length / 2);
    this.cubicSolver.setGrowthOrigin(centerId, 'mod_hub');
    this.cubicSolver.solveAll(500);

    this.renderCubicView();
  }

  renderCubicView() {
    this.clearSceneObjects();

    const unitSize = this.cubicGrid.cellSize / 10;
    const scaleFactor = 1.0 - this.insetGap;
    const armR = unitSize * 0.22;
    const half = unitSize * 0.5 * scaleFactor;

    const wireGeom = new THREE.BoxGeometry(unitSize, unitSize, unitSize);
    const wireMat = new THREE.MeshBasicMaterial({ color: 0x94a3b8, wireframe: true, transparent: true, opacity: 0.22 });

    this.cubicLattice.cells.forEach(cell => {
      const state = this.cubicSolver.cellsState.get(cell.id);
      const [cx, cy, cz] = cell.centroid;

      const wire = new THREE.Mesh(wireGeom, wireMat);
      wire.position.set(cx, cy, cz);
      this.sceneObjects.add(wire);

      if (state && state.collapsed) {
        const modDef = this.cubeModules.find(m => m.id === state.chosenModule) || this.cubeModules[1];
        if (modDef.kind !== 'void') {
          let mat = this.materials.get(modDef.color);
          if (!mat) {
            mat = new THREE.MeshStandardMaterial({
              color: new THREE.Color(modDef.color),
              roughness: 0.28,
              metalness: 0.14
            });
            this.materials.set(modDef.color, mat);
          }

          const pipeGroup = new THREE.Group();
          const kind = modDef.kind;

          // Core junction
          const core = new THREE.Mesh(new THREE.BoxGeometry(armR * 2, armR * 2, armR * 2), mat);
          core.position.set(cx, cy, cz);
          core.castShadow = true;
          pipeGroup.add(core);

          const addArm = (dx, dy, dz) => {
            const w = dx !== 0 ? half : armR * 2;
            const h = dy !== 0 ? half : armR * 2;
            const d = dz !== 0 ? half : armR * 2;
            const arm = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
            arm.position.set(
              cx + dx * half * 0.5,
              cy + dy * half * 0.5,
              cz + dz * half * 0.5
            );
            arm.castShadow = true;
            pipeGroup.add(arm);
          };

          if (kind === 'beam') {
            addArm(1, 0, 0); addArm(-1, 0, 0);
          } else if (kind === 'elbow') {
            addArm(1, 0, 0); addArm(0, 0, 1);
          } else if (kind === 'tee') {
            addArm(1, 0, 0); addArm(-1, 0, 0); addArm(0, 0, 1);
          } else if (kind === 'hub') {
            addArm(1, 0, 0); addArm(-1, 0, 0); addArm(0, 0, 1); addArm(0, 0, -1);
          } else if (kind === 'column') {
            addArm(1, 0, 0); addArm(-1, 0, 0); addArm(0, 1, 0); addArm(0, -1, 0); addArm(0, 0, 1); addArm(0, 0, -1);
          } else {
            const block = new THREE.Mesh(new THREE.BoxGeometry(unitSize * scaleFactor, unitSize * scaleFactor, unitSize * scaleFactor), mat);
            block.position.set(cx, cy, cz);
            block.castShadow = true;
            pipeGroup.add(block);
          }

          this.sceneObjects.add(pipeGroup);
        }
      } else if (state && state.isFrontier) {
        const frontierMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true, transparent: true, opacity: 0.45 });
        const frontierMesh = new THREE.Mesh(new THREE.BoxGeometry(unitSize * scaleFactor, unitSize * scaleFactor, unitSize * scaleFactor), frontierMat);
        frontierMesh.position.set(cx, cy, cz);
        this.sceneObjects.add(frontierMesh);
      }
    });

    this.updateStats();
  }

  // ==========================================
  // SECTION 2: OCTA / OCTET WFC
  // ==========================================
  buildOctetLattice() {
    const { cols, rows, layers, edgeLen } = this.octetParams;
    this.octetLattice = generateOctetLattice({
      cols,
      rows,
      layers,
      edgeLength: edgeLen
    });

    this.octetSolver = new OctetWFCSolver({
      lattice: this.octetLattice,
      modules: this.octaModules
    });

    // Auto-solve all cells immediately so Octa tiles are fully collapsed and visible on load
    this.octetSolver.solveAll(2000);

    this.renderOctetView();
  }

  renderOctetView() {
    this.clearSceneObjects();

    this.octetLattice.cells.forEach(cell => {
      const state = this.octetSolver.cellsState.get(cell.id);

      // Wireframe bounds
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
        const modDef = this.octaModules.find(m => m.id === state.chosenModule) ||
                       OCTET_MODULE_DEFS.find(m => m.id === state.chosenModule);
        if (modDef && modDef.kind !== 'void' && !modDef.id.includes('void')) {
          const tileMesh = buildOctetTileMesh(cell, modDef, this.insetGap, this.materials);
          if (tileMesh) {
            this.sceneObjects.add(tileMesh);
          }
        }
      }
    });

    // Highlight shared triangular mating faces
    if (this.highlightMating) {
      const matingMat = new THREE.MeshBasicMaterial({
        color: 0x0284c7,
        wireframe: true,
        transparent: true,
        opacity: 0.55
      });

      this.octetLattice.cells.forEach(cell => {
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
  }

  // ==========================================
  // MODULE LIBRARY UI RENDERING
  // ==========================================
  renderModuleList() {
    const listEl = $('module-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    const modules = this.activeSection === 'cubes' ? this.cubeModules : this.octaModules;
    $('module-count').textContent = `${modules.length} modules`;

    modules.forEach(mod => {
      const card = document.createElement('div');
      card.className = `module-card ${mod === (this.activeSection === 'cubes' ? this.selectedCubeModule : this.selectedOctaModule) ? 'selected' : ''}`;
      card.style.display = 'flex';
      card.style.alignItems = 'center';
      card.style.gap = '10px';
      card.style.padding = '8px 10px';
      card.style.borderRadius = '8px';
      card.style.background = '#ffffff';
      card.style.border = '1.5px solid #e2e8f0';
      card.style.marginBottom = '6px';
      card.style.cursor = 'pointer';

      card.innerHTML = `
        <span style="width:14px;height:14px;border-radius:3px;background:${mod.color};display:inline-block;box-shadow:0 1px 2px rgba(0,0,0,0.15);"></span>
        <div style="flex:1;">
          <div style="font-weight:700;font-size:12px;color:#1e293b;">${mod.name}</div>
          <div style="font-size:10px;color:#64748b;text-transform:uppercase;">${mod.kind} · Weight: ${mod.weight}</div>
        </div>
        <div style="font-size:11px;font-weight:700;color:#15803d;background:#dcfce7;padding:2px 7px;border-radius:10px;">
          ${mod.prob}%
        </div>
      `;

      card.addEventListener('click', () => {
        if (this.activeSection === 'cubes') this.selectedCubeModule = mod;
        else this.selectedOctaModule = mod;
        this.renderModuleList();
        this.renderModuleEditor(mod);
      });

      listEl.appendChild(card);
    });

    const activeMod = this.activeSection === 'cubes' ? this.selectedCubeModule : this.selectedOctaModule;
    if (activeMod) this.renderModuleEditor(activeMod);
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
  // SHARED SOLVER CONTROLS
  // ==========================================
  stepSimulation() {
    if (this.activeSection === 'cubes') {
      const active = this.cubicSolver.step();
      this.renderCubicView();
      if (!active) this.stopSimulation();
    } else {
      const active = this.octetSolver.step();
      this.renderOctetView();
      if (!active) this.stopSimulation();
    }
  }

  solveAll() {
    if (this.activeSection === 'cubes') {
      this.cubicSolver.solveAll();
      this.renderCubicView();
    } else {
      this.octetSolver.solveAll();
      this.renderOctetView();
    }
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
      if (
        (this.activeSection === 'cubes' && this.cubicSolver.status === 'solved') ||
        (this.activeSection === 'octa' && this.octetSolver.status === 'solved')
      ) {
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

  resetCurrentSection() {
    this.stopSimulation();
    if (this.activeSection === 'cubes') {
      this.buildCubicLattice();
    } else {
      this.buildOctetLattice();
    }
  }

  clearSceneObjects() {
    while (this.sceneObjects.children.length > 0) {
      const obj = this.sceneObjects.children[0];
      if (obj.geometry) obj.geometry.dispose();
      this.sceneObjects.remove(obj);
    }
  }

  updateStats() {
    let totalCells = 0;
    let collapsedCells = 0;
    let statusText = 'Ready';

    if (this.activeSection === 'cubes') {
      totalCells = this.cubicLattice?.cells.length || 0;
      collapsedCells = Array.from(this.cubicSolver.cellsState.values()).filter(s => s.collapsed).length;
      statusText = this.cubicSolver.status.toUpperCase();
    } else {
      totalCells = this.octetLattice?.cells.length || 0;
      collapsedCells = Array.from(this.octetSolver.cellsState.values()).filter(s => s.collapsed).length;
      statusText = this.octetSolver.status.toUpperCase();
    }

    const statTotal = $('stat-total-cells');
    if (statTotal) statTotal.textContent = totalCells;
    const statColl = $('stat-collapsed-cells');
    if (statColl) statColl.textContent = collapsedCells;
    const statStatus = $('simulation-status');
    if (statStatus) statStatus.textContent = statusText;
  }

  exportOBJ() {
    const exporter = new OBJExporter();
    const result = exporter.parse(this.sceneObjects);
    const blob = new Blob([result], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `WFC_Connected_${this.activeSection}_${Date.now()}.obj`;
    link.click();
  }

  // ==========================================
  // UI INITIALIZATION
  // ==========================================
  initUI() {
    // Section Switcher Banner
    const btnSecCubes = $('btn-sec-cubes');
    if (btnSecCubes) {
      btnSecCubes.addEventListener('click', () => this.setSection('cubes'));
    }
    const btnSecOcta = $('btn-sec-octa');
    if (btnSecOcta) {
      btnSecOcta.addEventListener('click', () => this.setSection('octa'));
    }

    // Play / Step / Fast Run / Reset
    const btnPlay = $('play');
    if (btnPlay) {
      btnPlay.addEventListener('click', () => {
        if (this.isPlaying) this.stopSimulation();
        else this.playSimulation();
      });
    }

    const btnStep = $('step');
    if (btnStep) btnStep.addEventListener('click', () => this.stepSimulation());

    const btnFast = $('fast-run');
    if (btnFast) btnFast.addEventListener('click', () => this.solveAll());

    const btnRestart = $('restart');
    if (btnRestart) btnRestart.addEventListener('click', () => this.resetCurrentSection());

    // Contact Mode Slider
    const selContact = $('sel-contact-mode');
    if (selContact) {
      selContact.addEventListener('change', e => {
        this.insetGap = parseFloat(e.target.value);
        if (this.activeSection === 'cubes') this.renderCubicView();
        else this.renderOctetView();
      });
    }

    // Cubic Grid Inputs
    ['x', 'y', 'z'].forEach(axis => {
      const inp = $(`grid-${axis}`);
      if (inp) {
        inp.addEventListener('input', e => {
          this.cubicGrid[axis] = parseInt(e.target.value, 10);
          this.buildCubicLattice();
        });
      }
    });

    // Octet Controls
    const inpOctCols = $('inp-octet-cols');
    if (inpOctCols) {
      inpOctCols.addEventListener('input', e => {
        this.octetParams.cols = parseInt(e.target.value, 10);
        this.buildOctetLattice();
      });
    }
    const inpOctLayers = $('inp-octet-layers');
    if (inpOctLayers) {
      inpOctLayers.addEventListener('input', e => {
        this.octetParams.layers = parseInt(e.target.value, 10);
        this.buildOctetLattice();
      });
    }

    // Cell Size Slider (Cubes)
    const cellSizeSlider = $('cell-size-slider');
    const cellSizeMm = $('cell-size-mm');
    const cellPitchBadge = $('cell-pitch-badge');
    if (cellSizeSlider && cellSizeMm) {
      const updateSize = val => {
        this.cubicGrid.cellSize = parseInt(val, 10);
        cellSizeSlider.value = val;
        cellSizeMm.value = val;
        if (cellPitchBadge) cellPitchBadge.textContent = `${val} mm`;
        this.buildCubicLattice();
      };
      cellSizeSlider.addEventListener('input', e => updateSize(e.target.value));
      cellSizeMm.addEventListener('change', e => updateSize(e.target.value));
    }

    // Module Probability Controls
    const probSlider = $('module-prob-slider');
    const probInput = $('module-prob-input');
    const probDisplay = $('module-prob-display');
    if (probSlider && probInput) {
      const updateProb = val => {
        const v = Math.max(0, Math.min(100, parseInt(val, 10)));
        probSlider.value = v;
        probInput.value = v;
        if (probDisplay) probDisplay.textContent = `${v}%`;
        const activeMod = this.activeSection === 'cubes' ? this.selectedCubeModule : this.selectedOctaModule;
        if (activeMod) {
          activeMod.prob = v;
          activeMod.weight = v * 2;
          this.renderModuleList();
        }
      };
      probSlider.addEventListener('input', e => updateProb(e.target.value));
      probInput.addEventListener('change', e => updateProb(e.target.value));
    }

    // Export OBJ button
    const btnExport = $('export-obj');
    if (btnExport) btnExport.addEventListener('click', () => this.exportOBJ());

    // Tabs inside setup panel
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
  }
}

// Auto-boot on load in browser
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    const app = new CubeOctetStudioApp();
    app.init();
    window.__CUBE_OCTET_APP__ = app;
  });
}
