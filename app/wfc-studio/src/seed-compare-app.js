import { buildDesignedAssembly, WORKSHOP_ORTHOGONAL_FINE } from './workshop-tiles.js';
import { WORKSHOP_VIEW_DIRECTION, WORKSHOP_YAW, WORKSHOP_ELEVATION, setWorkshopOrthoFrame } from './workshop-camera.js';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadRhino3dm, buildAssembly3dm, buildMultiPipe3dm, trigger3dmDownload } from './export-3dm.js';

const $ = id => document.getElementById(id);

const DEFAULT_PARAMS = {
  E: 69e9,
  density: 2700,
  radius: 0.02,
  poisson: 0.33,
  support: 'fixed',
  damping: 0.04,
  push: 10,
};

let currentOutcome = null;
let currentBatch = [];
let beamParams = { ...DEFAULT_PARAMS };
let entries = []; // [{ id, seed, label, finalist, savedAt, snapshot, analysis, pending, yaw, pitch }]
let selectedSoloId = null; // when non-null, shows individual seed inspector
let worker = null;
const queue = [];
let busy = false;

// IndexedDB persistence
const dbPromise = new Promise((resolve, reject) => {
  const req = indexedDB.open('seamform-seed-compare-v1', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('seeds', { keyPath: 'id' });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function dbOp(mode, fn) {
  const db = await dbPromise;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('seeds', mode);
    const req = fn(tx.objectStore('seeds'));
    let res;
    req.onsuccess = () => { res = req.result; };
    tx.oncomplete = () => resolve(res);
    tx.onerror = () => reject(tx.error);
  });
}

function serializeEntry(entry) {
  return {
    id: entry.id,
    seed: entry.seed,
    label: entry.label || '',
    finalist: !!entry.finalist,
    savedAt: entry.savedAt,
    snapshot: entry.snapshot,
    analysis: entry.analysis || null,
  };
}

function buildExportPayload() {
  return {
    format: 'seamform-seed-comparison',
    version: 1,
    exportedAt: new Date().toISOString(),
    beamParameters: beamParams,
    seeds: entries.map(serializeEntry),
  };
}

let appFileSyncInFlight = false;
let appFileSyncQueued = false;

async function syncSeedsToAppFile({ showStatus = false } = {}) {
  if (appFileSyncInFlight) {
    appFileSyncQueued = true;
    return false;
  }
  appFileSyncInFlight = true;
  try {
    const res = await fetch('/api/saved-seeds', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildExportPayload()),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const info = await res.json();
    if (showStatus) {
      $('status').textContent = `Saved ${info.count} seed${info.count === 1 ? '' : 's'} to ${info.file} — ready to zip & share.`;
    }
    return true;
  } catch (err) {
    if (showStatus) {
      $('status').textContent = 'Could not save to app JSON: ' + err.message;
    }
    return false;
  } finally {
    appFileSyncInFlight = false;
    if (appFileSyncQueued) {
      appFileSyncQueued = false;
      syncSeedsToAppFile({ showStatus: false });
    }
  }
}

async function fetchAppFileSeeds() {
  try {
    const res = await fetch('/api/saved-seeds', { cache: 'no-store' });
    if (!res.ok) return [];
    const data = await res.json();
    if (data?.beamParameters && typeof data.beamParameters === 'object') {
      beamParams = { ...DEFAULT_PARAMS, ...data.beamParameters };
    }
    return Array.isArray(data?.seeds) ? data.seeds : [];
  } catch {
    return [];
  }
}

async function persistEntry(entry) {
  try {
    await dbOp('readwrite', store => store.put(serializeEntry(entry)));
  } catch (err) {
    console.warn('Could not persist seed entry:', err);
  }
  syncSeedsToAppFile();
}

async function deleteEntryFromDb(id) {
  try {
    await dbOp('readwrite', store => store.delete(id));
  } catch {}
  syncSeedsToAppFile();
}

// Single shared WebGLRenderer copied onto each card's 2D canvas (avoids WebGL context limits!)
const sharedRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
sharedRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const sharedScene = new THREE.Scene();
const sharedCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, .001, 1000);
const COMPARISON_VOXEL = .5;
const scaleToComparison = snapshot => COMPARISON_VOXEL / (snapshot?.size || COMPARISON_VOXEL);

function seedBounds(snapshot) {
  return new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(0, snapshot.ny * COMPARISON_VOXEL / 2, 0),
    new THREE.Vector3(snapshot.nx, snapshot.ny, snapshot.nz).multiplyScalar(COMPARISON_VOXEL));
}

function comparisonSize() {
  const size = new THREE.Vector3(1, 1, 1);
  for (const { snapshot } of entries) {
    if (snapshot?.cells?.length) size.max(new THREE.Vector3(snapshot.nx, snapshot.ny, snapshot.nz));
  }
  return size.multiplyScalar(COMPARISON_VOXEL);
}

function responseNodes(analysis, mode) {
  if (!analysis) return null;
  if (mode === 'rest') return analysis.nodes;
  return (mode === 'gravity' ? analysis.gravityPositions : analysis.wobblePositions || analysis.gravityPositions) || analysis.nodes;
}
sharedScene.add(new THREE.HemisphereLight(0xffffff, 0x566478, 1.65));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
keyLight.position.set(3, 5, 4);
const rimLight = new THREE.DirectionalLight(0xcfe5ff, 0.95);
rimLight.position.set(-4, -2, -3);
sharedScene.add(keyLight, rimLight);
const sharedGrid = new THREE.GridHelper(6, 12, 0x9aa7ba, 0xd4dde8);
const sharedGroup = new THREE.Group();
sharedScene.add(sharedGrid, sharedGroup);

// Cache built SubD geometries per card so orbit dragging is instant (60 fps)
const subdGeoCache = new Map();
const cardAngles = new WeakMap();
const defaultYaw = THREE.MathUtils.degToRad(WORKSHOP_YAW);
const defaultPitch = THREE.MathUtils.degToRad(WORKSHOP_ELEVATION);
function clearSubdCache(entryId = null) {
  for (const [k, val] of [...subdGeoCache.entries()]) {
    if (!entryId || k.startsWith(entryId + '|')) {
      val.geometry?.dispose();
      subdGeoCache.delete(k);
    }
  }
}

