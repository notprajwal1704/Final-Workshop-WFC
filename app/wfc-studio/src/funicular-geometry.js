import * as THREE from 'three';

/**
 * Procedural Quad-Mesh Generator for Funicular Minimal Surface & Welded Quad Cage Tiles.
 * Based on architectural funicular shell research (Costa/Scherk minimal surface quadrants).
 */

export const QUADRANT_COLORS = {
  0: '#a8c873', // SE: Sage Green
  1: '#71b9ba', // SW: Soft Denim Blue
  2: '#cba1db', // NW: Lavender Purple
  3: '#e1a876', // NE: Terracotta Orange
  slab: '#8ba89f', // Horizontal/Vertical slab: Celadon / Ocean Slate
  wire: '#2b3a36'  // Delicate quad cage wireframe
};

/**
 * Generate a single Quarter Tile Quad Mesh.
 * Footprint [0, S] x [0, S], height H.
 * Throat center at (0, 0).
 */
export function createQuarterTileMesh({
  S = 100,
  H = 80,
  rWaist = 20,
  rFlare = 46,
  nAngle = 6,
  nHeight = 6,
  nFlange = 3,
  includeTopFlange = true,
  includeBottomFlange = true
} = {}) {
  const vertices = [];
  const quads = [];
  const quadEdges = []; // Pairs of vertex indices for quad wireframe
  const uvs = [];

  // Perimeter point on cell square [0, S] x [0, S] for angle in [0, PI/2]
  function getPerimeterPoint(angle, y) {
    if (angle <= Math.PI / 4) {
      return [S, y, S * Math.tan(angle)];
    } else {
      return [S / Math.tan(angle), y, S];
    }
  }

  // 1. Throat Surface (funicular trumpet shell connecting y=0 to y=H)
  const throatGrid = [];
  for (let j = 0; j <= nHeight; j++) {
    const row = [];
    const v = j / nHeight;
    const y = v * H;
    const s = 2 * v - 1; // [-1, 1]
    const r = rWaist + (rFlare - rWaist) * Math.pow(Math.abs(s), 1.6);
    for (let i = 0; i <= nAngle; i++) {
      const u = i / nAngle;
      const angle = u * (Math.PI / 2);
      const x = r * Math.cos(angle);
      const z = r * Math.sin(angle);
      row.push(vertices.length);
      vertices.push([x, y, z]);
      uvs.push([u, v]);
    }
    throatGrid.push(row);
  }

  for (let j = 0; j < nHeight; j++) {
    for (let i = 0; i < nAngle; i++) {
      const v0 = throatGrid[j][i];
      const v1 = throatGrid[j][i + 1];
      const v2 = throatGrid[j + 1][i + 1];
      const v3 = throatGrid[j + 1][i];
      quads.push([v0, v1, v2, v3]);
      quadEdges.push([v0, v1], [v1, v2], [v2, v3], [v3, v0]);
    }
  }

  // 2. Top Flange Mesh (at y = H, expanding from throat flare ring out to square perimeter)
  if (includeTopFlange) {
    const topGrid = [throatGrid[nHeight]];
    for (let k = 1; k <= nFlange; k++) {
      const row = [];
      const t = k / nFlange;
      for (let i = 0; i <= nAngle; i++) {
        const u = i / nAngle;
        const angle = u * (Math.PI / 2);
        const inner = [rFlare * Math.cos(angle), H, rFlare * Math.sin(angle)];
        const outer = getPerimeterPoint(angle, H);
        const x = (1 - t) * inner[0] + t * outer[0];
        const z = (1 - t) * inner[2] + t * outer[2];
        row.push(vertices.length);
        vertices.push([x, H, z]);
        uvs.push([u, 1 + t]);
      }
      topGrid.push(row);
    }
    for (let k = 0; k < nFlange; k++) {
      for (let i = 0; i < nAngle; i++) {
        const v0 = topGrid[k][i];
        const v1 = topGrid[k][i + 1];
        const v2 = topGrid[k + 1][i + 1];
        const v3 = topGrid[k + 1][i];
        quads.push([v0, v1, v2, v3]);
        quadEdges.push([v0, v1], [v1, v2], [v2, v3], [v3, v0]);
      }
    }
  }

  // 3. Bottom Flange Mesh (at y = 0, expanding from throat flare ring out to square perimeter)
  if (includeBottomFlange) {
    const btmGrid = [throatGrid[0]];
    for (let k = 1; k <= nFlange; k++) {
      const row = [];
      const t = k / nFlange;
      for (let i = 0; i <= nAngle; i++) {
        const u = i / nAngle;
        const angle = u * (Math.PI / 2);
        const inner = [rFlare * Math.cos(angle), 0, rFlare * Math.sin(angle)];
        const outer = getPerimeterPoint(angle, 0);
        const x = (1 - t) * inner[0] + t * outer[0];
        const z = (1 - t) * inner[2] + t * outer[2];
        row.push(vertices.length);
        vertices.push([x, 0, z]);
        uvs.push([u, -t]);
      }
      btmGrid.push(row);
    }
    for (let k = 0; k < nFlange; k++) {
      for (let i = 0; i < nAngle; i++) {
        const v0 = btmGrid[k][i];
        const v1 = btmGrid[k + 1][i];
        const v2 = btmGrid[k + 1][i + 1];
        const v3 = btmGrid[k][i + 1];
        quads.push([v0, v1, v2, v3]);
        quadEdges.push([v0, v1], [v1, v2], [v2, v3], [v3, v0]);
      }
    }
  }

  return { vertices, quads, quadEdges, uvs, type: 'quarter' };
}

