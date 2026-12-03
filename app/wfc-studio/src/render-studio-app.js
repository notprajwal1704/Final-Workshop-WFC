import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { generateOrthogonalTile, generateMultiPipe } from './multipipe.js';
import { rotateByQuaternion } from './export-3dm.js';

const $ = id => document.getElementById(id);
const host = $('viewport');

// IndexedDB + bundled saved-seeds.json reader for saved seeds (from tab 07 · Seed compare)
async function readSavedSeedsFromDb() {
  const localSeeds = await new Promise(resolve => {
    try {
      const req = indexedDB.open('seamform-seed-compare-v1', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('seeds')) {
          req.result.createObjectStore('seeds', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('seeds')) { db.close(); resolve([]); return; }
        const tx = db.transaction('seeds', 'readonly');
        const getReq = tx.objectStore('seeds').getAll();
        getReq.onsuccess = () => { db.close(); resolve(Array.isArray(getReq.result) ? getReq.result : []); };
        getReq.onerror = () => { db.close(); resolve([]); };
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
  let fileSeeds = [];
  try {
    const res = await fetch('/api/saved-seeds', { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.seeds)) fileSeeds = data.seeds;
    }
  } catch {}
  const byId = new Map();
  for (const rec of fileSeeds) if (rec?.id && rec?.snapshot?.cells?.length) byId.set(rec.id, rec);
  for (const rec of localSeeds) if (rec?.id && rec?.snapshot?.cells?.length) byId.set(rec.id, rec);
  return [...byId.values()];
}

function getTileDesignParams() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('seamform-multipipe-params-v1') || '{}'); } catch {}
  return {
    generator: saved.generator || 'ortho',
    orthoHub: saved.orthoHub ?? 48,
    orthoPort: saved.orthoPort ?? 40,
    orthoSegs: saved.orthoSegs ?? 1,
    orthoFlush: saved.orthoFlush !== false,
    orthoCaps: saved.orthoCaps ?? 'off',
    nodeSize: saved.nodeSize ?? 19,
    strutSize: saved.strutSize ?? 0.85,
    endOffset: saved.endOffset ?? 1.0,
    segments: saved.segments ?? 1,
    kinkAngle: saved.kinkAngle ?? 32,
    cubeFit: saved.cubeFit ?? 0.5,
    caps: saved.caps ?? 'flat',
  };
}

// State
let savedSeeds = [];        // [{ id, seed, label, finalist, snapshot }]
let fallbackOutcome = null; // current WFC outcome if no saved seeds yet
let liveBatchOutcomes = []; // all variations in the current WFC batch
let activeEntry = null;
let projection = 'iso';     // 'iso' | 'persp'
let progress = 1.0;         // 0..1
let playing = false;
let recording = false;
let recorder = null;
let recordChunks = [];
let recordCanvas = null;
let recordCtx = null;
let recordMime = 'video/webm';
let recordFilename = 'wfc-assembly.webm';
let recordMode = 'one';     // 'one' | 'all'
let reelIndex = 0;
let phase = 'build';        // 'build' | 'hold'
let phaseTime = 0;
let recElapsed = 0;
let lastFrameTime = performance.now();

// Scene & Renderer (alpha: true supports clean transparent PNGs!)
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
host.append(renderer.domElement);

const scene = new THREE.Scene();

// Studio 3-point lighting
const hemiLight = new THREE.HemisphereLight(0xffffff, 0x6b778c, 1.35);
const keyLight = new THREE.DirectionalLight(0xfffaf2, 2.0);
keyLight.position.set(5, 9, 6);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.bias = -0.0005;
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 40;
keyLight.shadow.camera.left = -6;
keyLight.shadow.camera.right = 6;
keyLight.shadow.camera.top = 6;
keyLight.shadow.camera.bottom = -6;
const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.85);
rimLight.position.set(-6, 4, -5);
scene.add(hemiLight, keyLight, rimLight);

// Optional floor grid & soft shadow plane
const floorGrid = new THREE.GridHelper(12, 24, 0x94a3b8, 0xcbd5e1);
floorGrid.visible = false;
const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 30),
  new THREE.ShadowMaterial({ opacity: 0.16 })
);
shadowPlane.rotation.x = -Math.PI / 2;
shadowPlane.position.y = -0.002;
shadowPlane.receiveShadow = true;
scene.add(floorGrid, shadowPlane);

// Model groups
const animatedGroup = new THREE.Group();
const weldedGroup = new THREE.Group();
const boxesGroup = new THREE.Group();
const linesGroup = new THREE.Group();
scene.add(animatedGroup, weldedGroup, boxesGroup, linesGroup);

// Dual cameras (Orthographic Isometric + Perspective)
const perspCam = new THREE.PerspectiveCamera(36, 16 / 10, 0.01, 500);
const orthoCam = new THREE.OrthographicCamera(-3, 3, 2, -2, -50, 500);
let activeCamera = orthoCam;
let controls = null;
let modelCenter = new THREE.Vector3(0, 1.5, 0);
let modelRadius = 2.0;
let camAzDeg = 45;
let camElDeg = 35.264;
let camDist = 6.0;
let orthoHalfHeight = 2.4;
let syncingFromControls = false;

