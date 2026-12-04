import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { addWeldedValencies } from './workshop-render-geometry.js';
import { WORKSHOP_VIEW_DIRECTION, setWorkshopOrthoFrame } from './workshop-camera.js';
import { assemblyCellPoint as transformCellPoint, buildWeldedTileNetwork, buildDesignedTile, readTileDesign, TILE_DESIGN_DEFAULTS, tileSubdivisionLevel, WORKSHOP_ORTHOGONAL_FINE, workshopValencyColour } from './workshop-tiles.js';
import { loadRhino3dm, buildMultiPipe3dm, trigger3dmDownload } from './export-3dm.js';

const $ = id => document.getElementById(id);
const host = $('viewport');

let params = readTileDesign();

let viewMode = 'single'; // 'single' | 'kit' | 'assembly' | 'welded'
let sideTab = params.generator === 'multipipe' ? 'multipipe' : 'ortho'; // 'ortho' | 'multipipe' | 'used'
let highlightedTileId = null;
let catalogTiles = [];   // [{ id, name, valency, lines (Y-up unit) }]
let snapshot = null;     // solved WFC outcome snapshot
let voxelSizeMm = 500;
let lastExportItems = []; // [{ name, layer, color, verts, faces, lines }] in Three.js Y-up metres

// Tiny shared offscreen WebGLRenderer for Used Tiles 3D SubD thumbnails (1 context total!)
const thumbRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
thumbRenderer.setSize(136, 136, false);
const thumbScene = new THREE.Scene();
const thumbCamera = new THREE.PerspectiveCamera(36, 1, 0.001, 100);
thumbScene.add(new THREE.HemisphereLight(0xffffff, 0x5c6878, 1.7));
const thumbLight = new THREE.DirectionalLight(0xffffff, 2.2);
thumbLight.position.set(2, 3, 2.5);
thumbScene.add(thumbLight);
const thumbGroup = new THREE.Group();
thumbScene.add(thumbGroup);

// Three.js scene setup
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.domElement.setAttribute('aria-label', 'MultiPipe 3D tile preview');
host.append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .001, 1000);
camera.position.set(1.2, 0.9, 1.4);
const controls = new OrbitControls(camera, renderer.domElement);
const fitSize = new THREE.Vector3(.5, .5, .5);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x5c6878, 1.6));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
keyLight.position.set(3, 5, 4);
const rimLight = new THREE.DirectionalLight(0xcfe5ff, 0.9);
rimLight.position.set(-4, -2, -3);
scene.add(keyLight, rimLight);

const meshGroup = new THREE.Group();
const wireGroup = new THREE.Group();
const lineGroup = new THREE.Group();
const boxGroup = new THREE.Group();
const floorGrid = new THREE.GridHelper(10, 20, 0x7c8a9e, 0xcbd5e1);
scene.add(floorGrid, meshGroup, wireGroup, lineGroup, boxGroup);

function disposeGroup(group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.geometry?.dispose();
    if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
    else child.material?.dispose();
  }
}

function activeSubdLevel() {
  return tileSubdivisionLevel(params);
}

function makeMaterial() {
  const flat = activeSubdLevel() === 0;
  const style = $('shading').value;
  if (style === 'clay') {
    return new THREE.MeshStandardMaterial({ color: 0xe6e8ec, roughness: 0.78, metalness: 0.02, flatShading: flat, side: THREE.DoubleSide });
  }
  if (style === 'concrete') {
    return new THREE.MeshStandardMaterial({ color: 0x9aa3ae, roughness: 0.88, metalness: 0.04, flatShading: flat, side: THREE.DoubleSide });
  }
  if (style === 'metal') {
    return new THREE.MeshStandardMaterial({ color: 0xbac3cf, roughness: 0.3, metalness: 0.72, flatShading: flat, side: THREE.DoubleSide });
  }
  if (style === 'typology') return new THREE.MeshStandardMaterial({ color: 0x9aa3ae, flatShading: flat, side: THREE.DoubleSide });
  // Rhino SubD Green (matching the user's Rhino viewport)
  return new THREE.MeshStandardMaterial({ color: 0x22a559, roughness: 0.42, metalness: 0.08, flatShading: flat, side: THREE.DoubleSide });
}

function tileMaterial(material, valency) {
  const result = material.clone();
  if ($('shading').value === 'typology') {
    result.color.set(workshopValencyColour(valency));
    result.emissive.set(workshopValencyColour(valency));
    result.emissiveIntensity = 0.14;
  }
  return result;
}

