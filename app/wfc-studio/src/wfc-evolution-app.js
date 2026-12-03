import * as THREE from 'three';
import { Viewer } from './viewer.js';
import { WFCSolver } from './solver.js';
import { solverConfig, defaultProject } from './model.js';
import { buildRouteNetwork } from './assembly-measurements.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';

// --- Default 11 Continuous Face-to-Face 25 mm Modules ---
const makeMod = (id, name, kind, sockets, weight, color, rotations = true) => ({
  id, name, kind, sockets, weight, color, rotations,
  enabled: true, formula: '1', placement: 'true', min: 0, max: null, scale: 1
});

const BASE_MODULES = [
  makeMod('void', 'Void', 'void', ['0', '0', '0', '0', '0', '0'], 0.0, '#94a3b8', false),
  makeMod('beam', 'Linear (Horizontal)', 'beam', ['A', 'A', '0', '0', '0', '0'], 2.0, '#f59e0b', true),
  makeMod('elbow', 'Elbow (Horizontal)', 'elbow', ['A', '0', '0', '0', 'A', '0'], 1.5, '#a855f7', true),
  makeMod('tee', 'T-junction (Horizontal)', 'tee', ['A', 'A', '0', '0', 'A', '0'], 1.0, '#22c55e', true),
  makeMod('hub', 'Cross (Horizontal)', 'hub', ['A', 'A', '0', '0', 'A', 'A'], 0.6, '#06b6d4', false),
  makeMod('column', 'Column 3D Node', 'column_connected', ['A', 'A', 'A', 'A', 'A', 'A'], 0.4, '#818cf8', false),
  makeMod('vbeam', 'Linear (Vertical)', 'vbeam', ['0', '0', 'A', 'A', '0', '0'], 1.5, '#f97316', false),
  makeMod('velbow_up', 'Elbow (Vertical Up)', 'velbow_up', ['A', '0', 'A', '0', '0', '0'], 1.2, '#d946ef', true),
  makeMod('velbow_down', 'Elbow (Vertical Down)', 'velbow_down', ['A', '0', '0', 'A', '0', '0'], 1.2, '#c026d3', true),
  makeMod('vtee_col', 'T-junction (Vertical Column)', 'vtee_col', ['A', '0', 'A', 'A', '0', '0'], 1.0, '#10b981', true),
  makeMod('vtee_rise', 'T-junction (Vertical Riser)', 'vtee_rise', ['A', 'A', 'A', '0', '0', '0'], 1.0, '#059669', true)
];

// --- App State ---
const state = {
  generation: 0,
  isRunning: false,
  loopTimer: null,
  populationSize: 16,
  mutationRate: 0.20,
  cycleDelay: 400,
  trainGoal: 'maximize', // 'maximize' | 'middle' | 'minimize'
  activeFilter: 'all',   // 'all' | 'max' | 'mid' | 'min'

  // Grid Dimensions (25mm pitch) - Default 3 x 3 x 3
  grid: {
    nx: 3,
    ny: 3,
    nz: 3,
    pitch: 25,
    size: 0.025
  },

  // Current 16 Outcomes
  outcomes: [],

  // The 3 Shortlisted Tiers (Whole Assembly Prototypes)
  shortlist: {
    max: null,  // 🏆 1. Maximum Length outcome
    mid: null,  // ⚖️ 2. Middle Length outcome (median between max & min)
    min: null   // 🎯 3. Minimum Length outcome
  },

  activeOutcome: null,
  activeTierType: 'max',

  // Lineage History
  hallOfFame: [],
  historyLengths: [] // [{ gen, max, mid, min }]
};

let viewer = null;
const $ = id => document.getElementById(id);

function createBaseProject(customGrid = null) {
  const p = defaultProject();
  p.name = 'WFC Total Length 3-Part Optimizer';
  p.grid = {
    nx: customGrid?.nx || state.grid.nx,
    ny: customGrid?.ny || state.grid.ny,
    nz: customGrid?.nz || state.grid.nz,
    size: state.grid.size,
    pitch: state.grid.pitch,
    dimension: '3d',
    boundary: 'closed'
  };
  p.modules = structuredClone(BASE_MODULES);
  p.seed = 104729;
  return p;
}

let activeProject = createBaseProject();

