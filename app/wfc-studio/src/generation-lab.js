import * as THREE from '../vendor/three.module.js';
import { familyKey, outcomeKey, makeSample, breedCandidates } from './generation-engine.js';
import { buildRouteNetwork, shortestRoute, meshMeasurements, createGlowingRouteOverlay, csv } from './assembly-measurements.js';
import { WFCSolver } from './solver.js';
import { projectJSON } from './storage.js';

const KEY = 'wfc_generation_hybridizer_v1';
const $ = id => document.getElementById(id);
const esc = v => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 });
const length = n => `${number(n)} mm`;
const area = n => n >= 1e6 ? `${number(n/1e6)} m²` : `${number(n)} mm² (${number(n/100)} cm²)`;

function download(name, content, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Pre-cached Box Geometry for fast measuring of unrendered outcomes
const cachedBoxGeo = new THREE.BoxGeometry(0.025, 0.025, 0.025);
const cachedPos = cachedBoxGeo.attributes.position.array;
const cachedIdx = cachedBoxGeo.index ? cachedBoxGeo.index.array : null;

function fastMeasureOutcome(snap, project) {
  if (!snap || !snap.chosen) return null;
  const nx = project.grid.nx, ny = project.grid.ny, nz = project.grid.nz;
  const instances = [];
  snap.chosen.forEach((choice, cell) => {
    if (choice < 0) return;
    const v = snap.variants[choice];
    const m = project.modules[v.moduleIndex];
    if (!m || m.kind === 'void') return;
    const x = cell % nx, y = Math.floor(cell / (nx * nz)), z = Math.floor(cell / nx) % nz;
    const mat = new THREE.Matrix4().makeTranslation((x - (nx-1)/2)*0.025, (y+0.5)*0.025, (z - (nz-1)/2)*0.025);
    instances.push({
      positions: cachedPos,
      indices: cachedIdx,
      matrix: [...mat.elements],
      cell,
      module: m.id
    });
  });
  const mesh = meshMeasurements(instances);
  const network = buildRouteNetwork(snap, project);
  return { mesh, network };
}

export class GenerationLab {
  constructor(api) {
    this.api = api;
    this.samples = [];
    this.generation = 0;
    this.pick = null;
    this.isRouteTracingActive = false;
    this.autoTraining = false;

    // Segregation State
    this.segMetric = 'area'; // 'area' | 'length'
    this.segThreshold = 40000; // default 40,000 mm²
    this.segFilter = 'all'; // 'all' | 'greater' | 'lesser'
    this.segBreedTier = 'all'; // 'all' | 'greater' | 'lesser'

    try {
      const saved = JSON.parse(localStorage.getItem(KEY));
      if (Array.isArray(saved?.samples)) {
        this.samples = saved.samples;
        this.generation = saved.generation || 0;
        if (saved.segThreshold) this.segThreshold = Number(saved.segThreshold);
        if (saved.segMetric) this.segMetric = saved.segMetric;
      }
    } catch {}

    // 1. Mount the Viewport Live HUD
    this.mountViewportHUD();

    // 2. Mount the Setup Sidebar Tab Pane
    this.mountSidebarPane();

    // 3. Mount Segregation Filter Bar above Outcomes
    if (this.api.segregation !== false) this.mountSegregationFilterBar();

    // 4. Mount Bottom Panels (Detailed measurements)
    this.mountBottomPanels();

    this.bind();
    this.refresh();
  }

  mountViewportHUD() {
    const viewport = $('viewport') || document.querySelector('.viewport-wrap') || document.body;
    const hud = document.createElement('div');
    hud.className = 'wfc-hybrid-hud';
    hud.id = 'wfc-hybrid-hud';
    hud.setAttribute('aria-label', 'Generation hybridizer & live measurements HUD');
    hud.innerHTML = `
      <div class="hud-top-row">
        <button type="button" class="hud-minimize-btn" id="hud-minimize-btn" title="Minimize / Collapse HUD (Image 2 style)" style="background:#f8fafc;border:1.5px solid #cbd5e1;padding:3px 8px;border-radius:5px;font-size:11px;font-weight:800;cursor:pointer;color:#0f172a;display:inline-flex;align-items:center;gap:3px;"><span>_</span><span>Minimize</span></button>
        <div class="hud-min-summary" id="hud-min-summary">
          <span style="color:#059669;" id="hud-min-gen">🧬 GEN 0</span>
          <span>·</span>
          <span id="hud-min-area">0 cm²</span>
          <span>·</span>
          <span style="color:#10b981;" id="hud-min-loops">0 mm loops</span>
          <span>·</span>
          <span style="color:#38bdf8;" id="hud-min-mods">0 mods</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;">
          <span class="hud-gen-badge" id="hud-gen-badge">🧬 GEN 0</span>
          <div class="hud-stars" id="hud-stars" title="Rate this assembly (1-5 stars to train AI)">
            ${[1,2,3,4,5].map(n => `<button type="button" class="hud-star" data-hud-star="${n}" title="Rate ${n}/5">★</button>`).join('')}
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          <button type="button" id="hud-breed-btn" class="hud-action-btn primary" title="Breed next generation from your favorite ratings">🧬 Breed Next Gen</button>
          <button type="button" id="hud-generate-16-btn" class="hud-action-btn" style="background:linear-gradient(135deg,#7c3aed,#6d28d9);color:#ffffff;font-weight:800;padding:6px 12px;font-size:11px;border:none;border-radius:6px;cursor:pointer;box-shadow:0 0 10px rgba(124,58,237,0.4);" title="Generate 16 variations of this assembly and view in 16-matrix">🎲 16 Variations</button>
          <button type="button" id="hud-16grid-btn" class="hud-action-btn" style="background:#0284c7;color:#fff;font-weight:700;padding:6px 10px;font-size:11px;border:none;border-radius:6px;cursor:pointer;" title="Open 16-prototype matrix in separate tab">▦ Prototypes Tab ↗</button>
          <button type="button" id="hud-close-btn" class="icon-button" style="width:24px;height:24px;border:1px solid #cbd5e1;background:#fff;border-radius:4px;cursor:pointer;font-size:12px;color:#64748b;font-weight:700;display:inline-flex;align-items:center;justify-content:center;" title="Hide Metrics Card (Middle 3D Viewport stays visible)">✕</button>
          <button type="button" id="hud-train-btn" class="hud-action-btn accent" title="Auto-train AI generation loop (like car racing simulator)">🏎️ Auto-Train</button>
        </div>
      </div>

      <div class="hud-metrics-row" style="grid-template-columns: repeat(4, 1fr) !important;">
        <div class="hud-metric-card" id="hud-metric-area" style="cursor:pointer;" title="Click to view all 6 facing sides surface areas">
          <span class="hud-metric-label">🌐 Surface Area <small style="color:#059669;font-weight:700;">6 Sides ▾</small></span>
          <span class="hud-metric-val" id="hud-area-val">Calculating…</span>
          <span class="hud-metric-sub" id="hud-tri-val">0 triangles</span>
        </div>
        <div class="hud-metric-card" id="hud-metric-loops" style="cursor:pointer;" title="Click to inspect all closed loop lengths and circuit breakdown">
          <span class="hud-metric-label">🔄 Loop Length <small style="color:#10b981;font-weight:700;">Loops ▾</small></span>
          <span class="hud-metric-val" id="hud-loops-val">Calculating…</span>
          <span class="hud-metric-sub" id="hud-loops-sub">0 closed loops</span>
        </div>
        <div class="hud-metric-card" id="hud-metric-length" title="Total centerline length across all connected pipes">
          <span class="hud-metric-label">〰 Track Length <small style="color:#f59e0b;font-weight:700;">Total</small></span>
          <span class="hud-metric-val" id="hud-length-val">Calculating…</span>
          <span class="hud-metric-sub" id="hud-bounds-val">0 × 0 × 0 mm</span>
        </div>
        <div class="hud-metric-card" id="hud-metric-modules" style="cursor:pointer;" title="Click to inspect all generated modular components in this assembly">
          <span class="hud-metric-label">🧩 Modules <small style="color:#38bdf8;font-weight:700;">List ▾</small></span>
          <span class="hud-metric-val" id="hud-modules-val">Calculating…</span>
          <span class="hud-metric-sub" id="hud-modules-sub">0 types placed</span>
        </div>
      </div>

      <div class="hud-actions-row">
        <button type="button" id="hud-trace-btn" class="hud-mini-btn" title="Highlight 3D track through assembly (like car racing circuit)">🏁 Trace 3D Track</button>
        <button type="button" id="hud-seg-cycle-btn" class="hud-mini-btn" style="color:#047857;font-weight:700;" title="Cycle Segregation Filter: All ↔ Greater Than ↔ Lesser Than">⚖️ Segregate: <span id="hud-seg-counts">All</span></button>
        <button type="button" id="hud-toggle-sides-btn" class="hud-mini-btn" title="Toggle 6-side surface area panel">📐 6 Sides</button>
        <button type="button" id="hud-open-deck-btn" class="hud-mini-btn" style="color:#059669;font-weight:700;" title="Open AI Trainer & Evolution Deck in sidebar">🧬 AI Trainer →</button>
      </div>

      <div id="hud-modules-popover" class="hud-sides-popover" hidden style="max-height:280px;overflow-y:auto;min-width:280px;box-shadow:0 12px 28px rgba(0,0,0,0.5);">
        <div class="hud-sides-title">
          <strong style="color:#38bdf8;display:flex;align-items:center;gap:6px;">🧩 Generated Module Components:</strong>
          <button type="button" id="hud-modules-close">✕</button>
        </div>
        <div id="hud-modules-list" style="display:flex;flex-direction:column;gap:5px;margin-top:8px;"></div>
      </div>

      <div id="hud-loops-popover" class="hud-sides-popover" hidden style="max-height:280px;overflow-y:auto;min-width:300px;box-shadow:0 12px 28px rgba(0,0,0,0.5);">
        <div class="hud-sides-title">
          <strong style="color:#10b981;display:flex;align-items:center;gap:6px;">🔄 Connected Loop Lengths Breakdown:</strong>
          <button type="button" id="hud-loops-close">✕</button>
        </div>
        <div style="background:#090d16;border:1px solid #334155;border-radius:6px;padding:6px 10px;margin:6px 0;font-size:11px;display:flex;flex-direction:column;gap:3px;">
          <div style="display:flex;justify-content:space-between;"><span style="color:#94a3b8;">Total Closed Loop Length:</span><strong id="hud-loop-total-closed" style="color:#10b981;">0 mm</strong></div>
          <div style="display:flex;justify-content:space-between;"><span style="color:#94a3b8;">Total Open Track Length:</span><strong id="hud-loop-total-open" style="color:#f59e0b;">0 mm</strong></div>
          <div style="display:flex;justify-content:space-between;border-top:1px dashed #334155;padding-top:3px;"><span style="color:#cbd5e1;font-weight:700;">Grand Total Length:</span><strong id="hud-loop-grand-total" style="color:#fff;">0 mm</strong></div>
        </div>
        <div id="hud-loops-list" style="display:flex;flex-direction:column;gap:5px;"></div>
      </div>

      <div id="hud-sides-popover" class="hud-sides-popover" hidden>
        <div class="hud-sides-title">
          <strong>Surface Area by Facing Side:</strong>
          <button type="button" id="hud-sides-close">✕</button>
        </div>
        <table class="hud-sides-table">
          <tbody>
            <tr><td><strong>+X (Right)</strong></td><td id="hud-side-px">--</td><td><strong>−X (Left)</strong></td><td id="hud-side-nx">--</td></tr>
            <tr><td><strong>+Y (Top)</strong></td><td id="hud-side-py">--</td><td><strong>−Y (Bottom)</strong></td><td id="hud-side-ny">--</td></tr>
            <tr><td><strong>+Z (Front)</strong></td><td id="hud-side-pz">--</td><td><strong>−Z (Back)</strong></td><td id="hud-side-nz">--</td></tr>
          </tbody>
        </table>
      </div>
    `;
    viewport.prepend(hud);
  }

  mountSegregationFilterBar() {
    const outcomesHeader = document.querySelector('.outcomes-header');
    if (!outcomesHeader || $('seg-filter-bar')) return;

    const bar = document.createElement('div');
    bar.id = 'seg-filter-bar';
    bar.className = 'seg-filter-bar';
    bar.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span style="font-weight:800;color:#0f172a;display:inline-flex;align-items:center;gap:4px;">
          <span>⚖️</span>
          <span>SEGREGATE OUTCOMES:</span>
        </span>
        <div class="seg-segmented" id="seg-view-group">
          <button type="button" data-seg-view="all" class="active" title="Show all generated outcomes">All (<span id="seg-count-all">0</span>)</button>
          <button type="button" data-seg-view="greater" data-seg="greater" title="Show only outcomes with surface area greater than or equal to threshold">▲ Greater (<span id="seg-count-greater">0</span>)</button>
          <button type="button" data-seg-view="lesser" data-seg="lesser" title="Show only outcomes with surface area lesser than threshold">▼ Lesser (<span id="seg-count-lesser">0</span>)</button>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:8px;">
        <span style="font-size:11px;color:#64748b;">Threshold: <strong id="seg-bar-thresh-val" style="color:#0f172a;">40,000 mm²</strong></span>
        <button type="button" id="seg-bar-set-current" class="small" style="font-size:10px;padding:2px 7px;cursor:pointer;" title="Set threshold to current outcome's surface area">Set to Current</button>
      </div>
    `;
    outcomesHeader.after(bar);
  }

  mountSidebarPane() {
    return; // Hybridizer tab and sidebar pane removed per user request
    // Add setup tab button if not already present
    const tabsNav = document.querySelector('.tabs[aria-label="Setup sections"]');
    if (tabsNav && !$('tab-hybridizer')) {
      const btn = document.createElement('button');
      btn.id = 'tab-hybridizer';
      btn.dataset.tab = 'hybridizer';
      btn.setAttribute('aria-pressed', 'false');
      btn.style.fontWeight = '700';
      btn.style.color = '#059669';
      btn.textContent = '🧬 Hybridizer';
      tabsNav.appendChild(btn);

      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-tab]').forEach(b => {
          const active = b === btn;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        document.querySelectorAll('[data-pane]').forEach(p => {
          p.hidden = p.dataset.pane !== 'hybridizer';
        });
      });
    }

    // Add setup pane inside setup panel
    const setupPanel = document.querySelector('.setup.panel');
    if (setupPanel && !$('pane-hybridizer')) {
      const pane = document.createElement('section');
      pane.id = 'pane-hybridizer';
      pane.dataset.pane = 'hybridizer';
      pane.hidden = true;
      pane.innerHTML = `
        <div class="section-title">
          <h1>Generation Hybridizer</h1>
          <p>Train and breed assemblies like an AI in a car racing simulator. Rate outputs, segregate by surface area, and track metrics.</p>
        </div>

        <!-- CARD 1: GREATER / LESSER SEGREGATOR & PHENOTYPE FILTER -->
        <div class="hybrid-card" style="border:1.5px solid #059669;">
          <div class="hybrid-card-header" style="display:flex;justify-content:space-between;align-items:flex-start;">
            <div>
              <span class="hybrid-card-kicker">PHENOTYPE SEGREGATION</span>
              <h3 style="color:#065f46;">⚖️ Greater Than / Lesser Than Filter</h3>
            </div>
            <span class="badge" id="sb-seg-active-badge" style="background:#ecfdf5;color:#047857;font-size:11px;font-weight:700;">Active</span>
          </div>

          <label>Metric to Segregate</label>
          <select id="sb-seg-metric">
            <option value="area">🌐 Total Surface Area (mm²)</option>
            <option value="length">〰 Total Track Length (mm)</option>
          </select>

          <div style="margin-top:10px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <label for="sb-seg-threshold-slider">Cutoff Threshold: <output id="sb-seg-thresh-display">40,000 mm²</output></label>
              <div style="display:flex;gap:4px;">
                <button type="button" id="sb-seg-set-cur" class="small" style="font-size:9.5px;padding:1px 5px;" title="Set threshold to current assembly value">Current</button>
                <button type="button" id="sb-seg-set-med" class="small" style="font-size:9.5px;padding:1px 5px;" title="Set to median value of all outcomes">Median</button>
              </div>
            </div>
            <input id="sb-seg-threshold-slider" type="range" min="10000" max="150000" value="40000" step="1000">
          </div>

          <div class="seg-dist-bar">
            <div class="seg-dist-greater" id="sb-dist-greater" style="width:50%;" title="Greater than percentage"></div>
            <div class="seg-dist-lesser" id="sb-dist-lesser" style="width:50%;" title="Lesser than percentage"></div>
          </div>

          <!-- Generational Breakdown Table -->
          <div style="margin:10px 0;border:1px solid #e2e8f0;border-radius:6px;overflow:hidden;">
            <table style="width:100%;border-collapse:collapse;font-size:11px;text-align:left;">
              <thead style="background:#f1f5f9;color:#475569;">
                <tr><th style="padding:4px 6px;">Generation</th><th style="padding:4px 6px;color:#047857;">▲ Greater (≥)</th><th style="padding:4px 6px;color:#c2410c;">▼ Lesser (<)</th></tr>
              </thead>
              <tbody id="sb-seg-gen-table">
                <tr><td colspan="3" style="padding:6px;color:#64748b;">No generated outcomes yet.</td></tr>
              </tbody>
            </table>
          </div>

          <label>Filter Segregated Gallery View</label>
          <div class="segmented" id="sb-seg-view-tabs" style="margin-top:4px;">
            <button type="button" data-sb-seg="all" class="active">Show All</button>
            <button type="button" data-sb-seg="greater" style="color:#047857;font-weight:700;">▲ Greater Only</button>
            <button type="button" data-sb-seg="lesser" style="color:#c2410c;font-weight:700;">▼ Lesser Only</button>
          </div>

          <div style="margin-top:10px;padding-top:8px;border-top:1px dashed #cbd5e1;">
            <label>Segregated Breeding Action</label>
            <div style="display:flex;flex-direction:column;gap:5px;margin-top:4px;">
              <button type="button" id="sb-breed-greater-btn" class="primary full" style="background:#059669;border-color:#059669;font-weight:700;font-size:12px;">🧬 Breed ONLY Greater Than (Evolve High Surface)</button>
              <button type="button" id="sb-breed-lesser-btn" class="small full" style="font-weight:700;color:#c2410c;font-size:11px;">🧬 Breed ONLY Lesser Than (Evolve Low Surface)</button>
            </div>
          </div>
        </div>

        <!-- CARD 2: AI RACING TRAINER -->
        <div class="hybrid-card">
          <div class="hybrid-card-header">
            <span class="hybrid-card-kicker">AI RACING TRAINER</span>
            <h3>Evolutionary Optimizer</h3>
          </div>

          <label>Training Objective</label>
          <select id="sb-hybrid-objective">
            <option value="length">🏎️ Max Track Length (Racing Circuit)</option>
            <option value="area">🌐 Max Surface Area</option>
            <option value="balanced">⚖️ Balanced (High Area + Long Route)</option>
            <option value="stars">⭐ Learned Human Ratings (Favorites)</option>
          </select>

          <div style="margin-top:10px;">
            <label>Rate current assembly</label>
            <div class="hybrid-rating" role="group" aria-label="Rate current output">
              ${[1,2,3,4,5].map(n => `<button type="button" data-sb-star="${n}" title="Rate ${n}/5">★</button>`).join('')}
            </div>
            <p id="sb-rating-status" class="hybrid-note">Select or solve an output to rate.</p>
          </div>

          <div style="margin-top:10px;">
            <label for="sb-hybrid-mutation">Exploration / Mutation <output id="sb-mutation-val">25%</output></label>
            <input id="sb-hybrid-mutation" type="range" min="0" max="100" value="25" step="5">
          </div>

          <div style="margin-top:10px;">
            <label for="sb-hybrid-strength">Inheritance / Rating Influence <output id="sb-strength-val">70%</output></label>
            <input id="sb-hybrid-strength" type="range" min="0" max="100" value="70" step="5">
          </div>

          <div style="display:flex;flex-direction:column;gap:6px;margin-top:12px;">
            <button type="button" id="sb-breed-btn" class="hybrid-primary full" style="font-weight:700;">🧬 Breed Next Generation (All Favorites)</button>
            <div style="display:flex;gap:6px;">
              <button type="button" id="sb-train-1g-btn" class="hybrid-secondary" style="flex:1;font-weight:700;color:#c2410c;">🏎️ Train 1 Gen</button>
              <button type="button" id="sb-train-5g-btn" class="hybrid-secondary" style="flex:1;font-weight:700;color:#047857;">⚡ Auto 5 Gens</button>
            </div>
            <button type="button" id="sb-fresh-batch-btn" class="hybrid-secondary full">🎲 Fresh Random Batch</button>
          </div>

          <div id="sb-train-log" style="font-size:11px;color:#047857;background:#f0fdf4;border:1px solid #bbf7d0;padding:6px 8px;border-radius:6px;margin-top:8px;" hidden></div>
        </div>

        <!-- CARD 3: PHYSICAL MEASUREMENTS -->
        <div class="hybrid-card">
          <div class="hybrid-card-header">
            <span class="hybrid-card-kicker">PHYSICAL MEASUREMENTS</span>
            <h3>Surface Area &amp; Side Lengths</h3>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:10px;">
            <div style="background:#f8fafc;padding:8px;border-radius:6px;border:1px solid #e2e8f0;">
              <span style="font-size:10px;font-weight:700;color:#64748b;">TOTAL SURFACE AREA</span>
              <strong id="sb-area-val" style="display:block;font-size:13px;color:#0f172a;margin-top:2px;">--</strong>
            </div>
            <div style="background:#f8fafc;padding:8px;border-radius:6px;border:1px solid #e2e8f0;">
              <span style="font-size:10px;font-weight:700;color:#64748b;">TOTAL TRACK LENGTH</span>
              <strong id="sb-length-val" style="display:block;font-size:13px;color:#0f172a;margin-top:2px;">--</strong>
            </div>
          </div>

          <p id="sb-bounds-val" style="font-size:11px;font-weight:600;color:#334155;margin-bottom:8px;">Bounds: --</p>

          <label>Surface Area by Facing Side</label>
          <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:10px;">
            <tbody>
              <tr><td style="padding:3px;border-bottom:1px solid #e2e8f0;"><strong>+X Right</strong></td><td id="sb-side-px" style="padding:3px;border-bottom:1px solid #e2e8f0;">--</td><td style="padding:3px;border-bottom:1px solid #e2e8f0;"><strong>−X Left</strong></td><td id="sb-side-nx" style="padding:3px;border-bottom:1px solid #e2e8f0;">--</td></tr>
              <tr><td style="padding:3px;border-bottom:1px solid #e2e8f0;"><strong>+Y Top</strong></td><td id="sb-side-py" style="padding:3px;border-bottom:1px solid #e2e8f0;">--</td><td style="padding:3px;border-bottom:1px solid #e2e8f0;"><strong>−Y Bottom</strong></td><td id="sb-side-ny" style="padding:3px;border-bottom:1px solid #e2e8f0;">--</td></tr>
              <tr><td style="padding:3px;border-bottom:1px solid #e2e8f0;"><strong>+Z Front</strong></td><td id="sb-side-pz" style="padding:3px;border-bottom:1px solid #e2e8f0;">--</td><td style="padding:3px;border-bottom:1px solid #e2e8f0;"><strong>−Z Back</strong></td><td id="sb-side-nz" style="padding:3px;border-bottom:1px solid #e2e8f0;">--</td></tr>
            </tbody>
          </table>

          <div style="display:flex;flex-direction:column;gap:6px;">
            <button type="button" id="sb-trace-btn" class="hybrid-secondary full" style="font-weight:700;">🏁 Trace 3D Centerline Track</button>
            <button type="button" id="sb-export-csv-btn" class="hybrid-secondary full">📥 Export Full Measurements CSV</button>
          </div>
        </div>
      `;
      setupPanel.appendChild(pane);
    }
  }

  mountBottomPanels() {
    return; // Bottom panels (Generation hybridizer and Assembly measurements) removed per user request
    const outcomesHeader = document.querySelector('.outcomes-header');
    if (!outcomesHeader || $('generation-hybridizer')) return;

    const panel = document.createElement('section');
    panel.className = 'hybrid-panel';
    panel.id = 'generation-hybridizer';
    panel.setAttribute('aria-label', 'Generation hybridizer');
    panel.innerHTML = `
      <div class="hybrid-top">
        <div>
          <span class="hybrid-kicker">HUMAN-GUIDED EVOLUTION</span>
          <h2>Generation hybridizer</h2>
        </div>
        <span id="hybrid-generation" class="hybrid-generation">Generation 0</span>
      </div>
      <p class="hybrid-caption">Rate what works. Cross your favourites. Explore the next generation like AI in a simulator.</p>
      <div class="hybrid-columns">
        <div>
          <label>Rate the selected outcome</label>
          <div class="hybrid-rating" role="group" aria-label="Rate selected outcome">
            ${[1,2,3,4,5].map(n => `<button type="button" data-rating="${n}" aria-label="Rate ${n} out of 5" aria-pressed="false">★</button>`).join('')}
          </div>
          <div id="hybrid-rating-info" class="hybrid-note">Select a solved outcome to rate it.</div>
          <label for="hybrid-mutation">Exploration <output id="hybrid-mutation-value">25%</output></label>
          <input id="hybrid-mutation" type="range" min="0" max="100" value="25" step="5">
          <p class="hybrid-note">Higher exploration introduces more new arrangements.</p>
        </div>
        <div>
          <label for="hybrid-strength">Influence of your ratings <output id="hybrid-strength-value">70%</output></label>
          <input id="hybrid-strength" type="range" min="0" max="100" value="70" step="5">
          <p id="hybrid-training-info" class="hybrid-note"></p>
          <div class="hybrid-parent-row">
            <label for="hybrid-parent-a">Parent A<select id="hybrid-parent-a"><option value="">Auto · highest rated</option></select></label>
            <label for="hybrid-parent-b">Parent B<select id="hybrid-parent-b"><option value="">Auto · another favourite</option></select></label>
          </div>
        </div>
      </div>
      <div class="hybrid-actions">
        <button id="hybrid-breed" class="hybrid-primary">Breed next generation</button>
        <button id="hybrid-explore" class="hybrid-secondary">Fresh random batch</button>
        <button id="hybrid-save-selected" class="hybrid-secondary">Save selected project</button>
        <button id="hybrid-export" class="hybrid-secondary">Export ratings</button>
        <button id="hybrid-import" class="hybrid-secondary">Import ratings</button>
        <input type="file" id="hybrid-import-file" accept=".json" hidden>
      </div>
      <p id="hybrid-status" class="hybrid-status" role="status" aria-live="polite">Start by rating one or more outputs.</p>
      <details>
        <summary id="hybrid-history-summary">Rating history</summary>
        <div class="route-scroll">
          <table>
            <thead><tr><th>Seed</th><th>Rating</th><th>Generation</th><th>Parent</th><th></th></tr></thead>
            <tbody id="hybrid-history"></tbody>
          </table>
        </div>
      </details>
    `;
    outcomesHeader.before(panel);

    const measure = document.createElement('section');
    measure.className = 'route-panel';
    measure.id = 'assembly-measurements';
    measure.setAttribute('aria-label', 'Assembly measurements');
    measure.innerHTML = `
      <div class="hybrid-top">
        <div>
          <span class="hybrid-kicker">GEOMETRY &amp; CONNECTED ROUTES</span>
          <h2>Assembly measurements</h2>
        </div>
        <button id="route-refresh" class="hybrid-secondary">Recalculate</button>
      </div>
      <p class="hybrid-caption">Lengths follow the socket centrelines through your assembly.</p>
      <div id="route-empty" class="route-empty">Solve an assembly to calculate its measurements.</div>
      <div id="route-results" hidden>
        <div class="route-metrics">
          <div class="route-metric">
            <span>Total mesh surface area</span>
            <strong id="measure-area"></strong>
            <small>All rendered triangles, including mating surfaces</small>
          </div>
          <div class="route-metric">
            <span>Total connected network length</span>
            <strong id="measure-length"></strong>
            <small>Every centreline segment counted once</small>
          </div>
        </div>
        <p id="measure-dimensions" class="hybrid-note"></p>
        <div id="measure-axis" class="route-axis"></div>
        <div class="hybrid-actions">
          <button id="route-pick-start" class="hybrid-secondary" aria-pressed="false">Pick start cell</button>
          <button id="route-pick-end" class="hybrid-secondary" aria-pressed="false">Pick end cell</button>
          <button id="route-clear" class="hybrid-secondary">Clear route</button>
          <button id="route-export" class="hybrid-secondary">Export measurements CSV</button>
        </div>
        <p id="route-pick-status" class="hybrid-note" role="status" aria-live="polite">Pick two occupied cells in the 3D view to trace the shortest connected route.</p>
        <div id="route-picked" class="route-picked" hidden></div>
        <details open>
          <summary id="route-count">Connected routes</summary>
          <div class="route-scroll">
            <table>
              <thead><tr><th>Route</th><th>Length</th><th>X</th><th>Y</th><th>Z</th><th>Action</th></tr></thead>
              <tbody id="route-table"></tbody>
            </table>
          </div>
        </details>
        <details>
          <summary>Surface area by side</summary>
          <table>
            <thead><tr><th>Facing side</th><th>Mesh surface area</th></tr></thead>
            <tbody id="measure-sides"></tbody>
          </table>
        </details>
      </div>
    `;
    const outcomes = $('outcomes');
    if (outcomes) outcomes.after(measure);
  }

  message(text, error = false) {
    if ($('hybrid-status')) {
      $('hybrid-status').textContent = text;
      $('hybrid-status').classList.toggle('error', error);
    }
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        version: 1,
        samples: this.samples,
        generation: this.generation,
        segThreshold: this.segThreshold,
        segMetric: this.segMetric
      }));
      return true;
    } catch {
      this.message('Browser storage full. Export ratings now to keep your feedback.', true);
      return false;
    }
  }

  bind() {
    // 1. Rating handler
    const rateHandler = (rating) => {
      try {
        const { result, project } = this.api.current();
        if (result?.status !== 'solved') throw new Error('Solve or select a solved outcome first.');
        const id = outcomeKey(result, project), old = this.samples.find(s => s.id === id);
        const sample = {
          ...makeSample(result, project, Number(rating), old),
          meshArea: this.mesh?.area || 0,
          trackLength: this.network?.totalLength || 0,
          generation: project.hybridLineage?.generation || this.generation || 0
        };
        this.samples = [...this.samples.filter(s => s.id !== id), sample].slice(-60);
        const saved = this.save();
        this.refresh();
        if (saved) {
          const msg = `Seed ${result.seed} rated ${rating}/5★! Ready to breed.`;
          this.message(msg);
          if ($('sb-rating-status')) $('sb-rating-status').textContent = msg;
        }
      } catch (e) {
        this.message(e.message, true);
        if ($('sb-rating-status')) $('sb-rating-status').textContent = e.message;
      }
    };

    document.querySelectorAll('[data-rating]').forEach(b => b.addEventListener('click', () => rateHandler(b.dataset.rating)));
    document.querySelectorAll('[data-hud-star]').forEach(b => b.addEventListener('click', () => rateHandler(b.dataset.hudStar)));
    document.querySelectorAll('[data-sb-star]').forEach(b => b.addEventListener('click', () => rateHandler(b.dataset.sbStar)));

    // 2. Segregation View Filters
    const setSegFilter = (mode) => {
      this.segFilter = mode;
      document.querySelectorAll('[data-seg-view]').forEach(b => b.classList.toggle('active', b.dataset.segView === mode));
      document.querySelectorAll('[data-sb-seg]').forEach(b => b.classList.toggle('active', b.dataset.sbSeg === mode));
      this.applySegregationToCards();
      if ($('hud-seg-counts')) {
        $('hud-seg-counts').textContent = mode === 'all' ? 'All' : (mode === 'greater' ? '▲ Greater' : '▼ Lesser');
      }
    };

    document.querySelectorAll('[data-seg-view]').forEach(b => b.addEventListener('click', () => setSegFilter(b.dataset.segView)));
    document.querySelectorAll('[data-sb-seg]').forEach(b => b.addEventListener('click', () => setSegFilter(b.dataset.sbSeg)));

    // Cycle HUD seg button
    $('hud-seg-cycle-btn')?.addEventListener('click', () => {
      const next = this.segFilter === 'all' ? 'greater' : (this.segFilter === 'greater' ? 'lesser' : 'all');
      setSegFilter(next);
    });

    // Segregation threshold slider & metric
    const updateThresh = (val) => {
      this.segThreshold = Number(val);
      const isArea = this.segMetric === 'area';
      const formatted = isArea ? `${number(this.segThreshold)} mm²` : `${number(this.segThreshold)} mm`;
      if ($('sb-seg-thresh-display')) $('sb-seg-thresh-display').textContent = formatted;
      if ($('seg-bar-thresh-val')) $('seg-bar-thresh-val').textContent = formatted;
      if ($('sb-seg-threshold-slider')) $('sb-seg-threshold-slider').value = this.segThreshold;
      this.save();
      this.refresh();
    };

    $('sb-seg-threshold-slider')?.addEventListener('input', e => updateThresh(e.target.value));

    $('sb-seg-metric')?.addEventListener('change', e => {
      this.segMetric = e.target.value;
      if (this.segMetric === 'area') {
        $('sb-seg-threshold-slider').min = 10000;
        $('sb-seg-threshold-slider').max = 150000;
        $('sb-seg-threshold-slider').step = 1000;
        updateThresh(this.mesh?.area || 40000);
      } else {
        $('sb-seg-threshold-slider').min = 500;
        $('sb-seg-threshold-slider').max = 5000;
        $('sb-seg-threshold-slider').step = 50;
        updateThresh(this.network?.totalLength || 2500);
      }
    });

    // Auto Threshold Buttons
    const setCurrentThresh = () => {
      const val = this.segMetric === 'area' ? (this.mesh?.area || 40000) : (this.network?.totalLength || 2500);
      updateThresh(Math.round(val));
    };
    $('sb-seg-set-cur')?.addEventListener('click', setCurrentThresh);
    $('seg-bar-set-current')?.addEventListener('click', setCurrentThresh);

    $('sb-seg-set-med')?.addEventListener('click', () => {
      const values = this.api.outcomes().map(o => o?._segValue).filter(v => Number.isFinite(v)).sort((a,b)=>a-b);
      if (values.length) {
        const med = values[Math.floor(values.length / 2)];
        updateThresh(Math.round(med));
      }
    });

    // Segregated Breeding Buttons
    $('sb-breed-greater-btn')?.addEventListener('click', () => this.breedSegregated('greater'));
    $('sb-breed-lesser-btn')?.addEventListener('click', () => this.breedSegregated('lesser'));

    // Standard Breed
    $('hybrid-breed')?.addEventListener('click', () => this.breedSegregated('all'));
    $('hud-breed-btn')?.addEventListener('click', () => this.breedSegregated('all'));
    $('sb-breed-btn')?.addEventListener('click', () => this.breedSegregated('all'));

    // Auto-Train
    $('hud-train-btn')?.addEventListener('click', () => this.autoTrain(1, $('sb-hybrid-objective')?.value || 'length'));
    $('sb-train-1g-btn')?.addEventListener('click', () => this.autoTrain(1, $('sb-hybrid-objective')?.value || 'length'));
    $('sb-train-5g-btn')?.addEventListener('click', () => this.autoTrain(5, $('sb-hybrid-objective')?.value || 'length'));

    // Explore / Fresh Batch
    $('hybrid-explore')?.addEventListener('click', () => this.api.explore());
    $('sb-fresh-batch-btn')?.addEventListener('click', () => this.api.explore());

    // 3D Track Toggle
    const toggleTrack = () => {
      this.isRouteTracingActive = !this.isRouteTracingActive;
      if (this.isRouteTracingActive) {
        if (this.network && this.network.routes.length > 0) {
          this.highlight(this.network.routes[0], 'Longest Track · Centerline');
        }
      } else {
        this.clearOverlay();
      }
      $('hud-trace-btn')?.classList.toggle('active', this.isRouteTracingActive);
      $('sb-trace-btn')?.classList.toggle('active', this.isRouteTracingActive);
    };
    $('hud-trace-btn')?.addEventListener('click', toggleTrack);
    $('sb-trace-btn')?.addEventListener('click', toggleTrack);

    // Toggle 6 sides popover
    const toggleSides = () => {
      const pop = $('hud-sides-popover');
      if (pop) pop.hidden = !pop.hidden;
    };
    
    // HUD Minimize Toggle
    $('hud-minimize-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const hud = $('wfc-hybrid-hud');
      if (hud) {
        hud.classList.toggle('minimized');
        $('hud-minimize-btn').textContent = hud.classList.contains('minimized') ? '+' : '_';
      }
    });
    $('hud-min-summary')?.addEventListener('click', () => {
      const hud = $('wfc-hybrid-hud');
      if (hud) {
        hud.classList.remove('minimized');
        $('hud-minimize-btn').textContent = '_';
      }
    });

    // Loops Popover Toggle
    const toggleLoops = () => {
      const pop = $('hud-loops-popover');
      if (pop) pop.hidden = !pop.hidden;
    };
    $('hud-metric-loops')?.addEventListener('click', toggleLoops);
    $('sb-calc-loops-btn')?.addEventListener('click', () => {
      const hud = $('wfc-hybrid-hud');
      if (hud && hud.hidden) hud.hidden = false;
      if (hud && hud.classList.contains('minimized')) hud.classList.remove('minimized');
      toggleLoops();
    });
    $('hud-loops-close')?.addEventListener('click', () => { if ($('hud-loops-popover')) $('hud-loops-popover').hidden = true; });

    // Generate 16 Variations button
    $('hud-generate-16-btn')?.addEventListener('click', () => {
      if (window.generate16FromCurrent) {
        window.generate16FromCurrent();
      }
    });

    const toggleModules = () => {
      const pop = $('hud-modules-popover');
      if (pop) pop.hidden = !pop.hidden;
    };
    $('hud-metric-modules')?.addEventListener('click', toggleModules);
    $('hud-modules-close')?.addEventListener('click', () => { if ($('hud-modules-popover')) $('hud-modules-popover').hidden = true; });

    $('hud-metric-area')?.addEventListener('click', toggleSides);
    $('hud-toggle-sides-btn')?.addEventListener('click', toggleSides);
    $('hud-sides-close')?.addEventListener('click', () => { if ($('hud-sides-popover')) $('hud-sides-popover').hidden = true; });

    // Open Sidebar Tab
    $('hud-open-deck-btn')?.addEventListener('click', () => $('tab-hybridizer')?.click());
    $('hud-16grid-btn')?.addEventListener('click', () => {
      window.open('./prototypes-16-grid.html', '_blank');
    });
    $('hud-close-btn')?.addEventListener('click', () => {
      const hud = $('wfc-hybrid-hud');
      if (hud) hud.hidden = true;
    });

    // CSV Exports
    $('sb-export-csv-btn')?.addEventListener('click', () => this.exportMeasurements());
    $('route-export')?.addEventListener('click', () => this.exportMeasurements());

    // Route inspection
    $('route-refresh')?.addEventListener('click', () => this.measure());
    for (const mode of ['start', 'end']) {
      $('route-pick-' + mode)?.addEventListener('click', () => {
        this.pick = mode;
        this.api.viewer().renderer.domElement.style.cursor = 'crosshair';
        this.api.preparePick();
        if ($('route-pick-status')) $('route-pick-status').textContent = `Click the ${mode} cell in the 3D assembly.`;
        for (const m of ['start', 'end']) $('route-pick-' + m)?.setAttribute('aria-pressed', String(m === mode));
        this.api.viewer().container.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
    $('route-clear')?.addEventListener('click', () => this.clearRoute());
    $('route-table')?.addEventListener('click', event => {
      const b = event.target.closest('[data-route]');
      if (b) this.highlight(this.network.routes[Number(b.dataset.route)], `Route ${Number(b.dataset.route) + 1}`);
    });

    // Rating History removal
    $('hybrid-history')?.addEventListener('click', event => {
      const button = event.target.closest('[data-remove-rating]');
      if (!button) return;
      this.samples = this.samples.filter(s => s.id !== button.dataset.removeRating);
      if (!this.samples.length) this.generation = 0;
      this.save();
      this.refresh();
    });

    // Export / Import
    $('hybrid-export')?.addEventListener('click', () => {
      download('wfc-hybridizer-ratings.json', JSON.stringify({
        app: 'WFC Generation Hybridizer',
        version: 1,
        generation: this.generation,
        segThreshold: this.segThreshold,
        segMetric: this.segMetric,
        samples: this.samples
      }, null, 2));
    });
    $('hybrid-import')?.addEventListener('click', () => $('hybrid-import-file')?.click());
    $('hybrid-import-file')?.addEventListener('change', async event => {
      try {
        const file = event.target.files[0];
        if (!file) return;
        const data = JSON.parse(await file.text());
        if (data.app !== 'WFC Generation Hybridizer' || !Array.isArray(data.samples)) throw new Error('Invalid ratings file.');
        const merged = new Map(this.samples.map(s => [s.id, s]));
        data.samples.forEach(s => merged.set(s.id, s));
        this.samples = [...merged.values()].slice(-60);
        this.generation = Math.max(this.generation, Number(data.generation) || 0);
        if (data.segThreshold) this.segThreshold = Number(data.segThreshold);
        this.save();
        this.refresh();
        this.message(`Imported ${data.samples.length} ratings.`);
      } catch (e) {
        this.message(e.message, true);
      }
    });
  }

  // Breed from specific segregated tier ('greater', 'lesser', or 'all')
  breedSegregated(tier = 'all') {
    try {
      const project = this.api.project();
      const generation = this.generation + 1;
      const isArea = this.segMetric === 'area';
      const key = isArea ? 'meshArea' : 'trackLength';

      let pool = this.samples;
      if (tier === 'greater') {
        const filtered = this.samples.filter(s => (s[key] || 0) >= this.segThreshold);
        if (filtered.length) pool = filtered;
      } else if (tier === 'lesser') {
        const filtered = this.samples.filter(s => (s[key] || 0) < this.segThreshold);
        if (filtered.length) pool = filtered;
      }

      if (!pool.length) {
        // Fallback: use current outcome as parent
        const cur = this.api.current();
        if (cur.result?.status === 'solved') {
          pool = [{
            ...makeSample(cur.result, project, 5),
            meshArea: this.mesh?.area || 0,
            trackLength: this.network?.totalLength || 0
          }];
        }
      }

      const mut = Number($('sb-hybrid-mutation')?.value || $('hybrid-mutation')?.value || 25) / 100;
      const str = Number($('sb-hybrid-strength')?.value || $('hybrid-strength')?.value || 70) / 100;

      const candidates = breedCandidates(project, pool, {
        generation,
        mutation: mut,
        strength: str,
        parentA: pool[0]?.id || '',
        parentB: pool[1]?.id || ''
      });

      this.api.generate(candidates);
      this.generation = generation;
      this.save();
      this.refresh();
      this.message(`Breeding Gen ${generation} (${tier.toUpperCase()} tier): ${candidates.length} candidates.`);
    } catch (e) {
      this.message(e.message, true);
    }
  }

  refresh() {
    const project = this.api.project();
    const family = familyKey(project);
    const samples = this.samples.filter(s => s.family === family);
    const current = this.api.current();
    const rated = current.result?.status === 'solved' ? this.samples.find(s => s.id === outcomeKey(current.result, current.project)) : null;
    const currentRating = rated?.rating || 0;

    // Update HUD
    if ($('hud-gen-badge')) $('hud-gen-badge').textContent = `🧬 GEN ${this.generation}`;
    if ($('hybrid-generation')) $('hybrid-generation').textContent = `Generation ${this.generation}`;

    document.querySelectorAll('[data-hud-star]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.hudStar) <= currentRating);
    });
    document.querySelectorAll('[data-sb-star]').forEach(b => {
      b.classList.toggle('active', Number(b.dataset.sbStar) <= currentRating);
    });
    document.querySelectorAll('[data-rating]').forEach(b => {
      b.disabled = current.result?.status !== 'solved' || this.api.busy();
      b.setAttribute('aria-pressed', String(Number(b.dataset.rating) <= currentRating));
    });

    const statusText = current.result?.status === 'solved'
      ? `Seed ${current.result.seed} · ${rated ? `Rated ${rated.rating}/5★` : 'Not rated yet'}${current.project.hybridLineage ? ` · Gen ${current.project.hybridLineage.generation}` : ''}`
      : 'Select a solved outcome to rate it.';
    if ($('hybrid-rating-info')) $('hybrid-rating-info').textContent = statusText;
    if ($('sb-rating-status')) $('sb-rating-status').textContent = statusText;

    // Segregate Outcomes & History
    if (this.api.segregation !== false) this.processSegregation(samples);
  }

  processSegregation(samples) {
    const isArea = this.segMetric === 'area';
    const outcomes = this.api.outcomes();
    let greaterCount = 0, lesserCount = 0;

    // 1. Measure and tag current outcomes batch
    outcomes.forEach((item, index) => {
      if (!item || !item.result || item.result.status !== 'solved') return;
      if (!item._measured) {
        const m = fastMeasureOutcome(item.result, item.project || this.api.project());
        if (m) {
          item._meshArea = m.mesh.area;
          item._trackLength = m.network.totalLength;
          item._measured = true;
        }
      }
      const val = isArea ? item._meshArea : item._trackLength;
      item._segValue = val;
      item._isGreater = val >= this.segThreshold;
      if (item._isGreater) greaterCount++; else lesserCount++;
    });

    const total = outcomes.filter(o => o?.result?.status === 'solved').length;
    if ($('seg-count-all')) $('seg-count-all').textContent = total;
    if ($('seg-count-greater')) $('seg-count-greater').textContent = greaterCount;
    if ($('seg-count-lesser')) $('seg-count-lesser').textContent = lesserCount;
    if ($('hud-seg-counts')) $('hud-seg-counts').textContent = `▲ ${greaterCount} · ▼ ${lesserCount}`;

    // Update distribution bar
    const greaterPct = total ? (greaterCount / total) * 100 : 50;
    if ($('sb-dist-greater')) $('sb-dist-greater').style.width = greaterPct + '%';
    if ($('sb-dist-lesser')) $('sb-dist-lesser').style.width = (100 - greaterPct) + '%';

    // 2. Compute generational segregation across history samples
    const genMap = new Map();
    samples.forEach(s => {
      const g = s.generation || 0;
      if (!genMap.has(g)) genMap.set(g, { greater: 0, lesser: 0 });
      const val = isArea ? (s.meshArea || 0) : (s.trackLength || 0);
      if (val >= this.segThreshold) genMap.get(g).greater++;
      else genMap.get(g).lesser++;
    });

    // Also include current outcomes into genMap
    outcomes.forEach(item => {
      if (!item || !item.result || item.result.status !== 'solved') return;
      const g = item.project?.hybridLineage?.generation || this.generation || 0;
      if (!genMap.has(g)) genMap.set(g, { greater: 0, lesser: 0 });
      if (item._isGreater) genMap.get(g).greater++;
      else genMap.get(g).lesser++;
    });

    if ($('sb-seg-gen-table')) {
      const rows = [];
      const sortedGens = [...genMap.keys()].sort((a,b)=>a-b);
      sortedGens.forEach(g => {
        const { greater, lesser } = genMap.get(g);
        rows.push(`<tr>
          <td style="padding:3px 6px;"><strong>Gen ${g}</strong></td>
          <td style="padding:3px 6px;color:#047857;font-weight:700;">▲ ${greater}</td>
          <td style="padding:3px 6px;color:#c2410c;font-weight:700;">▼ ${lesser}</td>
        </tr>`);
      });
      $('sb-seg-gen-table').innerHTML = rows.join('') || '<tr><td colspan="3" style="padding:6px;color:#64748b;">No generated outcomes yet.</td></tr>';
    }

    // Apply visibility and badges to outcome cards
    this.applySegregationToCards();
  }

  applySegregationToCards() {
    const outcomes = this.api.outcomes();
    const isArea = this.segMetric === 'area';

    for (const [index, item] of outcomes.entries()) {
      const card = document.querySelector(`[data-outcome="${index}"]`);
      if (!card || !item) continue;

      // Update segregation badge on card
      card.querySelector('.seg-badge')?.remove();
      if (item._segValue !== undefined) {
        const badge = document.createElement('span');
        badge.className = `seg-badge ${item._isGreater ? 'greater' : 'lesser'}`;
        const formatted = isArea ? `${number(item._segValue/100)} cm²` : `${number(item._segValue)} mm`;
        badge.textContent = `${item._isGreater ? '▲' : '▼'} ${formatted}`;
        card.prepend(badge);
      }

      // Apply filter visibility
      const hide = (this.segFilter === 'greater' && !item._isGreater) || (this.segFilter === 'lesser' && item._isGreater);
      card.classList.toggle('seg-dimmed', hide);
      card.classList.toggle('seg-hidden', false);
    }
  }

  updated() {
    this.refresh();
    const { result, project } = this.api.current();
    if (result !== this.lastResult || project !== this.lastProject) {
      this.lastResult = result;
      this.lastProject = project;
      this.measure();
    }
  }

  measure() {
    this.clearOverlay();
    const { result, project } = this.api.current();
    if (result?.status !== 'solved') {
      this.network = null;
      if ($('route-empty')) $('route-empty').hidden = false;
      if ($('route-results')) $('route-results').hidden = true;
      if ($('hud-area-val')) $('hud-area-val').textContent = '--';
      if ($('hud-length-val')) $('hud-length-val').textContent = '--';
      if ($('hdr-area-val')) $('hdr-area-val').textContent = '--';
      if ($('hdr-loops-val')) $('hdr-loops-val').textContent = '--';
      return;
    }

    try {
      this.network = buildRouteNetwork(result, project);

      const instances = [];
      const matrix = new THREE.Matrix4();
      const world = new THREE.Matrix4();
      const viewer = this.api.viewer();
      viewer.group.updateWorldMatrix(true, true);

      for (const mesh of viewer.group.children) {
        if (!mesh.isInstancedMesh || mesh.userData.placeholder || mesh.userData.module?.kind === 'void') continue;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          world.multiplyMatrices(mesh.matrixWorld, matrix);
          instances.push({
            positions: mesh.geometry.attributes.position.array,
            indices: mesh.geometry.index?.array,
            matrix: [...world.elements],
            cell: mesh.userData.cells[i],
            module: mesh.userData.module.id
          });
        }
      }

      this.mesh = meshMeasurements(instances);

      // Update Viewport HUD
      if ($('hud-area-val')) $('hud-area-val').textContent = area(this.mesh.area);
      if ($('hud-tri-val')) $('hud-tri-val').textContent = `${number(this.mesh.triangles)} triangles`;
      if ($('hud-length-val')) $('hud-length-val').textContent = length(this.network.totalLength);
      if ($('hud-bounds-val')) $('hud-bounds-val').textContent = `${this.mesh.dimensions.map(number).join(' × ')} mm`;
      
      // Update Sidebar Loop Lengths & Surface Area
      if ($('sb-area-val')) $('sb-area-val').textContent = area(this.mesh.area);
      if ($('sb-length-val')) $('sb-length-val').textContent = length(this.network.totalLength);
      if ($('sb-loops-val')) $('sb-loops-val').textContent = `${Math.round(this.network.totalLoopLength || 0).toLocaleString()} mm (${((this.network.totalLoopLength || 0)/10).toFixed(1)} cm)`;
      if ($('sb-loops-count')) $('sb-loops-count').textContent = `${this.network.closedLoopsCount || 0} closed loops`;

      // Update 6 Sides in HUD
      if ($('hud-side-px')) $('hud-side-px').textContent = area(this.mesh.sides[0]);
      if ($('hud-side-nx')) $('hud-side-nx').textContent = area(this.mesh.sides[1]);
      if ($('hud-side-py')) $('hud-side-py').textContent = area(this.mesh.sides[2]);
      if ($('hud-side-ny')) $('hud-side-ny').textContent = area(this.mesh.sides[3]);
      if ($('hud-side-pz')) $('hud-side-pz').textContent = area(this.mesh.sides[4]);
      if ($('hud-side-nz')) $('hud-side-nz').textContent = area(this.mesh.sides[5]);

      // Calculate Generated Modules Breakdown for active assembly
      const chosen = Array.isArray(result.chosen) || result.chosen?.length !== undefined
        ? Array.from(result.chosen)
        : Object.values(result.chosen);
      const modMap = new Map(project.modules.map(m => [m.id, m]));
      const breakdown = {};
      let totalNonVoid = 0;
      chosen.forEach(c => {
        if (c < 0) return;
        const v = result.variants[c];
        const m = modMap.get(v?.module);
        if (!m || m.kind === 'void') return;
        totalNonVoid++;
        if (!breakdown[m.id]) {
          breakdown[m.id] = { id: m.id, name: m.name, kind: m.kind, color: m.color || '#3b82f6', count: 0 };
        }
        breakdown[m.id].count++;
      });
      const modItems = Object.values(breakdown).sort((a, b) => b.count - a.count);
      modItems.forEach(item => {
        item.percentage = totalNonVoid > 0 ? Number(((item.count / totalNonVoid) * 100).toFixed(1)) : 0;
      });

      if ($('hud-modules-val')) $('hud-modules-val').textContent = `${totalNonVoid} units`;
      
      // Update Loop Lengths in HUD
      const loopLenMm = Math.round(this.network.totalLoopLength || 0);
      const openLenMm = Math.round(this.network.totalOpenLength || 0);
      const totalLenMm = Math.round(this.network.totalLength || 0);
      const closedCount = this.network.closedLoopsCount || 0;

      if ($('hud-loops-val')) $('hud-loops-val').textContent = `${loopLenMm.toLocaleString()} mm`;
      if ($('hud-loops-sub')) $('hud-loops-sub').textContent = `${closedCount} closed loop${closedCount === 1 ? '' : 's'}`;
      if ($('hud-min-loops')) $('hud-min-loops').textContent = `${loopLenMm} mm loops`;
      if ($('hud-min-area')) $('hud-min-area').textContent = area(this.mesh.area);
      if ($('hud-min-gen')) $('hud-min-gen').textContent = `🧬 GEN ${this.generation}`;
      if ($('hud-min-mods')) $('hud-min-mods').textContent = `${totalNonVoid} mods`;

      // Live Header Bar Metrics Pill
      if ($('hdr-loops-val')) $('hdr-loops-val').textContent = `${loopLenMm.toLocaleString()} mm`;
      if ($('hdr-area-val')) $('hdr-area-val').textContent = area(this.mesh.area);

      if ($('hud-loop-total-closed')) $('hud-loop-total-closed').textContent = `${loopLenMm.toLocaleString()} mm (${(loopLenMm/10).toFixed(1)} cm)`;
      if ($('hud-loop-total-open')) $('hud-loop-total-open').textContent = `${openLenMm.toLocaleString()} mm (${(openLenMm/10).toFixed(1)} cm)`;
      if ($('hud-loop-grand-total')) $('hud-loop-grand-total').textContent = `${totalLenMm.toLocaleString()} mm (${(totalLenMm/10).toFixed(1)} cm)`;

      const loopsListEl = $('hud-loops-list');
      if (loopsListEl && this.network.routes) {
        loopsListEl.innerHTML = this.network.routes.map(r => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px;background:rgba(30,41,59,0.7);border-radius:4px;font-size:10.5px;border-left:3px solid ${r.closed ? '#10b981' : '#f59e0b'};">
            <div style="display:flex;align-items:center;gap:6px;">
              <span style="font-weight:700;color:${r.closed ? '#a7f3d0' : '#fed7aa'};">${r.closed ? '🔄 Loop' : '〰 Path'} #${r.id}</span>
              <span style="color:#94a3b8;font-size:9.5px;">(${r.points.length} pts)</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <strong style="color:#f8fafc;">${Math.round(r.length)} mm</strong>
              <button type="button" class="hud-mini-btn" data-trace-route-id="${r.id}" style="padding:1px 6px;font-size:9px;">🏁 Trace</button>
            </div>
          </div>
        `).join('');

        loopsListEl.querySelectorAll('[data-trace-route-id]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const rId = Number(btn.dataset.traceRouteId);
            const route = this.network.routes.find(x => x.id === rId);
            if (route) {
              this.highlight(route, (route.closed ? 'Closed Loop' : 'Path') + ' #' + route.id);
            }
          });
        });
      }

      if ($('hud-modules-sub')) $('hud-modules-sub').textContent = `${modItems.length} types placed`;

      const listEl = $('hud-modules-list');
      if (listEl) {
        listEl.innerHTML = modItems.map(m => `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px;background:rgba(30,41,59,0.7);border-radius:4px;font-size:11px;border-left:3px solid ${m.color};">
            <div style="display:flex;align-items:center;gap:6px;">
              <span style="width:8px;height:8px;border-radius:50%;background:${m.color};display:inline-block;"></span>
              <strong style="color:#f8fafc;">${m.name}</strong>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="color:#94a3b8;font-size:10px;">${m.percentage}%</span>
              <span style="background:#0f172a;border:1px solid #334155;color:#38bdf8;padding:1px 6px;border-radius:10px;font-weight:700;">${m.count}</span>
            </div>
          </div>
        `).join('');
      }

      // Update Sidebar Pane
      if ($('sb-area-val')) $('sb-area-val').textContent = area(this.mesh.area);
      if ($('sb-length-val')) $('sb-length-val').textContent = length(this.network.totalLength);
      if ($('sb-bounds-val')) $('sb-bounds-val').textContent = `Bounds: ${this.mesh.dimensions.map(number).join(' × ')} mm (${number(this.mesh.triangles)} tris)`;
      if ($('sb-side-px')) $('sb-side-px').textContent = area(this.mesh.sides[0]);
      if ($('sb-side-nx')) $('sb-side-nx').textContent = area(this.mesh.sides[1]);
      if ($('sb-side-py')) $('sb-side-py').textContent = area(this.mesh.sides[2]);
      if ($('sb-side-ny')) $('sb-side-ny').textContent = area(this.mesh.sides[3]);
      if ($('sb-side-pz')) $('sb-side-pz').textContent = area(this.mesh.sides[4]);
      if ($('sb-side-nz')) $('sb-side-nz').textContent = area(this.mesh.sides[5]);

      // Update Bottom Panel
      if ($('route-empty')) $('route-empty').hidden = true;
      if ($('route-results')) $('route-results').hidden = false;
      if ($('measure-area')) $('measure-area').textContent = area(this.mesh.area);
      if ($('measure-length')) $('measure-length').textContent = length(this.network.totalLength);
      if ($('measure-dimensions')) $('measure-dimensions').textContent = `Actual mesh bounds (X × Y × Z): ${this.mesh.dimensions.map(number).join(' × ')} mm · ${number(this.mesh.triangles)} triangles`;
      if ($('measure-axis')) $('measure-axis').innerHTML = this.network.axisLengths.map((n, i) => `<span>${['X width', 'Y height', 'Z depth'][i]}: <strong>${length(n)}</strong></span>`).join('');
      if ($('route-count')) $('route-count').textContent = `${this.network.routes.length} connected routes`;
      if ($('route-table')) {
        $('route-table').innerHTML = this.network.routes.map((r, i) =>
          `<tr data-route-row="${i}"><td>${i + 1}${r.closed ? ' · loop' : ''}</td><td>${length(r.length)}</td>${r.axisLengths.map(n => `<td>${number(n)}</td>`).join('')}<td><button class="hybrid-secondary" data-route="${i}">Show 3D</button></td></tr>`
        ).join('') || '<tr><td colspan="6">No active sockets in this assembly.</td></tr>';
      }
      if ($('measure-sides')) {
        $('measure-sides').innerHTML = this.mesh.sides.map((n, i) =>
          `<tr><td>${['+X right', '−X left', '+Y top', '−Y bottom', '+Z front', '−Z back'][i]}</td><td>${area(n)}</td></tr>`
        ).join('');
      }

      // If route tracing is active, redraw the 3D track automatically
      if (this.isRouteTracingActive && this.network.routes.length > 0) {
        this.highlight(this.network.routes[0], 'Longest Track · Centerline');
      }
    } catch (e) {
      if ($('route-empty')) {
        $('route-empty').hidden = false;
        $('route-empty').textContent = 'Could not measure: ' + e.message;
      }
      if ($('route-results')) $('route-results').hidden = true;
    }
  }

  highlight(route, label) {
    this.clearOverlay();
    this.selectedRoute = { ...route, label };

    // Build the 3D glowing tubular racetrack overlay
    this.overlay = createGlowingRouteOverlay(route, { radius: 0.002, color: 0xff8c00, emissive: 0xff5500 });
    this.api.viewer().scene.add(this.overlay);
    this.api.viewer().dirty = true;

    if ($('route-picked')) {
      $('route-picked').hidden = false;
      $('route-picked').innerHTML = `<span>${esc(label)}${route.closed ? ' · closed loop' : ''}</span><strong>${length(route.length)}</strong><div class="route-axis">${route.axisLengths.map((n, i) => `<span>${'XYZ'[i]}: ${length(n)}</span>`).join('')}</div>`;
    }

    document.querySelectorAll('[data-route-row]').forEach(r => {
      r.setAttribute('data-selected', String(Number(r.dataset.routeRow) + 1 === route.id));
    });
  }

  clearOverlay() {
    if (this.overlay) {
      this.api.viewer().scene.remove(this.overlay);
      this.overlay.traverse(child => {
        if (child.geometry) child.geometry.dispose();
        if (child.material) child.material.dispose();
      });
      this.overlay = null;
      this.api.viewer().dirty = true;
    }
  }

  clearRoute() {
    this.clearOverlay();
    this.pick = null;
    this.startCell = undefined;
    this.endCell = undefined;
    this.selectedRoute = null;
    if ($('route-picked')) $('route-picked').hidden = true;
    for (const m of ['start', 'end']) $('route-pick-' + m)?.setAttribute('aria-pressed', 'false');
    this.api.viewer().renderer.domElement.style.cursor = '';
    if ($('route-pick-status')) $('route-pick-status').textContent = 'Pick two occupied cells in the 3D view to trace shortest route.';
    document.querySelectorAll('[data-route-row]').forEach(r => r.removeAttribute('data-selected'));
  }

  handleCell(cell) {
    if (!this.pick || !this.network) return false;
    if (!this.network.cellNodes.has(cell.index)) {
      if ($('route-pick-status')) $('route-pick-status').textContent = 'Pick an occupied cell with active sockets.';
      return true;
    }
    const mode = this.pick;
    this.pick = null;
    this.api.viewer().renderer.domElement.style.cursor = '';
    $('route-pick-' + mode)?.setAttribute('aria-pressed', 'false');
    this[mode + 'Cell'] = cell.index;

    if ($('route-pick-status')) {
      $('route-pick-status').textContent = `${mode === 'start' ? 'Start' : 'End'}: (${cell.x}, ${cell.y}, ${cell.z}). ${this.startCell === undefined ? 'Pick a start cell.' : this.endCell === undefined ? 'Now pick an end cell.' : ''}`;
    }

    if (this.startCell !== undefined && this.endCell !== undefined) {
      try {
        this.highlight(shortestRoute(this.network, this.startCell, this.endCell), 'Picked Shortest Route');
      } catch (e) {
        if ($('route-pick-status')) $('route-pick-status').textContent = e.message;
      }
    }
    return true;
  }

  // Evolutionary AI Training Loop
  async autoTrain(generations = 1, objective = 'length') {
    if (this.autoTraining) return;
    this.autoTraining = true;
    const logEl = $('sb-train-log');
    if (logEl) {
      logEl.hidden = false;
      logEl.innerHTML = `<strong>🏎️ Auto-Training AI (${generations} Gen${generations > 1 ? 's' : ''})…</strong><br>Objective: ${objective.toUpperCase()}`;
    }

    let currentProject = this.api.project();

    for (let g = 0; g < generations; g++) {
      const nextGen = this.generation + 1;
      const candidates = breedCandidates(currentProject, this.samples.length ? this.samples : [makeSample(this.api.current().result, currentProject, 5)], {
        generation: nextGen,
        mutation: Number($('sb-hybrid-mutation')?.value || 25) / 100,
        strength: Number($('sb-hybrid-strength')?.value || 70) / 100,
        count: 4
      });

      let bestCand = null, bestFitness = -Infinity, bestNet = null, bestMesh = null, bestSnap = null;

      for (const cand of candidates) {
        const solver = new WFCSolver(cand);
        solver.solve();
        const snap = solver.snapshot();
        if (snap.status !== 'solved') continue;

        const net = buildRouteNetwork(snap, cand);
        const m = fastMeasureOutcome(snap, cand);
        const a = m ? m.mesh.area : 0;

        let fitness = 0;
        if (objective === 'length') {
          fitness = net.totalLength;
        } else if (objective === 'area') {
          fitness = a;
        } else if (objective === 'balanced') {
          fitness = net.totalLength + (net.routes.length * 50);
        } else {
          fitness = net.totalLength;
        }

        if (fitness > bestFitness) {
          bestFitness = fitness;
          bestCand = cand;
          bestNet = net;
          bestSnap = snap;
          bestMesh = m?.mesh;
        }
      }

      if (bestCand && bestSnap) {
        const sample = {
          ...makeSample(bestSnap, bestCand, 5),
          meshArea: bestMesh?.area || 0,
          trackLength: bestNet?.totalLength || 0,
          generation: nextGen
        };
        this.samples = [...this.samples.filter(s => s.id !== sample.id), sample].slice(-60);
        this.generation = nextGen;
        currentProject = bestCand;

        if (logEl) {
          logEl.innerHTML += `<br>✓ Gen ${nextGen} Champion: Seed ${bestCand.seed} · Track: ${length(bestNet.totalLength)} · Area: ${area(bestMesh?.area || 0)}`;
        }
      }
    }

    this.save();
    this.refresh();
    this.autoTraining = false;

    this.api.generate([currentProject]);
    this.message(`AI Auto-Training complete! Reached Generation ${this.generation}.`);
  }

  exportMeasurements() {
    if (!this.network || !this.mesh) return;
    const { result } = this.api.current();
    const rows = [
      ['WFC Assembly Measurements & Segregated Hybridizer Export', 'Value', 'Unit'],
      ['Seed', result.seed, ''],
      ['Generation', this.generation, ''],
      ['Segregation Metric', this.segMetric, ''],
      ['Segregation Cutoff Threshold', this.segThreshold, this.segMetric === 'area' ? 'mm2' : 'mm'],
      ['Mesh Surface Area (Total all sides)', this.mesh.area, 'mm2'],
      ['Mesh Surface Area (cm2)', (this.mesh.area / 100).toFixed(2), 'cm2'],
      ['Network Centerline Length (Total)', this.network.totalLength, 'mm'],
      ['Network Centerline Length (m)', (this.network.totalLength / 1000).toFixed(3), 'm'],
      ['Bounding Length X (Width)', this.mesh.dimensions[0], 'mm'],
      ['Bounding Length Y (Height)', this.mesh.dimensions[1], 'mm'],
      ['Bounding Length Z (Depth)', this.mesh.dimensions[2], 'mm'],
      ['Surface +X (Right)', this.mesh.sides[0], 'mm2'],
      ['Surface −X (Left)', this.mesh.sides[1], 'mm2'],
      ['Surface +Y (Top)', this.mesh.sides[2], 'mm2'],
      ['Surface −Y (Bottom)', this.mesh.sides[3], 'mm2'],
      ['Surface +Z (Front)', this.mesh.sides[4], 'mm2'],
      ['Surface −Z (Back)', this.mesh.sides[5], 'mm2'],
      [],
      ['Connected Routes', 'Length (mm)', 'X Run (mm)', 'Y Run (mm)', 'Z Run (mm)', 'Closed Loop']
    ];

    this.network.routes.forEach(r => rows.push([r.id, r.length, ...r.axisLengths, r.closed]));
    if (this.selectedRoute) {
      rows.push(['Selected 3D Track', this.selectedRoute.length, ...this.selectedRoute.axisLengths, this.selectedRoute.closed]);
    }

    download(`wfc-segregated-measurements-seed-${result.seed}.csv`, csv(rows), 'text/csv;charset=utf-8');
  }
}
