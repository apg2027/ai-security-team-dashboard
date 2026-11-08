/* scripts/holo.js */
/* SCYLAX Holo (prefix olv-): the stage your hands reach into.

   SCYLAX's ring sits in the middle of a dark stage; your crew, your missions and your docs stand
   on it as glass, and your hands move them. The camera itself is never shown here: it lives in the
   small card at the bottom right of the dashboard, so nothing in this view wears a webcam. Hand tracking is Google
   MediaPipe (lib/mediapipe, self-hosted, Apache-2.0), run entirely in the browser: no frame
   ever leaves the page. The gesture engine follows the field-tuned numbers of holo-gestures and
   barehands (MIT): a pinch means the thumb and index tip touch (ratio to the palm span < .30 for
   two frames, released above .42), a tap is a pinch under 450 ms that drifted under 60 px, a throw
   takes the peak velocity of the last frames, a One Euro filter keeps the cursor wired to the
   finger, and hands keep their identity between frames so a swap never sheds a grab.

     tap the ring            the three orbs bloom, or gather
     tap an orb              its things fan out (crew · missions · docs), tap again to gather
     tap an agent            its chat bubble opens (the dock), so you can talk to it right here
     tap a mission or doc    the reader opens; tap anywhere to close it
     pinch and drag          move; let go while moving to throw
     flick off the edge      it evaporates (open its orb again to bring it back)
     two pinches on a card   stretch past 1.7× to read it; crush under .6× to dismiss it
     hold a peace sign       everything goes home
   The mouse and touch do all of it too, so the page works without a camera.

   Exposed as window.__olvBind / window.__olvUnbind for app.js. */