function buildCardSubdGeometry(entry, displayMode, previewMode, scale, rangeM) {
  const cacheKey = `${entry.id}|${displayMode}|${previewMode}|${scale}|${rangeM.toFixed(6)}|${entry.analysis ? '1' : '0'}`;
  if (subdGeoCache.has(cacheKey)) return subdGeoCache.get(cacheKey);

  const snap = entry.snapshot;
  const a = entry.analysis;
  const ratio = scaleToComparison(snap);
  const mp = buildDesignedAssembly({ ...snap, size: COMPARISON_VOXEL }, WORKSHOP_ORTHOGONAL_FINE);

  // Build spatial hash over structural nodes for O(1) smooth vertex displacement & heatmap interpolation
  const deformedNodes = responseNodes(a, previewMode);
  const cellStep = Math.max(0.1, (snap.size || 0.5) * 0.55);
  const invStep = 1 / cellStep;
  const buckets = new Map();
  const nodeRecs = [];
  if (a?.nodes?.length && deformedNodes && previewMode !== 'rest') {
    for (let i = 0; i < a.nodes.length; i++) {
      const p = a.nodes[i];
      const d = deformedNodes[i] || p;
      const rec = { p, dx: d[0] - p[0], dy: d[1] - p[1], dz: d[2] - p[2] };
      nodeRecs.push(rec);
      const bx = Math.floor(p[0] * invStep);
      const by = Math.floor(p[1] * invStep);
      const bz = Math.floor(p[2] * invStep);
      const k = `${bx},${by},${bz}`;
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(rec);
    }
  }

  const useHeat = displayMode === 'subd-heat';
  const showMotion = nodeRecs.length > 0;
  const positions = new Float32Array(mp.verts.length * 3);
  const colors = useHeat ? new Float32Array(mp.verts.length * 3) : null;

  for (let vi = 0; vi < mp.verts.length; vi++) {
    // Interpolate native beam displacements before applying the common visual scale.
    let wx = mp.verts[vi][0] / ratio;
    let wy = mp.verts[vi][1] / ratio;
    let wz = mp.verts[vi][2] / ratio;
    let dispMag = 0;

    if (showMotion) {
      const bx = Math.floor(wx * invStep);
      const by = Math.floor(wy * invStep);
      const bz = Math.floor(wz * invStep);
      let wSum = 0, dx = 0, dy = 0, dz = 0;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          for (let oz = -1; oz <= 1; oz++) {
            const list = buckets.get(`${bx + ox},${by + oy},${bz + oz}`);
            if (!list) continue;
            for (const cn of list) {
              const dist2 = (wx - cn.p[0]) ** 2 + (wy - cn.p[1]) ** 2 + (wz - cn.p[2]) ** 2;
              const w = 1 / (dist2 * dist2 + 1e-8);
              wSum += w;
              dx += cn.dx * w;
              dy += cn.dy * w;
              dz += cn.dz * w;
            }
          }
        }
      }
      if (wSum > 0) {
        dx /= wSum; dy /= wSum; dz /= wSum;
        dispMag = Math.hypot(dx, dy, dz);
        wx += scale * dx;
        wy += scale * dy;
        wz += scale * dz;
      }
    }
    if (useHeat) {
      const c = heatColor(dispMag / rangeM);
      colors[vi * 3] = c.r;
      colors[vi * 3 + 1] = c.g;
      colors[vi * 3 + 2] = c.b;
    }

    positions[vi * 3] = wx;
    positions[vi * 3 + 1] = wy;
    positions[vi * 3 + 2] = wz;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (colors) {
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  geometry.setIndex(mp.indices);
  geometry.computeVertexNormals();

  const record = { geometry, hasColors: !!colors };
  subdGeoCache.set(cacheKey, record);
  return record;
}

function disposeGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    if (!child.userData?.cachedGeo) child.geometry?.dispose();
    if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
    else child.material?.dispose();
  }
}

function fmtMm(mm) {
  if (!Number.isFinite(mm)) return '—';
  return mm >= 10 ? mm.toFixed(1) : mm >= 1 ? mm.toFixed(2) : mm.toFixed(3);
}

function heatColor(t) {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped < 0.5) {
    return new THREE.Color('#16a085').lerp(new THREE.Color('#f59e0b'), clamped * 2);
  }
  return new THREE.Color('#f59e0b').lerp(new THREE.Color('#ef4444'), (clamped - 0.5) * 2);
}

function heatCss(t) {
  return '#' + heatColor(t).getHexString();
}

function getSharedRangeMm() {
  const mode = $('preview-mode').value;
  const vals = entries
    .filter(e => e.analysis?.valid)
    .map(e => (mode === 'gravity' ? e.analysis.gravityDeflection : e.analysis.worst) * 1000)
    .filter(v => Number.isFinite(v) && v > 0);
  if (!vals.length) return 10;
  return Math.max(0.001, ...vals);
}

