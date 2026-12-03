import { generateMultiPipe, generateOrthogonalTile } from './multipipe.js';
import { rotateByQuaternion } from './export-3dm.js';

export const tileColour = valency => ({ 2: '#06b6d4', 3: '#8b5cf6', 4: '#f59e0b' })[valency] || '#64748b';

export const TILE_DESIGN_DEFAULTS = {
  generator: 'ortho', // 'ortho' | 'multipipe'
  // Orthogonal surfaces -> Catmull-Clark parameters
  orthoHub: 48,
  orthoPort: 40,
  orthoSegs: 1,
  orthoFlush: true,
  orthoCaps: 'off',
  orthoSubd: 0,
  // Grasshopper MultiPipe parameters
  nodeSize: 19,
  strutSize: 0.85,
  endOffset: 1.0,
  segments: 1,
  kinkAngle: 32,
  cubeFit: 0.5,
  caps: 'flat',
  multipipeOutput: 'subd',
  subdLevel: 2,
};

export function readTileDesign() {
  try {
    const saved = JSON.parse(localStorage.getItem('seamform-multipipe-params-v1') || '{}') || {};
    return {
      ...TILE_DESIGN_DEFAULTS,
      ...saved,
      multipipeOutput: saved.multipipeOutput ?? (saved.subdLevel === 0 ? 'mesh' : 'subd'),
      subdLevel: saved.subdLevel || TILE_DESIGN_DEFAULTS.subdLevel,
    };
  } catch {
    return { ...TILE_DESIGN_DEFAULTS };
  }
}

export function tileSubdivisionLevel(params) {
  if (params.generator === 'ortho') return params.orthoSubd;
  if (params.multipipeOutput === 'mesh') return 0;
  return params.subdLevel ?? TILE_DESIGN_DEFAULTS.subdLevel;
}

export function buildDesignedTile(lines, params, effSubd = tileSubdivisionLevel(params)) {
  const isOrtho = params.generator === 'ortho';
  const mpOpts = {
    nodeSize: params.nodeSize,
    strutSize: params.strutSize,
    endOffset: params.endOffset,
    segments: params.segments,
    kinkAngle: params.kinkAngle,
    cubeFit: params.cubeFit,
    caps: params.caps,
    subdLevel: effSubd,
    unitScale: 0.001,
  };

  const orthoOpts = {
    hubSize: params.orthoHub,
    portSize: params.orthoPort,
    segments: params.orthoSegs,
    caps: params.orthoCaps,
    faceFlush: params.orthoFlush,
    subdLevel: effSubd,
    unitScale: 0.001,
  };

  return isOrtho ? generateOrthogonalTile(lines, orthoOpts) : generateMultiPipe(lines, mpOpts);
}

export function buildDesignedAssembly(snapshot, params) {
  const { cells, modules, size } = snapshot;
  const level = tileSubdivisionLevel(params);
  const effSubd = cells.length > 80 ? Math.min(level, 2) : level;
  const library = new Map(modules.map(module => [module.id, module]));
  const prototypes = new Map();
  const verts = [];
  const indices = [];
  const faces = [];
  const allLines = [];
  for (const cell of cells) {
    const id = cell.module || cell.key;
    const lines = library.get(id)?.geometry?.lines;
    if (!lines?.length) continue;
    if (!prototypes.has(id)) {
      prototypes.set(id, buildDesignedTile(lines.map(line => ({
        a: line.a.map(value => value * size),
        b: line.b.map(value => value * size),
      })), params, effSubd));
    }
    const { verts: local, indices: triangles, faces: quads } = prototypes.get(id);
    const offset = verts.length;
    const centre = [cell.x + 0.5 - snapshot.nx / 2, cell.y + 0.5, cell.z + 0.5 - snapshot.nz / 2];
    const place = point => rotateByQuaternion(point, cell.quaternion).map((value, axis) => value + centre[axis] * size);
    for (const vertex of local) verts.push(place(vertex));
    for (const face of quads) faces.push(face.map(index => index + offset));
    for (const line of lines) allLines.push({
      a: place(line.a.map(value => value * size)),
      b: place(line.b.map(value => value * size)),
    });
    for (const index of triangles) indices.push(index + offset);
  }
  return { verts, indices, faces, allLines };
}

export function assemblyCellPoint(point, cell, snapshot) {
  const origin = [cell.x + .5 - snapshot.nx / 2, cell.y + .5, cell.z + .5 - snapshot.nz / 2];
  return rotateByQuaternion(point, cell.quaternion).map((value,axis)=>(value+origin[axis])*snapshot.size);
}

export function buildWeldedTileNetwork(lines, params, cellCount) {
  const level = tileSubdivisionLevel(params);
  return buildDesignedTile(lines, params, cellCount > 80 ? Math.min(level, 2) : level);
}