function buildBufferGeometry(mp) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(mp.positions, 3));
  geometry.setIndex(mp.indices);
  geometry.computeVertexNormals();
  return geometry;
}

function buildQuadEdgeGeometry(verts, faces) {
  const segs = [];
  for (const f of faces) {
    for (let i = 0; i < f.length; i++) {
      const a = verts[f[i]], b = verts[f[(i + 1) % f.length]];
      segs.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
  return g;
}

function addLineSegments(lines, color = 0x1680a0) {
  if (!lines.length) return;
  const pts = [];
  for (const l of lines) pts.push(l.a[0], l.a[1], l.a[2], l.b[0], l.b[1], l.b[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  lineGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.85 })));
}

function addVoxelBox(center, size, color = 0x7a8ca3) {
  const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(size, size, size));
  const box = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45 }));
  box.position.set(center[0], center[1], center[2]);
  boxGroup.add(box);
}

function activeTileList() {
  if (snapshot?.cells?.length && snapshot.modules?.length) {
    const usedIds = new Set(snapshot.cells.map(c => c.module || c.key));
    const used = snapshot.modules.filter(m => usedIds.has(m.id) && m.geometry?.lines?.length);
    if (used.length) {
      return used.map(m => ({
        id: m.id,
        name: m.name || m.id,
        valency: m.valency || m.geometry.lines.length,
        lines: m.geometry.lines,
        usedInWfc: true,
      }));
    }
  }
  return catalogTiles;
}

function refreshTilePicker() {
  const select = $('tile-select');
  const prev = select.value;
  select.replaceChildren();
  const used = snapshot?.cells?.length ? activeTileList() : [];
  const usedIds = new Set(used.map(t => t.id));
  const combined = [...used, ...catalogTiles.filter(t => !usedIds.has(t.id))];
  if (!combined.length) {
    select.add(new Option('No tiles available yet', ''));
    return;
  }
  for (const t of combined) {
    const label = `${t.name} · V${t.valency}${t.usedInWfc ? ' (in WFC)' : ''}`;
    select.add(new Option(label, t.id));
  }
  if (combined.some(t => t.id === prev)) select.value = prev;
}

function getSelectedTile() {
  const id = $('tile-select').value;
  const used = activeTileList();
  return used.find(t => t.id === id) || catalogTiles.find(t => t.id === id) || used[0] || catalogTiles[0] || null;
}

function applyTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  scene.background = new THREE.Color(dark ? '#18191e' : '#fff');
  floorGrid.material.color.set(dark ? 0x3a4352 : 0xc3cedc);
}

let rebuildTimer = null;
function scheduleRebuild(fit = false) {
  clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(() => rebuild(fit), 18);
}

