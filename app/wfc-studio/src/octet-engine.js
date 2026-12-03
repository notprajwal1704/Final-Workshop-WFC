/**
 * octet-engine.js
 * Space-Filling Octet-Truss Tetrahedral & Octahedral Lattice & WFC Solver
 * 
 * In nature (FCC crystal lattice & space-filling tetrahedral-octahedral honeycomb):
 * - Regular tetrahedra (4 equilateral triangular faces) and regular octahedra (8 equilateral triangular faces)
 * - Every triangular face of a tetrahedron aligns flush and coincident with a triangular face of the adjacent octahedron (3 shared vertices, 0 gap).
 * - Every square face of a cube aligns flush with a square face of the adjacent cube (4 shared vertices, 0 gap).
 */

import * as THREE from 'three';
import { vec, SeededPRNG } from './wfc-cellular-engine.js';
import { buildPolyhedronGeometry } from './wfc-cellular-geometry.js';

export const OCTET_MODULE_DEFS = [
  {
    id: 'oct_strut',
    name: 'Octet Truss Strut',
    role: 'structural',
    kind: 'strut',
    color: '#0284c7', // Sky Blue
    weight: 120,
    prob: 65,
    faceSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT'],
    octaSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT'],
    description: 'Edge-aligned space-frame truss members.'
  },
  {
    id: 'oct_hub',
    name: 'Octet Node Hub',
    role: 'connector',
    kind: 'hub',
    color: '#10b981', // Emerald
    weight: 60,
    prob: 40,
    faceSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT'],
    octaSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT'],
    description: 'Central spherical/polyhedral junction node.'
  },
  {
    id: 'oct_octa_solid',
    name: 'Faceted Octa Shell',
    role: 'enclosure',
    kind: 'octa',
    color: '#f59e0b', // Amber
    weight: 50,
    prob: 35,
    faceSockets: ['SOLID', 'SOLID', 'SOLID', 'SOLID'],
    octaSockets: ['SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID'],
    description: 'Solid massing polyhedron with 8 flush triangular faces.'
  },
  {
    id: 'oct_tetra_solid',
    name: 'Faceted Tetra Shell',
    role: 'enclosure',
    kind: 'tetra',
    color: '#ec4899', // Pink
    weight: 50,
    prob: 35,
    faceSockets: ['SOLID', 'SOLID', 'SOLID', 'SOLID'],
    octaSockets: ['SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID'],
    description: 'Solid massing polyhedron with 4 flush triangular faces.'
  },
  {
    id: 'oct_void',
    name: 'Octet Void (Air)',
    role: 'void',
    kind: 'void',
    color: '#94a3b8', // Slate
    weight: 0,
    prob: 0,
    faceSockets: ['VOID', 'VOID', 'VOID', 'VOID'],
    octaSockets: ['VOID', 'VOID', 'VOID', 'VOID', 'VOID', 'VOID', 'VOID', 'VOID'],
    description: 'Empty negative air space.'
  },
  // Backward compatibility aliases
  {
    id: 'octet_strut',
    name: 'Octet Truss Strut',
    role: 'structural',
    kind: 'strut',
    color: '#0284c7',
    weight: 120,
    faceSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT'],
    octaSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT'],
    description: 'Edge-aligned space-frame truss members.'
  },
  {
    id: 'octet_hub',
    name: 'Octet Node Hub',
    role: 'connector',
    kind: 'hub',
    color: '#10b981',
    weight: 60,
    faceSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT'],
    octaSockets: ['STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT', 'STRUT'],
    description: 'Central spherical/polyhedral junction node.'
  },
  {
    id: 'octet_tetra_solid',
    name: 'Solid Polyhedral Block',
    role: 'enclosure',
    kind: 'tetra',
    color: '#f59e0b',
    weight: 40,
    faceSockets: ['SOLID', 'SOLID', 'SOLID', 'SOLID'],
    octaSockets: ['SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID', 'SOLID'],
    description: 'Dense faceted massing polyhedron with flush triangular faces.'
  },
  {
    id: 'octet_void',
    name: 'Octet Void (Air)',
    role: 'void',
    kind: 'void',
    color: '#334155',
    weight: 0,
    faceSockets: ['VOID', 'VOID', 'VOID', 'VOID'],
    octaSockets: ['VOID', 'VOID', 'VOID', 'VOID', 'VOID', 'VOID', 'VOID', 'VOID'],
    description: 'Empty negative space / opening.'
  }
];