// --- Calculate Entire Total Length of Whole Assembly ---
function calculateAssemblyTotalLength(result, project) {
  if (!result || result.status !== 'solved') {
    return { totalLength: 0, nonVoid: 0, solved: false, bounds: [0,0,0] };
  }

  const pitch = project.grid?.pitch || 25;
  const modMap = new Map((project.modules || []).map(m => [m.id, m]));
  const chosen = Array.from(result.chosen || []);

  let nonVoid = 0;
  chosen.forEach(c => {
    if (c < 0) return;
    const v = result.variants?.[c];
    const m = modMap.get(v?.module);
    if (!m || m.kind === 'void') return;
    nonVoid++;
  });

  // Calculate whole assembly centerline continuous length
  let totalLength = nonVoid * pitch;

  // Verify against network edge measurements if available
  try {
    const net = buildRouteNetwork(result, project);
    if (net && net.totalLength > 0) {
      totalLength = Math.round(net.totalLength);
    }
  } catch (e) {
    // Fallback to nonVoid * pitch
  }

  const nx = project.grid.nx, ny = project.grid.ny, nz = project.grid.nz;
  const bounds = [nx * pitch, ny * pitch, nz * pitch];

  return {
    totalLength,
    nonVoid,
    solved: true,
    bounds
  };
}

// --- Solve 1 Candidate ---
function solveCandidate(project, seed, weightsMap = null, spatialBias = null) {
  const candidateProj = structuredClone(project);
  candidateProj.seed = seed;

  if (weightsMap) {
    candidateProj.modules = candidateProj.modules.map(m => {
      if (weightsMap[m.id] !== undefined) {
        return { ...m, weight: Math.max(0.01, Math.min(10.0, weightsMap[m.id])) };
      }
      return m;
    });
  }

  if (spatialBias) {
    candidateProj.hybridBias = spatialBias;
  }

  const config = solverConfig(candidateProj);
  const solver = new WFCSolver(config, seed);
  const result = solver.solve();
  const metrics = calculateAssemblyTotalLength(result, candidateProj);

  return {
    seed,
    project: candidateProj,
    result,
    totalLength: metrics.totalLength,
    nonVoid: metrics.nonVoid,
    solved: metrics.solved,
    bounds: metrics.bounds,
    weights: Object.fromEntries(candidateProj.modules.map(m => [m.id, m.weight]))
  };
}

// --- Run 1 Generation: 16 Seeds & 3-Part Segregation ---
function runGeneration() {
  const popSize = 16;
  const newOutcomes = [];
  const baseSeed = (Math.abs(activeProject.seed) + state.generation * 104729) % 2147483640;

  if (state.generation === 0 || state.outcomes.length === 0) {
    // Generation 0: 16 Different Seeds
    for (let i = 0; i < popSize; i++) {
      const seed = baseSeed + i * 19;
      const initialWeights = {};
      BASE_MODULES.forEach(m => {
        if (m.kind === 'void') initialWeights[m.id] = 0;
        else initialWeights[m.id] = Math.max(0.1, m.weight * (0.7 + Math.random() * 0.6));
      });
      newOutcomes.push(solveCandidate(activeProject, seed, initialWeights));
    }
  } else {
    // Neuroevolution Breeding:
    // Sort previous 16 outcomes according to target goal
    const sorted = sortOutcomesByGoal([...state.outcomes], state.trainGoal);

    // Elitism: Preserve Top 2 Champion Seeds
    newOutcomes.push(solveCandidate(activeProject, baseSeed, sorted[0].weights, sorted[0].project.hybridBias));
    if (sorted[1]) {
      newOutcomes.push(solveCandidate(activeProject, baseSeed + 1, sorted[1].weights, sorted[1].project.hybridBias));
    }

    // Breed remaining 14 candidates
    for (let i = newOutcomes.length; i < popSize; i++) {
      // Pick parents from top tier
      const parentA = sorted[Math.floor(Math.random() * Math.min(4, sorted.length))];
      const parentB = sorted[Math.floor(Math.random() * Math.min(6, sorted.length))];

      const childWeights = {};
      activeProject.modules.forEach(m => {
        if (m.kind === 'void') {
          childWeights[m.id] = 0;
          return;
        }
        let w = Math.random() < 0.5 ? parentA.weights[m.id] : parentB.weights[m.id];
        if (Math.random() < state.mutationRate) {
          w *= (0.65 + Math.random() * 0.7); // ±35% mutation
        }
        childWeights[m.id] = Number(Math.max(0.05, Math.min(8.0, w)).toFixed(3));
      });

      const totalCells = activeProject.grid.nx * activeProject.grid.ny * activeProject.grid.nz;
      const childCells = Array.from({ length: totalCells }, (_, cIdx) => {
        if (Math.random() < state.mutationRate) return null;
        const biasA = parentA.project?.hybridBias?.cells?.[cIdx];
        const biasB = parentB.project?.hybridBias?.cells?.[cIdx];
        return Math.random() < 0.5 ? biasA : biasB;
      });

      const childBias = { strength: 2.0, cells: childCells };
      const seed = baseSeed + i * 23;
      newOutcomes.push(solveCandidate(activeProject, seed, childWeights, childBias));
    }
  }

  // Rank strictly by Total Length (descending)
  newOutcomes.sort((a, b) => b.totalLength - a.totalLength);

  // Assign 3-Part Segregation Tiers to the 16 outcomes
  const maxOutcome = newOutcomes[0];
  const minOutcome = newOutcomes[newOutcomes.length - 1];

  // Find outcome closest to the true mathematical midpoint between max and min
  const midTargetVal = (maxOutcome.totalLength + minOutcome.totalLength) / 2;
  let midOutcome = newOutcomes[Math.floor(newOutcomes.length / 2)];
  let closestDist = Infinity;
  newOutcomes.forEach(o => {
    const dist = Math.abs(o.totalLength - midTargetVal);
    if (dist < closestDist) {
      closestDist = dist;
      midOutcome = o;
    }
  });

  // Tag every outcome into its 3-part tier:
  // Upper 1/3 (Max tier), Middle 1/3 (Mid tier), Lower 1/3 (Min tier)
  const lenRange = Math.max(1, maxOutcome.totalLength - minOutcome.totalLength);
  newOutcomes.forEach((o, idx) => {
    o.rank = idx + 1;
    const rel = (o.totalLength - minOutcome.totalLength) / lenRange;
    if (rel >= 0.66) o.tier = 'max';
    else if (rel >= 0.33) o.tier = 'mid';
    else o.tier = 'min';
  });

  state.outcomes = newOutcomes;
  state.shortlist.max = maxOutcome;
  state.shortlist.mid = midOutcome;
  state.shortlist.min = minOutcome;

  // Record into Hall of Fame
  state.hallOfFame.unshift({
    generation: state.generation,
    seed: maxOutcome.seed,
    totalLength: maxOutcome.totalLength,
    modules: maxOutcome.nonVoid,
    outcome: maxOutcome
  });
  if (state.hallOfFame.length > 50) state.hallOfFame.pop();

  // Record history
  state.historyLengths.push({
    gen: state.generation,
    max: maxOutcome.totalLength,
    mid: midOutcome.totalLength,
    min: minOutcome.totalLength
  });

  // Set active outcome to the chosen goal (default: Maximum Length)
  if (state.trainGoal === 'maximize' || !state.activeOutcome) {
    state.activeOutcome = maxOutcome;
    state.activeTierType = 'max';
  } else if (state.trainGoal === 'middle') {
    state.activeOutcome = midOutcome;
    state.activeTierType = 'mid';
  } else {
    state.activeOutcome = minOutcome;
    state.activeTierType = 'min';
  }

  // Update UI & 3D Stage
  displayActiveOutcome(state.activeOutcome, state.activeTierType);
  updateSpotlightCards();
  renderOutcomesGrid();
  renderHallOfFame();
  drawLengthChart();
  updateHeaderAndHUD();
}