function rebuild(shouldFit = false) {
  const t0 = performance.now();
  disposeGroup(meshGroup);
  disposeGroup(wireGroup);
  disposeGroup(lineGroup);
  disposeGroup(boxGroup);
  lastExportItems = [];
  applyTheme();

  const sizeM = (snapshot?.size || voxelSizeMm / 1000);
  const effectiveVoxelMm = Math.round(sizeM * 1000);
  const material = makeMaterial();
  const isOrtho = params.generator === 'ortho';
  const wireColor = isOrtho && params.orthoSubd === 0 ? 0x8d8b97 : 0x111216;
  const wireOpacity = isOrtho && params.orthoSubd === 0 ? 0.85 : 0.35;
  const wireMat = new THREE.LineBasicMaterial({ color: wireColor, transparent: true, opacity: wireOpacity });

  let totalVerts = 0;
  let totalFaces = 0;
  let tileInstances = 0;

  const effSubd = activeSubdLevel();

  const buildTile = lines => buildDesignedTile(lines, params, effSubd);
  const modeTag = isOrtho
    ? (effSubd === 0 ? 'Orthogonal quad cage (0× CC)' : `Orthogonal → Catmull–Clark ×${effSubd}`)
    : (effSubd === 0 ? 'MultiPipe Simple Mesh' : `MultiPipe SubD level ${effSubd}`);

  if (viewMode === 'single') {
    const tile = getSelectedTile();
    if (!tile) {
      $('status').textContent = 'Select or generate a tile first.';
      $('stats').textContent = 'No tile selected.';
      material.dispose();
      wireMat.dispose();
      return;
    }
    const worldLines = tile.lines.map(l => ({
      a: [l.a[0] * sizeM, (l.a[1] + 0.5) * sizeM, l.a[2] * sizeM],
      b: [l.b[0] * sizeM, (l.b[1] + 0.5) * sizeM, l.b[2] * sizeM],
    }));
    const mp = buildTile(worldLines);
    const geom = buildBufferGeometry(mp);
    meshGroup.add(new THREE.Mesh(geom, tileMaterial(material, tile.valency)));
    material.dispose();
    wireGroup.add(new THREE.LineSegments(buildQuadEdgeGeometry(mp.verts, mp.faces), wireMat));
    addLineSegments(worldLines, workshopValencyColour(tile.valency));
    addVoxelBox([0, sizeM * 0.5, 0], sizeM, 0x22a559);

    lastExportItems.push({
      name: `${tile.name} (V${tile.valency})`,
      layer: `${isOrtho ? 'Orthogonal' : 'MultiPipe'}_V${tile.valency}`,
      verts: mp.verts,
      faces: mp.faces,
      lines: worldLines,
    });
    totalVerts = mp.vertexCount;
    totalFaces = mp.faceCount;
    tileInstances = 1;
    $('status').textContent = `${tile.name} · V${tile.valency} · ${effectiveVoxelMm} mm voxel · ${modeTag}.`;
  } else if (viewMode === 'kit') {
    const tiles = activeTileList().slice(0, 24);
    if (!tiles.length) {
      $('status').textContent = 'No tiles loaded yet.';
      material.dispose();
      wireMat.dispose();
      return;
    }
    const cols = Math.ceil(Math.sqrt(tiles.length));
    const step = sizeM * 1.45;
    const rows = Math.ceil(tiles.length / cols);

    tiles.forEach((tile, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const ox = (col - (cols - 1) / 2) * step;
      const oz = (row - (rows - 1) / 2) * step;
      const worldLines = tile.lines.map(l => ({
        a: [ox + l.a[0] * sizeM, (l.a[1] + 0.5) * sizeM, oz + l.a[2] * sizeM],
        b: [ox + l.b[0] * sizeM, (l.b[1] + 0.5) * sizeM, oz + l.b[2] * sizeM],
      }));
      const mp = buildTile(worldLines);
      meshGroup.add(new THREE.Mesh(buildBufferGeometry(mp), tileMaterial(material, tile.valency)));
      wireGroup.add(new THREE.LineSegments(buildQuadEdgeGeometry(mp.verts, mp.faces), wireMat.clone()));
      addLineSegments(worldLines, workshopValencyColour(tile.valency));
      addVoxelBox([ox, sizeM * 0.5, oz], sizeM, tile.valency === 4 ? 0xf59e0b : tile.valency === 3 ? 0x8b5cf6 : 0x06b6d4);

      lastExportItems.push({
        name: `${tile.name} (V${tile.valency})`,
        layer: `${isOrtho ? 'Orthogonal' : 'MultiPipe'}_V${tile.valency}`,
        verts: mp.verts,
        faces: mp.faces,
        lines: worldLines,
      });
      totalVerts += mp.vertexCount;
      totalFaces += mp.faceCount;
      tileInstances++;
    });
    material.dispose();
    wireMat.dispose();
    $('status').textContent = `Showing ${tileInstances} ${snapshot?.cells?.length ? 'WFC-used' : 'shortlisted'} tiles in a ${cols}×${rows} grid (${effectiveVoxelMm} mm voxels).`;
  } else if (viewMode === 'assembly' || viewMode === 'welded') {
    if (!snapshot?.cells?.length) {
      $('status').textContent = 'Generate and select a solved outcome in tab 04 · WFC first.';
      $('stats').textContent = 'No solved WFC assembly loaded.';
      material.dispose();
      wireMat.dispose();
      return;
    }
    const moduleMap = new Map(snapshot.modules.map(m => [m.id, m]));

    if (viewMode === 'assembly') {
      // Cache one canonical MultiPipe tile per tile type, then transform per placed cell!
      const tileCache = new Map();
      for (const cell of snapshot.cells) {
        const id = cell.module || cell.key;
        const mod = moduleMap.get(id);
        if (!mod?.geometry?.lines?.length) continue;

        if (!tileCache.has(id)) {
          const unitLinesM = mod.geometry.lines.map(l => ({
            a: [l.a[0] * sizeM, l.a[1] * sizeM, l.a[2] * sizeM],
            b: [l.b[0] * sizeM, l.b[1] * sizeM, l.b[2] * sizeM],
          }));
          const mp = buildTile(unitLinesM);
          tileCache.set(id, { mp, geom: buildBufferGeometry(mp), wireGeom: buildQuadEdgeGeometry(mp.verts, mp.faces) });
        }

        const cached = tileCache.get(id);
        const pos = new THREE.Vector3(
          (cell.x + 0.5 - snapshot.nx / 2) * sizeM,
          (cell.y + 0.5) * sizeM,
          (cell.z + 0.5 - snapshot.nz / 2) * sizeM
        );
        const quat = new THREE.Quaternion().fromArray(cell.quaternion || [0, 0, 0, 1]);

        const mMat = tileMaterial(material, mod.valency);
        if (highlightedTileId && id !== highlightedTileId) {
          mMat.transparent = true;
          mMat.opacity = 0.28;
        }
        const m = new THREE.Mesh(cached.geom, mMat);
        m.position.copy(pos);
        m.quaternion.copy(quat);
        meshGroup.add(m);

        const w = new THREE.LineSegments(cached.wireGeom, wireMat.clone());
        w.position.copy(pos);
        w.quaternion.copy(quat);
        wireGroup.add(w);

        const worldLines = mod.geometry.lines.map(l => ({
          a: transformCellPoint(l.a, cell, snapshot),
          b: transformCellPoint(l.b, cell, snapshot),
        }));
        addLineSegments(worldLines, workshopValencyColour(mod.valency));
        addVoxelBox([pos.x, pos.y, pos.z], sizeM, 0x7a8ca3);

        // World-space verts for .3dm export
        const invS = 1 / sizeM;
        const worldVerts = cached.mp.verts.map(v => transformCellPoint([v[0] * invS, v[1] * invS, v[2] * invS], cell, snapshot));
        lastExportItems.push({
          name: `${mod.name || id} (${cell.x},${cell.y},${cell.z})`,
          layer: `MultiPipe_V${mod.valency || 3}`,
          verts: worldVerts,
          faces: cached.mp.faces,
          lines: worldLines,
        });
        totalVerts += cached.mp.vertexCount;
        totalFaces += cached.mp.faceCount;
        tileInstances++;
      }
      material.dispose();
      wireMat.dispose();
      $('status').textContent = `Per-tile assembly (${modeTag}): ${tileInstances} tiles (${tileCache.size} unique types) · ${effectiveVoxelMm} mm voxels.`;
    } else {
      // Welded continuous network: weld all WFC centrelines across voxel faces, then MultiPipe once!
      const allLines = [];
      for (const cell of snapshot.cells) {
        const id = cell.module || cell.key;
        const mod = moduleMap.get(id);
        if (!mod?.geometry?.lines?.length) continue;
        const pos = [
          (cell.x + 0.5 - snapshot.nx / 2) * sizeM,
          (cell.y + 0.5) * sizeM,
          (cell.z + 0.5 - snapshot.nz / 2) * sizeM,
        ];
        addVoxelBox(pos, sizeM, 0x7a8ca3);
        const worldLines = mod.geometry.lines.map(l => ({
            a: transformCellPoint(l.a, cell, snapshot),
            b: transformCellPoint(l.b, cell, snapshot),
        }));
        addLineSegments(worldLines, workshopValencyColour(mod.valency));
        allLines.push(...worldLines);
        tileInstances++;
      }
      const mp = buildWeldedTileNetwork(allLines, params);
      const geometry = buildBufferGeometry(mp);
      if ($('shading').value === 'typology') {
        addWeldedValencies(geometry, snapshot)();
        material.color.set(0xffffff);
        material.vertexColors = true;
      }
      meshGroup.add(new THREE.Mesh(geometry, material));
      wireGroup.add(new THREE.LineSegments(buildQuadEdgeGeometry(mp.verts, mp.faces), wireMat));
      lastExportItems.push({
        name: `WFC Welded ${isOrtho ? 'Orthogonal' : 'MultiPipe'} (seed ${snapshot.seed ?? 'custom'})`,
        layer: isOrtho ? 'Orthogonal_Welded' : 'MultiPipe_Welded',
        verts: mp.verts,
        faces: mp.faces,
        lines: allLines,
      });
      totalVerts = mp.vertexCount;
      totalFaces = mp.faceCount;
      $('status').textContent = `Continuous welded assembly (${modeTag}) from ${tileInstances} cells · ${effectiveVoxelMm} mm voxels.`;
    }
  }

  applyVisibility();
  const elapsed = (performance.now() - t0).toFixed(1);
  $('stats').innerHTML =
    `<strong>Voxel:</strong> ${effectiveVoxelMm} mm · <strong>Tiles:</strong> ${tileInstances}<br>` +
    `<strong>Geometry:</strong> ${totalVerts.toLocaleString()} vertices · ${totalFaces.toLocaleString()} quads<br>` +
    `<strong>Build time:</strong> ${elapsed} ms`;

  if (sideTab === 'used') renderUsedTilesPanel();
  updateUsedTabLabel();

  if (shouldFit) fitView();
}

