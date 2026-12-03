/**
 * hybrid-studio-app.js
 * Multi-Paradigm Spatial Morphogenesis Studio:
 * 1. Classical Cubic WFC (Face-to-Face Square Alignment)
 * 2. Tetrahedral & Octet-Truss WFC (Face-to-Face Triangular Alignment)
 * 3. 3D L-System Cubes & Hybrid WFC Bridge
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import {
  LSYSTEM_PRESETS,
  expandLSystem,
  run3DTurtle,
  classifyVoxelModule,
  lsystemToWFCSpec
} from './lsystem-engine.js';
import {
  generateOctetLattice,
  OctetWFCSolver,
  OCTET_MODULE_DEFS
} from './octet-engine.js';
import {
  generateCubicLattice,
  CellularWFCSolver,
  DEFAULT_CELLULAR_MODULES
} from './wfc-cellular-engine.js';
import { buildPolyhedronGeometry } from './wfc-cellular-geometry.js';

// DOM Selector helper
const $ = id => document.getElementById(id);

export class HybridStudioApp {
  constructor() {
    this.activeMode = 'cubic'; // 'cubic' | 'octet' | 'lsystem'
    this.animationTimer = null;
    this.isPlaying = false;
    this.speedMs = 80;
    this.insetGap = 0.0; // 0.0 = 100% continuous flush contact (0 gap)
    this.highlightSharedFaces = true;

    // Viewport & Three.js
    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.sceneObjects = new THREE.Group();

    // Mode States
    // 1. Cubic WFC State
    this.cubicGrid = { x: 5, y: 5, z: 5, cellSize: 25 };
    this.cubicLattice = null;
    this.cubicSolver = null;

    // 2. Octet WFC State
    this.octetParams = { cols: 3, rows: 3, layers: 2, edgeLen: 2.5 };
    this.octetLattice = null;
    this.octetSolver = null;

    // 3. L-System State
    this.lsystemPreset = 'tree3d';
    this.lsystemParams = {
      axiom: LSYSTEM_PRESETS.tree3d.axiom,
      rules: { ...LSYSTEM_PRESETS.tree3d.rules },
      angle: LSYSTEM_PRESETS.tree3d.angle,
      iterations: LSYSTEM_PRESETS.tree3d.iterations,
      stepLength: 1
    };
    this.lsystemResult = null;
    this.lsystemHybridActive = false;

    // Materials cache
    this.materials = new Map();
  }

  init() {
    this.initThree();
    this.initUI();
    this.setMode('cubic');
    window.addEventListener('resize', () => this.onWindowResize());
  }

  initThree() {
    const container = $('viewport');
    const width = container.clientWidth;
    const height = container.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#0b0f19'); // Deep architect slate

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    this.camera.position.set(22, 18, 24);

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

    // Lights
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.75);
    this.scene.add(ambientLight);

    const dirLight1 = new THREE.DirectionalLight(0xffffff, 0.85);
    dirLight1.position.set(20, 35, 20);
    dirLight1.castShadow = true;
    dirLight1.shadow.mapSize.width = 1024;
    dirLight1.shadow.mapSize.height = 1024;
    this.scene.add(dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0x38bdf8, 0.35); // Cool rim light
    dirLight2.position.set(-20, 20, -20);
    this.scene.add(dirLight2);

    // Ground Grid
    const gridHelper = new THREE.GridHelper(50, 50, 0x334155, 0x1e293b);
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

  setMode(mode) {
    this.stopSimulation();
    this.activeMode = mode;

    document.querySelectorAll('.mode-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });

    $('panel-cubic').hidden = mode !== 'cubic';
    $('panel-octet').hidden = mode !== 'octet';
    $('panel-lsystem').hidden = mode !== 'lsystem';

    if (mode === 'cubic') {
      $('badge-active-mode').textContent = 'CUBIC WFC';
      $('badge-active-mode').style.color = '#38bdf8';
      $('banner-alignment-logic').innerHTML = '🧊 <strong>CUBE FACE TO CUBE FACE:</strong> Square faces are 100% coincident and flush with 0 gap across all 6 Cartesian axes (±X, ±Y, ±Z).';
      this.buildCubicLattice();
    } else if (mode === 'octet') {
      $('badge-active-mode').textContent = 'OCTET TETRAHEDRAL';
      $('badge-active-mode').style.color = '#f59e0b';
      $('banner-alignment-logic').innerHTML = '🔺 <strong>TETRAHEDRON TRIANGLE TO NATURAL PARTNER (OCTAHEDRON):</strong> Equilateral triangular faces share all 3 vertices flush with 0 gap, forming the natural space-filling crystal honeycomb.';
      this.buildOctetLattice();
    } else if (mode === 'lsystem') {
      $('badge-active-mode').textContent = '3D L-SYSTEM CUBES';
      $('badge-active-mode').style.color = '#10b981';
      $('banner-alignment-logic').innerHTML = '🌿 <strong>3D L-SYSTEM ON CUBES:</strong> Generates orthogonal branching cube assemblies, and feeds their cubic coordinates into WFC for modular face matching.';
      this.generateLSystem();
    }

    this.updateStats();
  }

  // ==========================================
  // MODE 1: CUBIC WFC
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

    this.renderCubicView();
  }

  renderCubicView() {
    this.clearSceneObjects();

    const unitSize = this.cubicGrid.cellSize / 10;
    const scaleFactor = 1.0 - this.insetGap;

    const cellGeom = new THREE.BoxGeometry(
      unitSize * scaleFactor,
      unitSize * scaleFactor,
      unitSize * scaleFactor
    );

    const wireGeom = new THREE.BoxGeometry(unitSize, unitSize, unitSize);
    const wireMat = new THREE.MeshBasicMaterial({ color: 0x334155, wireframe: true, transparent: true, opacity: 0.15 });

    this.cubicLattice.cells.forEach(cell => {
      const state = this.cubicSolver.cellsState.get(cell.id);
      const [cx, cy, cz] = cell.centroid;

      const wire = new THREE.Mesh(wireGeom, wireMat);
      wire.position.set(cx, cy, cz);
      this.sceneObjects.add(wire);

      if (state && state.collapsed) {
        const modDef = DEFAULT_CELLULAR_MODULES.find(m => m.id === state.chosenModule);
        const color = modDef ? modDef.color : '#3b82f6';
        let mat = this.materials.get(color);
        if (!mat) {
          mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(color),
            roughness: 0.35,
            metalness: 0.1
          });
          this.materials.set(color, mat);
        }

        const mesh = new THREE.Mesh(cellGeom, mat);
        mesh.position.set(cx, cy, cz);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.sceneObjects.add(mesh);
      } else if (state && state.isFrontier) {
        const frontierMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true, transparent: true, opacity: 0.4 });
        const frontierMesh = new THREE.Mesh(cellGeom, frontierMat);
        frontierMesh.position.set(cx, cy, cz);
        this.sceneObjects.add(frontierMesh);
      }
    });

    this.updateStats();
  }

  // ==========================================
  // MODE 2: TETRAHEDRAL OCTET-TRUSS WFC
  // (Face-to-Face Triangular Coincident Alignment)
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
      modules: OCTET_MODULE_DEFS
    });

    this.renderOctetView();
  }

  renderOctetView() {
    this.clearSceneObjects();

    this.octetLattice.cells.forEach(cell => {
      const state = this.octetSolver.cellsState.get(cell.id);

      // Build exact analytical polyhedron mesh from cell faces
      const geom = buildPolyhedronGeometry(cell.faces, this.insetGap);

      // Wireframe guide
      const wireMat = new THREE.MeshBasicMaterial({
        color: cell.isOcta ? 0x475569 : 0x64748b,
        wireframe: true,
        transparent: true,
        opacity: 0.25
      });
      const wire = new THREE.Mesh(geom, wireMat);
      this.sceneObjects.add(wire);

      if (state && state.collapsed) {
        const modDef = OCTET_MODULE_DEFS.find(m => m.id === state.chosenModule);
        if (modDef && modDef.id !== 'octet_void') {
          let mat = this.materials.get(modDef.color);
          if (!mat) {
            mat = new THREE.MeshStandardMaterial({
              color: new THREE.Color(modDef.color),
              roughness: 0.3,
              metalness: 0.15,
              side: THREE.DoubleSide
            });
            this.materials.set(modDef.color, mat);
          }

          const mesh = new THREE.Mesh(geom, mat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          this.sceneObjects.add(mesh);
        }
      }
    });

    // Highlight shared triangular mating faces if active
    if (this.highlightSharedFaces) {
      const matingMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
        transparent: true,
        opacity: 0.6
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
  // MODE 3: 3D L-SYSTEM & HYBRID BRIDGE
  // ==========================================
  generateLSystem() {
    const { axiom, rules, angle, iterations, stepLength } = this.lsystemParams;
    const expanded = expandLSystem(axiom, rules, iterations);
    this.lsystemResult = run3DTurtle(expanded, angle, stepLength);
    this.lsystemHybridActive = false;
    this.renderLSystemView();
  }

  renderLSystemView() {
    this.clearSceneObjects();
    const { voxels, segments } = this.lsystemResult;

    const scaleFactor = 1.0 - this.insetGap;
    const cubeGeom = new THREE.BoxGeometry(0.92 * scaleFactor, 0.92 * scaleFactor, 0.92 * scaleFactor);
    const sphereGeom = new THREE.SphereGeometry(0.35, 16, 16);

    voxels.forEach(v => {
      const mod = classifyVoxelModule(v);
      let color = '#10b981'; // Branch
      if (mod === 'mod_end') color = '#ef4444'; // Tip / Leaf
      if (mod === 'mod_tee' || mod === 'mod_cross') color = '#f59e0b'; // Joint / Split
      if (v.degree === 0) color = '#8b5cf6'; // Origin

      let mat = this.materials.get(color);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(color),
          roughness: 0.3,
          metalness: 0.1
        });
        this.materials.set(color, mat);
      }

      const cube = new THREE.Mesh(cubeGeom, mat);
      cube.position.set(v.x, v.y + 0.5, v.z);
      cube.castShadow = true;
      cube.receiveShadow = true;
      this.sceneObjects.add(cube);

      if (v.degree >= 3 || v.degree === 1) {
        const markerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 });
        const marker = new THREE.Mesh(sphereGeom, markerMat);
        marker.position.set(v.x, v.y + 0.5, v.z);
        this.sceneObjects.add(marker);
      }
    });

    const lineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.4 });
    segments.forEach(seg => {
      const points = [
        new THREE.Vector3(seg.p0[0], seg.p0[1] + 0.5, seg.p0[2]),
        new THREE.Vector3(seg.p1[0], seg.p1[1] + 0.5, seg.p1[2])
      ];
      const lineGeom = new THREE.BufferGeometry().setFromPoints(points);
      const line = new THREE.Line(lineGeom, lineMat);
      this.sceneObjects.add(line);
    });

    this.updateStats();
  }

  bridgeLSystemToWFC() {
    if (!this.lsystemResult) this.generateLSystem();
    const { voxels, bounds } = this.lsystemResult;

    const spec = lsystemToWFCSpec(voxels);

    const spanX = Math.max(bounds.size[0] + 2, 4);
    const spanY = Math.max(bounds.size[1] + 2, 4);
    const spanZ = Math.max(bounds.size[2] + 2, 4);

    const lattice = generateCubicLattice({
      gridX: spanX,
      gridY: spanY,
      gridZ: spanZ,
      totalW: spanX,
      totalH: spanY,
      totalD: spanZ
    });

    const solver = new CellularWFCSolver({
      lattice,
      modules: DEFAULT_CELLULAR_MODULES,
      growthMode: 'frontier'
    });

    const v0 = voxels[0];
    const originCell = lattice.cells.find(c => {
      const dx = Math.abs(c.centroid[0] - v0.x);
      const dy = Math.abs(c.centroid[1] - v0.y);
      const dz = Math.abs(c.centroid[2] - v0.z);
      return dx < 0.6 && dy < 0.6 && dz < 0.6;
    }) || lattice.cells[0];

    solver.setGrowthOrigin(originCell.id, 'mod_hub');
    solver.solveAll();

    this.lsystemHybridActive = true;
    this.clearSceneObjects();

    const scaleFactor = 1.0 - this.insetGap;
    const cubeGeom = new THREE.BoxGeometry(0.96 * scaleFactor, 0.96 * scaleFactor, 0.96 * scaleFactor);
    voxels.forEach(v => {
      const matchedCell = lattice.cells.find(c => {
        return Math.hypot(c.centroid[0] - v.x, c.centroid[1] - v.y, c.centroid[2] - v.z) < 0.6;
      });

      const state = matchedCell ? solver.cellsState.get(matchedCell.id) : null;
      const modId = state && state.chosenModule ? state.chosenModule : spec.preassignedModules.get(`${v.x},${v.y},${v.z}`) || 'mod_linear';
      const modDef = DEFAULT_CELLULAR_MODULES.find(m => m.id === modId);
      const color = modDef ? modDef.color : '#3b82f6';

      let mat = this.materials.get(color);
      if (!mat) {
        mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(color),
          roughness: 0.35,
          metalness: 0.1
        });
        this.materials.set(color, mat);
      }

      const mesh = new THREE.Mesh(cubeGeom, mat);
      mesh.position.set(v.x, v.y + 0.5, v.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.sceneObjects.add(mesh);
    });

    $('stat-status').textContent = `Hybrid WFC Solved (${voxels.length} cubes collapsed)`;
    $('stat-status').style.color = '#10b981';
  }

  // ==========================================
  // SHARED SOLVER CONTROLS
  // ==========================================
  stepSimulation() {
    if (this.activeMode === 'cubic') {
      const active = this.cubicSolver.step();
      this.renderCubicView();
      if (!active) this.stopSimulation();
    } else if (this.activeMode === 'octet') {
      const active = this.octetSolver.step();
      this.renderOctetView();
      if (!active) this.stopSimulation();
    } else if (this.activeMode === 'lsystem') {
      if (this.lsystemParams.iterations < 4) {
        this.lsystemParams.iterations++;
        $('inp-lsys-iter').value = this.lsystemParams.iterations;
        $('val-lsys-iter').textContent = this.lsystemParams.iterations;
        this.generateLSystem();
      }
    }
  }

  solveAll() {
    if (this.activeMode === 'cubic') {
      this.cubicSolver.solveAll();
      this.renderCubicView();
    } else if (this.activeMode === 'octet') {
      this.octetSolver.solveAll();
      this.renderOctetView();
    } else if (this.activeMode === 'lsystem') {
      this.bridgeLSystemToWFC();
    }
  }

  playSimulation() {
    if (this.isPlaying) return;
    this.isPlaying = true;
    $('btn-play').textContent = '⏸ Pause';
    $('btn-play').classList.add('playing');

    this.animationTimer = setInterval(() => {
      this.stepSimulation();
      if (
        (this.activeMode === 'cubic' && this.cubicSolver.status === 'solved') ||
        (this.activeMode === 'octet' && this.octetSolver.status === 'solved')
      ) {
        this.stopSimulation();
      }
    }, this.speedMs);
  }

  stopSimulation() {
    this.isPlaying = false;
    clearInterval(this.animationTimer);
    this.animationTimer = null;
    const btn = $('btn-play');
    if (btn) {
      btn.textContent = '▶ Play';
      btn.classList.remove('playing');
    }
  }

  resetCurrentMode() {
    this.stopSimulation();
    if (this.activeMode === 'cubic') {
      this.buildCubicLattice();
    } else if (this.activeMode === 'octet') {
      this.buildOctetLattice();
    } else if (this.activeMode === 'lsystem') {
      this.generateLSystem();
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

    if (this.activeMode === 'cubic') {
      totalCells = this.cubicLattice?.cells.length || 0;
      collapsedCells = Array.from(this.cubicSolver.cellsState.values()).filter(s => s.collapsed).length;
      statusText = this.cubicSolver.status.toUpperCase();
    } else if (this.activeMode === 'octet') {
      totalCells = this.octetLattice?.cells.length || 0;
      collapsedCells = Array.from(this.octetSolver.cellsState.values()).filter(s => s.collapsed).length;
      statusText = this.octetSolver.status.toUpperCase();
    } else if (this.activeMode === 'lsystem') {
      totalCells = this.lsystemResult?.voxels.length || 0;
      collapsedCells = totalCells;
      statusText = this.lsystemHybridActive ? 'HYBRID WFC ACTIVE' : 'L-SYSTEM GENERATED';
    }

    $('stat-total-cells').textContent = totalCells;
    $('stat-collapsed').textContent = collapsedCells;
    $('stat-status').textContent = statusText;
  }

  exportOBJ() {
    const exporter = new OBJExporter();
    const result = exporter.parse(this.sceneObjects);
    const blob = new Blob([result], { type: 'text/plain' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `WFC_Hybrid_${this.activeMode}_${Date.now()}.obj`;
    link.click();
  }

  // ==========================================
  // UI INITIALIZATION & EVENT BINDINGS
  // ==========================================
  initUI() {
    // Mode Switcher Tabs
    document.querySelectorAll('.mode-tab').forEach(tab => {
      tab.addEventListener('click', e => {
        this.setMode(e.currentTarget.dataset.mode);
      });
    });

    // Face Contact Mode Toggle
    const selContactMode = $('sel-contact-mode');
    if (selContactMode) {
      selContactMode.addEventListener('change', e => {
        this.insetGap = parseFloat(e.target.value);
        if (this.activeMode === 'cubic') this.renderCubicView();
        else if (this.activeMode === 'octet') this.renderOctetView();
        else if (this.activeMode === 'lsystem') this.renderLSystemView();
      });
    }

    // Toggle Shared Faces Mating Highlight
    const chkHighlight = $('chk-highlight-mating');
    if (chkHighlight) {
      chkHighlight.addEventListener('change', e => {
        this.highlightSharedFaces = e.target.checked;
        if (this.activeMode === 'octet') this.renderOctetView();
      });
    }

    // Play / Step / Solve / Reset buttons
    $('btn-play').addEventListener('click', () => {
      if (this.isPlaying) this.stopSimulation();
      else this.playSimulation();
    });

    $('btn-step').addEventListener('click', () => this.stepSimulation());
    $('btn-solve').addEventListener('click', () => this.solveAll());
    $('btn-reset').addEventListener('click', () => this.resetCurrentMode());

    // Cubic Grid inputs
    ['x', 'y', 'z'].forEach(axis => {
      const inp = $(`inp-grid-${axis}`);
      if (inp) {
        inp.addEventListener('input', e => {
          this.cubicGrid[axis] = parseInt(e.target.value, 10);
          this.buildCubicLattice();
        });
      }
    });

    // Octet inputs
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

    // L-System controls
    const selPreset = $('sel-lsys-preset');
    if (selPreset) {
      selPreset.addEventListener('change', e => {
        const key = e.target.value;
        const p = LSYSTEM_PRESETS[key];
        if (p) {
          this.lsystemPreset = key;
          this.lsystemParams.axiom = p.axiom;
          this.lsystemParams.rules = { ...p.rules };
          this.lsystemParams.angle = p.angle;
          this.lsystemParams.iterations = p.iterations;
          $('inp-lsys-axiom').value = p.axiom;
          $('inp-lsys-rules').value = Object.entries(p.rules).map(([k, v]) => `${k}->${v}`).join('\n');
          $('inp-lsys-angle').value = p.angle;
          $('inp-lsys-iter').value = p.iterations;
          $('val-lsys-iter').textContent = p.iterations;
          this.generateLSystem();
        }
      });
    }

    const inpIter = $('inp-lsys-iter');
    if (inpIter) {
      inpIter.addEventListener('input', e => {
        this.lsystemParams.iterations = parseInt(e.target.value, 10);
        $('val-lsys-iter').textContent = e.target.value;
        this.generateLSystem();
      });
    }

    const btnLsysApply = $('btn-lsys-apply');
    if (btnLsysApply) {
      btnLsysApply.addEventListener('click', () => {
        const rawRules = $('inp-lsys-rules').value.split('\n');
        const ruleMap = {};
        rawRules.forEach(r => {
          const parts = r.split('->').map(s => s.trim());
          if (parts.length === 2 && parts[0] && parts[1]) {
            ruleMap[parts[0]] = parts[1];
          }
        });
        this.lsystemParams.axiom = $('inp-lsys-axiom').value.trim() || 'F';
        this.lsystemParams.rules = ruleMap;
        this.lsystemParams.angle = parseFloat($('inp-lsys-angle').value) || 90;
        this.generateLSystem();
      });
    }

    const btnBridge = $('btn-bridge-wfc');
    if (btnBridge) {
      btnBridge.addEventListener('click', () => {
        this.bridgeLSystemToWFC();
      });
    }

    const btnObj = $('btn-export-obj');
    if (btnObj) {
      btnObj.addEventListener('click', () => this.exportOBJ());
    }

    const inpSpeed = $('inp-speed');
    if (inpSpeed) {
      inpSpeed.addEventListener('input', e => {
        this.speedMs = 250 - parseInt(e.target.value, 10);
        if (this.isPlaying) {
          this.stopSimulation();
          this.playSimulation();
        }
      });
    }
  }
}

// Auto-boot on load in browser
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    const app = new HybridStudioApp();
    app.init();
    window.__HYBRID_STUDIO_APP__ = app;
  });
}