function renderCardCanvas(entry, canvas) {
  if (!canvas) return;
  const cssW = Math.max(200, canvas.clientWidth || 300);
  const cssH = Math.max(160, canvas.clientHeight || 235);
  const dpr = Math.min(devicePixelRatio, 2);
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const dark = document.documentElement.dataset.theme === 'dark';
  sharedScene.background = new THREE.Color(dark ? '#18191e' : '#fff');
  sharedGrid.material.color.set(dark ? 0x3b4454 : 0xc5d0de);
  sharedRenderer.setSize(cssW, cssH, false);

  disposeGroup(sharedGroup);
  sharedGroup.scale.setScalar(scaleToComparison(entry.snapshot));

  const a = entry.analysis;
  const displayMode = $('display-mode')?.value || 'subd-clay';
  const mode = $('preview-mode').value;
  const scale = Math.max(1, Number($('deform-scale').value) || 5);
  const shared = $('shared-scale').checked;
  const localMaxMm = Math.max(
    0.001,
    ((mode === 'gravity' ? a?.gravityDeflection : a?.worst) || 0) * 1000
  );
  const rangeM = (shared ? getSharedRangeMm() : localMaxMm) / 1000;

  if ((displayMode === 'subd-heat' || displayMode === 'subd-clay') && entry.snapshot?.cells?.length) {
    const built = buildCardSubdGeometry(entry, displayMode, mode, scale, rangeM);
    const mat = built.hasColors && displayMode === 'subd-heat'
      ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.06, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.78, metalness: 0.02, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(built.geometry, mat);
    mesh.userData.cachedGeo = true;
    sharedGroup.add(mesh);

    // Subtle undeformed grey ghost lines so movement is immediately readable
    if (displayMode === 'subd-heat' && a?.nodes?.length && a.members?.length) {
      const origPts = [];
      for (const [u, v] of a.members) origPts.push(...a.nodes[u], ...a.nodes[v]);
      const origGeom = new THREE.BufferGeometry();
      origGeom.setAttribute('position', new THREE.Float32BufferAttribute(origPts, 3));
      sharedGroup.add(new THREE.LineSegments(origGeom, new THREE.LineBasicMaterial({ color: dark ? 0x64748b : 0x94a3b8, transparent: true, opacity: 0.42 })));
    }
  } else if (a?.nodes?.length && a.members?.length) {
    const deformedNodes = responseNodes(a, mode);
    const origPts = [];
    const defPts = [];
    const colours = [];
    const scaled = a.nodes.map((p, i) => [
      p[0] + scale * ((deformedNodes[i]?.[0] ?? p[0]) - p[0]),
      p[1] + scale * ((deformedNodes[i]?.[1] ?? p[1]) - p[1]),
      p[2] + scale * ((deformedNodes[i]?.[2] ?? p[2]) - p[2]),
    ]);
    const disps = a.nodes.map((p, i) => Math.hypot(
      (deformedNodes[i]?.[0] ?? p[0]) - p[0],
      (deformedNodes[i]?.[1] ?? p[1]) - p[1],
      (deformedNodes[i]?.[2] ?? p[2]) - p[2]
    ));

    for (const [u, v] of a.members) {
      origPts.push(...a.nodes[u], ...a.nodes[v]);
      defPts.push(...scaled[u], ...scaled[v]);
      const cu = heatColor(disps[u] / rangeM);
      const cv = heatColor(disps[v] / rangeM);
      colours.push(cu.r, cu.g, cu.b, cv.r, cv.g, cv.b);
    }

    const origGeom = new THREE.BufferGeometry();
    origGeom.setAttribute('position', new THREE.Float32BufferAttribute(origPts, 3));
    sharedGroup.add(new THREE.LineSegments(origGeom, new THREE.LineBasicMaterial({ color: dark ? 0x526075 : 0xb2bcc9, transparent: true, opacity: 0.55 })));

    const defGeom = new THREE.BufferGeometry();
    defGeom.setAttribute('position', new THREE.Float32BufferAttribute(defPts, 3));
    defGeom.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    sharedGroup.add(new THREE.LineSegments(defGeom, new THREE.LineBasicMaterial({ vertexColors: true })));
  }

  // Ground support dots
  if (a?.nodes?.length) {
    const dotSize = (entry.snapshot?.size || 0.5) * 0.032;
    const dotGeom = new THREE.SphereGeometry(dotSize, 7, 5);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x16a34a });
    for (const p of a.nodes) {
      if (Math.abs(p[1]) < 1e-6) {
        const dot = new THREE.Mesh(dotGeom.clone(), dotMat.clone());
        dot.position.set(p[0], p[1], p[2]);
        sharedGroup.add(dot);
      }
    }
    dotGeom.dispose();
    dotMat.dispose();
  }

  if (entry.snapshot) {
    const center = seedBounds(entry.snapshot).getCenter(new THREE.Vector3());
    const size = comparisonSize();
    const { yaw = defaultYaw, pitch = defaultPitch } = cardAngles.get(entry) || {};
    const direction = new THREE.Vector3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw));
    sharedCamera.position.copy(center).addScaledVector(direction, size.length() * 2);
    sharedCamera.lookAt(center);
    setWorkshopOrthoFrame(sharedCamera, size, cssW / cssH, direction);
  }

  sharedRenderer.render(sharedScene, sharedCamera);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(sharedRenderer.domElement, 0, 0, canvas.width, canvas.height);
}

// Worker queue management
function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./seed-compare-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = async ({ data }) => {
    if (data.type !== 'result') return;
    const entry = entries.find(e => e.id === data.id);
    if (entry) {
      entry.analysis = data.result;
      entry.pending = false;
      clearSubdCache(entry.id);
      await persistEntry(entry);
    }
    busy = false;
    pumpQueue();
    renderAll();
  };
  worker.onerror = err => {
    busy = false;
    $('status').textContent = 'Analysis error: ' + err.message;
    pumpQueue();
  };
  return worker;
}

function enqueueAnalysis(entry) {
  entry.pending = true;
  if (!queue.includes(entry.id)) queue.push(entry.id);
  pumpQueue();
}

function pumpQueue() {
  if (busy || !queue.length) {
    if (!busy && !queue.length) updateStatusLine();
    return;
  }
  const id = queue.shift();
  const entry = entries.find(e => e.id === id);
  if (!entry) { pumpQueue(); return; }
  busy = true;
  $('status').textContent = `Analysing seed ${entry.seed} under gravity & X/Z wobble (${queue.length} remaining)…`;
  ensureWorker().postMessage({ type: 'analyze', id: entry.id, snapshot: entry.snapshot, parameters: beamParams });
}

function updateStatusLine() {
  const p = beamParams;
  const pSummary = `E ${(p.E / 1e9).toFixed(1)} GPa · ${p.density} kg/m³ · r ${(p.radius * 1000).toFixed(1)} mm · ${p.support} · ${p.push} N push`;
  if (!entries.length) {
    $('status').textContent = `Ready · Beam model: ${pSummary}`;
    $('legend').innerHTML = '';
    return;
  }
  const validCount = entries.filter(e => e.analysis?.valid).length;
  $('status').textContent = `${entries.length} saved seed${entries.length === 1 ? '' : 's'} (${validCount} valid) · ${pSummary}`;

  const rangeMm = getSharedRangeMm();
  $('legend').innerHTML = $('shared-scale').checked
    ? `Shared scale: <span style="color:#16a085">● 0 mm</span> → <span style="color:#f59e0b">● ${fmtMm(rangeMm / 2)} mm</span> → <span style="color:#ef4444">● ${fmtMm(rangeMm)}+ mm</span>`
    : 'Per-card auto-scale: <span style="color:#16a085">● 0</span> → <span style="color:#f59e0b">● 50%</span> → <span style="color:#ef4444">● 100% max</span>';
}

function sortedEntries() {
  const mode = $('sort-by').value;
  const list = [...entries];
  const metric = (e, key) => {
    if (!e.analysis?.valid) return null;
    if (key === 'worst') return e.analysis.worst;
    if (key === 'gravity') return e.analysis.gravityDeflection;
    if (key === 'wobble') return e.analysis.peakWobble;
    if (key === 'mass') return e.analysis.mass;
    return null;
  };
  list.sort((a, b) => {
    if (mode === 'newest') return (b.savedAt || '').localeCompare(a.savedAt || '');
    const [key, dir] = mode.split('-');
    const va = metric(a, key);
    const vb = metric(b, key);
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return dir === 'desc' ? vb - va : va - vb;
  });
  return list;
}

