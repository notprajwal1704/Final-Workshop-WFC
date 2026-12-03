// Architectural WFC rules:
// - Dense, high-valency base for structural stability
// - Seed-specific tile-family motif coherence (less visual chaos)
// - Smooth 3D sculpting field with height-scaled empty voxels for unique vertical forms

export const DEFAULT_ARCH_RULES = {
  enabled: true,
  archetype: 'auto',  // 'auto' | 'setback' | 'helical' | 'cantilever' | 'atrium' | 'uniform'
  minBasePct: 55,     // 0..100 minimum ground-layer occupancy %
  baseV4Boost: 2.4,   // 1..4 V4 weight multiplier at y = 0
  upperVoidPct: 40,   // 0..80 empty-voxel carving intensity in upper layers
  minEmptyPct: 14,    // 0..50 minimum empty voxels % on multi-layer grids
  motifCount: 3,      // 1..10 primary tile shapes per valency (lower = less chaotic)
  coherence: 0.45,    // 0..1.5 neighbour tile-family & void clustering strength
  bottomUp: true,     // collapse lower layers before upper layers
  layerVoidPcts: '',  // optional comma-separated % per layer e.g. "0, 10, 35, 55, 70"
  customRule: '',     // optional boolean expression per solid tile e.g. "y == 0 || boundary"
};

export function parseLayerVoidPcts(raw) {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter(v => Number.isFinite(v)).map(v => Math.max(0, Math.min(95, v)));
    return nums.length ? nums : null;
  }
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const nums = raw.split(/[,\s]+/).map(s => s.trim()).filter(Boolean).map(Number).filter(v => Number.isFinite(v)).map(v => Math.max(0, Math.min(95, v)));
  return nums.length ? nums : null;
}

export function normalizeArchRules(raw) {
  const r = { ...DEFAULT_ARCH_RULES, ...(raw && typeof raw === 'object' ? raw : {}) };
  const validArchetypes = ['auto', 'setback', 'helical', 'cantilever', 'atrium', 'uniform'];
  return {
    enabled: r.enabled !== false,
    archetype: validArchetypes.includes(r.archetype) ? r.archetype : 'auto',
    minBasePct: Math.max(0, Math.min(100, Number.isFinite(Number(r.minBasePct)) ? Number(r.minBasePct) : 55)),
    baseV4Boost: Math.max(1, Math.min(4, Number.isFinite(Number(r.baseV4Boost)) ? Number(r.baseV4Boost) : 2.4)),
    upperVoidPct: Math.max(0, Math.min(80, Number.isFinite(Number(r.upperVoidPct)) ? Number(r.upperVoidPct) : 40)),
    minEmptyPct: Math.max(0, Math.min(50, Number.isFinite(Number(r.minEmptyPct)) ? Number(r.minEmptyPct) : 14)),
    motifCount: Math.max(1, Math.min(10, Math.round(Number.isFinite(Number(r.motifCount)) ? Number(r.motifCount) : 3))),
    coherence: Math.max(0, Math.min(1.5, Number.isFinite(Number(r.coherence)) ? Number(r.coherence) : 0.45)),
    bottomUp: r.bottomUp !== false,
    layerVoidPcts: typeof r.layerVoidPcts === 'string' ? r.layerVoidPcts.slice(0, 200) : '',
    customRule: typeof r.customRule === 'string' ? r.customRule.trim().slice(0, 600) : '',
  };
}

