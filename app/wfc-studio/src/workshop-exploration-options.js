import { CUBE_ORIENTATIONS } from './cube-orientations.js';

export const groupNames = {
  rhythm: 'Floral',
  random: 'Random',
  more: 'V3 / V4 options',
  mixed: 'V2 / V3 / V4 options',
  horizontal: 'Horizontal WFC',
  presets: 'Assembly presets',
  seedSeven: 'Seed 7 variants',
};

const names = {
  rhythm: ['Single bloom', 'Paired blooms', 'Staggered blooms'],
  random: ['Mixed tile set', 'Alternate layout', 'Third layout'],
  more: ['Most V4', 'Alternate layout', 'Third layout'],
};

export const groupDimensions = (height, width = 3) => width + ' × ' + height + ' × 3';
export const rankSevenSeed = 694667228;
export const optionName = (style, index) => names[style]?.[index] || 'Option ' + (index + 1);

export function playbackOption(option) {
  if (option.animation?.steps?.length) return option;
  const { nx, nz, cells } = option.snapshot;
  const braceId = option.reinforcement?.tileId;
  const isBrace = cell => Number(Boolean(braceId) && (cell.module || cell.key) === braceId);
  const ordered = [...cells].sort((a, b) => isBrace(a) - isBrace(b) || a.y - b.y || a.z - b.z || a.x - b.x);
  return {
    ...option,
    animation: {
      placementReplay: true,
      modules: [],
      tiles: ordered.map(cell => {
        const yaw = (Number(cell.turn) || 0) * Math.PI / 4;
        return { module: cell.module || cell.key, quaternion: cell.quaternion || [0, Math.sin(yaw), 0, Math.cos(yaw)] };
      }),
      steps: ordered.map((cell, index) => [cell.x + nx * (cell.z + nz * cell.y), index]),
    },
  };
}

function asOption({ snapshot, id, label, analysis, reinforcement }) {
  const used = new Set(snapshot.cells.map(cell => cell.module || cell.key));
  const modules = snapshot.modules.filter(module => used.has(module.id));
  const byId = new Map(modules.map(module => [module.id, module.valency]));
  const mix = { 2: 0, 3: 0, 4: 0 };
  for (const cell of snapshot.cells) {
    const type = byId.get(cell.module || cell.key);
    if (type in mix) mix[type]++;
  }
  return playbackOption({ snapshot: { ...snapshot, modules }, id, label, analysis, reinforcement, metrics: { mix } });
}

async function loadRankSeven() {
  const response = await fetch('/workshop-seed-seven.json');
  if (!response.ok) throw Error('The Seed 7 comparison could not be loaded.');
  const report = await response.json();
  const variants = report.variants.map((variant, index) => asOption({
    ...variant, id: variant.label === 'Original Seed 7' ? 'seed-seven-original' : `seed-seven-trial-${index + 1}`,
  }));
  const original = variants.find(item => item.label === 'Original Seed 7');
  if (original?.snapshot.seed !== rankSevenSeed || original.snapshot.cells.length !== 20) {
    throw Error('The saved rank #7 model was not found.');
  }
  return { original, variants, report };
}

let rankSeven;
export async function loadRankSevenStoryboard(preferStiffest = false) {
  const { original, variants, report } = await (rankSeven ||= loadRankSeven().catch(error => {
    rankSeven = undefined;
    throw error;
  }));
  return { option: preferStiffest ? variants[0] : original, variants, report };
}
export function layTowerDown(option) {
  const { snapshot, animation } = option;
  if (snapshot.ny <= snapshot.nx) return option;
  const { nx, ny, nz } = snapshot;
  const halfTurn = Math.SQRT1_2;
  const rotation = ([x, y, z, w] = [0, 0, 0, 1]) => [
    (x + y) * halfTurn, (y - x) * halfTurn, (z - w) * halfTurn, (w + z) * halfTurn,
  ];
  const poseCell = cell => {
    const quaternion = rotation(cell.quaternion);
    const turn = CUBE_ORIENTATIONS.findIndex(({ quaternion: candidate }) =>
      Math.abs(quaternion.reduce((sum, value, i) => sum + value * candidate[i], 0)) > 1 - 1e-7);
    return { ...cell, x: cell.y, y: nx - 1 - cell.x, z: cell.z, quaternion,
      turn: turn >= 0 ? turn : cell.turn };
  };
  const poseIndex = index => {
    const x = index % nx, y = Math.floor(index / (nx * nz)), z = Math.floor(index / nx) % nz;
    return y + ny * (z + nz * (nx - 1 - x));
  };
  return {
    ...option, label: 'Laid tower · Seed ' + snapshot.seed, pose: 'laid',
    snapshot: {
      ...snapshot, nx: ny, ny: nx, cells: snapshot.cells.map(poseCell),
      diagnostics: undefined, message: 'Original tower placements rotated onto their side.',
    },
    animation: {
      ...animation,
      tiles: animation.tiles.map(tile => ({ ...tile, quaternion: rotation(tile.quaternion) })),
      steps: animation.steps.map(changes => changes.map((value, i) => i % 2 ? value : poseIndex(value))),
    },
  };
}

export async function loadWorkshopOptions() {
  const response = await fetch('/workshop-exploration.json');
  if (!response.ok) throw Error('The solved options could not be loaded.');
  const saved = await response.json();
  const supplemental = await Promise.allSettled([
    fetch('/workshop-presentation-presets.json').then(response => {
      if (!response.ok) throw Error('The saved assembly presets could not be loaded.');
      return response.json();
    }),
    loadRankSevenStoryboard(),
    fetch('/workshop-seed-seven-one.json').then(response => {
      if (!response.ok) throw Error('Seed 7.1 could not be loaded.');
      return response.json();
    }),
  ]);
  const [presets, seedSeven, reinforced] = supplemental;
  const groups = saved.map(group => ({ ...group, options: group.options.map(playbackOption) }));
  if (presets.status === 'fulfilled') groups.push({ style:'presets', height:6, options:presets.value.map(asOption) });
  if (seedSeven.status === 'fulfilled') {
    const { option, variants } = seedSeven.value;
    const options = [option, ...variants.filter(variant => variant !== option)];
    if (reinforced.status === 'fulfilled') options.unshift(asOption(reinforced.value));
    groups.push({ style:'seedSeven', height:option.snapshot.ny, options });
  }
  return groups;
}