function renderAll() {
  updateStatusLine();
  const hasItems = entries.length > 0;
  $('empty').hidden = hasItems;
  $('summary-wrap').hidden = !hasItems;

  const list = sortedEntries();
  const validByWorst = entries.filter(e => e.analysis?.valid).sort((a, b) => a.analysis.worst - b.analysis.worst);
  const rankMap = new Map(validByWorst.map((e, i) => [e.id, i + 1]));
  const maxWorst = Math.max(0.000001, ...validByWorst.map(e => e.analysis.worst));

  // Render summary table
  const tbody = $('summary-body');
  tbody.replaceChildren();
  for (const e of list) {
    const a = e.analysis;
    const rank = rankMap.get(e.id);
    const tr = document.createElement('tr');
    if (e.id === selectedSoloId) tr.className = 'selected-row';
    tr.title = `Click to inspect Seed ${e.seed} individually`;
    const ratio = a?.valid ? Math.min(1, a.worst / maxWorst) : 1;
    tr.innerHTML =
      `<td><strong>${e.pending ? '…' : rank ? '#' + rank : '—'}</strong>${e.finalist ? ' ★' : ''}</td>` +
      `<td><strong>Seed ${e.seed}</strong>${e.label ? ' · ' + escapeHtml(e.label) : ''}</td>` +
      `<td>${e.snapshot.nx}×${e.snapshot.nz}×${e.snapshot.ny} · ${e.snapshot.cells.length} tiles</td>` +
      `<td>${a?.mass ? a.mass.toFixed(1) + ' kg' : '—'}</td>` +
      `<td>${a?.gravityDeflection != null ? fmtMm(a.gravityDeflection * 1000) + ' mm' : '—'}</td>` +
      `<td>${a?.valid ? fmtMm(a.peakX * 1000) + ' / ' + fmtMm(a.peakZ * 1000) + ' mm' : '—'}</td>` +
      `<td>${a?.valid ? '<strong>' + fmtMm(a.worst * 1000) + ' mm</strong> (' + (a.score * 100).toFixed(2) + '%)' : (e.pending ? 'Analysing…' : 'Outside limit')}</td>` +
      `<td class="bar-cell"><div class="bar-track"><div class="bar-fill" style="width:${a?.valid ? Math.max(6, ratio * 100).toFixed(1) : 100}%;background:${a?.valid ? heatCss(ratio) : '#ef4444'}"></div></div></td>`;
    tr.onclick = () => openSoloInspector(e.id);
    tbody.append(tr);
  }

  // Toggle between Grid Comparison mode and Individual Seed Inspector mode
  const soloEntry = selectedSoloId ? entries.find(e => e.id === selectedSoloId) : null;
  if (selectedSoloId && !soloEntry) selectedSoloId = null;
  const inSolo = !!soloEntry;
  $('cards').hidden = inSolo;
  $('solo-view').hidden = !inSolo;
  if (inSolo) {
    renderSoloInspector(soloEntry, list, rankMap, validByWorst.length);
    return;
  }

  // Render 3D comparison cards
  const container = $('cards');
  container.replaceChildren();
  for (const e of list) {
    const a = e.analysis;
    const rank = rankMap.get(e.id);
    const isBest = rank === 1 && validByWorst.length > 0;
    const isWorst = rank === validByWorst.length && validByWorst.length > 1;

    const card = document.createElement('article');
    card.className = 'card' + (e.finalist ? ' finalist' : isBest ? ' best' : (a && !a.valid && !e.pending ? ' invalid' : ''));

    const badgeClass = e.pending ? 'warn' : !a?.valid ? 'bad' : isBest ? 'good' : isWorst ? 'bad' : 'warn';
    const badgeText = e.pending
      ? 'Analysing…'
      : !a?.valid
        ? 'Outside limit'
        : isBest
          ? '#1 Stiffest'
          : isWorst
            ? `#${rank} Most deformed`
            : `#${rank} of ${validByWorst.length}`;

    card.innerHTML =
      `<div class="card-head">` +
        `<div class="card-title"><strong>${e.finalist ? '★ ' : ''}Seed ${e.seed}</strong><small>${e.snapshot.nx}×${e.snapshot.nz}×${e.snapshot.ny} · ${Math.round(e.snapshot.size * 1000)} mm · ${e.snapshot.cells.length} tiles</small></div>` +
        `<span class="badge ${badgeClass}">${badgeText}</span>` +
      `</div>` +
      `<div class="card-canvas-wrap"><canvas aria-label="3D deformation preview for seed ${e.seed}"></canvas><span class="orbit-hint">Drag to orbit</span></div>` +
      `<div class="card-body">` +
        `<div class="metric-grid">` +
          `<div class="metric"><span>Gravity sag</span><strong>${a?.gravityDeflection != null ? fmtMm(a.gravityDeflection * 1000) + ' mm' : '—'}</strong></div>` +
          `<div class="metric"><span>Wobble peak</span><strong>${a?.valid ? fmtMm(a.peakWobble * 1000) + ' mm' : '—'}</strong></div>` +
          `<div class="metric"><span>Worst movement</span><strong>${a?.valid ? fmtMm(a.worst * 1000) + ' mm (' + (a.score * 100).toFixed(2) + '%)' : '—'}</strong></div>` +
          `<div class="metric"><span>Mass · Supports</span><strong>${a?.mass ? a.mass.toFixed(1) + ' kg · ' + a.supports : '—'}</strong></div>` +
        `</div>` +
        (a && !a.valid && !e.pending ? `<p class="reason">${escapeHtml(a.reason || 'Analysis failed')}</p>` : '') +
        `<input class="note-input" type="text" placeholder="Add a note (e.g. stiff base, wide canopy)…" maxlength="80">` +
        `<div class="card-actions">` +
          `<button data-act="solo" class="primary">Inspect solo</button>` +
          `<button data-act="wfc">Open in WFC</button>` +
          `<button data-act="gravity">Gravity</button>` +
          `<button data-act="tile-design">Tile design</button>` +
          `<button data-act="3dm">.3dm</button>` +
          `<button data-act="remove" class="danger">Remove</button>` +
        `</div>` +
      `</div>`;

    const noteInput = card.querySelector('.note-input');
    noteInput.value = e.label || '';
    noteInput.onchange = () => {
      e.label = noteInput.value.trim();
      persistEntry(e);
      renderAll();
    };

    const canvas = card.querySelector('canvas');
    // Drag-to-orbit on each card using the single shared renderer
    let drag = null;
    canvas.addEventListener('pointerdown', ev => {
      const { yaw = defaultYaw, pitch = defaultPitch } = cardAngles.get(e) || {};
      drag = { x: ev.clientX, y: ev.clientY, yaw, pitch };
      canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener('pointermove', ev => {
      if (!drag) return;
      cardAngles.set(e, { yaw: drag.yaw - (ev.clientX - drag.x) * .01,
        pitch: Math.max(-1.2, Math.min(1.4, drag.pitch + (ev.clientY - drag.y) * .01)) });
      renderCardCanvas(e, canvas);
    });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('pointercancel', () => { drag = null; });

    card.querySelector('[data-act="solo"]').onclick = () => openSoloInspector(e.id);
    card.querySelector('[data-act="wfc"]').onclick = () => {
      parent.postMessage({ type: 'seamform:open-seed-in-wfc', output: e.snapshot }, location.origin);
    };

    card.querySelector('[data-act="gravity"]').onclick = () => {
      parent.postMessage({ type: 'seamform:open-seed-in-gravity', output: e.snapshot }, location.origin);
    };
    card.querySelector('[data-act="tile-design"]').onclick = () => {
      parent.postMessage({ type: 'seamform:open-seed-in-tile-design', output: e.snapshot }, location.origin);
    };
    card.querySelector('[data-act="3dm"]').onclick = async ev => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        const rhino = await loadRhino3dm();
        const dm = $('display-mode')?.value || 'subd-clay';
        if (dm === 'lines') {
          const { bytes, lineCount } = buildAssembly3dm(rhino, e.snapshot, { includeLines: true, includeSolids: false });
          trigger3dmDownload(bytes, `wfc-seed-${e.seed}.3dm`);
          $('status').textContent = `Exported Rhino .3dm for seed ${e.seed} (${lineCount} centrelines).`;
        } else {
          const mp = buildDesignedAssembly(e.snapshot, WORKSHOP_ORTHOGONAL_FINE);
          const { bytes, meshCount, lineCount } = buildMultiPipe3dm(rhino, [{
            name: `WFC SubD modules (Seed ${e.seed})`,
            layer: 'SubD_Modules',
            verts: mp.verts,
            faces: mp.faces,
            lines: mp.allLines,
          }], { includeLines: true });
          trigger3dmDownload(bytes, `wfc-subd-module-seed-${e.seed}.3dm`);
          $('status').textContent = `Exported SubD module Rhino .3dm for seed ${e.seed} (${meshCount} quad mesh + ${lineCount} centrelines).`;
        }
      } catch (err) {
        $('status').textContent = '3DM export failed: ' + err.message;
      } finally {
        btn.disabled = false;
      }
    };
    card.querySelector('[data-act="remove"]').onclick = async () => {
      entries = entries.filter(item => item.id !== e.id);
      clearSubdCache(e.id);
      await deleteEntryFromDb(e.id);
      renderAll();
    };

    container.append(card);
    // Render after DOM attachment so clientWidth/Height are accurate
    requestAnimationFrame(() => renderCardCanvas(e, canvas));
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// ============================================================================
// Individual Seed Inspector (full interactive OrbitControls via shared WebGL)
// ============================================================================
const soloCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, .001, 1000);
const soloCanvas = $('solo-canvas');
const soloControls = new OrbitControls(soloCamera, soloCanvas);
soloControls.enableDamping = false;
let soloEntryRef = null;
let soloBounds = null;

function openSoloInspector(id) {
  selectedSoloId = id;
  soloBounds = null;
  renderAll();
}

function fitSoloCamera() {
  if (!soloBounds || soloBounds.isEmpty()) return;
  const center = soloBounds.getCenter(new THREE.Vector3());
  const size = soloBounds.getSize(new THREE.Vector3());
  soloControls.target.copy(center);
  soloCamera.position.copy(center).addScaledVector(WORKSHOP_VIEW_DIRECTION, size.length() * 2);
  soloCamera.zoom = 1;
  setWorkshopOrthoFrame(soloCamera, size, Math.max(1, soloCanvas.clientWidth) / Math.max(1, soloCanvas.clientHeight));
  soloControls.update();
  drawSoloCanvas();
}

function drawSoloCanvas() {
  const entry = soloEntryRef;
  if (!entry || $('solo-view').hidden) return;
  const cssW = Math.max(300, soloCanvas.clientWidth || 640);
  const cssH = Math.max(300, soloCanvas.clientHeight || 460);
  const dpr = Math.min(devicePixelRatio, 2);
  const tw = Math.round(cssW * dpr), th = Math.round(cssH * dpr);
  if (soloCanvas.width !== tw || soloCanvas.height !== th) {
    soloCanvas.width = tw;
    soloCanvas.height = th;
  }

  const dark = document.documentElement.dataset.theme === 'dark';
  sharedScene.background = new THREE.Color(dark ? '#18191e' : '#fff');
  sharedGrid.material.color.set(dark ? 0x3b4454 : 0xc5d0de);
  sharedRenderer.setSize(cssW, cssH, false);
  setWorkshopOrthoFrame(soloCamera, seedBounds(entry.snapshot).getSize(new THREE.Vector3()), cssW / cssH);

  disposeGroup(sharedGroup);
  sharedGroup.scale.setScalar(scaleToComparison(entry.snapshot));

  const a = entry.analysis;
  const displayMode = $('display-mode')?.value || 'subd-clay';
  const mode = $('preview-mode').value;
  const scale = Math.max(1, Number($('deform-scale').value) || 5);
  const shared = $('shared-scale').checked;
  const localMaxMm = Math.max(0.001, ((mode === 'gravity' ? a?.gravityDeflection : a?.worst) || 0) * 1000);
  const rangeM = (shared ? getSharedRangeMm() : localMaxMm) / 1000;

  const bounds = seedBounds(entry.snapshot);
  if ((displayMode === 'subd-heat' || displayMode === 'subd-clay') && entry.snapshot?.cells?.length) {
    const built = buildCardSubdGeometry(entry, displayMode, mode, scale, rangeM);
    const mat = built.hasColors && displayMode === 'subd-heat'
      ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.48, metalness: 0.06, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.78, metalness: 0.02, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(built.geometry, mat);
    mesh.userData.cachedGeo = true;
    sharedGroup.add(mesh);
    if (displayMode === 'subd-heat' && a?.nodes?.length && a.members?.length) {
      const origPts = [];
      for (const [u, v] of a.members) origPts.push(...a.nodes[u], ...a.nodes[v]);
      const origGeom = new THREE.BufferGeometry();
      origGeom.setAttribute('position', new THREE.Float32BufferAttribute(origPts, 3));
      sharedGroup.add(new THREE.LineSegments(origGeom, new THREE.LineBasicMaterial({ color: dark ? 0x64748b : 0x94a3b8, transparent: true, opacity: 0.42 })));
    }
  } else if (a?.nodes?.length && a.members?.length) {
    const deformedNodes = responseNodes(a, mode);
    const origPts = [], defPts = [], colours = [];
    const scaled = a.nodes.map((p, i) => [
      p[0] + scale * ((deformedNodes[i]?.[0] ?? p[0]) - p[0]),
      p[1] + scale * ((deformedNodes[i]?.[1] ?? p[1]) - p[1]),
      p[2] + scale * ((deformedNodes[i]?.[2] ?? p[2]) - p[2]),
    ]);
    const disps = a.nodes.map((p, i) => Math.hypot(
      (deformedNodes[i]?.[0] ?? p[0]) - p[0],
      (deformedNodes[i]?.[1] ?? p[1]) - p[1],
      (deformedNodes[i]?.[2] ?? p[2]) - p[2]
    ));
    for (const [u, v] of a.members) {
      origPts.push(...a.nodes[u], ...a.nodes[v]);
      defPts.push(...scaled[u], ...scaled[v]);
      const cu = heatColor(disps[u] / rangeM), cv = heatColor(disps[v] / rangeM);
      colours.push(cu.r, cu.g, cu.b, cv.r, cv.g, cv.b);
    }
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', new THREE.Float32BufferAttribute(origPts, 3));
    sharedGroup.add(new THREE.LineSegments(og, new THREE.LineBasicMaterial({ color: dark ? 0x526075 : 0xb2bcc9, transparent: true, opacity: 0.55 })));
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(defPts, 3));
    dg.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
    sharedGroup.add(new THREE.LineSegments(dg, new THREE.LineBasicMaterial({ vertexColors: true })));
  }

  if ($('solo-boxes').checked && entry.snapshot?.cells?.length) {
    const s = entry.snapshot.size || 0.5;
    const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(s, s, s));
    const boxMat = new THREE.LineBasicMaterial({ color: 0x7a8ca3, transparent: true, opacity: 0.35 });
    for (const cell of entry.snapshot.cells) {
      const b = new THREE.LineSegments(boxEdges.clone(), boxMat.clone());
      b.position.set((cell.x + 0.5 - entry.snapshot.nx / 2) * s, (cell.y + 0.5) * s, (cell.z + 0.5 - entry.snapshot.nz / 2) * s);
      sharedGroup.add(b);
    }
    boxEdges.dispose();
    boxMat.dispose();
  }

  if ($('solo-supports').checked && a?.nodes?.length) {
    const dotSize = (entry.snapshot?.size || 0.5) * 0.032;
    const dotGeom = new THREE.SphereGeometry(dotSize, 8, 6);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x16a34a });
    for (const p of a.nodes) {
      if (Math.abs(p[1]) < 1e-6) {
        const dot = new THREE.Mesh(dotGeom.clone(), dotMat.clone());
        dot.position.set(p[0], p[1], p[2]);
        sharedGroup.add(dot);
      }
    }
    dotGeom.dispose();
    dotMat.dispose();
  }

  const needFit = !soloBounds && bounds && !bounds.isEmpty();
  if (bounds && !bounds.isEmpty()) soloBounds = bounds;
  if (needFit) {
    fitSoloCamera();
    return;
  }

  sharedRenderer.render(sharedScene, soloCamera);
  const ctx = soloCanvas.getContext('2d');
  ctx.clearRect(0, 0, soloCanvas.width, soloCanvas.height);
  ctx.drawImage(sharedRenderer.domElement, 0, 0, soloCanvas.width, soloCanvas.height);
}