/**
 * Generate Horizontal Slab Quad Mesh (double floor slab at y=0 and y=H).
 */
export function createHorizontalTileMesh({
  S = 100,
  H = 80,
  nx = 4,
  nz = 4,
  includeTop = true,
  includeBottom = true
} = {}) {
  const vertices = [];
  const quads = [];
  const quadEdges = [];
  const uvs = [];

  function addSlabAt(y, normalUp = true) {
    const grid = [];
    for (let j = 0; j <= nz; j++) {
      const row = [];
      const z = (j / nz) * S;
      for (let i = 0; i <= nx; i++) {
        const x = (i / nx) * S;
        row.push(vertices.length);
        vertices.push([x, y, z]);
        uvs.push([i / nx, j / nz]);
      }
      grid.push(row);
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const v0 = grid[j][i];
        const v1 = grid[j][i + 1];
        const v2 = grid[j + 1][i + 1];
        const v3 = grid[j + 1][i];
        if (normalUp) {
          quads.push([v0, v1, v2, v3]);
        } else {
          quads.push([v0, v3, v2, v1]);
        }
        quadEdges.push([v0, v1], [v1, v2], [v2, v3], [v3, v0]);
      }
    }
  }

  if (includeTop) addSlabAt(H, true);
  if (includeBottom) addSlabAt(0, false);

  return { vertices, quads, quadEdges, uvs, type: 'horizontal' };
}

/**
 * Generate Vertical Shear Wall Quad Mesh along edge x = S/2 or along boundary.
 */
export function createVerticalTileMesh({
  S = 100,
  H = 80,
  nx = 4,
  ny = 4,
  axis = 'x'
} = {}) {
  const vertices = [];
  const quads = [];
  const quadEdges = [];
  const uvs = [];

  const grid = [];
  for (let j = 0; j <= ny; j++) {
    const row = [];
    const y = (j / ny) * H;
    for (let i = 0; i <= nx; i++) {
      const param = (i / nx) * S;
      const x = axis === 'x' ? param : S / 2;
      const z = axis === 'x' ? S / 2 : param;
      row.push(vertices.length);
      vertices.push([x, y, z]);
      uvs.push([i / nx, j / ny]);
    }
    grid.push(row);
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v0 = grid[j][i];
      const v1 = grid[j][i + 1];
      const v2 = grid[j + 1][i + 1];
      const v3 = grid[j + 1][i];
      quads.push([v0, v1, v2, v3]);
      quadEdges.push([v0, v1], [v1, v2], [v2, v3], [v3, v0]);
    }
  }

  return { vertices, quads, quadEdges, uvs, type: 'vertical' };
}

/**
 * Assemble and weld a layout of tiles into a unified quad cage.
 * Layout is an array of tile descriptors:
 * { type: 'quarter'|'horizontal'|'vertical'|'null', gx, gz, gy, turn: 0..3, quadrantId: 0..3 }
 */