function sortOutcomesByGoal(outcomes, goal) {
  if (goal === 'maximize') {
    return outcomes.sort((a, b) => b.totalLength - a.totalLength);
  }
  if (goal === 'minimize') {
    return outcomes.sort((a, b) => a.totalLength - b.totalLength);
  }
  // Goal === 'middle': rank by closeness to midpoint
  const max = Math.max(...outcomes.map(o => o.totalLength));
  const min = Math.min(...outcomes.map(o => o.totalLength));
  const target = (max + min) / 2;
  return outcomes.sort((a, b) => Math.abs(a.totalLength - target) - Math.abs(b.totalLength - target));
}

// --- 3D Scene Display ---
function displayActiveOutcome(outcome, tierType = 'max') {
  if (!viewer || !outcome) return;

  state.activeOutcome = outcome;
  state.activeTierType = tierType;

  viewer.setAppearance(outcome.project);
  viewer.syncModules(outcome.project.modules);
  viewer.display(outcome.result, outcome.project);

  updateHeaderAndHUD();
  highlightActiveCards();
}

// --- UI Updates ---
function updateSpotlightCards() {
  const { max, mid, min } = state.shortlist;
  if (!max || !mid || !min) return;

  // Max Spotlight
  $('spotlight-max-val').textContent = `${max.totalLength} mm`;
  $('spotlight-max-seed').textContent = `Seed: ${max.seed} · ${max.nonVoid} modules`;

  // Mid Spotlight
  $('spotlight-mid-val').textContent = `${mid.totalLength} mm`;
  $('spotlight-mid-seed').textContent = `Seed: ${mid.seed} · ${mid.nonVoid} modules`;

  // Min Spotlight
  $('spotlight-min-val').textContent = `${min.totalLength} mm`;
  $('spotlight-min-seed').textContent = `Seed: ${min.seed} · ${min.nonVoid} modules`;
}