soloControls.addEventListener('change', drawSoloCanvas);
new ResizeObserver(() => { if (soloEntryRef && !$('solo-view').hidden) drawSoloCanvas(); }).observe(soloCanvas);

function renderSoloInspector(entry, sortedList, rankMap, validTotal) {
  soloEntryRef = entry;
  const a = entry.analysis;
  const rank = rankMap.get(entry.id);
  const idx = sortedList.findIndex(item => item.id === entry.id);

  // Populate seed dropdown
  const sel = $('solo-select');
  sel.replaceChildren();
  sortedList.forEach(item => {
    const r = rankMap.get(item.id);
    const tag = `${r ? '#' + r + ' · ' : ''}${item.finalist ? '★ ' : ''}Seed ${item.seed}${item.analysis?.valid ? ' (' + fmtMm(item.analysis.worst * 1000) + ' mm)' : ''}`;
    sel.add(new Option(tag, item.id));
  });
  sel.value = entry.id;
  sel.onchange = () => openSoloInspector(sel.value);

  $('solo-prev').disabled = idx <= 0;
  $('solo-next').disabled = idx < 0 || idx >= sortedList.length - 1;
  $('solo-prev').onclick = () => { if (idx > 0) openSoloInspector(sortedList[idx - 1].id); };
  $('solo-next').onclick = () => { if (idx >= 0 && idx < sortedList.length - 1) openSoloInspector(sortedList[idx + 1].id); };
  $('solo-back').onclick = () => { selectedSoloId = null; soloEntryRef = null; renderAll(); };
  $('solo-fit').onclick = fitSoloCamera;
  $('solo-boxes').onchange = drawSoloCanvas;
  $('solo-supports').onchange = drawSoloCanvas;

  $('solo-title').textContent = `Seed ${entry.seed}`;
  const badge = $('solo-badge');
  badge.className = 'badge ' + (entry.pending ? 'warn' : !a?.valid ? 'bad' : rank === 1 ? 'good' : rank === validTotal && validTotal > 1 ? 'bad' : 'warn');
  badge.textContent = entry.pending ? 'Analysing…' : !a?.valid ? 'Outside limit' : rank === 1 ? '#1 Stiffest' : `#${rank} of ${validTotal}`;

  const finBtn = $('solo-finalist');
  finBtn.classList.toggle('active', !!entry.finalist);
  finBtn.textContent = entry.finalist ? '★ Finalist selected' : '☆ Mark as finalist';
  finBtn.onclick = () => {
    entry.finalist = !entry.finalist;
    persistEntry(entry);
    renderAll();
  };

  $('solo-metrics').innerHTML =
    `<div class="metric"><span>Gravity sag</span><strong>${a?.gravityDeflection != null ? fmtMm(a.gravityDeflection * 1000) + ' mm' : '—'}</strong></div>` +
    `<div class="metric"><span>Wobble peak</span><strong>${a?.valid ? fmtMm(a.peakWobble * 1000) + ' mm' : '—'}</strong></div>` +
    `<div class="metric"><span>Push X / Z</span><strong>${a?.valid ? fmtMm(a.peakX * 1000) + ' / ' + fmtMm(a.peakZ * 1000) + ' mm' : '—'}</strong></div>` +
    `<div class="metric"><span>Worst (% height)</span><strong>${a?.valid ? fmtMm(a.worst * 1000) + ' mm (' + (a.score * 100).toFixed(2) + '%)' : '—'}</strong></div>` +
    `<div class="metric"><span>Mass · Supports</span><strong>${a?.mass ? a.mass.toFixed(1) + ' kg · ' + a.supports : '—'}</strong></div>` +
    `<div class="metric"><span>Height · Beams</span><strong>${a?.height ? a.height.toFixed(2) + ' m · ' + a.memberCount : '—'}</strong></div>`;

  const reasonEl = $('solo-reason');
  if (a && !a.valid && !entry.pending) {
    reasonEl.hidden = false;
    reasonEl.textContent = a.reason || 'Analysis failed';
  } else {
    reasonEl.hidden = true;
  }

  // Layer-by-layer & tile-valency summary
  const snap = entry.snapshot;
  const layerCounts = new Int32Array(snap.ny);
  const modMap = new Map(snap.modules.map(m => [m.id, m]));
  const usedIds = new Set();
  const byVal = { 2: 0, 3: 0, 4: 0 };
  for (const c of snap.cells) {
    if (c.y >= 0 && c.y < snap.ny) layerCounts[c.y]++;
    const id = c.module || c.key;
    usedIds.add(id);
    const v = modMap.get(id)?.valency;
    if (byVal[v] !== undefined) byVal[v]++;
  }
  const emptyCount = snap.nx * snap.ny * snap.nz - snap.cells.length;
  $('solo-layers').innerHTML =
    `<strong>Grid:</strong> ${snap.nx}×${snap.nz}×${snap.ny} · ${Math.round(snap.size * 1000)} mm voxels<br>` +
    `<strong>Placed:</strong> ${snap.cells.length} tiles (${usedIds.size} unique types) · ${emptyCount} empty voxels<br>` +
    `<strong>Valencies:</strong> V4: ${byVal[4]} · V3: ${byVal[3]} · V2: ${byVal[2]}<br>` +
    `<strong>Layers (base → top):</strong> [${Array.from(layerCounts).join(' → ')}]`;

  const noteEl = $('solo-note');
  if (document.activeElement !== noteEl) noteEl.value = entry.label || '';
  noteEl.onchange = () => {
    entry.label = noteEl.value.trim();
    persistEntry(entry);
    renderAll();
  };

  $('solo-open-wfc').onclick = () => parent.postMessage({ type: 'seamform:open-seed-in-wfc', output: entry.snapshot }, location.origin);
  $('solo-open-gravity').onclick = () => parent.postMessage({ type: 'seamform:open-seed-in-gravity', output: entry.snapshot }, location.origin);
  $('solo-open-tile').onclick = () => parent.postMessage({ type: 'seamform:open-seed-in-tile-design', output: entry.snapshot }, location.origin);
  $('solo-export-3dm').onclick = async ev => {
    const btn = ev.currentTarget;
    btn.disabled = true;
    try {
      const rhino = await loadRhino3dm();
      const dm = $('display-mode')?.value || 'subd-clay';
      if (dm === 'lines') {
        const { bytes, lineCount } = buildAssembly3dm(rhino, entry.snapshot, { includeLines: true, includeSolids: false });
        trigger3dmDownload(bytes, `wfc-seed-${entry.seed}.3dm`);
        $('status').textContent = `Exported Rhino .3dm for seed ${entry.seed} (${lineCount} centrelines).`;
      } else {
        const mp = buildDesignedAssembly(entry.snapshot, WORKSHOP_ORTHOGONAL_FINE);
        const { bytes, meshCount, lineCount } = buildMultiPipe3dm(rhino, [{
          name: `WFC SubD modules (Seed ${entry.seed})`,
          layer: 'SubD_Modules',
          verts: mp.verts,
          faces: mp.faces,
          lines: mp.allLines,
        }], { includeLines: true });
        trigger3dmDownload(bytes, `wfc-subd-module-seed-${entry.seed}.3dm`);
        $('status').textContent = `Exported SubD module Rhino .3dm for seed ${entry.seed} (${meshCount} quad mesh + ${lineCount} centrelines).`;
      }
    } catch (err) {
      $('status').textContent = '3DM export failed: ' + err.message;
    } finally {
      btn.disabled = false;
    }
  };
  $('solo-remove').onclick = async () => {
    entries = entries.filter(item => item.id !== entry.id);
    clearSubdCache(entry.id);
    await deleteEntryFromDb(entry.id);
    selectedSoloId = null;
    soloEntryRef = null;
    renderAll();
  };

  requestAnimationFrame(drawSoloCanvas);
}

