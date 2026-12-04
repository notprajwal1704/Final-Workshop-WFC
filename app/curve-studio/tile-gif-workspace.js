(() => {
  const catalog = workshopGeneratedTiles;
  const pageSize = 25;
  const guideEdges = [0, 1, 2].flatMap(axis => cubeEdges
    .filter(([a, b]) => a[axis] === .5 && b[axis] === .5)
    .map(edge => edge.map(point => point.map((value, i) => i === axis ? 0 : value))));
  const modes = ['generated', 'shortlisted', 'explainers'];
  const assets = './tile-gifs/';
  const completeGif = assets + '9696-generated-tiles.gif';
  const display = value => value.toLocaleString('en-GB');
  const ordinal = (value, width) => String(value).padStart(width, '0');
  const degreeOf = ({ inlet, outlet, outlets }) => catalog.valency(inlet, outlet, outlets.length);
  const fileUrl = (...parts) => assets + parts.map(encodeURIComponent).join('/');
  const tierNames = {
    original: 'Original shortlist',
    expanded: 'Expanded shortlist',
    connectivity: 'Connection compatibility',
  };
  const byValency = new Map([2, 3, 4].map(degree => [degree, []]));
  const shortlisted = [];

  variations.forEach((layout, index) => {
    const degree = degreeOf(layout);
    if (!byValency.has(degree)) return;
    const id = index + 1;
    byValency.get(degree).push({ id, layout });
  });
  for (const { index, balance } of ranked) {
    const tier = shortlistTier(index, balance);
    if (!tier) continue;
    const id = index + 1;
    const degree = degreeOf(variations[index]);
    const label = 'Layout ' + ordinal(id, 4);
    const file = label + ' - ' + tier + '.gif';
    shortlisted.push({
      id, degree, label, url: fileUrl('V' + degree + ' tiles', file),
      description: label + ' · Valency ' + degree + ' · ' + tierNames[tier],
    });
  }
  shortlisted.sort((a, b) => a.degree - b.degree || a.id - b.id);
  const shortlistGrids = [
    ['All 64 shortlisted tiles', 'shortlisted-64.gif'],
    ['V2 shortlist · 32 layouts', 'shortlisted-v2.gif'],
    ['V3 shortlist · 20 layouts', 'shortlisted-v3.gif'],
    ['V4 shortlist · 12 layouts', 'shortlisted-v4.gif'],
  ].map(([label, file]) => ({ label, description: label, url: fileUrl(file) }));

  const pages = [];
  const firstPage = new Map();
  let counted = 0;
  for (const [degree, tiles] of byValency) {
    firstPage.set(degree, pages.length);
    for (let start = 0; start < tiles.length; start += pageSize) {
      pages.push({ degree, start: counted + start, tiles: tiles.slice(start, start + pageSize) });
    }
    counted += tiles.length;
  }

  const explainers = [
    ['How we generated 9,696 tiles', 'how-we-generated-9696-tiles.gif'],
    ['Zoom out to all 9,696 tiles', 'zoom-out-9696-tiles.gif'],
    ['The 31 snap points', '01 - The 31 snap points.gif'],
    ['What valency means', '02 - What valency means.gif'],
    ['Why these tiles were shortlisted', '03 - Why these tiles were shortlisted.gif'],
    ['Face matching and joint angles', '04 - Face matching and joint angles.gif'],
    ['WFC generation rules', '05 - WFC generation rules.gif'],
  ].map(([label, file], index) => ({
    label, description: label, url: index < 2 ? fileUrl(file) : fileUrl('Explainers', file),
  }));
  const media = { shortlisted: [...shortlistGrids, ...shortlisted], explainers };
  const dialog = document.createElement('dialog');
  dialog.id = 'tile-gif-dialog';
  dialog.setAttribute('aria-label', 'Tile GIFs');
  dialog.innerHTML = [
    '<div class="tile-gif-window">',
    '  <div class="tile-gif-chrome">',
    '    <nav class="tile-gif-modes" aria-label="GIF categories">',
    '      <button type="button" data-gif-mode="generated" aria-pressed="false">Generated grid</button>',
    '      <button type="button" data-gif-mode="shortlisted" aria-pressed="false">Shortlisted tiles</button>',
    '      <button type="button" data-gif-mode="explainers" aria-pressed="false">Explainers</button>',
    '    </nav>',
    '    <button type="button" id="tile-gif-fullscreen" aria-pressed="false">Full screen</button>',
    '    <button type="button" id="tile-gif-close">Close</button>',
    '  </div>',
    '  <div class="tile-gif-controls">',
    '    <button type="button" id="tile-gif-prev" aria-label="Previous GIF or page">← Previous</button>',
    '    <button type="button" id="tile-gif-play" aria-pressed="false">Play grid</button>',
    '    <button type="button" id="tile-gif-next" aria-label="Next GIF or page">Next →</button>',
    '    <label id="tile-gif-valency-label">Valency <select id="tile-gif-valency"><option value="2">V2</option><option value="3">V3</option><option value="4">V4</option></select></label>',
    '    <label id="tile-gif-page-label">Page <input id="tile-gif-page" type="number" min="1" step="1"></label>',
    '    <label id="tile-gif-choice-label">Animation <select id="tile-gif-choice"></select></label>',
    '    <a id="tile-gif-download-valency" download hidden>Download valency GIF</a>',
    '    <a id="tile-gif-download" download>Download GIF</a>',
    '  </div>',
    '  <div class="tile-gif-stage">',
    '    <div class="tile-gif-screen" id="tile-gif-grid">',
    '      <header class="tile-gif-screen-head"><div><p>Final Workshop WFC</p><h2 id="tile-gif-grid-title"></h2><small id="tile-gif-grid-note"></small></div>',
    '      <div class="tile-gif-legend"><strong id="tile-gif-legend-title"></strong><span id="tile-gif-legend-caption"></span></div></header>',
    '      <div id="tile-gif-cards" class="tile-gif-cards"></div>',
    '      <footer class="tile-gif-screen-foot"><span>25 tiles per view&nbsp; / &nbsp;5 × 5 grid</span>',
    '      <progress id="tile-gif-progress" aria-label="Progress through generated layouts"></progress>',
    '      <strong id="tile-gif-counter"></strong></footer>',
    '    </div>',
    '    <div class="tile-gif-screen tile-gif-media" id="tile-gif-media" hidden>',
    '      <img id="tile-gif-image" alt="" width="1920" height="1080">',
    '      <p id="tile-gif-error" role="status" hidden>Unable to load this GIF. Choose another animation or try reopening it.</p>',
    '    </div>',
    '  </div>',
    '</div>',
  ].join('\n');
  document.body.append(dialog);

  const $gif = id => dialog.querySelector('#tile-gif-' + id);
  const fullWindow = dialog.querySelector('.tile-gif-window');
  const buttonPlay = $gif('play');
  const goPage = $gif('page');
  const choice = $gif('choice');
  const image = $gif('image');
  const download = $gif('download');
  let mode = 'generated';
  let page = 0;
  let picked = 0;
  let timer = null;

  function gridDiagram({ source, outlets, inlet, outlet }) {
    const geometry = catalog.makeNetwork(source, outlets, inlet, outlet);
    const project = ([x, y, z]) => [
      60 + (x * .808 + y * .589) * 74,
      62 - (z * .892 + (x * .589 - y * .808) * .453) * 74,
    ];
    const lineSvg = (a, b, cls) => {
      const [x1, y1] = project(a), [x2, y2] = project(b);
      return '<line class="' + cls + '" x1="' + x1.toFixed(2) + '" y1="' + y1.toFixed(2) +
        '" x2="' + x2.toFixed(2) + '" y2="' + y2.toFixed(2) + '"/>';
    };
    const joint = (point, cls, radius) => {
      const [x, y] = project(point);
      return '<circle class="' + cls + '" cx="' + x.toFixed(2) + '" cy="' + y.toFixed(2) +
        '" r="' + radius + '"/>';
    };
    return '<svg viewBox="0 0 120 124" aria-hidden="true">' +
      cubeEdges.map(([a, b]) => lineSvg(a, b, 'tile-gif-wire')).join('') +
      guideEdges.map(([a, b]) => lineSvg(a, b, 'tile-gif-guide')).join('') +
      geometry.map(segment => lineSvg(segment.a, segment.b, 'tile-gif-branch-edge') +
        lineSvg(segment.a, segment.b, 'tile-gif-branch')).join('') +
      geometry.map(segment => joint(segment.inlet ? segment.a : segment.b,
        segment.inlet ? 'tile-gif-port-in' : 'tile-gif-port-out', 3.15)).join('') +
      joint(catalog.center, 'tile-gif-hub', 3.8) + '</svg>';
  }

  function setPage(index) {
    page = (index + pages.length) % pages.length;
    const { degree, start, tiles } = pages[page];
    const title = $gif('grid-title');
    const grid = $gif('grid');
    grid.dataset.valency = degree;
    const palette = workshopValencyPalette[degree];
    grid.style.setProperty('--sheet-accent', palette.ink);
    grid.style.setProperty('--sheet-tint', palette.tint);
    grid.style.setProperty('--sheet-pastel', palette.pastel);
    grid.dataset.page = page + 1;
    title.textContent = display(counted) + ' enumerated tiles';
    $gif('grid-note').textContent = 'Complete generated catalog';
    $gif('legend-title').textContent = 'Valency ' + degree;
    $gif('legend-caption').textContent = degree + ' connections at the centre';
    $gif('valency').value = degree;
    const chapter = $gif('download-valency');
    chapter.href = fileUrl('generated-v' + degree + '.gif');
    chapter.textContent = 'Download V' + degree + ' GIF';
    goPage.value = page + 1;
    goPage.max = pages.length;
    const range = ordinal(start + 1, 4) + '–' + ordinal(start + tiles.length, 4);
    $gif('counter').textContent = range + ' / ' + display(counted) +
      '   |   ' + ordinal(page + 1, 3) + ' / ' + pages.length;
    const bar = $gif('progress');
    bar.max = pages.length;
    bar.value = page + 1;
    $gif('cards').innerHTML = tiles.map(({ id, layout }) => (
      '<div class="tile-gif-card" data-layout="' + id + '">' +
      '<div class="tile-gif-card-head"><strong>Layout ' + ordinal(id, 4) + '</strong><span>V' +
      degree + '</span></div>' + gridDiagram(layout) + '</div>'
    )).join('');
  }

  function showMedia(index) {
    const entries = media[mode];
    picked = (index + entries.length) % entries.length;
    const item = entries[picked];
    choice.value = picked;
    image.alt = item.description;
    $gif('error').hidden = true;
    image.src = item.url;
    download.href = item.url;
  }

  function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    buttonPlay.textContent = 'Play grid';
    buttonPlay.setAttribute('aria-pressed', 'false');
  }

  function setMode(target, initial) {
    stop();
    mode = target;
    const isGrid = target === 'generated';
    for (const button of dialog.querySelectorAll('[data-gif-mode]')) {
      button.setAttribute('aria-pressed', String(button.dataset.gifMode === mode));
    }
    for (const key of ['grid', 'play', 'valency-label', 'page-label', 'download-valency']) $gif(key).hidden = !isGrid;
    for (const key of ['media', 'choice-label']) $gif(key).hidden = isGrid;
    if (isGrid) {
      image.removeAttribute('src');
      download.href = completeGif;
      download.textContent = 'Download complete GIF';
      setPage(initial ?? page);
      return;
    }
    const entries = media[mode];
    const options = entries.map((item, i) => new Option(item.label, i));
    if (mode === 'shortlisted') {
      const gridOptions = document.createElement('optgroup');
      gridOptions.label = 'Shortlist grids';
      gridOptions.append(...options.slice(0, shortlistGrids.length));
      const groups = [2, 3, 4].map(degree => {
        const group = document.createElement('optgroup');
        group.label = 'Individual V' + degree + ' layouts';
        group.append(...options.filter((_, i) => entries[i].degree === degree));
        return group;
      });
      choice.replaceChildren(gridOptions, ...groups);
    } else {
      choice.replaceChildren(...options);
    }
    download.textContent = 'Download GIF';
    showMedia(initial ?? 0);
  }

  function open(target, initial) {
    window.stopOutputPlayback?.();
    if (!dialog.open) dialog.showModal();
    setMode(target, initial);
  }

  function move(delta) {
    stop();
    if (mode === 'generated') setPage(page + delta);
    else showMedia(picked + delta);
  }

  function jump() {
    const value = goPage.valueAsNumber;
    if (Number.isInteger(value) && value >= 1 && value <= pages.length) {
      stop();
      setPage(value - 1);
    } else {
      goPage.value = page + 1;
    }
  }

  dialog.querySelector('.tile-gif-modes').addEventListener('click', event => {
    const target = event.target.closest('[data-gif-mode]')?.dataset.gifMode;
    if (target && target !== mode) setMode(target);
  });
  $gif('prev').onclick = () => move(-1);
  $gif('next').onclick = () => move(1);
  $gif('close').onclick = () => dialog.close();
  $gif('valency').onchange = event => {
    stop();
    setPage(firstPage.get(Number(event.target.value)));
  };
  goPage.onchange = jump;
  goPage.onkeydown = event => {
    if (event.key === 'Enter') jump();
  };
  choice.onchange = () => showMedia(Number(choice.value));
  buttonPlay.onclick = () => {
    if (timer !== null) {
      stop();
      return;
    }
    buttonPlay.textContent = 'Pause grid';
    buttonPlay.setAttribute('aria-pressed', 'true');
    timer = setInterval(() => setPage(page + 1), 1500);
  };
  const fullscreen = $gif('fullscreen');
  fullscreen.hidden = !document.fullscreenEnabled;
  fullscreen.onclick = () => {
    if (document.fullscreenElement === fullWindow) document.exitFullscreen().catch(() => {});
    else fullWindow.requestFullscreen().catch(() => {});
  };
  document.addEventListener('fullscreenchange', () => {
    const active = document.fullscreenElement === fullWindow;
    fullscreen.textContent = active ? 'Exit full screen' : 'Full screen';
    fullscreen.setAttribute('aria-pressed', String(active));
  });
  image.addEventListener('error', () => {
    if (image.hasAttribute('src')) $gif('error').hidden = false;
  });
  dialog.addEventListener('close', () => {
    stop();
    image.removeAttribute('src');
    if (document.fullscreenElement === fullWindow) document.exitFullscreen().catch(() => {});
  });
  dialog.addEventListener('keydown', event => {
    if (event.target.matches('input, select') || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    move(event.key === 'ArrowLeft' ? -1 : 1);
  });
  window.addEventListener('pagehide', stop);

  function action(label, handler, modifier) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.classList.add('tile-gif-entry', modifier);
    button.onclick = handler;
    return button;
  }

  document.getElementById('gallery-controls').append(
    action('9,696 tile grid & GIF', () => open('generated'), 'tile-gif-generated-entry'),
    action('Shortlist GIFs', () => open('shortlisted'), 'tile-gif-shortlisted-entry'),
  );
  document.addEventListener('click', event => {
    if (event.target.closest('#guide-explainer-gifs')) open('explainers');
  });

  const query = new URLSearchParams(location.search);
  const requestedMode = query.get('gifs');
  if (modes.includes(requestedMode)) {
    const requestedPage = Number(query.get('gif-page'));
    const jumpTo = requestedMode === 'generated' && Number.isInteger(requestedPage) &&
      requestedPage >= 1 && requestedPage <= pages.length ? requestedPage - 1 : undefined;
    open(requestedMode, jumpTo);
  }
})();