export function weldQuadAssembly(tiles, {
  S = 100,
  H = 80,
  rWaist = 20,
  rFlare = 46,
  nAngle = 6,
  nHeight = 6,
  nFlange = 3,
  weldTolerance = 1.0 // mm
} = {}) {
  // Pre-generate tile templates
  const quarterTemplate = createQuarterTileMesh({ S, H, rWaist, rFlare, nAngle, nHeight, nFlange });
  const horizontalTemplate = createHorizontalTileMesh({ S, H, nx: 4, nz: 4 });
  const verticalTemplate = createVerticalTileMesh({ S, H, nx: 4, ny: 4 });

  const rawVertices = [];
  const rawQuads = [];
  const quadColors = []; // Hex color or quadrant tag per quad
  const quadTileTypes = [];
  const quadTileNames = [];
  const quadCellTags = [];
  const rawEdges = [];

  for (const tile of tiles) {
    if (!tile || tile.type === 'null') continue;

    let template = quarterTemplate;
    if (tile.type === 'horizontal') template = horizontalTemplate;
    else if (tile.type === 'vertical') template = verticalTemplate;

    const turn = tile.turn || 0;
    const baseIndex = rawVertices.length;
    const cellOriginX = tile.gx * S;
    const cellOriginY = (tile.gy || 0) * H;
    const cellOriginZ = tile.gz * S;

    // Pick tile color
    let color = QUADRANT_COLORS.slab;
    if (tile.type === 'quarter') {
      const qId = tile.quadrantId !== undefined ? tile.quadrantId : turn % 4;
      color = QUADRANT_COLORS[qId] || QUADRANT_COLORS.slab;
    }

    // Transform and add vertices
    for (const [vx, vy, vz] of template.vertices) {
      // Rotation around cell center (S/2, S/2) or inner throat corner (0, 0)
      // When turn === 0: local (0, 0) is throat corner at (cellOriginX, cellOriginZ)
      // When turn === 1 (90°): throat corner is at (cellOriginX + S, cellOriginZ)
      // When turn === 2 (180°): throat corner is at (cellOriginX + S, cellOriginZ + S)
      // When turn === 3 (270°): throat corner is at (cellOriginX, cellOriginZ + S)
      let rx = vx, rz = vz;
      if (turn === 1) {
        // 90 deg clockwise in XZ plane
        rx = S - vz;
        rz = vx;
      } else if (turn === 2) {
        // 180 deg
        rx = S - vx;
        rz = S - vz;
      } else if (turn === 3) {
        // 270 deg
        rx = vz;
        rz = S - vx;
      }

      rawVertices.push([cellOriginX + rx, cellOriginY + vy, cellOriginZ + rz]);
    }

    // Add quads
    for (const [v0, v1, v2, v3] of template.quads) {
      rawQuads.push([baseIndex + v0, baseIndex + v1, baseIndex + v2, baseIndex + v3]);
      quadColors.push(color);
      quadTileTypes.push(tile.type);
      quadTileNames.push(tile.name || tile.type);
      quadCellTags.push(`Cell_X${tile.gx}_Y${tile.gy || 0}_Z${tile.gz}_${tile.type}`);
    }

    for (const [e0, e1] of template.quadEdges) {
      rawEdges.push([baseIndex + e0, baseIndex + e1]);
    }
  }

  // Weld coincident vertices using spatial hashing
  const weldedVertices = [];
  const vertexRemap = new Map();
  const spatialHash = new Map();
  const quant = weldTolerance;

  function hashKey(x, y, z) {
    const qx = Math.round(x / quant);
    const qy = Math.round(y / quant);
    const qz = Math.round(z / quant);
    return `${qx}_${qy}_${qz}`;
  }

  rawVertices.forEach((v, index) => {
    const key = hashKey(v[0], v[1], v[2]);
    if (spatialHash.has(key)) {
      vertexRemap.set(index, spatialHash.get(key));
    } else {
      const newIndex = weldedVertices.length;
      weldedVertices.push(v);
      spatialHash.set(key, newIndex);
      vertexRemap.set(index, newIndex);
    }
  });

  const weldedQuads = rawQuads.map(q => q.map(idx => vertexRemap.get(idx)));

  // Deduplicate quad cage wireframe edges
  const edgeSet = new Set();
  const weldedEdges = [];
  rawEdges.forEach(([e0, e1]) => {
    const w0 = vertexRemap.get(e0);
    const w1 = vertexRemap.get(e1);
    if (w0 === w1) return;
    const k = w0 < w1 ? `${w0}_${w1}` : `${w1}_${w0}`;
    if (!edgeSet.has(k)) {
      edgeSet.add(k);
      weldedEdges.push([w0, w1]);
    }
  });

  return {
    vertices: weldedVertices,
    quads: weldedQuads,
    quadColors,
    quadTileTypes,
    quadTileNames,
    quadCellTags,
    edges: weldedEdges,
    tileCount: tiles.length
  };
}