export const OCTET_SOCKET_COMPATIBILITY = {
  'STRUT': ['STRUT', 'VOID'],
  'SOLID': ['SOLID'],
  'VOID': ['VOID', 'STRUT']
};

/**
 * Generate Space-Filling Analytical Octet-Truss Honeycomb Lattice
 * Guarantees that every contacting triangular face is 100% coincident with 0 gap.
 */
export function generateOctetLattice({
  cols = 3,
  rows = 3,
  layers = 2,
  edgeLength = 2.0
}) {
  const cells = [];
  const cellMap = new Map();
  const hScale = edgeLength / Math.SQRT2;

  // 1. Generate regular tetrahedra in subcubes
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < layers; y++) {
      for (let z = 0; z < rows; z++) {
        const isEven = (x + y + z) % 2 === 0;
        let v;
        if (isEven) {
          v = [
            [x, y, z],
            [x + 1, y + 1, z],
            [x + 1, y, z + 1],
            [x, y + 1, z + 1]
          ];
        } else {
          v = [
            [x + 1, y, z],
            [x, y + 1, z],
            [x, y, z + 1],
            [x + 1, y + 1, z + 1]
          ];
        }

        const sv = v.map(p => [p[0] * hScale, p[1] * hScale, p[2] * hScale]);
        const cx = (x + 0.5) * hScale;
        const cy = (y + 0.5) * hScale;
        const cz = (z + 0.5) * hScale;

        // 4 triangular faces
        const faceIndices = isEven ? [
          [0, 1, 2], [0, 2, 3], [0, 3, 1], [1, 3, 2]
        ] : [
          [0, 2, 1], [0, 3, 2], [0, 1, 3], [1, 2, 3]
        ];

        const faces = faceIndices.map((f, fIdx) => {
          const tri = [sv[f[0]], sv[f[1]], sv[f[2]]];
          const fc = [
            (tri[0][0] + tri[1][0] + tri[2][0]) / 3,
            (tri[0][1] + tri[1][1] + tri[2][1]) / 3,
            (tri[0][2] + tri[1][2] + tri[2][2]) / 3
          ];
          // Outward normal
          const u = vec.sub(tri[1], tri[0]);
          const w = vec.sub(tri[2], tri[0]);
          let fn = vec.norm(vec.cross(u, w));
          if (vec.dot(fn, vec.sub(fc, [cx, cy, cz])) < 0) {
            fn = vec.mul(fn, -1);
          }
          return {
            index: fIdx,
            vertices: tri,
            normal: fn,
            center: fc,
            neighborId: -1,
            neighborFaceIndex: -1
          };
        });

        const cellId = cells.length;
        cells.push({
          id: cellId,
          type: 'tetrahedron',
          isOcta: false,
          faceCount: 4,
          centroid: [cx, cy, cz],
          vertices: sv,
          faces,
          neighbors: []
        });
        cellMap.set(`tet_${x}_${y}_${z}`, cellId);
      }
    }
  }

  // 2. Generate regular octahedra at internal lattice nodes where 8 tetrahedra meet
  for (let x = 1; x < cols; x++) {
    for (let y = 0; y < layers; y++) {
      for (let z = 0; z < rows; z++) {
        if ((x + y + z) % 2 === 1) {
          const ov = [
            [x + 1, y, z],
            [x - 1, y, z],
            [x, y + 1, z],
            [x, y - 1, z],
            [x, y, z + 1],
            [x, y, z - 1]
          ];
          const sov = ov.map(p => [p[0] * hScale, p[1] * hScale, p[2] * hScale]);
          const cx = x * hScale;
          const cy = y * hScale;
          const cz = z * hScale;

          // 8 triangular faces
          const octFacesIdx = [
            [0, 2, 4], [0, 4, 3], [0, 3, 5], [0, 5, 2],
            [1, 4, 2], [1, 3, 4], [1, 5, 3], [1, 2, 5]
          ];

          const faces = octFacesIdx.map((f, fIdx) => {
            const tri = [sov[f[0]], sov[f[1]], sov[f[2]]];
            const fc = [
              (tri[0][0] + tri[1][0] + tri[2][0]) / 3,
              (tri[0][1] + tri[1][1] + tri[2][1]) / 3,
              (tri[0][2] + tri[1][2] + tri[2][2]) / 3
            ];
            const u = vec.sub(tri[1], tri[0]);
            const w = vec.sub(tri[2], tri[0]);
            let fn = vec.norm(vec.cross(u, w));
            if (vec.dot(fn, vec.sub(fc, [cx, cy, cz])) < 0) {
              fn = vec.mul(fn, -1);
            }
            return {
              index: fIdx,
              vertices: tri,
              normal: fn,
              center: fc,
              neighborId: -1,
              neighborFaceIndex: -1
            };
          });

          const cellId = cells.length;
          cells.push({
            id: cellId,
            type: 'octahedron',
            isOcta: true,
            faceCount: 8,
            centroid: [cx, cy, cz],
            vertices: sov,
            faces,
            neighbors: []
          });
          cellMap.set(`oct_${x}_${y}_${z}`, cellId);
        }
      }
    }
  }

  // 3. Connect exact face-to-face adjacencies with 0 gap tolerance
  let matchedFaces = 0;
  for (let i = 0; i < cells.length; i++) {
    const c1 = cells[i];
    for (let j = i + 1; j < cells.length; j++) {
      const c2 = cells[j];
      for (let f1 = 0; f1 < c1.faces.length; f1++) {
        for (let f2 = 0; f2 < c2.faces.length; f2++) {
          const d = vec.dist(c1.faces[f1].center, c2.faces[f2].center);
          if (d < 1e-4) {
            matchedFaces++;
            c1.faces[f1].neighborId = c2.id;
            c1.faces[f1].neighbor = c2.id;
            c1.faces[f1].neighborFaceIndex = f2;
            c2.faces[f2].neighborId = c1.id;
            c2.faces[f2].neighbor = c1.id;
            c2.faces[f2].neighborFaceIndex = f1;
            if (!c1.neighbors.includes(c2.id)) c1.neighbors.push(c2.id);
            if (!c2.neighbors.includes(c1.id)) c2.neighbors.push(c1.id);
          }
        }
      }
    }
  }

  return {
    cells,
    cellMap,
    edgeLength,
    cellCount: cells.length,
    tetraCount: cells.filter(c => !c.isOcta).length,
    octaCount: cells.filter(c => c.isOcta).length,
    matchedFaces
  };
}