function snapshotSignature(snapshot) {
  const cells = (snapshot.cells || [])
    .map(c => `${c.x},${c.y},${c.z}:${c.module || c.key}:${c.turn || 0}`)
    .sort()
    .join('|');
  return `${snapshot.nx}x${snapshot.ny}x${snapshot.nz}:${Math.round((snapshot.size || 0.5) * 1000)}:${cells}`;
}

async function addSnapshot(snapshot, silent = false, defaultLabel = '') {
  if (!snapshot || snapshot.status !== 'solved' || !snapshot.cells?.length) {
    if (!silent) $('status').textContent = 'Generate and select a solved WFC outcome in tab 04 · WFC first.';
    return false;
  }
  // Deduplicate by exact geometry placement rather than seed + cell count,
  // so every distinct variation of the same seed is preserved!
  const sig = snapshotSignature(snapshot);
  const existing = entries.find(e => snapshotSignature(e.snapshot) === sig);
  if (existing) {
    if (snapshot.tileDesign && JSON.stringify(existing.snapshot.tileDesign) !== JSON.stringify(snapshot.tileDesign)) {
      existing.snapshot.tileDesign = structuredClone(snapshot.tileDesign);
      clearSubdCache(existing.id);
      await persistEntry(existing);
    }
    enqueueAnalysis(existing);
    if (!silent) $('status').textContent = `This exact variation (Seed ${snapshot.seed}) is already saved — refreshed its gravity & wobble analysis.`;
    renderAll();
    return true;
  }
  const varTag = defaultLabel || (snapshot.variationIndex ? `Var ${String(snapshot.variationIndex).padStart(2, '0')}` : '');
  const entry = {
    id: crypto.randomUUID(),
    seed: snapshot.seed ?? 'custom',
    label: varTag,
    finalist: false,
    savedAt: new Date().toISOString(),
    snapshot: structuredClone(snapshot),
    analysis: null,
    pending: true,
    yaw: THREE.MathUtils.degToRad(WORKSHOP_YAW),
    pitch: THREE.MathUtils.degToRad(WORKSHOP_ELEVATION),
  };
  entries.push(entry);
  await persistEntry(entry);
  enqueueAnalysis(entry);
  renderAll();
  return true;
}