function getUsedTilesSummary() {
  if (!snapshot?.cells?.length || !snapshot.modules?.length) return [];
  const modMap = new Map(snapshot.modules.map(m => [m.id, m]));
  const statsMap = new Map();
  for (const cell of snapshot.cells) {
    const id = cell.module || cell.key;
    const mod = modMap.get(id);
    if (!mod?.geometry?.lines?.length) continue;
    let rec = statsMap.get(id);
    if (!rec) {
      rec = {
        id,
        name: mod.name || id,
        valency: mod.valency || mod.geometry.lines.length,
        lines: mod.geometry.lines,
        count: 0,
        layers: new Set(),
      };
      statsMap.set(id, rec);
    }
    rec.count++;
    rec.layers.add(cell.y + 1);
  }
  return [...statsMap.values()].sort((a, b) => b.count - a.count || b.valency - a.valency);
}

function updateUsedTabLabel() {
  const used = getUsedTilesSummary();
  const btn = $('gen-used');
  if (btn) btn.textContent = used.length ? `Used tiles (${used.length})` : 'Used tiles';
}

function renderTileThumbnail(tile, canvas) {
  const dark = document.documentElement.dataset.theme === 'dark';
  thumbScene.background = new THREE.Color(dark ? '#18191e' : '#fff');
  disposeGroup(thumbGroup);

  const sizeM = snapshot?.size || voxelSizeMm / 1000;
  const worldLines = tile.lines.map(l => ({
    a: [l.a[0] * sizeM, l.a[1] * sizeM, l.a[2] * sizeM],
    b: [l.b[0] * sizeM, l.b[1] * sizeM, l.b[2] * sizeM],
  }));

  const mp = buildDesignedTile(worldLines, params, Math.min(2, activeSubdLevel()));

  const color = workshopValencyColour(tile.valency);
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.42,
    metalness: 0.08,
    flatShading: activeSubdLevel() === 0,
    side: THREE.DoubleSide,
  });
  thumbGroup.add(new THREE.Mesh(buildBufferGeometry(mp), mat));
  const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(sizeM, sizeM, sizeM));
  thumbGroup.add(new THREE.LineSegments(boxEdges, new THREE.LineBasicMaterial({ color: dark ? 0x475569 : 0x94a3b8, transparent: true, opacity: 0.45 })));

  const d = sizeM * 1.42;
  thumbCamera.position.set(d, d * 0.78, d);
  thumbCamera.lookAt(0, 0, 0);
  thumbCamera.updateProjectionMatrix();

  thumbRenderer.render(thumbScene, thumbCamera);
  canvas.width = 136;
  canvas.height = 136;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 136, 136);
  ctx.drawImage(thumbRenderer.domElement, 0, 0, 136, 136);
}

