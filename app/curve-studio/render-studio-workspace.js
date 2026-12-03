(() => {
  const $ = id => document.getElementById(id);
  let latest = window.seamformSelectedOutcome;
  let batch = window.seamformOutcomes || [];
  try { latest ||= JSON.parse(localStorage.getItem('seamform-selected-outcome-v1') || 'null'); } catch {}
  try { if (!batch.length) batch = JSON.parse(localStorage.getItem('seamform-outcomes-v1') || '[]'); } catch {}

  const area = document.createElement('section');
  area.id = 'render-studio-workspace';
  area.hidden = true;
  area.innerHTML = '<iframe title="Render and video assembly studio" style="width:100%;height:calc(100dvh - 160px);min-height:660px;border:0;display:block"></iframe>';
  document.body.append(area);
  const frame = area.querySelector('iframe');

  const tab = document.createElement('button');
  tab.id = 'workflow-render-studio';
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'render-studio-workspace');
  tab.setAttribute('aria-selected', 'false');
  tab.innerHTML = '<strong>08 · Render &amp; video</strong><small>Record, angles &amp; PNG</small>';

  function requestLatestFromWfc() {
    const wfcFrame = window.seamformWfcControls?.frame;
    if (wfcFrame?.hasAttribute('src')) {
      wfcFrame.contentWindow?.postMessage({ type: 'seamform:request-wfc-outcomes' }, location.origin);
    }
  }

  function send() {
    if (!frame.hasAttribute('src')) return;
    if (Array.isArray(window.seamformOutcomes) && window.seamformOutcomes.length) batch = window.seamformOutcomes;
    frame.contentWindow?.postMessage({
      type: 'seamform:render-studio-input',
      output: window.seamformSelectedOutcome || latest,
      outcomes: batch,
      theme: document.documentElement.dataset.theme || 'dark',
    }, location.origin);
  }

  window.addEventListener('seamform:selected-outcome', event => {
    latest = event.detail;
    if (!area.hidden) send();
  });

  window.addEventListener('seamform:outcomes', event => {
    batch = event.detail || [];
    if (!area.hidden) send();
  });

  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data?.type === 'seamform:request-render-studio-input') {
      requestLatestFromWfc();
      send();
    } else if (event.data?.type === 'seamform:open-seed-in-wfc' && event.data.output) {
      window.openSnapshotInWfc?.(event.data.output);
    }
  });

  tab.onclick = () => {
    window.scrollTo({ top: 0, left: 0 });
    window.pauseTileDrawing?.();
    for (const id of [
      'curve-wfc-workspace',
      'final-modules-workspace',
      'gravity-workspace',
      'tile-design-workspace',
      'seed-compare-workspace',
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
    if (!frame.hasAttribute('src')) frame.src = './wfc-studio/render-studio.html';
    else send();
    const url = new URL(location.href);
    url.searchParams.set('view', 'render');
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

  function install() {
    const compareTab = $('workflow-seed-compare');
    const tabs = $('workflow-tabs');
    if (!tabs || !compareTab) return false;
    if ($('workflow-render-studio')) return true;
    tabs.append(tab);
    if (window.initialCurveView === 'render') tab.click();
    return true;
  }

  if (!install()) {
    const observer = new MutationObserver(() => {
      if (install()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
