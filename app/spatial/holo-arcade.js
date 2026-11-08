/* scripts/holo-game.js */
/* SCYLAX Holo, Slipstream: what the Game card opens.

   A night highway drawn on the stage, the road projected the way arcade racers did it before
   polygons: a stack of road segments, each with a curve and a height, drawn far to near, with the
   traffic and the cores standing on them. You hold an invisible steering wheel with both hands,
   tilt it to steer and pinch both hands to boost. One hand steers by where it is, a mouse steers
   by where it is, the arrow keys steer too. The car accelerates on its own. A run is ninety
   seconds and the only question is how far you get.

   Everything is vector: the sun, the skyline, the cars, so it is as sharp on a 2K monitor as on a
   laptop. Colours come from the theme (accent, ink) plus the deck's cool cyan, so the game wears
   whatever palette the dashboard wears.

   window.__olvArcade = { mount, unmount, open, close, isOpen, state, stats, debug } */
(function () {
  'use strict';

  var RUN_S = 90;
  var SEG_LEN = 200, ROAD_W = 2000, LANES = 3, DRAW_N = 220, CAM_H = 1000, FOV = 100;
  var CAM_D = 1 / Math.tan((FOV / 2) * Math.PI / 180);
  var MAX_SPEED = SEG_LEN * 60, BOOST = 1.34, CENTRI = 0.1, STEER = 2.3;   /* a curve pulls, a half-turned wheel holds it */
  var KMH = 205 / MAX_SPEED;                       /* what full throttle reads on the dial */
  var COOL = '#5fc9d9';
  var STORE = 'nx.game';
  var TRAFFIC = 44, CORES = 110;

  var S = null;

  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function $(sel, root) { return (root || document).querySelector(sel); }
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var lerp = function (a, b, k) { return a + (b - a) * k; };
  var easeIn = function (a, b, k) { return a + (b - a) * k * k; };
  var easeInOut = function (a, b, k) { return a + (b - a) * ((-Math.cos(k * Math.PI) / 2) + .5); };
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function fmtTime(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }

  /* ---- colours from the theme ------------------------------------------------------------- */
  function hexToRgb(c) {
    c = (c || '').trim();
    var m = c.match(/^#([0-9a-f]{3,8})$/i);
    if (m) { var h = m[1]; if (h.length === 3 || h.length === 4) h = h.split('').map(function (x) { return x + x; }).join(''); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
    m = c.match(/rgba?\(([^)]+)\)/);
    if (m) { var p = m[1].split(/[\s,\/]+/).map(parseFloat); return [p[0], p[1], p[2]]; }
    return null;
  }
  function paletteFrom(node) {
    var cs = getComputedStyle(node);
    var probe = el('i'); probe.style.cssText = 'position:absolute;visibility:hidden'; node.appendChild(probe);
    var read = function (v, fb) { probe.style.color = v; var c = hexToRgb(getComputedStyle(probe).color); return c || fb; };
    var accent = read(cs.getPropertyValue('--accent') || '#e8632b', [232, 99, 43]);
    var ink = read(cs.getPropertyValue('--ink') || '#191512', [25, 21, 18]);
    var fg = read(cs.getPropertyValue('--ink-foreground') || '#fbf7f2', [251, 247, 242]);
    probe.remove();
    var rgb = function (c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a == null ? 1 : a) + ')'; };
    var mix = function (a, b, k) { return [Math.round(lerp(a[0], b[0], k)), Math.round(lerp(a[1], b[1], k)), Math.round(lerp(a[2], b[2], k))]; };
    var cool = hexToRgb(COOL);
    return {
      accent: accent, ink: ink, fg: fg, cool: cool, rgb: rgb, mix: mix,
      sky0: rgb(ink), sky1: rgb(mix(ink, accent, .16)),
      ground: rgb(mix(ink, fg, .025)), groundAlt: rgb(mix(ink, fg, .04)),
      road: rgb(mix(ink, fg, .085)), roadAlt: rgb(mix(ink, fg, .07)),
      rumbleA: rgb(accent, .85), rumbleB: rgb(mix(ink, fg, .16)),
      lane: rgb(fg, .42), edge: rgb(cool, .75), grid: rgb(cool, .13), gridFar: rgb(cool, .05),
      skyline: rgb(mix(ink, fg, .05)), skylineFar: rgb(mix(ink, fg, .03)),
      car: rgb(mix(ink, fg, .18)), carTop: rgb(mix(ink, fg, .3)), carDark: rgb(mix(ink, fg, .1)),
      player: rgb(mix(ink, fg, .22)), playerTop: rgb(mix(ink, fg, .36)),
      font: cs.getPropertyValue('--font-display').trim() || 'serif', mono: cs.getPropertyValue('--font-mono').trim() || 'monospace'
    };
  }

  /* ---- the track -------------------------------------------------------------------------- */
  function buildTrack() {
    var segs = [];
    var lastY = function () { return segs.length ? segs[segs.length - 1].p2.world.y : 0; };
    function add(curve, y) {
      var n = segs.length;
      segs.push({ i: n, p1: { world: { y: lastY(), z: n * SEG_LEN }, camera: {}, screen: {} }, p2: { world: { y: y, z: (n + 1) * SEG_LEN }, camera: {}, screen: {} }, curve: curve, cars: [], cores: [], clip: 0 });
    }
    function road(enter, hold, leave, curve, y) {
      var startY = lastY(), endY = startY + (y || 0) * SEG_LEN, total = enter + hold + leave, i;
      for (i = 0; i < enter; i++) add(easeIn(0, curve, i / enter), easeInOut(startY, endY, i / total));
      for (i = 0; i < hold; i++) add(curve, easeInOut(startY, endY, (enter + i) / total));
      for (i = 0; i < leave; i++) add(easeInOut(curve, 0, i / leave), easeInOut(startY, endY, (enter + hold + i) / total));
    }
    var r = rng(41);
    road(40, 40, 40, 0, 0);
    road(50, 60, 50, 3.2, 12);
    road(40, 40, 40, 0, -6);
    road(50, 50, 50, -4, 20);
    road(30, 30, 30, 0, 0);
    road(40, 60, 40, 2.4, -30);
    road(50, 80, 50, -2.6, 24);
    road(40, 40, 40, 0, 0);
    for (var k = 0; k < 6; k++) road(30, 20, 30, k % 2 ? 4.5 : -4.5, (r() - .5) * 18);
    road(60, 90, 60, 0, 36);
    road(40, 60, 40, 5.4, -20);
    road(40, 40, 40, 0, 0);
    road(50, 70, 50, -3.4, -34);
    road(40, 50, 40, 2, 10);
    road(60, 30, 60, 0, 0);
    /* home: ease the height back to zero so the loop joins itself */
    road(40, 80, 40, 0, -lastY() / SEG_LEN);
    segs[segs.length - 1].p2.world.y = 0;
    return segs;
  }

  /* ---- world state ------------------------------------------------------------------------ */
  function newWorld() {
    var segs = buildTrack(), L = segs.length * SEG_LEN, r = rng(9);
    var cars = [], cores = [], i;
    for (i = 0; i < TRAFFIC; i++) {
      var lane = [-.66, 0, .66][Math.floor(r() * 3)];
      cars.push({ z: (r() * (segs.length - 40) + 30) * SEG_LEN, offset: lane + (r() - .5) * .14, speed: MAX_SPEED * (.34 + r() * .34), wide: r() < .28, wasAhead: true, hitT: -9 });
    }
    for (i = 0; i < CORES; i++) cores.push({ z: (r() * (segs.length - 30) + 24) * SEG_LEN, offset: [-.66, 0, .66][Math.floor(r() * 3)] * (0.8 + r() * .3), taken: false, bob: r() * 6.28 });
    cores.forEach(function (c) { segs[Math.floor(c.z / SEG_LEN) % segs.length].cores.push(c); });
    return { segs: segs, L: L, cars: cars, cores: cores };
  }

  /* ---- persistence ------------------------------------------------------------------------ */
  function loadStats() { try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { return {}; } }
  function saveStats(st) { try { localStorage.setItem(STORE, JSON.stringify(st)); } catch (e) { /* private window */ } }

  /* ---- the DOM ---------------------------------------------------------------------------- */
  function build(host) {
    var wrap = el('div', 'olv-gm'); wrap.hidden = true;
    var head = el('header', 'olv-gm-head');
    var how = el('button', 'olv-gm-how', 'How to drive'); how.type = 'button';
    var back = el('button', 'olv-gm-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(how); head.appendChild(back);
    wrap.appendChild(head);

    var canvas = el('canvas', 'olv-gm-canvas'); canvas.setAttribute('data-hands-raw', 'game'); canvas.setAttribute('aria-label', 'Slipstream, the night highway');
    wrap.appendChild(canvas);

    var hud = el('div', 'olv-gm-hud');
    hud.innerHTML =
      '<div class="olv-gm-wheel" data-gm-wheel>'
      + '<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="olv-gm-rim" cx="50" cy="50" r="42"/><circle class="olv-gm-rim-glow" cx="50" cy="50" r="42"/><path class="olv-gm-spokes" d="M50 50L50 88M50 50L14 40M50 50L86 40"/><circle class="olv-gm-hub" cx="50" cy="50" r="7"/><circle class="olv-gm-grip is-l" cx="12" cy="42" r="6"/><circle class="olv-gm-grip is-r" cx="88" cy="42" r="6"/></svg>'
      + '<small data-gm-input>hold the wheel</small></div>'
      + '<div class="olv-gm-speed"><span class="olv-eyebrow">Slipstream</span><b data-gm-speed>0</b><small>km/h</small></div>'
      + '<div class="olv-gm-stats">'
      + '<div><b data-gm-dist>0.00</b><small>km</small></div>'
      + '<div><b data-gm-time>' + fmtTime(RUN_S) + '</b><small>left</small></div>'
      + '<div><b data-gm-cores>0</b><small>cores</small></div>'
      + '<div><b data-gm-near>0</b><small>near misses</small></div>'
      + '</div>'
      + '<div class="olv-gm-msg" data-gm-msg hidden></div>';
    wrap.appendChild(hud);

    var overlay = el('div', 'olv-gm-overlay'); overlay.setAttribute('data-gm-overlay', '');
    wrap.appendChild(overlay);

    host.appendChild(wrap);
    return { wrap: wrap, head: head, how: how, back: back, canvas: canvas, hud: hud, overlay: overlay,
      wheel: $('[data-gm-wheel]', hud), input: $('[data-gm-input]', hud), speed: $('[data-gm-speed]', hud), dist: $('[data-gm-dist]', hud), time: $('[data-gm-time]', hud), cores: $('[data-gm-cores]', hud), near: $('[data-gm-near]', hud), msg: $('[data-gm-msg]', hud) };
  }

  function introHtml(st) {
    return '<div class="olv-gm-card">'
      + '<span class="olv-eyebrow">Destress</span><h2>Slipstream</h2>'
      + '<p class="olv-gm-lead">A night highway, ninety seconds, and how far you get. The car drives itself. You steer.</p>'
      + '<ul class="olv-gm-controls">'
      + '<li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 12v8M12 12L4.5 9.5M12 12l7.5-2.5"/></svg><b>Hold an invisible wheel</b><span>Both hands up, like you are holding a wheel. Tilt it to steer.</span></li>'
      + '<li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M8 3.5v9M8 12.5c-2.5 1-4 3-4 5.5 0 1.5.5 2.5 1.5 2.5h8c1.5 0 2.5-1 2.5-2.5v-6a2 2 0 0 0-4 0v2"/></svg><b>Pinch both hands to boost</b><span>Faster, and more road for the same seconds. Let go to cruise.</span></li>'
      + '<li><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg><b>No camera? No problem</b><span>One hand steers by where it is. So does the mouse. Arrow keys steer, hold the up arrow to boost.</span></li>'
      + '</ul>'
      + '<div class="olv-gm-actions"><button type="button" class="olv-gm-start" data-gm-start>Start the engine</button><span class="olv-gm-or">or grip the wheel with both hands</span></div>'
      + (st.best ? '<div class="olv-gm-best">Best run <b>' + st.best.toFixed(2) + ' km</b> · ' + (st.runs || 0) + (st.runs === 1 ? ' run' : ' runs') + '</div>' : '')
      + '</div>';
  }
  function resultsHtml(run, st, isBest) {
    return '<div class="olv-gm-card is-results">'
      + '<span class="olv-eyebrow">' + (isBest ? 'New best run' : 'Run over') + '</span><h2>' + run.dist.toFixed(2) + ' km</h2>'
      + '<div class="olv-gm-grid">'
      + '<div><b>' + Math.round(run.top) + '</b><small>top km/h</small></div>'
      + '<div><b>' + run.cores + '</b><small>cores</small></div>'
      + '<div><b>' + run.near + '</b><small>near misses</small></div>'
      + '<div><b>' + run.hits + '</b><small>bumps</small></div>'
      + '</div>'
      + '<div class="olv-gm-actions"><button type="button" class="olv-gm-start" data-gm-start>Drive again</button><span class="olv-gm-or">or grip the wheel with both hands</span></div>'
      + '<div class="olv-gm-best">Best run <b>' + st.best.toFixed(2) + ' km</b> · ' + st.runs + (st.runs === 1 ? ' run' : ' runs') + '</div>'
      + '</div>';
  }

  /* ---- the run ---------------------------------------------------------------------------- */
  function newRun() {
    return { phase: 'count', t: 0, timeLeft: RUN_S, position: 0, laps: 0, speed: 0, playerX: 0, steer: 0, steerT: 0, boost: false, dist: 0, top: 0, cores: 0, near: 0, hits: 0, hitT: -9, shake: 0, msgT: 0, skyX: 0, ended: false, countAt: 0 };
  }
  function say(text, ms) {
    if (!S) return;
    S.ui.msg.textContent = text; S.ui.msg.hidden = false; S.ui.msg.classList.remove('is-in');
    void S.ui.msg.offsetWidth; S.ui.msg.classList.add('is-in');
    clearTimeout(S.msgT); S.msgT = setTimeout(function () { if (S) S.ui.msg.hidden = true; }, ms || 900);
  }
  function showOverlay(html) { S.ui.overlay.innerHTML = html; S.ui.overlay.hidden = false; S.ui.wrap.classList.add('has-overlay'); S.grip = 0; }
  function hideOverlay() { S.ui.overlay.hidden = true; S.ui.overlay.innerHTML = ''; S.ui.wrap.classList.remove('has-overlay'); }

  function startRun() {
    if (!S) return;
    hideOverlay();
    S.world.cores.forEach(function (c) { c.taken = false; });
    S.run = newRun();
    S.run.countAt = performance.now();
    say('Hold the wheel', 1100);
  }
  function endRun() {
    var r = S.run; r.phase = 'over'; r.ended = true;
    var st = loadStats();
    var isBest = !st.best || r.dist > st.best;
    st.best = Math.max(st.best || 0, r.dist); st.runs = (st.runs || 0) + 1; st.cores = (st.cores || 0) + r.cores; st.near = (st.near || 0) + r.near; st.top = Math.max(st.top || 0, r.top); st.last = r.dist;
    saveStats(st);
    say(isBest ? 'New best run' : 'Run over', 1400);
    setTimeout(function () { if (S && S.run === r) showOverlay(resultsHtml(r, st, isBest)); }, 1500);
    document.dispatchEvent(new CustomEvent('nexora:holo-game', { detail: { dist: r.dist, best: st.best } }));
  }

  /* ---- input ------------------------------------------------------------------------------ */
  function setInputSource(src) { if (S.inputSrc !== src) { S.inputSrc = src; S.ui.wrap.setAttribute('data-input', src); } }
  function onHandsFrame(e) {
    if (!S || S.ui.wrap.hidden) return;
    var hands = e.detail.hands.filter(function (h) { return h.present; });
    var now = e.detail.now;
    S.handsT = now;
    var rect = S.ui.canvas.getBoundingClientRect();
    var input = S.input;
    if (hands.length >= 2) {
      var a = hands[0], b = hands[1], L = a.x <= b.x ? a : b, R = a.x <= b.x ? b : a;
      var ang = Math.atan2(R.y - L.y, R.x - L.x);            /* right hand lower: the wheel turns right */
      var dead = 0.04;
      var s = Math.abs(ang) < dead ? 0 : (ang - Math.sign(ang) * dead) / (Math.PI / 4.2);
      input.steer = clamp(s, -1, 1); input.boost = !!(a.pinch && b.pinch); input.hands = 2; input.grip = input.boost;
      input.gripL = { x: L.x - rect.left, y: L.y - rect.top, pinch: L.pinch }; input.gripR = { x: R.x - rect.left, y: R.y - rect.top, pinch: R.pinch };
      setInputSource('wheel');
    } else if (hands.length === 1) {
      var h = hands[0];
      input.steer = clamp((h.x - (rect.left + rect.width / 2)) / (rect.width * .26), -1, 1);
      input.boost = !!h.pinch; input.hands = 1; input.grip = false;
      input.gripL = null; input.gripR = null;
      setInputSource('hand');
    } else {
      if (input.hands) { input.steer = 0; input.boost = false; input.grip = false; input.hands = 0; input.gripL = input.gripR = null; }
    }
  }
  function wireInput() {
    var ui = S.ui, input = S.input;
    /* the mouse: where it is across the road is the wheel, the button held is the boost */
    var onMove = function (e) {
      if (!S || S.handsT > performance.now() - 400) return;
      var r = ui.canvas.getBoundingClientRect();
      input.steer = clamp((e.clientX - (r.left + r.width / 2)) / (r.width * .3), -1, 1);
      setInputSource('mouse');
    };
    ui.canvas.addEventListener('pointermove', onMove);
    ui.canvas.addEventListener('pointerdown', function (e) { if (e.pointerType === 'touch' && e.isPrimary === false) return; if (S.handsT > performance.now() - 400) return; input.boost = true; setInputSource('mouse'); try { ui.canvas.setPointerCapture(e.pointerId); } catch (err) {} });
    var up = function () { if (S && S.inputSrc === 'mouse') input.boost = false; };
    ui.canvas.addEventListener('pointerup', up); ui.canvas.addEventListener('pointercancel', up);
    ui.canvas.addEventListener('pointerleave', function () { if (S && S.inputSrc === 'mouse') { input.steer = 0; input.boost = false; } });
    ui.canvas.addEventListener('wheel', function (e) { e.preventDefault(); }, { passive: false });
    S.keys = {};
    S.onKey = function (e) {
      if (!S || ui.wrap.hidden) return;
      if (e.key === 'Escape') { close(); return; }
      var k = e.key.toLowerCase();
      var down = e.type === 'keydown';
      if (k === 'arrowleft' || k === 'a') S.keys.left = down;
      else if (k === 'arrowright' || k === 'd') S.keys.right = down;
      else if (k === 'arrowup' || k === 'w' || k === ' ') S.keys.up = down;
      else if (k === 'enter' && down && !ui.overlay.hidden) { startRun(); return; }
      else return;
      if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
      e.preventDefault();
      setInputSource('keys');
    };
    document.addEventListener('keydown', S.onKey); document.addEventListener('keyup', S.onKey);
    ui.overlay.addEventListener('click', function (e) { if (e.target.closest('[data-gm-start]')) startRun(); });
    ui.how.addEventListener('click', function () { if (!ui.overlay.hidden && S.run && S.run.phase !== 'over') return; if (S.run && S.run.phase === 'run') { S.run.phase = 'pause'; } showOverlay(introHtml(loadStats())); });
    ui.back.addEventListener('click', close);
    S.onHands = onHandsFrame;
    document.addEventListener('nexora:hands-frame', S.onHands);
    S.onVis = function () { if (S && document.hidden && S.run && S.run.phase === 'run') { S.run.phase = 'pause'; showOverlay(introHtml(loadStats())); } };
    document.addEventListener('visibilitychange', S.onVis);
  }

  /* ---- simulation ------------------------------------------------------------------------- */
  function findSeg(z) { var segs = S.world.segs; return segs[Math.floor(z / SEG_LEN) % segs.length]; }
  function overlap(x1, w1, x2, w2, pct) { var half = (pct || 1) / 2, min1 = x1 - w1 * half, max1 = x1 + w1 * half, min2 = x2 - w2 * half, max2 = x2 + w2 * half; return !(max1 < min2 || min1 > max2); }
  function tick(dt, now) {
    var run = S.run, world = S.world, input = S.input, keys = S.keys;
    /* keys are a wheel too */
    if (S.inputSrc === 'keys') {
      var kt = keys.left && !keys.right ? -1 : keys.right && !keys.left ? 1 : 0;
      input.steer += (kt - input.steer) * Math.min(1, dt * 7);
      input.boost = !!keys.up;
    }
    var steer = run ? (run.steer += (input.steer - run.steer) * Math.min(1, dt * 9)) : input.steer;
    var boosting = !!(run && input.boost && run.phase === 'run');
    /* the wheel on the HUD, live even before the first run so you can see it answer your hands */
    S.ui.wheel.style.setProperty('--turn', (steer * 42).toFixed(1) + 'deg');
    S.ui.wheel.classList.toggle('is-grip', !!input.grip);
    S.ui.wheel.classList.toggle('is-boost', boosting);
    S.ui.wheel.classList.toggle('is-one', S.inputSrc === 'hand');
    S.ui.input.textContent = S.inputSrc === 'wheel' ? (input.grip ? 'boost' : 'wheel held') : S.inputSrc === 'hand' ? (input.boost ? 'boost' : 'one hand') : S.inputSrc === 'mouse' ? 'mouse' : S.inputSrc === 'keys' ? 'keys' : 'hold the wheel';

    /* the overlay: grip the wheel for a moment to start */
    if (!S.ui.overlay.hidden) {
      if (input.grip) { S.grip = (S.grip || 0) + dt; S.ui.overlay.style.setProperty('--grip', Math.min(1, S.grip / .7)); if (S.grip >= .7) { startRun(); } }
      else { S.grip = 0; S.ui.overlay.style.setProperty('--grip', 0); }
      return;
    }
    if (!run) return;
    run.boost = boosting;
    if (run.phase === 'pause') return;
    if (run.phase === 'count') {
      var c = (now - run.countAt) / 1000;
      if (c > 1.2 && !run.c3) { run.c3 = 1; say('3', 700); }
      if (c > 2.0 && !run.c2) { run.c2 = 1; say('2', 700); }
      if (c > 2.8 && !run.c1) { run.c1 = 1; say('1', 700); }
      if (c > 3.6) { run.phase = 'run'; say('Go', 700); }
      return;
    }
    if (run.phase === 'over') { run.speed = Math.max(0, run.speed - MAX_SPEED * .6 * dt); }
    else { run.timeLeft -= dt; if (run.timeLeft <= 0) { run.timeLeft = 0; endRun(); } }

    var seg = findSeg(run.position), pct = run.speed / MAX_SPEED;
    var dx = dt * 2 * pct;
    var startPos = run.position;
    run.position += run.speed * dt;
    while (run.position >= world.L) { run.position -= world.L; run.laps++; }
    /* steering, and the curve pulling the car outward */
    run.playerX += dt * STEER * (.35 + .65 * pct) * run.steer;
    run.playerX -= dx * pct * seg.curve * CENTRI;
    /* throttle: the car drives itself; boost asks for more; the verge slows you down */
    var target = run.phase === 'over' ? 0 : MAX_SPEED * (run.boost ? BOOST : 1);
    var off = Math.abs(run.playerX) > 1;
    if (off) target = Math.min(target, MAX_SPEED * .42);
    var accel = run.speed < target ? MAX_SPEED * (run.boost ? .55 : .38) : MAX_SPEED * (off ? 1.4 : .6);
    run.speed = run.speed < target ? Math.min(target, run.speed + accel * dt) : Math.max(target, run.speed - accel * dt);
    run.playerX = clamp(run.playerX, -2.2, 2.2);
    if (run.phase === 'run') { run.dist += run.speed * KMH / 3600 * dt; run.top = Math.max(run.top, run.speed * KMH); }
    run.shake = Math.max(0, run.shake - dt * 3) + (off ? dt * 2 : 0);
    run.skyX += seg.curve * pct * dt * .6;

    /* traffic moves; bumps and near misses */
    var playerW = .32;
    world.segs.forEach(function (s) { s.cars.length = 0; });
    world.cars.forEach(function (car) {
      car.z += car.speed * dt; if (car.z >= world.L) car.z -= world.L;
      findSeg(car.z).cars.push(car);
      var rel = car.z - run.position; if (rel < -world.L / 2) rel += world.L; if (rel > world.L / 2) rel -= world.L;
      var ahead = rel > 0;
      if (car.wasAhead && !ahead && rel > -SEG_LEN * 3) {
        /* just passed it */
        if (Math.abs(car.offset - run.playerX) < .62 && now - run.hitT > 900 && run.phase === 'run') { run.near++; say('Near miss', 700); run.nearFlash = now; }
      }
      car.wasAhead = ahead;
      if (rel > 0 && rel < SEG_LEN * 1.1 && run.speed > car.speed && overlap(run.playerX, playerW, car.offset, car.wide ? .42 : .3, 1) && now - run.hitT > 800 && run.phase === 'run') {
        run.speed = car.speed * .82; run.hitT = now; run.hits++; run.shake = .9; say('Bump', 600);
        run.playerX += (run.playerX >= car.offset ? 1 : -1) * .12;
      }
    });
    /* cores on the road */
    var base = findSeg(run.position);
    for (var n = 0; n < 2; n++) {
      var s2 = world.segs[(base.i + n) % world.segs.length];
      s2.cores.forEach(function (c) {
        if (c.taken) return;
        var relz = c.z - run.position; if (relz < -world.L / 2) relz += world.L;
        if (relz > -SEG_LEN * .3 && relz < SEG_LEN * .9 && overlap(run.playerX, playerW, c.offset, .22, 1)) { c.taken = true; run.cores++; run.coreT = now; say('+1 core', 500); }
      });
    }

    /* the HUD */
    S.ui.speed.textContent = Math.round(run.speed * KMH);
    S.ui.dist.textContent = run.dist.toFixed(2);
    S.ui.time.textContent = fmtTime(run.timeLeft);
    S.ui.cores.textContent = run.cores;
    S.ui.near.textContent = run.near;
    S.ui.wrap.classList.toggle('is-boost', run.boost);
    S.ui.wrap.classList.toggle('is-hit', now - run.hitT < 260);
    S.ui.wrap.classList.toggle('is-last', run.phase === 'run' && run.timeLeft < 10);
  }

  /* ---- render ----------------------------------------------------------------------------- */
  function project(p, camX, camY, camZ, w, h) {
    p.camera.x = (p.world.x || 0) - camX; p.camera.y = p.world.y - camY; p.camera.z = p.world.z - camZ;
    p.screen.scale = CAM_D / p.camera.z;
    p.screen.x = Math.round(w / 2 + p.screen.scale * p.camera.x * w / 2);
    p.screen.y = Math.round(h / 2 - p.screen.scale * p.camera.y * h / 2);
    p.screen.w = Math.round(p.screen.scale * ROAD_W * w / 2);
  }
  function poly(ctx, x1, y1, x2, y2, x3, y3, x4, y4, fill) {
    ctx.fillStyle = fill; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4); ctx.closePath(); ctx.fill();
  }
  function drawSky(ctx, w, h, P, run, now) {
    var hy = S.horizonY;
    var g = ctx.createLinearGradient(0, 0, 0, hy);
    g.addColorStop(0, P.sky0); g.addColorStop(1, P.sky1);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, hy + 2);
    /* stars */
    ctx.fillStyle = P.rgb(P.fg, .55);
    for (var i = 0; i < S.stars.length; i++) {
      var st = S.stars[i], sx = ((st.x - run.skyX * .05) % 1 + 1) % 1 * w, sy = st.y * hy * .9;
      var tw = .35 + .65 * (.5 + .5 * Math.sin(now / 900 + st.p));
      ctx.globalAlpha = tw * st.a; ctx.fillRect(sx, sy, st.s, st.s);
    }
    ctx.globalAlpha = 1;
    /* the sun: a disc cut by the horizon's bands */
    var sr = Math.min(w, h * 1.4) * .13, sx0 = w / 2 - run.skyX * w * .12, sy0 = hy - sr * .18;
    var halo = ctx.createRadialGradient(sx0, sy0, sr * .6, sx0, sy0, sr * 3.2);
    halo.addColorStop(0, P.rgb(P.accent, .22)); halo.addColorStop(1, P.rgb(P.accent, 0));
    ctx.fillStyle = halo; ctx.fillRect(sx0 - sr * 3.2, sy0 - sr * 3.2, sr * 6.4, sr * 6.4);
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, hy); ctx.clip();
    var sg = ctx.createLinearGradient(0, sy0 - sr, 0, sy0 + sr);
    sg.addColorStop(0, P.rgb(P.mix(P.accent, P.fg, .35))); sg.addColorStop(.55, P.rgb(P.accent)); sg.addColorStop(1, P.rgb(P.mix(P.accent, P.ink, .35)));
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx0, sy0, sr, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = P.sky1;
    for (var b = 0; b < 7; b++) { var by = sy0 + sr * (0.05 + b * .135), bh = sr * (.02 + b * .012); ctx.fillRect(sx0 - sr - 2, by, sr * 2 + 4, bh); }
    ctx.restore();
    /* the skyline, twice, the far one slower */
    [{ k: .35, c: P.skylineFar, s: .55, pts: S.skyFar }, { k: .7, c: P.skyline, s: 1, pts: S.skyNear }].forEach(function (L) {
      ctx.fillStyle = L.c; ctx.beginPath(); ctx.moveTo(-10, hy + 2);
      var off = run.skyX * w * .09 * L.k;
      for (var j = 0; j < L.pts.length; j++) { var p = L.pts[j]; var px = ((p.x * 1.6 - off / w) % 1.6 + 1.6) % 1.6 * w - w * .3; ctx.lineTo(px, hy - p.h * h * .11 * L.s); ctx.lineTo(px + p.w * w * .5, hy - p.h * h * .11 * L.s); }
      ctx.lineTo(w + 10, hy + 2); ctx.closePath(); ctx.fill();
      /* lit windows */
      if (L.s === 1) { ctx.fillStyle = P.rgb(P.accent, .5); for (var q = 0; q < S.windows.length; q++) { var wv = S.windows[q]; var wx = ((wv.x * 1.6 - off / w) % 1.6 + 1.6) % 1.6 * w - w * .3; ctx.fillRect(wx, hy - wv.y * h * .11, 1.5, 1.5); } }
    });
  }
  function drawCar(ctx, x, y, cw, P, opts) {
    /* from behind: x,y is the bottom centre, cw the width at the wheels. A low wide body, a glass
       cabin, a wing, one light bar with a block at each end, and a dark diffuser under it all */
    var ch = cw * .46, top = cw * .86, cab = cw * .58, cabH = ch * .52;
    ctx.save(); ctx.translate(x, y);
    if (opts.tilt) ctx.rotate(opts.tilt);
    ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.ellipse(0, 0, cw * .6, ch * .1, 0, 0, Math.PI * 2); ctx.fill();
    if (opts.glow) { var ug = ctx.createRadialGradient(0, 0, 0, 0, 0, cw * .8); ug.addColorStop(0, P.rgb(P.cool, .5)); ug.addColorStop(1, P.rgb(P.cool, 0)); ctx.fillStyle = ug; ctx.beginPath(); ctx.ellipse(0, ch * .03, cw * .8, ch * .3, 0, 0, Math.PI * 2); ctx.fill(); }
    /* wheels */
    ctx.fillStyle = P.carDark;
    ctx.fillRect(-cw / 2, -ch * .3, cw * .13, ch * .32); ctx.fillRect(cw / 2 - cw * .13, -ch * .3, cw * .13, ch * .32);
    /* cabin, behind the body */
    var cabTop = -ch * .7 - cabH;
    var glass = ctx.createLinearGradient(0, cabTop, 0, -ch * .7);
    glass.addColorStop(0, P.rgb(P.mix(P.ink, P.fg, .3))); glass.addColorStop(.45, P.rgb(P.mix(P.ink, P.fg, .08))); glass.addColorStop(1, P.rgb(P.ink, .95));
    ctx.fillStyle = glass; ctx.beginPath();
    ctx.moveTo(-top / 2 + cw * .05, -ch * .68); ctx.lineTo(-cab / 2, cabTop + cabH * .12); ctx.quadraticCurveTo(-cab / 2 + cw * .03, cabTop, -cab / 2 + cw * .08, cabTop);
    ctx.lineTo(cab / 2 - cw * .08, cabTop); ctx.quadraticCurveTo(cab / 2 - cw * .03, cabTop, cab / 2, cabTop + cabH * .12); ctx.lineTo(top / 2 - cw * .05, -ch * .68); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = P.rgb(P.fg, .22); ctx.lineWidth = Math.max(.6, cw * .008); ctx.stroke();
    /* body */
    var body = ctx.createLinearGradient(0, -ch * .72, 0, 0);
    body.addColorStop(0, opts.player ? P.playerTop : P.carTop); body.addColorStop(.6, opts.player ? P.player : P.car); body.addColorStop(1, P.carDark);
    ctx.fillStyle = body; ctx.beginPath();
    ctx.moveTo(-cw / 2 + cw * .02, -ch * .1); ctx.lineTo(-cw / 2 + cw * .04, -ch * .5); ctx.quadraticCurveTo(-top / 2 - cw * .02, -ch * .72, -top / 2 + cw * .06, -ch * .72);
    ctx.lineTo(top / 2 - cw * .06, -ch * .72); ctx.quadraticCurveTo(top / 2 + cw * .02, -ch * .72, cw / 2 - cw * .04, -ch * .5); ctx.lineTo(cw / 2 - cw * .02, -ch * .1);
    ctx.quadraticCurveTo(cw / 2 - cw * .02, 0, cw / 2 - cw * .08, 0); ctx.lineTo(-cw / 2 + cw * .08, 0); ctx.quadraticCurveTo(-cw / 2 + cw * .02, 0, -cw / 2 + cw * .02, -ch * .1); ctx.closePath(); ctx.fill();
    /* a highlight along the shoulder line */
    ctx.strokeStyle = P.rgb(P.fg, opts.player ? .28 : .16); ctx.lineWidth = Math.max(.6, cw * .008);
    ctx.beginPath(); ctx.moveTo(-top / 2 + cw * .06, -ch * .72); ctx.lineTo(top / 2 - cw * .06, -ch * .72); ctx.stroke();
    /* the wing */
    ctx.fillStyle = P.rgb(P.mix(P.ink, P.fg, opts.player ? .34 : .22));
    ctx.fillRect(-cw * .34, -ch * .9, cw * .68, Math.max(1, ch * .055));
    ctx.fillRect(-cw * .3, -ch * .9, Math.max(1, cw * .02), ch * .18); ctx.fillRect(cw * .3 - Math.max(1, cw * .02), -ch * .9, Math.max(1, cw * .02), ch * .18);
    /* the light bar */
    var lb = opts.player ? P.rgb(P.accent, 1) : P.rgb(P.accent, .8);
    ctx.shadowColor = lb; ctx.shadowBlur = cw * (opts.player ? .24 : .12);
    ctx.fillStyle = lb;
    ctx.fillRect(-cw * .4, -ch * .46, cw * .8, Math.max(1.2, ch * .06));
    ctx.fillRect(-cw * .44, -ch * .5, cw * .07, Math.max(1.5, ch * .14)); ctx.fillRect(cw * .44 - cw * .07, -ch * .5, cw * .07, Math.max(1.5, ch * .14));
    ctx.shadowBlur = 0;
    /* the diffuser */
    ctx.fillStyle = P.rgb(P.ink, .85);
    ctx.fillRect(-cw * .36, -ch * .2, cw * .72, ch * .14);
    ctx.fillStyle = P.rgb(P.fg, .08);
    for (var f = -2; f <= 2; f++) ctx.fillRect(f * cw * .12 - cw * .01, -ch * .2, cw * .02, ch * .14);
    ctx.restore();
  }
  function drawCore(ctx, x, y, size, P, now, bob) {
    var r = size / 2, yy = y - size * .9 - Math.sin(now / 420 + bob) * size * .12;
    ctx.save(); ctx.translate(x, yy); ctx.rotate(now / 900 + bob);
    ctx.shadowColor = P.rgb(P.accent, .9); ctx.shadowBlur = size * .6;
    ctx.strokeStyle = P.rgb(P.accent, .95); ctx.lineWidth = Math.max(1, size * .09); ctx.fillStyle = P.rgb(P.accent, .28);
    ctx.beginPath(); for (var i = 0; i < 6; i++) { var a = i * Math.PI / 3; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0; ctx.fillStyle = P.rgb(P.fg, .9); ctx.beginPath(); ctx.arc(0, 0, r * .22, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function render(now) {
    var ui = S.ui, ctx = S.ctx, w = S.w, h = S.h, P = S.P, run = S.run || newRun(), world = S.world;
    if (!w || !h) return;
    var segs = world.segs, N = segs.length;
    var base = findSeg(run.position), basePct = (run.position % SEG_LEN) / SEG_LEN;
    var playerY = lerp(base.p1.world.y, base.p2.world.y, basePct);
    var camX = run.playerX * ROAD_W, camY = playerY + CAM_H;
    var maxy = h, x = 0, dx = -(base.curve * basePct), n, seg;
    /* a shake when the verge or a bump has the car */
    var shx = 0, shy = 0;
    if (run.shake > 0) { shx = (Math.random() - .5) * run.shake * 6; shy = (Math.random() - .5) * run.shake * 5; }
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.save(); ctx.translate(shx, shy);
    ctx.fillStyle = P.ground; ctx.fillRect(-10, 0, w + 20, h);
    drawSky(ctx, w, h, P, run, now);

    var lastDrawn = null;
    for (n = 0; n < DRAW_N; n++) {
      seg = segs[(base.i + n) % N];
      seg.looped = seg.i < base.i;
      seg.clip = maxy;
      project(seg.p1, camX - x, camY, run.position - (seg.looped ? world.L : 0), w, h);
      project(seg.p2, camX - x - dx, camY, run.position - (seg.looped ? world.L : 0), w, h);
      x += dx; dx += seg.curve;
      if (seg.p1.camera.z <= CAM_D || seg.p2.screen.y >= seg.p1.screen.y || seg.p2.screen.y >= maxy) continue;
      var p1 = seg.p1.screen, p2 = seg.p2.screen, alt = Math.floor(seg.i / 3) % 2 === 0;
      var r1 = p1.w / 7, r2 = p2.w / 7;
      /* ground, and the grid on it that follows the road */
      poly(ctx, -10, p2.y, w + 10, p2.y, w + 10, p1.y, -10, p1.y, alt ? P.ground : P.groundAlt);
      ctx.strokeStyle = n < 80 ? P.grid : P.gridFar; ctx.lineWidth = 1;
      if (seg.i % 2 === 0) { ctx.beginPath(); ctx.moveTo(-10, p1.y + .5); ctx.lineTo(w + 10, p1.y + .5); ctx.stroke(); }
      ctx.beginPath();
      [1.55, 2.3, 3.3, 4.8, 7].forEach(function (k) { ctx.moveTo(p1.x - p1.w * k, p1.y); ctx.lineTo(p2.x - p2.w * k, p2.y); ctx.moveTo(p1.x + p1.w * k, p1.y); ctx.lineTo(p2.x + p2.w * k, p2.y); });
      ctx.stroke();
      /* rumble, road, lanes, edges */
      poly(ctx, p1.x - p1.w - r1, p1.y, p1.x - p1.w, p1.y, p2.x - p2.w, p2.y, p2.x - p2.w - r2, p2.y, alt ? P.rumbleA : P.rumbleB);
      poly(ctx, p1.x + p1.w + r1, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x + p2.w + r2, p2.y, alt ? P.rumbleA : P.rumbleB);
      poly(ctx, p1.x - p1.w, p1.y, p1.x + p1.w, p1.y, p2.x + p2.w, p2.y, p2.x - p2.w, p2.y, alt ? P.road : P.roadAlt);
      if (alt) {
        var lw1 = p1.w * 2 / LANES, lw2 = p2.w * 2 / LANES, lx1 = p1.x - p1.w + lw1, lx2 = p2.x - p2.w + lw2, l1 = Math.max(1, p1.w * .012), l2 = Math.max(1, p2.w * .012);
        for (var li = 1; li < LANES; li++, lx1 += lw1, lx2 += lw2) poly(ctx, lx1 - l1, p1.y, lx1 + l1, p1.y, lx2 + l2, p2.y, lx2 - l2, p2.y, P.lane);
      }
      ctx.strokeStyle = P.edge; ctx.lineWidth = Math.max(1, p1.w * .008);
      ctx.beginPath(); ctx.moveTo(p1.x - p1.w, p1.y); ctx.lineTo(p2.x - p2.w, p2.y); ctx.moveTo(p1.x + p1.w, p1.y); ctx.lineTo(p2.x + p2.w, p2.y); ctx.stroke();
      /* fog into the horizon */
      var fog = n / DRAW_N; fog = fog * fog * .92;
      if (fog > .02) { ctx.globalAlpha = fog; ctx.fillStyle = P.sky1; ctx.fillRect(-10, p2.y, w + 20, p1.y - p2.y + 1); ctx.globalAlpha = 1; }
      maxy = p1.y; lastDrawn = seg;
    }
    S.horizonY += ((lastDrawn ? lastDrawn.p2.screen.y : h * .46) - S.horizonY) * .25;

    /* what stands on the road, far to near, each hidden by the hill in front of it */
    for (n = DRAW_N - 1; n > 0; n--) {
      seg = segs[(base.i + n) % N];
      if (!seg.p1.screen.scale || seg.p1.camera.z <= CAM_D) continue;
      var sc = seg.p1.screen, scale = sc.scale;
      if (seg.cores.length || seg.cars.length) {
        ctx.save(); ctx.beginPath(); ctx.rect(-10, -10, w + 20, seg.clip + 10); ctx.clip();
        seg.cores.forEach(function (c) { if (c.taken) return; var cx = sc.x + scale * c.offset * ROAD_W * w / 2; drawCore(ctx, cx, sc.y, sc.w * .11, P, now, c.bob); });
        seg.cars.forEach(function (car) {
          var pctc = (car.z % SEG_LEN) / SEG_LEN, s2 = seg.p2.screen;
          var cy = lerp(sc.y, s2.y, pctc), cxs = lerp(sc.x, s2.x, pctc), cws = lerp(sc.w, s2.w, pctc);
          var cw = cws * (car.wide ? .42 : .32) * 1.15, cx2 = cxs + (cws / ROAD_W) * car.offset * ROAD_W;
          drawCar(ctx, cx2, cy, cw, P, { player: false });
        });
        ctx.restore();
      }
    }
    /* the player */
    var pw = Math.min(w * .17, h * .3), px = w / 2 + run.playerX * w * .035, py = h - Math.max(h * .04, 22);
    drawCar(ctx, px, py, pw, P, { player: true, glow: true, tilt: run.steer * .085, brake: false });
    /* speed streaks at boost */
    if (run.boost && run.phase === 'run') {
      var sp = clamp(run.speed / MAX_SPEED - .8, 0, 1);
      ctx.strokeStyle = P.rgb(P.cool, .35 * (sp + .3)); ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (var i = 0; i < 26; i++) { var a = (i / 26) * Math.PI * 2 + now / 1300, rr = Math.max(w, h) * .62, r0 = rr * (.42 + ((now / 90 + i * 37) % 100) / 100 * .3); ctx.moveTo(w / 2 + Math.cos(a) * r0, S.horizonY + Math.sin(a) * r0); ctx.lineTo(w / 2 + Math.cos(a) * rr, S.horizonY + Math.sin(a) * rr); }
      ctx.stroke();
    }
    ctx.restore();
    /* the edges fall into the stage */
    var vg = ctx.createRadialGradient(w / 2, h * .55, Math.min(w, h) * .35, w / 2, h * .55, Math.max(w, h) * .8);
    vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.55)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    if (now - run.hitT < 220) { ctx.fillStyle = P.rgb(P.accent, .18 * (1 - (now - run.hitT) / 220)); ctx.fillRect(0, 0, w, h); }
  }

  /* ---- sizing ----------------------------------------------------------------------------- */
  function resize() {
    if (!S) return;
    var r = S.ui.canvas.getBoundingClientRect();
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (w === S.w && h === S.h && dpr === S.dpr) return;
    S.w = w; S.h = h; S.dpr = dpr;
    S.ui.canvas.width = Math.round(w * dpr); S.ui.canvas.height = Math.round(h * dpr);
    S.horizonY = h * .46;
  }
  function loop(now) {
    if (!S || S.ui.wrap.hidden) { S && (S.raf = 0); return; }
    resize();
    var dt = Math.min(.05, (now - (S.lastT || now)) / 1000); S.lastT = now;
    tick(dt, now);
    render(now);
    S.raf = requestAnimationFrame(loop);
  }

  /* ---- open / close ----------------------------------------------------------------------- */
  function open() {
    if (!S) return;
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    if (window.__olvRing) __olvRing.hide();
    S.P = paletteFrom(S.host || document.body);
    S.world = S.world || newWorld();
    S.run = null; S.lastT = 0; S.handsT = 0;
    var inp = S.input; inp.steer = 0; inp.boost = false; inp.hands = 0; inp.grip = false; inp.gripL = inp.gripR = null;
    S.inputSrc = ''; S.ui.wrap.setAttribute('data-input', '');
    resize();
    showOverlay(introHtml(loadStats()));
    if (!S.raf) S.raf = requestAnimationFrame(loop);
  }
  function close() {
    if (!S) return;
    if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
    hideOverlay();
    S.run = null;
    S.ui.wrap.hidden = true;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), w: 0, h: 0, dpr: 1, horizonY: 0, input: { steer: 0, boost: false, hands: 0, grip: false }, inputSrc: '', handsT: 0 };
    S.ctx = S.ui.canvas.getContext('2d');
    var r = rng(3);
    S.stars = []; for (var i = 0; i < 110; i++) S.stars.push({ x: r(), y: r(), s: r() < .18 ? 2 : 1, a: .55 + r() * .45, p: r() * 6.28 });
    S.skyFar = []; S.skyNear = []; S.windows = [];
    var xx = 0; while (xx < 1) { var ww = .012 + r() * .04; S.skyFar.push({ x: xx, w: ww, h: .35 + r() * .65 }); xx += ww * .5 + r() * .01; }
    xx = 0; while (xx < 1) { var w2 = .01 + r() * .035, hh = .2 + r() * .8; S.skyNear.push({ x: xx, w: w2, h: hh }); for (var q = 0; q < 6; q++) if (r() < .5) S.windows.push({ x: xx + r() * w2 * .5, y: .02 + r() * hh * .9 }); xx += w2 * .5 + r() * .008; }
    S.ro = new ResizeObserver(function () { if (S && !S.ui.wrap.hidden) resize(); });
    S.ro.observe(host);
    wireInput();
  }
  function unmount() {
    if (!S) return;
    close();
    document.removeEventListener('keydown', S.onKey); document.removeEventListener('keyup', S.onKey);
    document.removeEventListener('nexora:hands-frame', S.onHands);
    document.removeEventListener('visibilitychange', S.onVis);
    if (S.ro) S.ro.disconnect();
    S.ui.wrap.remove();
    S = null;
  }

  window.__olvArcade = {
    mount: mount, unmount: unmount, open: open, close: close,
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    stats: loadStats,
    state: function () {
      if (!S) return null;
      var r = S.run;
      return { open: !S.ui.wrap.hidden, overlay: !S.ui.overlay.hidden, input: S.inputSrc, steer: S.input.steer, boost: S.input.boost, grip: S.input.grip, gripFor: S.grip || 0, hands: S.input.hands,
        phase: r ? r.phase : null, speed: r ? Math.round(r.speed * KMH) : 0, playerX: r ? r.playerX : 0, dist: r ? r.dist : 0, timeLeft: r ? r.timeLeft : 0, cores: r ? r.cores : 0, near: r ? r.near : 0, hits: r ? r.hits : 0,
        size: [S.w, S.h, S.dpr] };
    },
    debug: function (o) { if (!S) return; if (!S.run) return; for (var k in o) S.run[k] = o[k]; },
    start: startRun
  };
})();