function renderUsedTilesPanel() {
  const listEl = $('used-list');
  const sumEl = $('used-summary');
  const clearBtn = $('used-clear-highlight');
  if (!listEl || !sumEl) return;

  const used = getUsedTilesSummary();
  clearBtn.disabled = !highlightedTileId;
  listEl.replaceChildren();

  if (!used.length) {
    sumEl.textContent = 'No solved WFC global form loaded yet. Generate an outcome in tab 04 · WFC first.';
    return;
  }

  const totalPlaced = snapshot.cells.length;
  const byVal = { 2: 0, 3: 0, 4: 0 };
  for (const t of used) if (byVal[t.valency] !== undefined) byVal[t.valency] += t.count;
  sumEl.innerHTML =
    `<strong>Seed ${snapshot.seed ?? 'custom'}</strong> · ${used.length} unique tile types · ${totalPlaced} placed cells<br>` +
    `V4: ${byVal[4]} · V3: ${byVal[3]} · V2: ${byVal[2]} · ${snapshot.nx}×${snapshot.nz}×${snapshot.ny} grid`;

  for (const tile of used) {
    const pct = Math.round((tile.count / totalPlaced) * 100);
    const layers = [...tile.layers].sort((a, b) => a - b);
    const layerText = layers.length === 1 ? `Layer ${layers[0]}` : `Layers ${layers[0]}–${layers[layers.length - 1]}`;
    const isHi = highlightedTileId === tile.id;

    const card = document.createElement('div');
    card.className = 'used-card' + (isHi ? ' highlighted' : '');
    card.innerHTML =
      `<canvas class="used-thumb" aria-label="3D preview of ${tile.name}"></canvas>` +
      `<div class="used-info">` +
        `<div class="used-head"><strong>${tile.name}</strong><span class="v-badge" style="--tile-colour:${workshopValencyColour(tile.valency)}">V${tile.valency}</span></div>` +
        `<div class="used-meta">${tile.count} placed (${pct}%) · ${layerText}</div>` +
        `<div class="used-card-actions">` +
          `<button type="button" data-uact="highlight">${isHi ? 'Highlighted' : 'Highlight'}</button>` +
          `<button type="button" data-uact="solo">Inspect</button>` +
          `<button type="button" data-uact="3dm">.3dm</button>` +
        `</div>` +
      `</div>`;

    const thumb = card.querySelector('canvas');
    renderTileThumbnail(tile, thumb);

    const toggleHighlight = () => {
      highlightedTileId = highlightedTileId === tile.id ? null : tile.id;
      if (highlightedTileId && viewMode !== 'assembly') {
        setViewMode('assembly');
      } else {
        rebuild(false);
      }
    };

    card.onclick = ev => {
      if (ev.target.closest('button')) return;
      toggleHighlight();
    };
    card.querySelector('[data-uact="highlight"]').onclick = toggleHighlight;
    card.querySelector('[data-uact="solo"]').onclick = () => {
      highlightedTileId = null;
      $('tile-select').value = tile.id;
      setViewMode('single');
    };
    card.querySelector('[data-uact="3dm"]').onclick = async ev => {
      const btn = ev.currentTarget;
      btn.disabled = true;
      try {
        const sizeM = snapshot?.size || voxelSizeMm / 1000;
        const worldLines = tile.lines.map(l => ({
          a: [l.a[0] * sizeM, (l.a[1] + 0.5) * sizeM, l.a[2] * sizeM],
          b: [l.b[0] * sizeM, (l.b[1] + 0.5) * sizeM, l.b[2] * sizeM],
        }));
        const mp = buildDesignedTile(worldLines, params);
        const rhino = await loadRhino3dm();
        const { bytes } = buildMultiPipe3dm(rhino, [{ name: `${tile.name} (V${tile.valency})`, layer: `${params.generator === 'ortho' ? 'Orthogonal' : 'MultiPipe'}_V${tile.valency}`, verts: mp.verts, faces: mp.faces, lines: worldLines }], { includeLines: $('export-include-lines').checked });
        trigger3dmDownload(bytes, `${tile.name.replace(/[^a-z0-9_-]/gi, '-')}.3dm`);
        $('status').textContent = `Exported ${tile.name} (V${tile.valency}) as pure-quad Rhino .3dm.`;
      } catch (err) {
        $('status').textContent = '3DM export failed: ' + err.message;
      } finally {
        btn.disabled = false;
      }
    };

    listEl.append(card);
  }
}