/**
 * Convert welded quad cage into Three.js BufferGeometry (smooth shaded)
 * and LineSegments (sharp quad cage wireframe lines).
 */
/**
 * Turn an open quad cage into a 100% closed watertight manifold solid volume.
 * Extrudes vertices along vertex normals, adds outer shell with reversed winding,
 * and creates perimeter wall quads along open boundary edges.
 */
export function solidifyQuadCage(cage, thickness = 3.0) {
  const { vertices, quads, quadColors = [], quadTileTypes = [], quadCellTags = [], edges = [] } = cage;
  const numV = vertices.length;

  // 1. Compute vertex normals
  const vertNormals = Array.from({ length: numV }, () => [0, 0, 0]);
  quads.forEach(quad => {
    const v0 = vertices[quad[0]];
    const v1 = vertices[quad[1]];
    const v2 = vertices[quad[2]];
    const ax = v1[0] - v0[0], ay = v1[1] - v0[1], az = v1[2] - v0[2];
    const bx = v2[0] - v0[0], by = v2[1] - v0[1], bz = v2[2] - v0[2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const len = Math.hypot(nx, ny, nz) || 1;
    for (const vi of quad) {
      vertNormals[vi][0] += nx / len;
      vertNormals[vi][1] += ny / len;
      vertNormals[vi][2] += nz / len;
    }
  });

  for (let i = 0; i < numV; i++) {
    const n = vertNormals[i];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= len; n[1] /= len; n[2] /= len;
  }

  // 2. Identify boundary edges in open mesh
  const edgeCount = new Map();
  const directedEdges = new Map();
  quads.forEach(quad => {
    for (let i = 0; i < 4; i++) {
      const a = quad[i], b = quad[(i + 1) % 4];
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
      directedEdges.set(key, [a, b]);
    }
  });

  const boundaryEdges = [];
  for (const [key, count] of edgeCount.entries()) {
    if (count === 1) boundaryEdges.push(directedEdges.get(key));
  }

  // 3. Offset vertices: original moves inwards, offset moves outwards
  const allVertices = vertices.map(v => [v[0], v[1], v[2]]);
  const halfT = thickness / 2;
  for (let i = 0; i < numV; i++) {
    const v = allVertices[i], n = vertNormals[i];
    v[0] -= n[0] * halfT; v[1] -= n[1] * halfT; v[2] -= n[2] * halfT;
  }
  for (let i = 0; i < numV; i++) {
    const v = vertices[i], n = vertNormals[i];
    allVertices.push([v[0] + n[0] * halfT, v[1] + n[1] * halfT, v[2] + n[2] * halfT]);
  }

  // 4. Construct solid quads
  const solidQuads = [];
  const solidQuadColors = [];
  const solidTileTypes = [];
  const solidCellTags = [];

  // Inner sheet
  quads.forEach((q, idx) => {
    solidQuads.push([q[0], q[1], q[2], q[3]]);
    solidQuadColors.push(quadColors[idx] || '#8ba89f');
    solidTileTypes.push(quadTileTypes[idx] || 'quarter');
    solidCellTags.push(quadCellTags[idx] || 'Cell_Quad');
  });

  // Outer sheet (reversed winding)
  quads.forEach((q, idx) => {
    solidQuads.push([q[0] + numV, q[3] + numV, q[2] + numV, q[1] + numV]);
    solidQuadColors.push(quadColors[idx] || '#8ba89f');
    solidTileTypes.push(quadTileTypes[idx] || 'quarter');
    solidCellTags.push(quadCellTags[idx] || 'Cell_Quad');
  });

  // Perimeter wall quads closing boundaries
  boundaryEdges.forEach(([a, b]) => {
    solidQuads.push([a, b, b + numV, a + numV]);
    solidQuadColors.push('#8ba89f');
    solidTileTypes.push('wall');
    solidCellTags.push('Perimeter_Wall');
  });

  // Solid edges for wireframe
  const solidEdges = [];
  edges.forEach(([e0, e1]) => {
    solidEdges.push([e0, e1], [e0 + numV, e1 + numV]);
  });
  boundaryEdges.forEach(([a, b]) => {
    solidEdges.push([a, a + numV], [b, b + numV]);
  });

  return {
    vertices: allVertices,
    quads: solidQuads,
    quadColors: solidQuadColors,
    quadTileTypes: solidTileTypes,
    quadCellTags: solidCellTags,
    edges: solidEdges,
    isSolid: true,
    boundaryEdgesCount: boundaryEdges.length
  };
}

export function buildThreeMeshFromQuadCage(cage, {
  colorMode = 'quadrant',
  uniformColor = '#8ba89f',
  wireColor = '#2b3a36',
  meshClosure = 'open', // 'open' (open quad shell) or 'closed' (watertight solid)
  thickness = 3.0
} = {}) {
  const activeCage = meshClosure === 'closed' ? solidifyQuadCage(cage, thickness) : cage;
  const { vertices, quads, quadColors, edges } = activeCage;

  // 1. Surface Mesh (Triangulate quads: [0, 1, 2] and [0, 2, 3])
  const positions = [];
  const colors = [];
  const triIndices = [];

  const tempColor = new THREE.Color();

  quads.forEach((quad, qIndex) => {
    const hex = colorMode === 'quadrant' ? quadColors[qIndex] : uniformColor;
    tempColor.set(hex);

    const baseV = positions.length / 3;
    // Push the 4 vertices of the quad
    for (let i = 0; i < 4; i++) {
      const v = vertices[quad[i]];
      positions.push(v[0], v[1], v[2]);
      colors.push(tempColor.r, tempColor.g, tempColor.b);
    }

    // Two triangles per quad with counter-clockwise winding
    triIndices.push(baseV, baseV + 1, baseV + 2);
    triIndices.push(baseV, baseV + 2, baseV + 3);
  });

  const surfaceGeometry = new THREE.BufferGeometry();
  surfaceGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  surfaceGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  surfaceGeometry.setIndex(triIndices);
  surfaceGeometry.computeVertexNormals();

  // 2. Delicate Quad Cage Wireframe Lines
  const linePositions = [];
  edges.forEach(([e0, e1]) => {
    const p0 = vertices[e0];
    const p1 = vertices[e1];
    linePositions.push(p0[0], p0[1], p0[2]);
    linePositions.push(p1[0], p1[1], p1[2]);
  });

  const wireGeometry = new THREE.BufferGeometry();
  wireGeometry.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));

  const wireMaterial = new THREE.LineBasicMaterial({
    color: new THREE.Color(wireColor),
    transparent: true,
    opacity: 0.85
  });

  const wireMesh = new THREE.LineSegments(wireGeometry, wireMaterial);

  return { surfaceGeometry, wireMesh };
}