/**
 * Octet-Truss Wave Function Collapse Solver
 */
export class OctetWFCSolver {
  constructor({
    lattice,
    modules = OCTET_MODULE_DEFS,
    compatibility = OCTET_SOCKET_COMPATIBILITY,
    seed = 42
  }) {
    this.lattice = lattice;
    this.modules = modules;
    this.compatibility = compatibility;
    this.random = new SeededPRNG(seed);

    this.status = 'ready'; // ready, running, solved, contradiction
    this.stepCount = 0;
    this.cellsState = new Map();
    this.initStates();
  }

  initStates() {
    this.cellsState.clear();
    this.stepCount = 0;
    this.status = 'ready';

    const allModuleIds = this.modules.map(m => m.id);

    this.lattice.cells.forEach(cell => {
      this.cellsState.set(cell.id, {
        id: cell.id,
        isOcta: cell.isOcta,
        collapsed: false,
        chosenModule: null,
        domain: new Set(allModuleIds),
        stepCollapsed: -1
      });
    });
  }

  getEntropy(cellId) {
    const s = this.cellsState.get(cellId);
    if (!s || s.collapsed) return Infinity;
    return s.domain.size;
  }

  findLowestEntropyCell() {
    let minEntropy = Infinity;
    let candidates = [];

    for (const [id, s] of this.cellsState.entries()) {
      if (s.collapsed) continue;
      const count = s.domain.size;
      if (count === 0) return { id, contradiction: true };

      if (count < minEntropy) {
        minEntropy = count;
        candidates = [id];
      } else if (count === minEntropy) {
        candidates.push(id);
      }
    }

    if (candidates.length === 0) return null;
    return { id: this.random.choice(candidates), contradiction: false };
  }