function applyVisibility() {
  boxGroup.visible = $('show-boxes').checked;
  lineGroup.visible = $('show-lines').checked;
  // Always show crisp quad edges in Orthogonal 0x mode (matching Rhino SubD box mode), or when Quad cage is checked
  wireGroup.visible = $('show-wire').checked || (params.generator === 'ortho' && params.orthoSubd === 0);
}

function fitView() {
  const box = new THREE.Box3();
  for (const g of [meshGroup, lineGroup, boxGroup]) {
    if (g.children.length) box.union(new THREE.Box3().setFromObject(g));
  }
  if (box.isEmpty()) box.setFromCenterAndSize(new THREE.Vector3(0, 0.25, 0), new THREE.Vector3(0.5, 0.5, 0.5));
  const center = box.getCenter(new THREE.Vector3());
  box.getSize(fitSize);
  const size = Math.max(.1, fitSize.length());
  controls.target.copy(center);
  camera.position.copy(center).addScaledVector(WORKSHOP_VIEW_DIRECTION, size * 2);
  camera.near = Math.max(.001, size / 5000);
  camera.far = Math.max(100, size * 40);
  camera.zoom = 1;
  setWorkshopOrthoFrame(camera, fitSize, Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight));
  controls.update();
}

function saveParams() {
  try { localStorage.setItem('seamform-multipipe-params-v1', JSON.stringify(params)); } catch {}
}

