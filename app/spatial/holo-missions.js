/* scripts/holo-missions.js */
/* SCYLAX Holo, the mission engine: what the Missions card opens.

   The shape is a machine. On the left, everything that is waiting on your word, wired into the
   core. In the middle, the engine, holding the count of everything still live. On the right, an
   arc of the stages a mission passes through, In flight, Review, Blocked, Delivered, each segment
   carrying its own count. Pick a segment and the missions inside it come out on the right, wired
   to it.

   Every chip opens the same detail panel: the objective, the crew and why each one was picked, the
   steps, the result, and the decisions, which are the real ones, the same POST the Missions page
   sends.

   window.__olvMissions = { mount, unmount, open, close, isOpen, state } */
(function () {
  'use strict';

  var S = null;
  var NS = 'http://www.w3.org/2000/svg';
  var NEEDS = { awaiting_approval: 'Approve the plan', review: 'Read the result', blocked: 'Unblock it' };
  var STAGES = [
    { id: 'flight', label: 'IN FLIGHT', title: 'In flight', is: function (m) { return m.status === 'running' || m.status === 'planning'; } },
    { id: 'review', label: 'REVIEW', title: 'Review', is: function (m) { return m.status === 'review'; } },
    { id: 'blocked', label: 'BLOCKED', title: 'Blocked', bad: true, is: function (m) { return m.status === 'blocked'; } },
    { id: 'done', label: 'DELIVERED', title: 'Delivered', is: function (m) { return m.status === 'delivered' || m.status === 'done'; } }
  ];
  var ICONS = {
    approve: 'M4 10l4 4 8-9',
    read: 'M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5z|M10 8a2 2 0 100 4 2 2 0 000-4',
    blocked: 'M10 3l8 14H2z|M10 8v4|M10 14.6v.1',
    flight: 'M3 10h9|M9 6l4 4-4 4|M15 5v10',
    done: 'M4 10l4 4 8-9'
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function sv(tag, attrs) { var n = document.createElementNS(NS, tag); for (var k in attrs) n.setAttribute(k, attrs[k]); return n; }
  function polar(cx, cy, r, deg) { var a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function shortName(code) { var a = window.NX ? NX.byCode(code) : null; return a ? a.short : code; }
  function ago(ts) {
    if (!ts) return '';
    var s = Math.max(0, Date.now() / 1000 - ts);
    return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago';
  }
  function steps(m) { return m.steps || []; }
  function doneCount(m) { return steps(m).filter(function (s) { return s.status === 'done' || s.status === 'completed'; }).length; }
  function needsYou(m) { return !!NEEDS[m.status]; }
  function live(m) { return m.status !== 'delivered' && m.status !== 'done' && m.status !== 'cancelled'; }
  function stageOf(m) {
    for (var i = 0; i < STAGES.length; i++) if (STAGES[i].is(m)) return STAGES[i].id;
    return 'flight';
  }
  function icon(name) {
    var s = sv('svg', { viewBox: '0 0 20 20' });
    (ICONS[name] || ICONS.flight).split('|').forEach(function (d) { s.appendChild(sv('path', { d: d })); });
    return s;
  }

  /* a trace that turns square corners, the way a board is wired */
  function ortho(x1, y1, bx, y2, x2, r) {
    var d = 'M' + x1 + ' ' + y1;
    var s1 = bx > x1 ? 1 : -1, s2 = y2 > y1 ? 1 : -1, s3 = x2 > bx ? 1 : -1;
    if (Math.abs(y2 - y1) < 1) return d + ' L' + x2 + ' ' + y1;
    var rr = Math.min(r, Math.abs(bx - x1), Math.abs(y2 - y1) / 2, Math.abs(x2 - bx));
    d += ' L' + (bx - s1 * rr) + ' ' + y1 + ' Q' + bx + ' ' + y1 + ' ' + bx + ' ' + (y1 + s2 * rr);
    d += ' L' + bx + ' ' + (y2 - s2 * rr) + ' Q' + bx + ' ' + y2 + ' ' + (bx + s3 * rr) + ' ' + y2;
    return d + ' L' + x2 + ' ' + y2;
  }
  function sector(cx, cy, r0, r1, a0, a1) {
    var p0 = polar(cx, cy, r1, a0), p1 = polar(cx, cy, r1, a1), p2 = polar(cx, cy, r0, a1), p3 = polar(cx, cy, r0, a0);
    return 'M' + p0.join(' ') + ' A' + r1 + ' ' + r1 + ' 0 0 1 ' + p1.join(' ')
      + ' L' + p2.join(' ') + ' A' + r0 + ' ' + r0 + ' 0 0 0 ' + p3.join(' ') + ' Z';
  }

  /* ---- build ------------------------------------------------------------------------------------ */
  function build(host) {
    var wrap = el('div', 'olv-fb');
    wrap.hidden = true;

    var head = el('div', 'olv-fb-head');
    var back = el('button', 'olv-fb-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(back);
    var title = el('div', 'olv-fb-title');
    title.innerHTML = '<span class="olv-eyebrow">Mission control</span><h2 data-fb-h>Nothing waiting</h2><p data-fb-sub></p>';
    head.appendChild(title);
    var launch = el('button', 'olv-fb-launch', 'Launch a mission'); launch.type = 'button';
    head.appendChild(launch);
    wrap.appendChild(head);

    var scene = el('div', 'olv-fb-scene');
    var svg = sv('svg', { class: 'olv-eng-wire' });
    scene.appendChild(svg);

    var stack = el('div', 'olv-fb-stack');
    var core = el('div', 'olv-fb-core');
    core.innerHTML = '<b data-fb-count>0</b><small>live missions</small>';
    var col = el('div', 'olv-fb-in');
    var tabs = el('div', 'olv-fb-tabs');
    var out = el('div', 'olv-fb-out');
    stack.appendChild(core); stack.appendChild(col); stack.appendChild(tabs); stack.appendChild(out);
    scene.appendChild(stack);
    wrap.appendChild(scene);

    var sheet = el('aside', 'olv-fb-sheet');
    sheet.hidden = true;
    wrap.appendChild(sheet);

    host.appendChild(wrap);
    return { wrap: wrap, head: head, back: back, launch: launch, scene: scene, svg: svg, core: core, col: col, tabs: tabs, out: out, sheet: sheet };
  }

  /* ---- the two columns of chips ------------------------------------------------------------------ */
  function chip(m, side) {
    var b = el('button', 'olv-fb-chip'); b.type = 'button';
    b.dataset.id = m.id;
    var wrapIc = el('span', 'olv-fb-ic');
    wrapIc.appendChild(icon(side === 'in'
      ? (m.status === 'awaiting_approval' ? 'approve' : m.status === 'review' ? 'read' : 'blocked')
      : (m.status === 'delivered' || m.status === 'done' ? 'done' : m.status === 'blocked' ? 'blocked' : 'flight')));
    b.appendChild(wrapIc);
    var t = el('span', 'olv-fb-txt');
    t.appendChild(el('b', null, m.id));
    t.appendChild(el('span', null, m.name));
    t.appendChild(el('small', null, side === 'in' ? NEEDS[m.status] || 'Needs you'
      : steps(m).length ? doneCount(m) + ' of ' + steps(m).length + ' steps' : String(m.status).replace('_', ' ')));
    b.appendChild(t);
    b.addEventListener('click', function () { openSheet(m.id); });
    b.addEventListener('pointerenter', function () { hot(m.id, true); });
    b.addEventListener('pointerleave', function () { hot(m.id, false); });
    return b;
  }
  function hot(id, on) {
    if (!S) return;
    S.ui.wrap.querySelectorAll('[data-id="' + id + '"]').forEach(function (n) { n.classList.toggle('is-hot', on); });
    S.ui.svg.querySelectorAll('[data-for="' + id + '"]').forEach(function (n) { n.classList.toggle('is-hot', on); });
  }

  function rebuild() {
    if (!S) return;
    var list = (S.missions || []).slice().sort(function (a, b) { return (b.created_at || 0) - (a.created_at || 0); });
    S.list = list;
    var waiting = list.filter(needsYou);
    S.waiting = waiting;

    /* pick a stage worth looking at the first time */
    var counts = {};
    STAGES.forEach(function (st) { counts[st.id] = list.filter(st.is).length; });
    S.counts = counts;
    /* no stage is open until you pick one; the arc stays quiet and the right side stays empty */
    var stage = STAGES.filter(function (st) { return st.id === S.stage; })[0] || null;
    S.inStage = stage ? list.filter(stage.is) : [];

    /* left: what is waiting on your word */
    S.ui.col.replaceChildren();
    S.ui.col.appendChild(el('span', 'olv-fb-lbl', 'Waiting on you'));
    if (!waiting.length) S.ui.col.appendChild(el('div', 'olv-fb-quiet', 'Nothing needs your word right now.'));
    else waiting.slice(0, 5).forEach(function (m) { S.ui.col.appendChild(chip(m, 'in')); });

    /* right: what is inside the stage you picked */
    S.ui.out.replaceChildren();
    S.ui.out.hidden = !stage;
    if (stage) {
      S.ui.out.appendChild(el('span', 'olv-fb-lbl', stage.title + ' · ' + (counts[stage.id] || 0)));
      if (!S.inStage.length) S.ui.out.appendChild(el('div', 'olv-fb-quiet', 'Nothing in ' + stage.title.toLowerCase() + '.'));
      else S.inStage.slice(0, 5).forEach(function (m) { S.ui.out.appendChild(chip(m, 'out')); });
    }

    /* the same choice, as buttons, for a phone */
    S.ui.tabs.replaceChildren();
    STAGES.forEach(function (st) {
      var b = el('button', 'olv-fb-tab' + (st.id === S.stage ? ' is-on' : '') + (counts[st.id] ? '' : ' is-empty'),
        st.title + ' ' + (counts[st.id] || 0));
      b.type = 'button';
      b.addEventListener('click', function () { pick(st.id); });
      S.ui.tabs.appendChild(b);
    });

    $('[data-fb-count]', S.ui.core).textContent = String(list.filter(live).length);
    $('[data-fb-h]', S.ui.head).textContent = !S.loaded ? 'Reading the board\u2026' : waiting.length
      ? waiting.length + (waiting.length === 1 ? ' decision needs you' : ' decisions need you')
      : counts.flight ? counts.flight + (counts.flight === 1 ? ' mission is running' : ' missions are running') : 'Nothing needs you';
    $('[data-fb-sub]', S.ui.head).textContent = !S.loaded ? '' : list.length + ' missions on the board · ' + (counts.done || 0) + ' delivered';
    paintOpen();
    layout();
  }

  function pick(id) {
    if (!S) return;
    S.stage = S.stage === id ? null : id;      /* the same segment again closes it */
    rebuild();
  }
  function paintOpen() {
    if (!S) return;
    S.ui.wrap.querySelectorAll('.olv-fb-chip').forEach(function (n) { n.classList.toggle('is-open', n.dataset.id === S.open); });
  }

  /* ---- the machine itself ------------------------------------------------------------------------ */
  function layout() {
    if (!S || S.ui.wrap.hidden) return;
    var box = S.ui.scene.getBoundingClientRect();
    var W = Math.round(box.width), H = Math.round(box.height);
    if (!W || !H) return;
    var narrow = W < 860 || H < 380;
    S.ui.wrap.classList.toggle('is-narrow', narrow);
    var svg = S.ui.svg;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.replaceChildren();
    if (narrow) return;

    /* on a big monitor the chips grow with the frame, in real layout pixels, so they stay sharp */
    var ek = Math.max(1, Math.min(1.52, H / 730));
    if (S.ek !== ek) { S.ek = ek; S.ui.wrap.style.setProperty('--ek', ek.toFixed(3)); }
    var cy = Math.round(H * 0.52);
    var R = Math.max(72, Math.min(235, H * 0.275));             /* the core */
    var band = Math.max(46, Math.min(110, H * 0.1375));           /* the arc band */
    var r0 = R + Math.max(22, Math.min(63, H * 0.0625));
    var r1 = r0 + band;

    /* the machine is one picture: the chips either side count as part of it, so the whole thing
       sits in the middle of the frame rather than the core alone */
    var LG = 130, RG = 54;                                     /* the run of wire on each side */
    var colW = Math.ceil(S.ui.col.getBoundingClientRect().width) || 240;
    var outW = S.ui.out.hidden ? Math.round(125 * ek) : (Math.ceil(S.ui.out.getBoundingClientRect().width) || 240);   /* room is kept while it is closed, so nothing jumps */
    var leftExt = R + LG + colW, rightExt = r1 + RG + outW;
    if (leftExt + rightExt > W - 12) {                          /* too tight: pull the arc in */
      var over = leftExt + rightExt - (W - 12);
      r0 -= over; r1 -= over; rightExt -= over;
      r0 = Math.max(R + 30, r0); r1 = Math.max(r0 + 30, r1);
    }
    var cx = Math.round((W + leftExt - rightExt) / 2);
    cx = Math.max(R + LG + colW + 4, Math.min(cx, W - rightExt - 4));

    /* how the picture steps aside when a mission opens on the right: it slides left, and on a
       narrower screen it also draws itself a little smaller rather than hiding behind the panel */
    var sheetW = Math.min(680, Math.round(W * 0.45)) + 56;       /* the sheet's own width in holo.css, plus its margin */
    var avail = Math.max(240, W - sheetW), comp = leftExt + rightExt;
    var sc = Math.max(0.68, Math.min(1, avail / comp));       /* never so small that the chips stop reading */
    var lft = cx - leftExt;
    S.ui.scene.style.setProperty('--scale', sc.toFixed(3));
    S.ui.scene.style.setProperty('--shift',
      Math.max(0, Math.min(lft * sc - 4, Math.round(lft * sc - (avail - comp * sc) / 2))) + 'px');

    /* the core: teeth, two turning rings, a dark middle */
    var g = sv('g', {});
    for (var i = 0; i < 28; i++) {
      var a = i * (360 / 28);
      var p1 = polar(cx, cy, R + 4, a), p2 = polar(cx, cy, R + 15, a);
      g.appendChild(sv('line', { x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], class: 'olv-w-tooth' }));
    }
    g.appendChild(sv('circle', { cx: cx, cy: cy, r: R + 2, class: 'olv-w-ring' }));
    var d1 = sv('circle', { cx: cx, cy: cy, r: R - 12, class: 'olv-w-ring is-dash' });
    var d2 = sv('circle', { cx: cx, cy: cy, r: R - 26, class: 'olv-w-ring is-turn' });
    [d1, d2].forEach(function (n) { n.style.setProperty('--ox', cx + 'px'); n.style.setProperty('--oy', cy + 'px'); });
    g.appendChild(d1); g.appendChild(d2);
    g.appendChild(sv('circle', { cx: cx, cy: cy, r: R - 40, class: 'olv-w-core' }));
    svg.appendChild(g);
    S.ui.core.style.left = cx + 'px';
    S.ui.core.style.top = cy + 'px';

    /* the arc of stages on the right */
    var a0 = 22, a1 = 158, gap = 3.4, span = (a1 - a0) / STAGES.length;
    svg.style.setProperty('--fs', Math.max(9.5, Math.min(12.5, band * 0.2)).toFixed(1));
    svg.style.setProperty('--fn', Math.max(15, Math.min(22, band * 0.34)).toFixed(1));
    S.segPoint = {};
    STAGES.forEach(function (st, i) {
      var s0 = a0 + i * span + gap / 2, s1 = a0 + (i + 1) * span - gap / 2, mid = (s0 + s1) / 2;
      var n = S.counts[st.id] || 0;
      var path = sv('path', {
        d: sector(cx, cy, r0, r1, s0, s1),
        class: 'olv-w-seg' + (st.bad ? ' is-bad' : '') + (n ? '' : ' is-empty') + (st.id === S.stage ? ' is-on' : '')
      });
      path.addEventListener('click', function () { pick(st.id); });
      svg.appendChild(path);

      var lr = r0 + band * 0.66;
      var id = 'olv-seg-' + st.id;
      /* below the middle the arc runs the other way, so the word is never upside down */
      var flip = mid > 90;
      svg.appendChild(sv('path', {
        id: id, fill: 'none',
        d: flip
          ? 'M' + polar(cx, cy, lr, s1 - 2).join(' ') + ' A' + lr + ' ' + lr + ' 0 0 0 ' + polar(cx, cy, lr, s0 + 2).join(' ')
          : 'M' + polar(cx, cy, lr, s0 + 2).join(' ') + ' A' + lr + ' ' + lr + ' 0 0 1 ' + polar(cx, cy, lr, s1 - 2).join(' ')
      }));
      var t = sv('text', { class: 'olv-w-seglabel', 'text-anchor': 'middle' });
      var tp = sv('textPath', { href: '#' + id, startOffset: '50%' });
      tp.textContent = st.label;
      t.appendChild(tp); svg.appendChild(t);

      var np = polar(cx, cy, r0 + band * 0.26, mid);
      svg.appendChild(sv('text', { x: np[0], y: np[1], class: 'olv-w-segn', 'text-anchor': 'middle', 'dominant-baseline': 'middle' })).textContent = String(n);
      S.segPoint[st.id] = { outer: polar(cx, cy, r1, mid), inner: polar(cx, cy, r0, mid), mid: mid };
    });

    /* the chip columns, measured, then wired */
    var colX = Math.round(cx - R - LG - colW), outX = Math.round(cx + r1 + RG);
    S.ui.col.style.left = colX + 'px';
    S.ui.col.style.top = cy + 'px';
    S.ui.col.style.transform = 'translateY(-50%)';
    S.ui.out.style.left = outX + 'px';
    S.ui.out.style.top = cy + 'px';
    S.ui.out.style.transform = 'translateY(-50%)';

    var sb = S.ui.scene.getBoundingClientRect();
    var busIn = Math.round(cx - R - LG * 0.42), entry = cx - R - 20;
    var arrow = sv('path', { d: 'M' + entry + ' ' + cy + ' l-11 -6 v12 z', class: 'olv-w-arrow' });
    svg.appendChild(arrow);
    S.ui.col.querySelectorAll('.olv-fb-chip').forEach(function (n) {
      var r = n.getBoundingClientRect();
      var y = Math.round(r.top - sb.top + r.height / 2), x = Math.round(r.right - sb.left);
      var p = sv('path', { d: ortho(x + 4, y, busIn, cy, entry - 2, 12), class: 'olv-w-trace is-live', 'data-for': n.dataset.id });
      svg.appendChild(p);
      svg.appendChild(sv('circle', { cx: x + 4, cy: y, r: 2.4, class: 'olv-w-dot', 'data-for': n.dataset.id }));
    });

    /* out of the core, into the stage you picked, and on to its missions */
    var seg = S.segPoint[S.stage];
    if (seg) {
      svg.appendChild(sv('path', {
        d: 'M' + (cx + R + 16) + ' ' + cy + ' L' + seg.inner[0] + ' ' + seg.inner[1],
        class: 'olv-w-trace is-out is-live'
      }));
      var busOut = Math.round(outX - 30);
      S.ui.out.querySelectorAll('.olv-fb-chip').forEach(function (n) {
        var r = n.getBoundingClientRect();
        var y = Math.round(r.top - sb.top + r.height / 2), x = Math.round(r.left - sb.left);
        var p = sv('path', { d: ortho(seg.outer[0], seg.outer[1], busOut, y, x - 4, 12), class: 'olv-w-trace is-out is-live', 'data-for': n.dataset.id });
        svg.appendChild(p);
        svg.appendChild(sv('circle', { cx: x - 4, cy: y, r: 2.4, class: 'olv-w-dot is-out', 'data-for': n.dataset.id }));
      });
    }
  }

  /* ---- one mission, opened ------------------------------------------------------------------------ */
  function act(id, action, button) {
    var mine = S;
    var body = { id: id, action: action };
    if (action === 'send_back') {
      var note = window.prompt('What should change? This note goes back to the crew.');
      if (note == null) return;
      body.note = note;
    }
    button.disabled = true;
    var was = button.textContent;
    button.textContent = 'Sending';
    SPX.post('/api/missions/action', body).then(function (r) {
      if (S !== mine) return;
      if (!r || !r.ok) { button.disabled = false; button.textContent = (r && r.error) ? 'Could not: ' + r.error : was; return; }
      load().then(function () { if (S === mine) { rebuild(); openSheet(id); } });
      if (window.NX) NX.pollAgents();
    }).catch(function () { if (S === mine) { button.disabled = false; button.textContent = was; } });
  }

  function openSheet(id) {
    if (!S) return;
    var m = (S.list || []).filter(function (x) { return x.id === id; })[0];
    if (!m) return;
    S.open = id;
    var sheet = S.ui.sheet;
    sheet.hidden = false;
    S.ui.wrap.classList.add('is-sheet');
    sheet.replaceChildren();

    var top = el('div', 'olv-fb-sheet-top');
    top.appendChild(el('span', 'olv-eyebrow', m.id + ' · ' + String(m.status).replace('_', ' ')));
    top.appendChild(el('h3', null, m.name));
    var close = el('button', 'olv-fb-sheet-close', '×'); close.type = 'button';
    close.addEventListener('click', closeSheet);
    top.appendChild(close);
    sheet.appendChild(top);

    sheet.appendChild(el('p', 'olv-fb-obj', m.objective || ''));

    var n = steps(m).length, done = doneCount(m);
    var bar = el('div', 'olv-fb-bar'); var fill = el('i'); fill.style.width = (n ? Math.round(done / n * 100) : 0) + '%'; bar.appendChild(fill);
    sheet.appendChild(bar);
    sheet.appendChild(el('span', 'olv-fb-meta', (n ? done + ' of ' + n + ' steps' : 'no steps yet')
      + (m.time_left_s != null ? ' · ' + Math.max(0, Math.round(m.time_left_s / 60)) + ' min left' : m.time_limit_min ? ' · ' + m.time_limit_min + ' min limit' : '')
      + (m.delivered_at ? ' · delivered ' + ago(m.delivered_at) : m.started_at ? ' · started ' + ago(m.started_at) : ' · launched ' + ago(m.created_at))));

    if ((m.team || []).length) {
      sheet.appendChild(el('span', 'olv-eyebrow olv-fb-h', 'The crew, and why'));
      var team = el('div', 'olv-fb-team');
      (m.team || []).forEach(function (t) {
        var row = el('div', 'olv-fb-team-row');
        row.appendChild(el('b', null, shortName(t.agent)));
        row.appendChild(el('span', null, t.why || ''));
        team.appendChild(row);
      });
      sheet.appendChild(team);
    }

    if (n) {
      sheet.appendChild(el('span', 'olv-eyebrow olv-fb-h', 'Steps'));
      var ol = el('ol', 'olv-fb-steps');
      steps(m).forEach(function (s, i) {
        var li = el('li', 'olv-fb-step is-' + s.status);
        li.appendChild(el('i', null, (s.status === 'done' || s.status === 'completed') ? '✓' : String(i + 1)));
        var c = el('div');
        c.appendChild(el('p', null, s.title));
        c.appendChild(el('small', null, shortName(s.agent) + ' · ' + s.status));
        li.appendChild(c);
        ol.appendChild(li);
      });
      sheet.appendChild(ol);
    }

    if (m.result) {
      sheet.appendChild(el('span', 'olv-eyebrow olv-fb-h', 'Result'));
      sheet.appendChild(el('pre', 'olv-fb-result', String(m.result)));
    }

    var acts = el('div', 'olv-fb-acts');
    var add = function (label, action, primary) {
      var b = el('button', 'olv-fb-act' + (primary ? ' is-primary' : ''), label); b.type = 'button';
      b.addEventListener('click', function () { act(m.id, action, b); });
      acts.appendChild(b);
    };
    if (m.status === 'awaiting_approval') add('Approve plan', 'approve', true);
    if (m.status === 'review') { add('Accept result', 'accept', true); add('Send back', 'send_back'); }
    if (m.status === 'blocked') add('Replan', 'replan', true);
    if (m.status === 'running' || m.status === 'planning') add('Stop', 'stop');
    if (m.status === 'awaiting_approval' || m.status === 'blocked') add('Cancel', 'cancel');
    if (acts.children.length) sheet.appendChild(acts);
    paintOpen();
    layout();
  }
  function closeSheet() {
    if (!S) return;
    S.open = null;
    S.ui.sheet.hidden = true;
    S.ui.wrap.classList.remove('is-sheet');
    paintOpen();
    setTimeout(layout, 480);
  }

  /* ---- data --------------------------------------------------------------------------------------- */
  function load() {
    if (!S || !window.NX) return Promise.resolve();
    var mine = S;
    return SPX.get('/api/missions').then(function (d) {
      if (S !== mine) return;
      S.missions = d.missions || [];
      S.loaded = true;
    }).catch(function () { if (S === mine) S.loaded = true; });
  }

  /* ---- open, close ---------------------------------------------------------------------------------- */
  function open() {
    if (!S) return;
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    load().then(function () { if (S) rebuild(); });
    if (window.__olvRing) __olvRing.hide();
    clearInterval(S.poll);
    S.poll = setInterval(function () { if (S && !S.ui.wrap.hidden) load().then(function () { if (S) rebuild(); }); }, 10000);
  }
  function close() {
    if (!S) return;
    clearInterval(S.poll);
    S.ui.wrap.hidden = true;
    S.ui.sheet.hidden = true;
    S.ui.wrap.classList.remove('is-sheet');
    S.open = null;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function wire() {
    S.ui.back.addEventListener('click', close);
    S.ui.launch.addEventListener('click', function () { location.hash = '#work'; });
    S.onKey = function (e) {
      if (S.ui.wrap.hidden) return;
      if (e.key === 'Escape') { if (!S.ui.sheet.hidden) closeSheet(); else close(); return; }
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var i = STAGES.map(function (s) { return s.id; }).indexOf(S.stage);
      var j = i < 0 ? 0 : (i + (e.key === 'ArrowRight' ? 1 : STAGES.length - 1)) % STAGES.length;
      S.stage = STAGES[j].id; rebuild();
    };
    document.addEventListener('keydown', S.onKey);
    if (window.ResizeObserver) {
      S.ro = new ResizeObserver(function () { layout(); });
      S.ro.observe(S.ui.scene);
    } else {
      S.onResize = function () { layout(); };
      window.addEventListener('resize', S.onResize);
    }
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), missions: [], list: [], waiting: [], inStage: [], counts: {}, stage: null, open: null };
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

  window.__olvMissions = {
    mount: mount, unmount: unmount, open: open, close: close,
    pick: function (id) { pick(id); },
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    state: function () {
      return S ? { open: !S.ui.wrap.hidden, waiting: S.waiting.length, stage: S.stage, inStage: S.inStage.length, counts: S.counts, sheet: S.open } : null;
    }
  };
})();