function updateSaveButtons() {
  const solved = (currentBatch || []).filter(o => o?.status === 'solved' && o.cells?.length);
  const batchBtn = $('save-batch');
  if (batchBtn) {
    batchBtn.textContent = solved.length > 1
      ? `+ Save all ${solved.length} WFC variations`
      : '+ Save all current WFC batch';
  }
  const curBtn = $('save-current');
  if (curBtn) {
    curBtn.textContent = currentOutcome?.seed != null
      ? `+ Save selected (Seed ${currentOutcome.seed})`
      : '+ Save current WFC seed';
  }
}

// Toolbar actions
$('save-current').onclick = () => addSnapshot(currentOutcome);
$('save-batch').onclick = async () => {
  const solved = (currentBatch || []).filter(o => o?.status === 'solved' && o.cells?.length);
  if (!solved.length) {
    if (currentOutcome) { await addSnapshot(currentOutcome); return; }
    $('status').textContent = 'Generate outcomes in tab 04 · WFC first.';
    return;
  }
  let added = 0;
  for (let i = 0; i < solved.length; i++) {
    const ok = await addSnapshot(solved[i], true, `Var ${String(i + 1).padStart(2, '0')}`);
    if (ok) added++;
  }
  $('status').textContent = `Saved & queued all ${added} WFC variations for gravity & wobble comparison.`;
};
$('reanalyze-all').onclick = () => {
  if (!entries.length) return;
  for (const e of entries) enqueueAnalysis(e);
  renderAll();
};
$('sort-by').onchange = renderAll;
$('display-mode').onchange = renderAll;
$('preview-mode').onchange = renderAll;
$('deform-scale').oninput = renderAll;
$('shared-scale').onchange = renderAll;

