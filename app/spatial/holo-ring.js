/* scripts/holo-ring.js */
/* SCYLAX Holo, the ring (prefix olv-carousel): what the stage shows once the gate is passed.

   A tilted holographic ring, split into segments, one per thing you can reach: Crew, Missions,
   Docs, Dashboard, Health, Chat. Each segment carries a standing glass card with a
   luminous icon, a live pie and its numbers. The ring spins; the segment at the front is the one
   in hand. For now the mouse spins it (drag sideways, the wheel, the arrows, the keyboard); the
   two-hand gesture arrives when the function is wired. Design only: nothing opens yet.

   window.__olvRing = { show, hide, select, spinBy, state } */
(function () {
  'use strict';

  var TILT = 64;            /* degrees the ring plane leans away from the viewer */
  var STRETCH = 1.36;       /* the floor is an oval, this much wider than it is deep (matches scaleX in the css) */
  var R = 306;              /* radius of the card track on the plane, px */
  var GAP = 3.2;            /* degrees of dark between wedges */
  var SEGS = [
    { id: 'crew', label: 'Crew', eyebrow: 'Your agents', icon: 'crew' },
    { id: 'missions', label: 'Missions', eyebrow: 'Approve, track, deliver', icon: 'missions' },
    { id: 'docs', label: 'Docs', eyebrow: 'What the crew writes', icon: 'archive' },
    { id: 'board', label: 'Dashboard', eyebrow: 'Every tab, on glass', icon: 'board' },
    { id: 'health', label: 'Health', eyebrow: 'The machine', icon: 'health' },
    { id: 'chat', label: 'Chat', eyebrow: 'A line to every specialist', icon: 'chat' },
    { id: 'game', label: 'Game', eyebrow: 'Destress', icon: 'game' },
    { id: 'pop', label: 'Pop', eyebrow: 'A gym for your hands', icon: 'pop' },
    { id: 'relax', label: 'Breathe', eyebrow: 'Four, seven, eight', icon: 'relax' }
  ];
  var ICONS = {
    crew: '<circle cx="12" cy="8" r="3.2"/><path d="M5.5 19.5c.6-3.4 3.1-5.3 6.5-5.3s5.9 1.9 6.5 5.3"/><circle cx="4.5" cy="10" r="1.8"/><circle cx="19.5" cy="10" r="1.8"/>',
    missions: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.2"/><circle cx="12" cy="12" r="1" fill="currentColor"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/>',
    docs: '<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20V3.5z"/><path d="M14 3.5v4h4"/><path d="M9.5 12h5M9.5 15.5h5M9.5 8.8h2"/>',
    archive: '<rect x="3.5" y="4.5" width="17" height="5" rx="1"/><path d="M5 9.5v9a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-9"/><path d="M10 13h4"/>',
    board: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M9 9.5v10"/><path d="M12 13h5M12 16h3"/>',
    health: '<path d="M2.5 12h4l2-5 3 10 2.5-7 1.5 2h6"/><path d="M12 21s-7-4.4-8.6-9.4"/>',
    chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z"/><path d="M8 9h8M8 12.5h5"/>',
    game: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/><path d="M12 14.2V20.5M10 11.2L3.6 9.6M14 11.2l6.4-1.6"/>',
    pop: '<circle cx="9" cy="14.5" r="4.6"/><circle cx="16.5" cy="8" r="3" opacity=".7"/><path d="M18.4 15.2l1.6 1.6M20 13.6v-1.8M19.2 19.2l1.4 1.2"/>',
    relax: '<circle cx="12" cy="12" r="2.6"/><circle cx="12" cy="12" r="6.4" opacity=".6"/><circle cx="12" cy="12" r="10" opacity=".3"/>'
  };

  var S = null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
  function svgEl(tag, attrs) { var n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (var k in attrs) n.setAttribute(k, attrs[k]); return n; }
  function polar(cx, cy, r, deg) { var a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function wedgePath(cx, cy, r1, r2, a0, a1) {
    var p0 = polar(cx, cy, r2, a0), p1 = polar(cx, cy, r2, a1), p2 = polar(cx, cy, r1, a1), p3 = polar(cx, cy, r1, a0);
    var big = a1 - a0 > 180 ? 1 : 0;
    return 'M' + p0.join(' ') + ' A' + r2 + ' ' + r2 + ' 0 ' + big + ' 1 ' + p1.join(' ') + ' L' + p2.join(' ') + ' A' + r1 + ' ' + r1 + ' 0 ' + big + ' 0 ' + p3.join(' ') + 'Z';
  }
  function norm(a) { a = a % 360; if (a < 0) a += 360; return a; }

  /* A wedge label is set along an arc, and an arc has a length. A word longer than its own arc is
       simply cut off at both ends, which is how DASHBOARD was reading as ASHBOAR. Each label
       gives up its letter spacing, and then a little of its size, until it fits inside its own
       wedge, so no word added later can be clipped either. */
  function fitLabels() {
    if (!S || !S.ui) return;
    S.ui.wedges.forEach(function (g) {
      var tp = g._tpath, arcEl = document.getElementById(g._arc);
      if (!tp || !arcEl || !tp.getComputedTextLength) return;
      var room = arcEl.getTotalLength();
      if (!room) return;
      var text = tp.parentNode;
      var spacing = .32, size = 14;
      text.style.letterSpacing = spacing + 'em';
      text.style.fontSize = size + 'px';
      var len = function () { try { return tp.getComputedTextLength(); } catch (e) { return 0; } };
      if (!len()) return;
      while (len() > room && spacing > .06) { spacing -= .04; text.style.letterSpacing = spacing.toFixed(2) + 'em'; }
      while (len() > room && size > 10.5) { size -= .5; text.style.fontSize = size + 'px'; }
    });
  }

  /* ---- live numbers for the cards --------------------------------------------------------- */
  function facts() {
    var roster = window.NX ? NX.roster() : [];
    var working = roster.filter(function (a) { return a.status === 'working' || a.status === 'busy'; }).length;
    var today = roster.filter(function (a) { return a.status === 'working' || (a.last_active && Date.now() / 1000 - a.last_active < 86400); }).length;
    var m = S.missions || [], d = S.docs || [], h = S.health;
    var by = function (list, key, val) { return list.filter(function (x) { return x[key] === val; }).length; };
    var running = by(m, 'status', 'running'), waiting = by(m, 'status', 'awaiting_approval') + by(m, 'status', 'review'), done = by(m, 'status', 'delivered');
    var open = window.__nexoraAgentChat ? window.__nexoraAgentChat.list() : [];
    var unread = open.reduce(function (t, c) { return t + (c.unread || 0); }, 0);
    /* a partial answer from the machine must not throw, so every nested read is guarded */
    var hp = (h && h.cpu && h.cpu.pct != null) ? Math.round(h.cpu.pct) : 0;
    return {
      crew: { n: roster.length, unit: 'agents', line: 'Talk to the crew', action: true, pie: [working, Math.max(0, today - working), Math.max(0, roster.length - today)], legend: ['Working', 'Active', 'Ready'] },
      missions: { n: m.length, unit: 'missions', line: 'Open the board', action: true, pie: [running, waiting, done, Math.max(0, m.length - running - waiting - done)], legend: ['Running', 'Need you', 'Delivered', 'Other'] },
      docs: { n: d.length, unit: 'documents', line: 'Open the archive', action: true, pie: [by(d, 'status', 'Delivered'), by(d, 'status', 'In review'), Math.max(0, d.length - by(d, 'status', 'Delivered') - by(d, 'status', 'In review'))], legend: ['Delivered', 'In review', 'Saved'] },
      board: { n: 10, unit: 'workspaces', line: 'Cockpit to Settings, on glass', pie: [4, 3, 3], legend: ['Run', 'Read', 'Manage'] },
      health: { n: hp, unit: '% processor', line: 'Open the vitals', action: true, pie: [hp, 100 - hp], legend: ['Busy', 'Free'] },
      chat: { n: open.length, unit: 'open chats', line: unread ? unread + ' unread' : 'every specialist, one line each', pie: [unread, Math.max(1, open.length - unread), 15 - open.length], legend: ['Unread', 'Open', 'Quiet'] },
      pop: (function () { var p = window.__olvPop ? __olvPop.stats() : {};
        return { n: p.best || 0, unit: p.best ? 'points, your best' : 'points so far', line: p.plays ? 'Play again' : 'Eight gestures', action: true,
          pie: [1, 1, 1, 1], legend: ['Touch & pinch', 'Slice & grab', 'Push & stretch', 'Fist & peace'] }; })(),
      relax: (function () { var r = window.__olvBreathe ? __olvBreathe.stats() : {};
        return { n: r.rounds || 0, unit: 'breaths taken', line: r.sessions ? 'Breathe again' : 'Breathe', action: true,
          pie: [4, 7, 8], legend: ['In 4', 'Hold 7', 'Out 8'] }; })(),
      game: (function () { var g = window.__olvArcade ? __olvArcade.stats() : {}; return { n: g.best ? +g.best.toFixed(1) : 0, unit: g.best ? 'km, your best run' : 'km so far', line: g.best ? 'Drive again' : 'Hold the wheel', action: true, pie: g.runs ? [g.cores || 0, g.near || 0, Math.max(1, g.runs)] : [1], legend: g.runs ? ['Cores', 'Near misses', 'Runs'] : ['Slipstream'] }; })(),
    };
  }

  /* ---- build ---------------------------------------------------------------------------------- */
  function pieSvg(values, size) {
    var total = values.reduce(function (t, v) { return t + v; }, 0) || 1;
    var r = size / 2 - 4.5, c = size / 2, circ = 2 * Math.PI * r, off = 0;
    var svg = svgEl('svg', { viewBox: '0 0 ' + size + ' ' + size, class: 'olv-pie' });
    svg.appendChild(svgEl('circle', { cx: c, cy: c, r: r, class: 'olv-pie-track' }));
    values.forEach(function (v, i) {
      var len = circ * v / total;
      var ring = svgEl('circle', { cx: c, cy: c, r: r, class: 'olv-pie-slice s' + i, 'stroke-dasharray': len.toFixed(2) + ' ' + (circ - len).toFixed(2), 'stroke-dashoffset': (-off).toFixed(2), transform: 'rotate(-90 ' + c + ' ' + c + ')' });
      svg.appendChild(ring);
      off += len;
    });
    return svg;
  }

  function build(host) {
    var n = SEGS.length, step = 360 / n;
    var scene = el('div', 'olv-carousel-scene');
    var plane = el('div', 'olv-carousel-plane');
    /* the ring itself: wedges, an inner dashed ring and an outer hairline, all on the tilted plane */
    /* The mark painted on the floor: it lies in the plane, so the tilt foreshortens it the way a
       letter painted on a helipad is foreshortened from the cockpit. Its own SVG, which does not
       turn with the ring, so the N always reads upright however far the ring is spun. */
    var pad = svgEl('svg', { viewBox: '0 0 800 800', class: 'olv-carousel-pad' });
    pad.appendChild(svgEl('circle', { cx: 400, cy: 400, r: 168, class: 'olv-pad-ring' }));
    pad.appendChild(svgEl('circle', { cx: 400, cy: 400, r: 150, class: 'olv-pad-ring is-inner' }));
    for (var t = 0; t < 8; t++) {
      var a = t * 45, p1 = polar(400, 400, 150, a), p2 = polar(400, 400, 168, a);
      pad.appendChild(svgEl('line', { x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], class: 'olv-pad-tick' }));
    }
    /* the name, lying on the floor towards the back of the pad so the front card does not stand on it */
    var n = svgEl('text', { x: 400, y: 288, class: 'olv-pad-letter', 'text-anchor': 'middle', 'dominant-baseline': 'central' });
    n.textContent = 'SCYLAX';
    pad.appendChild(n);
    plane.appendChild(pad);

    var svg = svgEl('svg', { viewBox: '0 0 800 800', class: 'olv-carousel-ring' });
    svg.appendChild(svgEl('circle', { cx: 400, cy: 400, r: 372, class: 'olv-ring-outer' }));
    svg.appendChild(svgEl('circle', { cx: 400, cy: 400, r: 250, class: 'olv-ring-inner' }));
    svg.appendChild(svgEl('circle', { cx: 400, cy: 400, r: 169, class: 'olv-ring-core' }));
    var wedges = [];
    SEGS.forEach(function (seg, i) {
      var a0 = i * step + GAP / 2, a1 = (i + 1) * step - GAP / 2;
      var g = svgEl('g', { class: 'olv-wedge', 'data-seg': seg.id });
      g.appendChild(svgEl('path', { d: wedgePath(400, 400, 272, 352, a0, a1), class: 'olv-wedge-fill' }));
      g.appendChild(svgEl('path', { d: wedgePath(400, 400, 345, 352, a0, a1), class: 'olv-wedge-lip' }));
      /* the label runs along the outer edge of its wedge */
      var mid = (a0 + a1) / 2, pa = polar(400, 400, 307, a0 + 6), pb = polar(400, 400, 307, a1 - 6);
      var pa2 = polar(400, 400, 318, a1 - 6), pb2 = polar(400, 400, 318, a0 + 6);
      g.appendChild(svgEl('path', { id: 'olv-wedge-text-' + i, d: 'M' + pa.join(' ') + ' A307 307 0 0 1 ' + pb.join(' '), fill: 'none' }));
      g.appendChild(svgEl('path', { id: 'olv-wedge-text-r' + i, d: 'M' + pa2.join(' ') + ' A318 318 0 0 0 ' + pb2.join(' '), fill: 'none' }));
      var t = svgEl('text', { class: 'olv-wedge-label' });
      var tpath = svgEl('textPath', { href: '#olv-wedge-text-' + i, startOffset: '50%', 'text-anchor': 'middle' });
      tpath.textContent = seg.label.toUpperCase();
      t.appendChild(tpath); g.appendChild(t);
      g._mid = mid; g._tpath = tpath; g._near = false; g._arc = 'olv-wedge-text-' + i;
      var tick = polar(400, 400, 272, mid), tick2 = polar(400, 400, 259, mid);
      g.appendChild(svgEl('line', { x1: tick[0], y1: tick[1], x2: tick2[0], y2: tick2[1], class: 'olv-wedge-tick' }));
      svg.appendChild(g);
      wedges.push(g);
    });
    plane.appendChild(svg);
    /* the standing cards, one per segment */
    var cards = SEGS.map(function (seg) {
      var c = el('div', 'olv-card');
      c.dataset.seg = seg.id;
      c.innerHTML = '<div class="olv-card-glass">'
        + '<svg class="olv-card-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' + ICONS[seg.icon] + '</svg>'
        + '<div class="olv-card-pie" data-pie></div>'
        + '<b class="olv-card-n" data-n>—</b><small class="olv-card-unit" data-unit></small>'
        + '<span class="olv-card-line" data-line></span>'
        + '</div><span class="olv-card-beam" aria-hidden="true"></span>';
      return c;
    });
    /* The cards do not live on the 3D plane. Anything inside a perspective context is rasterised at
       1x by Chrome and then upscaled, which on a scaled display (device pixel ratio above 1) turns
       every card into a soft, stretched picture. A card faces the viewer flat, so its 3D placement
       is exactly a 2D position plus a uniform scale. Two invisible anchors per card ride the plane
       at the card's foot; each frame their real screen positions are read back and the card is
       placed in a flat layer at the same spot, at the same size, pixel for pixel, but drawn sharp. */
    var anchors = SEGS.map(function () {
      var a = el('i', 'olv-anchor'), b = el('i', 'olv-anchor');
      plane.appendChild(a); plane.appendChild(b);
      return [a, b];
    });
    scene.appendChild(plane);
    host.appendChild(scene);
    var deck = el('div', 'olv-cards');
    cards.forEach(function (c) { deck.appendChild(c); });
    host.appendChild(deck);
    var prev = el('button', 'olv-carousel-nav is-prev', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', 'Spin the ring left');
    var next = el('button', 'olv-carousel-nav is-next', '›'); next.type = 'button'; next.setAttribute('aria-label', 'Spin the ring right');
    host.appendChild(prev); host.appendChild(next);
    var caption = el('div', 'olv-carousel-caption');
    caption.innerHTML = '<span class="olv-eyebrow" data-cap-eyebrow></span><h2 class="olv-carousel-title" data-cap-title></h2><p data-cap-line></p><span class="olv-carousel-hint">Spin the ring · the card in front is yours · by hand: hold still on it to open it, pinch and move to spin</span>';
    host.appendChild(caption);
    return { scene: scene, plane: plane, svg: svg, pad: pad, wedges: wedges, cards: cards, anchors: anchors, deck: deck, prev: prev, next: next, caption: caption, step: step };
  }

  /* ---- layout every frame ----------------------------------------------------------------------- */
  /* the ring is sized from the stage: 80% of its width, unless the height caps it. At scale 1 the
     wedges span 856 px on screen; the near edge sits 154 px below the plane centre (times 1.15 for
     the perspective), the far edge 154 px above (times .85). */
  /* The ring is measured against the dark frame it sits in, in BOTH directions. Every few frames
     the real bounding box of the wedges and the standing cards is read back and compared to the
     frame: it may take 82% of the width and all of the band between the header and the caption,
     whichever is tighter. The same box is then centred in that band. So a wide short monitor and a
     square one show the same picture, just bigger or smaller. */
  function fit() {
    var W = S.host.clientWidth, H = S.host.clientHeight;
    if (!W || !H) return;
    var key = W + 'x' + H;
    if (S.fitKey !== key) {
      S.fitKey = key; S.fitN = 0; S.fitStable = false; fitLabels();
      S.scale = Math.max(.35, (0.8 * W) / 856);
      S.top = Math.round(H * (W < 760 ? .52 : .46));
      apply(); return;
    }
    if (S.fitStable || (S.fitN++ % 3)) return;
    var s = S.host.getBoundingClientRect();
    var rects = S.ui.wedges.map(function (g) { return g.firstChild.getBoundingClientRect(); })
      .concat(S.ui.cards.map(function (c) { return c.getBoundingClientRect(); }));
    var L = Math.min.apply(null, rects.map(function (r) { return r.left; }));
    var Rr = Math.max.apply(null, rects.map(function (r) { return r.right; }));
    var T = Math.min.apply(null, rects.map(function (r) { return r.top; }));
    var B = Math.max.apply(null, rects.map(function (r) { return r.bottom; }));
    var bw = Math.max(1, Rr - L), bh = Math.max(1, B - T);
    var capTop = S.ui.caption.getBoundingClientRect().top - s.top;
    /* the band starts under the stage header wherever that sits, so the ring follows the stage's
       own margins instead of a number baked in here */
    var top = document.querySelector('.olv-top');
    var bandTop = top ? Math.round(top.getBoundingClientRect().bottom - s.top) + (W < 760 ? 10 : 18) : (W < 760 ? 86 : 100);
    var bandBottom = Math.max(bandTop + 120, capTop - 14);  /* above the caption */
    var availH = bandBottom - bandTop;
    /* the intended picture: the ring and its cards take about two thirds of the frame's
       width and four fifths of the band, with air around them, on every monitor */
    var kW = ((W < 760 ? .96 : .70) * W) / bw;
    var kH = (0.80 * availH) / bh;
    var k = Math.min(kW, kH);
    var dTop = (bandTop + availH / 2) - ((T + B) / 2 - s.top);
    if (Math.abs(k - 1) < .012 && Math.abs(dTop) < 3) { S.fitStable = true; return; }
    S.scale = Math.max(.3, Math.min(4, S.scale * Math.pow(Math.min(1.3, Math.max(.75, k)), .85)));
    S.top = Math.round(S.top + dTop * .6);
    apply();
    function apply() {
      /* the size goes into the layout, not into a transform: a transform scale would blow up one
         small rendering of the ring, which is soft on a big monitor. --k makes every card, dial and
         label draw at its real size, so it stays sharp at any resolution. */
      S.ui.plane.style.setProperty('--k', S.scale.toFixed(4));
      S.ui.deck.style.setProperty('--k', S.scale.toFixed(4));     /* the cards read the same size */
      S.ui.scene.style.top = S.top + 'px';
      /* the camera moves back as the ring grows. With a fixed 1400px perspective a big ring sat
         far closer to the lens than a small one, so a 2K monitor got a steeper tilt, a magnified,
         soft near edge and a different picture altogether. Scaling the distance with the ring
         keeps the geometry identical at every size. */
      S.ui.scene.style.perspective = Math.round(1400 * S.scale) + 'px';
      S.ui.scene.style.perspectiveOrigin = '50% ' + Math.round(-160 * S.scale) + 'px';
    }
  }
  function layout() {
    if (!S || !S.ui || S.host.hidden) return;
    fit();
    var ui = S.ui, n = SEGS.length, step = ui.step;
    /* ease the spin toward its target unless a drag holds it */
    if (!S.drag) { var d = S.target - S.spin; if (Math.abs(d) < .02) S.spin = S.target; else S.spin += d * .12; }
    /* the floor is drawn at twice its size and shown at half. Under a perspective transform Chrome
       rasterises the layer at plain layout resolution and then stretches its near edge, which reads
       soft; drawing it oversized gives the compositor a sharper texture. Same geometry exactly. */
    ui.svg.style.transform = 'rotate(' + S.spin + 'deg) scale(.5)';
    /* the floor turns against the ring: spin the ring right and the mark rolls left. Measured from
       where the ring rests, so the mark starts square and only moves once you turn the ring. */
    if (ui.pad) ui.pad.style.transform = 'rotate(' + (S.spin0 - S.spin).toFixed(2) + 'deg) scale(.5)';
    /* a label on the near half of the ring flips to its reversed path so it reads upright */
    ui.wedges.forEach(function (g, i) {
      var a = norm(g._mid + S.spin), near = a > 90 && a < 270;
      if (near !== g._near) { g._near = near; g._tpath.setAttribute('href', '#olv-wedge-text-' + (near ? 'r' : '') + i); }
    });
    var frontIdx = -1, best = -1;
    /* the anchors sit where the card's centre used to be placed on the plane: one at the point, one
       10 plane-px to its right, so the distance between them on screen is the perspective
       magnification at that spot. All anchors are written first and read after, one layout per frame. */
    var angles = ui.cards.map(function (card, i) {
      var a = norm(i * step + S.spin);                      /* 0 = far side, 180 = nearest the viewer */
      var base = 'translate(-50%,-50%) rotate(' + a + 'deg) translateY(' + (-R * S.scale).toFixed(1) + 'px) rotate(' + (-a) + 'deg)';
      ui.anchors[i][0].style.transform = base;
      ui.anchors[i][1].style.transform = base + ' translateX(10px)';
      return a;
    });
    var hostBox = S.host.getBoundingClientRect();
    var placed = ui.cards.map(function (card, i) {
      var r0 = ui.anchors[i][0].getBoundingClientRect(), r1 = ui.anchors[i][1].getBoundingClientRect();
      /* the anchors ride the stretched floor; the cards themselves must not stretch */
      return { mag: Math.max(.05, ((r1.left + r1.width / 2) - (r0.left + r0.width / 2)) / 10 / STRETCH),
        x: r0.left + r0.width / 2 - hostBox.left, y: r0.top + r0.height / 2 - hostBox.top };
    });
    ui.cards.forEach(function (card, i) {
      var depth = (1 - Math.cos(angles[i] * Math.PI / 180)) / 2;     /* 0 far, 1 near */
      var sc = .58 + .42 * depth, q = placed[i];
      /* the card stands ON the ring: lifted by half its height, so nothing on the plane draws over it */
      card.style.transform = 'translate(' + q.x.toFixed(1) + 'px,' + q.y.toFixed(1) + 'px) translate(-50%,-50%) scale(' + (q.mag * sc).toFixed(4) + ') translateY(-46%)';
      card.style.opacity = (.42 + .58 * depth).toFixed(3);
      card.style.zIndex = String(10 + Math.round(depth * 100));
      if (depth > best) { best = depth; frontIdx = i; }
    });
    if (frontIdx !== S.front) {
      S.front = frontIdx;
      ui.cards.forEach(function (c, i) { c.classList.toggle('is-front', i === frontIdx); });
      ui.wedges.forEach(function (w, i) { w.classList.toggle('is-front', i === frontIdx); });
      paintCaption();
    }
  }

  function paintCaption() {
    if (!S || S.front < 0) return;
    var seg = SEGS[S.front], f = facts()[seg.id];
    $('[data-cap-eyebrow]', S.ui.caption).textContent = seg.eyebrow;
    $('[data-cap-title]', S.ui.caption).textContent = seg.label;
    var facts_ = facts()[seg.id];
    var detail = seg.id === 'health'
      ? ((S.health && S.health.memory && S.health.processes) ? Math.round(S.health.memory.pct) + '% memory · ' + S.health.processes.count + ' processes' : 'reading the machine')
      : seg.id === 'docs'
      ? (S.docs || []).reduce(function (t, x) { return t + (+x.words || 0); }, 0).toLocaleString() + ' words'
      : seg.id === 'missions'
      ? (S.missions || []).filter(function (x) { return x.status === 'running'; }).length + ' running · '
        + (S.missions || []).filter(function (x) { return x.status === 'awaiting_approval' || x.status === 'review' || x.status === 'blocked'; }).length + ' need you'
      : seg.id === 'crew'
      ? (window.NX ? NX.roster().filter(function (a) { return a.status === 'working' || a.status === 'busy'; }).length : 0) + ' working · '
        + (window.NX ? NX.roster().filter(function (a) { return a.status === 'working' || a.status === 'active' || a.status_label === 'Active today' || (a.last_active && Date.now() / 1000 - a.last_active < 86400); }).length : 0) + ' active today'
      : facts_.line;
    $('[data-cap-line]', S.ui.caption).textContent = f.n + ' ' + f.unit + ' · ' + detail;
  }

  function paintCards() {
    if (!S || !S.ui) return;
    var F = facts();
    S.ui.cards.forEach(function (card, i) {
      var f = F[SEGS[i].id];
      $('[data-n]', card).textContent = String(f.n);
      $('[data-unit]', card).textContent = f.unit;
      var lineEl = $('[data-line]', card);
      lineEl.textContent = f.line;
      lineEl.classList.toggle('is-action', !!f.action);   /* an action reads as something to press */
      var pieHost = $('[data-pie]', card);
      var sig = f.pie.join(',');
      if (pieHost.dataset.sig !== sig) { pieHost.dataset.sig = sig; pieHost.replaceChildren(pieSvg(f.pie, 88)); }
    });
    paintCaption();
  }

  /* ---- spin control: drag, wheel, arrows, keys --------------------------------------------- */
  function snap() {
    var step = S.ui.step;
    S.target = Math.round(S.spin / step) * step;
  }
  /* what a segment opens. Only the crew has its own view so far; the rest will follow. */
  function activate(id) {
    document.dispatchEvent(new CustomEvent('nexora:holo-open', { detail: { id: id } }));
    if (id === 'crew' && window.__olvOrbit) __olvOrbit.open();
    if (id === 'missions' && window.__olvMissions) __olvMissions.open();
    if (id === 'docs' && window.__olvArchive) __olvArchive.open();
    if (id === 'health' && window.__olvVitals) __olvVitals.open();
    if (id === 'game' && window.__olvArcade) __olvArcade.open();
    if (id === 'pop' && window.__olvPop) __olvPop.open();
    if (id === 'relax' && window.__olvBreathe) __olvBreathe.open();
    if (id === 'board' && window.__olvBoard) __olvBoard.open();
    if (id === 'chat' && window.__olvTalk) __olvTalk.open();
  }
  function select(i) {
    var step = S.ui.step, n = SEGS.length;
    var want = 180 - i * step;                       /* the spin that brings segment i to the front */
    var k = Math.round((S.spin - want) / 360);         /* the equivalent nearest to where we are */
    S.target = want + k * 360;
  }
  function spinBy(dir) { S.target = Math.round(S.target / S.ui.step) * S.ui.step + dir * S.ui.step; }
  function wire() {
    var host = S.host, ui = S.ui;
    host.addEventListener('pointerdown', function (e) {
      if (!S) return;
      if (e.target.closest('.olv-carousel-nav')) return;
      /* While the ring is already on its way to a card you asked for, a press does not grab it.
         A held press freezes the easing, and a hand held over the ring presses again every time
         it dwells, so the ring crawled the last few degrees and the open timer gave up before it
         arrived. Those few seconds belong to the card that was asked for. */
      if (S.opening != null && Math.abs(S.spin - S.target) > 2) return;
      S.drag = { x0: e.clientX, spin0: S.spin, moved: 0, card: e.target.closest('.olv-card') };
      try { host.setPointerCapture(e.pointerId); } catch (err) { /* a hand's synthetic pointer has no capture */ }
    });
    host.addEventListener('pointermove', function (e) {
      if (!S || !S.drag) return;
      var dx = e.clientX - S.drag.x0;
      S.drag.moved = Math.max(S.drag.moved, Math.abs(dx));
      S.spin = S.drag.spin0 + dx * .28;
    });
    var up = function () {
      if (!S || !S.drag) return;
      var d = S.drag; S.drag = null;
      if (d.moved < 14 && d.card) {
        var i = ui.cards.indexOf(d.card);
        /* One tap opens a card. If it is not at the front yet it comes round first, then opens.
           While it is coming round, a press on anything else is ignored. Without that the ring
           never arrives: a hand held still over a side card presses it, the ring starts turning,
           the next card slides under the same finger and is pressed in turn, and each new press
           cancels the open the last one was waiting on. The ring then walks card by card for as
           long as the hand is up and opens nothing. Two quick mouse clicks did the same. */
        if (S.opening != null && Math.abs(S.spin - S.target) > 2) return;
        if (i === S.front) activate(SEGS[i].id);
        else {
          select(i);
          S.opening = i;
          clearInterval(S.openTimer);
          var waited = 0, timer;
          /* the timer holds its own handle: leaving the page clears S, and reaching through it for
             the handle to cancel itself threw every tick until the interval was garbage */
          timer = S.openTimer = setInterval(function () {   /* opens the moment the ring has settled on it */
            waited += 60;
            if (!S || waited > 8000) { if (S) S.opening = null; return clearInterval(timer); }
            if (S.front === i && Math.abs(S.spin - S.target) < 2) { clearInterval(timer); S.opening = null; activate(SEGS[i].id); }
          }, 60);
        }
        return;
      }
      snap();
    };
    host.addEventListener('pointerup', up);
    host.addEventListener('pointercancel', function () { if (!S || !S.drag) return; S.drag = null; snap(); });
    host.addEventListener('wheel', function (e) { if (Math.abs(e.deltaX) + Math.abs(e.deltaY) < 2) return; e.preventDefault(); spinBy((e.deltaX || e.deltaY) > 0 ? -1 : 1); }, { passive: false });
    ui.prev.addEventListener('click', function () { spinBy(1); });
    ui.next.addEventListener('click', function () { spinBy(-1); });
    S.onKey = function (e) { if (host.hidden) return; if (e.key === 'ArrowLeft') spinBy(1); else if (e.key === 'ArrowRight') spinBy(-1); };
    document.addEventListener('keydown', S.onKey);
  }

  /* ---- lifecycle -------------------------------------------------------------------------------- */
  function mount(host) {
    host.setAttribute('data-hands-orbit', 'ring');
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fitLabels(); });        /* to the Hands layer: pinch here is a drag, not a scroll */
    S = { host: host, ui: null, spin: 0, target: 0, drag: null, front: -1, opening: null, missions: [], docs: [], health: null };
    S.ui = build(host);
    select(0);
    S.spin = S.target;
    S.spin0 = S.spin;
    wire();
    paintCards();
    var tick = function () { if (!S) return; layout(); S.raf = requestAnimationFrame(tick); };
    S.raf = requestAnimationFrame(tick);
  }
  function unmount() {
    if (!S) return;
    cancelAnimationFrame(S.raf);
    document.removeEventListener('keydown', S.onKey);
    S.host.replaceChildren();
    S = null;
  }

  window.__olvRing = {
    mount: mount, unmount: unmount,
    show: function () { if (S) { S.host.hidden = false; paintCards(); } },
    activate: function (id) { activate(id); },
    hide: function () { if (S) S.host.hidden = true; },
    feed: function (data) { if (!S) return; Object.assign(S, data); paintCards(); },
    select: function (i) { if (S) select(i); },
    spinBy: function (d) { if (S) spinBy(d); },
    state: function () { return S ? { spin: S.spin, target: S.target, front: S.front, frontId: SEGS[S.front] && SEGS[S.front].id, n: SEGS.length } : null; },
    /* where the ring's centre sits on the stage, for whatever wants to stand in the middle */
    centre: function () { return S && S.ui ? { x: S.host.clientWidth / 2, y: parseFloat(S.ui.scene.style.top) || S.host.clientHeight * .44, scale: S.scale || 1 } : null; }
  };
})();