function syncControlsFromParams() {
  $('gen-ortho').setAttribute('aria-selected', String(sideTab === 'ortho'));
  $('gen-multipipe').setAttribute('aria-selected', String(sideTab === 'multipipe'));
  $('gen-used').setAttribute('aria-selected', String(sideTab === 'used'));
  $('pane-ortho').hidden = sideTab !== 'ortho';
  $('pane-multipipe').hidden = sideTab !== 'multipipe';
  $('pane-used').hidden = sideTab !== 'used';
  $('tile-picker-wrap').hidden = viewMode !== 'single' || sideTab === 'used';

  document.querySelectorAll('[data-cc]').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.cc) === params.orthoSubd);
  });

  const pairs = [
    ['ortho-hub', 'orthoHub'],
    ['ortho-port', 'orthoPort'],
    ['ortho-seg', 'orthoSegs'],
    ['node-size', 'nodeSize'],
    ['strut-size', 'strutSize'],
    ['end-offset', 'endOffset'],
    ['segments', 'segments'],
    ['kink-angle', 'kinkAngle'],
    ['cube-fit', 'cubeFit'],
  ];
  for (const [id, key] of pairs) {
    $(id).value = params[key];
    $(id + '-num').value = params[key];
  }
  $('ortho-flush').checked = !!params.orthoFlush;
  $('ortho-caps').value = params.orthoCaps;
  $('caps').value = params.caps;
  $('multipipe-output').value = params.multipipeOutput;
  $('multipipe-smoothing').hidden = params.multipipeOutput === 'mesh';
  $('subd-level').value = String(params.subdLevel);
}

// Sidebar tab switcher (Orthogonal | MultiPipe | Used tiles)
$('gen-ortho').onclick = () => {
  sideTab = 'ortho';
  params.generator = 'ortho';
  saveParams();
  syncControlsFromParams();
  rebuild(false);
};
$('gen-multipipe').onclick = () => {
  sideTab = 'multipipe';
  params.generator = 'multipipe';
  saveParams();
  syncControlsFromParams();
  rebuild(false);
};
$('gen-used').onclick = () => {
  sideTab = 'used';
  syncControlsFromParams();
  renderUsedTilesPanel();
};
$('used-show-grid').onclick = () => {
  highlightedTileId = null;
  setViewMode('kit');
};
$('used-clear-highlight').onclick = () => {
  highlightedTileId = null;
  rebuild(false);
};

// One-click Catmull-Clark step buttons for Orthogonal surfaces
document.querySelectorAll('[data-cc]').forEach(btn => {
  btn.onclick = () => {
    params.orthoSubd = Number(btn.dataset.cc);
    saveParams();
    syncControlsFromParams();
    rebuild(false);
  };
});

// Bind paired range + number inputs
for (const [id, key] of [
  ['ortho-hub', 'orthoHub'],
  ['ortho-port', 'orthoPort'],
  ['ortho-seg', 'orthoSegs'],
  ['node-size', 'nodeSize'],
  ['strut-size', 'strutSize'],
  ['end-offset', 'endOffset'],
  ['segments', 'segments'],
  ['kink-angle', 'kinkAngle'],
  ['cube-fit', 'cubeFit'],
]) {
  const range = $(id);
  const num = $(id + '-num');
  range.oninput = () => {
    params[key] = Number(range.value);
    num.value = range.value;
    saveParams();
    scheduleRebuild(false);
  };
  num.onchange = () => {
    const v = Number(num.value);
    if (!Number.isFinite(v)) return;
    params[key] = v;
    range.value = Math.min(Number(range.max), Math.max(Number(range.min), v));
    saveParams();
    scheduleRebuild(false);
  };
}

$('ortho-flush').onchange = () => { params.orthoFlush = $('ortho-flush').checked; saveParams(); scheduleRebuild(false); };
$('ortho-caps').onchange = () => { params.orthoCaps = $('ortho-caps').value; saveParams(); scheduleRebuild(false); };
$('caps').onchange = () => { params.caps = $('caps').value; saveParams(); scheduleRebuild(false); };
$('multipipe-output').onchange = () => {
  params.multipipeOutput = $('multipipe-output').value;
  saveParams();
  syncControlsFromParams();
  scheduleRebuild(false);
};
$('subd-level').onchange = () => { params.subdLevel = Number($('subd-level').value); saveParams(); scheduleRebuild(false); };
$('shading').onchange = () => rebuild(false);
$('tile-select').onchange = () => rebuild(true);
$('show-boxes').onchange = applyVisibility;
$('show-lines').onchange = applyVisibility;
$('show-wire').onchange = applyVisibility;
$('fit').onclick = fitView;

$('reset-params').onclick = () => {
  params = { ...TILE_DESIGN_DEFAULTS };
  syncControlsFromParams();
  saveParams();
  rebuild(false);
};

