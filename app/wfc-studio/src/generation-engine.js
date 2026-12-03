// Rating-guided evolutionary search. Rules stay hard; inheritance changes weights only.
export function hash(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export function familyKey(project) {
  const { hybridBias, hybridLineage, seed, outcomeCount, name, view, cellColors, gradient, simulation, ...rest } = project;
  // Appearance and probability changes can share feedback; geometry/rules cannot.
  return hash({ ...rest, modules: rest.modules.map(({ weight, color, ...m }) => m) });
}

export function outcomeKey(result, project) {
  return hash([familyKey(project), Array.from(result.chosen, i => i < 0 ? null : [result.variants[i]?.module, result.variants[i]?.turn])]);
}

export function makeSample(result, project, rating, previous = {}) {
  if (result.status !== 'solved') throw new Error('Rate a solved outcome.');
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('Choose a rating from 1 to 5.');
  return {
    ...previous, id: outcomeKey(result, project), family: familyKey(project), rating,
    seed: result.seed, ratedAt: new Date().toISOString(), generation: project.hybridLineage?.generation || 0,
    parents: project.hybridLineage?.parents || [],
    cells: Array.from(result.chosen, i => i < 0 ? null : ({ module: result.variants[i].module, turn: result.variants[i].turn })),
    counts: { ...result.stats.counts },
    weights: Object.fromEntries(project.modules.map(m => [m.id, m.weight]))
  };
}

function random(seed) {
  let s = seed | 0;
  return () => { s += 0x6d2b79f5; let t = Math.imul(s ^ s >>> 15, 1 | s); t ^= t + Math.imul(t ^ t >>> 7, 61 | t); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export function breedCandidates(project, allSamples, { count = project.outcomeCount, mutation = .25, strength = .7, generation = 1, parentA = '', parentB = '' } = {}) {
  const samples = allSamples.filter(s => s.family === familyKey(project));
  if (!samples.length) throw new Error('Rate at least one solved outcome first.');
  const ranked = [...samples].sort((a, b) => b.rating - a.rating || b.ratedAt.localeCompare(a.ratedAt));
  const pool = ranked.filter(s => s.rating >= 3);
  const selectedA = samples.find(s => s.id === parentA);
  const selectedB = samples.find(s => s.id === parentB);
  const maxSeed = 2147483640;
  return Array.from({ length: Math.min(8, Math.max(1, count)) }, (_, index) => {
    const child = structuredClone(project);
    const seed = ((Math.abs(project.seed) + generation * 104729 + index * 7919) % maxSeed) | 0;
    const rng = random(seed);
    const a = selectedA || pool[index % Math.max(1, pool.length)] || null;
    const b = selectedB || pool[(index + 1) % Math.max(1, pool.length)] || a;
    const preferences = Array.from({ length: project.grid.nx * project.grid.ny * project.grid.nz }, (_, i) => {
      if (rng() < mutation || !a) return null;
      return (rng() < .5 ? a : b)?.cells[i] || null;
    });
    child.modules = child.modules.map(m => {
      if (!m.enabled || m.weight <= 0) return m;
      let signal = 0, normalizer = 0;
      for (const sample of samples) {
        const total = sample.cells.length || 1;
        const baseTotal = Object.values(sample.weights).reduce((s, n) => s + n, 0) || 1;
        const base = (sample.weights[m.id] || 0) / baseTotal;
        const observed = (sample.counts[m.id] || 0) / total;
        signal += ((sample.rating - 3) / 2) * Math.max(-1.5, Math.min(1.5, (observed - base) / Math.max(.04, base)));
        normalizer++;
      }
      const feedback = Math.exp(strength * signal / Math.max(1, normalizer));
      const variation = Math.exp((rng() - .5) * mutation * 2);
      return { ...m, weight: Math.max(.0001, Math.min(10000, m.weight * feedback * variation)) };
    });
    child.seed = seed;
    child.hybridBias = { strength: 1 + strength * 12, cells: preferences };
    child.hybridLineage = { generation, parents: [...new Set([a?.id, b?.id].filter(Boolean))], mutation, strength };
    return child;
  });
}