function updateHeaderAndHUD() {
  const cur = state.activeOutcome;
  const maxOut = state.shortlist.max;

  $('top-gen-counter').textContent = state.generation;
  $('top-max-length').textContent = `${maxOut ? maxOut.totalLength : 0} mm`;

  if (!cur) return;

  const tierLabels = {
    max: '🏆 1. Maximum Length (#1 Shortlisted)',
    mid: '⚖️ 2. Middle Length (Median Outcome)',
    min: '🎯 3. Minimum Length (Most Compact)'
  };
  const tierColors = {
    max: 'var(--tier-max)',
    mid: 'var(--tier-mid)',
    min: 'var(--tier-min)'
  };

  $('hud-tier-name').textContent = tierLabels[state.activeTierType] || 'WFC Assembly';
  $('hud-tier-name').style.color = tierColors[state.activeTierType] || '#f59e0b';
  $('hud-active-seed-pill').textContent = `Seed ${cur.seed}`;
  $('hud-total-len-val').textContent = `${cur.totalLength} mm (${(cur.totalLength / 1000).toFixed(2)} m)`;
  $('hud-mod-count').textContent = `${cur.nonVoid} pcs`;
  $('hud-bounds').textContent = `${cur.bounds[0]} × ${cur.bounds[1]} × ${cur.bounds[2]} mm`;
}

function renderOutcomesGrid() {
  const container = $('outcomes-grid');
  if (!container) return;

  const maxLen = state.shortlist.max ? state.shortlist.max.totalLength : 1;
  const filtered = state.outcomes.filter(o => {
    if (state.activeFilter === 'all') return true;
    return o.tier === state.activeFilter;
  });

  container.innerHTML = filtered.map(o => {
    const isAct = state.activeOutcome && state.activeOutcome.seed === o.seed;
    const pct = Math.round((o.totalLength / Math.max(1, maxLen)) * 100);

    const tierBadges = {
      max: '<span style="color:var(--tier-max);font-size:9px;font-weight:800;">🏆 MAX</span>',
      mid: '<span style="color:var(--tier-mid);font-size:9px;font-weight:800;">⚖️ MID</span>',
      min: '<span style="color:var(--tier-min);font-size:9px;font-weight:800;">🎯 MIN</span>'
    };

    return `
      <div class="outcome-card ${isAct ? 'active' : ''}" data-outcome-seed="${o.seed}">
        <div class="outcome-top">
          <span>#${o.rank} · S${o.seed}</span>
          ${tierBadges[o.tier] || ''}
        </div>
        <div class="outcome-len">${o.totalLength} mm</div>
        <div class="outcome-meta">
          <span>${o.nonVoid} modules</span>
          <span style="font-family:monospace;">${pct}%</span>
        </div>
        <button type="button" class="btn-card-transfer" data-transfer-seed="${o.seed}" style="margin-top:4px;padding:3px 6px;background:rgba(245,158,11,0.18);border:1px solid #f59e0b;color:#fbbf24;border-radius:4px;font-size:10px;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:3px;" title="Transfer this outcome directly to App 1">
          <span>🚀 Run in App 1</span>
        </button>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.outcome-card').forEach(card => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.btn-card-transfer')) return; // handled separately
      const seed = Number(card.dataset.outcomeSeed);
      const match = state.outcomes.find(o => o.seed === seed);
      if (match) {
        displayActiveOutcome(match, match.tier);
      }
    });
  });

  container.querySelectorAll('.btn-card-transfer').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const seed = Number(btn.dataset.transferSeed);
      const match = state.outcomes.find(o => o.seed === seed);
      if (match) {
        transferOutcomeToApp1(match, true);
      }
    });
  });

  $('seg-counter-badge').textContent = `${filtered.length} / ${state.outcomes.length} Shown`;
}

function highlightActiveCards() {
  const cur = state.activeOutcome;
  if (!cur) return;

  // Update Spotlights
  $('card-spotlight-max').classList.toggle('active', cur === state.shortlist.max);
  $('card-spotlight-mid').classList.toggle('active', cur === state.shortlist.mid);
  $('card-spotlight-min').classList.toggle('active', cur === state.shortlist.min);

  // Update Grid Cards
  document.querySelectorAll('.outcome-card').forEach(card => {
    const s = Number(card.dataset.outcomeSeed);
    card.classList.toggle('active', s === cur.seed);
  });
}

function renderHallOfFame() {
  const container = $('hof-list');
  if (!container) return;

  container.innerHTML = state.hallOfFame.map((item, idx) => {
    const isAct = state.activeOutcome && state.activeOutcome.seed === item.seed;
    return `
      <div class="hof-item ${isAct ? 'active' : ''}" data-hof-idx="${idx}">
        <div style="display:flex;align-items:center;gap:6px;">
          <strong style="color:var(--tier-max);">Gen ${item.generation}</strong>
          <span style="color:#94a3b8;font-size:10px;">Seed ${item.seed}</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span style="font-family:monospace;font-weight:800;color:#34d399;">${item.totalLength} mm</span>
          <span style="color:#64748b;font-size:9px;">(${item.modules} pcs)</span>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.hof-item').forEach(card => {
    card.addEventListener('click', () => {
      const idx = Number(card.dataset.hofIdx);
      const item = state.hallOfFame[idx];
      if (item && item.outcome) {
        displayActiveOutcome(item.outcome, 'max');
      }
    });
  });

  $('hof-count-badge').textContent = `${state.hallOfFame.length} Recorded`;
}

