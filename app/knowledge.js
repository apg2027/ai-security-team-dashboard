/* Knowledge: the connected Obsidian vault as a galaxy of linked notes, with a reader.
   Stars are notes (size = how linked they are, colour = top-level folder); lines are [[links]].
   Everything is read from /api/knowledge*, which is read-only. No libraries: a small force
   layout on a 2D canvas, paused whenever the page is not on screen. */
(() => {
  const view = document.querySelector('[data-view="knowledge"]');
  if (!view) return;
  const $ = s => view.querySelector(s);
  const E = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const PALETTE = ['#72D7FF', '#D5B37B', '#B69CFF', '#7BE0B0', '#FF9F7A', '#F2D46B', '#7FA8FF', '#FF8FC8', '#9EB4C9', '#5FE3D0'];
  const GHOST = '#6B7A8C';
  const ATTACHMENTS = new Set('png jpg jpeg gif svg webp bmp avif pdf canvas base mp3 wav m4a ogg flac mp4 mov webm mkv excalidraw docx doc xlsx xls pptx ppt csv zip txt json html'.split(' '));
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = $('#kn-canvas'), ctx = canvas.getContext('2d'), tip = $('#kn-tip');
  const listEl = $('#kn-list'), side = $('#kn-side'), reader = $('#kn-reader'), input = $('#kn-q');

  const S = {
    data: null, loadedAt: 0, loading: null, nodes: [], edges: [], adj: [], byPath: new Map(), groups: [],
    selected: -1, hover: -1, match: null, matchLabel: '', mode: 'galaxy', note: null, ghosts: false,
    view: {x: 0, y: 0, k: 1}, alpha: 0, fitting: 0, stars: [], sprites: new Map(), running: false,
  };

  const request = async path => {
    const r = await fetch(path, {cache: 'no-store'});
    let d = {};
    try { d = await r.json(); } catch (e) { /* non-JSON error page */ }
    if (!r.ok) { const err = Error(d.error || `Request failed (${r.status})`); err.status = r.status; throw err; }
    return d;
  };
  const when = t => t ? new Date(t * 1000).toLocaleString(undefined, {day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'}) : '';
  const size = b => b < 1024 ? `${b} B` : `${(b / 1024).toFixed(b < 10240 ? 1 : 0)} KB`;
  const groupName = g => g || 'Vault root';
  const colorOf = folder => (S.groups.find(g => g.folder === folder) || {color: PALETTE[0]}).color;

  /* ---------------- data ---------------- */
  async function load(force) {
    if (S.loading) return S.loading;
    if (!force && S.data && Date.now() - S.loadedAt < 30000) return;
    S.loading = (async () => {
      try {
        const data = await request('/api/knowledge');
        S.data = data; S.loadedAt = Date.now();
        $('#kn-empty').hidden = true; $('#kn-shell').hidden = false;
        $('#kn-vault-name').textContent = data.vault.name;
        $('#kn-stats').textContent = `${data.stats.notes} notes · ${data.stats.links} links · ${data.stats.missing} unwritten` + (data.truncated ? ' · first 5,000 notes only' : '');
        build(data);
        renderList();
        renderSide();
        if (S.note && !S.byPath.has(S.note.path)) S.note = null;
      } catch (e) {
        S.data = null;
        $('#kn-shell').hidden = true;
        $('#kn-vault-name').textContent = 'not connected';
        $('#kn-stats').textContent = '';
        const empty = $('#kn-empty');
        empty.hidden = false;
        empty.innerHTML = `<p>${E(e.message)}</p>` + (e.status === 404 || e.status === 409 ? '<button type="button" class="kn-btn" id="kn-go-settings">Open Settings</button>' : '');
        const go = empty.querySelector('#kn-go-settings');
        if (go) go.onclick = () => window.showView && window.showView('settings');
      } finally { S.loading = null; }
    })();
    return S.loading;
  }

  /* Nodes keep their place across refreshes, so a reload does not scramble the sky. */
  function build(data) {
    const old = new Map(S.nodes.map(n => [n.key, n]));
    const counts = new Map();
    data.notes.forEach(n => counts.set(n.folder, (counts.get(n.folder) || 0) + 1));
    S.groups = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([folder, count], i) => ({folder, count, color: PALETTE[i % PALETTE.length]}));
    const ring = 140 + 70 * Math.sqrt(S.groups.length);
    S.groups.forEach((g, i) => {
      const a = (i / S.groups.length) * Math.PI * 2 - Math.PI / 2;
      g.ax = S.groups.length === 1 ? 0 : Math.cos(a) * ring;
      g.ay = S.groups.length === 1 ? 0 : Math.sin(a) * ring;
    });
    const groupOf = new Map(S.groups.map(g => [g.folder, g]));
    const nodes = data.notes.map((n, i) => ({...n, key: n.path, i, ghost: false, deg: n.links + n.backlinks, group: groupOf.get(n.folder)}));
    const edges = data.edges.map(([a, b]) => [a, b]);
    if (S.ghosts) {
      data.missing.forEach(m => {
        const i = nodes.length;
        const src = nodes[m.sources[0]];
        nodes.push({key: '?' + m.name.toLowerCase(), path: '', name: m.name, title: m.name, folder: src ? src.folder : '', i, ghost: true, deg: m.sources.length, group: src ? src.group : S.groups[0]});
        m.sources.forEach(s => edges.push([s, i]));
      });
    }
    const perGroup = new Map();
    nodes.forEach(n => {
      n.r = n.ghost ? 2.2 : 2.6 + Math.sqrt(n.deg) * 1.55;
      n.color = n.ghost ? GHOST : n.group.color;
      const prev = old.get(n.key);
      if (prev) { n.x = prev.x; n.y = prev.y; n.vx = 0; n.vy = 0; return; }
      const k = perGroup.get(n.group) || 0; perGroup.set(n.group, k + 1);
      const a = k * 2.39996, d = 12 * Math.sqrt(k + 1);     // golden-angle spiral around the folder's anchor
      n.x = n.group.ax + Math.cos(a) * d; n.y = n.group.ay + Math.sin(a) * d; n.vx = 0; n.vy = 0;
    });
    S.nodes = nodes; S.edges = edges;
    S.adj = nodes.map(() => new Set());
    edges.forEach(([a, b]) => { S.adj[a].add(b); S.adj[b].add(a); });
    S.byPath = new Map(nodes.filter(n => !n.ghost).map(n => [n.path, n.i]));
    const selectedPath = S.selectedPath;
    S.selected = selectedPath && S.byPath.has(selectedPath) ? S.byPath.get(selectedPath) : -1;
    S.hover = -1;
    if (S.match) S.match = new Set([...S.matchPaths || []].filter(p => S.byPath.has(p)).map(p => S.byPath.get(p)));
    renderLegend();
    S.alpha = old.size ? 0.5 : 1;
    if (!old.size) S.fitting = 160;
    kick();
  }

  /* ---------------- force layout ---------------- */
  function tick() {
    const nodes = S.nodes, n = nodes.length, alpha = S.alpha;
    if (!n) return;
    // Repulsion: every pair. Fine for a few thousand notes once settled; the loop stops at rest.
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 > 90000) continue;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const f = (420 / d2) * alpha;
        a.vx += dx * f; a.vy += dy * f; b.vx -= dx * f; b.vy -= dy * f;
      }
    }
    for (const [i, j] of S.edges) {
      const a = nodes[i], b = nodes[j];
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      const rest = 34 + (a.r + b.r) * 2.2;
      const f = ((d - rest) / d) * 0.05 * alpha;
      const wa = b.deg / (a.deg + b.deg + 0.001), wb = 1 - wa;   // hubs move less
      a.vx += dx * f * wa; a.vy += dy * f * wa; b.vx -= dx * f * wb; b.vy -= dy * f * wb;
    }
    for (const p of nodes) {
      p.vx += (p.group.ax - p.x) * 0.006 * alpha - p.x * 0.0008 * alpha;
      p.vy += (p.group.ay - p.y) * 0.006 * alpha - p.y * 0.0008 * alpha;
      if (p === S.drag) { p.vx = p.vy = 0; continue; }
      p.vx *= 0.58; p.vy *= 0.58;
      p.x += p.vx; p.y += p.vy;
    }
    S.alpha = Math.max(0, alpha * 0.988 - 0.0004);
  }

  /* ---------------- drawing ---------------- */
  function sprite(color) {
    if (S.sprites.has(color)) return S.sprites.get(color);
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, color + 'ff'); grad.addColorStop(0.18, color + 'cc'); grad.addColorStop(0.42, color + '33'); grad.addColorStop(1, color + '00');
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    S.sprites.set(color, c);
    return c;
  }
  function resize() {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (!r.width || !r.height) return false;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      S.stars = Array.from({length: Math.round(r.width * r.height / 2600)}, () => ({x: Math.random(), y: Math.random(), s: Math.random() * 1.1 + 0.2, p: Math.random() * 6.28, d: Math.random() * 0.6 + 0.2}));
    }
    S.dpr = dpr; S.w = r.width; S.h = r.height;
    return true;
  }
  function fit(animate) {
    if (!S.nodes.length || !S.w) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of S.nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    const k = Math.min(3, Math.max(0.15, Math.min(S.w / (x1 - x0 + 60), S.h / (y1 - y0 + 60))));
    const target = {k, x: S.w / 2 - ((x0 + x1) / 2) * k, y: S.h / 2 - ((y0 + y1) / 2) * k};
    if (animate) { S.view.k += (target.k - S.view.k) * 0.12; S.view.x += (target.x - S.view.x) * 0.12; S.view.y += (target.y - S.view.y) * 0.12; }
    else S.view = target;
  }
  function focusSet() {
    const f = S.hover >= 0 ? S.hover : S.selected;
    if (f < 0) return null;
    const s = new Set(S.adj[f]); s.add(f);
    return s;
  }
  function draw(time) {
    const {w, h, dpr, view: v} = S;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // deep-space backdrop: faint nebulae at each folder's anchor, then parallax stars
    for (const g of S.groups) {
      const x = g.ax * v.k + v.x, y = g.ay * v.k + v.y, rad = Math.max(60, (90 + Math.sqrt(g.count) * 26) * v.k);
      const neb = ctx.createRadialGradient(x, y, 0, x, y, rad);
      neb.addColorStop(0, g.color + '1c'); neb.addColorStop(1, g.color + '00');
      ctx.fillStyle = neb; ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (const s of S.stars) {
      const x = ((s.x * w + v.x * s.d * 0.08) % w + w) % w, y = ((s.y * h + v.y * s.d * 0.08) % h + h) % h;
      ctx.globalAlpha = reduced ? 0.45 : 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(time / 900 * s.d + s.p));
      ctx.fillStyle = '#cfe6ff'; ctx.fillRect(x, y, s.s, s.s);
    }
    ctx.globalAlpha = 1;
    const focus = focusSet(), match = S.match;
    // Label the focused note and only its brightest neighbours, so a hub does not bury itself in text.
    let named = null;
    if (focus) {
      const f = S.hover >= 0 ? S.hover : S.selected;
      named = new Set([...S.adj[f]].sort((a, b) => S.nodes[b].deg - S.nodes[a].deg).slice(0, 14));
      named.add(f); if (S.selected >= 0) named.add(S.selected);
    }
    const dim = i => (focus && !focus.has(i)) || (match && !match.has(i) && !(focus && focus.has(i)));
    // links
    ctx.setTransform(dpr * v.k, 0, 0, dpr * v.k, dpr * v.x, dpr * v.y);
    ctx.lineWidth = 0.7 / v.k;
    ctx.strokeStyle = focus || match ? 'rgba(150,190,240,0.05)' : 'rgba(150,190,240,0.16)';
    ctx.beginPath();
    for (const [a, b] of S.edges) { const p = S.nodes[a], q = S.nodes[b]; ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); }
    ctx.stroke();
    if (focus) {
      const f = S.hover >= 0 ? S.hover : S.selected, c = S.nodes[f].color;
      ctx.lineWidth = 1.2 / v.k; ctx.strokeStyle = c + 'b0'; ctx.beginPath();
      for (const j of S.adj[f]) { ctx.moveTo(S.nodes[f].x, S.nodes[f].y); ctx.lineTo(S.nodes[j].x, S.nodes[j].y); }
      ctx.stroke();
    }
    // stars
    for (const n of S.nodes) {
      const faded = dim(n.i);
      ctx.globalAlpha = faded ? 0.18 : 1;
      if (n.ghost) {
        ctx.lineWidth = 0.8 / v.k; ctx.strokeStyle = GHOST; ctx.setLineDash([2 / v.k, 2 / v.k]);
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
        continue;
      }
      const glow = n.r * (n.i === S.selected ? 6 : 4.4);
      ctx.drawImage(sprite(n.color), n.x - glow, n.y - glow, glow * 2, glow * 2);
      ctx.fillStyle = '#ffffff'; ctx.globalAlpha = faded ? 0.2 : 0.92;
      ctx.beginPath(); ctx.arc(n.x, n.y, Math.max(0.9, n.r * 0.42), 0, 6.283); ctx.fill();
      if (n.i === S.selected) {
        ctx.globalAlpha = 1; ctx.lineWidth = 1.2 / v.k; ctx.strokeStyle = n.color;
        ctx.beginPath(); ctx.arc(n.x, n.y, n.r * 2.2 + 3 / v.k, 0, 6.283); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    // labels in screen space so text stays crisp at any zoom
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = '500 11px Inter, ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const n of S.nodes) {
      const sr = n.r * v.k, inFocus = named && named.has(n.i), matched = match && match.has(n.i);
      if (!(inFocus || (matched && match.size <= 40) || (!focus && !match && sr > 7.5) || n.i === S.selected)) continue;
      const x = n.x * v.k + v.x, y = n.y * v.k + v.y + sr * 1.6 + 4;
      if (x < -80 || x > w + 80 || y < -20 || y > h + 20) continue;
      const label = n.name.length > 38 ? n.name.slice(0, 36) + '…' : n.name;
      ctx.fillStyle = 'rgba(5,9,16,0.75)';
      const tw = ctx.measureText(label).width;
      ctx.fillRect(x - tw / 2 - 4, y - 2, tw + 8, 16);
      ctx.fillStyle = n.ghost ? '#9aa6b4' : (n.i === S.selected || n.i === S.hover ? '#ffffff' : 'rgba(225,236,250,0.86)');
      ctx.fillText(label, x, y);
    }
  }
  function visible() { return !view.hidden && S.mode === 'galaxy' && !document.hidden; }
  let last = 0;
  function frame(time) {
    if (!visible() || !S.nodes.length) { S.running = false; return; }
    if (!resize()) { S.running = false; return; }
    const busy = S.alpha > 0.004 || S.drag || S.fitting > 0 || S.panning;
    if (busy || (!reduced && time - last > 50)) {   // at rest only the twinkle redraws, ~20 fps
      for (let i = 0; i < (S.alpha > 0.3 ? 2 : 1); i++) if (S.alpha > 0.004 || S.drag) tick();
      if (S.fitting > 0) { fit(true); S.fitting--; }
      draw(time); last = time;
    }
    if (busy || !reduced) requestAnimationFrame(frame); else S.running = false;
  }
  function kick() {
    if (S.running || !visible()) { if (reduced && visible()) { resize(); draw(0); } return; }
    S.running = true; requestAnimationFrame(frame);
  }

  /* ---------------- interaction ---------------- */
  const toWorld = (x, y) => ({x: (x - S.view.x) / S.view.k, y: (y - S.view.y) / S.view.k});
  function hit(x, y) {
    const p = toWorld(x, y);
    let best = -1, bestD = Infinity;
    for (const n of S.nodes) {
      const d = Math.hypot(n.x - p.x, n.y - p.y), reach = n.r * 1.6 + 6 / S.view.k;
      if (d < reach && d < bestD) { best = n.i; bestD = d; }
    }
    return best;
  }
  function local(e) { const r = canvas.getBoundingClientRect(); return {x: e.clientX - r.left, y: e.clientY - r.top}; }
  let press = null;
  canvas.addEventListener('pointerdown', e => {
    const p = local(e), i = hit(p.x, p.y);
    canvas.setPointerCapture(e.pointerId);
    press = {x: p.x, y: p.y, i, moved: false, vx: S.view.x, vy: S.view.y};
    if (i >= 0) { S.drag = S.nodes[i]; S.alpha = Math.max(S.alpha, 0.25); } else S.panning = true;
    S.fitting = 0; kick();
  });
  canvas.addEventListener('pointermove', e => {
    const p = local(e);
    if (press) {
      if (Math.hypot(p.x - press.x, p.y - press.y) > 4) press.moved = true;
      if (S.drag) { const w = toWorld(p.x, p.y); S.drag.x = w.x; S.drag.y = w.y; S.alpha = Math.max(S.alpha, 0.12); }
      else { S.view.x = press.vx + p.x - press.x; S.view.y = press.vy + p.y - press.y; }
      kick(); return;
    }
    const i = hit(p.x, p.y);
    if (i !== S.hover) { S.hover = i; kick(); if (reduced) draw(0); }
    canvas.style.cursor = i >= 0 ? 'pointer' : 'grab';
    if (i >= 0) {
      const n = S.nodes[i];
      tip.hidden = false;
      tip.innerHTML = `<strong>${E(n.title)}</strong><span>${n.ghost ? 'Not written yet · linked from ' + n.deg : E(n.path) + ' · ' + n.links + ' out · ' + n.backlinks + ' in'}</span>`;
      const tx = Math.min(p.x + 14, S.w - tip.offsetWidth - 8), ty = Math.min(p.y + 14, S.h - tip.offsetHeight - 8);
      tip.style.transform = `translate(${Math.max(8, tx)}px, ${Math.max(8, ty)}px)`;
    } else tip.hidden = true;
  });
  const release = e => {
    if (!press) return;
    const p = press; press = null; S.panning = false;
    if (S.drag) S.drag = null;
    if (!p.moved && e.type === 'pointerup') {
      if (p.i >= 0 && !S.nodes[p.i].ghost) select(S.nodes[p.i].path, false);
      else if (p.i < 0) select(null, false);
    }
    kick();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { if (!press && S.hover >= 0) { S.hover = -1; tip.hidden = true; kick(); if (reduced) draw(0); } });
  canvas.addEventListener('dblclick', e => { const p = local(e), i = hit(p.x, p.y); if (i >= 0 && !S.nodes[i].ghost) openNote(S.nodes[i].path); });
  function zoom(factor, cx = S.w / 2, cy = S.h / 2) {
    const k = Math.min(6, Math.max(0.12, S.view.k * factor)), f = k / S.view.k;
    S.view.x = cx - (cx - S.view.x) * f; S.view.y = cy - (cy - S.view.y) * f; S.view.k = k;
    S.fitting = 0; kick(); if (reduced) draw(0);
  }
  canvas.addEventListener('wheel', e => { e.preventDefault(); const p = local(e); zoom(Math.exp(-e.deltaY * 0.0015), p.x, p.y); }, {passive: false});
  canvas.addEventListener('keydown', e => {
    if (e.key === '+' || e.key === '=') zoom(1.25);
    else if (e.key === '-') zoom(0.8);
    else if (e.key === '0') { S.fitting = 60; kick(); }
    else if (e.key === 'Escape') select(null, false);
    else if (e.key === 'Enter' && S.selected >= 0) openNote(S.nodes[S.selected].path);
    else return;
    e.preventDefault();
  });
  $('#kn-zoom-in').onclick = () => zoom(1.25);
  $('#kn-zoom-out').onclick = () => zoom(0.8);
  $('#kn-fit').onclick = () => { S.fitting = 60; kick(); };
  $('#kn-ghosts').onchange = e => { S.ghosts = e.target.checked; if (S.data) build(S.data); };
  $('#kn-refresh').onclick = () => load(true).then(() => { if (S.mode === 'reader' && S.note) openNote(S.note.path, true); });
  new ResizeObserver(() => { if (visible()) { resize(); kick(); if (reduced) draw(0); } }).observe(canvas);
  document.addEventListener('visibilitychange', kick);

  /* ---------------- selection, list, legend, side panel ---------------- */
  function select(path, center) {
    S.selectedPath = path;
    S.selected = path && S.byPath.has(path) ? S.byPath.get(path) : -1;
    if (center && S.selected >= 0 && S.w) {
      const n = S.nodes[S.selected], k = Math.min(Math.max(S.view.k, 0.8), 1.6);
      S.view = {k, x: S.w / 2 - n.x * k, y: S.h / 2 - n.y * k}; S.fitting = 0;
    }
    listEl.querySelectorAll('[data-kn-path]').forEach(b => b.setAttribute('aria-current', String(b.dataset.knPath === path)));
    renderSide(); kick(); if (reduced && visible()) draw(0);
  }
  function renderLegend() {
    $('#kn-legend').innerHTML = S.groups.map(g => `<button type="button" data-kn-group="${E(g.folder)}" aria-pressed="${S.matchLabel === 'group:' + g.folder}"><i style="--c:${g.color}"></i>${E(groupName(g.folder))}<b>${g.count}</b></button>`).join('');
    $('#kn-legend').querySelectorAll('button').forEach(b => b.onclick = () => {
      const key = 'group:' + b.dataset.knGroup;
      if (S.matchLabel === key) setMatch(null, '');
      else setMatch(S.nodes.filter(n => !n.ghost && n.folder === b.dataset.knGroup).map(n => n.path), key);
      renderLegend();
    });
  }
  function setMatch(paths, label) {
    S.matchPaths = paths; S.matchLabel = label;
    S.match = paths ? new Set(paths.filter(p => S.byPath.has(p)).map(p => S.byPath.get(p))) : null;
    kick(); if (reduced && visible()) draw(0);
  }
  function noteButton(n, extra = '') {
    return `<button type="button" class="kn-item" data-kn-path="${E(n.path)}" aria-current="${n.path === S.selectedPath}"><i style="--c:${colorOf(n.folder)}"></i><span><strong>${E(n.title)}</strong>${extra}</span></button>`;
  }
  function renderList(results) {
    if (!S.data) return;
    if (results) {
      listEl.innerHTML = results.results.length
        ? `<p class="kn-note">${results.results.length}${results.truncated ? '+' : ''} matching notes</p>` + results.results.map(r => noteButton(r, `<small>${E(r.path)}</small><em>${E(r.excerpt)}</em>`)).join('')
        : '<p class="kn-note">No notes match that search.</p>';
    } else {
      const by = new Map();
      S.data.notes.forEach(n => { if (!by.has(n.folder)) by.set(n.folder, []); by.get(n.folder).push(n); });
      listEl.innerHTML = S.groups.map(g => `<details class="kn-group" ${S.groups.length <= 3 ? 'open' : ''}><summary><i style="--c:${g.color}"></i>${E(groupName(g.folder))}<b>${g.count}</b></summary>${by.get(g.folder).slice().sort((a, b) => a.title.localeCompare(b.title)).map(n => noteButton(n)).join('')}</details>`).join('');
    }
    listEl.querySelectorAll('[data-kn-path]').forEach(b => b.onclick = () => {
      if (S.mode === 'reader') openNote(b.dataset.knPath);
      else select(b.dataset.knPath, true);
    });
  }
  let searchTimer = 0, searchSeq = 0;
  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const q = input.value.trim(), seq = ++searchSeq;
      if (!q) { renderList(); setMatch(null, ''); renderLegend(); return; }
      try {
        const d = await request('/api/knowledge/search?q=' + encodeURIComponent(q));
        if (seq !== searchSeq) return;
        renderList(d); setMatch(d.results.map(r => r.path), 'search'); renderLegend();
      } catch (e) { listEl.innerHTML = `<p class="kn-note kn-bad" role="alert">${E(e.message)}</p>`; }
    }, 220);
  });
  function renderSide() {
    if (!S.data) { side.innerHTML = ''; return; }
    const i = S.selected;
    if (i < 0) {
      const hubs = S.nodes.filter(n => !n.ghost).sort((a, b) => b.deg - a.deg).slice(0, 8);
      side.innerHTML = `<div class="kn-side-title">Brightest stars</div><p class="kn-note">The most linked notes. Select a star, or a note on the left, to see its connections.</p>${hubs.map(n => noteButton(n, `<small>${n.deg} links</small>`)).join('')}`
        + (S.data.missing.length ? `<div class="kn-side-title">Most wanted</div><p class="kn-note">Linked but not written yet.</p><ul class="kn-missing">${S.data.missing.slice(0, 8).map(m => `<li>${E(m.name)}<b>${m.sources.length}</b></li>`).join('')}</ul>` : '');
    } else {
      const n = S.nodes[i];
      const out = [...S.adj[i]].map(j => S.nodes[j]).filter(m => !m.ghost);
      side.innerHTML = `<div class="kn-side-title">Selected note</div>
        <h3>${E(n.title)}</h3>
        <p class="kn-path"><i style="--c:${n.color}"></i>${E(n.path)}</p>
        <dl class="kn-facts"><div><dt>Links out</dt><dd>${n.links}</dd></div><div><dt>Linked from</dt><dd>${n.backlinks}</dd></div><div><dt>Updated</dt><dd>${E(when(n.mtime))}</dd></div><div><dt>Size</dt><dd>${E(size(n.size))}</dd></div></dl>
        <div class="kn-actions"><button type="button" class="kn-btn kn-primary" data-kn-read>Read note</button><button type="button" class="kn-btn" data-kn-obsidian>Open in Obsidian</button></div>
        <div class="kn-side-title">Connected notes · ${out.length}</div>
        ${out.sort((a, b) => b.deg - a.deg).map(m => noteButton(m)).join('') || '<p class="kn-note">This note has no links yet.</p>'}`;
      side.querySelector('[data-kn-read]').onclick = () => openNote(n.path);
      side.querySelector('[data-kn-obsidian]').onclick = () => openInObsidian(n.path);
    }
    side.querySelectorAll('[data-kn-path]').forEach(b => b.onclick = () => select(b.dataset.knPath, true));
  }
  function openInObsidian(path) {
    if (!S.data) return;
    const file = path.replace(/\.md$/i, '');
    window.location.href = `obsidian://open?vault=${encodeURIComponent(S.data.vault.name)}&file=${encodeURIComponent(file)}`;
  }

  /* ---------------- reader ---------------- */
  function resolver() {
    const exact = new Map(), byName = new Map();
    for (const n of S.data.notes) {
      const key = n.path.slice(0, -3).toLowerCase();
      exact.set(key, n.path);
      const name = key.split('/').pop();
      if (!byName.has(name)) byName.set(name, []);
      byName.get(name).push(n.path);
    }
    const norm = p => { const out = []; for (const part of p.split('/')) { if (!part || part === '.') continue; if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part); } return out.join('/'); };
    return (kind, target, source) => {
      let t = target.replace(/\\/g, '/').trim();
      if (/\.md$/i.test(t)) t = t.slice(0, -3);
      else { const ext = (t.match(/\.([a-z0-9]+)$/i) || [])[1]; if (ext && ATTACHMENTS.has(ext.toLowerCase())) return {attachment: true}; }
      if (!t) return {};
      const here = source.includes('/') ? source.slice(0, source.lastIndexOf('/')) : '';
      if (kind === 'md' || t.includes('/')) {
        const fromRoot = norm(t), fromHere = norm(here + '/' + t);
        const tries = t.startsWith('/') ? [fromRoot] : kind === 'md' ? [fromHere, fromRoot] : [fromRoot, fromHere];
        for (const c of tries) if (c != null && exact.has(c.toLowerCase())) return {path: exact.get(c.toLowerCase())};
      }
      if (kind === 'wiki') {
        let opts = byName.get(t.toLowerCase().split('/').pop()) || [];
        if (t.includes('/')) { const suffix = '/' + t.toLowerCase().replace(/^\/+/, ''); opts = opts.filter(p => ('/' + p.slice(0, -3).toLowerCase()).endsWith(suffix)); }
        const away = p => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '') !== here ? 1 : 0;
        if (opts.length) return {path: opts.slice().sort((a, b) => away(a) - away(b) || a.split('/').length - b.split('/').length || a.length - b.length || (a < b ? -1 : 1))[0]};
      }
      return {missing: true};
    };
  }
  function renderMarkdown(note) {
    const resolve = resolver(), links = [];
    const lines = note.text.slice(note.frontmatter.length).split('\n');
    let fence = null;
    for (let i = 0; i < lines.length; i++) {
      const f = lines[i].match(/^\s*(`{3,}|~{3,})/);
      if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
      if (fence) continue;
      lines[i] = lines[i].replace(/(`[^`\n]*`)|(!?)\[\[([^\[\]\n]+?)\]\]|\[([^\]\n]*)\]\(<?([^)<>\s]+?\.md)(#[^)<>\s]*)?>?\)/gi, (all, code, bang, wiki, label, href) => {
        if (code) return code;
        let kind, target, shown;
        if (wiki !== undefined) {
          const [t, alias] = wiki.split('|');
          kind = 'wiki'; target = t.split(/[#^]/)[0].trim(); shown = (alias || t).trim();
          if (!target) return shown;
        } else {
          if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return all;
          kind = 'md'; shown = label || href;
          try { target = decodeURIComponent(href); } catch (e) { target = href; }
        }
        links.push({...resolve(kind, target, note.path), shown, embed: !!bang});
        return `${links.length - 1}`;
      });
    }
    const md = typeof window.mdToHtml === 'function' ? window.mdToHtml : t => `<pre>${E(t)}</pre>`;
    return md(lines.join('\n')).replace(/(\d+)/g, (_, k) => {
      const l = links[+k];
      if (l.path) return `<a href="#knowledge" class="kn-wl" data-kn-open="${E(l.path)}">${E(l.shown)}</a>`;
      if (l.attachment) return `<span class="kn-wl kn-attachment" title="Attachment, open it in Obsidian">${E(l.shown)}</span>`;
      return `<span class="kn-wl kn-unwritten" title="This note has not been written yet">${E(l.shown)}</span>`;
    });
  }
  let readSeq = 0;
  async function openNote(path, quiet) {
    setMode('reader');
    select(path, false);
    const seq = ++readSeq;
    if (!quiet) reader.innerHTML = '<p class="kn-note">Opening the note…</p>';
    try {
      const note = await request('/api/knowledge/note?path=' + encodeURIComponent(path));
      if (seq !== readSeq) return;
      S.note = note;
      const crumbs = note.path.split('/').slice(0, -1).map(E).join(' / ') || 'Vault root';
      const relList = (title, paths) => paths.length ? `<div class="kn-rel"><div class="kn-side-title">${title} · ${paths.length}</div>${paths.map(p => `<a href="#knowledge" class="kn-wl" data-kn-open="${E(p)}">${E(p.split('/').pop().replace(/\.md$/i, ''))}</a>`).join('')}</div>` : '';
      reader.innerHTML = `<header class="kn-reader-head"><span class="lib-badge">${crumbs}</span><span class="lib-badge-date">Updated ${E(when(note.mtime))} · ${E(size(note.size))}</span>
          <button type="button" class="kn-btn" data-kn-obsidian>Open in Obsidian</button><button type="button" class="kn-btn" data-kn-galaxy>Show in galaxy</button></header>
        ${note.truncated ? '<p class="kn-note">Only the first 1 MB of this note is shown.</p>' : ''}
        <div class="kn-prose">${renderMarkdown(note)}</div>
        <footer class="kn-reader-foot">${relList('Linked from', note.backlinks)}${relList('Links to', note.outgoing)}${note.missing.length ? `<div class="kn-rel"><div class="kn-side-title">Unwritten · ${note.missing.length}</div>${note.missing.map(m => `<span class="kn-wl kn-unwritten">${E(m)}</span>`).join('')}</div>` : ''}</footer>`;
      reader.querySelector('[data-kn-obsidian]').onclick = () => openInObsidian(note.path);
      reader.querySelector('[data-kn-galaxy]').onclick = () => { setMode('galaxy'); select(note.path, true); };
      if (!quiet) reader.scrollTop = 0;
    } catch (e) {
      if (seq === readSeq) reader.innerHTML = `<p class="kn-note kn-bad" role="alert">${E(e.message)}</p>`;
    }
  }
  reader.addEventListener('click', e => {
    const a = e.target.closest('[data-kn-open]');
    if (!a) return;
    e.preventDefault();
    openNote(a.dataset.knOpen);
  });

  function setMode(mode) {
    S.mode = mode;
    view.querySelectorAll('[data-kn-mode]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.knMode === mode)));
    $('#kn-galaxy').hidden = mode !== 'galaxy';
    reader.hidden = mode !== 'reader';
    if (mode === 'reader' && !S.note && !reader.innerHTML) reader.innerHTML = '<p class="kn-note">Choose a note on the left, or double-click a star, to read it here.</p>';
    if (mode === 'galaxy') requestAnimationFrame(() => { resize(); kick(); if (reduced) draw(0); });
  }
  view.querySelectorAll('[data-kn-mode]').forEach(b => b.onclick = () => setMode(b.dataset.knMode));

  function enter() { load(false).then(() => { if (S.mode === 'galaxy') requestAnimationFrame(() => { resize(); kick(); if (reduced) draw(0); }); }); }
  document.addEventListener('scylax:view', e => { if (e.detail === 'knowledge') enter(); });
  // Home's "Recent knowledge" list opens a note straight in the reader.
  window.openKnowledgeNote = path => {
    if (window.showView) window.showView('knowledge');
    return Promise.resolve(load(false)).then(() => { if (S.data) openNote(path); });
  };
  if (!view.hidden) enter();   // the switcher may have shown #knowledge before this file loaded
})();
