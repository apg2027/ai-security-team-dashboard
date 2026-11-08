/* scripts/holo-docs.js */
/* SCYLAX Holo, the shelf: what the Docs card opens.

   Documents are sheets of paper, fanned in your hand the way you would hold them up to read the
   titles: newest in the middle, the rest spreading either side, each turned a little on a pivot
   below the frame. A sheet shows its stamp (Delivered, In review, Saved, From chat), its title,
   who wrote it and for which mission, the first lines, and how long it is. Hover lifts a sheet
   clear of its neighbours; a tap opens it in a reader beside the fan, with the whole text.

   Above the fan, one pill per status filters the hand. Everything here is the real shelf:
   GET /api/docs for the list, GET /api/docs/read for the text, the same download the Docs page
   offers. Writing stays on the Docs page.

   window.__olvDocs = { mount, unmount, open, close, isOpen, state } */
(function () {
  'use strict';

  var S = null;
  var STAMPS = ['Delivered', 'In review', 'Saved', 'From chat'];
  /* the wall the crew's documents sit on */
  var SOURCE = {
    docs: { list: '/api/docs', read: '/api/docs/read?id=', eyebrow: 'The shelf', go: 'Open the Library', hash: '#library', unit: 'documents' },
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function shortName(code) { var a = window.NX ? NX.byCode(code) : null; return a ? a.short : code; }
  function ago(ts) {
    ts = +ts; if (!ts) return '';
    var s = Math.max(0, Date.now() / 1000 - ts);
    return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago';
  }
  function slug(st) { return String(st || '').toLowerCase().replace(/\s+/g, '-'); }

  /* ---- build ------------------------------------------------------------------------------------ */
  function build(host) {
    var wrap = el('div', 'olv-dk');
    wrap.hidden = true;

    var head = el('div', 'olv-dk-head');
    var back = el('button', 'olv-dk-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(back);
    var title = el('div', 'olv-dk-title');
    title.innerHTML = '<span class="olv-eyebrow">The shelf</span><h2 data-dk-h>Nothing filed yet</h2><p data-dk-sub></p>';
    head.appendChild(title);
    var go = el('button', 'olv-dk-go', 'Open the Docs page'); go.type = 'button';
    head.appendChild(go);
    wrap.appendChild(head);

    var bar = el('div', 'olv-dk-bar');
    var filters = el('div', 'olv-dk-filters');
    bar.appendChild(filters);
    var search = el('input', 'olv-dk-search'); search.type = 'search'; search.placeholder = 'Find a document'; search.setAttribute('aria-label', 'Find a document');
    bar.appendChild(search);
    wrap.appendChild(bar);

    var main = el('div', 'olv-dk-main');
    var scene = el('div', 'olv-dk-scene');
    var hand = el('div', 'olv-dk-hand');
    scene.appendChild(hand);
    var scrub = el('div', 'olv-dk-scrub');
    scrub.innerHTML = '<span class="olv-dk-scrub-track"><i class="olv-dk-scrub-thumb"></i></span><span class="olv-dk-scrub-txt" data-dk-pos></span>';
    main.appendChild(scene); main.appendChild(scrub);
    wrap.appendChild(main);

    var reader = el('aside', 'olv-dk-reader');
    reader.hidden = true;
    main.appendChild(reader);

    host.appendChild(wrap);
    return { wrap: wrap, head: head, back: back, go: go, filters: filters, search: search, main: main, scene: scene, hand: hand, scrub: scrub, reader: reader };
  }

  /* ---- the hand of sheets ------------------------------------------------------------------------ */
  /* a dial on every panel: the ring fills with the document's length against the longest on the
     shelf, and the stamp colours it */
  function dial(d) {
    var pct = Math.max(.06, Math.min(1, (+d.words || 0) / (S.maxWords || 1)));
    var r = 15, c = 2 * Math.PI * r, ns = 'http://www.w3.org/2000/svg';
    var mk = function (tag, a) { var n = document.createElementNS(ns, tag); for (var k in a) n.setAttribute(k, a[k]); return n; };
    var svg = mk('svg', { viewBox: '0 0 40 40', class: 'olv-dk-dial' });
    svg.appendChild(mk('circle', { cx: 20, cy: 20, r: r, class: 'olv-dk-dial-track' }));
    svg.appendChild(mk('circle', { cx: 20, cy: 20, r: r, class: 'olv-dk-dial-arc', 'stroke-dasharray': (c * pct).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(-90 20 20)' }));
    svg.appendChild(mk('circle', { cx: 20, cy: 20, r: 8, class: 'olv-dk-dial-core' }));
    for (var i = 0; i < 12; i++) { var a = i * 30 * Math.PI / 180; svg.appendChild(mk('line', { x1: (20 + 18.5 * Math.cos(a)).toFixed(2), y1: (20 + 18.5 * Math.sin(a)).toFixed(2), x2: (20 + 19.6 * Math.cos(a)).toFixed(2), y2: (20 + 19.6 * Math.sin(a)).toFixed(2), class: 'olv-dk-dial-tick' })); }
    return svg;
  }
  function sheet(d) {
    var b = el('button', 'olv-dk-sheet is-' + slug(d.status)); b.type = 'button';
    b.dataset.id = d.id;
    var head = el('div', 'olv-dk-p-head');
    head.appendChild(el('h3', 'olv-dk-name', d.title || 'Untitled'));
    head.appendChild(el('span', 'olv-dk-stamp', d.status || 'Saved'));
    b.appendChild(head);
    b.appendChild(el('span', 'olv-dk-by', (d.who || shortName(d.agent)) + (d.mission && d.mission !== 'None' ? ' · ' + d.mission : '') + ' · ' + ago(d.updated || d.created)));
    b.appendChild(el('p', 'olv-dk-excerpt', d.excerpt || ''));
    var foot = el('div', 'olv-dk-foot');
    foot.appendChild(dial(d));
    var m = el('span', 'olv-dk-meta');
    m.appendChild(el('b', null, String(d.words || 0)));
    m.appendChild(el('small', null, 'words'));
    foot.appendChild(m);
    /* a small signature per document, so no two panels read alike; drawn from its id, so it holds */
    var bars = el('span', 'olv-dk-bars');
    var seed = 0; String(d.id).split('').forEach(function (ch) { seed = (seed * 31 + ch.charCodeAt(0)) % 9973; });
    for (var i = 0; i < 9; i++) { var bar = el('i'); bar.style.height = (28 + ((seed * (i + 3) * 7) % 72)) + '%'; bars.appendChild(bar); }
    foot.appendChild(bars);
    b.appendChild(foot);
    b.addEventListener('click', function () { openReader(d.id); });
    return b;
  }

  function rebuild() {
    if (!S) return;
    var all = (S.docs || []).slice().sort(function (a, b) { return (+b.updated || +b.created || 0) - (+a.updated || +a.created || 0); });
    S.all = all;
    var stamps = STAMPS;
    var counts = {};
    stamps.forEach(function (st) { counts[st] = all.filter(function (d) { return d.status === st; }).length; });
    var q = (S.q || '').trim().toLowerCase();
    S.maxWords = all.reduce(function (t, d) { return Math.max(t, +d.words || 0); }, 0);
    var list = all.filter(function (d) {
      if (S.filter && d.status !== S.filter) return false;
      if (q && (String(d.title || '') + ' ' + String(d.excerpt || '') + ' ' + shortName(d.agent) + ' ' + String(d.mission || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    S.list = list;

    /* the filters */
    S.ui.filters.replaceChildren();
    var addPill = function (label, key, n) {
      var p = el('button', 'olv-dk-pill' + (S.filter === key ? ' is-on' : '') + (n ? '' : ' is-empty'), label + ' ' + n); p.type = 'button';
      p.addEventListener('click', function () { S.filter = S.filter === key ? null : key; rebuild(); });
      S.ui.filters.appendChild(p);
    };
    addPill('All', null, all.length);
    stamps.forEach(function (st) { addPill(st, st, counts[st]); });

    /* the strip: every document, in one long hand you slide through */
    S.ui.hand.replaceChildren();
    var byLen = list.slice().sort(function (a, b) { return (+b.words || 0) - (+a.words || 0); });
    var rank = {}; byLen.forEach(function (d, i) { rank[d.id] = i / Math.max(1, byLen.length - 1); });
    S.sheets = list.map(function (d, i) {
      var n = sheet(d);
      var size = i === 0 || rank[d.id] < .2 ? 'l' : rank[d.id] < .55 ? 'm' : 's';
      n.classList.add('is-' + size);
      S.ui.hand.appendChild(n);
      return n;
    });
    if (!list.length) {
      var quiet = el('div', 'olv-dk-quiet', q ? 'Nothing matches \u201c' + S.q.trim() + '\u201d.' : S.filter ? 'Nothing filed as ' + S.filter.toLowerCase() + '.' : 'Nothing on the shelf yet. Ask an agent for something and it lands here.');
      S.ui.hand.appendChild(quiet);
    }

    var words = all.reduce(function (t, d) { return t + (+d.words || 0); }, 0);
    $('[data-dk-h]', S.ui.head).textContent = all.length
      ? all.length + ' ' + (all.length === 1 ? SOURCE[S.src].unit.replace(/s$/, '') : SOURCE[S.src].unit) + ' · ' + words.toLocaleString() + ' words'
      : 'Nothing filed yet';
    $('[data-dk-sub]', S.ui.head).textContent = stamps.filter(function (st) { return counts[st]; })
      .map(function (st) { return counts[st] + ' ' + st.toLowerCase(); }).join(' · ') || 'the crew has not written anything down';
    paintOpen();
    layout();
  }
  function paintOpen() {
    if (!S) return;
    S.ui.wrap.querySelectorAll('.olv-dk-sheet').forEach(function (n) { n.classList.toggle('is-open', n.dataset.id === S.open); });
  }

  /* the wall scrolls; the panels are flat and sharp, and the size of the type follows the frame */
  function layout() {
    if (!S || S.ui.wrap.hidden) return;
    var narrow = S.ui.wrap.clientWidth < 820 || S.ui.wrap.clientHeight < 420;
    S.ui.wrap.classList.toggle('is-narrow', narrow);
    var ek = Math.max(1, Math.min(1.35, S.ui.wrap.clientHeight / 820));
    if (S.ek !== ek) { S.ek = ek; S.ui.wrap.style.setProperty('--ek', ek.toFixed(3)); }
    scrubber();
  }
  function scrubber() {
    if (!S) return;
    var n = S.sheets.length, txt = $('[data-dk-pos]', S.ui.scrub);
    S.ui.scrub.hidden = !n;
    txt.textContent = n ? n + (n === 1 ? ' panel' : ' panels') + ' on the wall' : '';
  }
  function scrollToSheet(id) {
    var sh = S.sheets.filter(function (x) { return x.dataset.id === id; })[0];
    if (sh && sh.scrollIntoView) sh.scrollIntoView({ block: 'nearest' });
  }

  /* ---- one document, opened --------------------------------------------------------------------- */
  function openReader(id) {
    if (!S) return;
    var d = (S.all || []).filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    if (S.open === id) { closeReader(); return; }
    S.open = id;
    var mine = S;
    var r = S.ui.reader;
    r.hidden = false;
    S.ui.wrap.classList.add('is-reading');
    r.scrollTop = 0;
    r.replaceChildren();
    var top = el('div', 'olv-dk-r-top');
    top.appendChild(el('span', 'olv-eyebrow', (d.status || 'Saved') + ' · ' + (d.who || shortName(d.agent)) + (d.mission && d.mission !== 'None' ? ' · ' + d.mission : '')));
    top.appendChild(el('h3', null, d.title || 'Untitled'));
    var close = el('button', 'olv-dk-r-close', '×'); close.type = 'button';
    close.addEventListener('click', closeReader);
    top.appendChild(close);
    r.appendChild(top);
    r.appendChild(el('span', 'olv-dk-r-meta', (d.words || 0) + ' words · filed ' + ago(d.created) + (d.updated && +d.updated !== +d.created ? ' · edited ' + ago(d.updated) : '')));
    var body = el('div', 'olv-dk-r-body', 'Reading…');
    r.appendChild(body);
    var acts = el('div', 'olv-dk-r-acts');
    var edit = el('button', 'olv-dk-act is-primary', SOURCE[S.src].go); edit.type = 'button';
    edit.addEventListener('click', function () { location.hash = SOURCE[S.src].hash; });
    acts.appendChild(edit);
    if (S.src === 'docs') {
      var dl = el('a', 'olv-dk-act', 'Download'); SPX.wireDownload(dl, d.id); dl.target = '_blank'; dl.rel = 'noopener';
      acts.appendChild(dl);
    }
    r.appendChild(acts);
    paintOpen();
    layout();
    var me = S.sheets.filter(function (x) { return x.dataset.id === id; })[0];
    if (me && me.scrollIntoView) me.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    SPX.get(SOURCE[S.src].read + encodeURIComponent(d.id)).then(function (res) {
      if (S !== mine || S.open !== id) return;
      body.replaceChildren();
      render(body, String(res && res.text || ''), d.title);
      if (!body.children.length) body.textContent = 'This document is empty.';
    }).catch(function () { if (S === mine) body.textContent = 'Could not read this document.'; });
  }
  /* the little markdown the agents write: headings, bullet lists, paragraphs */
  function render(host, text, title) {
    var lines = text.replace(/\r/g, '').split('\n'), para = [], list = null;
    var flushP = function () { if (para.length) { host.appendChild(el('p', null, para.join(' '))); para = []; } };
    var flushL = function () { list = null; };
    lines.forEach(function (raw) {
      var line = raw.trim();
      var visual = window.AlfredVisuals && AlfredVisuals.documentParagraph(line);
      if (visual) { flushP(); list = null; host.appendChild(visual); return; }
      var h = /^(#{1,6})\s+(.*)$/.exec(line), b = /^[-*\u2022]\s+(.*)$/.exec(line), num = /^\d+[.)]\s+(.*)$/.exec(line);
      if (!line) { flushP(); flushL(); return; }
      if (h) { flushP(); flushL(); if (h[2].trim().toLowerCase() !== String(title || '').trim().toLowerCase()) host.appendChild(el('h4', 'olv-dk-r-h', h[2])); return; }
      if (b || num) {
        flushP();
        var tag = b ? 'ul' : 'ol';
        if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag, 'olv-dk-r-list'); host.appendChild(list); }
        list.appendChild(el('li', null, (b || num)[1]));
        return;
      }
      flushL();
      para.push(line.replace(/\*\*(.+?)\*\*/g, '$1'));
    });
    flushP();
  }
  function closeReader() {
    if (!S) return;
    var id = S.open;
    S.open = null;
    S.ui.reader.hidden = true;
    S.ui.wrap.classList.remove('is-reading');
    paintOpen();
    layout();
    if (id) scrollToSheet(id);
  }

  /* ---- data --------------------------------------------------------------------------------------- */
  function load() {
    if (!S || !window.NX) return Promise.resolve();
    var mine = S, src = SOURCE[S.src];
    return SPX.get(src.list).then(function (d) {
      if (S !== mine || !d) return;
      S.stats = null;
      S.docs = d.docs || [];
    }).catch(function () {});
  }

  /* ---- open, close ---------------------------------------------------------------------------------- */
  function open(source) {
    if (!S) return;
    var src = SOURCE[source] ? source : 'docs';
    if (S.src !== src) { S.src = src; S.filter = null; S.q = ''; S.ui.search.value = ''; S.open = null; S.docs = []; }
    $('.olv-eyebrow', S.ui.head).textContent = SOURCE[src].eyebrow;
    S.ui.go.textContent = SOURCE[src].go;
    S.ui.search.placeholder = 'Find a document';
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    load().then(function () { if (S) rebuild(); });
    if (window.__olvRing) __olvRing.hide();
    clearInterval(S.poll);
    S.poll = setInterval(function () { if (S && !S.ui.wrap.hidden) load().then(function () { if (S) rebuild(); }); }, 15000);
  }
  function close() {
    if (!S) return;
    clearInterval(S.poll);
    S.ui.wrap.hidden = true;
    S.ui.reader.hidden = true;
    S.ui.wrap.classList.remove('is-reading');
    S.open = null;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function wire() {
    S.ui.back.addEventListener('click', close);
    S.ui.go.addEventListener('click', function () { location.hash = SOURCE[S.src].hash; });
    S.ui.search.addEventListener('input', function () { S.q = S.ui.search.value; rebuild(); });
    S.onKey = function (e) {
      if (S.ui.wrap.hidden) return;
      if (e.key === 'Escape') { if (!S.ui.reader.hidden) closeReader(); else close(); }
    };
    document.addEventListener('keydown', S.onKey);
    if (window.ResizeObserver) { S.ro = new ResizeObserver(function () { layout(); }); S.ro.observe(S.ui.scene); }
    else { S.onResize = function () { layout(); }; window.addEventListener('resize', S.onResize); }
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), src: 'docs', stats: null, docs: [], all: [], list: [], sheets: [], filter: null, q: '', open: null };
    wire();
  }
  function unmount() {
    if (!S) return;
    clearInterval(S.poll);
    if (S.ro) S.ro.disconnect();
    if (S.onResize) window.removeEventListener('resize', S.onResize);
    document.removeEventListener('keydown', S.onKey);
    if (S.host) S.host.classList.remove('is-fb');
    S.ui.wrap.remove();
    S = null;
  }

  window.__olvDocs = {
    mount: mount, unmount: unmount, open: open, close: close,
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    feed: function (docs) { if (S) { S.docs = docs; rebuild(); } },   /* for tests: a shelf of any size */
    state: function () { return S ? { open: !S.ui.wrap.hidden, src: S.src, docs: S.all.length, shown: S.sheets.length, filter: S.filter, reading: S.open } : null; }
  };
})();