function drawLengthChart() {
  const canvas = $('evo-chart');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const hist = state.historyLengths;
  if (hist.length < 2) return;

  // Grid lines
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.33); ctx.lineTo(w, h * 0.33);
  ctx.moveTo(0, h * 0.66); ctx.lineTo(w, h * 0.66);
  ctx.stroke();

  const maxLenAll = Math.max(...hist.map(p => p.max), 1000);
  const maxGen = Math.max(10, hist.length - 1);
  const getX = i => (i / maxGen) * w;
  const getY = val => h - (val / maxLenAll) * (h - 10) - 5;

  // Min line (Cyan)
  ctx.strokeStyle = '#06b6d4';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  hist.forEach((pt, i) => {
    const x = getX(i), y = getY(pt.min);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Mid line (Green)
  ctx.strokeStyle = '#10b981';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  hist.forEach((pt, i) => {
    const x = getX(i), y = getY(pt.mid);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Max line (Amber)
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  hist.forEach((pt, i) => {
    const x = getX(i), y = getY(pt.max);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

// --- Evolution Runner Controls ---
function stepGeneration() {
  runGeneration();
  state.generation++;
}

function toggleAutoEvolution() {
  state.isRunning = !state.isRunning;

  const btn = $('btn-toggle-training');
  const icon = $('icon-train');
  const label = $('label-train');

  if (state.isRunning) {
    btn.classList.add('active-glow');
    icon.textContent = '⏸';
    label.textContent = 'Pause Evolution';
    loopEvolution();
  } else {
    btn.classList.remove('active-glow');
    icon.textContent = '▶';
    label.textContent = 'Resume Evolution';
    clearTimeout(state.loopTimer);
  }
}

function loopEvolution() {
  if (!state.isRunning) return;
  stepGeneration();
  const delay = Number(state.cycleDelay) || 400;
  state.loopTimer = setTimeout(loopEvolution, delay);
}

function resetEvolution() {
  if (state.isRunning) toggleAutoEvolution();
  state.generation = 0;
  state.outcomes = [];
  state.shortlist = { max: null, mid: null, min: null };
  state.activeOutcome = null;
  state.hallOfFame = [];
  state.historyLengths = [];
  activeProject = createBaseProject();
  stepGeneration();
}

// --- Export Handlers ---
function exportSelectedOBJ() {
  if (!state.activeOutcome || !viewer) {
    alert('Please run a generation first.');
    return;
  }
  const exporter = new OBJExporter();
  const objText = exporter.parse(viewer.group);
  const blob = new Blob([objText], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `wfc_assembly_seed${state.activeOutcome.seed}_len${state.activeOutcome.totalLength}mm.obj`;
  a.click();
}

function exportLengthReportJSON() {
  if (!state.outcomes.length) return;
  const payload = {
    appName: 'WFC Total Length 3-Part Optimizer',
    generation: state.generation,
    grid: activeProject.grid,
    shortlist: {
      maximumLength_mm: state.shortlist.max?.totalLength,
      maximumSeed: state.shortlist.max?.seed,
      middleLength_mm: state.shortlist.mid?.totalLength,
      middleSeed: state.shortlist.mid?.seed,
      minimumLength_mm: state.shortlist.min?.totalLength,
      minimumSeed: state.shortlist.min?.seed
    },
    all16Outcomes: state.outcomes.map(o => ({
      rank: o.rank,
      seed: o.seed,
      tier: o.tier,
      totalLength_mm: o.totalLength,
      modulesCount: o.nonVoid,
      weights: o.weights
    }))
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `wfc_16seeds_gen${state.generation}.json`;
  a.click();
}

// --- Wire Up Event Listeners ---
function initEventListeners() {
  // Playback
  $('btn-toggle-training').addEventListener('click', toggleAutoEvolution);
  $('btn-step-gen').addEventListener('click', stepGeneration);
  $('btn-reset-evo').addEventListener('click', resetEvolution);
  $('btn-fit-camera').addEventListener('click', () => {
    if (viewer) viewer.fit();
  });

  // Spotlight Click handlers
  $('card-spotlight-max').addEventListener('click', () => {
    if (state.shortlist.max) displayActiveOutcome(state.shortlist.max, 'max');
  });
  $('card-spotlight-mid').addEventListener('click', () => {
    if (state.shortlist.mid) displayActiveOutcome(state.shortlist.mid, 'mid');
  });
  $('card-spotlight-min').addEventListener('click', () => {
    if (state.shortlist.min) displayActiveOutcome(state.shortlist.min, 'min');
  });

  // Export
  $('btn-export-obj').addEventListener('click', exportSelectedOBJ);
  $('btn-export-dna').addEventListener('click', exportLengthReportJSON);

  // Training Goal Radios
  document.querySelectorAll('input[name="train-goal"]').forEach(r => {
    r.addEventListener('change', e => {
      state.trainGoal = e.target.value;
    });
  });

  // GA Params
  $('slider-mut-rate').addEventListener('input', e => {
    state.mutationRate = Number(e.target.value) / 100;
    $('disp-mut-rate').textContent = `${e.target.value}%`;
  });

  $('sel-cycle-speed').addEventListener('change', e => {
    state.cycleDelay = Number(e.target.value);
  });

  // Grid Controls
  $('btn-apply-grid').addEventListener('click', () => {
    const nx = Math.max(2, Math.min(8, Number($('grid-nx').value) || 4));
    const ny = Math.max(2, Math.min(6, Number($('grid-ny').value) || 4));
    const nz = Math.max(2, Math.min(8, Number($('grid-nz').value) || 4));

    state.grid.nx = nx;
    state.grid.ny = ny;
    state.grid.nz = nz;
    activeProject = createBaseProject(state.grid);
    resetEvolution();
  });

  // 16 Outcomes Segregation Filter Pills
  document.querySelectorAll('.filter-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach(p => p.className = 'filter-pill');
      const f = pill.dataset.filter;
      state.activeFilter = f;
      if (f === 'max') pill.className = 'filter-pill active-max';
      else if (f === 'mid') pill.className = 'filter-pill active-mid';
      else if (f === 'min') pill.className = 'filter-pill active-min';
      else pill.className = 'filter-pill active';
      renderOutcomesGrid();
    });
  });

  // Resize Window
  window.addEventListener('resize', () => {
    if (viewer) viewer.resize();
    drawLengthChart();
  });
}

// --- App Initialization ---
window.addEventListener('DOMContentLoaded', () => {
  const container = $('evo-viewport-container');
  viewer = new Viewer(container, () => {});
  viewer.setView('perspective');

  initEventListeners();

  // Run Initial Generation 0 (16 Seeds)
  stepGeneration();
});

// =========================================================================
// SYNERGY ENGINE: TRANSFER 16 OUTCOMES TO APP 1 (cube-connected.html)
// =========================================================================

function transferOutcomeToApp1(outcome, autoRun = true) {
  if (!outcome) {
    outcome = state.activeOutcome || state.shortlist.max || state.outcomes[0];
  }
  if (!outcome) {
    alert('Please generate outcomes first before transferring.');
    return;
  }

  // Format full package for App 1
  const transferPkg = {
    seed: outcome.seed,
    config: outcome.project,
    result: outcome.result,
    totalLength_mm: outcome.totalLength,
    nonVoid: outcome.nonVoid,
    tier: outcome.tier,
    generation: state.generation,
    title: 'Evo Gen ' + state.generation + ' · Seed ' + outcome.seed + ' (' + outcome.totalLength + ' mm)',
    timestamp: Date.now()
  };

  // 1. Store into localStorage for cube-connected.html
  try {
    localStorage.setItem('wfc_cube_connected_last_outcome', JSON.stringify(transferPkg, (_, val) =>
      ArrayBuffer.isView(val) ? Array.from(val) : val
    ));
    localStorage.setItem('wfc_cube_connected_seed', String(outcome.seed));
    localStorage.setItem('wfc_cube_synergy_transfer', JSON.stringify({
      mode: 'single',
      data: transferPkg,
      autoRun: autoRun,
      timestamp: Date.now()
    }));
  } catch (e) {
    console.warn('Storage transfer warning:', e);
  }

  // 2. Broadcast via BroadcastChannel
  try {
    const syncCh = new BroadcastChannel('wfc_connected_cubes');
    syncCh.postMessage({
      type: 'synergy_import_outcome',
      outcome: transferPkg,
      autoRun: autoRun
    });
  } catch(e) {}

  // 3. Open or focus App 1
  const app1Url = './cube-connected.html?from_evo=1&seed=' + outcome.seed + (autoRun ? '&autorun=1' : '');
  window.open(app1Url, 'cube_connected_window');
}

function transferAll16ToApp1(autoRun = true) {
  if (!state.outcomes || state.outcomes.length === 0) {
    alert('No outcomes available. Generating 16 outcomes now...');
    stepGeneration();
  }

  const outcomesPayload = state.outcomes.map((o, idx) => ({
    id: idx + 1,
    seed: o.seed,
    generation: state.generation,
    tier: o.tier,
    totalLength_mm: o.totalLength,
    track_length_mm: o.totalLength,
    total_loop_length_mm: o.totalLength,
    total_modules: o.nonVoid,
    bounds: { x: o.bounds[0], y: o.bounds[1], z: o.bounds[2] },
    project: o.project,
    result: o.result,
    snapshot: o.result
  }));

  const activeSeed = state.activeOutcome?.seed || state.shortlist.max?.seed || outcomesPayload[0].seed;
  const activeProj = state.activeOutcome?.project || activeProject;
  const activeRes = state.activeOutcome?.result || state.shortlist.max?.result || outcomesPayload[0].result;

  const pkg = {
    title: 'WFC Evolution Gen ' + state.generation + ' (16 Outcomes, ' + activeProj.grid.nx + 'x' + activeProj.grid.ny + 'x' + activeProj.grid.nz + ')',
    seed: activeSeed,
    config: activeProj,
    result: activeRes,
    selectedOutcome: 0,
    outcomes: outcomesPayload.map(o => ({
      result: o.result,
      project: o.project,
      thumbnail: '',
      _trackLength: o.totalLength_mm,
      _meshArea: o.total_modules * 3750,
      _generation: state.generation
    })),
    prototypes: outcomesPayload,
    timestamp: Date.now()
  };

  try {
    localStorage.setItem('wfc_cube_connected_last_outcome', JSON.stringify(pkg, (_, val) =>
      ArrayBuffer.isView(val) ? Array.from(val) : val
    ));
    localStorage.setItem('wfc_cube_connected_seed', String(activeSeed));
    localStorage.setItem('wfc_live_16_outcomes', JSON.stringify({
      title: pkg.title,
      prototypes: outcomesPayload
    }));
    localStorage.setItem('wfc_cube_synergy_transfer', JSON.stringify({
      mode: 'all16',
      data: pkg,
      autoRun: autoRun,
      timestamp: Date.now()
    }));
  } catch(e) {
    console.warn('Storage transfer 16 error:', e);
  }

  try {
    const syncCh = new BroadcastChannel('wfc_connected_cubes');
    syncCh.postMessage({
      type: 'synergy_import_16',
      package: pkg,
      autoRun: autoRun
    });
  } catch(e) {}

  const targetUrl = './cube-connected.html?from_evo=1&gen16=true&seed=' + activeSeed + (autoRun ? '&autorun=1' : '');
  window.open(targetUrl, 'cube_connected_window');
}

// Wire Transfer buttons
function initSynergyTransferHandlers() {
  document.getElementById('btn-transfer-active')?.addEventListener('click', () => {
    transferOutcomeToApp1(state.activeOutcome, true);
  });

  document.getElementById('btn-transfer-all16')?.addEventListener('click', () => {
    transferAll16ToApp1(true);
  });

  document.getElementById('btn-side-transfer-all16')?.addEventListener('click', () => {
    transferAll16ToApp1(true);
  });

  // Grid preset buttons (3x3x3 vs 4x4x4)
  document.getElementById('btn-grid-preset-3x3')?.addEventListener('click', () => {
    if (document.getElementById('grid-nx')) document.getElementById('grid-nx').value = 3;
    if (document.getElementById('grid-ny')) document.getElementById('grid-ny').value = 3;
    if (document.getElementById('grid-nz')) document.getElementById('grid-nz').value = 3;
    state.grid.nx = 3;
    state.grid.ny = 3;
    state.grid.nz = 3;
    activeProject = createBaseProject(state.grid);
    resetEvolution();
  });

  document.getElementById('btn-grid-preset-4x4')?.addEventListener('click', () => {
    if (document.getElementById('grid-nx')) document.getElementById('grid-nx').value = 4;
    if (document.getElementById('grid-ny')) document.getElementById('grid-ny').value = 4;
    if (document.getElementById('grid-nz')) document.getElementById('grid-nz').value = 4;
    state.grid.nx = 4;
    state.grid.ny = 4;
    state.grid.nz = 4;
    activeProject = createBaseProject(state.grid);
    resetEvolution();
  });
}

// Attach to DOM load
window.addEventListener('DOMContentLoaded', () => {
  initSynergyTransferHandlers();
});
// =========================================================================
// SYNERGY: RECEIVE SEED & 16 OUTCOMES FROM APP 1 FOR SORTING
// =========================================================================
function handleIncomingFromApp1() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromApp1 = params.get('from_app1');
    const rawToApp2 = localStorage.getItem('wfc_cube_synergy_to_app2');

    let incomingSeed = params.get('seed') ? Number(params.get('seed')) : null;
    let nx = params.get('nx') ? Number(params.get('nx')) : 3;
    let ny = params.get('ny') ? Number(params.get('ny')) : 3;
    let nz = params.get('nz') ? Number(params.get('nz')) : 3;

    if (fromApp1 || rawToApp2) {
      if (rawToApp2) {
        const pkg = JSON.parse(rawToApp2);
        if (pkg.seed) incomingSeed = Number(pkg.seed);
        if (pkg.grid?.nx) nx = Number(pkg.grid.nx);
        if (pkg.grid?.ny) ny = Number(pkg.grid.ny);
        if (pkg.grid?.nz) nz = Number(pkg.grid.nz);
      }

      state.grid.nx = nx;
      state.grid.ny = ny;
      state.grid.nz = nz;
      if (document.getElementById('grid-nx')) document.getElementById('grid-nx').value = nx;
      if (document.getElementById('grid-ny')) document.getElementById('grid-ny').value = ny;
      if (document.getElementById('grid-nz')) document.getElementById('grid-nz').value = nz;

      activeProject = createBaseProject(state.grid);
      if (incomingSeed) {
        activeProject.seed = incomingSeed;
      }

      // Reset & immediately sort and solve the 16 outcomes for this seed
      resetEvolution();
      console.log(`[Synergy] Loaded Seed ${incomingSeed} with Grid ${nx}x${ny}x${nz} from App 1 into App 2 for Sorting.`);
    }
  } catch(e) {
    console.warn('Error handling incoming from App 1:', e);
  }

  // Also listen on BroadcastChannel
  try {
    const syncCh = new BroadcastChannel('wfc_connected_cubes');
    syncCh.onmessage = (event) => {
      if (event.data?.type === 'synergy_send_to_app2_sort' && event.data.package) {
        const pkg = event.data.package;
        const seed = Number(pkg.seed) || 1000;
        const nx = Number(pkg.grid?.nx) || 3;
        const ny = Number(pkg.grid?.ny) || 3;
        const nz = Number(pkg.grid?.nz) || 3;

        state.grid.nx = nx;
        state.grid.ny = ny;
        state.grid.nz = nz;
        if (document.getElementById('grid-nx')) document.getElementById('grid-nx').value = nx;
        if (document.getElementById('grid-ny')) document.getElementById('grid-ny').value = ny;
        if (document.getElementById('grid-nz')) document.getElementById('grid-nz').value = nz;

        activeProject = createBaseProject(state.grid);
        activeProject.seed = seed;
        resetEvolution();
      }
    };
  } catch(e) {}
}

window.addEventListener('DOMContentLoaded', () => {
  setTimeout(handleIncomingFromApp1, 200);
});
// Presets for Kangaroo Branching Arch
document.getElementById('btn-grid-preset-branching')?.addEventListener('click', () => {
  $('grid-nx').value = 4;
  $('grid-ny').value = 5;
  $('grid-nz').value = 3;
  state.grid.nx = 4;
  state.grid.ny = 5;
  state.grid.nz = 3;
  activeProject = createBaseProject(state.grid);

  // Exact 21 Kangaroo Arch Cells
  const branchCoords = [
    [0,0,0],[0,1,0],[0,2,0],[0,3,0],[0,4,0],
    [3,0,0],[3,1,0],[3,2,0],[3,3,0],[3,4,0],
    [1,0,0],[2,0,0],[1,3,0],[2,3,0],
    [0,0,1],[0,0,2],[0,1,2],[0,2,2],[0,3,2],[0,4,2],
    [0,3,1]
  ];
  activeProject.envelope = {
    enabled: true,
    activeCells: branchCoords.map(c => `${c[0]},${c[1]},${c[2]}`)
  };
  resetEvolution();
});
// =========================================================================
// FRESH START RESET CONTROLLER (APP 2)
// =========================================================================
function executeFreshStartApp2() {
  if (!confirm('Perform a complete Fresh Start? This resets Evolution to Generation 0, clears history, sets a clean 3x3x3 grid, and generates 16 fresh seeds.')) return;

  try {
    localStorage.removeItem('wfc_cube_synergy_to_app2');
    localStorage.removeItem('wfc_cube_synergy_transfer');
  } catch(e) {}

  state.grid.nx = 3;
  state.grid.ny = 3;
  state.grid.nz = 3;
  if (document.getElementById('grid-nx')) document.getElementById('grid-nx').value = 3;
  if (document.getElementById('grid-ny')) document.getElementById('grid-ny').value = 3;
  if (document.getElementById('grid-nz')) document.getElementById('grid-nz').value = 3;

  activeProject = createBaseProject(state.grid);
  activeProject.seed = 1000;
  activeProject.envelope = { enabled: false, activeCells: [] };
  activeProject.modules = structuredClone(BASE_MODULES);

  resetEvolution();
  viewer?.fit();
}

document.getElementById('btn-fresh-start-app2')?.addEventListener('click', executeFreshStartApp2);