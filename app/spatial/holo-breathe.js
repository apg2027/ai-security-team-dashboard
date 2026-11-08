/* scripts/holo-relax.js */
/* SCYLAX Holo, Relaxation: what the Relaxation card opens.

   A globe that breathes, so you can breathe with it. Four seconds in while it swells, seven held
   while it hangs still and warm, eight out while it falls away: the 4-7-8 pattern, one round every
   nineteen seconds. The globe is the only instrument. The number inside it counts the seconds of
   the phase you are in, the word underneath says what to do, and a row of marks fills as the
   rounds go by. Nothing is scored and nothing is lost.

   Drawn on a canvas so it stays sharp on any monitor, in the palette the dashboard is wearing,
   cool while you draw breath and warm while you hold it.

   window.__olvBreathe = { mount, unmount, open, close, isOpen, state, stats } */
(function () {
  'use strict';

  var PHASES = [
    { id: 'in',   secs: 4, word: 'Breathe in',  hint: 'through your nose' },
    { id: 'hold', secs: 7, word: 'Hold',        hint: 'easy, no strain' },
    { id: 'out',  secs: 8, word: 'Breathe out', hint: 'through your mouth, slowly' }
  ];
  var ROUNDS = 4;                       /* the taught dose: four rounds, twice a day */
  var STORE = 'nx.breathe';
  var COOL = '#5fc9d9';
  var DOTS = 300;

  var S = null;

  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function $(sel, root) { return (root || document).querySelector(sel); }
  var lerp = function (a, b, k) { return a + (b - a) * k; };
  var ease = function (k) { return (1 - Math.cos(Math.max(0, Math.min(1, k)) * Math.PI)) / 2; };

  /* ---- the palette, read from a painted pixel: the themes speak oklch ---- */
  function readRgb(node, value, fallback) {
    var probe = el('i'); probe.style.cssText = 'position:absolute;visibility:hidden;color:' + value;
    node.appendChild(probe);
    var str = getComputedStyle(probe).color;
    probe.remove();
    try {
      var one = document.createElement('canvas'); one.width = one.height = 1;
      var x = one.getContext('2d', { willReadFrequently: true });
      x.fillStyle = str; x.fillRect(0, 0, 1, 1);
      var px = x.getImageData(0, 0, 1, 1).data;
      if (px[3]) return [px[0], px[1], px[2]];
    } catch (e) { /* the fallback will do */ }
    return fallback;
  }
  function palette(node) {
    var accent = readRgb(node, 'var(--accent)', [232, 99, 43]);
    var cool = readRgb(node, COOL, [95, 201, 217]);
    var fg = readRgb(node, 'var(--ink-foreground)', [251, 247, 242]);
    var mix = function (a, b, k) { return [Math.round(lerp(a[0], b[0], k)), Math.round(lerp(a[1], b[1], k)), Math.round(lerp(a[2], b[2], k))]; };
    var rgb = function (c, a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a == null ? 1 : a) + ')'; };
    return { accent: accent, cool: cool, fg: fg, mix: mix, rgb: rgb };
  }

  /* ---- the shell of the globe: points spread evenly over a sphere ---- */
  function shell(n) {
    var pts = [], step = Math.PI * (3 - Math.sqrt(5));
    for (var i = 0; i < n; i++) {
      var y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(Math.max(0, 1 - y * y)), a = step * i;
      pts.push({ x: Math.cos(a) * r, y: y, z: Math.sin(a) * r });
    }
    return pts;
  }

  /* ---- persistence ---- */
  function loadStats() { try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { return {}; } }
  function saveStats(v) { try { localStorage.setItem(STORE, JSON.stringify(v)); } catch (e) { /* private window */ } }

  /* ---- the view ---- */
  function build(host) {
    var wrap = el('div', 'olv-br'); wrap.hidden = true;

    var head = el('header', 'olv-br-head');
    var back = el('button', 'olv-br-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(back);
    wrap.appendChild(head);

    var canvas = el('canvas', 'olv-br-canvas'); canvas.setAttribute('aria-hidden', 'true');
    wrap.appendChild(canvas);

    var copy = el('div', 'olv-br-copy');
    copy.innerHTML =
      '<span class="olv-eyebrow" data-br-eyebrow>Four, seven, eight</span>'
      + '<h2 data-br-word>Breathe</h2>'
      + '<p data-br-hint>In through your nose for four. Hold for seven. Out through your mouth for eight.</p>'
      + '<div class="olv-br-rounds" data-br-rounds></div>'
      + '<div class="olv-br-actions"><button type="button" class="olv-br-go" data-br-go>Begin</button>'
      + '<span class="olv-br-or" data-br-or>four rounds, a little over a minute</span></div>';
    wrap.appendChild(copy);

    host.appendChild(wrap);
    return { wrap: wrap, head: head, back: back, canvas: canvas, copy: copy,
      eyebrow: $('[data-br-eyebrow]', copy), word: $('[data-br-word]', copy), hint: $('[data-br-hint]', copy),
      rounds: $('[data-br-rounds]', copy), go: $('[data-br-go]', copy), or: $('[data-br-or]', copy) };
  }

  function paintRounds() {
    var n = S.run ? S.run.round : 0;
    var html = '';
    for (var i = 0; i < ROUNDS; i++) html += '<i' + (i < n ? ' class="is-done"' : i === n && S.run ? ' class="is-now"' : '') + '></i>';
    S.ui.rounds.innerHTML = html;
  }

  function begin() {
    S.run = { t0: performance.now(), phase: 0, round: 0, done: false };
    S.ui.go.textContent = 'Stop';
    S.ui.wrap.classList.add('is-running');
    paintRounds();
  }
  function stop(finished) {
    if (!S.run) return;
    if (finished) {
      var st = loadStats();
      st.sessions = (st.sessions || 0) + 1;
      st.rounds = (st.rounds || 0) + ROUNDS;
      st.last = Date.now();
      saveStats(st);
      S.ui.eyebrow.textContent = 'Done';
      S.ui.word.textContent = 'Rest there a moment';
      S.ui.hint.textContent = 'Four rounds. Come back whenever the day gets loud.';
    } else {
      S.ui.eyebrow.textContent = 'Four, seven, eight';
      S.ui.word.textContent = 'Breathe';
      S.ui.hint.textContent = 'In through your nose for four. Hold for seven. Out through your mouth for eight.';
    }
    S.run = null;
    S.ui.go.textContent = finished ? 'Again' : 'Begin';
    S.ui.wrap.classList.remove('is-running');
    paintRounds();
    ringFeed();
  }
  function ringFeed() { if (window.__olvRing && window.__olvRing.feed) { /* the card reads the stats itself */ } }

  /* ---- where the breath is, right now ---- */
  function phaseAt(now) {
    var r = S.run;
    if (!r) return { id: 'idle', k: 0, left: 0, size: .62, word: '', hint: '' };
    var t = (now - r.t0) / 1000, i = 0;
    while (true) {
      var ph = PHASES[i % 3];
      if (t < ph.secs) {
        var k = t / ph.secs;
        var size = ph.id === 'in' ? lerp(.58, 1, ease(k)) : ph.id === 'hold' ? 1 : lerp(1, .58, ease(k));
        return { id: ph.id, k: k, left: Math.ceil(ph.secs - t), size: size, word: ph.word, hint: ph.hint, phase: i % 3 };
      }
      t -= ph.secs; i++;
      if (i >= ROUNDS * 3) return { id: 'done', k: 1, left: 0, size: .58, word: '', hint: '' };
      r.round = Math.floor(i / 3);
      r.phase = i % 3;
    }
  }

  /* ---- the drawing ---- */
  function resize() {
    if (!S) return;
    var r = S.ui.canvas.getBoundingClientRect();
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (w === S.w && h === S.h && dpr === S.dpr) return;
    S.w = w; S.h = h; S.dpr = dpr;
    S.ui.canvas.width = Math.round(w * dpr); S.ui.canvas.height = Math.round(h * dpr);
  }
  function draw(now) {
    var ctx = S.ctx, w = S.w, h = S.h, P = S.P;
    if (!w || !h) return;
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var ph = phaseAt(now);
    if (ph.id === 'done') { stop(true); ph = phaseAt(now); }

    var cx = w / 2, cy = h * .43;
    var base = Math.min(w * .21, h * .27);
    /* the breath eases the size; the colour warms towards the hold and cools again on the way out */
    var warm = ph.id === 'in' ? ph.k * .8 : ph.id === 'hold' ? .8 + Math.sin(ph.k * Math.PI) * .2 : (1 - ph.k) * .8;
    var idleWarm = .3 + Math.sin(now / 5200) * .25;
    var tone = P.mix(P.cool, P.accent, S.run ? warm : idleWarm);
    /* at rest it keeps breathing, slowly and plainly, so you can see what it is asking of you */
    var R = base * (S.run ? ph.size : .74 + Math.sin(now / 5200) * .1);

    /* the glow it sits in */
    var glow = R * 1.9;
    var g = ctx.createRadialGradient(cx, cy, R * .2, cx, cy, glow);
    g.addColorStop(0, P.rgb(tone, .26)); g.addColorStop(.45, P.rgb(tone, .07)); g.addColorStop(1, P.rgb(tone, 0));
    ctx.fillStyle = g; ctx.fillRect(cx - glow, cy - glow, glow * 2, glow * 2);

    /* the shell, turning slowly whatever the breath is doing. A wireframe reads as a body the way
       a cloud of dots never does, so the meridians and parallels carry the shape and the dots are
       only texture on it. Every segment is drawn at the brightness of its own depth, which is what
       makes it turn rather than shimmer. */
    var yaw = now / 9000, pitch = .42 + Math.sin(now / 16000) * .08;
    var cosY = Math.cos(yaw), sinY = Math.sin(yaw), cosP = Math.cos(pitch), sinP = Math.sin(pitch);
    var project = function (x, y, z) {
      var x1 = x * cosY - z * sinY, z1 = x * sinY + z * cosY;
      var y1 = y * cosP - z1 * sinP, z2 = y * sinP + z1 * cosP;
      return { x: cx + x1 * R, y: cy + y1 * R, d: (z2 + 1) / 2 };
    };
    var SEG = 48;
    ctx.lineWidth = Math.max(.7, R * .0045);
    ctx.lineCap = 'round';
    var strand = function (pointAt) {
      var prev = pointAt(0);
      for (var a = 1; a <= SEG; a++) {
        var q = pointAt(a / SEG), d = (prev.d + q.d) / 2;
        ctx.strokeStyle = P.rgb(tone, .04 + d * d * .46);
        ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        prev = q;
      }
    };
    [-.78, -.45, 0, .45, .78].forEach(function (lat) {
      var rr = Math.sqrt(Math.max(0, 1 - lat * lat));
      strand(function (t) { var a = t * 6.2832; return project(Math.cos(a) * rr, lat, Math.sin(a) * rr); });
    });
    for (var mi = 0; mi < 6; mi++) {
      var lon = mi / 6 * Math.PI;
      (function (lon) {
        strand(function (t) { var a = t * 6.2832; return project(Math.cos(a) * Math.cos(lon), Math.sin(a), Math.cos(a) * Math.sin(lon)); });
      })(lon);
    }
    /* the texture on it */
    for (var i = 0; i < S.pts.length; i++) {
      var p = S.pts[i], q2 = project(p.x, p.y, p.z);
      if (q2.d < .5) continue;                        /* the far side stays quiet */
      ctx.fillStyle = P.rgb(tone, (q2.d - .5) * .9);
      ctx.beginPath(); ctx.arc(q2.x, q2.y, Math.max(.5, (R / base) * .9), 0, 6.2832); ctx.fill();
    }
    /* the edge of the sphere, so it holds together */
    ctx.lineWidth = Math.max(.8, R * .006);
    ctx.strokeStyle = P.rgb(tone, .34);
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.stroke();

    /* the phase, as an arc around the globe */
    if (S.run) {
      var ringR = base * 1.2;
      ctx.lineWidth = Math.max(1.4, base * .011);
      ctx.strokeStyle = P.rgb(P.fg, .1);
      ctx.beginPath(); ctx.arc(cx, cy, ringR, 0, 6.2832); ctx.stroke();
      ctx.strokeStyle = P.rgb(tone, .95);
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(cx, cy, ringR, -Math.PI / 2, -Math.PI / 2 + ph.k * 6.2832); ctx.stroke();
      /* the seconds left, inside */
      ctx.fillStyle = P.rgb(P.fg, .96);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var size = Math.round(base * .5);
      ctx.font = '400 ' + size + 'px ' + (S.font || 'serif');
      ctx.shadowColor = P.rgb(tone, .5); ctx.shadowBlur = size * .5;
      ctx.fillText(String(ph.left), cx, cy + size * .02);
      ctx.shadowBlur = 0;
    }

    /* the words follow the breath */
    if (S.run && S.word !== ph.word) {
      S.word = ph.word;
      S.ui.word.textContent = ph.word;
      S.ui.hint.textContent = ph.hint;
      S.ui.eyebrow.textContent = 'Round ' + (S.run.round + 1) + ' of ' + ROUNDS;
      S.ui.wrap.setAttribute('data-phase', ph.id);
      paintRounds();
    }
  }
  function loop(now) {
    if (!S || S.ui.wrap.hidden) { if (S) S.raf = 0; return; }
    resize();
    draw(now);
    S.raf = requestAnimationFrame(loop);
  }

  /* ---- open and close ---- */
  function open() {
    if (!S) return;
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    if (window.__olvRing) __olvRing.hide();
    S.P = palette(S.host || document.body);
    S.font = (getComputedStyle(S.host || document.body).getPropertyValue('--font-display') || '').trim() || 'serif';
    S.run = null; S.word = null;
    S.ui.wrap.removeAttribute('data-phase');
    S.ui.go.textContent = 'Begin';
    var st = loadStats();
    S.ui.or.textContent = st.sessions ? 'four rounds · ' + st.sessions + (st.sessions === 1 ? ' session so far' : ' sessions so far') : 'four rounds, a little over a minute';
    paintRounds();
    resize();
    if (!S.raf) S.raf = requestAnimationFrame(loop);
  }
  function close() {
    if (!S) return;
    if (S.raf) { cancelAnimationFrame(S.raf); S.raf = 0; }
    S.run = null;
    S.ui.wrap.hidden = true;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), w: 0, h: 0, dpr: 1, pts: shell(DOTS), run: null, raf: 0 };
    S.ctx = S.ui.canvas.getContext('2d');
    S.ui.back.addEventListener('click', close);
    S.ui.go.addEventListener('click', function () { if (S.run) stop(false); else begin(); });
    S.onKey = function (e) {
      if (!S || S.ui.wrap.hidden) return;
      if (e.key === 'Escape') { if (S.run) stop(false); else close(); }
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (S.run) stop(false); else begin(); }
    };
    document.addEventListener('keydown', S.onKey);
    S.ro = new ResizeObserver(function () { if (S && !S.ui.wrap.hidden) resize(); });
    S.ro.observe(host);
  }
  function unmount() {
    if (!S) return;
    close();
    document.removeEventListener('keydown', S.onKey);
    if (S.ro) S.ro.disconnect();
    S.ui.wrap.remove();
    S = null;
  }

  window.__olvBreathe = {
    mount: mount, unmount: unmount, open: open, close: close,
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    stats: loadStats,
    begin: begin,
    state: function () {
      if (!S) return null;
      var ph = S.run ? phaseAt(performance.now()) : null;
      return { open: !S.ui.wrap.hidden, running: !!S.run, phase: ph ? ph.id : null, left: ph ? ph.left : 0,
        size: ph ? +ph.size.toFixed(3) : 0, round: S.run ? S.run.round : 0, rounds: ROUNDS, size2: [S.w, S.h, S.dpr] };
    }
  };
})();