let animatedItems = []; // [{ mesh, startT, endT }]

function disposeGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.geometry?.dispose();
    if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
    else child.material?.dispose();
  }
}

function attachControls() {
  syncingFromControls = true;
  if (controls) controls.dispose();
  controls = new OrbitControls(activeCamera, renderer.domElement);
  controls.enableDamping = false;
  controls.target.copy(modelCenter);
  controls.addEventListener('change', () => {
    if (syncingFromControls) return;
    const offset = activeCamera.position.clone().sub(controls.target);
    const r = offset.length();
    if (r > 1e-4) {
      camDist = r;
      const el = Math.asin(Math.max(-0.999, Math.min(0.999, offset.y / r))) * 180 / Math.PI;
      let az = Math.atan2(offset.x, offset.z) * 180 / Math.PI;
      if (az < 0) az += 360;
      camAzDeg = az;
      camElDeg = el;
      $('cam-az').value = String(Math.round(az));
      $('cam-az-val').textContent = Math.round(az) + '°';
      $('cam-el').value = String(Math.round(el));
      $('cam-el-val').textContent = Math.round(el) + '°';
    }
  });
  controls.update();
  syncingFromControls = false;
}

function updateOrthoFrustum(aspect) {
  const halfH = orthoHalfHeight;
  const halfW = halfH * aspect;
  orthoCam.left = -halfW;
  orthoCam.right = halfW;
  orthoCam.top = halfH;
  orthoCam.bottom = -halfH;
  orthoCam.updateProjectionMatrix();
}

function positionCameraFromAngles() {
  syncingFromControls = true;
  const az = (camAzDeg * Math.PI) / 180;
  const el = (camElDeg * Math.PI) / 180;
  const dist = Math.max(0.5, camDist);
  const pos = new THREE.Vector3(
    modelCenter.x + dist * Math.cos(el) * Math.sin(az),
    modelCenter.y + dist * Math.sin(el),
    modelCenter.z + dist * Math.cos(el) * Math.cos(az)
  );
  perspCam.position.copy(pos);
  orthoCam.position.copy(pos);
  perspCam.lookAt(modelCenter);
  orthoCam.lookAt(modelCenter);
  if (controls) {
    controls.target.copy(modelCenter);
    controls.update();
  }
  syncingFromControls = false;
}

function setProjection(mode) {
  projection = mode;
  $('proj-iso').classList.toggle('active', mode === 'iso');
  $('proj-persp').classList.toggle('active', mode === 'persp');
  $('fov-wrap').hidden = mode !== 'persp';
  activeCamera = mode === 'iso' ? orthoCam : perspCam;
  const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
  if (mode === 'iso') updateOrthoFrustum(w / h);
  else {
    perspCam.aspect = w / h;
    perspCam.fov = Number($('cam-fov').value) || 36;
    perspCam.updateProjectionMatrix();
  }
  positionCameraFromAngles();
  attachControls();
}

function applyViewPreset(preset) {
  const map = {
    'iso-ne': { az: 45, el: 35.264, proj: 'iso' },
    'iso-nw': { az: 135, el: 35.264, proj: 'iso' },
    'iso-se': { az: 315, el: 35.264, proj: 'iso' },
    'iso-sw': { az: 225, el: 35.264, proj: 'iso' },
    front:    { az: 0, el: 0, proj: 'iso' },
    right:    { az: 90, el: 0, proj: 'iso' },
    top:      { az: 0, el: 89, proj: 'iso' },
    hero:     { az: 38, el: 22, proj: 'persp' },
  };
  const cfg = map[preset];
  if (!cfg) return;
  camAzDeg = cfg.az;
  camElDeg = cfg.el;
  $('cam-az').value = String(Math.round(camAzDeg));
  $('cam-az-val').textContent = Math.round(camAzDeg) + '°';
  $('cam-el').value = String(Math.round(camElDeg));
  $('cam-el-val').textContent = Math.round(camElDeg) + '°';
  setProjection(cfg.proj);
  fitModel();
}

function fitModel() {
  const box = new THREE.Box3();
  for (const g of [weldedGroup, animatedGroup, linesGroup]) {
    if (g.children.length) box.union(new THREE.Box3().setFromObject(g));
  }
  if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 1.5, 0), new THREE.Vector3(1.5, 3, 1.5));
  const sphere = new THREE.Sphere();
  box.getBoundingSphere(sphere);
  modelCenter.copy(sphere.center);
  modelRadius = Math.max(0.4, sphere.radius);
  const fovRad = ((Number($('cam-fov').value) || 36) * Math.PI) / 180;
  camDist = (modelRadius / Math.sin(fovRad / 2)) * 1.18;
  orthoHalfHeight = modelRadius * 1.22;
  orthoCam.zoom = 1;
  const w = Math.max(1, host.clientWidth), h = Math.max(1, host.clientHeight);
  updateOrthoFrustum(w / h);
  perspCam.aspect = w / h;
  perspCam.updateProjectionMatrix();
  positionCameraFromAngles();
}

function materialProps() {
  const finish = $('finish-style').value;
  if (finish === 'clay') return { roughness: 0.86, metalness: 0.02 };
  if (finish === 'gloss') return { roughness: 0.14, metalness: 0.08 };
  if (finish === 'metal') return { roughness: 0.28, metalness: 0.78 };
  return { roughness: 0.44, metalness: 0.08 }; // satin
}

