(() => {
  const $ = id => document.getElementById(id);
  let latest = window.seamformSelectedOutcome;
  let batch = window.seamformOutcomes || [];
  try { latest ||= JSON.parse(localStorage.getItem('seamform-selected-outcome-v1') || 'null'); } catch {}
  try { if (!batch.length) batch = JSON.parse(localStorage.getItem('seamform-outcomes-v1') || '[]'); } catch {}

  const area = document.createElement('section');
  area.id = 'seed-compare-workspace';
  area.hidden = true;
  area.innerHTML = '<iframe title="Seed gravity and wobble comparison" style="width:100%;height:calc(100dvh - 160px);min-height:650px;border:0;display:block"></iframe>';
  document.body.append(area);
  const frame = area.querySelector('iframe');

  const tab = document.createElement('button');
  tab.id = 'workflow-seed-compare';
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', 'seed-compare-workspace');
  tab.setAttribute('aria-selected', 'false');
  tab.innerHTML = '<strong>07 · Seed compare</strong><small>Compare shortlisted modules</small>';

  const pendingBookmarks = [];
  let frameReady = false;

  function liveBatch() {
    if (Array.isArray(window.seamformOutcomes) && window.seamformOutcomes.length) {
      batch = window.seamformOutcomes;
    }
    return batch;
  }

  function requestLatestFromWfc() {
    const wfcFrame = window.seamformWfcControls?.frame;
    if (wfcFrame?.hasAttribute('src')) {
      wfcFrame.contentWindow?.postMessage({ type: 'seamform:request-wfc-outcomes' }, location.origin);
    }
  }

  function send() {
    if (!frame.hasAttribute('src')) return;
    frame.contentWindow?.postMessage({
      type: 'seamform:seed-compare-input',
      output: window.seamformSelectedOutcome || latest,
      outcomes: liveBatch(),
      parameters: window.seamformGravityParameters || null,
      theme: document.documentElement.dataset.theme || 'dark',
    }, location.origin);
    if (!frameReady) return;
    for (const output of pendingBookmarks.splice(0)) {
      frame.contentWindow?.postMessage({ type: 'seamform:bookmark-seed', output }, location.origin);
    }
  }

  window.addEventListener('seamform:selected-outcome', event => {
    latest = event.detail;
    if (frame.hasAttribute('src')) send();
  });

  window.addEventListener('seamform:outcomes', event => {
    batch = event.detail || [];
    if (frame.hasAttribute('src')) send();
  });

  window.addEventListener('seamform:gravity-parameters', () => {
    if (frame.hasAttribute('src')) send();
  });

  window.addEventListener('message', event => {
    if (event.origin !== location.origin) return;
    const data = event.data;

    // Allow Gravity tab to bookmark its currently viewed seed directly into Seed Compare
    if (event.source === $('gravity-workspace')?.querySelector('iframe')?.contentWindow && data?.type === 'seamform:bookmark-to-compare' && data.output) {
      if (!frameReady) {
        pendingBookmarks.push(data.output);
        if (!frame.hasAttribute('src')) frame.src = './wfc-studio/seed-compare.html';
      } else {
        frame.contentWindow?.postMessage({ type: 'seamform:bookmark-seed', output: data.output }, location.origin);
      }
      return;
    }

    if (event.source !== frame.contentWindow) return;
    if (data?.type === 'seamform:request-seed-compare-input') {
      frameReady = true;
      requestLatestFromWfc();
      send();
    } else if (data?.type === 'seamform:open-seed-in-gravity' && data.output) {
      window.seamformSelectedOutcome = data.output;
      try { localStorage.setItem('seamform-selected-outcome-v1', JSON.stringify(data.output)); } catch {}
      window.dispatchEvent(new CustomEvent('seamform:selected-outcome', { detail: data.output }));
      $('workflow-gravity')?.click();
    } else if (data?.type === 'seamform:open-seed-in-tile-design' && data.output) {
      window.seamformSelectedOutcome = data.output;
      try { localStorage.setItem('seamform-selected-outcome-v1', JSON.stringify(data.output)); } catch {}
      window.dispatchEvent(new CustomEvent('seamform:selected-outcome', { detail: data.output }));
      $('workflow-tile-design')?.click();
    } else if (data?.type === 'seamform:open-seed-in-wfc' && data.output) {
      window.openSnapshotInWfc?.(data.output);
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
    if (!frame.hasAttribute('src')) frame.src = './wfc-studio/seed-compare.html';
    else { requestLatestFromWfc(); send(); }
    const url = new URL(location.href);
    url.searchParams.set('view', 'seed-compare');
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
    if (frame.hasAttribute('src')) send();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function install() {
    const tileTab = $('workflow-tile-design');
    const tabs = $('workflow-tabs');
    if (!tabs || !tileTab) return false;
    if ($('workflow-seed-compare')) return true;
    tabs.append(tab);
    if (window.initialCurveView === 'seed-compare') tab.click();
    return true;
  }

  if (!install()) {
    const observer = new MutationObserver(() => {
      if (install()) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // Auto-sync saved seeds between browser IndexedDB and bundled app/curve-studio/saved-seeds.json on load
  (async () => {
    try {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('seamform-seed-compare-v1', 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('seeds')) {
            req.result.createObjectStore('seeds', { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      const localList = await new Promise((resolve, reject) => {
        const tx = db.transaction('seeds', 'readonly');
        const req = tx.objectStore('seeds').getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error);
      });
      const res = await fetch('/api/saved-seeds', { cache: 'no-store' });
      const fileData = res.ok ? await res.json() : null;
      const fileList = Array.isArray(fileData?.seeds) ? fileData.seeds : [];
      const validLocal = localList.filter(r => r?.id && r?.snapshot?.cells?.length);
      const validFile = fileList.filter(r => r?.id && r?.snapshot?.cells?.length);
      const localIds = new Set(validLocal.map(r => r.id));
      const fileIds = new Set(validFile.map(r => r.id));
      const toInsert = validFile.filter(r => !localIds.has(r.id));
      if (toInsert.length) {
        await new Promise((resolve, reject) => {
          const tx = db.transaction('seeds', 'readwrite');
          const store = tx.objectStore('seeds');
          for (const rec of toInsert) store.put(rec);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
      const hasLocalOnly = validLocal.some(r => !fileIds.has(r.id));
      if (hasLocalOnly) {
        const byId = new Map();
        for (const rec of validFile) byId.set(rec.id, rec);
        for (const rec of validLocal) byId.set(rec.id, rec);
        await fetch('/api/saved-seeds', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            format: 'seamform-seed-comparison',
            version: 1,
            exportedAt: new Date().toISOString(),
            beamParameters: fileData?.beamParameters || window.seamformGravityParameters || null,
            seeds: [...byId.values()],
          }),
        });
      }
      db.close();
    } catch {}
  })();
})();
