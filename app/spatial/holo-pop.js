/* SCYLAX Holo, Pop: a gym for your hands.

   Pop plays every gesture the hand layer reads, one object for each, so playing it is practising it:

     Touch          cyan bubbles pop under a fingertip
     Pinch          gold orbs only pop if you pinch on them
     Slice          violet crystals split in two when a fingertip swipes through them fast; a slow
                    touch only nudges them
     Grab & throw   green seeds are pinched, carried and let go, or flung, into the well
     Push together  magenta twins come in halves: one hand on each, bring them together. Hold only
                    one and the other slips away, so it takes both hands
     Stretch        a star is pinched with both hands, one either side, and pulled apart until it
                    bursts
     Fist, open     every pop charges the nova. Full, make a fist, hold it, open your hand: a
                    shockwave from your palm clears the stage
     Peace sign     pauses, and resumes

   A run is sixty seconds and the gestures arrive in waves, so each one is introduced before the
   next. There is no way to lose: an orb that gets away only resets the combo.

   Practice & calibrate walks through the same gestures one at a time, with what the tracker reads
   drawn live: the hand's bones, the pinch ratio against the thresholds in use, the swipe speed.
   It measures this person's open hand and closed pinch and keeps a pinch threshold for this device
   ('nx.hands.cal', read by hands.js, so the whole dashboard pinches the way this hand does), and
   their swipe speed for slicing ('nx.pop').

   Input is the hand layer's 'nexora:hands-frame' (smoothed fingertips in viewport pixels, the pinch
   flag, the hand's shapes and points). The mouse plays too: move is touch, a press is a pinch, a
   press and drag carries, a flick slices, the wheel stretches, Space is the nova, P pauses.

   Nothing here is invented telemetry: the score is the score, the best run and the calibration are
   kept on this device only.

   window.__olvPop = { mount, unmount, open, close, isOpen, state, stats, begin, end, gym } */