function colorForValency(v) {
  if (v === 4) return new THREE.Color($('col-v4').value);
  if (v === 2) return new THREE.Color($('col-v2').value);
  return new THREE.Color($('col-v3').value);
}

function transformCellPoint(p, cell, data) {
  const [rx, ry, rz] = rotateByQuaternion(p, cell.quaternion);
  const s = data.size;
  return [
    (rx + cell.x + 0.5 - data.nx / 2) * s,
    (ry + cell.y + 0.5) * s,
    (rz + cell.z + 0.5 - data.nz / 2) * s,
  ];
}

function applyBackgroundStyle() {
  const transparent = $('bg-transparent').checked;
  if (transparent) {
    scene.background = null;
    renderer.setClearColor(0x000000, 0);
  } else {
    const col = new THREE.Color($('bg-color').value);
    scene.background = col;
    renderer.setClearColor(col, 1);
  }
  floorGrid.visible = $('show-grid').checked;
  boxesGroup.visible = $('show-boxes').checked;
  linesGroup.visible = $('show-lines').checked;
  shadowPlane.visible = $('show-shadow').checked;
  updateCaptionOverlay();
}

function updateCaptionOverlay() {
  const el = $('caption-preview');
  const show = $('show-caption').checked && activeEntry;
  el.hidden = !show;
  if (show) {
    const snap = activeEntry.snapshot;
    const label = activeEntry.label ? ` · ${activeEntry.label}` : '';
    el.textContent = `Seed ${activeEntry.seed}${label} · ${snap.nx}×${snap.nz}×${snap.ny} · ${snap.cells.length} tiles`;
  }
}

function sortCellsForAnimation(cells, snap) {
  const order = $('anim-order').value;
  const cx = (snap.nx - 1) / 2, cz = (snap.nz - 1) / 2;
  const indexed = cells.map((cell, i) => ({
    cell,
    i,
    radial: Math.hypot(cell.x - cx, cell.z - cz),
  }));
  if (order === 'layers') {
    indexed.sort((a, b) => a.cell.y - b.cell.y || a.radial - b.radial);
  } else if (order === 'radial') {
    indexed.sort((a, b) => (a.radial + a.cell.y * 0.65) - (b.radial + b.cell.y * 0.65));
  } else {
    // bottom-up: y primary, then center-to-outer
    indexed.sort((a, b) => a.cell.y - b.cell.y || a.radial - b.radial || a.cell.x - b.cell.x);
  }
  return indexed.map(item => item.cell);
}