  collapseCell(cellId, forcedModuleId = null) {
    const s = this.cellsState.get(cellId);
    if (!s || s.collapsed) return false;

    let chosen = forcedModuleId;
    if (!chosen) {
      const available = Array.from(s.domain);
      if (available.length === 0) {
        this.status = 'contradiction';
        return false;
      }
      const weights = available.map(mid => {
        const def = this.modules.find(m => m.id === mid);
        return def ? (def.weight || 100) : 100;
      });
      const totalWeight = weights.reduce((a, b) => a + b, 0);
      let randVal = this.random.range(0, totalWeight);
      for (let i = 0; i < available.length; i++) {
        randVal -= weights[i];
        if (randVal <= 0) {
          chosen = available[i];
          break;
        }
      }
      if (!chosen) chosen = available[0];
    }

    s.collapsed = true;
    s.chosenModule = chosen;
    s.domain = new Set([chosen]);
    s.stepCollapsed = ++this.stepCount;

    return this.propagate(cellId);
  }

  propagate(startCellId) {
    const queue = [startCellId];
    const cellDefMap = new Map(this.lattice.cells.map(c => [c.id, c]));

    while (queue.length > 0) {
      const currId = queue.shift();
      const currState = this.cellsState.get(currId);
      const currCell = cellDefMap.get(currId);
      if (!currCell) continue;

      for (const face of currCell.faces) {
        if (face.neighborId === -1) continue;
        const nbId = face.neighborId;
        const nbState = this.cellsState.get(nbId);
        if (!nbState || nbState.collapsed) continue;

        const allowedSockets = new Set();
        for (const mid of currState.domain) {
          const modDef = this.modules.find(m => m.id === mid);
          if (!modDef) continue;
          const sockets = currCell.isOcta ? modDef.octaSockets : modDef.faceSockets;
          const sType = sockets[face.index % sockets.length];
          const compatible = this.compatibility[sType] || [sType];
          compatible.forEach(sock => allowedSockets.add(sock));
        }

        let changed = false;
        const nbCell = cellDefMap.get(nbId);
        for (const nbMid of Array.from(nbState.domain)) {
          const nbModDef = this.modules.find(m => m.id === nbMid);
          if (!nbModDef) continue;
          const nbSockets = nbCell.isOcta ? nbModDef.octaSockets : nbModDef.faceSockets;
          const nbSType = nbSockets[face.neighborFaceIndex % nbSockets.length];

          if (!allowedSockets.has(nbSType)) {
            nbState.domain.delete(nbMid);
            changed = true;
          }
        }

        if (nbState.domain.size === 0) {
          this.status = 'contradiction';
          return false;
        }

        if (changed && !queue.includes(nbId)) {
          queue.push(nbId);
        }
      }
    }

    let solved = true;
    for (const s of this.cellsState.values()) {
      if (!s.collapsed) {
        solved = false;
        break;
      }
    }
    if (solved) this.status = 'solved';
    return true;
  }

  step() {
    if (this.status === 'solved' || this.status === 'contradiction') return false;

    const next = this.findLowestEntropyCell();
    if (!next) {
      this.status = 'solved';
      return false;
    }
    if (next.contradiction) {
      this.status = 'contradiction';
      return false;
    }

    this.status = 'running';
    return this.collapseCell(next.id);
  }

  solveAll(maxSteps = 2000) {
    let steps = 0;
    while (steps < maxSteps && this.step()) {
      steps++;
    }
    return this.status === 'solved';
  }
}

/**
 * Procedural 3D Tile Geometry Generator for Octet-Truss Systems
 * Produces distinct, high-fidelity 3D structural pieces matching cube-connected studio:
 * - 'strut': Directional tubular space-frame members with flanged collars meeting adjacent cells flush with 0 gap
 * - 'hub': Central spherical node with radiating sleeve collars connecting to each triangular face
 * - 'octa' / 'tetra' / 'solid': Solid faceted polyhedral blocks with crisp planar faces
 * - 'void': Negative space (renders null)
 */
