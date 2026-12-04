import { readFileSync, writeFileSync } from 'node:fs';
import { rotatePoint } from '../app/wfc-studio/src/assembly-diversity.js';
import { lineFaceConnections, jointAngles } from '../app/wfc-studio/src/line-tile-joints.js';
import { staticWorkshopResponse } from '../app/wfc-studio/src/workshop-structure.js';
import { assessOutcome } from '../app/wfc-studio/src/gravity-ranking.js';

const asset = name => new URL('../app/curve-studio/' + name, import.meta.url);
const report = JSON.parse(readFileSync(asset('workshop-seed-seven.json')));
const original = report.variants.find(variant => variant.label === 'Original Seed 7');
if (original?.snapshot.cells.length !== 20) throw Error('Original Seed 7 could not be found.');
const base = original.snapshot;
const location = [1, 2, 2];
const tileId = 'seed-seven-one-brace';
const coordinates = cell => [cell.x, cell.y, cell.z];
const same = (p, q) => p.every((v, axis) => Math.abs(v - q[axis]) < 1e-7);
const modules = new Map(base.modules.map(module => [module.id, module]));
const used = new Set(base.cells.map(cell => coordinates(cell).join()));
const connections = [
  { name: 'lower', at: [1, 1, 2], axis: 1, face: .5 },
  { name: 'upper', at: [1, 3, 2], axis: 1, face: -.5 },
  { name: 'side', at: [2, 2, 2], axis: 0, face: -.5 },
].map(({ name, at, axis, face }) => {
  const cell = base.cells.find(cell => same(coordinates(cell), at));
  if (!cell || used.has(location.join())) throw Error('The marked Seed 7 gap has moved.');
  const module = modules.get(cell.module);
  const worldLines = module.geometry.lines.map(({ a, b }) => ({
    a: rotatePoint(a, cell.quaternion), b: rotatePoint(b, cell.quaternion),
  }));
  const onFrontFace = point => Math.abs(point[2] - .5) < 1e-7;
  const lineIndex = worldLines.findIndex(({ a, b }) => onFrontFace(a) || onFrontFace(b));
  if (lineIndex < 0 || at[2] !== base.nz - 1) throw Error('Expected a free forward-facing port.');
  const endpoint = onFrontFace(worldLines[lineIndex].a) ? 'a' : 'b';
  const point = [0, 0, 0];
  point[axis] = face;
  const ports = [point];
  for (const across of [0, 1, 2].filter(value => value !== axis)) {
    for (const offset of [-.25, .25]) {
      const shifted = point.slice();
      shifted[across] = offset;
      ports.push(shifted);
    }
  }
  return { name, at, axis, face, cell, module, worldLines, lineIndex, endpoint, ports };
});

function moduleWithLines(module, id, name, lines) {
  const faceProfiles = lineFaceConnections(lines).map(face => face.map(({ point }) => point.map(value => Math.round(value * 300))));
  return {
    ...module, id, name, geometry: { ...module.geometry, lines },
    faceProfiles, sockets: faceProfiles.map(face => face.length ? 'A' : '0'),
  };
}

function candidate(ports) {
  const braceLines = [];
  const adjusted = [];
  for (const [i, connection] of connections.entries()) {
    const { at, axis, face, cell, module, name, worldLines, lineIndex, endpoint } = connection;
    const worldPort = ports[i];
    const inverse = cell.quaternion.map((value, index) => index < 3 ? -value : value);
    const localPort = rotatePoint(worldPort, inverse).map(value => Math.round(value * 1e8) / 1e8);
    const lines = module.geometry.lines.map((line, j) => j === lineIndex ? { ...line, [endpoint]: localPort } : line);
    adjusted.push(moduleWithLines(module, 'seed-seven-one-' + name, module.name + ' · brace port', lines));

    const bracePort = worldPort.map((value, k) => value + at[k] - location[k]);
    const braceLine = { a: [0, 0, 0], b: bracePort };
    const updatedWorld = worldLines.map((line, j) => j === lineIndex ? { ...line, [endpoint]: worldPort } : line);
    const direction = axis * 2 + Number(face < 0);
    const faceConnections = lineFaceConnections(updatedWorld);
    const angles = jointAngles({ faceConnections }, { faceConnections: lineFaceConnections([braceLine]) }, direction);
    if (angles.length !== 1 || angles[0] + 1e-6 < 120) return null;
    braceLines.push(braceLine);
  }
  const bracket = moduleWithLines({ valency: 3, geometry: { positions: [], indices: [], originalSize: [1, 1, 1] } },
    tileId, 'Seed 7.1 · V3 brace', braceLines);
  const cells = base.cells.map(cell => {
    const i = connections.findIndex(({ at }) => same(at, coordinates(cell)));
    if (i < 0) return cell;
    return { ...cell, module: adjusted[i].id, key: adjusted[i].id };
  });
  const [x, y, z] = location;
  cells.push({ module: tileId, key: tileId, turn: 0, quaternion: [0, 0, 0, 1], x, y, z });
  const usage = {};
  for (const cell of cells) usage[cell.module] = (usage[cell.module] || 0) + 1;
  return {
    ...base, seed: base.seed + 1, cells, usage,
    modules: [...base.modules, ...adjusted, bracket].filter(module => usage[module.id]),
    diagnostics: undefined,
    message: 'Seed 7.1 · One V3 brace added in the marked gap.',
  };
}

const screened = [];
for (const lower of connections[0].ports) for (const upper of connections[1].ports) for (const side of connections[2].ports) {
  const snapshot = candidate([lower, upper, side]);
  if (!snapshot) continue;
  try {
    const { peaks } = staticWorkshopResponse(snapshot);
    screened.push({ snapshot, peak: Math.max(...peaks) });
  } catch (error) {
    if (!(error instanceof Error)) throw error;
  }
}
screened.sort((a, b) => a.peak - b.peak);
const finalists = [];
for (const { snapshot } of screened.slice(0, 12)) {
  try { finalists.push({ snapshot, analysis: assessOutcome(snapshot) }); }
  catch (error) { if (!(error instanceof Error)) throw error; }
}
const best = finalists.sort((a, b) => a.analysis.worst - b.analysis.worst)[0];
if (!best || best.analysis.worst >= original.analysis.worst ||
    Math.max(best.analysis.peakX, best.analysis.peakZ) >= Math.max(original.analysis.peakX, original.analysis.peakZ)) {
  throw Error('The marked reinforcement did not reduce Seed 7’s peak movement and wobble.');
}
const option = {
  id: 'seed-seven-1', label: 'Seed 7.1', ...best,
  reinforcement: {
    tileId, location, joins: connections.length, originalPeak: original.analysis.worst,
    originalWobble: Math.max(original.analysis.peakX, original.analysis.peakZ),
  },
};
writeFileSync(asset('workshop-seed-seven-one.json'), JSON.stringify(option));
console.log({ compatible: screened.length, dynamic: finalists.length, baseline: original.analysis, reinforced: best.analysis });
