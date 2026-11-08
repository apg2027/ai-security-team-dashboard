/* scripts/holo-health.js */
/* SCYLAX Holo, the vitals board: what the Health card opens.

   The machine as a life support panel. Four vitals across the top, each an arc gauge with its own
   two minute trace: processor, memory, disk and network. Pick one and it opens underneath, in its
   own language: the cores one by one, what memory is actually holding, every volume, or the traffic
   and the open connections. Below that, what is holding the machine right now, and the twenty one
   checks that say whether anything is wrong.

   It reads GET /api/health every four seconds and redraws in place.

   window.__olvVitals = { mount, unmount, open, close, isOpen, state } */
(function () {
  'use strict';

  var S = null;
  var NS = 'http://www.w3.org/2000/svg';
  var VITALS = [
    { id: 'cpu', label: 'Processor', unit: '%', hist: 'cpu' },
    { id: 'memory', label: 'Memory', unit: '%', hist: 'ram' },
    { id: 'disk', label: 'Disk', unit: '%', hist: 'disk' },
    { id: 'network', label: 'Network', unit: 'MB/s', hist: 'network' }
  ];

  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function sv(tag, a) { var n = document.createElementNS(NS, tag); for (var k in a) n.setAttribute(k, a[k]); return n; }
  function marks() { var s = el('span', 'hvt-corners'); s.setAttribute('aria-hidden', 'true'); for (var i = 0; i < 4; i++) s.appendChild(el('i')); return s; }
  function num(v, d) { return (Math.round((+v || 0) * Math.pow(10, d || 0)) / Math.pow(10, d || 0)).toFixed(d || 0); }

  /* the reading of a vital: its value, what to print, and how full the gauge sits */
  function read(h, id) {
    if (!h) return { n: '0', unit: '', pct: 0, line: '' };
    if (id === 'cpu' && h.cpu && h.host) return { n: num(h.cpu.pct, 0), unit: '%', pct: h.cpu.pct, line: h.host.cores + ' cores · load ' + num(h.host.load[0], 2) };
    if (id === 'memory' && h.memory) return { n: num(h.memory.pct, 0), unit: '%', pct: h.memory.pct, line: num(h.memory.used_gb, 1) + ' of ' + num(h.memory.total_gb, 1) + ' GB used' };
    if (id === 'disk') return { n: num(h.disk.pct, 0), unit: '%', pct: h.disk.pct, line: num(h.disk.free_gb, 1) + ' GB free on ' + h.disk.mount };
    var mb = +h.network.mb_s || 0;
    return { n: mb < 10 ? num(mb, 2) : num(mb, 0), unit: 'MB/s', pct: Math.min(100, mb * 10), line: h.connections + ' open connections' };
  }

  /* ---- drawing ------------------------------------------------------------------------------------ */
  function gauge() {
    var g = sv('svg', { viewBox: '0 0 120 120', class: 'hvt-gauge' });
    var r = 52, c = 2 * Math.PI * r;
    g.appendChild(sv('circle', { cx: 60, cy: 60, r: r, class: 'hvt-gauge-track', 'stroke-dasharray': (c * .75).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(135 60 60)' }));
    var arc = sv('circle', { cx: 60, cy: 60, r: r, class: 'hvt-gauge-arc', 'stroke-dasharray': '0 ' + c.toFixed(1), transform: 'rotate(135 60 60)' });
    g.appendChild(arc);
    for (var i = 0; i <= 10; i++) {
      var a = (135 + i * 27) * Math.PI / 180;
      g.appendChild(sv('line', { x1: (60 + 44 * Math.cos(a)).toFixed(2), y1: (60 + 44 * Math.sin(a)).toFixed(2), x2: (60 + 39 * Math.cos(a)).toFixed(2), y2: (60 + 39 * Math.sin(a)).toFixed(2), class: 'hvt-gauge-tick' }));
    }
    g._arc = arc; g._c = c;
    return g;
  }
  function setGauge(g, pct) {
    var v = Math.max(0, Math.min(100, +pct || 0)) / 100 * .75;
    g._arc.setAttribute('stroke-dasharray', (g._c * v).toFixed(1) + ' ' + g._c.toFixed(1));
  }
  /* history comes back in the machine's own units: cpu in percent, memory and disk in GB, network
     in MB/s. The trace is drawn in the unit the gauge shows, so the line matches the number. */
  function hist(id) {
    var h = S && S.h; if (!h) return { v: [], max: 100 };
    var raw = (h.history || {})[VITALS.filter(function (x) { return x.id === id; })[0].hist] || [];
    if (id === 'memory') return { v: raw.map(function (g) { return (g / (h.memory.total_gb || 1)) * 100; }), max: 100 };
    if (id === 'disk') return { v: raw.map(function (g) { return (g / (h.disk.total_gb || 1)) * 100; }), max: 100 };
    if (id === 'network') return { v: raw.slice(), max: 0 };
    return { v: raw.slice(), max: 100 };
  }
  function trace(values, max) {
    var vs = (values || []).slice(-24);
    if (!vs.length) vs = [0];
    var hi = Math.max(max || 0, Math.max.apply(null, vs), 1);
    var w = 100, h = 30, step = vs.length > 1 ? w / (vs.length - 1) : w;
    var pts = vs.map(function (v, i) { return (i * step).toFixed(1) + ',' + (h - (v / hi) * h).toFixed(1); });
    var svg = sv('svg', { viewBox: '0 0 100 30', preserveAspectRatio: 'none', class: 'hvt-trace' });
    svg.appendChild(sv('polygon', { points: '0,' + h + ' ' + pts.join(' ') + ' ' + w + ',' + h, class: 'hvt-trace-fill' }));
    svg.appendChild(sv('polyline', { points: pts.join(' '), class: 'hvt-trace-line' }));
    return svg;
  }
  /* the Health page's equaliser: a share drawn as dots, not a bar */
  function dots(pct, n) {
    n = n || 14;
    var lit = Math.round(Math.max(0, Math.min(100, pct)) / 100 * n);
    var s = el('span', 'hvt-dots');
    for (var i = 0; i < n; i++) { var d = el('i'); if (i < lit) d.className = 'is-on'; s.appendChild(d); }
    return s;
  }

  /* ---- build ------------------------------------------------------------------------------------ */
  function build(host) {
    var wrap = el('div', 'hvt');
    wrap.hidden = true;

    var head = el('header', 'hvt-head');
    var title = el('div', 'hvt-title');
    title.innerHTML = '<span class="hvt-eyebrow">SCYLAX // THE MACHINE</span><h2>System pulse</h2><p data-hvt-host></p>';
    head.appendChild(title);
    var go = el('button', 'hvt-go', 'Open the Health page'); go.type = 'button';
    head.appendChild(go);
    var back = el('button', 'hvt-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(back);
    wrap.appendChild(head);

    var row = el('div', 'hvt-vitals');
    var cards = {};
    VITALS.forEach(function (v) {
      var b = el('button', 'hvt-vital'); b.type = 'button'; b.dataset.id = v.id;
      b.appendChild(marks());
      var g = gauge();
      var mid = el('span', 'hvt-gauge-wrap');
      mid.appendChild(g);
      var val = el('span', 'hvt-val');
      val.innerHTML = '<b data-n>0</b><small data-u></small>';
      mid.appendChild(val);
      b.appendChild(mid);
      b.appendChild(el('span', 'hvt-vital-label', v.label));
      b.appendChild(el('span', 'hvt-vital-line', ''));
      var tw = el('span', 'hvt-trace-wrap');
      b.appendChild(tw);
      b.addEventListener('click', function () { pick(v.id); });
      row.appendChild(b);
      cards[v.id] = { el: b, gauge: g, n: $('[data-n]', b), u: $('[data-u]', b), line: $('.hvt-vital-line', b), trace: tw };
    });
    wrap.appendChild(row);

    var detail = el('section', 'hvt-detail');
    wrap.appendChild(detail);

    var grid = el('div', 'hvt-grid');
    var load = el('section', 'hvt-card hvt-load');
    load.appendChild(marks());
    load.innerHTML += '<span class="hvt-card-h">What is holding the machine</span><div class="hvt-procs" data-hvt-procs></div>';
    grid.appendChild(load);

    var diag = el('section', 'hvt-card hvt-diag');
    diag.appendChild(marks());
    diag.innerHTML += '<span class="hvt-card-h">Diagnostics</span>'
      + '<div class="hvt-diag-top"><b data-hvt-passed>0</b><span>of <i data-hvt-checks>0</i> checks clear</span><em data-hvt-status>Optimal</em></div>'
      + '<div class="hvt-checks" data-hvt-items></div>';
    grid.appendChild(diag);
    wrap.appendChild(grid);

    var foot = el('footer', 'hvt-foot');
    foot.innerHTML = '<span data-hvt-when>reading the machine</span><i></i><span data-hvt-procs-n>0 processes</span><i></i><span data-hvt-up></span>';
    wrap.appendChild(foot);

    host.appendChild(wrap);
    return { wrap: wrap, head: head, back: back, go: go, row: row, cards: cards, detail: detail, grid: grid, foot: foot,
      procs: $('[data-hvt-procs]', load), items: $('[data-hvt-items]', diag) };
  }

  /* ---- paint --------------------------------------------------------------------------------------- */
  function paint() {
    if (!S || !S.h || S.ui.wrap.hidden) return;
    var h = S.h, ui = S.ui;
    $('[data-hvt-host]', ui.head).textContent = h.host.hostname + ' · ' + h.host.os + ' · ' + h.host.cores + ' cores · ' + h.host.disk_kind + ' · up ' + h.host.uptime;

    VITALS.forEach(function (v) {
      var c = ui.cards[v.id], r = read(h, v.id);
      c.el.classList.toggle('is-on', S.pick === v.id);
      setGauge(c.gauge, r.pct);
      c.n.textContent = r.n;
      c.u.textContent = r.unit;
      c.line.textContent = r.line;
      var hs = hist(v.id);
      c.trace.replaceChildren(trace(hs.v, hs.max));
      c.el.classList.toggle('is-hot', r.pct >= 85);
    });

    paintDetail();

    /* what is holding the machine */
    ui.procs.replaceChildren();
    (h.processes.top || []).slice(0, 6).forEach(function (p) {
      var row = el('div', 'hvt-proc' + (p.agent ? ' is-agent' : ''));
      var name = el('div', 'hvt-proc-name');
      name.appendChild(el('b', null, p.name));
      name.appendChild(el('span', null, p.what || ''));
      row.appendChild(name);
      var meter = el('div', 'hvt-proc-meter');
      meter.appendChild(dots(Math.min(100, p.cpu * 4), 14));
      meter.appendChild(el('span', 'hvt-proc-cpu', num(p.cpu, 1) + '%'));
      row.appendChild(meter);
      var side = el('div', 'hvt-proc-side');
      side.appendChild(el('span', null, num(p.mem_gb, 2) + ' GB'));
      side.appendChild(el('span', null, p.threads + ' threads'));
      side.appendChild(el('span', 'hvt-state', p.state));
      row.appendChild(side);
      ui.procs.appendChild(row);
    });

    /* the checks */
    var d = h.diagnostics || { items: [], passed: 0, checks: 0, status: '' };
    $('[data-hvt-passed]', ui.grid).textContent = String(d.passed);
    $('[data-hvt-checks]', ui.grid).textContent = String(d.checks);
    var st = $('[data-hvt-status]', ui.grid);
    st.textContent = d.status || '';
    st.className = 'is-' + String(d.status || '').toLowerCase();
    ui.items.replaceChildren();
    (d.items || []).forEach(function (it) {
      var row = el('div', 'hvt-check' + (it.ok ? '' : ' is-bad'));
      row.appendChild(el('i', null, it.ok ? '✓' : '!'));
      row.appendChild(el('b', null, it.name));
      row.appendChild(el('span', null, it.detail || ''));
      ui.items.appendChild(row);
    });

    $('[data-hvt-when]', ui.foot).textContent = 'read ' + (h.age_s < 5 ? 'just now' : Math.round(h.age_s) + 's ago');
    $('[data-hvt-procs-n]', ui.foot).textContent = h.processes.count + ' processes · ' + h.connections + ' connections';
    $('[data-hvt-up]', ui.foot).textContent = 'up ' + h.host.uptime;
  }

  /* the vital you picked, in its own language */
  function paintDetail() {
    var h = S.h, d = S.ui.detail;
    d.replaceChildren();
    if (!S.pick) { d.hidden = true; return; }
    d.hidden = false;
    d.appendChild(marks());
    var v = VITALS.filter(function (x) { return x.id === S.pick; })[0];
    var top = el('div', 'hvt-detail-top');
    top.appendChild(el('span', 'hvt-card-h', v.label + ' · the last two minutes'));
    var x = el('button', 'hvt-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close this reading');
    x.addEventListener('click', function () { pick(S.pick); });
    top.appendChild(x);
    d.appendChild(top);

    var hs = hist(S.pick);
    var chart = el('div', 'hvt-chart');
    chart.appendChild(trace(hs.v, hs.max));
    var hi = Math.max.apply(null, (hs.v.length ? hs.v : [0]).concat([hs.max]));
    var sc = el('span', 'hvt-chart-scale');
    sc.appendChild(el('b', null, S.pick === 'network' ? num(hi, 2) + ' MB/s' : num(hi, 0) + '%'));
    sc.appendChild(el('b', null, '0'));
    chart.appendChild(sc);
    d.appendChild(chart);

    var body = el('div', 'hvt-detail-body');
    if (S.pick === 'cpu') {
      (h.cpu.cores || []).forEach(function (c, i) {
        var row = el('div', 'hvt-bar');
        row.appendChild(el('span', 'hvt-bar-k', 'Core ' + (i + 1)));
        var t = el('span', 'hvt-bar-t'); var f = el('i'); f.style.width = Math.max(1, Math.min(100, c)) + '%'; t.appendChild(f);
        row.appendChild(t);
        row.appendChild(el('span', 'hvt-bar-v', num(c, 0) + '%'));
        body.appendChild(row);
      });
    } else if (S.pick === 'memory') {
      var m = h.memory, parts = [['In use by the system', m.used_gb - m.agent_gb], ['Your agents', m.agent_gb], ['Cache', m.cache_gb], ['Free', m.available_gb]];
      parts.forEach(function (p) {
        var row = el('div', 'hvt-bar');
        row.appendChild(el('span', 'hvt-bar-k', p[0]));
        var t = el('span', 'hvt-bar-t'); var f = el('i'); f.style.width = Math.max(1, (p[1] / m.total_gb) * 100) + '%'; t.appendChild(f);
        row.appendChild(t);
        row.appendChild(el('span', 'hvt-bar-v', num(Math.max(0, p[1]), 1) + ' GB'));
        body.appendChild(row);
      });
    } else if (S.pick === 'disk') {
      (h.volumes || []).forEach(function (vol) {
        var row = el('div', 'hvt-vol');
        var k = el('div', 'hvt-vol-k');
        k.appendChild(el('b', null, vol.name + ' · ' + vol.mount));
        k.appendChild(el('span', null, vol.what || ''));
        row.appendChild(k);
        var t = el('span', 'hvt-bar-t'); var f = el('i'); f.style.width = Math.max(1, vol.pct) + '%'; t.appendChild(f);
        row.appendChild(t);
        row.appendChild(el('span', 'hvt-bar-v', num(vol.used_gb, 1) + ' of ' + num(vol.total_gb, 1) + ' GB'));
        body.appendChild(row);
      });
    } else {
      var n = h.network;
      [['Throughput', num(n.mb_s, 2) + ' MB/s'], ['Open connections', String(h.connections)], ['Load average', (h.host.load || []).map(function (l) { return num(l, 2); }).join('  ·  ')], ['Processes', String(h.processes.count)]].forEach(function (p) {
        var row = el('div', 'hvt-stat');
        row.appendChild(el('span', null, p[0]));
        row.appendChild(el('b', null, p[1]));
        body.appendChild(row);
      });
    }
    d.appendChild(body);
  }

  function pick(id) {
    if (!S) return;
    S.pick = S.pick === id ? null : id;
    paint();
  }

  /* ---- data, open, close ----------------------------------------------------------------------------- */
  function load() {
    if (!S || !window.NX) return Promise.resolve();
    var mine = S;
    return SPX.get('/api/health').then(function (h) {
      if (S !== mine || !h || !h.cpu) return;
      S.h = h;
    }).catch(function () {});
  }
  function open() {
    if (!S) return;
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    load().then(function () { if (S) paint(); });
    if (window.__olvRing) __olvRing.hide();
    clearInterval(S.poll);
    S.poll = setInterval(function () { if (S && !S.ui.wrap.hidden) load().then(function () { if (S) paint(); }); }, 4000);
  }
  function close() {
    if (!S) return;
    clearInterval(S.poll);
    S.ui.wrap.hidden = true;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function wire() {
    S.ui.back.addEventListener('click', close);
    S.ui.go.hidden = true;   /* Jarvis has no separate Health page; the card is the page */
    S.onKey = function (e) {
      if (S.ui.wrap.hidden) return;
      if (e.key === 'Escape') { if (S.pick) pick(S.pick); else close(); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        var i = VITALS.map(function (v) { return v.id; }).indexOf(S.pick);
        var j = i < 0 ? 0 : (i + (e.key === 'ArrowRight' ? 1 : VITALS.length - 1)) % VITALS.length;
        S.pick = VITALS[j].id; paint();
      }
    };
    document.addEventListener('keydown', S.onKey);
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), h: null, pick: null };
    wire();
  }
  function unmount() {
    if (!S) return;
    clearInterval(S.poll);
    document.removeEventListener('keydown', S.onKey);
    if (S.host) S.host.classList.remove('is-fb');
    S.ui.wrap.remove();
    S = null;
  }

  window.__olvVitals = {
    mount: mount, unmount: unmount, open: open, close: close,
    pick: function (id) { pick(id); },
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    state: function () { return S ? { open: !S.ui.wrap.hidden, pick: S.pick, has: !!S.h, procs: S.h ? S.h.processes.top.length : 0, checks: S.h ? S.h.diagnostics.checks : 0 } : null; }
  };
})();