function buildActiveSeedGeometry(shouldFit = false) {
  disposeGroup(animatedGroup);
  disposeGroup(weldedGroup);
  disposeGroup(boxesGroup);
  disposeGroup(linesGroup);
  animatedItems = [];

  if (!activeEntry?.snapshot?.cells?.length) {
    $('status').textContent = 'No saved WFC assemblies found. Save seeds in tab 07 · Seed compare (or generate one in tab 04 · WFC).';
    return;
  }

  const snap = activeEntry.snapshot;
  const sizeM = snap.size || 0.5;
  const voxelMm = Math.round(sizeM * 1000);
  const invS = 1 / sizeM;
  const geomStyle = $('geom-style').value; // 'subd' | 'ortho' | 'lines'
  const colorMode = $('color-mode').value; // 'single' | 'valency' | 'height'
  const finish = materialProps();
  const singleCol = new THREE.Color($('model-color').value);
  const botCol = new THREE.Color($('col-bot').value);
  const topCol = new THREE.Color($('col-top').value);
  const maxHeightM = Math.max(sizeM, snap.ny * sizeM);
  const tp = getTileDesignParams();
  const modMap = new Map(snap.modules.map(m => [m.id, m]));

  // Ordered cells for smooth assembly animation
  const orderedCells = sortCellsForAnimation(snap.cells, snap);
  const totalCells = orderedCells.length;
  const orderMode = $('anim-order').value;

  // Build per-cell animated pieces (for smooth 0% -> 99% growth animation)
  const tileGeoCache = new Map();
  const allWorldLines = [];
  const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(sizeM, sizeM, sizeM));
  const boxMat = new THREE.LineBasicMaterial({ color: 0x7a8ca3, transparent: true, opacity: 0.35 });

  orderedCells.forEach((cell, idx) => {
    const id = cell.module || cell.key;
    const mod = modMap.get(id);
    if (!mod?.geometry?.lines?.length) return;

    const pos = new THREE.Vector3(
      (cell.x + 0.5 - snap.nx / 2) * sizeM,
      (cell.y + 0.5) * sizeM,
      (cell.z + 0.5 - snap.nz / 2) * sizeM
    );
    const quat = new THREE.Quaternion().fromArray(cell.quaternion || [0, 0, 0, 1]);

    // Voxel wireframe box (optional)
    const box = new THREE.LineSegments(boxEdges.clone(), boxMat.clone());
    box.position.copy(pos);
    boxesGroup.add(box);

    // Centrelines (optional overlay & welded input)
    for (const l of mod.geometry.lines) {
      allWorldLines.push({
        a: transformCellPoint(l.a, cell, snap),
        b: transformCellPoint(l.b, cell, snap),
        valency: mod.valency || 3,
      });
    }

    // Build canonical cell geometry for animated growth
    if (!tileGeoCache.has(id)) {
      const unitLinesM = mod.geometry.lines.map(l => ({
        a: [l.a[0] * sizeM, l.a[1] * sizeM, l.a[2] * sizeM],
        b: [l.b[0] * sizeM, l.b[1] * sizeM, l.b[2] * sizeM],
      }));
      if (geomStyle === 'lines') {
        const pts = [];
        for (const l of unitLinesM) pts.push(...l.a, ...l.b);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        tileGeoCache.set(id, { geo: g, isLine: true });
      } else {
        const subdLevel = geomStyle === 'subd' ? 1 : 0;
        const hubMm = Math.min(tp.orthoHub, voxelMm * 0.082);
        const portMm = Math.min(tp.orthoPort, hubMm * 0.92);
        const mp = generateOrthogonalTile(unitLinesM, {
          hubSize: hubMm,
          portSize: portMm,
          segments: 1,
          caps: tp.orthoCaps,
          faceFlush: tp.orthoFlush,
          subdLevel,
          unitScale: 0.001,
        });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(mp.positions, 3));
        g.setIndex(mp.indices);
        g.computeVertexNormals();
        tileGeoCache.set(id, { geo: g, isLine: false });
      }
    }

    const cached = tileGeoCache.get(id);
    const val = mod.valency || 3;
    let cellCol = singleCol;
    if (colorMode === 'valency') cellCol = colorForValency(val);
    else if (colorMode === 'height') {
      const t = Math.max(0, Math.min(1, pos.y / maxHeightM));
      cellCol = botCol.clone().lerp(topCol, t);
    }

    let obj;
    if (cached.isLine) {
      obj = new THREE.LineSegments(cached.geo.clone(), new THREE.LineBasicMaterial({ color: cellCol }));
    } else {
      const mat = new THREE.MeshStandardMaterial({
        color: cellCol,
        roughness: finish.roughness,
        metalness: finish.metalness,
        flatShading: geomStyle === 'ortho',
        side: THREE.DoubleSide,
      });
      obj = new THREE.Mesh(cached.geo.clone(), mat);
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
    obj.position.copy(pos);
    obj.quaternion.copy(quat);
    animatedGroup.add(obj);

    let startT, endT;
    if (orderMode === 'layers') {
      const yFrac = snap.ny > 1 ? cell.y / snap.ny : 0;
      startT = yFrac * 0.82;
      endT = Math.min(1, startT + 0.2);
    } else {
      startT = totalCells > 1 ? (idx / totalCells) * 0.82 : 0;
      endT = Math.min(1, startT + 0.18);
    }
    animatedItems.push({ obj, startT, endT });
  });

  boxEdges.dispose();
  boxMat.dispose();
  for (const c of tileGeoCache.values()) c.geo.dispose();

  // Centrelines overlay
  if (allWorldLines.length) {
    const pts = [];
    for (const l of allWorldLines) pts.push(...l.a, ...l.b);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    linesGroup.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x0f766e, transparent: true, opacity: 0.75 })));
  }

  // Build seamless welded SubD mesh for the 100% completed state (zero seams!)
  if (geomStyle === 'subd' && allWorldLines.length) {
    const hubMm = Math.min(tp.orthoHub, voxelMm * 0.082);
    const portMm = Math.min(tp.orthoPort, hubMm * 0.92);
    const mp = tp.generator === 'multipipe'
      ? generateMultiPipe(allWorldLines, {
          nodeSize: Math.min(tp.nodeSize, voxelMm * 0.085),
          strutSize: tp.strutSize,
          endOffset: Math.min(tp.endOffset, 0.85),
          segments: tp.segments,
          kinkAngle: Math.max(tp.kinkAngle, 75),
          cubeFit: tp.cubeFit,
          caps: tp.caps,
          subdLevel: 1,
          unitScale: 0.001,
        })
      : generateOrthogonalTile(allWorldLines, {
          hubSize: hubMm,
          portSize: portMm,
          segments: tp.orthoSegs,
          caps: tp.orthoCaps,
          faceFlush: tp.orthoFlush,
          subdLevel: 1,
          unitScale: 0.001,
        });

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(mp.positions, 3));
    g.setIndex(mp.indices);

    let mat;
    if (colorMode === 'single') {
      mat = new THREE.MeshStandardMaterial({
        color: singleCol,
        roughness: finish.roughness,
        metalness: finish.metalness,
        side: THREE.DoubleSide,
      });
    } else {
      const cols = new Float32Array(mp.verts.length * 3);
      if (colorMode === 'height') {
        for (let i = 0; i < mp.verts.length; i++) {
          const t = Math.max(0, Math.min(1, mp.verts[i][1] / maxHeightM));
          const c = botCol.clone().lerp(topCol, t);
          cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
        }
      } else {
        // Color by nearest cell's valency
        const cellCenters = orderedCells.map(cell => ({
          x: (cell.x + 0.5 - snap.nx / 2) * sizeM,
          y: (cell.y + 0.5) * sizeM,
          z: (cell.z + 0.5 - snap.nz / 2) * sizeM,
          col: colorForValency(modMap.get(cell.module || cell.key)?.valency || 3),
        }));
        for (let i = 0; i < mp.verts.length; i++) {
          const v = mp.verts[i];
          let best = cellCenters[0], bestD = Infinity;
          for (const cc of cellCenters) {
            const d = (v[0] - cc.x) ** 2 + (v[1] - cc.y) ** 2 + (v[2] - cc.z) ** 2;
            if (d < bestD) { bestD = d; best = cc; }
          }
          cols[i * 3] = best.col.r; cols[i * 3 + 1] = best.col.g; cols[i * 3 + 2] = best.col.b;
        }
      }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      mat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: finish.roughness,
        metalness: finish.metalness,
        side: THREE.DoubleSide,
      });
    }
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    weldedGroup.add(mesh);
  }

  applyProgressVisuals();
  applyBackgroundStyle();
  if (shouldFit) fitModel();
  $('status').textContent = `Loaded Seed ${activeEntry.seed}${activeEntry.label ? ' · ' + activeEntry.label : ''} (${snap.cells.length} tiles · ${snap.nx}×${snap.nz}×${snap.ny} · ${voxelMm} mm voxels).`;
}