function setViewMode(mode) {
  viewMode = mode;
  for (const m of ['single', 'kit', 'assembly', 'welded']) {
    const btn = $('mode-' + m);
    const active = m === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  $('tile-picker-wrap').hidden = mode !== 'single' || sideTab === 'used';
  rebuild(true);
}
for (const m of ['single', 'kit', 'assembly', 'welded']) {
  $('mode-' + m).onclick = () => setViewMode(m);
}

// Export Rhino .3dm (native pure-quad meshes in Z-up mm!)
$('export-3dm').onclick = async () => {
  if (!lastExportItems.length) {
    $('status').textContent = 'Nothing to export yet. Select a tile or generate a WFC outcome first.';
    return;
  }
  const btn = $('export-3dm');
  btn.disabled = true;
  $('status').textContent = 'Building Rhino .3dm file (pure-quad meshes, mm, Z-up)…';
  try {
    const rhino = await loadRhino3dm();
    const { bytes, meshCount, lineCount } = buildMultiPipe3dm(rhino, lastExportItems, {
      includeLines: $('export-include-lines').checked,
    });
    const tag = viewMode === 'single'
      ? (getSelectedTile()?.name || 'tile').replace(/[^a-z0-9_-]/gi, '-')
      : `${viewMode}-seed-${snapshot?.seed ?? 'kit'}`;
    trigger3dmDownload(bytes, `multipipe-${tag}.3dm`);
    $('status').textContent = `Exported Rhino .3dm (mm, Z-up): ${meshCount} quad mesh${meshCount === 1 ? '' : 'es'}${lineCount ? ` + ${lineCount} centrelines` : ''}.`;
  } catch (error) {
    $('status').textContent = '3DM export failed: ' + error.message;
  } finally {
    btn.disabled = false;
  }
};

// Export OBJ
$('export-obj').onclick = () => {
  if (!meshGroup.children.length) {
    $('status').textContent = 'Nothing to export yet.';
    return;
  }
  meshGroup.updateMatrixWorld(true);
  const objText = new OBJExporter().parse(meshGroup);
  const url = URL.createObjectURL(new Blob([objText], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `multipipe-${viewMode}.obj`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  $('status').textContent = `Exported OBJ (${viewMode}).`;
};

// Resize observer (safe, deduplicated!)
let lastW = 0, lastH = 0;
function resize() {
  const w = host.clientWidth, h = host.clientHeight;
  if (!w || !h || (w === lastW && h === lastH)) return;
  lastW = w; lastH = h;
  renderer.setSize(w, h, false);
  setWorkshopOrthoFrame(camera, fitSize, w / h);
}
new ResizeObserver(resize).observe(host);
resize();

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();

// Receive tiles, WFC outcome, voxel size & theme from parent curve-studio
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== parent) return;
  if (event.data?.type !== 'seamform:tile-design-input') return;
  document.documentElement.dataset.theme = event.data.theme || 'dark';
  if (Number.isFinite(event.data.voxelSizeMm) && event.data.voxelSizeMm > 0) {
    voxelSizeMm = event.data.voxelSizeMm;
  }
  if (Array.isArray(event.data.tiles)) {
    catalogTiles = event.data.tiles;
  }
  if (event.data.output?.status === 'solved' && event.data.output.cells?.length) {
    const { output, openAssembly, preferredMode } = event.data;
    const changed = !snapshot || snapshot.seed !== output.seed || snapshot.ny !== output.ny ||
      snapshot.nx !== output.nx || snapshot.nz !== output.nz || snapshot.size !== output.size ||
      snapshot.cells.length !== output.cells.length || output.cells.some((cell, i) => {
        const previous = snapshot.cells[i];
        return cell.module !== previous.module || cell.x !== previous.x || cell.y !== previous.y ||
          cell.z !== previous.z || cell.turn !== previous.turn;
      });
    const showAssembly = !snapshot || (openAssembly && changed);
    snapshot = output;
    if (showAssembly || preferredMode==='welded') {
      params = { ...params, ...WORKSHOP_ORTHOGONAL_FINE };
      $('shading').value = 'typology';
      sideTab = 'ortho';
      syncControlsFromParams();
      refreshTilePicker();
      setViewMode(preferredMode==='welded'?'welded':'assembly');
      return;
    }
  }
  refreshTilePicker();
  rebuild(true);
});

for (const [valency, name] of [[2, 'Continuations'], [3, 'Junctions'], [4, 'Junctions']]) {
  const badge = document.createElement('span');
  badge.className = 'workshop-typology';
  badge.style.setProperty('--tile-colour', workshopValencyColour(valency));
  badge.textContent = `V${valency} ${name}`;
  $('tile-typology-legend').append(badge);
}
syncControlsFromParams();
parent.postMessage({ type: 'seamform:request-tile-design-input' }, location.origin);