$('save-app-json')?.addEventListener('click', () => {
  syncSeedsToAppFile({ showStatus: true });
});

$('export-json').onclick = () => {
  if (!entries.length) return;
  const payload = buildExportPayload();
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'wfc-seed-comparison.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};
$('import-json').onclick = () => $('import-file').click();
$('import-file').onchange = async ev => {
  try {
    const file = ev.target.files[0];
    if (!file) return;
    const data = JSON.parse(await file.text());
    if (data?.format !== 'seamform-seed-comparison' || !Array.isArray(data.seeds)) {
      throw new Error('Select a seed comparison JSON file exported by this tab.');
    }
    for (const rec of data.seeds) {
      if (!rec?.snapshot?.cells?.length) continue;
      const entry = {
        id: rec.id || crypto.randomUUID(),
        seed: rec.seed ?? rec.snapshot.seed,
        label: rec.label || '',
        finalist: !!rec.finalist,
        savedAt: rec.savedAt || new Date().toISOString(),
        snapshot: rec.snapshot,
        analysis: rec.analysis || null,
        pending: false,
        yaw: THREE.MathUtils.degToRad(WORKSHOP_YAW),
        pitch: THREE.MathUtils.degToRad(WORKSHOP_ELEVATION),
      };
      if (!entries.some(e => e.id === entry.id)) {
        entries.push(entry);
        await dbOp('readwrite', store => store.put(serializeEntry(entry))).catch(() => {});
        if (!entry.analysis) enqueueAnalysis(entry);
      }
    }
    renderAll();
    await syncSeedsToAppFile();
    $('status').textContent = `Imported ${data.seeds.length} seed(s) and synced to saved-seeds.json.`;
  } catch (err) {
    $('status').textContent = 'Import failed: ' + err.message;
  } finally {
    ev.target.value = '';
  }
};
$('clear-all').onclick = async () => {
  if (!entries.length) return;
  entries = [];
  queue.length = 0;
  try { await dbOp('readwrite', store => store.clear()); } catch {}
  await syncSeedsToAppFile();
  renderAll();
};

// Messages from parent curve-studio
window.addEventListener('message', async event => {
  if (event.origin !== location.origin || event.source !== parent) return;
  const data = event.data;
  if (data?.type === 'seamform:seed-compare-input') {
    document.documentElement.dataset.theme = data.theme || 'dark';
    clearSubdCache();
    if (data.output?.status === 'solved' && data.output.cells?.length) currentOutcome = data.output;
    if (Array.isArray(data.outcomes) && data.outcomes.length) currentBatch = data.outcomes;
    if (data.parameters) beamParams = { ...DEFAULT_PARAMS, ...data.parameters };
    updateSaveButtons();
    renderAll();
  }
  if (data?.type === 'seamform:bookmark-seed' && data.output) {
    await addSnapshot(data.output);
  }
});

// Load saved seeds from both IndexedDB and bundled app/curve-studio/saved-seeds.json on startup
(async () => {
  const [dbSaved, fileSaved] = await Promise.all([
    dbOp('readonly', store => store.getAll()).catch(() => []),
    fetchAppFileSeeds().catch(() => []),
  ]);
  const localList = Array.isArray(dbSaved) ? dbSaved.filter(r => r?.snapshot?.cells?.length) : [];
  const fileList = Array.isArray(fileSaved) ? fileSaved.filter(r => r?.snapshot?.cells?.length) : [];
  const byId = new Map();
  for (const rec of fileList) byId.set(rec.id, rec);
  let hasLocalOnly = false;
  for (const rec of localList) {
    if (!byId.has(rec.id)) hasLocalOnly = true;
    byId.set(rec.id, rec);
  }
  const localIds = new Set(localList.map(r => r.id));
  const merged = [...byId.values()];
  if (merged.length) {
    entries = merged.map(rec => ({
      ...rec,
      finalist: !!rec.finalist,
      pending: false,
      yaw: THREE.MathUtils.degToRad(WORKSHOP_YAW),
      pitch: THREE.MathUtils.degToRad(WORKSHOP_ELEVATION),
    }));
    for (const entry of entries) {
      if (!localIds.has(entry.id)) {
        try { await dbOp('readwrite', store => store.put(serializeEntry(entry))); } catch {}
      }
      if (!entry.analysis) enqueueAnalysis(entry);
    }
    renderAll();
    if (hasLocalOnly || (localList.length > 0 && fileList.length === 0)) {
      await syncSeedsToAppFile({ showStatus: true });
    }
  }
})();

parent.postMessage({ type: 'seamform:request-seed-compare-input' }, location.origin);