function applyProgressVisuals() {
  const useWeldedComplete = progress >= 0.999 && weldedGroup.children.length > 0;
  weldedGroup.visible = useWeldedComplete;
  animatedGroup.visible = !useWeldedComplete;

  if (!useWeldedComplete) {
    for (const item of animatedItems) {
      const span = Math.max(0.01, item.endT - item.startT);
      const u = Math.max(0, Math.min(1, (progress - item.startT) / span));
      if (u <= 0.001) {
        item.obj.visible = false;
      } else {
        item.obj.visible = true;
        // Smooth cubic ease-out pop-in
        const s = 1 - Math.pow(1 - u, 3);
        item.obj.scale.setScalar(s);
      }
    }
  }

  $('progress').value = String(Math.round(progress * 1000) / 10);
  $('progress-label').textContent = Math.round(progress * 100) + '%';
}

// High-res PNG rendering helper (works at up to 4K + optional transparent alpha!)
function renderToPngBlob(width, height) {
  const transparent = $('bg-transparent').checked;
  const prevW = host.clientWidth || 800;
  const prevH = host.clientHeight || 600;
  const prevDpr = renderer.getPixelRatio();

  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  const aspect = width / height;
  if (projection === 'iso') updateOrthoFrustum(aspect);
  else {
    perspCam.aspect = aspect;
    perspCam.updateProjectionMatrix();
  }
  applyBackgroundStyle();
  renderer.render(scene, activeCamera);

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!transparent) {
    ctx.fillStyle = $('bg-color').value;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(renderer.domElement, 0, 0, width, height);

  if ($('show-caption').checked && activeEntry) {
    const pad = Math.round(height * 0.025);
    const fontSize = Math.max(18, Math.round(height * 0.022));
    ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
    const snap = activeEntry.snapshot;
    const text = `Seed ${activeEntry.seed}${activeEntry.label ? ' · ' + activeEntry.label : ''} · ${snap.nx}×${snap.nz}×${snap.ny} · ${snap.cells.length} tiles`;
    const metrics = ctx.measureText(text);
    const boxW = metrics.width + pad * 1.4;
    const boxH = fontSize * 1.85;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(pad, height - boxH - pad, boxW, boxH, 8);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pad + pad * 0.7, height - pad - boxH / 2);
  }

  // Restore viewport size
  renderer.setPixelRatio(prevDpr);
  renderer.setSize(prevW, prevH, false);
  if (projection === 'iso') updateOrthoFrustum(prevW / prevH);
  else {
    perspCam.aspect = prevW / prevH;
    perspCam.updateProjectionMatrix();
  }

  return new Promise(resolve => out.toBlob(resolve, 'image/png'));
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Video recording setup (MediaRecorder on fixed-res composite canvas)
function pickBestVideoMime() {
  const candidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E', ext: 'mp4' },
    { mime: 'video/mp4', ext: 'mp4' },
    { mime: 'video/webm;codecs=vp9', ext: 'webm' },
    { mime: 'video/webm;codecs=vp8', ext: 'webm' },
    { mime: 'video/webm', ext: 'webm' },
  ];
  for (const c of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mime)) return c;
  }
  return { mime: 'video/webm', ext: 'webm' };
}

