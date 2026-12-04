(() => {
  const install = () => {
    const workspace = document.getElementById('curve-wfc-workspace');
    const generation = workspace.querySelector('.wfc-workspace-grid');
    const switcher = document.createElement('nav');
    switcher.className = 'workshop-actions wfc-view-switcher';
    switcher.setAttribute('aria-label', 'WFC views');
    switcher.innerHTML = '<button type="button" aria-pressed="true">Generate</button><button type="button" aria-pressed="false">Explore options</button>';
    const [generate, explore] = switcher.querySelectorAll('button');
    const area = document.createElement('section');
    area.id = 'wfc-exploration';
    area.hidden = true;
    const frame = document.createElement('iframe');
    frame.title = 'Workshop WFC exploration';
    area.append(frame);
    workspace.prepend(switcher);
    workspace.append(area);

    function setView(exploring) {
      generation.hidden = exploring;
      area.hidden = !exploring;
      generate.setAttribute('aria-pressed', String(!exploring));
      explore.setAttribute('aria-pressed', String(exploring));
      if (exploring && !frame.hasAttribute('src')) {
        const url = new URL('./wfc-studio/workshop-exploration.html', location.href);
        const params = new URLSearchParams(location.search);
        const seed = params.get('seed');
        if (params.get('pose') === 'laid') url.searchParams.set('pose', 'laid');
        if (seed) url.searchParams.set('seed', seed);
        const option = params.get('option');
        if (option) url.searchParams.set('option', option);
        if ((seed || option) && params.get('story')==='1') {
          url.searchParams.set('story','1');
          if (params.get('variant') === 'best') url.searchParams.set('variant', 'best');
          const tile=params.get('tile');
          if (tile) url.searchParams.set('tile',tile);
        }
        frame.src = url.href;
      }
      if (!workspace.hidden) {
        const url = new URL(location.href);
        if (exploring) url.searchParams.set('wfc-view', 'explore');
        else url.searchParams.delete('wfc-view');
        history.replaceState(null, '', url);
      }
    }
    generate.onclick = () => setView(false);
    window.addEventListener('workshop:show-wfc-generation', generate.onclick);
    explore.onclick = () => setView(true);
    if (window.initialCurveView === 'wfc' && new URLSearchParams(location.search).get('wfc-view') === 'explore') setView(true);

    function syncSelection(snapshot) {
      if (!snapshot || !frame.hasAttribute('src')) return;
      const { seed, nx, ny, nz } = snapshot;
      frame.contentWindow?.postMessage({ type:'workshop:select-exploration', seed, nx, ny, nz }, location.origin);
    }
    window.addEventListener('seamform:selected-outcome', event => syncSelection(event.detail));

    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
      if (event.data?.type === 'workshop:explore-pose') {
        const url = new URL(location.href);
        if (event.data.laid === true) {
          url.searchParams.set('pose', 'laid');
          url.searchParams.set('seed', event.data.seed);
        } else {
          url.searchParams.delete('pose');
        }
        history.replaceState(null, '', url);
        return;
      }
      if (event.data?.type === 'workshop:request-exploration-selection') {
        syncSelection(window.seamformSelectedOutcome);
        return;
      }
      if (event.data?.type !== 'workshop:explore-tile-design' || event.data.snapshot?.status !== 'solved') return;
      window.seamformWfcControls.selectExploration(event.data.snapshot);
      if (event.data.viewMode==='welded') window.dispatchEvent(new Event('workshop:show-welded-tile-design'));
      document.getElementById('workflow-tile-design').click();
    });
  };
  if (window.seamformWfcControls) install();
  else window.addEventListener('seamform:wfc-controls-ready', install, { once:true });
})();