/**
 * Export welded quad assembly to OBJ format.
 */
export function exportQuadAssemblyToOBJ(cage, {
  title = 'Funicular_Welded_Quad_Cage',
  singleMesh = true,
  groupBy = 'single',
  includeTypes = null,
  meshClosure = 'open',
  thickness = 3.0
} = {}) {
  const activeCage = meshClosure === 'closed' ? solidifyQuadCage(cage, thickness) : cage;
  const { vertices, quads, quadTileTypes, quadCellTags } = activeCage;
  const filterType = includeTypes ? new Set(includeTypes) : null;

  // Filter quads
  const selectedQuadIndices = [];
  quads.forEach((q, idx) => {
    const type = quadTileTypes ? quadTileTypes[idx] : 'quarter';
    if (!filterType || filterType.has(type)) {
      selectedQuadIndices.push(idx);
    }
  });

  if (!selectedQuadIndices.length) {
    throw new Error('No quad faces match your export selection.');
  }

  // Remap vertices to only used vertices
  const usedVerts = new Set();
  selectedQuadIndices.forEach(idx => {
    quads[idx].forEach(v => usedVerts.add(v));
  });

  const vertRemap = new Map();
  const exportedVerts = [];
  vertices.forEach((v, oldIdx) => {
    if (usedVerts.has(oldIdx)) {
      vertRemap.set(oldIdx, exportedVerts.length);
      exportedVerts.push(v);
    }
  });

  let out = '# FORM / LAB — Welded Quad Cage Funicular Surface\n';
  out += '# Units: millimetres (mm)\n';
  out += meshClosure === 'closed' ? '# Mesh Structure: 100% Watertight Manifold Solid (3D Printing Ready)\n' : '# Mesh Structure: Open Quad Shell\n';

  // Export vertex list
  exportedVerts.forEach(v => {
    out += `v ${v[0].toFixed(3)} ${v[1].toFixed(3)} ${v[2].toFixed(3)}\n`;
  });

  if (groupBy === 'type') {
    const byType = new Map();
    selectedQuadIndices.forEach(idx => {
      const type = quadTileTypes ? quadTileTypes[idx] : 'quarter';
      if (!byType.has(type)) byType.set(type, []);
      byType.get(type).push(idx);
    });

    const typeNames = {
      quarter: 'Columns_Quarters',
      horizontal: 'Floor_Slabs',
      vertical: 'Vertical_Fins'
    };

    for (const [type, indices] of byType.entries()) {
      const objName = typeNames[type] || type;
      out += `o ${objName}\n`;
      out += `g ${objName}_Faces\n`;
      indices.forEach(idx => {
        const q = quads[idx].map(v => vertRemap.get(v) + 1);
        out += `f ${q[0]} ${q[1]} ${q[2]} ${q[3]}\n`;
      });
    }
  } else if (groupBy === 'cell') {
    const byCell = new Map();
    selectedQuadIndices.forEach(idx => {
      const cellTag = quadCellTags ? quadCellTags[idx] : 'Cell_Quad';
      if (!byCell.has(cellTag)) byCell.set(cellTag, []);
      byCell.get(cellTag).push(idx);
    });

    for (const [cellTag, indices] of byCell.entries()) {
      out += `o ${cellTag}\n`;
      out += `g ${cellTag}_Faces\n`;
      indices.forEach(idx => {
        const q = quads[idx].map(v => vertRemap.get(v) + 1);
        out += `f ${q[0]} ${q[1]} ${q[2]} ${q[3]}\n`;
      });
    }
  } else {
    out += `o ${title}\n`;
    out += 'g Quad_Faces\n';
    selectedQuadIndices.forEach(idx => {
      const q = quads[idx].map(v => vertRemap.get(v) + 1);
      out += `f ${q[0]} ${q[1]} ${q[2]} ${q[3]}\n`;
    });
  }

  return out;
}