function startVideoRecording(mode) {
  const list = getAllAvailableEntries();
  if (!list.length) {
    $('status').textContent = 'No WFC assemblies available to record. Save seeds in tab 07 · Seed compare first.';
    return;
  }
  if (typeof MediaRecorder === 'undefined') {
    $('status').textContent = 'Video recording is not supported in this browser.';
    return;
  }

  recordMode = mode;
  reelIndex = 0;
  if (mode === 'all') {
    selectEntryByIndex(0, true);
  }

  const [vidW, vidH] = $('vid-res').value.split('x').map(Number);
  recordCanvas = document.createElement('canvas');
  recordCanvas.width = vidW;
  recordCanvas.height = vidH;
  recordCtx = recordCanvas.getContext('2d');

  const chosen = pickBestVideoMime();
  recordMime = chosen.mime;
  recordFilename = mode === 'all'
    ? `wfc-all-saved-seeds-reel.${chosen.ext}`
    : `wfc-assembly-seed-${activeEntry.seed}.${chosen.ext}`;
  recordChunks = [];

  const stream = recordCanvas.captureStream(30);
  try {
    recorder = new MediaRecorder(stream, { mimeType: recordMime, videoBitsPerSecond: 10_000_000 });
  } catch {
    recorder = new MediaRecorder(stream);
  }
  recorder.ondataavailable = ev => { if (ev.data && ev.data.size > 0) recordChunks.push(ev.data); };
  recorder.onstop = () => {
    const blob = new Blob(recordChunks, { type: recordMime });
    downloadBlob(blob, recordFilename);
    $('status').textContent = `Saved video ${recordFilename} (${(blob.size / (1024 * 1024)).toFixed(2)} MB).`;
    recording = false;
    playing = false;
    $('rec-badge').hidden = true;
    $('rec-stop').hidden = true;
    $('rec-one').disabled = false;
    $('rec-all').disabled = false;
    $('play-btn').disabled = false;
    $('pause-btn').disabled = true;
    // Restore live viewport sizing
    handleResize(true);
  };

  recording = true;
  playing = true;
  progress = 0;
  phase = 'build';
  phaseTime = 0;
  recElapsed = 0;
  applyProgressVisuals();

  $('rec-badge').hidden = false;
  $('rec-stop').hidden = false;
  $('rec-one').disabled = true;
  $('rec-all').disabled = true;
  $('play-btn').disabled = true;
  $('pause-btn').disabled = true;
  $('status').textContent = mode === 'all'
    ? `Recording reel of ${list.length} saved WFC assemblies (${vidW}×${vidH})…`
    : `Recording Seed ${activeEntry.seed} assembly (${vidW}×${vidH})…`;

  recorder.start(250);
}

function stopVideoRecording() {
  if (!recording) return;
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop();
  }
}

function drawVideoFrame() {
  if (!recording || !recordCanvas || !recordCtx) return;
  const w = recordCanvas.width, h = recordCanvas.height;
  const prevW = host.clientWidth || 800, prevH = host.clientHeight || 600;
  const prevDpr = renderer.getPixelRatio();

  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  const aspect = w / h;
  if (projection === 'iso') updateOrthoFrustum(aspect);
  else {
    perspCam.aspect = aspect;
    perspCam.updateProjectionMatrix();
  }
  const prevBg = scene.background;
  const bgHex = $('bg-color').value;
  scene.background = new THREE.Color(bgHex);
  renderer.setClearColor(new THREE.Color(bgHex), 1);
  renderer.render(scene, activeCamera);

  recordCtx.fillStyle = bgHex;
  recordCtx.fillRect(0, 0, w, h);
  recordCtx.drawImage(renderer.domElement, 0, 0, w, h);

  if ($('show-caption').checked && activeEntry) {
    const pad = Math.round(h * 0.026);
    const fontSize = Math.max(18, Math.round(h * 0.024));
    recordCtx.font = `600 ${fontSize}px system-ui, sans-serif`;
    const snap = activeEntry.snapshot;
    const text = `Seed ${activeEntry.seed}${activeEntry.label ? ' · ' + activeEntry.label : ''} · ${snap.nx}×${snap.nz}×${snap.ny} · ${snap.cells.length} tiles`;
    const boxW = recordCtx.measureText(text).width + pad * 1.4;
    const boxH = fontSize * 1.85;
    recordCtx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    recordCtx.beginPath();
    recordCtx.roundRect(pad, h - boxH - pad, boxW, boxH, 8);
    recordCtx.fill();
    recordCtx.fillStyle = '#f8fafc';
    recordCtx.textBaseline = 'middle';
    recordCtx.fillText(text, pad + pad * 0.7, h - pad - boxH / 2);
  }

  scene.background = prevBg;
  renderer.setPixelRatio(prevDpr);
  renderer.setSize(prevW, prevH, false);
  if (projection === 'iso') updateOrthoFrustum(prevW / prevH);
  else {
    perspCam.aspect = prevW / prevH;
    perspCam.updateProjectionMatrix();
  }
}

function quickSig(snap) {
  return (snap?.cells || []).map(c => `${c.x},${c.y},${c.z}:${c.module || c.key}:${c.turn || 0}`).sort().join('|');
}

// Seed list management
function getAllAvailableEntries() {
  const list = [...savedSeeds];
  const seen = new Set(list.map(e => quickSig(e.snapshot)));
  const extras = Array.isArray(liveBatchOutcomes) && liveBatchOutcomes.length
    ? liveBatchOutcomes
    : (fallbackOutcome ? [fallbackOutcome] : []);
  extras.forEach((out, idx) => {
    if (!out || out.status !== 'solved' || !out.cells?.length) return;
    const sig = quickSig(out);
    if (seen.has(sig)) return;
    seen.add(sig);
    list.push({
      id: `live-var-${idx + 1}-${out.seed ?? idx}`,
      seed: out.seed ?? `var-${idx + 1}`,
      label: `Current Var ${String(out.variationIndex || idx + 1).padStart(2, '0')}`,
      finalist: false,
      snapshot: out,
    });
  });
  return list;
}

