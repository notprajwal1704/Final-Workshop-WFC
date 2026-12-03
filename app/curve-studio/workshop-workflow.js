(() => {
  const tabs = document.getElementById('workflow-tabs');
  const order = [
    'workflow-generated', 'workflow-shortlist', 'workflow-create', 'workflow-wfc',
    'workflow-tile-design', 'workflow-gravity', 'workflow-seed-compare',
    'workflow-render-studio', 'workflow-learn',
  ];
  const sortTabs = () => {
    const sorted = [...tabs.children].sort((a, b) => {
      const rank = element => order.includes(element.id) ? order.indexOf(element.id) : order.length - 1.5;
      return rank(a) - rank(b);
    });
    if (sorted.some((tab, index) => tabs.children[index] !== tab)) tabs.append(...sorted);
  };
  new MutationObserver(sortTabs).observe(tabs, { childList: true });
  sortTabs();
  const syncFrameTheme = frame => {
    const root = frame.contentDocument?.documentElement;
    if (root?.classList.contains('workshop-frame')) {
      root.dataset.theme = document.documentElement.dataset.theme || 'dark';
    }
  };
  document.addEventListener('load', event => {
    if (event.target instanceof HTMLIFrameElement) syncFrameTheme(event.target);
  }, true);
  new MutationObserver(() => document.querySelectorAll('iframe').forEach(syncFrameTheme))
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const style = document.createElement('style');
  style.textContent = `
    .workshop-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px;
      padding:8px 16px; border-bottom:1px solid var(--line); }
    .workshop-actions label { display:flex; align-items:center; gap:6px; }
    .workshop-actions button:disabled { opacity:.5; }
    :is(#tile-design-workspace, #gravity-workspace, #seed-compare-workspace, #render-studio-workspace):not([hidden]) {
      margin:16px;
    }
    .workshop-actions {
      margin-bottom:12px; padding:10px 12px; background:var(--panel);
      border:1px solid var(--line); border-radius:var(--workshop-radius);
    }
    #curve-wfc-workspace .wfc-workspace-grid { gap:16px; }
    #curve-wfc-workspace :is(.wfc-viewports > iframe, .wfc-selection) {
      border-radius:var(--workshop-radius); border:1px solid var(--line);
    }
    #curve-wfc-workspace .wfc-tile-row {
      padding:6px; margin-top:8px; background:var(--workshop-card);
      border:1px solid var(--line); border-radius:10px;
    }
    .wfc-view-switcher { margin: 0 16px 12px; }
    .wfc-view-switcher button[aria-pressed="true"] { border-color:var(--workshop-active); }
    #curve-wfc-workspace .wfc-workspace-grid[hidden], #wfc-exploration[hidden] { display:none; }
    #wfc-exploration { margin:0 16px; }
    #wfc-exploration iframe { display:block; height:calc(100dvh - 305px); min-height:500px; width:100%; border:0; }
    #tile-design-workspace iframe, #gravity-workspace iframe { height:calc(100dvh - 205px) !important; }
  `;
  document.head.append(style);
})();