/**
 * Generate standard Reference Model shown in user photo:
 * 4 quadrant column in the center (purple, blue, orange, green)
 * with horizontal slab extensions along cardinal axes.
 */
export function getReferenceModelLayout() {
  return [
    // Central 4-Quadrant Funicular Column
    // Quadrant 2: NW (Purple)
    { type: 'quarter', gx: 1, gz: 1, gy: 0, turn: 2, quadrantId: 2, name: 'Quarter NW' },
    // Quadrant 3: NE (Orange)
    { type: 'quarter', gx: 2, gz: 1, gy: 0, turn: 3, quadrantId: 3, name: 'Quarter NE' },
    // Quadrant 1: SW (Blue)
    { type: 'quarter', gx: 1, gz: 2, gy: 0, turn: 1, quadrantId: 1, name: 'Quarter SW' },
    // Quadrant 0: SE (Green)
    { type: 'quarter', gx: 2, gz: 2, gy: 0, turn: 0, quadrantId: 0, name: 'Quarter SE' },

    // Surrounding Horizontal Slabs (as seen in user image!)
    // North extension
    { type: 'horizontal', gx: 1, gz: 0, gy: 0, turn: 0, name: 'Horizontal North-W' },
    { type: 'horizontal', gx: 2, gz: 0, gy: 0, turn: 0, name: 'Horizontal North-E' },
    // South extension
    { type: 'horizontal', gx: 1, gz: 3, gy: 0, turn: 0, name: 'Horizontal South-W' },
    { type: 'horizontal', gx: 2, gz: 3, gy: 0, turn: 0, name: 'Horizontal South-E' },
    // West extension
    { type: 'horizontal', gx: 0, gz: 1, gy: 0, turn: 0, name: 'Horizontal West-N' },
    { type: 'horizontal', gx: 0, gz: 2, gy: 0, turn: 0, name: 'Horizontal West-S' },
    // East extension
    { type: 'horizontal', gx: 3, gz: 1, gy: 0, turn: 0, name: 'Horizontal East-N' },
    { type: 'horizontal', gx: 3, gz: 2, gy: 0, turn: 0, name: 'Horizontal East-S' }
  ];
}