function populateSeedSelect(keepId = null) {
  const list = getAllAvailableEntries();
  const sel = $('seed-select');
  const prev = keepId || sel.value;
  sel.replaceChildren();
  if (!list.length) {
    sel.add(new Option('No saved seeds yet', ''));
    activeEntry = null;
    buildActiveSeedGeometry(true);
    return;
  }
  list.forEach((e, idx) => {
    const tag = `${e.finalist ? '★ ' : ''}Seed ${e.seed}${e.label ? ' · ' + e.label : ''} (${e.snapshot.cells.length} tiles)`;
    sel.add(new Option(tag, e.id));
  });
  const chosenIdx = Math.max(0, list.findIndex(e => e.id === prev));
  selectEntryByIndex(chosenIdx, true);
}

function selectEntryByIndex(idx, shouldFit = true) {
  const list = getAllAvailableEntries();
  if (!list[idx]) return;
  activeEntry = list[idx];
  $('seed-select').value = activeEntry.id;
  buildActiveSeedGeometry(shouldFit);
}

async function reloadSavedSeeds() {
  const raw = await readSavedSeedsFromDb();
  savedSeeds = raw
    .filter(e => e?.snapshot?.cells?.length)
    .sort((a, b) => (b.finalist ? 1 : 0) - (a.finalist ? 1 : 0) || (b.savedAt || '').localeCompare(a.savedAt || ''));
  populateSeedSelect(activeEntry?.id);
}

// Bind UI controls
$('seed-select').onchange = () => {
  const list = getAllAvailableEntries();
  const idx = list.findIndex(e => e.id === $('seed-select').value);
  if (idx >= 0) selectEntryByIndex(idx, true);
};
$('refresh-seeds').onclick = reloadSavedSeeds;
$('open-in-wfc')?.addEventListener('click', () => {
  if (!activeEntry?.snapshot?.cells?.length) {
    $('status').textContent = 'Select a saved or generated model first.';
    return;
  }
  parent.postMessage({ type: 'seamform:open-seed-in-wfc', output: activeEntry.snapshot }, location.origin);
});
$('proj-iso').onclick = () => setProjection('iso');
$('proj-persp').onclick = () => setProjection('persp');
$('fit').onclick = fitModel;

document.querySelectorAll('[data-view]').forEach(btn => {
  btn.onclick = () => applyViewPreset(btn.dataset.view);
});

$('cam-az').oninput = () => {
  camAzDeg = Number($('cam-az').value);
  $('cam-az-val').textContent = Math.round(camAzDeg) + '°';
  positionCameraFromAngles();
};
$('cam-el').oninput = () => {
  camElDeg = Number($('cam-el').value);
  $('cam-el-val').textContent = Math.round(camElDeg) + '°';
  positionCameraFromAngles();
};
$('cam-fov').oninput = () => {
  const v = Number($('cam-fov').value);
  $('cam-fov-val').textContent = v + '°';
  perspCam.fov = v;
  perspCam.updateProjectionMatrix();
};

$('color-mode').onchange = () => {
  const m = $('color-mode').value;
  $('color-single-box').hidden = m !== 'single';
  $('color-valency-box').hidden = m !== 'valency';
  $('color-height-box').hidden = m !== 'height';
  buildActiveSeedGeometry(false);
};
for (const id of ['geom-style', 'finish-style', 'model-color', 'col-v4', 'col-v3', 'col-v2', 'col-bot', 'col-top', 'anim-order']) {
  $(id).onchange = () => buildActiveSeedGeometry(false);
  if ($(id).type === 'color') $(id).oninput = () => buildActiveSeedGeometry(false);
}

document.querySelectorAll('[data-model-swatch]').forEach(btn => {
  btn.onclick = () => {
    $('color-mode').value = 'single';
    $('color-single-box').hidden = false;
    $('color-valency-box').hidden = true;
    $('color-height-box').hidden = true;
    $('model-color').value = btn.dataset.modelSwatch;
    buildActiveSeedGeometry(false);
  };
});

document.querySelectorAll('[data-bg-swatch]').forEach(btn => {
  btn.onclick = () => {
    $('bg-transparent').checked = false;
    $('bg-color').value = btn.dataset.bgSwatch;
    applyBackgroundStyle();
  };
});

for (const id of ['bg-color', 'bg-transparent', 'show-grid', 'show-boxes', 'show-lines', 'show-shadow', 'show-caption']) {
  $(id).onchange = applyBackgroundStyle;
  if ($(id).type === 'color') $(id).oninput = applyBackgroundStyle;
}

$('spin-speed').oninput = () => {
  $('spin-val').textContent = $('spin-speed').value + '°/s';
};

$('progress').oninput = () => {
  playing = false;
  $('play-btn').disabled = false;
  $('pause-btn').disabled = true;
  progress = Number($('progress').value) / 100;
  applyProgressVisuals();
};