(function () {
  'use strict';

  var PINCH_IN = .30, PINCH_OUT = .40, PINCH_EARN = 2, AMP = 1.45;
  /* a tap is a pinch that let go within 900 ms without the hand travelling; on the ring and the
     orbs (things you tap far more than you drag) time does not matter at all, only travel */
  var FRICTION = .93, WALL = .55, TAP_MS = 900, TAP_PX = 110;
  /* with a hand, the sure way to open something is to point at it and hold still: the cursor
     fills up over DWELL_MS (two seconds) and then it opens. Pinching is only ever picking up. */
  var DWELL_MS = 2000, DWELL_PX = 28;
  var S = null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  var dist = function (a, b) { return Math.hypot(a.x - b.x, a.y - b.y); };
  function plain(text) {
    return String(text || '').replace(/```\w*\n?/g, '').replace(/^#{1,6}\s+/gm, '').replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/`([^`]+)`/g, '$1').trim();
  }
  function W() { return S ? S.stage.clientWidth : 0; }
  function H() { return S ? S.stage.clientHeight : 0; }

  /* ---- landmark → stage: mirror, cover-crop, reach amplification ----------------------------- */
  var MAP = { sx: 1, sy: 1, ox: 0, oy: 0, id: true };
  function updateMap(vw, vh) {
    var w = W(), h = H();
    if (!vw || !vh) { MAP.sx = w; MAP.sy = h; MAP.ox = 0; MAP.oy = 0; MAP.id = true; return; }
    var s = Math.max(w / vw, h / vh);
    MAP.sx = vw * s; MAP.sy = vh * s; MAP.ox = (w - MAP.sx) / 2; MAP.oy = (h - MAP.sy) / 2; MAP.id = false;
  }
  function px(p) {
    var nx = p.x, ny = p.y;
    if (!MAP.id) { nx = .5 + (nx - .5) * AMP; ny = .5 + (ny - .5) * AMP; }
    return { x: W() - (nx * MAP.sx + MAP.ox), y: ny * MAP.sy + MAP.oy };
  }

  /* ---- hand metrics -------------------------------------------------------------------------- */
  function handMetrics(lm) {
    var span = Math.max(1e-4, dist(lm[0], lm[9]));
    var curl = function (i) { return dist(lm[i], lm[0]) / span; };
    var tips = [curl(8), curl(12), curl(16), curl(20)];
    return {
      span: span, tips: tips,
      pinch: dist(lm[4], lm[8]) / span,
      open: tips.every(function (t) { return t > 1.45; }),
      fist: tips.every(function (t) { return t < 1.05; }),
      peace: tips[0] > 1.45 && tips[1] > 1.45 && tips[2] < 1.15 && tips[3] < 1.15,
      palm: { x: (lm[0].x + lm[9].x) / 2, y: (lm[0].y + lm[9].y) / 2 },
      tip: lm[8]
    };
  }
  function oneEuro(st, raw, now) {
    var f = st.oe || (st.oe = { t: now, x: raw.x, y: raw.y, dx: 0, dy: 0 });
    var dt = (now - f.t) / 1000; if (!(dt > 1 / 240)) dt = 1 / 60; if (dt > .2) dt = .2;
    f.t = now;
    var al = function (cut) { var r = 2 * Math.PI * cut * dt; return r / (r + 1); };
    var ad = al(2.5);
    f.dx += ((raw.x - f.x) / dt - f.dx) * ad;
    f.dy += ((raw.y - f.y) / dt - f.dy) * ad;
    var a = al(1.3 + .009 * Math.hypot(f.dx, f.dy));
    f.x += (raw.x - f.x) * a; f.y += (raw.y - f.y) * a;
    return { x: f.x, y: f.y };
  }
  function mkHand() { return { present: false, seen: 0, pinch: false, pinchN: 0, pinchT: 0, startPalm: null, smooth: null, trail: [], lm: null, m: null, hover: null, peaceN: 0, oe: null, cursor: null, dwellT: 0, dwellAt: null, dwellDone: null }; }

  /* hands keep their slot: each detection claims the slot whose last palm is nearest */
  function assignHands(lms) {
    var out = [null, null], cand = lms.slice(0, 2), claimed = [false, false];
    var palmPx = function (lm) { return px({ x: (lm[0].x + lm[9].x) / 2, y: (lm[0].y + lm[9].y) / 2 }); };
    var order = [0, 1].filter(function (i) { return S.hands[i].present && S.hands[i].m; }).sort(function (a, b) { return S.hands[b].seen - S.hands[a].seen; });
    order.forEach(function (i) {
      var last = px(S.hands[i].m.palm), bi = -1, bd = 1e9;
      cand.forEach(function (lm, k) { if (!lm || claimed[k]) return; var p = palmPx(lm), d = Math.hypot(p.x - last.x, p.y - last.y); if (d < bd) { bd = d; bi = k; } });
      if (bi >= 0 && bd < 260) { out[i] = cand[bi]; claimed[bi] = true; }
    });
    cand.forEach(function (lm, k) {
      if (!lm || claimed[k]) return;
      var slot = out[0] == null && !S.hands[0].present ? 0 : out[1] == null && !S.hands[1].present ? 1 : out[0] == null ? 0 : out[1] == null ? 1 : -1;
      if (slot >= 0) { out[slot] = lm; claimed[k] = true; }
    });
    return out;
  }

  /* ---- the things on the deck ---------------------------------------------------------------- */
  function thing(kind, node, x, y, extra) {
    var t = Object.assign({ kind: kind, el: el('div', 'olv-thing is-born'), x: x, y: y, vx: 0, vy: 0, s: 1, sT: 1, tx: null, ty: null, born: performance.now(), title: '' }, extra || {});
    t.el.appendChild(node);
    t.el.dataset.kind = kind;
    S.deck.appendChild(t.el);
    S.things.push(t);
    return t;
  }
  function remove(t) {
    if (t.el) t.el.remove();
    S.things = S.things.filter(function (x) { return x !== t; });
    if (S.drag.thing === t) { S.drag.thing = null; S.drag.hand = -1; }
  }
  function homeFor(kind, i, n) {
    var w = W(), h = H(), cx = w / 2, cy = h / 2 - 20;
    if (kind === 'ring') return { x: cx, y: cy };
    if (kind === 'orb') { var ang = -Math.PI / 2 + (i - (n - 1) / 2) * (Math.PI / 3.2); var R = Math.min(w, h) * .34; return { x: cx + Math.cos(ang) * R, y: cy + Math.sin(ang) * R }; }
    return { x: cx, y: cy };
  }

  function ringNode() {
    var n = el('div', 'olv-ring');
    n.appendChild(el('i', 'r1')); n.appendChild(el('i', 'r2')); n.appendChild(el('i', 'r3'));
    n.appendChild(el('b', null, 'SCYLAX'));
    n.appendChild(el('small', null, 'Tap to open'));
    return n;
  }
  function orbNode(label, count) {
    var n = el('div', 'olv-orb');
    n.appendChild(el('b', null, label));
    n.appendChild(el('small', null, count));
    return n;
  }
  function agentNode(a) {
    var n = el('div', 'olv-disc' + (a.status === 'working' || a.status === 'busy' ? ' is-working' : ''));
    var pic = NX.avatar(a);
    var art = pic ? pic.thumb : (a.portrait ? new URL('assets/thumbs/' + a.portrait + '.webp', document.baseURI).href : '');
    var quad = { RS: '0% 0%', DA: '100% 0%', CW: '0% 100%', EA: '100% 100%' };
    if (art) n.style.backgroundImage = 'url("' + art + '")';
    else if (a.code === 'default') n.style.backgroundImage = 'url("' + new URL('assets/web/presence-executive.webp', document.baseURI).href + '")';
    else if (quad[a.code]) { n.style.backgroundImage = 'url("' + new URL('assets/web/presence-specialists.webp', document.baseURI).href + '")'; n.style.backgroundSize = '200% 200%'; n.style.backgroundPosition = quad[a.code]; }
    else n.textContent = a.code;
    var name = el('span', 'olv-name'); name.appendChild(document.createTextNode(a.short || a.name)); name.appendChild(el('small', null, a.status_label || ''));
    n.appendChild(name);
    return n;
  }
  function missionNode(m) {
    var n = el('div', 'olv-glass');
    n.appendChild(el('span', 'olv-eyebrow', m.id + ' · ' + (m.status || '').replace('_', ' ')));
    n.appendChild(el('h3', null, m.name));
    n.appendChild(el('p', null, m.objective || ''));
    var steps = m.steps || [], done = steps.filter(function (s) { return s.status === 'done' || s.status === 'completed'; }).length;
    var bar = el('div', 'olv-bar'); var fill = el('i'); fill.style.width = (steps.length ? Math.round(done / steps.length * 100) : 0) + '%'; bar.appendChild(fill); n.appendChild(bar);
    n.appendChild(el('span', 'olv-pill' + (m.status === 'running' || m.status === 'awaiting_approval' || m.status === 'review' ? ' is-accent' : ''), (m.team || []).map(function (t) { return t.agent; }).join(' · ') || (m.agents || []).join(' · ') || 'no team yet'));
    return n;
  }
  function docNode(d) {
    var n = el('div', 'olv-glass');
    n.appendChild(el('span', 'olv-eyebrow', (d.agent || '—') + ' · ' + (d.words || 0) + ' words'));
    n.appendChild(el('h3', null, d.title));
    n.appendChild(el('p', null, d.excerpt || ''));
    n.appendChild(el('span', 'olv-pill', d.status || 'doc'));
    return n;
  }

  /* ---- the board: ring, orbs, their children ------------------------------------------------- */
  function spawnBoard() {
    S.things.slice().forEach(remove);
    var h0 = homeFor('ring');
    S.ring = thing('ring', ringNode(), h0.x, h0.y, { title: 'SCYLAX', fixed: true });
    S.orbs = [];
    S.bloomed = false;
    S.evaporated = {};
    paintRing();
  }
  function bloom() {
    if (S.bloomed) return;
    S.bloomed = true;
    var defs = [
      { id: 'crew', label: 'Crew', count: function () { return NX.roster().length + ' agents'; } },
      { id: 'missions', label: 'Missions', count: function () { return (S.missions || []).length + ' missions'; } },
      { id: 'docs', label: 'Docs', count: function () { return (S.docs || []).length + ' docs'; } },
      { id: 'board', label: 'Dashboard', count: function () { return 'every page, in here'; } }
    ];
    defs.forEach(function (d, i) {
      var h = homeFor('orb', i, defs.length);
      var t = thing('orb', orbNode(d.label, d.count()), S.ring.x, S.ring.y, { id: d.id, title: d.label, open: false, def: d });
      t.tx = h.x; t.ty = h.y;
      S.orbs.push(t);
    });
    $('.olv-ring small', S.ring.el).textContent = 'Tap to gather';
  }
  function gather() {
    if (!S.bloomed) return;
    S.orbs.forEach(function (o) { closeOrb(o); remove(o); });
    S.orbs = [];
    S.bloomed = false;
    var h0 = homeFor('ring'); S.ring.tx = h0.x; S.ring.ty = h0.y; S.ring.sT = 1;
    $('.olv-ring small', S.ring.el).textContent = 'Tap to open';
  }
  function childrenOf(orb) {
    if (orb.id === 'board') return [];
    if (orb.id === 'crew') return NX.roster().map(function (a) { return { key: 'a:' + a.code, node: agentNode(a), kind: 'agent', title: a.name, data: a }; });
    if (orb.id === 'missions') return (S.missions || []).slice(0, 8).map(function (m) { return { key: 'm:' + m.id, node: missionNode(m), kind: 'mission', title: m.name, data: m }; });
    return (S.docs || []).slice(0, 8).map(function (d) { return { key: 'd:' + d.id, node: docNode(d), kind: 'doc', title: d.title, data: d }; });
  }
  /* one orb open at a time: it takes the stage, the ring and the other orbs step aside */
  function arrange() {
    var w = W(), h = H(), open = S.orbs.filter(function (o) { return o.open; })[0];
    if (!open) {
      var h0 = homeFor('ring'); S.ring.tx = h0.x; S.ring.ty = h0.y; S.ring.sT = 1;
      S.orbs.forEach(function (o, i) { var hm = homeFor('orb', i, S.orbs.length); o.tx = hm.x; o.ty = hm.y; o.sT = 1; });
      return;
    }
    /* parked above the legend: the ring bottom-left, the other orbs bottom-right */
    S.ring.tx = 96; S.ring.ty = h - 156; S.ring.sT = .55;
    var k = 0;
    S.orbs.forEach(function (o) {
      if (o === open) { o.tx = w / 2; o.ty = 92; o.sT = .62; }
      else { o.tx = w - 90 - k * 100; o.ty = h - 150; o.sT = .5; k++; }
    });
  }
  function openOrb(orb) {
    if (orb.open) return;
    S.orbs.forEach(function (o) { if (o !== orb) closeOrb(o); });
    orb.open = true;
    orb.el.classList.add('is-open');
    var kids = childrenOf(orb).filter(function (k) { return !S.evaporated[k.key]; });
    var n = kids.length, w = W(), h = H();
    arrange();
    if (orb.id === 'board') { openPanel(); return; }
    kids.forEach(function (k, i) {
      var t = thing(k.kind, k.node, orb.x, orb.y, { parent: orb, title: k.title, data: k.data, key: k.key, s: .3, sT: 1 });
      if (k.kind === 'agent') {
        /* the crew in rows of eight, centred */
        var cols = Math.min(8, n), rows = Math.ceil(n / cols), row = Math.floor(i / cols), col = i % cols;
        var inRow = row === rows - 1 ? n - row * cols : cols;
        var gap = Math.min(140, (w - 200) / Math.max(1, cols - 1));
        var y0 = h / 2 - (rows - 1) * 95 + 10;
        t.tx = w / 2 - gap * (inRow - 1) / 2 + col * gap; t.ty = y0 + row * 190;
      } else {
        /* cards take a two-row shelf, so eight of them never overlap */
        var ccols = Math.ceil(n / 2), crow = i % 2, ccol = Math.floor(i / 2);
        var gapX = Math.min(340, (w - 380) / Math.max(1, ccols - 1));
        var x0 = w / 2 - gapX * (ccols - 1) / 2;
        t.tx = x0 + ccol * gapX; t.ty = h / 2 + (crow ? 165 : -125) + (ccol % 2 ? 22 : -22);
      }
      t.tx = Math.max(80, Math.min(w - 80, t.tx)); t.ty = Math.max(90, Math.min(h - 90, t.ty));
    });
  }
  function closeOrb(orb) {
    if (!orb.open) return;
    orb.open = false;
    orb.el.classList.remove('is-open');
    S.things.filter(function (t) { return t.parent === orb; }).forEach(remove);
    if (orb.id === 'board') closePanel();
    arrange();
  }

  /* ---- the dashboard itself, on glass over the video ------------------------------------------
     index.html?holo=1 in an iframe: the same pages, dark palette, no sidebar or topbar. The pills
     along the top switch tabs; the finger is handed into the frame by the Hands layer. */
  var TABS = [['home', 'Home'], ['agents', 'Agents'], ['chat', 'Comms'], ['work', 'Work'], ['schedule', 'Automations'], ['library', 'Library'], ['knowledge', 'Knowledge'], ['settings', 'Settings']];
  function openPanel() {
    if (S.panel) return;
    var panel = el('div', 'olv-panel');
    var head = el('div', 'olv-panel-head');
    var pills = el('div', 'olv-panel-tabs');
    TABS.forEach(function (t) { var b = el('button', 'olv-panel-tab' + (t[0] === 'home' ? ' is-on' : ''), t[1]); b.type = 'button'; b.dataset.tab = t[0]; pills.appendChild(b); });
    head.appendChild(pills);
    /* the same way out as every other card on the ring, in the same place, rather than a lone × */
    var close = el('button', 'olv-panel-close olv-panel-back', '\u2039 Back to the ring');
    close.type = 'button'; close.setAttribute('aria-label', 'Back to the ring');
    head.appendChild(close);
    panel.appendChild(head);
    var frame = el('iframe', 'olv-panel-frame');
    frame.src = new URL('/?holo=1#home', location.origin).href;
    frame.setAttribute('data-hands-forward', '1');
    frame.setAttribute('title', 'SCYLAX dashboard');
    panel.appendChild(frame);
    S.stage.appendChild(panel);
    S.panel = { el: panel, frame: frame };
    var boardOrb = S.orbs.filter(function (x) { return x.id === 'board'; })[0];
    if (boardOrb) boardOrb.el.style.opacity = '0';          /* the panel's pill row stands in for the orb */
    pills.addEventListener('click', function (e) {
      var b = e.target.closest('.olv-panel-tab'); if (!b) return;
      Array.prototype.forEach.call(pills.children, function (x) { x.classList.toggle('is-on', x === b); });
      try { frame.contentWindow.location.hash = '#' + b.dataset.tab; } catch (err) { frame.src = new URL('/?holo=1#' + b.dataset.tab, location.origin).href; }
    });
    close.addEventListener('click', function () {
      if (S && S.panelFromRing) { closePanel(); return; }        /* opened from the ring: go back to it */
      var o = S.orbs.filter(function (x) { return x.id === 'board'; })[0];
      if (o) closeOrb(o); else closePanel();
    });
    /* the Hands layer draws the cursor and does the clicking over the panel; Holo's own cursor rests */
    if (window.NXHands) NXHands.quiet(false);
    S.hands.forEach(function (h) { h.cursor.classList.remove('is-on'); });
    say('The dashboard is on the glass. Hold still on something to click it. Pinch and move to drag.');
  }
  /* The Dashboard card on the ring opens the same panel the old board orb did. The ring hides
     while it is up and comes back when it closes, the way every other card behaves. */
  window.__olvBoard = {
    open: function () {
      if (!S || S.panel) return;
      S.panelFromRing = true;
      S.stage.classList.add('is-fb');
      if (window.__olvRing) __olvRing.hide();
      openPanel();
    },
    close: function () { if (S && S.panel) closePanel(); },
    isOpen: function () { return !!(S && S.panel); }
  };

  function closePanel() {
    if (!S.panel) return;
    S.panel.el.remove();
    S.panel = null;
    S.orbs.forEach(function (o) { o.el.style.opacity = ''; });
    if (S.panelFromRing) {
      S.panelFromRing = false;
      S.stage.classList.remove('is-fb');
      if (window.__olvRing) __olvRing.show();
    }
    if (window.NXHands && S.camOn) NXHands.quiet(true);
  }
  /* Full screen for the board alone. The topbar's button takes the whole dashboard; this one fills
     the screen with the stage only. It used to put the STAGE element in full screen and carry the
     camera card into it, but moving a playing <video> pauses it: the camera froze and hand tracking
     died, and the hand pointer (on <body>) was not drawn at all. Now the whole page goes full screen
     and the stage is laid over everything else; the camera card and the pointer stay where they are,
     above it. Where a browser has no full screen (an iPhone), the stage still fills the window. */
  var FS = 'olv-stage-fs';
  function stageFullscreen() {
    if (!S) return;
    var root = document.documentElement, cur = document.fullscreenElement || document.webkitFullscreenElement;
    if (root.classList.contains(FS)) {
      root.classList.remove(FS);
      if (cur) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      paintStageFs();
      return;
    }
    root.classList.add(FS);
    paintStageFs();
    var go = root.requestFullscreen || root.webkitRequestFullscreen;
    if (go && !cur) { var p = go.call(root); if (p && p.catch) p.catch(function () {}); }
  }
  function paintStageFs() {
    var on = document.documentElement.classList.contains(FS);
    var b = document.querySelector('[data-olv="fullscreen"]');
    if (b) { b.textContent = on ? 'Exit full screen' : 'Full screen'; b.setAttribute('aria-pressed', String(on)); }
    if (S && S.onResize) S.onResize();
  }
  function onFullscreenChange() {
    /* Esc, or the browser's own exit, ends full screen: the stage goes back into the page */
    var cur = document.fullscreenElement || document.webkitFullscreenElement;
    if (!cur && document.documentElement.classList.contains(FS)) document.documentElement.classList.remove(FS);
    paintStageFs();
  }
  function onLeaveStage() {
    /* leaving Hand mode while it fills the screen: the page underneath must scroll again */
    if (!document.querySelector('.olv-stage') && document.documentElement.classList.contains(FS)) {
      document.documentElement.classList.remove(FS);
      var cur = document.fullscreenElement || document.webkitFullscreenElement;
      if (cur) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    }
  }
  if (!window.__olvFsBound) {
    window.__olvFsBound = true;
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    window.addEventListener('hashchange', function () { setTimeout(onLeaveStage, 50); });
  }

  function restoreAll() {
    S.evaporated = {};
    S.things.forEach(function (t) { t.vx = t.vy = 0; if (t.kind !== 'ring' && t.kind !== 'orb') t.sT = 1; });
    var open = S.orbs.filter(function (o) { return o.open; })[0];
    if (open && open.id === 'board') closeOrb(open);
    else if (open) { closeOrb(open); openOrb(open); } else arrange();
    flash(S.ring.x, S.ring.y);
    say('Everything went home');
  }

  /* ---- actions on a tap ---------------------------------------------------------------------- */
  function tap(t) {
    if (t.kind === 'ring') { flash(t.x, t.y); return; }
    if (t.kind === 'orb') { t.open ? closeOrb(t) : openOrb(t); return; }
    if (t.kind === 'agent') { flash(t.x, t.y); if (window.__nexoraAgentChat) window.__nexoraAgentChat.open(t.data.code); say('Chat with ' + t.data.name + ' is open at the bottom'); return; }
    if (t.kind === 'mission' || t.kind === 'doc') openReader(t);
  }
  function openReader(t) {
    S.reader.thing = t;
    var card = S.reader.card;
    card.replaceChildren();
    if (t.kind === 'mission') {
      var m = t.data;
      card.appendChild(el('span', 'olv-eyebrow', 'Mission ' + m.id + ' · ' + String(m.status || '').replace('_', ' ')));
      card.appendChild(el('h2', null, m.name));
      var meta = el('div', 'olv-meta');
      (m.team || []).forEach(function (x) { meta.appendChild(el('span', 'olv-pill is-accent', x.agent)); });
      card.appendChild(meta);
      var text = (m.objective || '') + '\n\n' + (m.steps || []).map(function (s) { return (s.status === 'done' || s.status === 'completed' ? '✓ ' : '· ') + s.title + ' (' + s.agent + ')'; }).join('\n') + (m.result ? '\n\n' + plain(m.result) : '');
      card.appendChild(el('pre', null, text));
      var acts = el('div', 'olv-actions');
      var go = el('button', 'olv-btn is-accent', 'Open on the Work board'); go.type = 'button'; go.addEventListener('click', function () { location.hash = '#work'; }); acts.appendChild(go);
      card.appendChild(acts);
    } else {
      var d = t.data;
      card.appendChild(el('span', 'olv-eyebrow', (d.agent || '—') + ' · ' + (d.words || 0) + ' words'));
      card.appendChild(el('h2', null, d.title));
      var pre = el('pre', null, 'Loading…'); card.appendChild(pre);
      SPX.get('/api/docs/read?id=' + encodeURIComponent(d.id)).then(function (r) { if (S && S.reader.thing === t) pre.textContent = plain((r && r.doc && r.doc.text) || (r && r.text) || 'The document could not be read.'); }).catch(function () { pre.textContent = 'The document could not be read.'; });
      var acts2 = el('div', 'olv-actions');
      var go2 = el('button', 'olv-btn is-accent', 'Open in the Library'); go2.type = 'button'; go2.addEventListener('click', function () { location.hash = '#library'; }); acts2.appendChild(go2);
      card.appendChild(acts2);
    }
    S.reader.el.hidden = false;
  }
  function closeReader() { if (S && S.reader) { S.reader.el.hidden = true; S.reader.thing = null; } }

  function flash(x, y) {
    var f = el('i', 'olv-shock');
    f.style.cssText = 'position:absolute;left:' + x + 'px;top:' + y + 'px;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;border:2px solid var(--accent);opacity:.9;pointer-events:none;transition:transform .6s ease-out,opacity .6s ease-out';
    S.fx.appendChild(f);
    requestAnimationFrame(function () { f.style.transform = 'scale(12)'; f.style.opacity = '0'; });
    setTimeout(function () { f.remove(); }, 650);
  }
  /* the coach: one line that tells you the next move, from what the tracker sees */
  function coach() {
    if (!S) return;
    var n = S.coachEl;
    if (!n) return;
    var hands = S.hands.some(function (h) { return h.present; });
    var msg;
    var pinching = S.hands.some(function (h) { return h.present && h.pinch; });
    var r = S.lastRelease;
    if (S.camOn && pinching) msg = S.drag.thing ? 'Holding the ' + S.drag.thing.kind + '. Move it, then open your fingers to drop it; open them while moving to throw it.' : 'Pinched on nothing. Open your fingers, point at a thing and hold still to open it.';
    else if (S.camOn && r && performance.now() - r.t < 3000) msg = r.dwell ? 'Opened the ' + r.on + '.' : r.tap ? 'Opened the ' + r.on + '.' : 'Dropped the ' + r.on + '.';
    else if (!S.camOn) msg = '<b>Drag the ring</b> sideways, use the wheel or the arrows to spin it. The segment in front is the one in hand.';
    else if (!hands) msg = 'Raise one hand between you and the camera, palm to the lens, fingers spread. A light on your hand helps.';
    else if (S.stage.classList.contains('is-realm')) msg = 'The circle is your hand. <b>Hold it still</b> on a card and the ring around it fills, then it opens. <b>Pinch and move</b> to spin the ring.';
    else msg = 'The ring on your fingertip is your cursor. <b>Spin the ring</b> to bring what you want to the front.';
    if (msg !== S.coachMsg) { S.coachMsg = msg; n.innerHTML = msg; }
  }
  function say(text) { if (S) { S.toast.textContent = text || ''; clearTimeout(S.toastT); S.toastT = setTimeout(function () { if (S) S.toast.textContent = ''; }, 3200); } }

  /* ---- the pinch engine (also driven by the mouse) ------------------------------------------ */
  function targetAt(p) {
    var best = null, bd = 1e9;
    if (S.panel) { var r = S.panel.el.getBoundingClientRect(), s = S.stage.getBoundingClientRect(); if (p.x > r.left - s.left && p.x < r.right - s.left && p.y > r.top - s.top && p.y < r.bottom - s.top) return null; }
    S.things.forEach(function (t) {
      var r = t.kind === 'ring' ? 80 : t.kind === 'orb' ? 70 : t.kind === 'agent' ? 56 : 150;
      var d = Math.hypot(t.x - p.x, t.y - p.y);
      if (d < r * Math.max(1, t.s) && d < bd) { bd = d; best = t; }
    });
    return best;
  }
  function beginPinch(i, cur) {
    if (!S.reader.el.hidden) { closeReader(); return; }
    var st = S.hands[i];
    var t = st.hover || targetAt(cur);
    if (t && !S.drag.thing) {
      S.drag.thing = t; S.drag.hand = i; S.drag.dx = t.x - cur.x; S.drag.dy = t.y - cur.y;
      t.tx = t.ty = null;
      t.el.classList.add('is-grab');
    }
  }
  function movePinch(i, cur) {
    var t = S.drag.thing;
    if (t && S.drag.hand === i && !t.fixed) { t.x += (cur.x + S.drag.dx - t.x) * .62; t.y += (cur.y + S.drag.dy - t.y) * .62; }
  }
  function peakVelocity(tr) {
    var best = { vx: 0, vy: 0, sp: 0 };
    for (var i = 1; i < tr.length; i++) {
      var dt = Math.max(8, tr[i].t - tr[i - 1].t);
      var vx = (tr[i].x - tr[i - 1].x) / dt * 16, vy = (tr[i].y - tr[i - 1].y) / dt * 16, sp = Math.hypot(vx, vy);
      if (sp > best.sp) best = { vx: vx, vy: vy, sp: sp };
    }
    return best;
  }
  function releasePinch(i) {
    var st = S.hands[i]; st.pinch = false;
    var t = S.drag.thing;
    if (t && S.drag.hand === i) {
      var v = peakVelocity(st.trail);
      if (v.sp > 4 && !t.fixed) { t.vx = v.vx * 1.35; t.vy = v.vy * 1.35; }
      var palmNow = st.m ? px(st.m.palm) : st.startPalm;
      var held = performance.now() - st.pinchT, moved = st.startPalm ? dist(st.startPalm, palmNow) : 0;
      var still = moved < TAP_PX;
      var quick = still && (held < TAP_MS || t.kind === 'ring' || t.kind === 'orb');
      S.lastRelease = { held: Math.round(held), moved: Math.round(moved), tap: quick, on: t.kind, t: performance.now() };
      t.el.classList.remove('is-grab');
      S.drag.thing = null; S.drag.hand = -1;
      if (quick) { t.vx = t.vy = 0; tap(t); }
    }
  }
  function twoHand() {
    var a = S.hands[0], b = S.hands[1];
    if (!(a.present && b.present && a.pinch && b.pinch)) { S.world = null; return; }
    var pa = a.smooth, pb = b.smooth, d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
    var t = S.drag.thing;
    if (!t || t.fixed) { S.world = null; return; }
    var other = S.drag.hand === 0 ? pb : pa;
    var near = Math.hypot(other.x - t.x, other.y - t.y) < 240 * Math.max(1, t.s);
    if (!S.world) { if (near) S.world = { d0: Math.max(40, d) }; return; }
    var k = Math.min(1.06, Math.max(.94, d / Math.max(40, S.world.d0)));
    t.sT = Math.min(2.3, Math.max(.5, (t.sT || 1) * k)); t.s = t.sT;
    S.world.d0 = Math.max(40, d);
    var done = function () { t.sT = t.s = 1; t.vx = t.vy = 0; t.el.classList.remove('is-grab'); S.drag.thing = null; S.drag.hand = -1; a.pinch = b.pinch = false; S.world = null; };
    if ((t.kind === 'mission' || t.kind === 'doc') && t.sT > 1.7) { done(); openReader(t); }
    else if (t.kind !== 'ring' && t.kind !== 'orb' && t.sT < .58) { done(); evaporate(t); }
  }
  function evaporate(t) {
    if (t.key) S.evaporated[t.key] = true;
    flash(t.x, t.y);
    remove(t);
  }

  /* one hand's frame: cursor, hover, pinch state, peace */
  function ingestHand(i, lm, now) {
    var st = S.hands[i];
    if (!lm) {
      if (st.present) { if (st.pinch) releasePinch(i); st.present = false; st.seen = 0; st.oe = null; st.trail = []; if (st.hover) { st.hover.el.classList.remove('is-hover'); st.hover = null; } st.cursor.classList.remove('is-on'); }
      return;
    }
    st.present = true; st.seen++; st.lm = lm;
    var m = st.m = handMetrics(lm);
    var cur = st.smooth = oneEuro(st, px(m.tip), now);
    st.trail.push({ x: cur.x, y: cur.y, t: now }); if (st.trail.length > 8) st.trail.shift();
    /* In the realm (the ring and what it opens) the Hands layer draws the one cursor and does the
       pressing, dragging and zooming through the same pointer events a mouse sends. This engine
       belongs to the old deck of orbs, which is hidden there, so it only keeps the pinch state the
       ring's glow reads and otherwise stays out of the way. */
    if (S.stage.classList.contains('is-realm')) {
      st.cursor.classList.remove('is-on', 'is-dwell', 'is-pinch');
      if (st.hover) { st.hover.el.classList.remove('is-hover'); st.hover = null; }
      if (!st.pinch && st.seen >= 3 && m.pinch < PINCH_IN) { st.pinchN++; if (st.pinchN >= PINCH_EARN) st.pinch = true; }
      else if (!st.pinch && m.pinch >= PINCH_IN) st.pinchN = 0;
      else if (st.pinch && m.pinch > PINCH_OUT) st.pinch = false;
      return;
    }
    st.cursor.classList.toggle('is-on', !S.panel);
    st.cursor.style.transform = 'translate(' + cur.x + 'px,' + cur.y + 'px)' + (st.pinch ? ' scale(.7)' : '');
    st.cursor.classList.toggle('is-pinch', st.pinch);
    var hov = st.pinch ? st.hover : targetAt(cur);
    if (hov !== st.hover) { if (st.hover) st.hover.el.classList.remove('is-hover'); st.hover = hov; if (hov) hov.el.classList.add('is-hover'); st.dwellT = now; st.dwellAt = { x: cur.x, y: cur.y }; st.dwellDone = null; }
    /* dwell: point at a thing and hold still, the cursor fills, the thing opens (camera only) */
    var dwell = 0;
    if (S.camOn && hov && !st.pinch && S.reader.el.hidden) {
      if (!st.dwellAt || dist(st.dwellAt, cur) > DWELL_PX) { st.dwellT = now; st.dwellAt = { x: cur.x, y: cur.y }; }
      if (st.dwellDone !== hov) {
        dwell = Math.min(1, (now - st.dwellT) / DWELL_MS);
        if (dwell >= 1) { st.dwellDone = hov; dwell = 0; flash(cur.x, cur.y); tap(hov); S.lastRelease = { held: DWELL_MS, moved: 0, tap: true, on: hov.kind, t: now, dwell: true }; }
      }
    } else { st.dwellT = now; st.dwellAt = { x: cur.x, y: cur.y }; }
    st.cursor.style.setProperty('--dwell', (dwell * 360).toFixed(0) + 'deg');
    st.cursor.classList.toggle('is-dwell', dwell > 0);
    if (!st.pinch && st.seen >= 3 && m.pinch < PINCH_IN) {
      st.pinchN++;
      if (st.pinchN >= PINCH_EARN) { st.pinch = true; st.pinchT = now; st.startPalm = px(m.palm); beginPinch(i, cur); }
    } else if (!st.pinch && m.pinch >= PINCH_IN) st.pinchN = 0;
    else if (st.pinch && m.pinch > PINCH_OUT) releasePinch(i);
    else if (st.pinch) movePinch(i, cur);
    if (m.peace && !st.pinch && S.reader.el.hidden) { st.peaceN++; if (st.peaceN === 8 && now - S.lastRestore > 2500) { S.lastRestore = now; restoreAll(); } }
    else st.peaceN = 0;
  }
  function ingestHands(lms, now) {
    var pair = assignHands(lms);
    ingestHand(0, pair[0], now);
    ingestHand(1, pair[1], now);
    twoHand();
    paintRing();
  }

  /* ---- physics + paint ----------------------------------------------------------------------- */
  function step() {
    if (!S) return;
    feedPointer(performance.now());
    var w = W(), h = H();
    /* in the realm the SCYLAX core sits in the middle of the ring, a little smaller */
    if (S.ring && S.stage.classList.contains('is-realm') && window.__olvRing) {
      var c = __olvRing.centre();
      if (c) { S.ring.tx = c.x; S.ring.ty = c.y; S.ring.sT = Math.max(.6, Math.min(1, c.scale * .62)); }
    }
    S.things.forEach(function (t) {
      if (t.fixed) {
        if (t.tx != null) { t.x += (t.tx - t.x) * .16; t.y += (t.ty - t.y) * .16; if (Math.hypot(t.tx - t.x, t.ty - t.y) < .5) { t.x = t.tx; t.y = t.ty; t.tx = t.ty = null; } }
        t.s += (t.sT - t.s) * .2;
        t.el.style.transform = 'translate3d(' + t.x + 'px,' + t.y + 'px,0) scale(' + t.s.toFixed(3) + ')';
        return;
      }
      var held = S.drag.thing === t;
      if (!held) {
        if (t.tx != null) { t.x += (t.tx - t.x) * .16; t.y += (t.ty - t.y) * .16; if (Math.hypot(t.tx - t.x, t.ty - t.y) < .5) { t.x = t.tx; t.y = t.ty; t.tx = t.ty = null; } }
        else {
          t.x += t.vx; t.y += t.vy; t.vx *= FRICTION; t.vy *= FRICTION;
          var m = 60 * t.s, sp = Math.hypot(t.vx, t.vy);
          var hit = t.x < m || t.x > w - m || t.y < m || t.y > h - m;
          /* a real flick into the edge evaporates a card; a slow drift just bounces */
          if (hit && t.parent && sp > 12) { evaporate(t); return; }
          if (t.x < m) { t.x = m; t.vx = Math.abs(t.vx) * WALL; } if (t.x > w - m) { t.x = w - m; t.vx = -Math.abs(t.vx) * WALL; }
          if (t.y < m) { t.y = m; t.vy = Math.abs(t.vy) * WALL; } if (t.y > h - m) { t.y = h - m; t.vy = -Math.abs(t.vy) * WALL; }
        }
      }
      t.s += (t.sT - t.s) * .2;
      t.el.style.transform = 'translate3d(' + t.x + 'px,' + t.y + 'px,0) scale(' + t.s.toFixed(3) + ')';
      if (t.el.classList.contains('is-born') && performance.now() - t.born > 600) t.el.classList.remove('is-born');
    });
    S.raf = requestAnimationFrame(step);
  }
  function paintRing() {
    if (!S || !S.ring) return;
    coach();
    var thinking = NX.roster().some(function (a) { return a.status === 'working' || a.status === 'busy'; })
      || (window.__nexoraAgentChat && window.__nexoraAgentChat.list().some(function (c) { return c.sending; }));
    var hands = S.hands.some(function (h) { return h.present; });
    S.ring.el.dataset.state = thinking ? 'thinking' : hands ? 'hands' : 'idle';
  }

  /* ---- the mouse and touch drive the same engine --------------------------------------------- */
  function pointerLm(x, y, pinched) {
    /* a synthetic hand at the pointer: index tip at the pointer, thumb touching it while pressed */
    var w = W(), h = H();
    var nx = 1 - x / w, ny = y / h;
    if (!MAP.id) { nx = .5 + (nx - .5) / AMP; ny = .5 + (ny - .5) / AMP; }
    var lm = [];
    for (var i = 0; i < 21; i++) lm.push({ x: nx, y: ny + .25 });
    lm[0] = { x: nx, y: ny + .28 }; lm[9] = { x: nx, y: ny + .12 };
    lm[8] = { x: nx, y: ny };
    lm[4] = pinched ? { x: nx + .01, y: ny + .01 } : { x: nx + .12, y: ny + .1 };
    lm[12] = { x: nx + .02, y: ny + .02 }; lm[16] = { x: nx + .04, y: ny + .06 }; lm[20] = { x: nx + .06, y: ny + .1 };
    return lm;
  }
  function wirePointer() {
    /* the pointer is fed to the engine every animation frame, like a camera would be, so the
       pinch earn and the tap timing work the same with a mouse as with a hand */
    var stage = S.stage;
    S.ptr = { x: 0, y: 0, down: false, inside: false };
    var at = function (e) { var r = stage.getBoundingClientRect(); S.ptr.x = e.clientX - r.left; S.ptr.y = e.clientY - r.top; };
    /* the page can be left with a finger still down: every one of these checks the page is here */
    stage.addEventListener('pointerdown', function (e) { if (!S) return; if (e.target.closest('.olv-top, .olv-legend, .olv-reader, .olv-gate, .olv-panel, .olv-carousel, .olv-orbit, .olv-fb, .olv-dk, .hdl, .hvt, .olv-cx, .olv-gm, .olv-pp, .olv-br, .olv-tk')) return; S.ptr.down = true; S.ptr.inside = true; at(e); try { stage.setPointerCapture(e.pointerId); } catch (err) { /* touch already captured */ } });
    stage.addEventListener('pointermove', function (e) { if (!S) return; S.ptr.inside = true; at(e); });
    var up = function (e) { if (!S) return; S.ptr.down = false; at(e); };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('pointerleave', function () { if (!S || !S.ptr.down) S.ptr.inside = false; });
  }
  function feedPointer(now) {
    if (S.camOn) return;
    if (S.ptr.inside) ingestHands([pointerLm(S.ptr.x, S.ptr.y, S.ptr.down)], now);
    else if (S.hands[0].present) ingestHands([], now);
  }

  /* ---- the camera and MediaPipe -------------------------------------------------------------- */
  function status(text, cls) { S.status.lastChild.textContent = text; S.status.className = 'olv-status' + (cls ? ' is-' + cls : ''); }
  function startCamera() {
    if (!S || S.camOn || S.camStarting) return Promise.resolve();
    S.camStarting = true;
    status('Loading hand tracking');
    var mine = S;
    return NXHands.start().then(function (ok) {
      if (S !== mine) return;
      S.camStarting = false;
      if (!ok) { status('The camera could not start; the mouse works instead', 'error'); S.gate.hidden = true; return; }
      attachHands();
    });
  }
  /* Calibration follows the camera. The first time the camera is started here, and until the pinch
     has been calibrated, Pop opens on Practice & calibrate as soon as the hands are live. Leaving it
     part-way is a choice: it is not forced on the next start, and Calibrate hands in the top bar
     opens it again any time. */
  function openCalibration() { if (S && window.__olvPop) { try { localStorage.setItem('nx.hands.calOffered', '1'); } catch (e) { /* fine */ } __olvPop.open(); __olvPop.gym(); } }
  function needsCalibration() {
    try { return !localStorage.getItem('nx.hands.cal') && !localStorage.getItem('nx.hands.calOffered'); } catch (e) { return false; }
  }
  function startThenCalibrate() {
    var first = needsCalibration();
    return startCamera().then(function () { if (first && S && S.camOn) openCalibration(); });
  }
  /* the shared tracker (scripts/hands.js) feeds Holo's own engine, mapped onto the stage */
  function attachHands() {
    if (!S || S.camOn) return;
    S.camOn = true;
    S.stage.classList.add('is-live');
    S.gate.hidden = true;
    enterRealm();
    status('Hands live · on-device · ' + (NXHands.delegate || 'GPU'), 'live');
    S.camBtn.textContent = 'Stop the camera'; S.camBtn.setAttribute('aria-pressed', 'true');
    NXHands.quiet(true);
    S.onHands = function (e) { if (!S || !S.camOn) return; updateMap(e.detail.vw, e.detail.vh); ingestHands(e.detail.lms, performance.now()); };
    document.addEventListener('nexora:hands', S.onHands);
  }
  function stopCamera() {
    if (!S) return;
    var was = S.camOn;
    S.camOn = false;
    if (S.onHands) { document.removeEventListener('nexora:hands', S.onHands); S.onHands = null; }
    NXHands.quiet(false);
    S.stage.classList.remove('is-live');
    ingestHands([], performance.now());
    updateMap(0, 0);
    status('Camera off · mouse and touch work', '');
    S.camBtn.textContent = 'Start the camera'; S.camBtn.setAttribute('aria-pressed', 'false');
    if (was && S.stopShared) NXHands.stop(true);
  }

  /* ---- data ---------------------------------------------------------------------------------- */
  function loadData() {
    if (!S) return;
    var mine = S;
    SPX.get('/api/missions').then(function (d) { if (S === mine) { S.missions = (d.missions || []).slice().sort(function (a, b) { return (b.created_at || 0) - (a.created_at || 0); }); refreshOrbs(); ringFeed(); } }).catch(function () {});
    SPX.get('/api/docs').then(function (d) { if (S === mine) { S.docs = d.docs || []; refreshOrbs(); ringFeed(); } }).catch(function () {});
    SPX.get('/api/health').then(function (d) { if (S === mine) { S.health = d; ringFeed(); } }).catch(function () {});
  }
  function ringFeed() { if (S && window.__olvRing) __olvRing.feed({ missions: S.missions, docs: S.docs, health: S.health }); }
  function enterRealm() {
    if (window.__olvRing) __olvRing.show();
    S.stage.classList.add('is-realm');
    var lbl = S && S.ring && $('.olv-ring small', S.ring.el); if (lbl) lbl.textContent = 'SCYLAX';
  }
  function refreshOrbs() {
    (S.orbs || []).forEach(function (o) { var c = $('small', o.el); if (c) c.textContent = o.def.count(); });
  }

  /* ---- bind ---------------------------------------------------------------------------------- */
  window.__olvBind = function () {
    var page = $('.olv-page');
    if (!page || page.dataset.olvBound === '1' || !window.NX) return;
    page.dataset.olvBound = '1';
    S = {
      page: page, stage: $('.olv-stage', page), deck: $('.olv-deck', page), fx: $('.olv-fx', page),
      status: $('.olv-status', page), toast: $('[data-olv-toast]', page), coachEl: $('[data-olv-coach]', page), gate: $('.olv-gate', page), camBtn: $('[data-olv="camera"]', page),
      reader: { el: $('.olv-reader', page), card: $('.olv-reader-card', page), thing: null },
      hands: [mkHand(), mkHand()], things: [], orbs: [], drag: { thing: null, hand: -1, dx: 0, dy: 0 }, world: null,
      lastRestore: 0, evaporated: {}, missions: [], docs: [], camOn: false, camStarting: false, landmarker: null, stream: null
    };
    S.stage.setAttribute('data-hands-noscroll', 'stage');   /* the stage turns left and right; it has no up and down */
    S.hands[0].cursor = $('[data-olv-cursor="0"]', page); S.hands[1].cursor = $('[data-olv-cursor="1"]', page);
    updateMap(0, 0);
    spawnBoard();
    wirePointer();
    if (window.__olvRing) __olvRing.mount($('[data-olv-carousel]', page));
    if (window.__olvOrbit) __olvOrbit.mount($('.olv-stage', page));   /* on the stage, not inside the ring: hiding the ring must not hide this */
    if (window.__olvMissions) __olvMissions.mount($('.olv-stage', page));
    if (window.__olvDocs) __olvDocs.mount($('.olv-stage', page));
    if (window.__olvArchive) __olvArchive.mount($('.olv-stage', page));
    if (window.__olvVitals) __olvVitals.mount($('.olv-stage', page));
    if (window.__olvCodex) __olvCodex.mount($('.olv-stage', page));
    if (window.__olvArcade) __olvArcade.mount($('.olv-stage', page));
    if (window.__olvPop) __olvPop.mount($('.olv-stage', page));
    if (window.__olvBreathe) __olvBreathe.mount($('.olv-stage', page));
    if (window.__olvTalk) __olvTalk.mount($('.olv-stage', page));
    loadData();
    S.raf = requestAnimationFrame(step);
    S.dataT = setInterval(function () { if (!$('.olv-page')) { window.__olvUnbind(); return; } loadData(); paintRing(); }, 8000);
    S.onResize = function () { if (!S) return; if (S.bloomed) arrange(); else { var h0 = homeFor('ring'); S.ring.tx = h0.x; S.ring.ty = h0.y; } };
    window.addEventListener('resize', S.onResize);
    S.camBtn.addEventListener('click', function () { if (S.camOn) { S.stopShared = true; stopCamera(); } else startThenCalibrate(); });
    /* follow the topbar toggle while the page is open */
    S.onHandsState = function (e) { if (!S) return; if (e.detail.active && !S.camOn) attachHands(); else if (!e.detail.active && S.camOn) { S.stopShared = false; stopCamera(); } };
    document.addEventListener('nexora:hands-state', S.onHandsState);
    $('[data-olv="start"]', page).addEventListener('click', function () { startThenCalibrate(); });
    $('[data-olv="mouse"]', page).addEventListener('click', function () { S.gate.hidden = true; status('Camera off · mouse and touch work', ''); enterRealm(); });
    /* Calibrate: from the first screen or the top bar. The camera is started if it can be, the gate
       goes, and Pop opens straight on its Practice & calibrate walk-through, which tunes the pinch
       for the whole dashboard. Without a camera it still opens, and the mouse can practise. */
    var calibrate = function () {
      if (!S || !window.__olvPop) return;
      S.gate.hidden = true; enterRealm();
      if (S.camOn) openCalibration(); else startCamera().then(openCalibration, openCalibration);
    };
    page.querySelectorAll('[data-olv="calibrate"]').forEach(function (b) { b.addEventListener('click', calibrate); });
    var calEl = $('[data-olv-cal]', page);
    if (calEl) {
      var cal = null; try { cal = JSON.parse(localStorage.getItem('nx.hands.cal') || 'null'); } catch (e) { cal = null; }
      calEl.textContent = cal && cal.pinchIn ? 'Tuned to your hand. Calibrate again any time from the top bar.'
        : 'The first time, the camera starts with a one-minute calibration: it learns your pinch and swipe, and lets you practise every gesture.';
      calEl.classList.toggle('is-on', !!(cal && cal.pinchIn));
    }
    $('[data-olv="reset"]', page).addEventListener('click', restoreAll);
    var fsBtn = $('[data-olv="fullscreen"]', page);
    if (fsBtn) {
      fsBtn.addEventListener('click', stageFullscreen);
      paintStageFs();
    }
    S.reader.el.addEventListener('click', function (e) { if (!e.target.closest('button')) closeReader(); });
    S.onKey = function (e) { if (e.key === 'Escape' && S) closeReader(); };
    document.addEventListener('keydown', S.onKey);
    SPX.onLive(function () { if (!S) return; paintRing(); var crew = S.orbs.filter(function (o) { return o.id === 'crew' && o.open; })[0]; if (crew) { /* statuses moved: repaint the discs in place */ S.things.filter(function (t) { return t.parent === crew; }).forEach(function (t) { var a = NX.byCode(t.data.code); if (a) { t.data = a; var d = $('.olv-disc', t.el); d.classList.toggle('is-working', a.status === 'working' || a.status === 'busy'); var s = $('.olv-name small', d); if (s) s.textContent = a.status_label || ''; } }); } refreshOrbs(); });
    status('Camera off · mouse and touch work', '');
    coach();
    /* hands already on (the topbar toggle, or remembered): join them at once; otherwise the gate
       asks for the click a camera needs on a page that just opened */
    if (window.NXHands && NXHands.active) attachHands(); else S.gate.hidden = false;
  };

  /* for the test harness: a read-only look at the engine */
  window.__olvPeek = function () {
    if (!S) return null;
    return { camOn: S.camOn, ptr: S.ptr, hands: S.hands.map(function (h) { return { present: h.present, seen: h.seen, pinch: h.pinch, pinchN: h.pinchN, ratio: h.m && h.m.pinch, hover: h.hover && h.hover.kind, cur: h.smooth }; }), drag: S.drag.thing && S.drag.thing.kind, things: S.things.map(function (t) { return t.kind + '@' + Math.round(t.x) + ',' + Math.round(t.y); }), size: [W(), H()] };
  };

  window.__olvUnbind = function () {
    if (!S) return;
    if (window.__olvOrbit) __olvOrbit.unmount();
    if (window.__olvMissions) __olvMissions.unmount();
    if (window.__olvDocs) __olvDocs.unmount();
    if (window.__olvArchive) __olvArchive.unmount();
    if (window.__olvVitals) __olvVitals.unmount();
    if (window.__olvCodex) __olvCodex.unmount();
    if (window.__olvArcade) __olvArcade.unmount();
    if (window.__olvPop) __olvPop.unmount();
    if (window.__olvBreathe) __olvBreathe.unmount();
    if (window.__olvTalk) __olvTalk.unmount();
    if (window.__olvRing) __olvRing.unmount();
    closePanel();
    S.stopShared = false;                              /* leaving the page keeps the hands on for the rest of the dashboard */
    stopCamera();
    document.removeEventListener('nexora:hands-state', S.onHandsState);
    if (window.SPX) SPX.offLive();
    if (S.raf) cancelAnimationFrame(S.raf);
    if (S.dataT) clearInterval(S.dataT);
    window.removeEventListener('resize', S.onResize);
    document.removeEventListener('keydown', S.onKey);
    if (S.page) delete S.page.dataset.olvBound;
    S = null;
  };
})();