export function buildOctetTileMesh(cell, modDef, insetGap = 0.0, materialsMap = null) {
  if (!modDef) return null;
  const modId = modDef.id || '';
  const kind = modDef.kind || (
    modId.includes('strut') ? 'strut' :
    modId.includes('hub') ? 'hub' :
    modId.includes('void') ? 'void' :
    modId.includes('octa') ? 'octa' :
    modId.includes('tetra') ? 'tetra' : 'solid'
  );

  if (kind === 'void' || modId.includes('void')) {
    return null;
  }

  const colorHex = modDef.color || '#0284c7';
  let mat = materialsMap ? materialsMap.get(colorHex) : null;
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(colorHex),
      roughness: 0.28,
      metalness: 0.16,
      side: THREE.DoubleSide
    });
    if (materialsMap) materialsMap.set(colorHex, mat);
  }

  const group = new THREE.Group();
  const c = cell.centroid;

  if (kind === 'strut') {
    // 3D Space-Frame Truss Strut
    const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 10), mat);
    coreMesh.position.set(c[0], c[1], c[2]);
    coreMesh.castShadow = true;
    group.add(coreMesh);

    cell.faces.forEach(face => {
      const target = face.center;
      const dir = [target[0] - c[0], target[1] - c[1], target[2] - c[2]];
      const dist = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
      if (dist < 0.01) return;

      const strutLen = dist * (1.0 - insetGap * 0.5);
      const cylGeom = new THREE.CylinderGeometry(0.13, 0.13, strutLen, 12);
      cylGeom.translate(0, strutLen * 0.5, 0);

      const strutMesh = new THREE.Mesh(cylGeom, mat);
      strutMesh.position.set(c[0], c[1], c[2]);

      const quat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(dir[0], dir[1], dir[2]).normalize()
      );
      strutMesh.setRotationFromQuaternion(quat);
      strutMesh.castShadow = true;
      group.add(strutMesh);

      // Flanged coupling ring at the face contact plane
      const ringGeom = new THREE.TorusGeometry(0.18, 0.038, 8, 16);
      const ringMesh = new THREE.Mesh(ringGeom, mat);
      const portPos = [
        c[0] + (dir[0] / dist) * strutLen,
        c[1] + (dir[1] / dist) * strutLen,
        c[2] + (dir[2] / dist) * strutLen
      ];
      ringMesh.position.set(portPos[0], portPos[1], portPos[2]);
      ringMesh.setRotationFromQuaternion(quat);
      ringMesh.rotateX(Math.PI / 2);
      ringMesh.castShadow = true;
      group.add(ringMesh);
    });

    return group;
  }

  if (kind === 'hub') {
    // 3D Multi-Port Node Hub
    const hubMesh = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 12), mat);
    hubMesh.position.set(c[0], c[1], c[2]);
    hubMesh.castShadow = true;
    group.add(hubMesh);

    cell.faces.forEach(face => {
      const target = face.center;
      const dir = [target[0] - c[0], target[1] - c[1], target[2] - c[2]];
      const dist = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]);
      if (dist < 0.01) return;

      const sleeveLen = dist * (1.0 - insetGap * 0.5);
      const cylGeom = new THREE.CylinderGeometry(0.20, 0.24, sleeveLen, 12);
      cylGeom.translate(0, sleeveLen * 0.5, 0);

      const sleeveMesh = new THREE.Mesh(cylGeom, mat);
      sleeveMesh.position.set(c[0], c[1], c[2]);

      const quat = new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(dir[0], dir[1], dir[2]).normalize()
      );
      sleeveMesh.setRotationFromQuaternion(quat);
      sleeveMesh.castShadow = true;
      group.add(sleeveMesh);

      // End collar ring
      const collarGeom = new THREE.TorusGeometry(0.24, 0.045, 8, 16);
      const collarMesh = new THREE.Mesh(collarGeom, mat);
      const portPos = [
        c[0] + (dir[0] / dist) * sleeveLen,
        c[1] + (dir[1] / dist) * sleeveLen,
        c[2] + (dir[2] / dist) * sleeveLen
      ];
      collarMesh.position.set(portPos[0], portPos[1], portPos[2]);
      collarMesh.setRotationFromQuaternion(quat);
      collarMesh.rotateX(Math.PI / 2);
      collarMesh.castShadow = true;
      group.add(collarMesh);
    });

    return group;
  }

  // Solid faceted polyhedron shell (Octahedron or Tetrahedron)
  const geom = buildPolyhedronGeometry(cell.faces, insetGap);
  const solidMesh = new THREE.Mesh(geom, mat);
  solidMesh.castShadow = true;
  solidMesh.receiveShadow = true;
  return solidMesh;
}