function hashUnit(a, b = 0, c = 0) {
  const s = Math.sin(a * 12.9898 + b * 78.233 + c * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

// Build a deterministic architectural profile for a given seed & module pool
export function createArchitecturalProfile(config, seed) {
  if (!config.faceMatch) return null;
  const rules = normalizeArchRules(config.archRules);
  if (!rules.enabled) return null;

  const { nx, ny, nz } = config.grid;
  const s = (seed | 0) * 0.000137 + 1.2345;

  // Choose sculpting archetype (either user-selected or deterministic per seed)
  const archetypeIndex = Math.abs(Math.floor(hashUnit(s, 7.1, 3.3) * 4)) % 4;
  const archetype = rules.archetype === 'auto'
    ? ['setback', 'helical', 'cantilever', 'atrium'][archetypeIndex]
    : rules.archetype;

  const angle = hashUnit(s, 11.7, 5.9) * Math.PI * 2;
  const dirX = Math.cos(angle);
  const dirZ = Math.sin(angle);
  const twist = (hashUnit(s, 19.3, 2.7) > 0.5 ? 1 : -1) * (1.4 + hashUnit(s, 23.1, 8.3) * 1.4);
  const leanX = (hashUnit(s, 29.5, 4.1) - 0.5) * 0.7;
  const leanZ = (hashUnit(s, 31.7, 6.3) - 0.5) * 0.7;

  // Pick a cohesive architectural vocabulary: primary tile modules per valency
  const solidModules = config.modules
    .map((m, idx) => ({ idx, valency: m.valency || 3, kind: m.kind, enabled: m.enabled && m.weight > 0 }))
    .filter(m => m.enabled && m.kind !== 'void');

  const motifBoost = new Map();
  const byVal = new Map();
  for (const m of solidModules) {
    if (!byVal.has(m.valency)) byVal.set(m.valency, []);
    byVal.get(m.valency).push(m.idx);
  }
  for (const [valency, indices] of byVal) {
    const sorted = indices
      .map(idx => ({ idx, score: hashUnit(s + valency * 3.1, idx + 1, 17.3) }))
      .sort((a, b) => a.score - b.score);
    const keepCount = Math.min(sorted.length, valency === 4 ? rules.motifCount : Math.max(1, rules.motifCount - 1));
    const focusRatio = rules.motifCount >= 9 ? 1.0 : 3.2;
    const fallbackRatio = rules.motifCount >= 9 ? 1.0 : 0.35;
    sorted.forEach((item, rank) => {
      motifBoost.set(item.idx, rank < keepCount ? focusRatio : fallbackRatio);
    });
  }

  return {
    rules,
    archetype,
    dirX,
    dirZ,
    twist,
    leanX,
    leanZ,
    motifBoost,
    coherence: rules.coherence,
    bottomUp: rules.bottomUp,
    nx,
    ny,
    nz,
  };
}

// Compute solid-tile multiplier at cell (x, y, z) for dense base & vertical order
export function solidCellMultiplier(profile, module, moduleIndex, variant, x, y, z) {
  if (!profile) return 1;
  const { ny, motifBoost, rules } = profile;
  const h = ny > 1 ? y / (ny - 1) : 0;
  const valency = module.valency || 3;
  let mult = motifBoost.get(moduleIndex) ?? 1;
  const v4Base = rules.baseV4Boost;

  // Vertical structural valency progression:
  // Dense, multi-branch V4 anchors at the base -> cleaner V3/V2 expression higher up
  if (y === 0) {
    if (valency === 4) mult *= v4Base;
    else if (valency === 3) mult *= 1.05;
    else mult *= 0.4;
    if (v4Base > 1.1) {
      const lateralSockets = [0, 1, 4, 5].filter(d => variant.sockets[d] !== '0').length;
      if (variant.sockets[2] !== '0') mult *= 1.35;
      if (lateralSockets >= 2) mult *= 1.35;
    }
  } else if (h < 0.35) {
    if (valency === 4) mult *= 1 + (v4Base - 1) * 0.45;
    else if (valency === 3) mult *= 1.15;
    else mult *= 0.65;
  } else if (h < 0.7) {
    if (valency === 3) mult *= 1.45;
    else if (valency === 4) mult *= 0.9;
    else mult *= 1.0;
  } else {
    if (valency === 3) mult *= 1.5;
    else if (valency === 2) mult *= 1.35;
    else mult *= 0.65;
  }

  return mult;
}

// Target empty-voxel probability (0..0.78) at cell (x, y, z)
// Low at base (dense stable foundation), sculpted & tapering higher up.
export function targetVoidRatio(profile, x, y, z, config) {
  if (!profile) return 0;
  const { nx, ny, nz, archetype, dirX, dirZ, twist, leanX, leanZ, rules } = profile;

  // Optional explicit per-layer empty-voxel percentages (bottom -> top)
  const customLayers = parseLayerVoidPcts(rules.layerVoidPcts);
  if (customLayers) {
    const pct = customLayers[Math.min(y, customLayers.length - 1)];
    if (pct <= 0) return 0.005;
    if (archetype === 'uniform') return Math.max(0.005, Math.min(0.88, pct / 100));
    const h = ny > 1 ? y / (ny - 1) : 0;
    const px = nx > 1 ? (2 * x) / (nx - 1) - 1 : 0;
    const pz = nz > 1 ? (2 * z) / (nz - 1) - 1 : 0;
    const radial = Math.min(1, Math.hypot(px, pz) / Math.SQRT2);
    const mod = 0.75 + 0.5 * radial * (0.4 + 0.6 * h);
    return Math.max(0.005, Math.min(0.88, (pct / 100) * mod));
  }

  if (rules.upperVoidPct <= 0) return 0.005;
  if (ny <= 1) return 0.04;

  const h = y / (ny - 1);
  const px = nx > 1 ? (2 * x) / (nx - 1) - 1 : 0;
  const pz = nz > 1 ? (2 * z) / (nz - 1) - 1 : 0;
  const radial = Math.min(1, Math.hypot(px, pz) / Math.SQRT2);

  // Base density scales inversely with minBasePct
  const baseVoid = Math.max(0.01, (1 - rules.minBasePct / 100) * 0.14);
  if (y === 0) {
    return radial > 0.85 && nx * nz >= 9 ? baseVoid * 1.4 : baseVoid * 0.5;
  }
  if (y === 1 && ny >= 4) {
    return Math.min(0.35, baseVoid + 0.06 + 0.08 * radial);
  }

  let carve = 0.45;
  if (archetype === 'setback') {
    const cx = px - leanX * h;
    const cz = pz - leanZ * h;
    const dist = Math.min(1.2, Math.hypot(cx, cz));
    carve = 0.25 + 0.55 * Math.max(0, dist - (1 - 0.55 * h));
  } else if (archetype === 'helical') {
    const ang = Math.atan2(pz, px);
    const wave = 0.5 + 0.5 * Math.cos(ang - twist * h);
    carve = 0.15 + 0.62 * radial * wave;
  } else if (archetype === 'cantilever') {
    const side = px * dirX + pz * dirZ;
    const midBand = Math.sin(Math.PI * Math.min(1, Math.max(0, (h - 0.15) / 0.75)));
    carve = 0.18 + 0.58 * Math.max(0, side) * (0.45 + 0.55 * midBand) + 0.2 * radial * h;
  } else if (archetype === 'atrium') {
    const along = Math.abs(px * dirX + pz * dirZ);
    const cleft = 1 - Math.min(1, along);
    carve = 0.2 + 0.52 * cleft * h + 0.22 * radial * h;
  } else {
    // uniform: pure height taper without directional carve
    carve = 0.35 + 0.25 * radial;
  }

  // Scale height ramp directly by user's upperVoidPct (40% = default 1.0x)
  const intensity = rules.upperVoidPct / 40;
  const heightRamp = (0.18 + 0.44 * Math.pow(h, 1.15)) * intensity;
  let ratio = heightRamp * (0.55 + 0.9 * carve);

  if (config.envelope?.enabled && ['pyramid', 'dome'].includes(config.envelope.preset)) {
    ratio *= 0.45;
  }

  return Math.max(0.01, Math.min(0.76, ratio));
}

// Evaluate architectural quality of a solved faceMatch assembly
export function evaluateArchitecturalForm(result, config) {
  const rules = normalizeArchRules(config.archRules);
  const { nx, ny, nz } = config.grid;
  const footprint = nx * nz;
  const layerCounts = new Int32Array(ny);
  let totalPlaced = 0;

  for (let i = 0; i < result.chosen.length; i++) {
    const v = result.variants[result.chosen[i]];
    if (!v || v.module === 'void') continue;
    const y = Math.floor(i / footprint);
    layerCounts[y]++;
    totalPlaced++;
  }

  const baseCount = layerCounts[0] || 0;
  const topCount = layerCounts[ny - 1] || 0;
  const upperHalfCount = layerCounts.slice(Math.floor(ny / 2)).reduce((a, b) => a + b, 0);
  const totalCells = nx * ny * nz;
  const emptyCount = totalCells - totalPlaced;
  const emptyFraction = totalCells > 0 ? emptyCount / totalCells : 0;
  const baseFraction = footprint > 0 ? baseCount / footprint : 0;

  if (!rules.enabled) {
    return { valid: true, baseCount, topCount, baseFraction, emptyCount, emptyFraction, layerCounts: Array.from(layerCounts) };
  }

  const minBase = footprint >= 4 ? Math.ceil(footprint * (rules.minBasePct / 100)) : Math.min(footprint, Math.ceil(footprint * (rules.minBasePct / 100)));
  const denseBase = baseCount >= minBase && (rules.minBasePct < 40 || baseCount >= topCount);

  const topThirdStart = Math.max(1, ny - Math.max(1, Math.ceil(ny / 3)));
  const reachesTop = layerCounts.slice(topThirdStart).some(c => c > 0);

  const hasVoidEnabled = config.modules?.some(m => m.kind === 'void' && m.enabled && m.weight > 0);
  const minEmptyFrac = rules.minEmptyPct / 100;
  const needsCarving = hasVoidEnabled && !config.envelope?.enabled && ny >= 3 && totalCells >= 18 && minEmptyFrac > 0;
  const hasArchitecturalVoids = !needsCarving || (emptyFraction >= minEmptyFrac && emptyFraction <= 0.78);

  const valid = ny < 3 || (denseBase && reachesTop && hasArchitecturalVoids && upperHalfCount >= 2);
  return {
    valid,
    baseCount,
    topCount,
    baseFraction,
    emptyCount,
    emptyFraction,
    layerCounts: Array.from(layerCounts),
  };
}
