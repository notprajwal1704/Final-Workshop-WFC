(() => {
  const $ = id => document.getElementById(id);

  const ARCH_DEFAULTS = {
    enabled: true,
    archetype: 'auto',
    minBasePct: 55,
    baseV4Boost: 2.4,
    upperVoidPct: 40,
    minEmptyPct: 14,
    motifCount: 3,
    coherence: 0.45,
    bottomUp: true,
    layerVoidPcts: '',
    customRule: '',
  };

  const PRESETS = {
    balanced: { ...ARCH_DEFAULTS },
    spire: {
      ...ARCH_DEFAULTS,
      archetype: 'setback',
      minBasePct: 65,
      baseV4Boost: 3.0,
      upperVoidPct: 65,
      minEmptyPct: 28,
      motifCount: 2,
      coherence: 0.7,
    },
    plinth: {
      ...ARCH_DEFAULTS,
      archetype: 'cantilever',
      minBasePct: 80,
      baseV4Boost: 3.4,
      upperVoidPct: 25,
      minEmptyPct: 12,
      motifCount: 3,
      coherence: 0.85,
    },
    classic: {
      ...ARCH_DEFAULTS,
      enabled: false,
    },
  };

  const CUSTOM_EXAMPLES = [
    ['All cells', ''],
    ['Hollow upper core', 'y <= 1 || boundary'],
    ['Step top corner', 'y < ny - 2 || (x < nx - 1 && z < nz - 1)'],
    ['V4 base only', 'valency != 4 || y < 2'],
    ['Diagonal ridge', 'y == 0 || abs(x - z) <= 1'],
  ];

  let adapter = null;
  let parseExprFn = null;
  import('./wfc-studio/src/expressions.js')
    .then(m => { parseExprFn = m.parseExpression; validateCustomExpr(); })
    .catch(() => {});

  function getSettings() {
    return adapter?.getState?.()?.settings || {};
  }

  function currentArch() {
    return { ...ARCH_DEFAULTS, ...(getSettings().archRules || {}) };
  }

  function validateCustomExpr() {
    const input = $('re-custom-rule');
    const status = $('re-custom-status');
    if (!input || !status) return true;
    const text = input.value.trim();
    if (!text || text === 'true') {
      status.textContent = 'Unrestricted (all solid cells allowed). Variables: x, y, z, nx, ny, nz, u, v, w, boundary, valency.';
      status.style.color = '';
      return true;
    }
    if (!parseExprFn) return true;
    try {
      parseExprFn(text);
      status.textContent = 'Valid rule expression. Solid tiles are placed only where this evaluates true; other cells become empty voxels.';
      status.style.color = '#16a34a';
      return true;
    } catch (err) {
      status.textContent = 'Syntax error: ' + err.message;
      status.style.color = '#ef4444';
      return false;
    }
  }

  function syncLegacyControls(s) {
    // Keep the original sidebar controls below in sync with edits made in our unified Rule Editor
    const valPairs = [
      ['wfc-size', s.size],
      ['pitch', s.size],
      ['wfc-shape-preset', s.shapePreset],
      ['wfc-outcome-count', s.outcomeCount],
      ['wfc-boundary-mode', s.boundaryMode],
      ['wfc-angle-min', s.angleMin],
      ['wfc-angle-max', s.angleMax],
      ['wfc-valency-pool', s.wfcValencyPool],
      ['wfc-hierarchy-scope', s.hierarchyScope],
      ['wfc-band-base', s.base],
      ['wfc-band-middle', s.middle],
      ['wfc-band-top', s.top],
    ];
    for (const [id, val] of valPairs) {
      const el = $(id);
      if (el && val !== undefined) el.value = String(val);
    }
    const checkPairs = [
      ['wfc-angle-rule', s.angleRule],
      ['wfc-base-contact', s.requireBaseContact],
      ['wfc-cap-boundary', s.capBoundary],
      ['wfc-hierarchy', s.hierarchy],
      ['wfc-avoid-symmetry', s.avoidSymmetry],
      ['wfc-spatial-links', s.spatialLinks],
      ['wfc-link-stems', s.linkStems],
    ];
    for (const [id, val] of checkPairs) {
      const el = $(id);
      if (el && val !== undefined) el.checked = !!val;
    }
  }

  function buildRuleJson() {
    const s = getSettings();
    return {
      grid: s.lastGrid || { nx: 3, ny: 6, nz: 3 },
      size: s.size,
      shapePreset: s.shapePreset,
      outcomeCount: s.outcomeCount,
      angleRule: s.angleRule,
      angleMin: s.angleMin,
      angleMax: s.angleMax,
      requireBaseContact: s.requireBaseContact,
      requireGroundSupport: !!s.requireGroundSupport,
      boundaryMode: s.boundaryMode,
      capBoundary: s.capBoundary,
      wfcValencyPool: s.wfcValencyPool,
      hierarchy: s.hierarchy,
      hierarchyScope: s.hierarchyScope,
      base: s.base,
      middle: s.middle,
      top: s.top,
      avoidSymmetry: s.avoidSymmetry,
      spatialLinks: !!s.spatialLinks,
      linkStems: !!s.linkStems,
      archRules: currentArch(),
    };
  }

  function syncEditorFromState() {
    if (!adapter || !$('wfc-rules-panel')) return;
    const s = getSettings();
    const r = currentArch();
    const g = s.lastGrid || { nx: 3, ny: 6, nz: 3 };

    // Hard & solver rules
    $('re-nx').value = g.nx;
    $('re-nz').value = g.nz;
    $('re-ny').value = g.ny;
    $('re-size').value = s.size ?? 500;
    $('re-shape').value = s.shapePreset || 'box';
    $('re-outcomes').value = s.outcomeCount ?? 4;
    $('re-angle-on').checked = !!s.angleRule;
    $('re-angle-min').value = s.angleMin ?? 120;
    $('re-angle-max').value = s.angleMax ?? 180;
    $('re-angle-min').disabled = !s.angleRule;
    $('re-angle-max').disabled = !s.angleRule;
    $('re-base-contact').checked = s.requireBaseContact !== false;
    $('re-ground-support').checked = !!s.requireGroundSupport;
    $('re-boundary').value = s.boundaryMode || 'outer';
    $('re-cap-boundary').checked = !!s.capBoundary;
    $('re-valency-pool').value = s.wfcValencyPool || '3,4';
    $('re-hierarchy').checked = !!s.hierarchy;
    $('re-hierarchy-scope').value = s.hierarchyScope || 'boundary';
    $('re-band-base').value = String(s.base ?? 4);
    $('re-band-middle').value = String(s.middle ?? 3);
    $('re-band-top').value = String(s.top ?? 2);
    const v2Blocked = s.wfcValencyPool === '3,4';
    for (const id of ['re-band-base', 're-band-middle', 're-band-top']) {
      const sel = $(id);
      for (const opt of sel.options) opt.disabled = v2Blocked && opt.value === '2';
      sel.disabled = !s.hierarchy || (s.hierarchyScope === 'base' && id !== 're-band-base');
    }
    $('re-hierarchy-scope').disabled = !s.hierarchy;
    $('re-avoid-symmetry').checked = !!s.avoidSymmetry;
    $('re-spatial-links').checked = !!s.spatialLinks;
    $('re-link-stems').checked = !!s.linkStems;

    // Architectural rules
    $('arch-enabled').checked = !!r.enabled;
    $('arch-archetype').value = r.archetype;
    $('arch-min-base').value = r.minBasePct;
    $('arch-min-base-val').textContent = r.minBasePct + '%';
    $('arch-v4-boost').value = r.baseV4Boost;
    $('arch-v4-boost-val').textContent = Number(r.baseV4Boost).toFixed(1) + '×';
    $('arch-upper-void').value = r.upperVoidPct;
    $('arch-upper-void-val').textContent = r.upperVoidPct + '%';
    $('arch-min-empty').value = r.minEmptyPct;
    $('arch-min-empty-val').textContent = r.minEmptyPct + '%';
    $('arch-motif').value = r.motifCount;
    $('arch-motif-val').textContent = String(r.motifCount);
    $('arch-coherence').value = r.coherence;
    $('arch-coherence-val').textContent = Number(r.coherence).toFixed(2);
    $('arch-bottom-up').checked = !!r.bottomUp;
    $('arch-controls-body').style.opacity = r.enabled ? '1' : '0.45';

    // Custom layer & expression rules
    if (document.activeElement !== $('re-layer-voids')) {
      $('re-layer-voids').value = r.layerVoidPcts || '';
    }
    if (document.activeElement !== $('re-custom-rule')) {
      $('re-custom-rule').value = r.customRule || '';
    }
    validateCustomExpr();

    // JSON view
    if (document.activeElement !== $('re-json')) {
      $('re-json').value = JSON.stringify(buildRuleJson(), null, 2);
    }
  }

  function patchSettings(patch) {
    adapter.patch(patch);
    const updated = getSettings();
    syncLegacyControls(updated);
    syncEditorFromState();
  }

  function patchArch(patch) {
    patchSettings({ archRules: { ...currentArch(), ...patch } });
  }

  function install() {
    adapter = window.seamformWfcControls;
    const sidebar = document.querySelector('.wfc-selection');
    if (!adapter || !sidebar || $('wfc-rules-panel')) return false;

    const style = document.createElement('style');
    style.textContent = `
      #wfc-rules-panel {
        border: 1px solid var(--line);
        border-radius: 10px;
        padding: 10px 12px;
        margin: 0 0 14px;
        background: color-mix(in srgb, var(--panel, #1e2028) 88%, transparent);
      }
      #wfc-rules-panel > summary {
        cursor: pointer;
        font-weight: 700;
        font-size: 13px;
        list-style: none;
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      #wfc-rules-panel > summary::after { content: '▾'; opacity: 0.7; }
      #wfc-rules-panel:not([open]) > summary::after { content: '▸'; }
      .re-tabs {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 4px;
        margin: 10px 0;
      }
      .re-tabs button {
        font-size: 11px;
        padding: 6px 4px;
        font-weight: 600;
        opacity: 0.75;
      }
      .re-tabs button[aria-selected="true"] {
        opacity: 1;
        border-color: var(--green, #16a085);
        box-shadow: inset 0 -2px var(--green, #16a085);
      }
      .re-pane[hidden] { display: none !important; }
      .re-grid-3 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 6px;
      }
      .re-grid-2 {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 6px;
      }
      .re-pane .field { margin: 7px 0; font-size: 11px; }
      .re-pane input[type="number"],
      .re-pane input[type="text"],
      .re-pane select,
      .re-pane textarea {
        width: 100%;
        min-width: 0;
        font-size: 11px;
        padding: 5px 6px;
        box-sizing: border-box;
      }
      .re-pane .wfc-rule { margin: 7px 0; font-size: 11px; }
      .wfc-rule-slider {
        display: grid;
        gap: 3px;
        margin: 8px 0;
        font-size: 11px;
      }
      .wfc-rule-slider-head {
        display: flex;
        justify-content: space-between;
        align-items: center;
      }
      .wfc-rule-slider input[type="range"] { width: 100%; margin: 0; }
      .wfc-rule-presets, .re-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
        margin: 6px 0 8px;
      }
      .wfc-rule-presets button, .re-chips button {
        font-size: 10px;
        padding: 4px 7px;
      }
      .wfc-rule-actions {
        display: flex;
        gap: 6px;
        margin-top: 10px;
        padding-top: 8px;
        border-top: 1px solid var(--line);
      }
      .wfc-rule-actions button { flex: 1; font-size: 12px; padding: 7px 8px; }
      #re-json {
        font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 10px;
        min-height: 140px;
        margin-top: 6px;
      }
      .re-subdetails { margin-top: 10px; font-size: 11px; }
      .re-subdetails summary { cursor: pointer; font-weight: 600; }
    `;
    document.head.append(style);

    const panel = document.createElement('details');
    panel.id = 'wfc-rules-panel';
    panel.open = true;
    panel.innerHTML = `
      <summary>WFC Rule Editor (All Rules)</summary>

      <div class="re-tabs" role="tablist" aria-label="WFC rule categories">
        <button type="button" role="tab" data-re-tab="hard" aria-selected="true">Core rules</button>
        <button type="button" role="tab" data-re-tab="arch" aria-selected="false">Form &amp; voids</button>
        <button type="button" role="tab" data-re-tab="custom" aria-selected="false">Custom / JSON</button>
      </div>

      <!-- TAB 1: HARD & SOLVER RULES -->
      <div class="re-pane" data-re-pane="hard">
        <div class="re-grid-3">
          <label class="field">Cols (X)<input id="re-nx" type="number" min="1" max="32" step="1"></label>
          <label class="field">Rows (Z)<input id="re-nz" type="number" min="1" max="32" step="1"></label>
          <label class="field">Layers (Y)<input id="re-ny" type="number" min="1" max="32" step="1"></label>
        </div>
        <div class="re-grid-2">
          <label class="field">Voxel size (mm)<input id="re-size" type="number" min="1" max="10000" step="1"></label>
          <label class="field">Outcomes<input id="re-outcomes" type="number" min="1" max="64" step="1"></label>
        </div>
        <label class="field">Assembly shape
          <select id="re-shape">
            <option value="box">Grid box</option>
            <option value="branching">Branching tower · fuller upper layers</option>
            <option value="pyramid">Pyramid Tower</option>
            <option value="dome">Dome</option>
          </select>
        </label>

        <label class="wfc-rule"><input id="re-angle-on" type="checkbox"> Enforce 6-face joint angles</label>
        <div class="re-grid-2">
          <label class="field">Min angle (°)<input id="re-angle-min" type="number" min="0" max="180" step="1"></label>
          <label class="field">Max angle (°)<input id="re-angle-max" type="number" min="0" max="180" step="1"></label>
        </div>

        <label class="wfc-rule"><input id="re-base-contact" type="checkbox"> Every tile connects to ground + vertical column</label>
        <label class="wfc-rule"><input id="re-ground-support" type="checkbox"> Require ground support (CoM over feet)</label>

        <div class="re-grid-2">
          <label class="field">Exterior boundary
            <select id="re-boundary">
              <option value="outer">Outer box · open ends</option>
              <option value="ground">Ground only</option>
            </select>
          </label>
          <label class="field">Valency pool
            <select id="re-valency-pool">
              <option value="3,4">V3 + V4 only</option>
              <option value="occasional">V3/V4 + occasional V2</option>
              <option value="2,3,4">V2 + V3 + V4</option>
            </select>
          </label>
        </div>
        <label class="wfc-rule"><input id="re-cap-boundary" type="checkbox"> Cap closed exterior ends</label>

        <label class="wfc-rule"><input id="re-hierarchy" type="checkbox"> Use explicit height hierarchy</label>
        <label class="field">Hierarchy applies to
          <select id="re-hierarchy-scope">
            <option value="boundary">Design boundary only</option>
            <option value="volume">Every cell · full bands</option>
            <option value="base">Base band only</option>
          </select>
        </label>
        <div class="re-grid-3">
          <label class="field">Base<select id="re-band-base"><option value="2">V2</option><option value="3">V3</option><option value="4">V4</option></select></label>
          <label class="field">Middle<select id="re-band-middle"><option value="2">V2</option><option value="3">V3</option><option value="4">V4</option></select></label>
          <label class="field">Top<select id="re-band-top"><option value="2">V2</option><option value="3">V3</option><option value="4">V4</option></select></label>
        </div>

        <label class="wfc-rule"><input id="re-avoid-symmetry" type="checkbox"> Avoid mirrored / repetitive branch zigzags</label>
        <label class="wfc-rule"><input id="re-spatial-links" type="checkbox"> Connect across X, Y, Z &amp; every layer</label>
        <label class="wfc-rule"><input id="re-link-stems" type="checkbox"> Link stems in middle &amp; upper layers</label>
      </div>

      <!-- TAB 2: ARCHITECTURAL FORM & VOID RULES -->
      <div class="re-pane" data-re-pane="arch" hidden>
        <label class="wfc-rule">
          <input id="arch-enabled" type="checkbox" checked>
          <span><strong>Enable architectural form rules</strong> (dense base + sculpted voids)</span>
        </label>

        <div class="wfc-rule-presets" aria-label="Architectural rule presets">
          <button type="button" data-arch-preset="balanced">Balanced</button>
          <button type="button" data-arch-preset="spire">Sculpted Spire</button>
          <button type="button" data-arch-preset="plinth">Dense Plinth</button>
          <button type="button" data-arch-preset="classic">Classic Uniform</button>
        </div>

        <div id="arch-controls-body">
          <label class="field">Vertical sculpting archetype
            <select id="arch-archetype">
              <option value="auto">Auto (varies per seed)</option>
              <option value="setback">Stepped setback (tapering terraces)</option>
              <option value="helical">Helical carve (spiraling voids)</option>
              <option value="cantilever">Cantilever notch (side cutout + overhang)</option>
              <option value="atrium">Split atrium (central / cleft void)</option>
              <option value="uniform">Uniform height taper</option>
            </select>
          </label>

          <div class="wfc-rule-slider">
            <div class="wfc-rule-slider-head"><span>Base min occupancy</span><strong id="arch-min-base-val">55%</strong></div>
            <input id="arch-min-base" type="range" min="0" max="100" step="5" value="55">
          </div>

          <div class="wfc-rule-slider">
            <div class="wfc-rule-slider-head"><span>Base V4 anchor boost</span><strong id="arch-v4-boost-val">2.4×</strong></div>
            <input id="arch-v4-boost" type="range" min="1" max="4" step="0.2" value="2.4">
          </div>

          <div class="wfc-rule-slider">
            <div class="wfc-rule-slider-head"><span>Upper empty-voxel carving</span><strong id="arch-upper-void-val">40%</strong></div>
            <input id="arch-upper-void" type="range" min="0" max="80" step="5" value="40">
          </div>

          <div class="wfc-rule-slider">
            <div class="wfc-rule-slider-head"><span>Min empty voxels (large grids)</span><strong id="arch-min-empty-val">14%</strong></div>
            <input id="arch-min-empty" type="range" min="0" max="50" step="2" value="14">
          </div>

          <div class="wfc-rule-slider">
            <div class="wfc-rule-slider-head"><span>Motif focus (lower = less chaotic)</span><strong id="arch-motif-val">3</strong></div>
            <input id="arch-motif" type="range" min="1" max="10" step="1" value="3">
          </div>

          <div class="wfc-rule-slider">
            <div class="wfc-rule-slider-head"><span>Neighbour coherence</span><strong id="arch-coherence-val">0.45</strong></div>
            <input id="arch-coherence" type="range" min="0" max="1.5" step="0.05" value="0.45">
          </div>

          <label class="wfc-rule">
            <input id="arch-bottom-up" type="checkbox" checked>
            <span>Collapse bottom-up (build base first)</span>
          </label>
        </div>
      </div>

      <!-- TAB 3: CUSTOM PER-LAYER, EXPRESSIONS & RAW JSON -->
      <div class="re-pane" data-re-pane="custom" hidden>
        <label class="field">Per-layer empty-voxel % (bottom → top, optional)
          <input id="re-layer-voids" type="text" placeholder="e.g. 0, 10, 30, 50, 65, 75">
        </label>
        <div class="re-chips">
          <button type="button" data-layer-preset="">Auto</button>
          <button type="button" data-layer-preset="0, 10, 30, 50, 65, 75">Taper 0→75%</button>
          <button type="button" data-layer-preset="0, 5, 45, 50, 20, 40">Waist cutout</button>
          <button type="button" data-layer-preset="0, 0, 20, 40, 60, 80">Heavy 2-layer base</button>
        </div>

        <label class="field">Custom solid-tile rule expression (optional)
          <textarea id="re-custom-rule" rows="2" spellcheck="false" placeholder="e.g. y == 0 || boundary"></textarea>
        </label>
        <p id="re-custom-status" class="hint" style="margin:2px 0 6px"></p>
        <div class="re-chips" id="re-expr-chips"></div>

        <details class="re-subdetails">
          <summary>Edit raw WFC rules JSON</summary>
          <textarea id="re-json" spellcheck="false"></textarea>
          <div style="display:flex;gap:6px;margin-top:6px">
            <button type="button" id="re-apply-json" style="flex:1;font-size:11px">Apply JSON rules</button>
            <button type="button" id="re-copy-json" style="font-size:11px">Copy</button>
          </div>
          <p id="re-json-status" class="hint" role="status" style="margin:4px 0 0"></p>
        </details>
      </div>

      <div class="wfc-rule-actions">
        <button type="button" id="arch-apply-run" style="font-weight:700">Apply rules &amp; generate</button>
        <button type="button" id="arch-reset">Reset defaults</button>
      </div>
    `;

    sidebar.prepend(panel);

    // Populate custom expression quick chips
    const chipHost = $('re-expr-chips');
    for (const [label, expr] of CUSTOM_EXAMPLES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.onclick = () => {
        $('re-custom-rule').value = expr;
        if (validateCustomExpr()) patchArch({ customRule: expr });
      };
      chipHost.append(b);
    }

    // Rule editor sub-tabs
    panel.querySelectorAll('[data-re-tab]').forEach(btn => {
      btn.onclick = () => {
        const target = btn.dataset.reTab;
        panel.querySelectorAll('[data-re-tab]').forEach(t => t.setAttribute('aria-selected', String(t === btn)));
        panel.querySelectorAll('[data-re-pane]').forEach(p => { p.hidden = p.dataset.rePane !== target; });
        syncEditorFromState();
      };
    });

    // Bind Tab 1: Core / Hard rules
    const commitGrid = () => {
      const nx = Math.max(1, Math.min(32, Math.trunc(Number($('re-nx').value)) || 3));
      const ny = Math.max(1, Math.min(32, Math.trunc(Number($('re-ny').value)) || 6));
      const nz = Math.max(1, Math.min(32, Math.trunc(Number($('re-nz').value)) || 3));
      if (nx * ny * nz > 8192) return;
      patchSettings({ lastGrid: { nx, ny, nz } });
    };
    for (const id of ['re-nx', 're-ny', 're-nz']) $(id).onchange = commitGrid;

    $('re-size').onchange = () => {
      const v = Number($('re-size').value);
      if (Number.isFinite(v) && v >= 1 && v <= 10000) patchSettings({ size: v });
    };
    $('re-outcomes').onchange = () => {
      const v = Math.max(1, Math.min(64, Math.trunc(Number($('re-outcomes').value)) || 4));
      patchSettings({ outcomeCount: v });
    };
    $('re-shape').onchange = () => {
      const shapePreset = $('re-shape').value;
      patchSettings(shapePreset !== 'branching' ? { shapePreset, linkStems: false } : { shapePreset });
    };
    const commitAngles = () => {
      const min = Math.max(0, Math.min(180, Number($('re-angle-min').value) || 0));
      const max = Math.max(min, Math.min(180, Number($('re-angle-max').value) || 180));
      patchSettings({ angleRule: $('re-angle-on').checked, angleMin: min, angleMax: max });
    };
    for (const id of ['re-angle-on', 're-angle-min', 're-angle-max']) $(id).onchange = commitAngles;

    $('re-base-contact').onchange = () => patchSettings({ requireBaseContact: $('re-base-contact').checked });
    $('re-ground-support').onchange = () => patchSettings({ requireGroundSupport: $('re-ground-support').checked });
    $('re-boundary').onchange = () => patchSettings({ boundaryMode: $('re-boundary').value });
    $('re-cap-boundary').onchange = () => patchSettings({ capBoundary: $('re-cap-boundary').checked });
    $('re-valency-pool').onchange = () => {
      const pool = $('re-valency-pool').value;
      const patch = { wfcValencyPool: pool };
      if (pool === 'occasional') {
        Object.assign(patch, { hierarchy: true, base: 4, hierarchyScope: 'base' });
      } else if (pool === '3,4') {
        const s = getSettings();
        for (const k of ['base', 'middle', 'top']) if (s[k] === 2) patch[k] = 3;
      }
      patchSettings(patch);
    };
    $('re-hierarchy').onchange = () => patchSettings({ hierarchy: $('re-hierarchy').checked });
    $('re-hierarchy-scope').onchange = () => patchSettings({ hierarchyScope: $('re-hierarchy-scope').value });
    $('re-band-base').onchange = () => patchSettings({ base: Number($('re-band-base').value) });
    $('re-band-middle').onchange = () => patchSettings({ middle: Number($('re-band-middle').value) });
    $('re-band-top').onchange = () => patchSettings({ top: Number($('re-band-top').value) });
    $('re-avoid-symmetry').onchange = () => patchSettings({ avoidSymmetry: $('re-avoid-symmetry').checked });
    $('re-spatial-links').onchange = () => patchSettings({ spatialLinks: $('re-spatial-links').checked });
    $('re-link-stems').onchange = () => {
      const on = $('re-link-stems').checked;
      patchSettings(on ? { linkStems: true, shapePreset: 'branching', hierarchyScope: 'base' } : { linkStems: false });
    };

    // Bind Tab 2: Architectural form rules
    $('arch-enabled').onchange = () => patchArch({ enabled: $('arch-enabled').checked });
    $('arch-archetype').onchange = () => patchArch({ archetype: $('arch-archetype').value });
    $('arch-bottom-up').onchange = () => patchArch({ bottomUp: $('arch-bottom-up').checked });

    for (const [id, key, fmt] of [
      ['arch-min-base', 'minBasePct', v => v + '%'],
      ['arch-v4-boost', 'baseV4Boost', v => Number(v).toFixed(1) + '×'],
      ['arch-upper-void', 'upperVoidPct', v => v + '%'],
      ['arch-min-empty', 'minEmptyPct', v => v + '%'],
      ['arch-motif', 'motifCount', v => String(v)],
      ['arch-coherence', 'coherence', v => Number(v).toFixed(2)],
    ]) {
      const el = $(id);
      el.oninput = () => { $(id + '-val').textContent = fmt(el.value); };
      el.onchange = () => patchArch({ [key]: Number(el.value) });
    }

    panel.querySelectorAll('[data-arch-preset]').forEach(btn => {
      btn.onclick = () => {
        const preset = PRESETS[btn.dataset.archPreset];
        if (preset) patchArch(preset);
      };
    });

    // Bind Tab 3: Per-layer voids, custom expression & JSON
    $('re-layer-voids').onchange = () => patchArch({ layerVoidPcts: $('re-layer-voids').value.trim() });
    panel.querySelectorAll('[data-layer-preset]').forEach(btn => {
      btn.onclick = () => {
        $('re-layer-voids').value = btn.dataset.layerPreset;
        patchArch({ layerVoidPcts: btn.dataset.layerPreset });
      };
    });

    $('re-custom-rule').oninput = validateCustomExpr;
    $('re-custom-rule').onchange = () => {
      if (validateCustomExpr()) patchArch({ customRule: $('re-custom-rule').value.trim() });
    };

    $('re-apply-json').onclick = () => {
      try {
        const parsed = JSON.parse($('re-json').value);
        const patch = {};
        if (parsed.grid && ['nx', 'ny', 'nz'].every(k => Number.isInteger(parsed.grid[k]) && parsed.grid[k] >= 1 && parsed.grid[k] <= 64)) {
          patch.lastGrid = parsed.grid;
        }
        for (const k of [
          'size', 'shapePreset', 'outcomeCount', 'angleRule', 'angleMin', 'angleMax',
          'requireBaseContact', 'requireGroundSupport', 'boundaryMode', 'capBoundary',
          'wfcValencyPool', 'hierarchy', 'hierarchyScope', 'base', 'middle', 'top',
          'avoidSymmetry', 'spatialLinks', 'linkStems',
        ]) {
          if (parsed[k] !== undefined) patch[k] = parsed[k];
        }
        if (parsed.archRules && typeof parsed.archRules === 'object') {
          patch.archRules = { ...ARCH_DEFAULTS, ...parsed.archRules };
        }
        patchSettings(patch);
        $('re-json-status').textContent = 'JSON rules applied. Click Apply rules & generate to run.';
      } catch (err) {
        $('re-json-status').textContent = 'Invalid JSON: ' + err.message;
      }
    };
    $('re-copy-json').onclick = () => {
      navigator.clipboard?.writeText($('re-json').value).then(
        () => { $('re-json-status').textContent = 'Copied rules JSON to clipboard.'; },
        () => { $('re-json-status').textContent = 'Select and copy the JSON text above.'; }
      );
    };

    // Action buttons
    $('arch-apply-run').onclick = () => {
      if (!validateCustomExpr()) return;
      patchArch({
        layerVoidPcts: $('re-layer-voids').value.trim(),
        customRule: $('re-custom-rule').value.trim(),
      });
      $('wfc-run')?.click();
    };
    $('arch-reset').onclick = () => {
      patchSettings({
        lastGrid: { nx: 3, ny: 6, nz: 3 },
        size: 500,
        shapePreset: 'box',
        outcomeCount: 4,
        angleRule: true,
        angleMin: 120,
        angleMax: 180,
        requireBaseContact: true,
        requireGroundSupport: false,
        boundaryMode: 'outer',
        capBoundary: true,
        wfcValencyPool: '3,4',
        hierarchy: false,
        hierarchyScope: 'boundary',
        base: 4,
        middle: 3,
        top: 2,
        avoidSymmetry: true,
        spatialLinks: false,
        linkStems: false,
        archRules: { ...ARCH_DEFAULTS },
      });
    };

    // Keep synced when user edits controls elsewhere in the sidebar or WFC iframe
    sidebar.addEventListener('change', ev => {
      if (!ev.target.closest('#wfc-rules-panel')) setTimeout(syncEditorFromState, 20);
    });
    window.addEventListener('seamform:selected-outcome', () => setTimeout(syncEditorFromState, 20));
    window.addEventListener('message', ev => {
      if (ev.origin === location.origin && ['seamform:wfc-grid', 'seamform:wfc-support', 'seamform:wfc-boundary', 'seamform:wfc-pitch', 'seamform:wfc-preset'].includes(ev.data?.type)) {
        setTimeout(syncEditorFromState, 30);
      }
    });

    syncEditorFromState();
    return true;
  }

  window.addEventListener('seamform:wfc-controls-ready', install);
  if (!install()) window.addEventListener('load', install, { once: true });
})();
