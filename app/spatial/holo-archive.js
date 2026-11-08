/* scripts/holo-docslv.js */
/* SCYLAX Holo, the crew archive: the second Docs card, built on the layout the reference design designed.

   Structure is theirs: a centred masthead, a control bar with search, status channels and a visible
   count, a collection heading, then a masonry wall whose first panel is featured tall. Each panel
   carries corner marks, an index, a status code, a signal dial, a kicker (its mission or INDEPENDENT
   NOTE), the title, the first lines, and a footer with the author, the word count and the date.
   Opening one slides a reader in beside the wall with the whole document, a rule under the title and
   an END OF FILE mark. New document composes a real document and saves it to the shelf.

   Everything visual is SCYLAX's own: our ink ground, our accent, our display and mono faces. None of
   the reference design's colour comes across.

   window.__olvArchive = { mount, unmount, open, close, isOpen, state } */
(function () {
  'use strict';

  var S = null;
  var CHANNELS = ['All', 'Delivered', 'In review', 'Saved', 'From chat'];
  var CODE = { 'Delivered': 'DLV', 'In review': 'REV', 'Saved': 'SAV', 'From chat': 'CHT', 'Mission result': 'MSN', 'Draft': 'DRF', 'Edited': 'EDT' };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function shortName(code) { var a = window.NX ? NX.byCode(code) : null; return a ? a.short : code; }
  function slug(st) { return String(st || '').toLowerCase().replace(/\s+/g, '-'); }
  function dayOf(ts) {
    ts = +ts; if (!ts) return '';
    var d = new Date(ts * 1000);
    return d.getDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()] + ' ' + d.getFullYear();
  }
  function marks() { var s = el('span', 'hdl-corners'); s.setAttribute('aria-hidden', 'true'); for (var i = 0; i < 4; i++) s.appendChild(el('i')); return s; }
  function dial(pct) {
    var s = el('span', 'hdl-dial'); s.setAttribute('aria-hidden', 'true');
    s.style.setProperty('--turn', (Math.max(4, Math.min(96, pct)) * 3.6).toFixed(1) + 'deg');
    s.appendChild(el('i'));
    return s;
  }

  /* ---- build ------------------------------------------------------------------------------------ */
  function build(host) {
    var wrap = el('div', 'hdl');
    wrap.hidden = true;

    var amb = el('div', 'hdl-amb'); amb.setAttribute('aria-hidden', 'true');
    amb.appendChild(el('i')); amb.appendChild(el('i')); amb.appendChild(el('span'));
    wrap.appendChild(amb);

    var head = el('header', 'hdl-head');
    var back = el('button', 'hdl-back'); back.type = 'button';
    back.textContent = '\u2039 Back to the ring';   /* the same words, in the same corner, as every other view */
    head.appendChild(back);
    var title = el('div', 'hdl-masthead');
    title.innerHTML = '<span class="hdl-eyebrow">SCYLAX // DOCUMENT FIELD</span><h2>Crew archive</h2><p><i></i> <span data-hdl-count>0</span> objects synchronized</p>';
    head.appendChild(title);
    var neu = el('button', 'hdl-new'); neu.type = 'button';
    neu.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3.5H7.5A1.5 1.5 0 0 0 6 5v14a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 18 19v-8"/><path d="M13 3.5V9h5"/><path d="M12 12.5v5M9.5 15h5"/></svg><span>New document</span>';
    head.appendChild(neu);
    wrap.appendChild(head);

    var bar = el('section', 'hdl-controls');
    var lab = el('label', 'hdl-find');
    lab.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';
    var search = el('input'); search.type = 'search'; search.placeholder = 'Search title, agent or mission'; search.setAttribute('aria-label', 'Search documents');
    lab.appendChild(search);
    lab.appendChild(el('span', null, '⌘ K'));
    bar.appendChild(lab);
    var chans = el('div', 'hdl-chans');
    bar.appendChild(chans);
    var readout = el('div', 'hdl-readout');
    readout.innerHTML = '<span>Visible</span><b data-hdl-vis>00</b>';
    bar.appendChild(readout);
    wrap.appendChild(bar);

    var work = el('div', 'hdl-work');
    var wall = el('section', 'hdl-wall');
    var colHead = el('header', 'hdl-collection');
    colHead.innerHTML = '<div><span class="hdl-eyebrow">Archive vol. 01</span><h2 data-hdl-h>All documents</h2></div><p><span data-hdl-files>0</span> files <i></i></p>';
    wall.appendChild(colHead);
    var masonry = el('div', 'hdl-masonry');
    wall.appendChild(masonry);
    work.appendChild(wall);
    var reader = el('section', 'hdl-reader');
    reader.hidden = true;
    work.appendChild(reader);
    wrap.appendChild(work);

    var foot = el('footer', 'hdl-foot');
    foot.innerHTML = '<span>Archive node 04</span><i></i><span data-hdl-words>0 words filed</span><i></i><span>Pointer control active</span>';
    wrap.appendChild(foot);

    var modal = el('div', 'hdl-modal');
    modal.hidden = true;
    wrap.appendChild(modal);

    host.appendChild(wrap);
    return { wrap: wrap, head: head, back: back, neu: neu, search: search, chans: chans, readout: readout,
      colHead: colHead, masonry: masonry, wall: wall, work: work, reader: reader, foot: foot, modal: modal };
  }

  /* ---- a panel on the wall ----------------------------------------------------------------------- */
  function panel(d, i, featured) {
    var b = el('button', 'hdl-panel' + (featured ? ' is-featured' : '')); b.type = 'button';
    b.dataset.id = d.id;
    b.appendChild(marks());
    var top = el('div', 'hdl-top');
    top.appendChild(el('span', 'hdl-index', String(i + 1).padStart(3, '0')));
    var st = el('span', 'hdl-status is-' + slug(d.status));
    st.appendChild(el('i'));
    st.appendChild(document.createTextNode(CODE[d.status] || String(d.status || '').slice(0, 3).toUpperCase()));
    top.appendChild(st);
    top.appendChild(dial((+d.words || 0) / Math.max(1, S.maxWords) * 96));
    b.appendChild(top);
    var copy = el('div', 'hdl-copy');
    copy.appendChild(el('span', 'hdl-kicker', d.mission && d.mission !== 'None' ? 'Mission ' + d.mission : 'Independent note'));
    copy.appendChild(el('h3', null, d.title || 'Untitled'));
    copy.appendChild(el('p', null, d.excerpt || ''));
    b.appendChild(copy);
    var foot = el('div', 'hdl-panel-foot');
    var who = el('span', 'hdl-author');
    who.appendChild(el('i', null, String(d.agent || 'YOU').slice(0, 2)));
    who.appendChild(el('b', null, shortName(d.agent)));
    foot.appendChild(who);
    foot.appendChild(el('span', null, (d.words || 0) + ' W'));
    foot.appendChild(el('span', null, dayOf(d.updated || d.created)));
    b.appendChild(foot);
    b.appendChild(el('span', 'hdl-open', 'Open file ↗'));
    b.addEventListener('click', function () { openReader(d.id); });
    return b;
  }

  function rebuild() {
    if (!S) return;
    var all = (S.docs || []).slice().sort(function (a, b) { return (+b.updated || +b.created || 0) - (+a.updated || +a.created || 0); });
    S.all = all;
    S.maxWords = all.reduce(function (t, d) { return Math.max(t, +d.words || 0); }, 0) || 1;
    var q = (S.q || '').trim().toLowerCase();
    var list = all.filter(function (d) {
      if (S.chan !== 'All' && d.status !== S.chan) return false;
      if (!q) return true;
      return (String(d.title || '') + ' ' + shortName(d.agent) + ' ' + String(d.mission || '') + ' ' + String(d.excerpt || '')).toLowerCase().indexOf(q) >= 0;
    });
    S.list = list;

    /* the channels */
    S.ui.chans.replaceChildren();
    CHANNELS.forEach(function (name) {
      var n = name === 'All' ? all.length : all.filter(function (d) { return d.status === name; }).length;
      var b = el('button', 'hdl-chan' + (S.chan === name ? ' is-on' : '')); b.type = 'button';
      b.appendChild(el('span', null, name));
      b.appendChild(el('b', null, String(n)));
      b.addEventListener('click', function () { S.chan = name; rebuild(); });
      S.ui.chans.appendChild(b);
    });

    /* the wall */
    S.ui.masonry.replaceChildren();
    /* the featured panel is the fullest of the recent work, so the tall slot is never a one-liner */
    var lead = list.slice(0, 8).reduce(function (best, d) { return (+d.words || 0) > (+(best && best.words) || 0) ? d : best; }, null);
    S.panels = list.map(function (d) {
      var p = panel(d, all.indexOf(d), d === lead && list.length > 3);
      S.ui.masonry.appendChild(p);
      return p;
    });
    if (lead && S.panels.length) { var li = list.indexOf(lead); if (li > 0) S.ui.masonry.insertBefore(S.panels[li], S.ui.masonry.firstChild); }
    if (!list.length) {
      var empty = el('div', 'hdl-empty');
      empty.appendChild(dial(8));
      empty.appendChild(el('h2', null, 'No signal found.'));
      empty.appendChild(el('p', null, 'Try another search or status channel.'));
      var reset = el('button', 'hdl-act', 'Reset the wall'); reset.type = 'button';
      reset.addEventListener('click', function () { S.q = ''; S.ui.search.value = ''; S.chan = 'All'; rebuild(); });
      empty.appendChild(reset);
      S.ui.masonry.appendChild(empty);
    }

    $('[data-hdl-count]', S.ui.head).textContent = String(all.length);
    $('[data-hdl-vis]', S.ui.readout).textContent = String(list.length).padStart(2, '0');
    $('[data-hdl-h]', S.ui.colHead).textContent = S.chan === 'All' ? 'All documents' : S.chan;
    $('[data-hdl-files]', S.ui.colHead).textContent = String(list.length);
    $('[data-hdl-words]', S.ui.foot).textContent = all.reduce(function (t, d) { return t + (+d.words || 0); }, 0).toLocaleString() + ' words filed';
    paintOpen();
    layout();
  }
  function paintOpen() {
    if (!S) return;
    S.ui.wrap.querySelectorAll('.hdl-panel').forEach(function (n) { n.classList.toggle('is-open', n.dataset.id === S.open); });
  }
  function layout() {
    if (!S || S.ui.wrap.hidden) return;
    var w = S.ui.wrap.clientWidth, h = S.ui.wrap.clientHeight;
    S.ui.wrap.classList.toggle('is-narrow', w < 900 || h < 460);
    var ek = Math.max(1, Math.min(1.3, h / 900));
    if (S.ek !== ek) { S.ek = ek; S.ui.wrap.style.setProperty('--ek', ek.toFixed(3)); }
  }

  /* ---- the reader -------------------------------------------------------------------------------- */
  function blocks(host, text, title) {
    var lines = String(text || '').replace(/\r/g, '').split('\n'), para = [], list = null;
    var flushP = function () { if (para.length) { host.appendChild(el('p', null, para.join(' '))); para = []; } };
    lines.forEach(function (raw) {
      var line = raw.trim();
      var visual = window.AlfredVisuals && AlfredVisuals.documentParagraph(line);
      if (visual) { flushP(); list = null; host.appendChild(visual); return; }
      var h = /^(#{1,6})\s+(.*)$/.exec(line), b = /^[-*•]\s+(.*)$/.exec(line), num = /^\d+[.)]\s+(.*)$/.exec(line);
      if (!line) { flushP(); list = null; return; }
      if (h) {
        flushP(); list = null;
        if (h[2].trim().toLowerCase() !== String(title || '').trim().toLowerCase()) host.appendChild(el(h[1].length > 1 ? 'h3' : 'h2', null, h[2]));
        return;
      }
      if (b || num) {
        flushP();
        var tag = b ? 'ul' : 'ol';
        if (!list || list.tagName.toLowerCase() !== tag) { list = el(tag); host.appendChild(list); }
        list.appendChild(el('li', null, (b || num)[1]));
        return;
      }
      list = null;
      para.push(line.replace(/\*\*(.+?)\*\*/g, '$1'));
    });
    flushP();
  }

  function openReader(id) {
    if (!S) return;
    var d = (S.all || []).filter(function (x) { return x.id === id; })[0];
    if (!d) return;
    if (S.open === id) { closeReader(); return; }
    S.open = id;
    var mine = S, r = S.ui.reader;
    r.hidden = false;
    r.scrollTop = 0;
    S.ui.wrap.classList.add('has-reader');
    r.replaceChildren();
    r.appendChild(marks());

    var head = el('header', 'hdl-r-head');
    var left = el('div');
    left.appendChild(el('span', 'hdl-kicker', 'Document channel // ' + (d.mission && d.mission !== 'None' ? d.mission : String(d.id).split('/').pop().replace(/\.md$/, '').toUpperCase())));
    left.appendChild(el('p', null, (d.status || 'Saved') + ' · ' + shortName(d.agent) + ' · ' + (d.words || 0) + ' words'));
    head.appendChild(left);
    var acts = el('div', 'hdl-r-acts');
    var dl = el('a', 'hdl-act', 'Download');
    SPX.wireDownload(dl, d.id); dl.target = '_blank'; dl.rel = 'noopener';
    acts.appendChild(dl);
    var edit = el('button', 'hdl-act', 'Edit on the Docs page'); edit.type = 'button';
    edit.addEventListener('click', function () { location.hash = '#library'; });
    acts.appendChild(edit);
    var x = el('button', 'hdl-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close document');
    x.addEventListener('click', closeReader);
    acts.appendChild(x);
    head.appendChild(acts);
    r.appendChild(head);

    var scroll = el('div', 'hdl-r-scroll');
    var art = el('article');
    var meta = el('div', 'hdl-r-meta');
    meta.appendChild(el('span', null, d.mission && d.mission !== 'None' ? d.mission : 'No mission'));
    meta.appendChild(el('span', null, dayOf(d.created)));
    meta.appendChild(el('span', null, Math.max(1, Math.ceil((+d.words || 0) / 220)) + ' min read'));
    art.appendChild(meta);
    art.appendChild(el('h2', null, d.title || 'Untitled'));
    var rule = el('div', 'hdl-r-rule'); rule.appendChild(el('i')); art.appendChild(rule);
    var body = el('div', 'hdl-md', 'Reading…');
    art.appendChild(body);
    var end = el('footer', 'hdl-r-end');
    end.appendChild(el('span', null, 'End of file'));
    end.appendChild(el('i'));
    end.appendChild(el('b', null, String(d.id).split('/').pop().toUpperCase()));
    art.appendChild(end);
    scroll.appendChild(art);
    /* the rail beside the text: what this file is, where you are in it, and what else sits near it */
    var side = el('aside', 'hdl-r-side');
    var toc = el('div', 'hdl-card hdl-toc');
    toc.appendChild(el('span', 'hdl-card-h', 'On this page'));
    var tocList = el('nav');
    toc.appendChild(tocList);
    side.appendChild(toc);

    var file = el('div', 'hdl-card');
    file.appendChild(el('span', 'hdl-card-h', 'The file'));
    var rows = el('dl', 'hdl-rows');
    [['Status', d.status || 'Saved'],
     ['Written by', shortName(d.agent)],
     ['Mission', d.mission && d.mission !== 'None' ? d.mission : 'None'],
     ['Length', (d.words || 0) + ' words'],
     ['Reading', Math.max(1, Math.ceil((+d.words || 0) / 220)) + ' min'],
     ['Filed', dayOf(d.created)],
     ['Edited', dayOf(d.updated)]].forEach(function (row) {
      rows.appendChild(el('dt', null, row[0]));
      rows.appendChild(el('dd', null, row[1]));
    });
    file.appendChild(rows);
    side.appendChild(file);

    var near = el('div', 'hdl-card');
    near.appendChild(el('span', 'hdl-card-h', 'Near this file'));
    var nearList = el('div', 'hdl-near');
    var siblings = (S.all || []).filter(function (x) {
      return x.id !== d.id && (x.agent === d.agent || (d.mission && d.mission !== 'None' && x.mission === d.mission));
    }).slice(0, 4);
    if (!siblings.length) siblings = (S.all || []).filter(function (x) { return x.id !== d.id; }).slice(0, 4);
    siblings.forEach(function (x) {
      var b = el('button'); b.type = 'button';
      b.appendChild(el('b', null, x.title || 'Untitled'));
      b.appendChild(el('span', null, shortName(x.agent) + ' \u00b7 ' + (x.words || 0) + ' W \u00b7 ' + (x.status || '')));
      b.addEventListener('click', function () { openReader(x.id); });
      nearList.appendChild(b);
    });
    near.appendChild(nearList);
    side.appendChild(near);
    scroll.appendChild(side);
    r.appendChild(scroll);

    paintOpen();
    layout();
    var me = S.panels.filter(function (x) { return x.dataset.id === id; })[0];
    if (me && me.scrollIntoView) me.scrollIntoView({ block: 'nearest' });
    SPX.get('/api/docs/read?id=' + encodeURIComponent(d.id)).then(function (res) {
      if (S !== mine || S.open !== id) return;
      body.replaceChildren();
      blocks(body, res && res.text, d.title);
      if (!body.children.length) body.textContent = 'This document is empty.';
      var heads = body.querySelectorAll('h2, h3');
      tocList.replaceChildren();
      if (!heads.length) { toc.hidden = true; return; }
      heads.forEach(function (h, i) {
        h.id = 'hdl-h-' + i;
        var a = el('a', h.tagName === 'H3' ? 'is-sub' : null, h.textContent);
        a.href = '#';
        a.addEventListener('click', function (e) { e.preventDefault(); h.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
        tocList.appendChild(a);
      });
    }).catch(function () { if (S === mine) body.textContent = 'Could not read this document.'; });
  }
  function closeReader() {
    if (!S) return;
    var id = S.open;
    S.open = null;
    S.ui.reader.hidden = true;
    S.ui.wrap.classList.remove('has-reader');
    paintOpen();
    layout();
    if (id) { var me = S.panels.filter(function (x) { return x.dataset.id === id; })[0]; if (me && me.scrollIntoView) me.scrollIntoView({ block: 'nearest' }); }
  }

  /* ---- the composer: a real document, saved to the shelf ----------------------------------------- */
  function openComposer() {
    if (!S) return;
    var m = S.ui.modal;
    m.hidden = false;
    m.replaceChildren();
    var dismiss = el('button', 'hdl-dismiss'); dismiss.type = 'button'; dismiss.setAttribute('aria-label', 'Close new document');
    dismiss.addEventListener('click', closeComposer);
    m.appendChild(dismiss);
    var box = el('section', 'hdl-composer');
    box.appendChild(marks());
    var head = el('header');
    var left = el('div');
    left.appendChild(el('span', 'hdl-kicker', 'New archive entry'));
    left.appendChild(el('h2', null, 'Compose document'));
    head.appendChild(left);
    var x = el('button', 'hdl-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close composer');
    x.addEventListener('click', closeComposer);
    head.appendChild(x);
    box.appendChild(head);
    var fields = el('div', 'hdl-fields');
    fields.appendChild(el('label', null, 'Title'));
    var title = el('input'); title.type = 'text'; title.placeholder = 'Name this document';
    fields.appendChild(title);
    fields.appendChild(el('label', null, 'Markdown'));
    var body = el('textarea'); body.rows = 11; body.placeholder = '# Start writing';
    fields.appendChild(body);
    var row = el('div', 'hdl-fields-foot');
    var note = el('span', null, 'Saved to the shelf as yours');
    row.appendChild(note);
    var save = el('button', 'hdl-act is-primary', 'File it'); save.type = 'button';
    save.addEventListener('click', function () {
      var t = title.value.trim(), x2 = body.value.trim();
      if (!t || !x2) { note.textContent = 'A title and some text, then it files.'; return; }
      save.disabled = true; note.textContent = 'Filing…';
      SPX.post('/api/docs/save', { title: t, text: x2 }).then(function (res) {
        if (!res || !res.ok) { save.disabled = false; note.textContent = (res && res.error) || 'Could not file that.'; return; }
        closeComposer();
        load().then(function () { if (S) { rebuild(); openReader(res.id); } });
      }).catch(function () { save.disabled = false; note.textContent = 'Could not file that.'; });
    });
    row.appendChild(save);
    fields.appendChild(row);
    box.appendChild(fields);
    m.appendChild(box);
    title.focus();
  }
  function closeComposer() { if (S) { S.ui.modal.hidden = true; S.ui.modal.replaceChildren(); } }

  /* ---- data, open, close -------------------------------------------------------------------------- */
  function load() {
    if (!S || !window.NX) return Promise.resolve();
    var mine = S;
    return SPX.get('/api/docs').then(function (d) {
      if (S !== mine) return;
      S.docs = d.docs || [];
    }).catch(function () {});
  }
  function open() {
    if (!S) return;
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    load().then(function () { if (S) rebuild(); });
    if (window.__olvRing) __olvRing.hide();
    clearInterval(S.poll);
    S.poll = setInterval(function () { if (S && !S.ui.wrap.hidden) load().then(function () { if (S) rebuild(); }); }, 20000);
  }
  function close() {
    if (!S) return;
    clearInterval(S.poll);
    closeComposer();
    S.ui.wrap.hidden = true;
    S.ui.reader.hidden = true;
    S.ui.wrap.classList.remove('has-reader');
    S.open = null;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function wire() {
    S.ui.back.addEventListener('click', close);
    S.ui.neu.addEventListener('click', openComposer);
    S.ui.search.addEventListener('input', function () { S.q = S.ui.search.value; rebuild(); });
    S.onKey = function (e) {
      if (S.ui.wrap.hidden) return;
      if (e.key === 'Escape') { if (!S.ui.modal.hidden) closeComposer(); else if (!S.ui.reader.hidden) closeReader(); else close(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); S.ui.search.focus(); S.ui.search.select(); }
    };
    document.addEventListener('keydown', S.onKey);
    if (window.ResizeObserver) { S.ro = new ResizeObserver(function () { layout(); }); S.ro.observe(S.ui.wrap); }
    else { S.onResize = function () { layout(); }; window.addEventListener('resize', S.onResize); }
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), docs: [], all: [], list: [], panels: [], chan: 'All', q: '', open: null };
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

  window.__olvArchive = {
    mount: mount, unmount: unmount, open: open, close: close,
    feed: function (docs) { if (S) { S.docs = docs; rebuild(); } },
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    state: function () { return S ? { open: !S.ui.wrap.hidden, docs: S.all.length, shown: S.list.length, channel: S.chan, reading: S.open } : null; }
  };
})();