$('play-btn').onclick = () => {
  if (!activeEntry) return;
  if (progress >= 0.999) { progress = 0; phase = 'build'; phaseTime = 0; }
  playing = true;
  $('play-btn').disabled = true;
  $('pause-btn').disabled = false;
};
$('pause-btn').onclick = () => {
  playing = false;
  $('play-btn').disabled = false;
  $('pause-btn').disabled = true;
};
$('reset-btn').onclick = () => {
  playing = false;
  progress = 0;
  phase = 'build';
  phaseTime = 0;
  $('play-btn').disabled = false;
  $('pause-btn').disabled = true;
  applyProgressVisuals();
};

$('export-png').onclick = async () => {
  if (!activeEntry) { $('status').textContent = 'No WFC assembly loaded.'; return; }
  const [w, h] = $('png-res').value.split('x').map(Number);
  $('status').textContent = `Rendering ${w}×${h} PNG…`;
  const blob = await renderToPngBlob(w, h);
  const name = `wfc-seed-${activeEntry.seed}-${w}x${h}.png`;
  downloadBlob(blob, name);
  $('status').textContent = `Exported ${name}${($('bg-transparent').checked ? ' (transparent)' : '')}.`;
};

$('export-all-png').onclick = async () => {
  const list = getAllAvailableEntries();
  if (!list.length) { $('status').textContent = 'No saved seeds to export.'; return; }
  const [w, h] = $('png-res').value.split('x').map(Number);
  const prevId = activeEntry?.id;
  const prevProg = progress;
  progress = 1;
  for (let i = 0; i < list.length; i++) {
    selectEntryByIndex(i, true);
    applyProgressVisuals();
    $('status').textContent = `Exporting PNG ${i + 1}/${list.length} (Seed ${list[i].seed})…`;
    const blob = await renderToPngBlob(w, h);
    downloadBlob(blob, `wfc-seed-${list[i].seed}-${w}x${h}.png`);
    await new Promise(r => setTimeout(r, 220));
  }
  progress = prevProg;
  populateSeedSelect(prevId);
  $('status').textContent = `Exported ${list.length} high-res PNGs (${w}×${h}).`;
};

$('rec-one').onclick = () => startVideoRecording('one');
$('rec-all').onclick = () => startVideoRecording('all');
$('rec-stop').onclick = stopVideoRecording;

// Resize handling (safe, deduplicated!)
let lastW = 0, lastH = 0;
function handleResize(force = false) {
  const w = host.clientWidth, h = host.clientHeight;
  if (!w || !h || (!force && w === lastW && h === lastH)) return;
  lastW = w; lastH = h;
  renderer.setSize(w, h, false);
  const aspect = w / h;
  updateOrthoFrustum(aspect);
  perspCam.aspect = aspect;
  perspCam.updateProjectionMatrix();
}
new ResizeObserver(() => handleResize(false)).observe(host);

// Main animation loop
function tick(now) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  if (playing && activeEntry) {
    const buildDur = Math.max(0.5, Number($('anim-dur').value) || 4.5);
    const holdDur = Math.max(0, Number($('anim-hold').value) || 1.5);

    if ($('anim-spin').checked) {
      const spinDeg = Number($('spin-speed').value) || 0;
      camAzDeg = (camAzDeg + spinDeg * dt + 360) % 360;
      $('cam-az').value = String(Math.round(camAzDeg));
      $('cam-az-val').textContent = Math.round(camAzDeg) + '°';
      positionCameraFromAngles();
    }

    phaseTime += dt;
    if (phase === 'build') {
      progress = Math.min(1, phaseTime / buildDur);
      applyProgressVisuals();
      if (progress >= 1) {
        phase = 'hold';
        phaseTime = 0;
      }
    } else if (phase === 'hold') {
      if (phaseTime >= holdDur) {
        if (recording && recordMode === 'all') {
          const list = getAllAvailableEntries();
          reelIndex++;
          if (reelIndex < list.length) {
            selectEntryByIndex(reelIndex, true);
            progress = 0;
            phase = 'build';
            phaseTime = 0;
            applyProgressVisuals();
          } else {
            stopVideoRecording();
          }
        } else if (recording) {
          stopVideoRecording();
        } else {
          playing = false;
          $('play-btn').disabled = false;
          $('pause-btn').disabled = true;
        }
      }
    }

    if (recording) {
      recElapsed += dt;
      const list = getAllAvailableEntries();
      $('rec-label').textContent = recordMode === 'all'
        ? `REC ${recElapsed.toFixed(1)}s · Seed ${reelIndex + 1}/${list.length}`
        : `REC ${recElapsed.toFixed(1)}s`;
    }
  }

  controls?.update();
  if (recording) drawVideoFrame();
  renderer.render(scene, activeCamera);
}

// Parent communication
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== parent) return;
  if (event.data?.type === 'seamform:render-studio-input') {
    document.documentElement.dataset.theme = event.data.theme || 'dark';
    if (event.data.output?.status === 'solved' && event.data.output.cells?.length) {
      fallbackOutcome = event.data.output;
    }
    if (Array.isArray(event.data.outcomes) && event.data.outcomes.length) {
      liveBatchOutcomes = event.data.outcomes;
    }
    reloadSavedSeeds();
  }
});

setProjection('iso');
applyBackgroundStyle();
handleResize(true);
requestAnimationFrame(tick);
parent.postMessage({ type: 'seamform:request-render-studio-input' }, location.origin);