(function () {
  'use strict';

  var RUN_S = 60;
  var STORE = 'nx.pop';
  var HAND_CAL = 'nx.hands.cal';
  var NOVA_MAX = 14;                     /* pops to charge the nova */
  var SLICE_DEF = 1.0;                   /* a cutting swipe, in stage-shorter-sides per second */
  var TAU = Math.PI * 2;
  var S = null;

  /* new gestures arrive in waves, each one alone for a few seconds before the next */
  var WAVES = [
    { at: 0, unlock: ['tap', 'pinch'], g: ['touch', 'pinch', 'peace'] },
    { at: 9, unlock: ['slice'], g: ['slice'], title: 'Slice', line: 'Swipe fast through the violet crystals', col: 'violet' },
    { at: 19, unlock: ['grab'], g: ['grab'], title: 'Grab & throw', line: 'Close your hand on a green seed, carry or fling it into the well', col: 'green' },
    { at: 30, unlock: ['twin'], g: ['push'], title: 'Push together', line: 'One hand on each half, then bring your hands together', col: 'magenta' },
    { at: 41, unlock: ['star'], g: ['stretch'], title: 'Stretch', line: 'Grab with both hands beside the star and pull apart', col: 'white' }
  ];
  var GESTURES = [
    { id: 'touch', label: 'Touch' }, { id: 'pinch', label: 'Pinch' }, { id: 'slice', label: 'Slice' }, { id: 'grab', label: 'Grab' },
    { id: 'push', label: 'Push' }, { id: 'stretch', label: 'Stretch' }, { id: 'nova', label: 'Fist → open' }, { id: 'peace', label: 'Peace' }
  ];
  var COLK = { tap: 'cool', pinch: 'gold', slice: 'violet', grab: 'green', twin: 'magenta', star: 'white' };
  var KIND = { tap: 'touch', pinch: 'pinch', slice: 'slice', grab: 'grab', twin: 'push', star: 'stretch' };
  var BASE = { tap: 1, pinch: 3, slice: 2, grab: 5, twin: 8, star: 10 };
  
  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var dist = function (a, b) { return Math.hypot(a.x - b.x, a.y - b.y); };
  function rgba(c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + clamp(a, 0, 1).toFixed(3) + ')'; }
  function quantile(arr, q) { if (!arr.length) return 0; var b = arr.slice().sort(function (x, y) { return x - y; }); return b[clamp(Math.floor(q * (b.length - 1) + .5), 0, b.length - 1)]; }
  function segDist(px, py, s) {
    var dx = s[2] - s[0], dy = s[3] - s[1], l = dx * dx + dy * dy, k = l ? clamp(((px - s[0]) * dx + (py - s[1]) * dy) / l, 0, 1) : 0;
    return Math.hypot(px - (s[0] + dx * k), py - (s[1] + dy * k));
  }

  /* ---- what is kept on this device ------------------------------------------------------------- */
  function readStore() { try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { return {}; } }
  function writeStore(s) { try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (e) { /* private window: not remembered */ } }
  function loadStats() { var s = readStore(); return { best: +s.best || 0, plays: +s.plays || 0, pops: +s.pops || 0, slice: +s.slice || 0, gym: +s.gym || 0 }; }
  function saveStats(score, pops) {
    var s = readStore();
    s.best = Math.max(+s.best || 0, score); s.plays = (+s.plays || 0) + 1; s.pops = (+s.pops || 0) + pops;
    writeStore(s); return loadStats();
  }
  function sliceFrac() { var f = +readStore().slice; return f >= .5 && f <= 1.7 ? f : SLICE_DEF; }
  function saveSlice(f) { var s = readStore(); s.slice = f; writeStore(s); }
  function handCal() {
    if (window.NXHands && NXHands.calibration) return NXHands.calibration();
    try { var c = JSON.parse(localStorage.getItem(HAND_CAL) || 'null'); if (c && c.pinchIn) return { pinchIn: c.pinchIn, pinchOut: c.pinchOut, custom: true }; } catch (e) { /* none */ }
    return { pinchIn: .30, pinchOut: .40, custom: false };
  }

  /* ---- colours from the theme ------------------------------------------------------------------ */
  function resolveColor(root, cssColor, fallback) {
    var probe = el('i');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;color:' + fallback;
    probe.style.color = cssColor || fallback;
    (root || document.body).appendChild(probe);
    var out = getComputedStyle(probe).color || fallback;
    probe.remove();
    return out;
  }
  /* any CSS colour, oklch and color-mix included, to [r, g, b] the way the canvas paints it */
  var PX = null;
  function toRgb(css, fb) {
    try {
      PX = PX || document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      PX.clearRect(0, 0, 1, 1); PX.fillStyle = '#000'; PX.fillStyle = css; PX.fillRect(0, 0, 1, 1);
      var d = PX.getImageData(0, 0, 1, 1).data;
      return d[3] ? [d[0], d[1], d[2]] : fb;
    } catch (e) { return fb; }
  }
  function palette(host) {
    var root = host || document.body;
    var cs = getComputedStyle(root);
    var v = function (n, d) { return (cs.getPropertyValue(n) || '').trim() || d; };
    return {
      cool: toRgb(resolveColor(root, v('--cool', '#5fc9d9'), '#5fc9d9'), [95, 201, 217]),
      gold: toRgb(resolveColor(root, v('--hud-amber', '#D5B37B'), '#D5B37B'), [213, 179, 123]),
      fg: toRgb(resolveColor(root, v('--ink-foreground', '#e8eef7'), '#e8eef7'), [232, 238, 247]),
      violet: [182, 146, 255], green: [124, 232, 156], magenta: [255, 112, 196], white: [226, 240, 255], ember: [255, 148, 88], mint: [140, 255, 214],
      font: v('--font-display', 'sans-serif'), mono: v('--font-mono', 'monospace')
    };
  }

  /* ---- the DOM --------------------------------------------------------------------------------- */
  function build() {
    var wrap = el('div', 'olv-pp'); wrap.hidden = true;
    var head = el('header', 'olv-pp-head');
    var back = el('button', 'olv-gm-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(back);
    wrap.appendChild(head);
    var canvas = el('canvas', 'olv-pp-canvas');
    canvas.setAttribute('data-hands-raw', 'pop');
    canvas.setAttribute('aria-label', 'Pop, a gym for your hands');
    wrap.appendChild(canvas);
    var hud = el('div', 'olv-pp-hud');
    hud.innerHTML = '<div><small>Score</small><b data-pp-score>0</b></div><div><small>Combo</small><b data-pp-combo>x1</b></div>'
      + '<div><small>Time</small><b data-pp-time>' + RUN_S + '</b></div>'
      + '<div class="olv-pp-nova" data-pp-novabox><small>Nova</small><span class="olv-pp-novabar"><i data-pp-nova></i></span><em data-pp-novatip>Fist, then open</em></div>';
    wrap.appendChild(hud);
    var chips = el('div', 'olv-pp-chips');
    chips.setAttribute('aria-hidden', 'true');
    chips.innerHTML = GESTURES.map(function (g) { return '<span data-g="' + g.id + '"><i></i>' + g.label + '</span>'; }).join('');
    wrap.appendChild(chips);
    var gym = el('aside', 'olv-pp-gym'); gym.hidden = true;
    wrap.appendChild(gym);
    var overlay = el('div', 'olv-pp-overlay');
    wrap.appendChild(overlay);
    var chipEls = {};
    Array.prototype.forEach.call(chips.children, function (c) { chipEls[c.getAttribute('data-g')] = c; });
    return { wrap: wrap, back: back, canvas: canvas, hud: hud, overlay: overlay, chips: chips, chipEls: chipEls, gym: gym,
      score: hud.querySelector('[data-pp-score]'), combo: hud.querySelector('[data-pp-combo]'), time: hud.querySelector('[data-pp-time]'),
      nova: hud.querySelector('[data-pp-nova]'), novaBox: hud.querySelector('[data-pp-novabox]') };
  }

  var MOVES = [
    ['touch', 'Touch', 'cyan bubbles'], ['pinch', 'Pinch', 'on gold orbs'], ['slice', 'Slice', 'fast through crystals'], ['grab', 'Grab', 'close your hand on a seed'],
    ['push', 'Push', 'twin halves, one hand each'], ['stretch', 'Stretch', 'grab a star with both hands'], ['nova', 'Fist, open', 'when the nova is full'], ['peace', 'Peace sign', 'pauses']
  ];
  function swatches() {
    var cur = +readStore().skin; if (!(cur >= 0 && cur < SKINS.length)) cur = 2;
    return '<div class="olv-pp-skins" role="group" aria-label="Hand colour"><small>Hand</small>' + SKINS.map(function (c, i) {
      return '<button type="button" data-pp-skin="' + i + '" aria-label="Skin tone ' + (i + 1) + '" aria-pressed="' + (i === cur) + '" style="--s:rgb(' + c.join(',') + ')"></button>'; }).join('') + '</div>';
  }
  function calLine() {
    var c = handCal(), st = loadStats();
    if (!c.custom && !st.slice) return '<p class="olv-pp-cal">Not calibrated yet. Practice &amp; calibrate tunes the pinch and the slice to your hand.</p>';
    return '<p class="olv-pp-cal is-on"><i></i>Tuned to your hand: pinch catches at ' + c.pinchIn.toFixed(2) + (st.slice ? ', slice at ' + Math.round(st.slice * 100) + '%' : '') + '</p>';
  }
  function introHtml(stats) {
    return '<div class="olv-pp-card">'
      + '<span class="olv-eyebrow">A gym for your hands</span><h2>Pop</h2>'
      + '<p class="olv-pp-lead">Sixty seconds, eight gestures. New ones arrive as you play.</p>'
      + '<ul class="olv-pp-moves">' + MOVES.map(function (m) { return '<li><i class="g-' + m[0] + '"></i><span><b>' + m[1] + '</b> ' + m[2] + '</span></li>'; }).join('') + '</ul>'
      + '<p>Nothing to lose: an orb that floats away only resets your combo. No camera? The mouse plays too: move, click, drag, flick, scroll, and Space for the nova.</p>'
      + calLine() + swatches()
      + (stats.plays ? '<p class="olv-pp-best">Your best: <b>' + stats.best + '</b> in ' + stats.plays + (stats.plays === 1 ? ' run' : ' runs') + '</p>' : '')
      + '<div class="olv-pp-actions"><button type="button" class="olv-btn is-accent" data-pp-start>' + (stats.plays ? 'Play again' : 'Start') + '</button>'
      + '<button type="button" class="olv-btn" data-pp-gym>Practice &amp; calibrate</button></div></div>';
  }
  function overHtml(r, stats, fresh) {
    var c = r.count;
    var cell = function (n, label) { return '<div><b>' + n + '</b><small>' + label + '</small></div>'; };
    return '<div class="olv-pp-card">'
      + '<span class="olv-eyebrow">' + (fresh ? 'A new best' : 'Time') + '</span>'
      + '<h2>' + r.score + ' points</h2>'
      + '<p>' + r.pops + ' popped · best combo x' + r.bestCombo + ' · ' + r.escaped + ' got away</p>'
      + '<div class="olv-pp-tally">' + cell(c.touch, 'touched') + cell(c.pinch, 'pinched') + cell(c.slice, 'sliced') + cell(c.grab, 'in the well')
      + cell(c.push, 'pushed') + cell(c.stretch, 'stretched') + cell(r.novaN, 'novas') + '</div>'
      + '<p class="olv-pp-best">Your best: <b>' + stats.best + '</b></p>'
      + '<div class="olv-pp-actions"><button type="button" class="olv-btn is-accent" data-pp-start>Play again</button>'
      + '<button type="button" class="olv-btn" data-pp-gym>Practice &amp; calibrate</button></div></div>';
  }
  function pauseHtml() {
    return '<div class="olv-pp-card is-small"><span class="olv-eyebrow">Paused</span><h2>Take a breath</h2>'
      + '<p>Show a peace sign again, or press Resume.</p>'
      + '<div class="olv-pp-actions"><button type="button" class="olv-btn is-accent" data-pp-resume>Resume</button>'
      + '<button type="button" class="olv-btn" data-pp-quit>End the run</button></div></div>';
  }

  /* ---- a run ----------------------------------------------------------------------------------- */
  function newRun() {
    return { t: 0, score: 0, combo: 0, bestCombo: 0, pops: 0, escaped: 0, orbs: [], parts: [], shards: [], rings: [], slashes: [], pings: [], blasts: [], banners: [],
      nextAt: .4, specialAt: 1e9, specials: [], specialN: 0, wave: 0, unlocked: {}, gestures: {}, well: false, wellPulse: 0, nova: 0, novaN: 0, novaTold: false,
      count: { touch: 0, pinch: 0, slice: 0, grab: 0, push: 0, stretch: 0, nova: 0 }, over: false, gym: false };
  }
  function mult(combo) { return 1 + Math.min(4, Math.floor(combo / 5)); }          /* x1 .. x5, a step every five pops */
  function sliceV() { return (S.mode === 'gym' ? SLICE_DEF * .5 : S.sliceFrac) * S.minD; }

  function spawn(run, type, opt) {
    opt = opt || {};
    var a = S.area, U = S.U, aw = a.x1 - a.x0;
    var R = { tap: U * (.9 + Math.random() * .5), pinch: U * 1.15, slice: U * 1.15, grab: U * .85, twin: U * 1.05, star: U * .5 }[type];
    var still = !!opt.still;
    var x = opt.x != null ? opt.x : a.x0 + R + Math.random() * Math.max(1, aw - 2 * R);
    var y = opt.y != null ? opt.y : S.h + R * 1.3;
    var lvl = run.gym ? 0 : Math.min(1, run.t / RUN_S);
    var sp = S.h * (.15 + .09 * lvl) * (.85 + Math.random() * .3);
    var o = { type: type, x: x, y: y, y0: y, r: R, base: x, sway: Math.random() * TAU, still: still, rot: Math.random() * TAU, spin: (Math.random() - .5) * 1.6,
      amp: type === 'twin' || type === 'star' ? 0 : 8 + Math.random() * 22, rise: still ? 0 : -sp * { tap: 1, pinch: .95, slice: .9, grab: .62, twin: .36, star: .34 }[type], t: 0 };
    if (type === 'twin') {
      var gap = Math.min(aw * .5, U * 9);
      if (opt.x == null) x = clamp(x, a.x0 + gap / 2 + R, a.x1 - gap / 2 - R);
      o.x = o.base = o.cx = x; o.cy = y; o.gap = gap;
      o.a = { x: x - gap / 2, y: y, r: R, held: null }; o.b = { x: x + gap / 2, y: y, r: R, held: null };
    }
    if (type === 'star') { o.grow = 0; o.link = null; o.wheelAt = 0; }
    run.orbs.push(o);
    return o;
  }
  function float(o, dt) {
    o.sway += dt * 1.5;
    if (o.still) { o.x = clamp(o.base, S.area.x0 + o.r, S.area.x1 - o.r); o.y = o.y0 + Math.sin(o.sway) * 5; return; }
    o.y += o.rise * dt;
    o.x = clamp(o.base + Math.sin(o.sway) * o.amp, S.area.x0 + o.r, S.area.x1 - o.r);
  }
  function escape(run, o) {
    if (o.still || o.dead || o.y > -o.r * 1.6) return;
    o.dead = true; o.lost = true; run.escaped += 1;
    if (o.type !== 'twin' && o.type !== 'star') run.combo = 0;
  }
  function banner(run, title, line, col) { run.banners = [{ title: title, line: line, col: col, t: 0 }]; }

  /* ---- scoring and the bursts that go with it -------------------------------------------------- */
  function award(run, o, x, y, nova) {
    var pts = BASE[o.type] * mult(run.combo + 1);
    run.combo += 1; run.pops += 1; run.score += pts;
    if (run.combo > run.bestCombo) run.bestCombo = run.combo;
    run.count[KIND[o.type]] += 1;
    if (!nova && run.nova < NOVA_MAX) {
      run.nova += 1;
      if (run.nova >= NOVA_MAX && !run.novaTold && !run.gym) { run.novaTold = true; run.gestures.nova = true; banner(run, 'Nova ready', 'Make a fist in open space, hold it, then open your hand', 'ember'); }
    }
    var col = S.P[COLK[o.type]], big = o.type === 'twin' || o.type === 'star';
    run.pings.push({ x: x, y: y, text: '+' + pts, t: 0, col: col, big: big });
    burst(run, x, y, col, big ? 46 : o.type === 'pinch' || o.type === 'grab' ? 26 : 16, big ? 420 : 260);
    run.rings.push({ x: x, y: y, r0: o.r * .6, r1: o.r * (big ? 5 : 2.6), t: 0, life: big ? .8 : .45, col: col });
    if (big) { S.shake = Math.max(S.shake, 9); S.flash = Math.max(S.flash, .25); }
    o.dead = true;
  }
  function burst(run, x, y, col, n, v) {
    if (S.calm) n = Math.ceil(n / 3);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU, s = v * (.3 + Math.random() * .8);
      run.parts.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: .45 + Math.random() * .5, t: 0, col: Math.random() < .25 ? S.P.white : col, s: 1.5 + Math.random() * 2.6 });
    }
  }

  /* ---- the objects ----------------------------------------------------------------------------- */
  function hitTip(t, x, y, R) {
    if (Math.hypot(t.x - x, t.y - y) <= R) return true;
    for (var i = 0; i < t.segs.length; i++) if (segDist(x, y, t.segs[i]) <= R) return true;
    return false;
  }
  function tipById(id) { for (var i = 0; i < S.tips.length; i++) if (S.tips[i].id === id) return S.tips[i]; return null; }
  function wellAt() {
    var a = S.area, aw = a.x1 - a.x0;
    return S.mode === 'gym' ? { x: a.x0 + aw * .74, y: a.y0 + (a.y1 - a.y0) * .34, r: S.U * 1.6 } : { x: a.x0 + aw / 2, y: S.h * .26, r: S.U * 1.6 };
  }
  function inWell(run, o) { if (!run.well) return false; var w = wellAt(); return Math.hypot(o.x - w.x, o.y - w.y) < w.r * .85; }

  var UPDATE = {
    tap: function (run, o, dt) {
      float(o, dt); o.hot = false;
      S.tips.forEach(function (t) { if (!o.dead && hitTip(t, o.x, o.y, o.r + 10)) { o.hot = true; award(run, o, o.x, o.y); } });
      escape(run, o);
    },
    pinch: function (run, o, dt) {
      float(o, dt); o.hot = false;
      S.tips.forEach(function (t) {
        if (o.dead || Math.hypot(t.x - o.x, t.y - o.y) > o.r + 12) return;
        o.hot = true;
        if (t.pinch) award(run, o, o.x, o.y);
      });
      escape(run, o);
    },
    slice: function (run, o, dt) {
      float(o, dt); o.rot += o.spin * dt; o.hot = false; o.slow = Math.max(0, (o.slow || 0) - dt);
      var V = sliceV();
      S.tips.forEach(function (t) {
        if (o.dead) return;
        if (t.speed >= V) {
          for (var i = 0; i < t.segs.length; i++) if (segDist(o.x, o.y, t.segs[i]) <= o.r * .95) { slice(run, o, t.segs[i], t); return; }
        }
        var d = Math.hypot(o.x - t.x, o.y - t.y);
        if (d < o.r + 8) {                                                        /* too slow: it is only pushed aside */
          o.hot = true; o.slow = .9;
          var k = (o.r + 8 - d) / Math.max(1, d), dx = (o.x - t.x) * k, dy = (o.y - t.y) * k;
          o.base += dx; o.y += dy; o.y0 += dy;
        }
      });
      escape(run, o);
    },
    grab: function (run, o, dt) {
      o.rot += dt * 1.8; o.hot = false;
      if (o.held) {
        var t = tipById(o.held);
        if (!t || !t.grip) { release(run, o, t); return; }
        var k = Math.min(1, dt * 22);
        o.x += (t.x - o.x) * k; o.y += (t.y - o.y) * k; o.hot = true;
        if (inWell(run, o)) { if (t) t.src.holding = null; bank(run, o, false); }
        return;
      }
      if (o.thrown) {
        o.x += o.vx * dt; o.y += o.vy * dt;
        var f = Math.exp(-dt * 1.3); o.vx *= f; o.vy *= f;
        if (o.x < S.area.x0 + o.r) { o.x = S.area.x0 + o.r; o.vx = Math.abs(o.vx) * .7; }
        if (o.x > S.area.x1 - o.r) { o.x = S.area.x1 - o.r; o.vx = -Math.abs(o.vx) * .7; }
        if (o.y > S.area.y1 - o.r) { o.y = S.area.y1 - o.r; o.vy = -Math.abs(o.vy) * .6; }
        if (inWell(run, o)) { bank(run, o, Math.hypot(o.x - o.from.x, o.y - o.from.y) > wellAt().r * 3.5); return; }
        if (Math.hypot(o.vx, o.vy) < 80) { o.thrown = false; o.base = o.x; o.amp = 0; o.y0 = o.y; }
        escape(run, o);
        return;
      }
      float(o, dt);
      S.tips.forEach(function (t) {
        if (o.dead || o.held) return;
        var d = Math.hypot(t.x - o.x, t.y - o.y);
        if (d < o.r + 30) o.hot = true;
        if (t.grip && !t.src.holding && d <= o.r + 30) { o.held = t.id; t.src.holding = o; t.src.charge = 0; }
      });
      escape(run, o);
    },
    twin: function (run, o, dt, now) {
      var halves = [o.a, o.b], anyHeld = false;
      halves.forEach(function (hf) {
        if (hf.held) {
          var t = tipById(hf.held);
          if (!t || (!t.hand && !t.down)) { if (t) t.src.holding = null; hf.held = null; }
          else { var k = Math.min(1, dt * 20); hf.x += (t.x - hf.x) * k; hf.y += (t.y - hf.y) * k; anyHeld = true; return; }
        }
        S.tips.forEach(function (t) {
          if (hf.held || t.src.holding || !(t.hand || t.down)) return;
          var near = Math.hypot(t.x - hf.x, t.y - hf.y) <= hf.r + 30 || (t.palm && Math.hypot(t.palm.x - hf.x, t.palm.y - hf.y) <= hf.r + 40);
          if (near) { hf.held = t.id; t.src.holding = hf; anyHeld = true; }
        });
      });
      var ta = o.a.held && tipById(o.a.held), tb = o.b.held && tipById(o.b.held);
      if (ta && tb) o.bothAt = now;
      var both = now - (o.bothAt || -1e9) < 500;                                  /* the tracker may lose a hand as they meet */
      o.hint = Math.max(0, (o.hint || 0) - dt);
      /* one hand on one half: the other slips away. It takes both. */
      var handA = !!(ta && ta.hand), handB = !!(tb && tb.hand);
      if (handA !== handB && !both) {
        var held = ta ? o.a : o.b, free = ta ? o.b : o.a;
        var dx = free.x - held.x, dy = free.y - held.y, d = Math.max(1, Math.hypot(dx, dy)), FLEE = S.minD * .35;
        free.x = clamp(free.x + dx / d * FLEE * dt, S.area.x0 + free.r, S.area.x1 - free.r);
        free.y = clamp(free.y + dy / d * FLEE * dt * .6, S.area.y0 + free.r, S.area.y1 - free.r);
        o.hint = 1.2;
      }
      if (anyHeld) { o.cx = (o.a.x + o.b.x) / 2; o.cy = (o.a.y + o.b.y) / 2; }
      else {
        o.sway += dt * 1.5;
        if (!o.still) o.cy += o.rise * dt;
        var k2 = Math.min(1, dt * 2.5), wob = o.still ? Math.sin(o.sway) * 5 : 0;
        o.a.x += (o.cx - o.gap / 2 - o.a.x) * k2; o.a.y += (o.cy + wob - o.a.y) * k2;
        o.b.x += (o.cx + o.gap / 2 - o.b.x) * k2; o.b.y += (o.cy + wob - o.b.y) * k2;
      }
      o.x = (o.a.x + o.b.x) / 2; o.y = (o.a.y + o.b.y) / 2;
      o.near = clamp(1 - (Math.hypot(o.a.x - o.b.x, o.a.y - o.b.y) - o.r * 2) / Math.max(1, o.gap - o.r * 2), 0, 1);
      /* hands fuse them only holding both; the mouse, which has one, by dragging either */
      var canFuse = (anyHeld && both) || (ta && !ta.hand) || (tb && !tb.hand);
      if (canFuse && Math.hypot(o.a.x - o.b.x, o.a.y - o.b.y) < o.r * 2.4) {
        if (ta) ta.src.holding = null; if (tb) tb.src.holding = null;
        award(run, o, o.x, o.y);
        return;
      }
      if (!anyHeld && o.cy < -o.r * 2) { o.y = o.cy; escape(run, o); }
    },
    star: function (run, o, dt, now) {
      o.rot += dt * .5;
      var pins = S.tips.filter(function (t) { return t.hand && t.grip && (!t.src.holding || t.src.holding === o); });
      if (pins.length >= 2) {
        var A = pins[0], B = pins[1], d = Math.hypot(A.x - B.x, A.y - B.y), mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
        if (!o.link && dist(o, mid) < Math.max(o.r * 5, d * .62)) { o.link = { d0: d, A: A.id, B: B.id }; A.src.holding = o; B.src.holding = o; }
        if (o.link) {
          o.link.d0 = Math.min(o.link.d0, d);                                     /* squeeze, then spread: it counts from the closest */
          var k = Math.min(1, dt * 10); o.x += (mid.x - o.x) * k; o.y += (mid.y - o.y) * k; o.y0 = o.y; o.base = o.x;
          o.grow = clamp((d - o.link.d0) / (S.minD * .3), 0, 1);
          o.ends = [{ x: A.x, y: A.y }, { x: B.x, y: B.y }];
        }
      } else if (o.link) {
        S.tips.forEach(function (t) { if (t.src.holding === o) t.src.holding = null; });
        o.link = null; o.ends = null;
      }
      if (!o.link && now - o.wheelAt > 700) o.grow = Math.max(0, o.grow - dt * .45);
      if (o.grow >= 1) { S.tips.forEach(function (t) { if (t.src.holding === o) t.src.holding = null; }); award(run, o, o.x, o.y); return; }
      if (!o.link && o.grow < .05) float(o, dt);
      escape(run, o);
    }
  };
  function slice(run, o, s, t) {
    var dx = s[2] - s[0], dy = s[3] - s[1], l = Math.max(1, Math.hypot(dx, dy)); dx /= l; dy /= l;
    var nx = -dy, ny = dx, sp = Math.min(900, 220 + t.speed * .08), ang = Math.atan2(dy, dx);
    [1, -1].forEach(function (side) {
      run.shards.push({ x: o.x, y: o.y, vx: nx * sp * side + dx * sp * .35, vy: ny * sp * side + dy * sp * .35, rot: o.rot, vr: side * (2 + Math.random() * 3), ang: ang, side: side, r: o.r, t: 0, life: .9 });
    });
    run.slashes.push({ x: o.x, y: o.y, dx: dx, dy: dy, len: o.r * 3.4, t: 0 });
    t.src.swipeHits = (t.src.swipeHits || 0) + 1;
    award(run, o, o.x, o.y);
    if (t.src.swipeHits > 1) {                                                   /* two or more in one stroke */
      var bonus = t.src.swipeHits - 1; run.score += bonus;
      run.pings.push({ x: o.x, y: o.y - o.r, text: 'Multi-slice +' + bonus, t: -.1, col: S.P.violet });
    }
  }
  function release(run, o, t) {
    if (t) t.src.holding = null;
    o.held = null;
    if (inWell(run, o)) { bank(run, o, false); return; }
    o.from = { x: o.x, y: o.y };
    /* the speed a frame before: opening the hand moves the fingertip back out, which is not a throw */
    var vx = t ? t.pvx : 0, vy = t ? t.pvy : 0, sp = Math.hypot(vx, vy), cap = 2600;
    if (sp > cap) { vx *= cap / sp; vy *= cap / sp; sp = cap; }
    if (sp > 160) { o.thrown = true; o.vx = vx * .85; o.vy = vy * .85; }
    else { o.base = o.x; o.amp = 0; o.y0 = o.y; }
  }
  function bank(run, o, long) {
    var w = wellAt();
    run.wellPulse = 1;
    award(run, o, w.x, w.y);
    if (long) { run.score += 3; run.pings.push({ x: w.x, y: w.y - w.r, text: 'Long throw +3', t: -.15, col: S.P.green }); }
  }

  /* ---- the nova: a fist charges it, an open hand lets it go ------------------------------------ */
  function novaInput(run, dt) {
    var ready = run.nova >= NOVA_MAX;
    S.tips.forEach(function (t) {
      var s = t.src;
      if (!t.hand) return;
      if (s.holding) { s.charge = 0; s.fistT = 0; return; }
      if (t.fist) { s.fistT += dt; if (ready && s.fistT > .25) s.charge = Math.min(1, s.charge + dt / .55); }
      else {
        if (ready && s.charge >= 1) { blast(run, t.palm || t); ready = false; }
        s.charge = Math.max(0, s.charge - dt * 4); s.fistT = 0;
      }
    });
  }
  function blast(run, at) {
    if (run.nova < NOVA_MAX) return;
    run.nova = 0; run.novaN += 1; run.count.nova += 1;
    run.blasts.push({ x: at.x, y: at.y, r: 0 });
    burst(run, at.x, at.y, S.P.ember, 60, 620);
    S.shake = 16; S.flash = .55;
  }

  /* ---- the world, shared by a run and the gym -------------------------------------------------- */
  function world(run, dt, now) {
    S.tips.forEach(function (t) {
      var h = t.src.holding;
      if (h && (h.dead || (h.type === 'grab' && !h.held))) t.src.holding = null;
    });
    S.tips.forEach(function (t) { if (t.speed < sliceV() * .6) t.src.swipeHits = 0; });
    novaInput(run, dt);
    run.orbs.forEach(function (o) { if (!o.dead) { o.t += dt; UPDATE[o.type](run, o, dt, now); } });
    var maxD = Math.hypot(S.w, S.h);
    run.blasts.forEach(function (b) {
      b.r += dt * maxD * 1.25;
      run.orbs.forEach(function (o) {
        if (o.dead || Math.hypot(o.x - b.x, o.y - b.y) > b.r) return;
        if (o.type === 'grab' && o.held) { var t = tipById(o.held); if (t) t.src.holding = null; }
        S.tips.forEach(function (t) { if (t.src.holding === o || t.src.holding === o.a || t.src.holding === o.b) t.src.holding = null; });
        award(run, o, o.x, o.y, true);
      });
    });
    run.blasts = run.blasts.filter(function (b) { return b.r < maxD; });
    run.orbs = run.orbs.filter(function (o) { return !o.dead; });
    fx(run, dt);
  }
  function fx(run, dt) {
    var drag = Math.exp(-dt * 2.4);
    run.parts.forEach(function (p) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= drag; p.vy *= drag; p.vy += 40 * dt; });
    run.parts = run.parts.filter(function (p) { return p.t < p.life; });
    run.shards.forEach(function (p) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; p.rot += p.vr * dt; });
    run.shards = run.shards.filter(function (p) { return p.t < p.life; });
    [run.rings, run.slashes, run.pings, run.banners].forEach(function (list) { list.forEach(function (g) { g.t += dt; }); });
    run.rings = run.rings.filter(function (g) { return g.t < g.life; });
    run.slashes = run.slashes.filter(function (g) { return g.t < .3; });
    run.pings = run.pings.filter(function (g) { return g.t < .9; });
    run.banners = run.banners.filter(function (g) { return g.t < 3.4; });
    run.wellPulse = Math.max(0, run.wellPulse - dt * 1.6);
    S.shake *= Math.exp(-dt * 9); S.flash = Math.max(0, S.flash - dt * 1.8);
  }

  /* ---- the play mode --------------------------------------------------------------------------- */
  function unlockWave(run, wv) {
    wv.unlock.forEach(function (ty) { run.unlocked[ty] = true; });
    wv.g.forEach(function (g) { run.gestures[g] = true; });
    if (wv.title) banner(run, wv.title, wv.line, wv.col);
    wv.unlock.forEach(function (ty) {
      if (ty === 'grab') run.well = true;
      if (ty === 'twin' || ty === 'star') { run.specials.push(ty); run.specialAt = Math.min(run.specialAt, run.t + .9); }
      else if (wv.title) spawn(run, ty);                                          /* one to try straight away */
    });
  }
  function playStep(dt, now) {
    var run = S.run;
    run.t += dt;
    if (run.t >= RUN_S) { finish(); return; }
    while (run.wave < WAVES.length && run.t >= WAVES[run.wave].at) unlockWave(run, WAVES[run.wave++]);
    var rate = .95 - Math.min(.42, run.t / RUN_S * .42);                         /* a new orb every ~0.9s, down to ~0.5s */
    run.nextAt -= dt;
    if (run.nextAt <= 0) {
      var pool = [['tap', 5], ['pinch', 2]];
      if (run.unlocked.slice) pool.push(['slice', 3]);
      if (run.unlocked.grab && run.orbs.filter(function (o) { return o.type === 'grab'; }).length < 2) pool.push(['grab', 1.5]);
      var sum = pool.reduce(function (s, p) { return s + p[1]; }, 0), r = Math.random() * sum, pick = pool[0][0];
      for (var i = 0; i < pool.length; i++) { r -= pool[i][1]; if (r <= 0) { pick = pool[i][0]; break; } }
      spawn(run, pick);
      run.nextAt = rate * (.75 + Math.random() * .5);
    }
    var specialAlive = run.orbs.some(function (o) { return o.type === 'twin' || o.type === 'star'; });
    if (specialAlive) run.specialAt = Math.max(run.specialAt, run.t + 2.5);
    else if (run.specials.length && run.t >= run.specialAt && run.t < RUN_S - 4) {
      spawn(run, run.specials[run.specialN++ % run.specials.length]);
      run.specialAt = run.t + 6;
    }
    world(run, dt, now);
  }
  function finish() {
    var run = S.run; if (!run || run.over) return;
    run.over = true;
    S.tips.forEach(function (t) { t.src.holding = null; });
    var before = loadStats().best;
    var stats = saveStats(run.score, run.pops);
    S.ui.overlay.innerHTML = overHtml(run, stats, run.score > before && run.score > 0);
    S.ui.overlay.hidden = false;
    S.ui.hud.classList.remove('is-live');
    S.final = run;
    document.dispatchEvent(new CustomEvent('nexora:holo-pop', { detail: { score: run.score, pops: run.pops, bestCombo: run.bestCombo, count: run.count } }));
  }
  function setPaused(on) {
    if (!S || S.mode !== 'play' || !S.run || S.run.over) return;
    S.paused = !!on;
    S.ui.overlay.innerHTML = on ? pauseHtml() : '';
    S.ui.overlay.hidden = !on;
    S.ui.hud.classList.toggle('is-live', !on);
    S.last = performance.now();
  }

  /* ---- Practice & calibrate -------------------------------------------------------------------- */
  function meter(label, key) { return '<div class="olv-pp-meter" data-m="' + key + '"><small>' + label + ' <em></em></small><span><i></i><b class="mk-a"></b><b class="mk-b"></b></span></div>'; }
  function lamp(label, key) { return '<span class="olv-pp-lamp" data-l="' + key + '"><i></i>' + label + '</span>'; }
  function counter(n) { return '<div class="olv-pp-count"><b data-c>0</b><span> / ' + n + '</span></div>'; }
  var CAM_NOTE = 'No hand in view. Turn the camera on (Hands) to practise this one, or skip it.';

  var GYM = [
    { id: 'see', title: 'Show your hands', cam: true,
      how: 'Hold both hands up, fingers spread, about an arm\'s length from the camera. What the tracker sees is drawn on the stage.',
      live: function () { return '<div class="olv-pp-lamps">' + lamp('Hand one', 'h0') + lamp('Hand two', 'h1') + '</div>' + meter('Tracking', 'hz') + meter('Holding both', 'prog') + swatches(); },
      enter: function (g) { g.t = 0; },
      step: function (g, dt) {
        var h0 = !!tipById('h0'), h1 = !!tipById('h1');
        setLamp('h0', h0); setLamp('h1', h1);
        setMeter('hz', S.hz / 30, S.hz ? S.hz + ' frames a second' : 'no frames');
        if (h0 && h1) g.t += dt;
        setMeter('prog', g.t / 1.2, '');
        setNote(h0 || h1 ? (h0 && h1 ? 'Both hands. Hold them there.' : 'One hand. Bring in the other.') : CAM_NOTE);
        return g.t >= 1.2;
      } },
    { id: 'pinch', title: 'Calibrate your pinch', cam: true,
      how: 'Open your hand, thumb and index apart.',
      live: function () { return meter('Pinch ratio', 'ratio') + meter('Measuring', 'prog') + counter(4) + '<button type="button" class="olv-btn is-ghost" data-pp-calreset>Back to the default pinch</button>'; },
      enter: function (g) { g.phase = 'open'; g.samples = []; g.n = 0; g.lastT = 0; },
      step: function (g) {
        var t = S.tips.filter(function (x) { return x.hand; })[0], cal = S.handCal || handCal();
        setMeter('ratio', t ? t.ratio / 1.2 : 0, t ? t.ratio.toFixed(2) + (t.pinch ? ' · pinched' : '') : '—', cal.pinchIn / 1.2, cal.pinchOut / 1.2);
        if (!t) { setNote(CAM_NOTE); return false; }
        setNote('The two marks are where a pinch catches and where it lets go.');
        var fresh = t.src.lt !== g.lastT; g.lastT = t.src.lt;
        if (g.phase === 'open') {
          setHow('Open your hand: thumb and index apart, relaxed.');
          if (fresh && t.ratio > .45) g.samples.push(t.ratio);
          setMeter('prog', g.samples.length / 30, 'open hand');
          if (g.samples.length >= 30) { g.openV = quantile(g.samples, .5); g.samples = []; g.phase = 'close'; }
        } else if (g.phase === 'close') {
          setHow('Now pinch: thumb tip on index tip, firm but comfortable. Hold it.');
          if (fresh && t.ratio < g.openV * .6) g.samples.push(t.ratio);
          setMeter('prog', g.samples.length / 30, 'pinch');
          if (g.samples.length >= 30) {
            var closed = quantile(g.samples, .6), span = Math.max(.08, g.openV - closed);
            var pin = clamp(closed + span * .32, .16, .42), pout = clamp(Math.max(pin + .06, closed + span * .52), pin + .05, .6);
            try { localStorage.setItem(HAND_CAL, JSON.stringify({ pinchIn: +pin.toFixed(3), pinchOut: +pout.toFixed(3), open: +g.openV.toFixed(3), closed: +closed.toFixed(3), at: Date.now() })); } catch (e) { /* not kept */ }
            document.dispatchEvent(new CustomEvent('nexora:hands-calibrated'));
            S.handCal = { pinchIn: pin, pinchOut: pout, custom: true };
            g.result = 'Your pinch catches at ' + pin.toFixed(2) + ' and lets go at ' + pout.toFixed(2) + '.';
            g.phase = 'try'; g.n = 0;
          }
        } else {
          setHow(g.result + ' Try it: pinch and let go four times.');
          setMeter('prog', 1, 'saved');
          if (t.pinchEdge) g.n += 1;
          setCount(g.n);
          return g.n >= 4;
        }
        return false;
      } },
    { id: 'slice', title: 'Slice', how: 'Swipe a fingertip fast, straight through the crystal. A slow touch only nudges it. Five cuts, and the game learns how fast you swipe.',
      live: function () { return meter('Swipe speed', 'speed') + counter(5); },
      enter: function (g) { g.c0 = S.run.count.slice; g.peaks = []; g.n = 0; },
      step: function (g) {
        ensure(g, 'slice', 1, function () { var a = S.area; return { x: a.x0 + (a.x1 - a.x0) * (.3 + Math.random() * .4), y: a.y0 + (a.y1 - a.y0) * (.35 + Math.random() * .3) }; });
        var base = SLICE_DEF * S.minD, top = 0;
        S.tips.forEach(function (t) {
          var s = t.src; top = Math.max(top, t.speed);
          if (t.speed > base * .25) s.sw = Math.max(s.sw || 0, t.speed);
          else if (s.sw) { if (s.sw > base * .4) g.peaks.push(s.sw); s.sw = 0; }
        });
        setMeter('speed', top / (base * 2.6), Math.round(top) + ' px/s', sliceV() / (base * 2.6), S.sliceFrac * S.minD / (base * 2.6));
        g.n = S.run.count.slice - g.c0; setCount(g.n);
        setNote(S.tips.length ? 'The left mark cuts here, the right mark is what a game asks of you.' : CAM_NOTE.replace('or skip it', 'or flick the mouse'));
        if (g.n >= 5) {
          if (g.peaks.length >= 3) { S.sliceFrac = clamp(quantile(g.peaks, .5) * .45 / S.minD, .55, 1.6); saveSlice(+S.sliceFrac.toFixed(3)); }
          return true;
        }
        return false;
      } },
    { id: 'grab', title: 'Grab and throw', how: 'Close your hand on the green seed (a pinch works too), carry it, and open over the well. Or fling it: open mid-swing.',
      live: function () { return '<div class="olv-pp-lamps">' + lamp('Hand closed', 'p') + lamp('Holding', 'hold') + '</div>' + counter(2); },
      enter: function (g) { g.c0 = S.run.count.grab; S.run.well = true; },
      step: function (g) {
        ensure(g, 'grab', 1, function () { var a = S.area; return { x: a.x0 + (a.x1 - a.x0) * .26, y: a.y0 + (a.y1 - a.y0) * .66 }; });
        setLamp('p', S.tips.some(function (t) { return t.grip; }));
        setLamp('hold', S.tips.some(function (t) { return t.src.holding && t.src.holding.type === 'grab'; }));
        var n = S.run.count.grab - g.c0; setCount(n);
        setNote(S.tips.length ? '' : 'Mouse: press on the seed, drag, let go.');
        return n >= 2;
      } },
    { id: 'push', title: 'Push together', how: 'Put one hand on each half, then bring your hands together. Hold only one and the other slips away.',
      live: function () { return '<div class="olv-pp-lamps">' + lamp('Left half', 'a') + lamp('Right half', 'b') + '</div>' + counter(1); },
      enter: function (g) { g.c0 = S.run.count.push; },
      step: function (g) {
        ensure(g, 'twin', 1, function () { var a = S.area; return { x: (a.x0 + a.x1) / 2, y: a.y0 + (a.y1 - a.y0) * .5 }; });
        var tw = S.run.orbs.filter(function (o) { return o.type === 'twin'; })[0];
        setLamp('a', !!(tw && tw.a.held)); setLamp('b', !!(tw && tw.b.held));
        var n = S.run.count.push - g.c0; setCount(n);
        setNote(S.tips.length ? '' : 'Mouse: drag one half onto the other.');
        return n >= 1;
      } },
    { id: 'stretch', title: 'Stretch', how: 'Close both hands (or pinch), one either side of the star, and pull them apart until it bursts.',
      live: function () { return '<div class="olv-pp-lamps">' + lamp('Both hands closed', 'two') + '</div>' + meter('Stretch', 'grow') + counter(1); },
      enter: function (g) { g.c0 = S.run.count.stretch; },
      step: function (g) {
        ensure(g, 'star', 1, function () { var a = S.area; return { x: (a.x0 + a.x1) / 2, y: a.y0 + (a.y1 - a.y0) * .5 }; });
        var st = S.run.orbs.filter(function (o) { return o.type === 'star'; })[0];
        setLamp('two', S.tips.filter(function (t) { return t.hand && t.grip; }).length >= 2);
        setMeter('grow', st ? st.grow : 0, st ? Math.round(st.grow * 100) + '%' : '');
        var n = S.run.count.stretch - g.c0; setCount(n);
        setNote(S.tips.length ? '' : 'Mouse: scroll the wheel over the star.');
        return n >= 1;
      } },
    { id: 'nova', title: 'Fist, then open', how: 'Away from any seed, make a fist and hold it while the ring fills, then open your hand wide. The shockwave starts at your palm.',
      live: function () { return '<div class="olv-pp-lamps">' + lamp('Fist', 'fist') + lamp('Open hand', 'open') + '</div>' + meter('Charge', 'charge') + counter(2); },
      enter: function (g) { g.c0 = S.run.count.nova; g.ringAt = 0; },
      step: function (g, dt, now) {
        var n = S.run.count.nova - g.c0;
        if (n < 2) S.run.nova = NOVA_MAX;
        if (!S.run.orbs.some(function (o) { return o.type === 'tap'; }) && now - (g.ringAt || 0) > 900) {
          g.ringAt = now;
          var a = S.area, cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2, R = Math.min(a.x1 - a.x0, a.y1 - a.y0) * .32;
          for (var i = 0; i < 9; i++) spawn(S.run, 'tap', { still: true, x: cx + Math.cos(i / 9 * TAU) * R, y: cy + Math.sin(i / 9 * TAU) * R });
        }
        setLamp('fist', S.tips.some(function (t) { return t.fist; }));
        setLamp('open', S.tips.some(function (t) { return t.open; }));
        setMeter('charge', S.tips.reduce(function (m, t) { return Math.max(m, t.src.charge || 0); }, 0), '');
        setCount(n);
        setNote(S.tips.some(function (t) { return t.hand; }) ? '' : 'Mouse: press Space.');
        return n >= 2;
      } },
    { id: 'peace', title: 'Peace sign', how: 'Index and middle finger up, ring and little finger folded. Hold it for half a second. In a game this pauses, and resumes.',
      live: function () { return '<div class="olv-pp-lamps">' + lamp('Peace', 'peace') + '</div>' + meter('Holding', 'hold'); },
      enter: function (g) { g.peace = false; },
      step: function (g) {
        var t = S.tips.reduce(function (m, x) { return Math.max(m, x.src.peaceT || 0); }, 0);
        setLamp('peace', S.tips.some(function (x) { return x.peace; }));
        setMeter('hold', g.peace ? 1 : t / .45, '');
        setNote(S.tips.some(function (x) { return x.hand; }) ? '' : 'Mouse: press P.');
        return g.peace;
      } }
  ];
  function ensure(g, type, n, place) {
    var alive = S.run.orbs.filter(function (o) { return o.type === type; }).length, now = performance.now();
    if (alive >= n || now - (g.spawnAt || 0) < 650) return;
    g.spawnAt = now;
    var p = place(), o = spawn(S.run, type, { still: true, x: p.x, y: p.y });
    S.run.rings.push({ x: o.x, y: o.y, r0: o.r * 3, r1: o.r, t: 0, life: .45, col: S.P[COLK[type]] });
  }
  function gymEl(sel) { return S.ui.gym.querySelector(sel); }
  function setMeter(key, frac, text, mkA, mkB) {
    var m = gymEl('[data-m="' + key + '"]'); if (!m) return;
    m.querySelector('i').style.width = (clamp(frac || 0, 0, 1) * 100).toFixed(1) + '%';
    var em = m.querySelector('em'); if (em.textContent !== text) em.textContent = text || '';
    var a = m.querySelector('.mk-a'), b = m.querySelector('.mk-b');
    a.hidden = mkA == null; b.hidden = mkB == null;
    if (mkA != null) a.style.left = (clamp(mkA, 0, 1) * 100).toFixed(1) + '%';
    if (mkB != null) b.style.left = (clamp(mkB, 0, 1) * 100).toFixed(1) + '%';
  }
  function setLamp(key, on) { var l = gymEl('[data-l="' + key + '"]'); if (l) l.classList.toggle('is-on', !!on); }
  function setCount(n) { var c = gymEl('[data-c]'); if (c && c.textContent !== String(n)) c.textContent = String(n); }
  function setNote(text) { var n = gymEl('[data-gs-note]'); if (n && n.textContent !== text) n.textContent = text; }
  function setHow(text) { var n = gymEl('[data-gs-how]'); if (n && n.textContent !== text) n.textContent = text; }

  function startGym() {
    if (!S) return;
    S.mode = 'gym'; S.paused = false; S.final = null;
    S.run = newRun(); S.run.gym = true;
    S.ui.overlay.hidden = true; S.ui.overlay.innerHTML = '';
    S.ui.wrap.classList.add('is-gym');
    S.ui.hud.classList.remove('is-live');
    S.ui.gym.hidden = false;
    S.gymDone = {};
    gymGo(0);
    S.last = performance.now();
  }
  function gymGo(i) {
    var run = S.run;
    S.tips.forEach(function (t) { t.src.holding = null; });
    run.orbs = []; run.blasts = []; run.banners = []; run.well = false; run.nova = 0;
    if (i >= GYM.length) { gymSummary(); return; }
    i = Math.max(0, i);
    var st = GYM[i];
    S.gym = { i: i, done: false, doneAt: 0 };
    S.ui.gym.innerHTML = '<span class="olv-eyebrow">Practice &amp; calibrate · ' + (i + 1) + ' of ' + GYM.length + '</span>'
      + '<h3>' + st.title + '</h3><p data-gs-how>' + st.how + '</p>'
      + '<div class="olv-pp-live">' + st.live() + '</div>'
      + '<p class="olv-pp-note" data-gs-note></p>'
      + '<div class="olv-pp-dots">' + GYM.map(function (x, k) { return '<i class="' + (k === i ? 'is-at' : S.gymDone[x.id] ? 'is-done' : '') + '"></i>'; }).join('') + '</div>'
      + '<div class="olv-pp-actions"><button type="button" class="olv-btn" data-pp-gprev' + (i === 0 ? ' disabled' : '') + '>‹ Back</button>'
      + '<button type="button" class="olv-btn is-accent" data-pp-gnext>Skip ›</button></div>';
    st.enter(S.gym);
  }
  function gymSummary() {
    S.gym = null;
    var c = handCal(), done = GYM.filter(function (x) { return S.gymDone[x.id]; }).length;
    var s = readStore(); s.gym = (+s.gym || 0) + 1; writeStore(s);
    S.ui.gym.innerHTML = '<span class="olv-eyebrow">Practice &amp; calibrate</span><h3>' + (done === GYM.length ? 'All eight, done' : done + ' of ' + GYM.length + ' practised') + '</h3>'
      + '<ul class="olv-pp-sum">' + GYM.map(function (x) { return '<li class="' + (S.gymDone[x.id] ? 'is-done' : '') + '"><i></i>' + x.title + '</li>'; }).join('') + '</ul>'
      + '<p>Pinch catches at <b>' + c.pinchIn.toFixed(2) + '</b>, lets go at <b>' + c.pinchOut.toFixed(2) + '</b>' + (c.custom ? ' (your hand)' : ' (the default)') + '. '
      + 'Slicing asks for <b>' + Math.round(S.sliceFrac * S.minD) + ' px/s</b>' + (loadStats().slice ? ' (your swipe)' : ' (the default)') + '. Both stay on this device.</p>'
      + '<div class="olv-pp-actions"><button type="button" class="olv-btn is-accent" data-pp-start>Play</button><button type="button" class="olv-btn" data-pp-gym>Again</button></div>';
  }
  function gymStep(dt, now) {
    var g = S.gym;
    if (g) {
      var st = GYM[g.i];
      if (!g.done) {
        if (st.step(g, dt, now)) {
          g.done = true; g.doneAt = now; S.gymDone[st.id] = true;
          var nx = gymEl('[data-pp-gnext]'); if (nx) nx.textContent = 'Next ›';
          var a = S.area; banner(S.run, 'Nice', st.title, 'mint');
          burst(S.run, (a.x0 + a.x1) / 2, a.y0 + (a.y1 - a.y0) * .36, S.P.mint, 30, 300);
        }
      } else if (now - g.doneAt > 1400) { gymGo(g.i + 1); return; }
    }
    world(S.run, dt, now);
  }

  /* ---- where the hands are --------------------------------------------------------------------- */
  function mkSrc(id, hand) { return { id: id, hand: hand, present: false, x: 0, y: 0, at: 0, lt: 0, vx: 0, vy: 0, path: [], trail: [], last: null, pinch: false, prevPinch: false, ratio: 1, fist: false, open: false, peace: false, palm: null, pts: null, holding: null, fistT: 0, charge: 0, peaceT: 0, peaceLatch: false, down: false, tap: false,
    grab: false, palmS: null, palmRaw: null, offs: [], anchor: null, pvx: 0, pvy: 0 }; }
  function track(s, x, y, t) {
    var dt = t - s.lt;
    s.pvx = s.vx; s.pvy = s.vy;
    if (s.lt && dt > 4 && dt < 250) {
      var k = dt / 1000, ix = (x - s.x) / k, iy = (y - s.y) / k;
      s.vx = s.vx * .35 + ix * .65; s.vy = s.vy * .35 + iy * .65;
    } else if (!s.lt || dt >= 250) { s.vx = 0; s.vy = 0; }
    s.x = x; s.y = y; s.lt = t; s.at = t;
    s.path.push({ x: x, y: y, t: t }); if (s.path.length > 40) s.path.shift();
  }
  function onHandsFrame(e) {
    if (!S || S.ui.wrap.hidden) return;
    var now = performance.now(), d = e.detail || {};
    if (d.cal) S.handCal = d.cal;
    var any = false;
    (d.hands || []).slice(0, 2).forEach(function (h, i) {
      var s = S.src['h' + i];
      if (!h || !h.present) { s.present = false; return; }
      any = true;
      s.present = true;
      s.pinch = !!h.pinch; s.ratio = h.pinchRatio != null ? +h.pinchRatio : (h.pinch ? .1 : 1);
      s.fist = !!h.fist; s.grab = !!(h.grab || h.fist); s.open = !!h.open; s.peace = !!h.peace;
      s.palmRaw = h.palm || null; s.pts = h.pts || null;
      if (h.palm) s.palmS = s.palmS ? { x: s.palmS.x + (h.palm.x - s.palmS.x) * .5, y: s.palmS.y + (h.palm.y - s.palmS.y) * .5 } : { x: h.palm.x, y: h.palm.y };
      s.palm = s.palmS;
      /* Closing the hand curls the index tip into the palm, so the fingertip the cursor follows drops
         by a finger's length just as you grab. While the hand is closed the cursor rides on the palm
         instead, at the offset the fingertip had a moment before the hand began to close. */
      var x = h.x, y = h.y;
      if (s.grab && s.palmS) {
        if (!s.anchor) {
          var pick = null;
          for (var k = s.offs.length - 1; k >= 0; k--) if (now - s.offs[k].t >= 200) { pick = s.offs[k]; break; }
          s.anchor = pick || s.offs[0] || { dx: 0, dy: 0 };
        }
        x = s.palmS.x + s.anchor.dx; y = s.palmS.y + s.anchor.dy;
      } else {
        s.anchor = null;
        if (s.palmS) { s.offs.push({ t: now, dx: h.x - s.palmS.x, dy: h.y - s.palmS.y }); while (s.offs.length && now - s.offs[0].t > 700) s.offs.shift(); }
      }
      track(s, x, y, now);
    });
    if (any) { S.hf.push(now); while (S.hf.length && now - S.hf[0] > 1000) S.hf.shift(); }
  }
  function drop(s) { s.anchor = null; s.offs = []; s.holding = null; s.path = []; s.last = null; s.trail = []; s.charge = 0; s.fistT = 0; s.peaceT = 0; s.prevPinch = false; s.vx = 0; s.vy = 0; }
  function tipFrom(s, rect, now) {
    var x = s.x - rect.left, y = s.y - rect.top, segs = [], prev = s.last;
    s.path.forEach(function (p) {
      var q = { x: p.x - rect.left, y: p.y - rect.top };
      if (prev && (prev.x !== q.x || prev.y !== q.y)) segs.push([prev.x, prev.y, q.x, q.y]);
      prev = q; s.trail.push({ x: q.x, y: q.y, t: p.t });
    });
    s.path = []; s.last = { x: x, y: y };
    while (s.trail.length && now - s.trail[0].t > 240) s.trail.shift();
    var speed = now - s.lt > 120 ? 0 : Math.hypot(s.vx, s.vy);
    var pinch = s.hand ? s.pinch : (s.down || s.tap);
    s.tap = false;
    var edge = pinch && !s.prevPinch; s.prevPinch = pinch;
    var grip = s.hand ? (s.pinch || s.grab) : (s.down || pinch);         /* pinch or a closed hand: either holds */
    var pts = null;
    if (s.pts && s.pts.length === 21) {                                         /* the bones, moved so the index tip (or, closed, the palm) sits under the cursor */
      var ox = x - (s.pts[8].x - rect.left), oy = y - (s.pts[8].y - rect.top);
      if (s.anchor && s.palmS && s.palmRaw) { ox = s.palmS.x - s.palmRaw.x; oy = s.palmS.y - s.palmRaw.y; }
      pts = s.pts.map(function (p) { return { x: p.x - rect.left + ox, y: p.y - rect.top + oy }; });
    }
    return { id: s.id, src: s, hand: s.hand, x: x, y: y, segs: segs, vx: s.vx, vy: s.vy, speed: speed, pinch: pinch, pinchEdge: edge, down: s.down, grip: grip, pvx: s.pvx, pvy: s.pvy,
      fist: s.hand && s.grab, open: s.hand && s.open, peace: s.hand && s.peace, ratio: s.ratio, pts: pts,
      palm: s.palm ? { x: s.palm.x - rect.left, y: s.palm.y - rect.top } : null };
  }
  function input(now, dt) {
    var rect = S.rect, out = [], live = false;
    ['h0', 'h1'].forEach(function (id) {
      var s = S.src[id];
      if (!((s.present || now - s.at < 260) && now - s.at < 400)) { if (s.last) drop(s); return; }
      live = true; out.push(tipFrom(s, rect, now));
    });
    var m = S.src.m;
    if (!live && m.at && now - m.at < 4000) out.push(tipFrom(m, rect, now));
    else { m.path = []; m.last = null; m.tap = false; }
    S.tips = out;
    S.hz = S.hf.length && now - S.hf[S.hf.length - 1] < 500 ? S.hf.length : 0;
    /* the peace sign, held for half a second, once per showing */
    out.forEach(function (t) {
      var s = t.src; if (!t.hand) return;
      if (t.peace && !t.pinch && !t.fist) { s.peaceT = Math.min(.8, s.peaceT + dt); if (s.peaceT > .4 && !s.peaceLatch) { s.peaceLatch = true; onPeace(); } }
      else { s.peaceT = Math.max(0, s.peaceT - dt * 1.5); if (!s.peaceT) s.peaceLatch = false; }
    });
  }
  function onPeace() {
    if (S.mode === 'play') setPaused(!S.paused);
    else if (S.mode === 'gym' && S.gym && GYM[S.gym.i].id === 'peace') S.gym.peace = true;
  }

  /* ---- paint ----------------------------------------------------------------------------------- */
  function backdrop(ctx, now) {
    var w = S.w, h = S.h, P = S.P;
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(3,6,14,.80)'); g.addColorStop(1, 'rgba(5,9,20,.62)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    var t = S.calm ? 0 : now / 1000;
    [[P.cool, .28, .32, .07], [P.violet, .74, .26, .05], [P.magenta, .58, .82, .035]].forEach(function (b, i) {
      var x = w * (b[1] + Math.sin(t * .07 + i * 2) * .08), y = h * (b[2] + Math.cos(t * .05 + i) * .06), R = Math.max(w, h) * .55;
      var rg = ctx.createRadialGradient(x, y, 0, x, y, R);
      rg.addColorStop(0, rgba(b[0], b[3])); rg.addColorStop(1, rgba(b[0], 0));
      ctx.fillStyle = rg; ctx.fillRect(0, 0, w, h);
    });
    /* a floor of light, receding */
    ctx.strokeStyle = rgba(P.cool, .05); ctx.lineWidth = 1;
    var vy = h * .58, vx = w / 2;
    ctx.beginPath();
    for (var i = -10; i <= 10; i++) { ctx.moveTo(vx + i * w * .02, vy); ctx.lineTo(vx + i * w * .16, h); }
    for (var k = 0; k < 7; k++) { var yy = vy + (h - vy) * Math.pow((k + ((t * .15) % 1)) / 7, 2); ctx.moveTo(0, yy); ctx.lineTo(w, yy); }
    ctx.stroke();
    S.stars.forEach(function (s) {
      var y = ((s.y - t * s.z * .012) % 1 + 1) % 1, a = .15 + .45 * (.5 + .5 * Math.sin(t * s.tw + s.ph));
      ctx.fillStyle = rgba(P.white, a * s.z);
      ctx.fillRect(s.x * w, y * h, s.z * 1.6, s.z * 1.6);
    });
    ctx.globalCompositeOperation = 'source-over';
  }
  function halo(ctx, x, y, R, col, a) {
    var g = ctx.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, rgba(col, a)); g.addColorStop(.4, rgba(col, a * .35)); g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
  }
  function bubble(ctx, x, y, r, col, hot) {
    ctx.globalCompositeOperation = 'lighter';
    halo(ctx, x, y, r * 2.3, col, hot ? .42 : .24);
    ctx.globalCompositeOperation = 'source-over';
    var g = ctx.createRadialGradient(x - r * .32, y - r * .38, r * .05, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,.96)'); g.addColorStop(.22, rgba(col, .95)); g.addColorStop(.78, rgba(col, .5)); g.addColorStop(1, rgba(col, .14));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r * .78, .25, 1.35); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.beginPath(); ctx.ellipse(x - r * .38, y - r * .44, r * .2, r * .1, -.65, 0, TAU); ctx.fill();
  }
  function gemPath(ctx, r) {
    ctx.beginPath();
    for (var i = 0; i < 6; i++) { var a = i / 6 * TAU - Math.PI / 2, rr = i % 2 ? r * .9 : r; ctx[i ? 'lineTo' : 'moveTo'](Math.cos(a) * rr, Math.sin(a) * rr * 1.12); }
    ctx.closePath();
  }
  function gem(ctx, r, col) {
    var g = ctx.createLinearGradient(-r, -r, r, r);
    g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.35, rgba(col, .95)); g.addColorStop(1, rgba([col[0] * .45 | 0, col[1] * .4 | 0, col[2] * .7 | 0], .92));
    gemPath(ctx, r); ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.4; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (var i = 0; i < 6; i++) { var a = i / 6 * TAU - Math.PI / 2, rr = i % 2 ? r * .9 : r; ctx.moveTo(Math.cos(a) * r * .42, Math.sin(a) * r * .42 * 1.12); ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr * 1.12); }
    ctx.stroke();
    gemPath(ctx, r * .42); ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.stroke();
  }
  var DRAW = {
    tap: function (ctx, o) { bubble(ctx, o.x, o.y, o.r * (o.hot ? 1.06 : 1), S.P.cool, o.hot); },
    pinch: function (ctx, o, now) {
      var P = S.P;
      bubble(ctx, o.x, o.y, o.r, P.gold, o.hot);
      /* two points closing on each other round the rim: the pinch it wants */
      var R = o.r + 10, a = now / 900 + o.sway, k = .5 + .5 * Math.sin(now / 240), sp = .18 + .5 * k;
      ctx.strokeStyle = rgba(P.gold, o.hot ? .9 : .5); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(o.x, o.y, R, a - sp, a + sp); ctx.stroke();
      ctx.fillStyle = rgba(P.gold, .95);
      [a - sp, a + sp].forEach(function (b) { ctx.beginPath(); ctx.arc(o.x + Math.cos(b) * R, o.y + Math.sin(b) * R, 3.4, 0, TAU); ctx.fill(); });
    },
    slice: function (ctx, o) {
      var P = S.P;
      ctx.globalCompositeOperation = 'lighter'; halo(ctx, o.x, o.y, o.r * 2.4, P.violet, o.hot ? .4 : .26); ctx.globalCompositeOperation = 'source-over';
      ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.rot); gem(ctx, o.r, P.violet); ctx.restore();
      if (o.slow > 0) {
        ctx.globalAlpha = Math.min(1, o.slow * 1.5); ctx.fillStyle = rgba(P.violet, 1);
        ctx.font = '600 13px ' + P.mono; ctx.textAlign = 'center'; ctx.fillText('FASTER', o.x, o.y - o.r - 14); ctx.globalAlpha = 1;
      }
    },
    grab: function (ctx, o, now) {
      var P = S.P;
      if (o.thrown) {
        ctx.strokeStyle = rgba(P.green, .35); ctx.lineWidth = o.r * .8; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(o.x, o.y); ctx.lineTo(o.x - o.vx * .06, o.y - o.vy * .06); ctx.stroke();
      }
      bubble(ctx, o.x, o.y, o.r, P.green, o.hot || o.held);
      ctx.globalCompositeOperation = 'lighter';
      for (var i = 0; i < 3; i++) {
        var a = o.rot * (o.held ? 2.4 : 1) + i / 3 * TAU, R = o.r * 1.55;
        halo(ctx, o.x + Math.cos(a) * R, o.y + Math.sin(a) * R, 7, P.green, .9);
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.setLineDash(o.held ? [] : [4, 6]); ctx.lineDashOffset = -now / 40;
      ctx.strokeStyle = rgba(P.green, o.held ? .9 : .45); ctx.lineWidth = o.held ? 2.4 : 1.4;
      ctx.beginPath(); ctx.arc(o.x, o.y, o.r + 9, 0, TAU); ctx.stroke(); ctx.setLineDash([]);
    },
    twin: function (ctx, o, now) {
      var P = S.P, a = o.a, b = o.b, ang = Math.atan2(b.y - a.y, b.x - a.x), col = P.magenta;
      /* the tether: brighter the closer they are */
      var n = 26, amp = 7 * (1 - o.near * .7);
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = rgba(col, .25 + o.near * .6); ctx.lineWidth = 1.5 + o.near * 2.5;
      ctx.beginPath();
      for (var i = 0; i <= n; i++) {
        var k = i / n, x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, off = Math.sin(k * 14 + now / 90) * amp * Math.sin(k * Math.PI);
        ctx[i ? 'lineTo' : 'moveTo'](x - Math.sin(ang) * off, y + Math.cos(ang) * off);
      }
      ctx.stroke();
      [a, b].forEach(function (hf) { halo(ctx, hf.x, hf.y, hf.r * 2.3, col, hf.held ? .45 : .26); });
      ctx.globalCompositeOperation = 'source-over';
      [[a, ang], [b, ang + Math.PI]].forEach(function (p) {
        var hf = p[0], f = p[1];
        var g = ctx.createRadialGradient(hf.x - Math.cos(f) * hf.r * .3, hf.y - Math.sin(f) * hf.r * .3, hf.r * .05, hf.x, hf.y, hf.r);
        g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(.3, rgba(col, .95)); g.addColorStop(1, rgba(col, .3));
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(hf.x, hf.y, hf.r, f + Math.PI / 2, f + Math.PI * 1.5); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = hf.held ? 'rgba(255,255,255,.9)' : 'rgba(255,255,255,.4)'; ctx.lineWidth = hf.held ? 2.2 : 1.2; ctx.stroke();
        /* a chevron saying "this way" */
        var k2 = (now / 600) % 1, cx = hf.x + Math.cos(f) * hf.r * (.5 + k2 * .9), cy = hf.y + Math.sin(f) * hf.r * (.5 + k2 * .9);
        ctx.strokeStyle = rgba(col, .8 * (1 - k2)); ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - Math.cos(f - .7) * 8, cy - Math.sin(f - .7) * 8); ctx.lineTo(cx, cy); ctx.lineTo(cx - Math.cos(f + .7) * 8, cy - Math.sin(f + .7) * 8);
        ctx.stroke();
      });
      if (o.hint > 0) {
        ctx.globalAlpha = Math.min(1, o.hint); ctx.fillStyle = rgba(col, 1); ctx.font = '600 13px ' + P.mono; ctx.textAlign = 'center';
        ctx.fillText('BOTH HANDS', o.x, Math.min(a.y, b.y) - o.r - 16); ctx.globalAlpha = 1;
      }
    },
    star: function (ctx, o, now) {
      var P = S.P, s = o.r * (1 + o.grow * 1.8), pulse = 1 + .08 * Math.sin(now / 160);
      if (o.ends) {
        ctx.globalCompositeOperation = 'lighter';
        o.ends.forEach(function (e) {
          ctx.strokeStyle = rgba(P.white, .35 + o.grow * .5); ctx.lineWidth = 1.5 + o.grow * 2.5;
          ctx.beginPath(); ctx.moveTo(e.x, e.y);
          var mx = (e.x + o.x) / 2 + Math.sin(now / 70) * 6, my = (e.y + o.y) / 2 + Math.cos(now / 80) * 6;
          ctx.quadraticCurveTo(mx, my, o.x, o.y); ctx.stroke();
        });
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalCompositeOperation = 'lighter';
      halo(ctx, o.x, o.y, s * 5 * pulse, P.cool, .22 + o.grow * .3);
      halo(ctx, o.x, o.y, s * 2.6 * pulse, P.white, .5 + o.grow * .4);
      ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(o.rot);
      for (var i = 0; i < 8; i++) {
        var L = s * (i % 2 ? 2.2 : 3.8 + o.grow * 3) * pulse, W = s * (i % 2 ? .12 : .2);
        ctx.rotate(TAU / 8);
        var g = ctx.createLinearGradient(0, 0, L, 0); g.addColorStop(0, rgba(P.white, .95)); g.addColorStop(1, rgba(P.white, 0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(0, -W); ctx.lineTo(L, 0); ctx.lineTo(0, W); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(o.x, o.y, s * .7, 0, TAU); ctx.fill();
      ctx.strokeStyle = rgba(P.white, .2); ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(o.x, o.y, s * 2.4, 0, TAU); ctx.stroke();
      if (o.grow > 0) { ctx.strokeStyle = rgba(P.white, .95); ctx.beginPath(); ctx.arc(o.x, o.y, s * 2.4, -Math.PI / 2, -Math.PI / 2 + o.grow * TAU); ctx.stroke(); }
      if (!o.link && o.grow < .05) {
        ctx.fillStyle = rgba(P.white, .7); ctx.font = '600 12px ' + P.mono; ctx.textAlign = 'center';
        ctx.fillText('‹ GRAB · PULL ›', o.x, o.y + s * 2.4 + 22);
      }
    }
  };
  function drawWell(ctx, now, run) {
    var P = S.P, w = wellAt(), wanted = S.tips.some(function (t) { return t.src.holding && t.src.holding.type === 'grab'; });
    var R = w.r * (1 + run.wellPulse * .25 + (wanted ? .06 * Math.sin(now / 120) : 0));
    ctx.globalCompositeOperation = 'lighter';
    halo(ctx, w.x, w.y, R * 2.2, P.green, .18 + run.wellPulse * .4 + (wanted ? .12 : 0));
    ctx.globalCompositeOperation = 'source-over';
    var core = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, R);
    core.addColorStop(0, 'rgba(0,0,0,.85)'); core.addColorStop(.7, 'rgba(4,20,12,.6)'); core.addColorStop(1, rgba(P.green, .1));
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(w.x, w.y, R, 0, TAU); ctx.fill();
    [[1, 1, [10, 8]], [.74, -1.6, [4, 10]], [.48, 2.4, [2, 6]]].forEach(function (ring) {
      ctx.setLineDash(ring[2]); ctx.lineDashOffset = now / 1000 * 40 * ring[1];
      ctx.strokeStyle = rgba(P.green, .35 + ring[0] * .4); ctx.lineWidth = 1.5 + ring[0];
      ctx.beginPath(); ctx.arc(w.x, w.y, R * ring[0], 0, TAU); ctx.stroke();
    });
    ctx.setLineDash([]);
    ctx.strokeStyle = rgba(P.green, .45); ctx.lineWidth = 1.5;
    for (var i = 0; i < 4; i++) {
      ctx.beginPath();
      for (var k = 0; k <= 20; k++) { var f = k / 20, a = i / 4 * TAU + now / 700 + f * 2.4, rr = R * (1 - f * .85); ctx[k ? 'lineTo' : 'moveTo'](w.x + Math.cos(a) * rr, w.y + Math.sin(a) * rr); }
      ctx.stroke();
    }
    ctx.fillStyle = rgba(P.green, .75); ctx.font = '600 11px ' + P.mono; ctx.textAlign = 'center';
    ctx.fillText('THE WELL', w.x, w.y + R + 18);
  }
  function drawShard(ctx, p) {
    var P = S.P, k = p.t / p.life;
    ctx.save(); ctx.globalAlpha = 1 - k * k;
    ctx.translate(p.x, p.y);
    /* keep one side of the cut, in the crystal's own frame */
    ctx.save(); ctx.rotate(p.ang); ctx.beginPath(); ctx.rect(-p.r * 2, p.side > 0 ? 0 : -p.r * 2, p.r * 4, p.r * 2); ctx.restore();
    ctx.clip(); ctx.rotate(p.rot); gem(ctx, p.r, P.violet);
    ctx.restore();
  }
  /* ---- a human hand, drawn from 21 points ------------------------------------------------------
     Seen from behind, as you see your own hand. Painted back to front the way a hand overlaps
     itself: fingertips, then the middle and the first joints, then the palm over the knuckles, then
     the thumb. So a closed fist hides its fingertips under the knuckles, as a real one does. Each
     bone is a rounded stroke shaded across its width, with a nail on every tip. */
  var SKINS = [[247, 214, 189], [234, 189, 157], [205, 148, 108], [160, 106, 70], [111, 72, 48], [74, 48, 34]];
  var FINGERS = [[5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
  var FW = [.25, .26, .245, .21];                                                /* finger widths, in palm lengths */
  function skin() { var i = +readStore().skin; return SKINS[i >= 0 && i < SKINS.length ? i : 2]; }
  function mix(c, d, k) { return [c[0] + (d[0] - c[0]) * k | 0, c[1] + (d[1] - c[1]) * k | 0, c[2] + (d[2] - c[2]) * k | 0]; }
  function bone(ctx, p, q, w, C) {
    var dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l * w / 2, ny = dx / l * w / 2;
    var mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2;
    var g = ctx.createLinearGradient(mx - nx, my - ny, mx + nx, my + ny);
    g.addColorStop(0, rgba(C.shade, 1)); g.addColorStop(.32, rgba(C.base, 1)); g.addColorStop(.55, rgba(C.lit, 1)); g.addColorStop(1, rgba(C.shade, 1));
    ctx.lineCap = 'round';
    ctx.strokeStyle = C.edge; ctx.lineWidth = w + 2.2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    ctx.strokeStyle = g; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
  }
  function nail(ctx, p, q, w, C) {
    var dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy);
    if (l < w * .45) return;                                                     /* end-on: the nail is out of sight */
    var a = Math.atan2(dy, dx), cx = q.x - dx / l * Math.min(l * .3, w * .42), cy = q.y - dy / l * Math.min(l * .3, w * .42);
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(a);
    var L = Math.min(l * .42, w * .62), W = w * .33;
    var g = ctx.createLinearGradient(-L, 0, L, 0);
    g.addColorStop(0, rgba(C.nailB, .9)); g.addColorStop(.75, rgba(C.nail, .95)); g.addColorStop(1, 'rgba(255,255,255,.9)');
    ctx.fillStyle = g; ctx.strokeStyle = rgba(C.shade, .6); ctx.lineWidth = .8;
    ctx.beginPath(); ctx.ellipse(0, 0, L, W, 0, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.beginPath(); ctx.ellipse(-L * .1, -W * .35, L * .5, W * .22, 0, 0, TAU); ctx.fill();
    ctx.restore();
  }
  function drawHand(ctx, P, glow, alpha) {
    var L = Math.max(8, dist(P[0], P[9])), base = skin();
    var C = { base: base, lit: mix(base, [255, 255, 255], .2), shade: mix(base, [40, 18, 10], .3), edge: rgba(mix(base, [20, 8, 4], .55), .55),
      nail: mix(base, [255, 228, 225], .6), nailB: mix(base, [235, 170, 165], .45) };
    ctx.save(); ctx.globalAlpha = alpha;
    /* an aura in the colour of what the hand is doing */
    ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(glow, .07); ctx.lineWidth = L * .34;
    ctx.beginPath();
    FINGERS.concat([[1, 2, 3, 4], [0, 5], [0, 17], [5, 17]]).forEach(function (f) { ctx.moveTo(P[f[0]].x, P[f[0]].y); for (var i = 1; i < f.length; i++) ctx.lineTo(P[f[i]].x, P[f[i]].y); });
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    /* the forearm, fading out */
    var ux = (P[0].x - P[9].x) / L, uy = (P[0].y - P[9].y) / L, wx = P[0].x + ux * L * .85, wy = P[0].y + uy * L * .85;
    var fg = ctx.createLinearGradient(P[0].x - ux * L * .18, P[0].y - uy * L * .18, wx, wy);
    fg.addColorStop(0, rgba(C.shade, .9)); fg.addColorStop(.3, rgba(C.shade, .4)); fg.addColorStop(.65, rgba(C.shade, .08)); fg.addColorStop(1, rgba(C.shade, 0));
    ctx.fillStyle = fg;
    var px0 = -uy, py0 = ux;
    ctx.beginPath();
    var sx = P[0].x - ux * L * .18, sy = P[0].y - uy * L * .18;                  /* tucked under the palm, no seam at the wrist */
    ctx.moveTo(sx + px0 * L * .3, sy + py0 * L * .3);
    ctx.quadraticCurveTo(wx + px0 * L * .3, P[0].y + uy * L * .4 + py0 * L * .3, wx + px0 * L * .22, wy + py0 * L * .22); ctx.lineTo(wx - px0 * L * .22, wy - py0 * L * .22); ctx.quadraticCurveTo(wx - px0 * L * .3, P[0].y + uy * L * .4 - py0 * L * .3, sx - px0 * L * .3, sy - py0 * L * .3);
    ctx.closePath(); ctx.fill();
    /* fingers, back to front: the ends, then the middles, then the first bones */
    [2, 1, 0].forEach(function (seg) {
      FINGERS.forEach(function (f, i) {
        var w = L * FW[i] * (1 - seg * .09);
        bone(ctx, P[f[seg]], P[f[seg + 1]], w, C);
        if (seg === 2) nail(ctx, P[f[2]], P[f[3]], w, C);
      });
    });
    bone(ctx, P[1], P[2], L * .36, C);                                            /* the root of the thumb sits under the palm */
    /* the back of the hand */
    var px = -uy, py = ux, ww = L * .3;
    var poly = [{ x: P[0].x + px * ww, y: P[0].y + py * ww }, P[1], P[2], P[5], P[9], P[13], P[17], { x: P[0].x - px * ww, y: P[0].y - py * ww }];
    var cx = 0, cy = 0; [0, 5, 9, 13, 17].forEach(function (k) { cx += P[k].x / 5; cy += P[k].y / 5; });
    ctx.beginPath();
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length], m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (!i) ctx.moveTo(m.x, m.y); else ctx.quadraticCurveTo(a.x, a.y, m.x, m.y);
    }
    var a0 = poly[0], b0 = poly[1]; ctx.quadraticCurveTo(a0.x, a0.y, (a0.x + b0.x) / 2, (a0.y + b0.y) / 2);
    ctx.closePath();
    var pg = ctx.createRadialGradient(cx - L * .12, cy - L * .15, L * .05, cx, cy, L * .95);
    pg.addColorStop(0, rgba(C.lit, 1)); pg.addColorStop(.55, rgba(C.base, 1)); pg.addColorStop(1, rgba(C.shade, 1));
    ctx.fillStyle = pg; ctx.fill();
    ctx.strokeStyle = C.edge; ctx.lineWidth = 1.6; ctx.stroke();
    /* knuckles and the tendons fanning to them */
    ctx.lineCap = 'round';
    [5, 9, 13, 17].forEach(function (k, i) {
      var kx = P[k].x, ky = P[k].y;
      ctx.strokeStyle = rgba(C.shade, .14); ctx.lineWidth = L * .035;
      ctx.beginPath(); ctx.moveTo(P[0].x + (kx - P[0].x) * .45, P[0].y + (ky - P[0].y) * .45); ctx.lineTo(P[0].x + (kx - P[0].x) * .86, P[0].y + (ky - P[0].y) * .86); ctx.stroke();
      var kg = ctx.createRadialGradient(kx, ky, 0, kx, ky, L * FW[i] * .6);
      kg.addColorStop(0, rgba(C.lit, .9)); kg.addColorStop(1, rgba(C.lit, 0));
      ctx.fillStyle = kg; ctx.beginPath(); ctx.arc(kx, ky, L * FW[i] * .6, 0, TAU); ctx.fill();
    });
    /* creases over the middle joints of a straight finger */
    FINGERS.forEach(function (f, i) {
      var p = P[f[1]], q = P[f[0]], r = P[f[2]], l1 = dist(q, p);
      if (l1 < L * .28) return;
      var dx = (r.x - q.x), dy = (r.y - q.y), l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, w = L * FW[i] * .32;
      ctx.strokeStyle = rgba(C.shade, .45); ctx.lineWidth = 1;
      [-1, 1].forEach(function (k) { var ox = dx / l * k * 2.2, oy = dy / l * k * 2.2; ctx.beginPath(); ctx.moveTo(p.x - nx * w + ox, p.y - ny * w + oy); ctx.quadraticCurveTo(p.x + ox + dx / l * 2, p.y + oy + dy / l * 2, p.x + nx * w + ox, p.y + ny * w + oy); ctx.stroke(); });
    });
    /* the thumb, in front */
    bone(ctx, P[2], P[3], L * .3, C);
    bone(ctx, P[3], P[4], L * .27, C);
    nail(ctx, P[3], P[4], L * .27, C);
    ctx.restore();
  }
  /* The mouse has no hand, so it is given one, posed by what it is doing: pointing, or pinched while
     the button is down. A right hand seen from behind, index tip on the pointer. */
  var HAND_T = { wrist: [0, 0], mcp: [[-.33, -.93], [-.06, -1], [.19, -.95], [.41, -.83]], spread: [-.16, -.03, .08, .2],
    seg: [[.44, .27, .2], [.49, .3, .22], [.45, .28, .2], [.35, .22, .18]] };
  function poseHand(pose) {
    var P = new Array(21), bendOf = { up: [0, 0, 0], curl: [1.5, 1.7, 1.1], soft: [.5, .6, .4] };
    P[0] = { x: 0, y: 0 };
    var f = pose === 'pinch' ? ['soft', 'curl', 'curl', 'curl'] : ['up', 'curl', 'curl', 'curl'];
    HAND_T.mcp.forEach(function (m, i) {
      var k = 5 + i * 4, x = m[0], y = m[1], ang = HAND_T.spread[i], cum = 0, b = bendOf[f[i]];
      P[k] = { x: x, y: y };
      for (var j = 0; j < 3; j++) {
        cum += b[j];
        var len = HAND_T.seg[i][j] * Math.cos(cum);                                /* curling away from you shortens, then folds back */
        x += Math.sin(ang) * len; y -= Math.cos(ang) * len;
        P[k + 1 + j] = { x: x, y: y };
      }
    });
    if (pose === 'pinch') {
      var tip = P[8];
      P[1] = { x: -.3, y: -.22 }; P[4] = { x: tip.x - .04, y: tip.y + .03 };
      P[2] = { x: -.52, y: -.42 }; P[3] = { x: (P[2].x + P[4].x) / 2 - .12, y: (P[2].y + P[4].y) / 2 };
    } else {
      P[1] = { x: -.3, y: -.2 }; P[2] = { x: -.48, y: -.44 }; P[3] = { x: -.4, y: -.64 }; P[4] = { x: -.24, y: -.74 };
    }
    return P;
  }
  var POSES = {};
  function mouseHand(t) {
    var pose = t.grip ? 'pinch' : 'point', T = POSES[pose] || (POSES[pose] = poseHand(pose));
    var L = S.U * 2.9, rot = -.22, c = Math.cos(rot), sn = Math.sin(rot);
    var out = T.map(function (p) { return { x: (p.x * c - p.y * sn) * L, y: (p.x * sn + p.y * c) * L }; });
    var ox = t.x - out[8].x, oy = t.y - out[8].y;
    return out.map(function (p) { return { x: p.x + ox, y: p.y + oy }; });
  }

  function drawHands(ctx, now) {
    var P = S.P, V = sliceV();
    S.tips.forEach(function (t) {
      var s = t.src, col = s.charge > 0 ? P.ember : t.pinch ? P.gold : t.fist ? P.green : t.peace ? P.mint : t.open ? P.white : P.cool;
      /* the trail: a blade once it is fast enough to cut */
      var tr = s.trail.concat([{ x: t.x, y: t.y, t: now }]), blade = t.speed >= V;
      if (tr.length > 1) {
        ctx.lineCap = 'round';
        if (blade) ctx.globalCompositeOperation = 'lighter';
        for (var i = 1; i < tr.length; i++) {
          var k = i / (tr.length - 1), age = clamp(1 - (now - tr[i].t) / 240, 0, 1);
          ctx.strokeStyle = blade ? rgba(i > tr.length - 3 ? P.white : P.violet, .9 * k * age) : rgba(col, .28 * k * age);
          ctx.lineWidth = (blade ? 11 : 5) * k;
          ctx.beginPath(); ctx.moveTo(tr[i - 1].x, tr[i - 1].y); ctx.lineTo(tr[i].x, tr[i].y); ctx.stroke();
        }
        ctx.globalCompositeOperation = 'source-over';
      }
      /* the hand itself: the tracker's 21 points dressed as a hand, or, for the mouse, a hand posed to match */
      var pts = t.pts || (!t.hand ? mouseHand(t) : null);
      if (t.pts) {                                                                 /* a comfortable size wherever you stand, the cursor fixed */
        var L0 = Math.max(1, dist(pts[0], pts[9])), k = clamp(S.U * 2.8 / L0, .4, 1.05);
        pts = pts.map(function (p) { return { x: t.x + (p.x - t.x) * k, y: t.y + (p.y - t.y) * k }; });
      }
      if (pts) drawHand(ctx, pts, col, t.hand ? 1 : .94);
      /* the nova charging in a fist */
      if (s.charge > 0) {
        var c = t.palm || t, R = 46 + 10 * Math.sin(now / 90);
        ctx.globalCompositeOperation = 'lighter';
        halo(ctx, c.x, c.y, R * 1.8, P.ember, .2 + s.charge * .45);
        ctx.strokeStyle = rgba(P.ember, .95); ctx.lineWidth = 4;
        ctx.beginPath(); ctx.arc(c.x, c.y, R, -Math.PI / 2, -Math.PI / 2 + s.charge * TAU); ctx.stroke();
        for (var j = 0; j < 6; j++) {
          var a = j / 6 * TAU + now / 300, rr = R * (1.6 - ((now / 500 + j / 6) % 1) * 1.2);
          halo(ctx, c.x + Math.cos(a) * rr, c.y + Math.sin(a) * rr, 6, P.ember, .9);
        }
        ctx.globalCompositeOperation = 'source-over';
        if (s.charge >= 1) { ctx.fillStyle = rgba(P.ember, 1); ctx.font = '600 12px ' + P.mono; ctx.textAlign = 'center'; ctx.fillText('OPEN YOUR HAND', c.x, c.y - R - 14); }
      }
      /* the fingertip */
      ctx.globalCompositeOperation = 'lighter'; halo(ctx, t.x, t.y, 26, col, .35); ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = rgba(col, .95); ctx.fillStyle = rgba(col, .95); ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(t.x, t.y, t.grip ? 9 : 14, 0, TAU); if (t.grip) ctx.fill(); else ctx.stroke();
      if (!t.grip) { ctx.beginPath(); ctx.arc(t.x, t.y, 2.5, 0, TAU); ctx.fill(); }
    });
  }
  function paint(now) {
    var ctx = S.ctx, P = S.P, w = S.w, h = S.h, run = S.run;
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    backdrop(ctx, now);
    ctx.save();
    if (S.shake > .4 && !S.calm) ctx.translate((Math.random() - .5) * S.shake, (Math.random() - .5) * S.shake);
    if (run) {
      if (run.well) drawWell(ctx, now, run);
      run.orbs.forEach(function (o) { DRAW[o.type](ctx, o, now); });
      run.shards.forEach(function (p) { drawShard(ctx, p); });
      ctx.globalCompositeOperation = 'lighter';
      run.slashes.forEach(function (s) {
        var k = s.t / .3, L = s.len * (.6 + k * .6);
        ctx.strokeStyle = rgba(P.white, 1 - k); ctx.lineWidth = 4 * (1 - k) + 1;
        ctx.beginPath(); ctx.moveTo(s.x - s.dx * L / 2, s.y - s.dy * L / 2); ctx.lineTo(s.x + s.dx * L / 2, s.y + s.dy * L / 2); ctx.stroke();
      });
      run.rings.forEach(function (g) {
        var k = g.t / g.life, r = g.r0 + (g.r1 - g.r0) * (1 - Math.pow(1 - k, 3));
        ctx.strokeStyle = rgba(g.col, (1 - k) * .8); ctx.lineWidth = 3 * (1 - k) + .5;
        ctx.beginPath(); ctx.arc(g.x, g.y, r, 0, TAU); ctx.stroke();
      });
      run.parts.forEach(function (p) {
        var k = 1 - p.t / p.life;
        ctx.fillStyle = rgba(p.col, k); ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (.4 + k * .6), 0, TAU); ctx.fill();
      });
      run.blasts.forEach(function (b) {
        var k = b.r / Math.hypot(w, h);
        ctx.strokeStyle = rgba(P.ember, .9 * (1 - k)); ctx.lineWidth = 26 * (1 - k) + 2;
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.stroke();
        ctx.strokeStyle = rgba(P.white, .8 * (1 - k)); ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(b.x, b.y, Math.max(0, b.r - 18), 0, TAU); ctx.stroke();
      });
      ctx.globalCompositeOperation = 'source-over';
      ctx.textAlign = 'center';
      run.pings.forEach(function (gp) {
        if (gp.t < 0) return;
        var k = gp.t / .9;
        ctx.globalAlpha = 1 - k * k; ctx.fillStyle = rgba(gp.col, 1);
        ctx.font = '600 ' + (gp.big ? 34 : 22) + 'px ' + P.font;
        ctx.fillText(gp.text, gp.x, gp.y - 30 - gp.t * 60);
      });
      ctx.globalAlpha = 1;
    }
    drawHands(ctx, now);
    ctx.restore();
    if (run) run.banners.forEach(function (b) {
      var a = Math.min(1, b.t / .3) * Math.min(1, (3.4 - b.t) / .6), A = S.area, cx = (A.x0 + A.x1) / 2, cy = A.y0 + (A.y1 - A.y0) * .36, col = P[b.col] || P.fg;
      ctx.globalAlpha = clamp(a, 0, 1); ctx.textAlign = 'center';
      ctx.fillStyle = rgba(col, 1); ctx.font = '500 ' + Math.round(clamp(S.minD / 12, 30, 64)) + 'px ' + P.font;
      ctx.fillText(b.title, cx, cy - 8 + (1 - Math.min(1, b.t / .3)) * 14);
      ctx.fillStyle = rgba(P.fg, .85); ctx.font = '400 ' + Math.round(clamp(S.minD / 40, 13, 18)) + 'px ' + P.font;
      ctx.fillText(b.line, cx, cy + 26);
      ctx.strokeStyle = rgba(col, .6); ctx.lineWidth = 1;
      var L = 60 + b.t * 40; ctx.beginPath(); ctx.moveTo(cx - L, cy + 44); ctx.lineTo(cx + L, cy + 44); ctx.stroke();
      ctx.globalAlpha = 1;
    });
    if (S.flash > 0 && !S.calm) { ctx.fillStyle = 'rgba(255,240,225,' + (S.flash * .3).toFixed(3) + ')'; ctx.fillRect(0, 0, w, h); }
  }

  /* ---- HUD and the gesture strip --------------------------------------------------------------- */
  var lastHud = '';
  function hud() {
    var run = S.mode === 'play' ? S.run || S.final : null; if (!run) return;
    var combo = 'x' + mult(run.combo) + (run.combo ? ' · ' + run.combo : ''), time = String(Math.max(0, Math.ceil(RUN_S - run.t)));
    var key = run.score + '|' + combo + '|' + time + '|' + run.nova;
    if (key === lastHud) return; lastHud = key;
    S.ui.score.textContent = String(run.score); S.ui.combo.textContent = combo; S.ui.time.textContent = time;
    S.ui.nova.style.width = (run.nova / NOVA_MAX * 100).toFixed(1) + '%';
    S.ui.novaBox.classList.toggle('is-ready', run.nova >= NOVA_MAX);
  }
  function chips() {
    var run = S.run, V = sliceV(), tips = S.tips;
    var any = function (f) { return tips.some(f); };
    var live = {
      touch: tips.length > 0, pinch: any(function (t) { return t.pinch; }), slice: any(function (t) { return t.speed >= V; }),
      grab: any(function (t) { return (t.src.holding && t.src.holding.type === 'grab') || (t.hand && t.grip && !t.pinch && !t.src.charge); }),
      push: !!(run && run.orbs.some(function (o) { return o.type === 'twin' && (o.a.held || o.b.held); })),
      stretch: !!(run && run.orbs.some(function (o) { return o.type === 'star' && o.link; })),
      nova: any(function (t) { return t.src.charge > 0; }), peace: any(function (t) { return t.peace; })
    };
    GESTURES.forEach(function (g) {
      var c = S.ui.chipEls[g.id], locked = S.mode === 'play' && run && !run.gestures[g.id];
      if (c.__l !== locked) { c.__l = locked; c.classList.toggle('is-locked', !!locked); }
      var on = !locked && live[g.id];
      if (c.__o !== on) { c.__o = on; c.classList.toggle('is-live', !!on); }
    });
  }

  /* ---- the loop -------------------------------------------------------------------------------- */
  function frame(now) {
    if (!S || S.ui.wrap.hidden) { if (S) S.raf = 0; return; }
    var dt = Math.min(.05, (now - (S.last || now)) / 1000); S.last = now;
    S.rect = S.ui.canvas.getBoundingClientRect();
    area();
    input(now, dt);
    if (S.mode === 'play' && S.run && !S.run.over && !S.paused) playStep(dt, now);
    else if (S.mode === 'gym' && S.run) gymStep(dt, now);
    else if (S.run && !S.paused) fx(S.run, dt);
    paint(now); hud(); chips();
    S.raf = requestAnimationFrame(frame);
  }
  function area() {
    var a = { x0: 0, x1: S.w, y0: 0, y1: S.h };
    if (S.mode === 'gym' && !S.ui.gym.hidden) {
      var r = S.ui.gym.getBoundingClientRect(), c = S.rect;
      if (r.width) { if (r.left - c.left > S.w * .4) a.x1 = r.left - c.left - 16; else a.y1 = Math.max(S.h * .4, r.top - c.top - 16); }
    }
    a.y1 = Math.min(a.y1, S.h - 56);                                              /* the gesture strip */
    S.area = a;
  }
  function resize() {
    var r = S.ui.canvas.getBoundingClientRect();
    S.dpr = Math.min(2, window.devicePixelRatio || 1);
    S.w = Math.max(1, Math.round(r.width)); S.h = Math.max(1, Math.round(r.height));
    S.minD = Math.min(S.w, S.h); S.U = clamp(S.minD / 20, 22, 46);
    S.ui.canvas.width = S.w * S.dpr; S.ui.canvas.height = S.h * S.dpr;
    S.ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    S.rect = r; area();
  }

  function begin() {
    if (!S) return;
    S.mode = 'play'; S.gym = null; S.paused = false; S.final = null;
    S.ui.gym.hidden = true; S.ui.gym.innerHTML = ''; S.ui.wrap.classList.remove('is-gym');
    S.tips.forEach(function (t) { t.src.holding = null; });
    S.sliceFrac = sliceFrac();
    S.run = newRun();
    S.ui.overlay.hidden = true; S.ui.overlay.innerHTML = '';
    S.ui.hud.classList.add('is-live'); lastHud = '';
    S.last = performance.now();
  }

  /* ---- open, close ----------------------------------------------------------------------------- */
  function intro() {
    S.mode = 'intro'; S.run = null; S.final = null; S.gym = null; S.paused = false;
    S.ui.gym.hidden = true; S.ui.gym.innerHTML = ''; S.ui.wrap.classList.remove('is-gym');
    S.ui.overlay.innerHTML = introHtml(loadStats()); S.ui.overlay.hidden = false;
    S.ui.hud.classList.remove('is-live');
    S.ui.score.textContent = '0'; S.ui.combo.textContent = 'x1'; S.ui.time.textContent = String(RUN_S);
    S.ui.nova.style.width = '0%'; S.ui.novaBox.classList.remove('is-ready'); lastHud = '';
  }
  function open() {
    if (!S) return;
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    if (window.__olvRing) __olvRing.hide();
    S.P = palette(S.ui.wrap);
    S.sliceFrac = sliceFrac();
    S.handCal = handCal();
    S.calm = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    resize();
    S.tips = [];
    intro();
    S.last = performance.now();
    if (!S.raf) S.raf = requestAnimationFrame(frame);
  }
  function close() {
    if (!S) return;
    if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
    S.run = null; S.gym = null; S.paused = false; S.mode = 'intro';
    S.ui.wrap.hidden = true;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(), w: 0, h: 0, dpr: 1, minD: 1, U: 30, run: null, final: null, raf: 0, mode: 'intro', paused: false, gym: null, gymDone: {},
      src: { h0: mkSrc('h0', true), h1: mkSrc('h1', true), m: mkSrc('m', false) }, tips: [], hf: [], hz: 0, shake: 0, flash: 0, sliceFrac: SLICE_DEF,
      area: { x0: 0, x1: 1, y0: 0, y1: 1 }, P: palette(host),
      stars: Array.from({ length: 80 }, function () { return { x: Math.random(), y: Math.random(), z: .3 + Math.random() * .9, tw: .5 + Math.random() * 2, ph: Math.random() * TAU }; }) };
    host.appendChild(S.ui.wrap);
    S.ctx = S.ui.canvas.getContext('2d');
    S.ui.back.addEventListener('click', close);
    S.ui.wrap.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('button') : null; if (!t || !S) return;
      if (t.hasAttribute('data-pp-start')) begin();
      else if (t.hasAttribute('data-pp-gym')) startGym();
      else if (t.hasAttribute('data-pp-resume')) setPaused(false);
      else if (t.hasAttribute('data-pp-quit')) { S.paused = false; finish(); }
      else if (t.hasAttribute('data-pp-gnext') && S.gym) gymGo(S.gym.i + 1);
      else if (t.hasAttribute('data-pp-gprev') && S.gym) gymGo(S.gym.i - 1);
      else if (t.hasAttribute('data-pp-skin')) {
        var st = readStore(); st.skin = +t.getAttribute('data-pp-skin'); writeStore(st);
        S.ui.wrap.querySelectorAll('[data-pp-skin]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === t)); });
      }
      else if (t.hasAttribute('data-pp-calreset')) {
        try { localStorage.removeItem(HAND_CAL); } catch (err) { /* nothing kept */ }
        document.dispatchEvent(new CustomEvent('nexora:hands-calibrated'));
        S.handCal = handCal();
        if (S.gym && GYM[S.gym.i].id === 'pinch') { GYM[S.gym.i].enter(S.gym); setCount(0); }
      }
    });
    var cv = S.ui.canvas, m = S.src.m;
    var at = function (e) { var r = cv.getBoundingClientRect(); track(m, e.clientX, e.clientY, performance.now()); m.present = true; S.rect = r; };
    cv.addEventListener('pointermove', at);
    cv.addEventListener('pointerdown', function (e) { at(e); m.down = true; m.tap = true; try { cv.setPointerCapture(e.pointerId); } catch (err) { /* fine */ } });
    S.onUp = function () { if (S) S.src.m.down = false; };
    window.addEventListener('pointerup', S.onUp);
    window.addEventListener('pointercancel', S.onUp);
    cv.addEventListener('pointerleave', function () { if (S && !S.src.m.down) S.src.m.at = 0; });
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); if (S && S.run && (S.mode === 'gym' || !S.run.over)) blast(S.run, { x: m.x - S.rect.left, y: m.y - S.rect.top }); });
    cv.addEventListener('wheel', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (!S || !S.run) return;
      var x = e.clientX - S.rect.left, y = e.clientY - S.rect.top;
      S.run.orbs.forEach(function (o) {
        if (o.type !== 'star' || o.link || Math.hypot(o.x - x, o.y - y) > o.r * 6) return;
        o.grow = Math.min(1, o.grow + clamp(Math.abs(e.deltaY) / 500, .05, .2)); o.wheelAt = performance.now();
      });
    }, { passive: false });
    S.onKey = function (e) {
      if (!S || S.ui.wrap.hidden) return;
      if (e.key === 'Escape') { close(); return; }
      var typing = e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (typing) return;
      if ((e.key === 'Enter' || e.key === ' ') && !S.ui.overlay.hidden && S.mode !== 'play') { e.preventDefault(); begin(); }
      else if (e.key === ' ' && S.run && (S.mode === 'gym' || (!S.run.over && !S.paused))) {
        e.preventDefault();
        var p = S.src.m.at ? { x: S.src.m.x - S.rect.left, y: S.src.m.y - S.rect.top } : { x: (S.area.x0 + S.area.x1) / 2, y: (S.area.y0 + S.area.y1) / 2 };
        blast(S.run, p);
      } else if (e.key === 'p' || e.key === 'P') {
        if (S.mode === 'play') setPaused(!S.paused);
        else if (S.mode === 'gym' && S.gym && GYM[S.gym.i].id === 'peace') S.gym.peace = true;
      }
    };
    document.addEventListener('keydown', S.onKey);
    S.onHands = onHandsFrame;
    document.addEventListener('nexora:hands-frame', S.onHands);
    S.onVis = function () { if (S && document.hidden && S.mode === 'play' && S.run && !S.run.over && !S.paused) setPaused(true); };
    document.addEventListener('visibilitychange', S.onVis);
    S.ro = new ResizeObserver(function () { if (S && !S.ui.wrap.hidden) resize(); });
    S.ro.observe(host);
  }
  function unmount() {
    if (!S) return;
    close();
    window.removeEventListener('pointerup', S.onUp);
    window.removeEventListener('pointercancel', S.onUp);
    document.removeEventListener('keydown', S.onKey);
    document.removeEventListener('nexora:hands-frame', S.onHands);
    document.removeEventListener('visibilitychange', S.onVis);
    if (S.ro) S.ro.disconnect();
    S.ui.wrap.remove();
    S = null;
  }

  window.__olvPop = {
    mount: mount, unmount: unmount, open: open, close: close,
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    stats: loadStats,
    begin: begin,
    gym: startGym,
    end: function () { if (S && S.run && !S.run.over && S.mode === 'play') { S.paused = false; finish(); } },      /* lets a test see the end screen without waiting a minute */
    pause: function (on) { setPaused(on == null ? !(S && S.paused) : on); },
    /* for the harness: put an object where it can be reached, still, and fill the nova */
    spawn: function (type, x, y) { if (!S || !S.run || !UPDATE[type]) return null; if (type === 'grab') S.run.well = true; spawn(S.run, type, { still: true, x: x, y: y }); return true; },
    fillNova: function () { if (S && S.run) S.run.nova = NOVA_MAX; },
    state: function () {
      if (!S) return null;
      var r = S.run || S.final, w = wellAt();
      return { open: !S.ui.wrap.hidden, mode: S.mode, running: !!(S.mode === 'play' && S.run && !S.run.over), paused: !!S.paused,
        score: r ? r.score : 0, combo: r ? r.combo : 0, pops: r ? r.pops : 0, nova: r ? r.nova : 0, novas: r ? r.novaN : 0, count: r ? r.count : null,
        orbs: S.run ? S.run.orbs.map(function (o) { return { type: o.type, x: o.x, y: o.y, r: o.r, gold: o.type === 'pinch', grow: o.grow || 0,
          a: o.a ? { x: o.a.x, y: o.a.y } : null, b: o.b ? { x: o.b.x, y: o.b.y } : null }; }) : [],
        well: S.run && S.run.well ? { x: w.x, y: w.y, r: w.r } : null,
        gym: S.gym ? { station: GYM[S.gym.i].id, i: S.gym.i, done: S.gym.done } : null,
        tips: S.tips.map(function (t) { return { id: t.id, hand: t.hand, x: t.x, y: t.y, grip: !!t.grip, pts: !!t.pts }; }),
        sliceV: sliceV(), size: { w: S.w, h: S.h } };
    }
  };
})();
