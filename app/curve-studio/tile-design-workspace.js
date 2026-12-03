(() => {
  const $ = id => document.getElementById(id);
  let latest = window.seamformSelectedOutcome;
  try { latest ||= JSON.parse(localStorage.getItem('seamform-selected-outcome-v1') || 'null'); } catch {}

  const area = document.createElement('section');
  area.id = 'tile-design-workspace';
  area.hidden = true;
  area.innerHTML = '<iframe title="Tile design MultiPipe studio" style="width:100%;height:calc(100dvh - 160px);min-height:650px;border:0;display:block"></iframe>';
  document.body.append(area);
  const frame = area.querySelector('iframe');
  const actions = document.createElement('nav');
  actions.className = 'workshop-actions';
  actions.setAttribute('aria-label', 'Tile Design workflow');
  actions.innerHTML = '<button type="button">Generate with WFC settings</button><button type="button">Open WFC settings</button><button type="button">Test in Gravity &amp; wobble</button><label>WFC outcome <select disabled aria-label="WFC outcome"></select></label><span role="status"></span>';
  area.prepend(actions);
  const [generate, settings, gravity] = actions.querySelectorAll('button');
  const status = actions.querySelector('[role=status]');
  const picker = actions.querySelector('select');
  let generatedOutcomes = [];
  let explorationGroups = [];
  let explorationLoad;
  const explorationOptions = new Map();

  function currentOptionValue() {
    if (!latest) return '';
    for (const [key, snapshot] of explorationOptions) {
      if (snapshot === latest ||
        (snapshot.seed === latest.seed && snapshot.ny === latest.ny && snapshot.nx === latest.nx && snapshot.nz === latest.nz)) return key;
    }
    return generatedOutcomes.some(output => output.seed === latest.seed) ? `generated:${latest.seed}` : '';
  }

  picker.onchange = () => {
    const snapshot = explorationOptions.get(picker.value);
    const controls = window.seamformWfcControls;
    if (snapshot) controls?.selectExploration(snapshot);
    else if (picker.value.startsWith('generated:')) controls?.selectSeed(Number(picker.value.slice(10)));
  };
  function updateOutcomes() {
    const placeholder = new Option('Choose an outcome', '');
    placeholder.disabled = true;
    const groups = [placeholder];
    if (generatedOutcomes.length) {
      const generated = document.createElement('optgroup');
      generated.label = 'Current WFC batch';
      generated.append(...generatedOutcomes.map(output => new Option('Seed ' + output.seed, `generated:${output.seed}`)));
      groups.push(generated);
    }
    explorationOptions.clear();
    for (const group of explorationGroups) {
      const list = document.createElement('optgroup');
      list.label = group.label;
      for (const {label, snapshot} of group.options) {
        const key = `explore:${group.key}:${snapshot.seed}`;
        explorationOptions.set(key, snapshot);
        list.append(new Option(`${label} · Seed ${snapshot.seed}`, key));
      }
      groups.push(list);
    }
    picker.replaceChildren(...groups);
    picker.disabled = !window.seamformWfcControls || groups.length === 1;
    picker.value = currentOptionValue();
  }

  function loadExplorationOutcomes() {
    explorationLoad ||= import('./wfc-studio/src/workshop-exploration-options.js')
      .then(async ({ groupNames, groupDimensions, optionName, loadWorkshopOptions }) => {
        explorationGroups = (await loadWorkshopOptions()).map(({style,height,options})=>({
          key: `${style}:${height}`,
          label: `${groupNames[style]} · ${groupDimensions(height)}`,
          options: options.map((option,index)=>({label:optionName(style,index,option.snapshot.seed),snapshot:option.snapshot})),
        }));
        updateOutcomes();
      })
      .catch(() => {
        explorationLoad = null;
        status.textContent = 'Saved exploration outcomes could not be loaded.';
      });
  }
  window.addEventListener('seamform:wfc-controls-ready', updateOutcomes, { once:true });

  gravity.disabled = !latest;
  generate.onclick = () => {
    status.textContent = 'Generating with tab 04 settings…';
    window.seamformWfcControls.run();
  };
  settings.onclick = () => {
    $('workflow-wfc').click();
    window.dispatchEvent(new Event('workshop:show-wfc-generation'));
  };
  gravity.onclick = () => $('workflow-gravity').click();
  window.addEventListener('seamform:outcomes', event => {
    generatedOutcomes = event.detail || [];
    updateOutcomes();
    status.textContent = event.detail.length ? `${event.detail.length} WFC outcomes ready.` : 'No valid WFC outcomes found. Review the settings in tab 04.';
  });

  const tab = document.createElement('button');
  tab.id = 'workflow-tile-design';
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'tile-design-workspace');
  tab.setAttribute('aria-selected', 'false');
  tab.innerHTML = '<strong>05 · Tile design</strong><small>MultiPipe SubD tiles</small>';

  function tileValency(lines) {
    return new Set(
      lines
        .flatMap(l => [l.a, l.b])
        .filter(p => p.some(v => Math.abs(Math.abs(v) - 0.5) < 1e-7))
        .map(p => p.join(','))
    ).size;
  }

  function collectTiles() {
    const raw = window.seamformWfcControls?.getState?.()?.tiles || [];
    return raw.map(t => ({
      id: t.id,
      name: t.name,
      valency: tileValency(t.lines || []),
      lines: (t.lines || []).map(l => ({
        a: [l.a[0], l.a[2], -l.a[1]],
        b: [l.b[0], l.b[2], -l.b[1]],
      })),
    }));
  }

  let preferredMode;
  window.addEventListener('workshop:show-welded-tile-design',()=>{preferredMode='welded';});

  function send() {
    if (!frame.hasAttribute('src')) return;
    frame.contentWindow?.postMessage({
      type: 'seamform:tile-design-input',
      tiles: collectTiles(),
      output: latest,
      openAssembly: picker.value.startsWith('explore:'),
      preferredMode,
      voxelSizeMm: Number($('wfc-size')?.value || $('pitch')?.value || 500),
      theme: document.documentElement.dataset.theme || 'dark',
    }, location.origin);
    preferredMode=undefined;
  }

  window.addEventListener('seamform:selected-outcome', event => {
    latest = event.detail;
    gravity.disabled = !latest;
    picker.value = currentOptionValue();
    if (!area.hidden) send();
  });

  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data?.type === 'seamform:request-tile-design-input') send();
    
  });

  tab.onclick = () => {
    window.scrollTo({ top: 0, left: 0 });
    window.pauseTileDrawing?.();
    for (const id of [
      'curve-wfc-workspace',
      'final-modules-workspace',
      'gravity-workspace',
      'how-it-works',
      'gallery',
      'angle-guide',
      'v4-families',
      'custom-editor',
      'workspace-intro',
    ]) {
      const e = $(id);
      if (e) e.hidden = true;
    }
    const main = document.querySelector('main');
    if (main) main.style.display = 'none';
    const exportBtn = $('export');
    if (exportBtn) exportBtn.style.display = 'none';
    area.hidden = false;
    document.querySelectorAll('#workflow-tabs [role="tab"]').forEach(t => t.setAttribute('aria-selected', String(t === tab)));
    loadExplorationOutcomes();
    if (!frame.hasAttribute('src')) frame.src = './wfc-studio/tile-design.html';
    else send();
    const url = new URL(location.href);
    url.searchParams.set('view', 'tile-design');
    url.hash = '';
    history.replaceState(null, '', url);
  };

  document.addEventListener('click', event => {
    const other = event.target.closest('#workflow-tabs [role="tab"]');
    if (other && other !== tab) {
      area.hidden = true;
      tab.setAttribute('aria-selected', 'false');
    }
  });

  new MutationObserver(() => {
    if (!area.hidden) send();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function installWfcShortcut() {
    const sidebar = document.querySelector('#curve-wfc-workspace .wfc-selection');
    if (!sidebar) return;
    const shortcut = document.createElement('button');
    shortcut.type = 'button';
    shortcut.textContent = 'Open selected outcome in Tile Design';
    shortcut.disabled = !latest;
    shortcut.onclick = () => tab.click();
    sidebar.prepend(shortcut);
    window.addEventListener('seamform:selected-outcome', event => {
      shortcut.disabled = !event.detail;
    });
  }
  if (window.seamformWfcControls) installWfcShortcut();
  else window.addEventListener('seamform:wfc-controls-ready', installWfcShortcut, { once: true });

  function install() {
    const gravityTab = $('workflow-gravity');
    const tabs = $('workflow-tabs');
    if (!tabs || !gravityTab) return false;
    if ($('workflow-tile-design')) return true;
    gravityTab.before(tab);
    if (window.initialCurveView === 'tile-design') tab.click();
    return true;
  }

  if (!install()) {
    const observer = new MutationObserver(() => {
      if (install()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();

