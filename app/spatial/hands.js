/* scripts/hands.js */
/* SCYLAX Hands: drive the whole dashboard with a hand, on every page.

   One camera, one tracker (Google MediaPipe HandLandmarker, self-hosted in lib/mediapipe), owned
   here and shared: Holo subscribes to the same frames instead of opening its own. Over any page a
   fingertip cursor follows your index finger. Point at something clickable and hold still for two
   seconds: the cursor fills and it is pressed, exactly as a mouse would, so the sidebar, every
   button, every card and the chat dock all answer to the hand. Pinch and move to scroll, or, over
   a surface that is meant to be dragged (the Holo ring, the crew wheel), pinch is
   the mouse button held down: the same pointer events a drag sends, so the surface turns. Pinch
   with both hands and spread or close them to zoom. A small mirrored preview sits bottom-left with
   Full screen and Stop, both reachable the same way.

   The camera card draws the hand over itself: the bones and joints MediaPipe returns, in the
   theme's accent, cropped the same way the video is.

   window.NXHands = { start, stop, active, stream, fullscreen, quiet, injectPoint, calibration }
   document event 'nexora:hands' every frame: { lms, video, vw, vh }
   document event 'nexora:hands-frame' every frame: { now, hands: [{ present, x, y, pinch }] }, the
   smoothed fingertips, for a surface marked data-hands-raw that reads the hand itself (the game) */
(function () {
  'use strict';

  var PINCH_IN = .30, PINCH_OUT = .40, PINCH_EARN = 2, AMP = 1.45, DWELL_MS = 2000, DWELL_PX = 26;
  /* A pinch is the thumb tip and the index tip closer than PINCH_IN palm-lengths, and let go past
     PINCH_OUT. Hands differ, so Pop's Practice & calibrate measures this person's open hand and
     closed pinch and keeps a pair for this device ('nx.hands.cal'). Only a sane pair is ever used:
     anything outside the clamp, or a missing one, means the defaults. */
  var PINCH_DEF = [.30, .40], CAL_KEY = 'nx.hands.cal';
  function loadCalibration() {
    var c = null;
    try { c = JSON.parse(localStorage.getItem(CAL_KEY) || 'null'); } catch (e) { c = null; }
    var ok = c && c.pinchIn >= .16 && c.pinchIn <= .42 && c.pinchOut > c.pinchIn + .04 && c.pinchOut <= .6;
    PINCH_IN = ok ? +c.pinchIn : PINCH_DEF[0]; PINCH_OUT = ok ? +c.pinchOut : PINCH_DEF[1];
  }
  loadCalibration();
  document.addEventListener('nexora:hands-calibrated', loadCalibration);
  /* the cursor is amplified so the far corners of the screen are in reach of a small hand; a ring
     or a globe turned by that same travel spins away from you, so a drag reports a fraction of it */
  var DRAG_GAIN = .38;
  var CLICKABLE = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="tab"], [role="link"], [tabindex]:not([tabindex="-1"]), [data-hands-target], .olv-card, .olv-orbit-node, .olv-orbit-core, .olv-orbit-petal, #cx-globe';
  /* pinch means "drag" over these, and "scroll" everywhere else */
  var DRAGGABLE = '[data-hands-orbit]';
  /* a two hand spread is a zoom only where a zoom means something. It used to be sent wherever the
     hands happened to be pointing, and the ring, which reads a wheel as "next card", raced back
     and forth under a pair of held hands. */
  var ZOOMABLE = '[data-hands-zoom]';
  /* inside these, a pinch never scrolls: the holo stage turns left and right and has no up or down */
  var NOSCROLL = '[data-hands-noscroll]';
  var ZOOM_DEAD = 10;                            /* how far the hands must part before it counts */
  var PRESS_LOCK = 900;                          /* after a press, the other hand waits its turn */
  /* Two controls, and only two. A pinch is the mouse button held down: pinch and move to turn the
     orbit, spin the ring or scroll a page, for as long as you like. Holding still on a control
     for HOLD_MS clicks it, with a ring around the cursor counting it down so it is never a
     surprise. Nothing on the page is decorated.
     Small controls, and only small ones, pull the cursor the last few pixels: a row or a card is
     easy to sit on, an icon button the size of a thumbnail is not. */
  var HOLD_MS = 1500;                            /* how long a control is held before it clicks */
  var HOLD_PX = 30;                              /* moving further than this starts the count over */
  var HOLD_AGAIN = 46;                           /* and this far again before the same one repeats */
  var SMALL_PX = 58;                             /* a control this size or less gets the help */
  var PULL_RINGS = [16, 30, 44];                 /* how far the help reaches, in screen pixels */
  var STORE = 'nexora-hands';
  var EMBEDDED = window !== window.top && /[?&]holo=1/.test(location.search);

  var H = { active: false, starting: false, quiet: false, stream: null, landmarker: null, delegate: null, raf: 0, video: null, hud: null, cursors: [], hands: [mk(), mk()], scroller: -1 };
  function mk() { return { present: false, seen: 0, pinch: false, pinchN: 0, oe: null, smooth: null, m: null, holdT: 0, holdAt: null, holdEl: null, holdDone: null, holdDoneAt: null, target: null, hoverEl: null, surfEl: null, scrollAt: null, pinchSurf: null, fistN: 0, fistAt: null }; }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  var dist = function (a, b) { return Math.hypot(a.x - b.x, a.y - b.y); };

  /* ---- landmark → viewport ------------------------------------------------------------------ */
  var MAP = { sx: 1, sy: 1, ox: 0, oy: 0 };
  function updateMap(vw, vh) {
    H.vw = vw; H.vh = vh;
    var w = innerWidth, h = innerHeight, s = Math.max(w / vw, h / vh);
    MAP.sx = vw * s; MAP.sy = vh * s; MAP.ox = (w - MAP.sx) / 2; MAP.oy = (h - MAP.sy) / 2;
  }
  function px(p) {
    var nx = .5 + (p.x - .5) * AMP, ny = .5 + (p.y - .5) * AMP;
    return { x: innerWidth - (nx * MAP.sx + MAP.ox), y: ny * MAP.sy + MAP.oy };
  }
  /* How bent a finger is, the way the MediaPipe Hands paper reads it: the bend at each of its three
     joints (knuckle, middle, end), added up. Unlike a distance to the wrist this does not care how
     the hand is turned. x is stretched to the frame's real shape so a wide camera does not skew the
     angles; MediaPipe's z is on roughly x's scale. 0 is straight, 1 is curled right in. */
  function bend(lm, a, b, c, ar) {
    var ux = (lm[b].x - lm[a].x) * ar, uy = lm[b].y - lm[a].y, uz = ((lm[b].z || 0) - (lm[a].z || 0)) * ar;
    var vx = (lm[c].x - lm[b].x) * ar, vy = lm[c].y - lm[b].y, vz = ((lm[c].z || 0) - (lm[b].z || 0)) * ar;
    var d = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz);
    return d > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / d))) : 0;
  }
  function curls(lm) {
    var ar = H.vw && H.vh ? H.vw / H.vh : 16 / 9;
    return [5, 9, 13, 17].map(function (k) { var a = bend(lm, 0, k, k + 1, ar) + bend(lm, k, k + 1, k + 2, ar) + bend(lm, k + 1, k + 2, k + 3, ar); return Math.max(0, Math.min(1, (a - .6) / 2.4)); });
  }
  var GRAB_IN = .62, GRAB_OUT = .42;             /* a closed hand catches above one, lets go below the other */
  function metrics(lm) {
    var span = Math.max(1e-4, dist(lm[0], lm[9]));
    /* pointing: the index reaches past its own knuckle and at least two of the other three fingers
       are folded back. A flat open hand held up to rest is not pointing at anything, and used to
       press whatever it drifted over after two seconds. */
    var out = function (tip, pip) { return dist(lm[tip], lm[0]) > dist(lm[pip], lm[0]); };
    var folded = (out(12, 10) ? 0 : 1) + (out(16, 14) ? 0 : 1) + (out(20, 18) ? 0 : 1);
    /* a fist: all four fingers folded and every tip drawn back close to the knuckles. A pinch
       reaches out in front of the hand, so the reach test keeps the two apart. */
    var reach = Math.max(dist(lm[8], lm[9]), dist(lm[12], lm[9]), dist(lm[16], lm[9]), dist(lm[20], lm[9])) / span;
    /* the open hand and the peace sign, read the way Holo reads them: how far each tip reaches from
       the wrist, in palm-lengths */
    var c = curls(lm), straight = function (k) { return c[k] < .35; }, bent = function (k) { return c[k] > .5; };
    return { pinch: dist(lm[4], lm[8]) / span, tip: lm[8], point: out(8, 6) && folded >= 2,
      fist: !out(8, 6) && folded === 3 && reach < 1.15,
      curl: c, grip: (c[0] + c[1] + c[2] + c[3]) / 4,
      open: straight(0) && straight(1) && straight(2) && c[3] < .45 && dist(lm[4], lm[8]) / span > .5,
      peace: straight(0) && straight(1) && bent(2) && bent(3),
      palm: { x: (lm[0].x + lm[9].x) / 2, y: (lm[0].y + lm[9].y) / 2 } };
  }
  function oneEuro(st, raw, now) {
    var f = st.oe || (st.oe = { t: now, x: raw.x, y: raw.y, dx: 0, dy: 0 });
    var dt = (now - f.t) / 1000; if (!(dt > 1 / 240)) dt = 1 / 60; if (dt > .2) dt = .2;
    f.t = now;
    var al = function (cut) { var r = 2 * Math.PI * cut * dt; return r / (r + 1); };
    var ad = al(2.5);
    f.dx += ((raw.x - f.x) / dt - f.dx) * ad; f.dy += ((raw.y - f.y) / dt - f.dy) * ad;
    var a = al(1.3 + .009 * Math.hypot(f.dx, f.dy));
    f.x += (raw.x - f.x) * a; f.y += (raw.y - f.y) * a;
    return { x: f.x, y: f.y };
  }

  /* ---- the HUD ------------------------------------------------------------------------------- */
  function ensureHud() {
    if (H.hud) return;
    var hud = el('div', 'hands-hud'); hud.hidden = true;
    hud.innerHTML = '<div class="hands-view"><video class="hands-cam" autoplay playsinline muted></video><canvas class="hands-bones" aria-hidden="true"></canvas><span class="hands-dot" aria-hidden="true"></span></div>'
      + '<div class="hands-copy"><span class="hands-eyebrow">Hands</span><b class="hands-status">Starting</b>'
      + '<ul class="hands-hint"><li>Hold still on something to click it</li><li>Pinch and move to drag</li></ul></div>'
      + '<div class="hands-tools"><button type="button" class="hands-btn" data-hands="fullscreen">Full screen</button><button type="button" class="hands-btn" data-hands="stop">Stop</button></div>';
    document.body.appendChild(hud);
    H.hud = hud; H.video = hud.querySelector('.hands-cam');
    H.bones = hud.querySelector('.hands-bones'); H.bonesCtx = H.bones.getContext('2d');
    var remeasure = function () { H.bonesBox = null; };
    addEventListener('resize', remeasure);
    if (window.ResizeObserver) new ResizeObserver(remeasure).observe(H.bones);
    hud.querySelector('[data-hands="fullscreen"]').addEventListener('click', fullscreen);
    hud.querySelector('[data-hands="stop"]').addEventListener('click', function () { stop(true); });
    for (var i = 0; i < 2; i++) { var c = el('span', 'hands-cursor'); c.hidden = true; document.body.appendChild(c); H.cursors.push(c); H.hands[i].cursor = c; }
    document.addEventListener('fullscreenchange', paintFs);
  }
  function status(text, cls) { if (!H.hud) return; H.hud.querySelector('.hands-status').textContent = text; H.hud.className = 'hands-hud' + (cls ? ' is-' + cls : ''); }
  /* the card is docked bottom right, where the chat dock also lives: the root class moves the
     chats aside for as long as it is up */
  function showHud(on) {
    if (!H.hud) return;
    H.hud.hidden = !on;
    document.documentElement.classList.toggle('has-hands-hud', !!on);
    measureHud();
  }
  /* on a phone the card is too tall to sit beside anything, so a page's bottom bar clears it
     downwards instead: the real height goes out as a variable the stylesheets can use */
  function measureHud() {
    var root = document.documentElement;
    if (!H.hud || H.hud.hidden) { root.style.removeProperty('--hands-h'); return; }
    var h = Math.round(H.hud.getBoundingClientRect().height);
    if (h > 0) root.style.setProperty('--hands-h', h + 'px');
  }
  window.addEventListener('resize', measureHud);
  function paintFs() {
    var on = !!document.fullscreenElement;
    document.querySelectorAll('[data-hands="fullscreen"], [data-fullscreen]').forEach(function (b) { b.textContent = on ? 'Exit full screen' : 'Full screen'; b.setAttribute('aria-pressed', String(on)); });
  }
  /* every Full screen control says what state it is in, whichever one entered it */
  document.addEventListener('fullscreenchange', function () {
    var on = !!document.fullscreenElement;
    Array.prototype.forEach.call(document.querySelectorAll('[data-fullscreen]'), function (b) { b.textContent = on ? 'Exit full screen' : 'Full screen'; b.setAttribute('aria-pressed', String(on)); });
  });
  function fullscreen() {
    if (document.fullscreenElement) { document.exitFullscreen().catch(function () {}); return; }
    var p = document.documentElement.requestFullscreen ? document.documentElement.requestFullscreen() : null;
    if (p && p.catch) p.catch(function () {});
  }

  /* ---- per frame: cursor, dwell click, pinch scroll ----------------------------------------- */
  function clickable(node) {
    var c = node && node.closest ? node.closest(CLICKABLE) : null;
    if (!c || c.disabled) return null;
    return c;
  }
  function inHoloDeck(node) { return !!(node && node.closest && node.closest('.olv-deck, .olv-reader')); }
  /* Only small controls pull. A menu row or a card is a wide target and jumping onto one feels
     like the page grabbing your hand; a 32 pixel icon button cannot be held still on at arm's
     length. Returns the control and its middle, or nothing at all. */
  function small(el) {
    if (!el) return false;
    var b = el.getBoundingClientRect();
    return b.width > 0 && b.height > 0 && Math.max(b.width, b.height) <= SMALL_PX;
  }
  function pull(x, y) {
    var w = innerWidth, h = innerHeight;
    var best = null, bestD = Infinity;
    for (var r = 0; r < PULL_RINGS.length; r++) {
      for (var a = 0; a < 8; a++) {
        var t = (a / 8) * Math.PI * 2;
        var qx = x + Math.cos(t) * PULL_RINGS[r], qy = y + Math.sin(t) * PULL_RINGS[r];
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        var hit = document.elementFromPoint(qx, qy);
        var el = clickable(hit);
        if (!el || !small(el)) continue;
        var b = el.getBoundingClientRect();
        var cx = b.left + b.width / 2, cy = b.top + b.height / 2;
        var d = Math.hypot(cx - x, cy - y);
        if (d < bestD) { bestD = d; best = { el: el, hit: hit, x: cx, y: cy }; }
      }
      if (best) return best;
    }
    return null;
  }
  /* a press is the whole pointer sequence a mouse sends, at the cursor, so surfaces that listen to
     pointerdown and pointerup (the ring's tap, the globe's pick) answer as well as plain buttons */
  var PID = 77;                                  /* whose hand is speaking: set as each one is read */
  function pev(type, at, x, y, extra) {
    var init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerId: PID, pointerType: 'touch', isPrimary: PID === 77, button: 0, buttons: type === 'pointerup' ? 0 : 1 };
    if (extra) for (var k in extra) init[k] = extra[k];
    at.dispatchEvent(new PointerEvent(type, init));
  }
  function press(target, under, x, y) {
    var at = under || target;
    pev('pointerdown', at, x, y); pev('pointerup', at, x, y);
    if (target.matches('input, textarea, select')) { target.focus(); return; }
    target.focus({ preventScroll: true });
    if (typeof target.click === 'function') target.click();
  }

  /* a surface is turned by one hand at a time. The other hand must not touch it at all: these
     surfaces read a move as "the drag is now here", so a second hand reporting its own position
     every other frame threw the ring and the globe from side to side. */
  function heldByOther(el, i) { var o = H.hands[1 - i]; return !!(el && o && o.dragEl === el); }
  function ingest(i, lm, now) {
    var st = H.hands[i];
    PID = 77 + i;
    H.frames = (H.frames || 0) + 1;
    if (!lm) {
      if (st.present) { if (st.dragEl && st.smooth) endDrag(st, st.smooth, true); leaveSurf(st, st.smooth); st.present = false; st.grab = false; st.seen = 0; st.oe = null; st.pinch = false; st.pinchAt = null; st.scrollAt = null; st.pinchSurf = null; if (H.scroller === i) H.scroller = -1; st.cursor.hidden = true; if (st.hoverEl) { st.hoverEl.classList.remove('hands-hover'); st.hoverEl = null; } if (st.frameEl && st.frameEl.contentWindow) { st.frameEl.contentWindow.postMessage({ type: 'nexora-hand', present: false }, location.origin); st.frameEl = null; } }
      return;
    }
    st.present = true; st.seen++; st.lm = lm;
    var m = st.m = metrics(lm);
    var cur = st.smooth = oneEuro(st, px(m.tip), now);
    /* A pinch bends the index in towards the thumb, so a rule that froze the cursor whenever the
       finger was bent froze it for the whole of every pinch: one hand could not drag at all. Only
       a closed hand holds the cursor still, which is the case that needs it. */
    if (m.fist) { if (st.fistAt) cur = st.fistAt; }
    else st.fistAt = { x: cur.x, y: cur.y };
    /* a whole-hand grab, held with hysteresis so a closing hand does not flicker in and out */
    if (!st.grab && st.seen >= 2 && m.grip > GRAB_IN) st.grab = true;
    else if (st.grab && m.grip < GRAB_OUT) st.grab = false;
    var wasPinch = st.pinch;
    /* a closed hand is never a pinch: it drops whatever was being dragged and clicks instead */
    if (m.fist && st.pinch) { st.pinch = false; st.pinchAt = null; st.scrollAt = null; st.pinchSurf = null; if (H.scroller === i) H.scroller = -1; endDrag(st, cur); }
    if (!m.fist && !st.pinch && st.seen >= 3 && m.pinch < PINCH_IN) { st.pinchN++; if (st.pinchN >= PINCH_EARN) { st.pinch = true; st.pinchAt = null; st.scrollAt = { y: cur.y, x: cur.x }; } }
    else if (!st.pinch && m.pinch >= PINCH_IN) st.pinchN = 0;
    else if (st.pinch && m.pinch > PINCH_OUT) { st.pinch = false; st.scrollAt = null; st.pinchSurf = null; if (H.scroller === i) H.scroller = -1; endDrag(st, cur); }

    /* the cursor: hidden while Holo draws its own over its stage */
    var c = st.cursor;
    var under = document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, cur.x)), Math.max(0, Math.min(innerHeight - 1, cur.y)));
    var holo = H.quiet && inHoloDeck(under);
    /* over an embedded dashboard (the Holo panel): the finger is handed to the page inside it */
    var frameEl = under && under.tagName === 'IFRAME' && under.hasAttribute('data-hands-forward') ? under : null;
    if (frameEl !== st.frameEl) { if (st.frameEl && st.frameEl.contentWindow) st.frameEl.contentWindow.postMessage({ type: 'nexora-hand', present: false }, location.origin); st.frameEl = frameEl; }
    if (frameEl) {
      var r = frameEl.getBoundingClientRect();
      frameEl.contentWindow.postMessage({ type: 'nexora-hand', present: true, x: cur.x - r.left, y: cur.y - r.top, pinched: st.pinch }, location.origin);
      c.hidden = true; st.dwellT = now; st.dwellAt = null; c.classList.remove('is-dwell');
      leaveSurf(st, cur);
      if (st.hoverEl) { st.hoverEl.classList.remove('hands-hover'); st.hoverEl = null; }
      return;
    }
    /* over a surface that reads the hand itself (the game): no cursor, no press, no drag, no
       scroll; it gets the raw frames from the 'nexora:hands-frame' event instead */
    var raw = !holo && under && under.closest ? under.closest('[data-hands-raw]') : null;
    if (raw) {
      c.hidden = true; c.classList.remove('is-dwell');
      if (st.dragEl) endDrag(st, cur, true);
      leaveSurf(st, cur);
      st.scrollAt = null; st.dwellT = now; st.dwellAt = null;
      if (st.hoverEl) { st.hoverEl.classList.remove('hands-hover'); st.hoverEl = null; }
      return;
    }
    c.hidden = holo;
    /* the cursor goes exactly where the hand is: nothing jumps, nothing is chosen for you */
    c.style.transform = 'translate(' + cur.x + 'px,' + cur.y + 'px)';
    c.classList.toggle('is-pinch', st.pinch);
    /* nothing is drawn on the page: a box around a card, however soft, is ugly over a design that
       already has its own edges. The cursor itself carries every bit of the feedback. */
    /* CLICK: hold still on a control and it presses itself. A pinch is the other control and the
       two never meet, because holding means the hand is open and still. */
    var target = holo ? null : clickable(under);
    var aimAt = null;
    if (!target && !holo && !st.pinch) {
      var near = pull(cur.x, cur.y);     /* small controls only: see pull() */
      if (near) { target = near.el; aimAt = { x: near.x, y: near.y }; }
    }
    if (target && aimAt) { c.style.transform = 'translate(' + aimAt.x + 'px,' + aimAt.y + 'px)'; }
    c.classList.toggle('is-over', !!target);
    if (target !== st.holdEl) {
      st.holdEl = target; st.holdT = now; st.holdAt = { x: cur.x, y: cur.y };
      if (st.holdDone !== target) st.holdDone = null;
    }
    var hold = 0;
    if (target && !st.pinch && !st.dragEl) {
      if (!st.holdAt || dist(st.holdAt, cur) > HOLD_PX) { st.holdT = now; st.holdAt = { x: cur.x, y: cur.y }; }
      /* the same control does not fire twice until the hand has moved off it and back */
      if (st.holdDone === target && st.holdDoneAt && dist(st.holdDoneAt, cur) > HOLD_AGAIN) st.holdDone = null;
      if (st.holdDone !== target) {
        hold = Math.min(1, (now - st.holdT) / HOLD_MS);
        if (hold >= 1) {
          hold = 0;
          st.holdDone = target; st.holdDoneAt = { x: cur.x, y: cur.y };
          if (!(H.pressAt > now - PRESS_LOCK)) {
            H.pressAt = now;
            var mate = H.hands[1 - i]; mate.holdT = now; mate.holdAt = mate.smooth ? { x: mate.smooth.x, y: mate.smooth.y } : null;
            var px2 = aimAt ? aimAt.x : cur.x, py2 = aimAt ? aimAt.y : cur.y;
            c.classList.add('is-tap');
            setTimeout(function () { c.classList.remove('is-tap'); }, 180);
            ripple(px2, py2);
            press(target, aimAt ? target : under, px2, py2);
          }
        }
      }
    } else { st.holdT = now; st.holdAt = { x: cur.x, y: cur.y }; }
    c.style.setProperty('--hold', (hold * 360).toFixed(0) + 'deg');
    c.classList.toggle('is-hold', hold > 0);

    /* pinch over a draggable surface: the mouse button is down on it until you let go */
    if (st.pinch && !holo && !st.dragEl && !st.pinchAt) {
      st.pinchAt = { x: cur.x, y: cur.y };
      var surf = under && under.closest ? under.closest(DRAGGABLE) : null;
      /* remembered even when the other hand owns it: this hand is on a surface that turns, so it
         waits its turn rather than falling through and scrolling the page instead */
      st.pinchSurf = surf;
      /* the button goes down on what is under the finger, so the surface knows what was touched;
         the moves and the release go to the surface itself, because a globe redraws its dots
         every frame and the one under the finger a moment ago may no longer exist */
      if (surf && !heldByOther(surf, i)) { st.dragEl = surf; st.dragAt = { x: cur.x, y: cur.y }; st.dragWas = { x: cur.x, y: cur.y }; pev('pointerdown', under, cur.x, cur.y); }
    }
    if (st.dragEl) {
      if (st.surfEl && st.surfEl !== st.dragEl) leaveSurf(st, cur);
      st.dragAt.x += (cur.x - st.dragWas.x) * DRAG_GAIN; st.dragAt.y += (cur.y - st.dragWas.y) * DRAG_GAIN;
      st.dragWas.x = cur.x; st.dragWas.y = cur.y;
      if (!H.twoHand) pev('pointermove', st.dragEl, st.dragAt.x, st.dragAt.y);
      st.dwellT = now; st.dwellAt = null;
      c.style.setProperty('--dwell', '0deg'); c.classList.remove('is-dwell');
      return;
    }
    /* pinch and move: scroll whatever is under the finger. The anchor belongs to the hand, not to
       the layer: when the two shared one, each hand scrolled by the gap to the other one every
       frame, in the opposite direction, and the page shook itself apart. One hand scrolls at a
       time for the same reason. */
    var noScroll = st.pinchSurf || (under && under.closest && under.closest(NOSCROLL));
    if (st.pinch && st.scrollAt && !holo && !noScroll && (H.scroller === i || H.scroller < 0 || !H.hands[H.scroller].pinch)) {
      H.scroller = i;
      var dy = cur.y - st.scrollAt.y;
      if (Math.abs(dy) > 2) {
        var box = under;
        while (box && box !== document.body && !(box.scrollHeight > box.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
        /* the page follows the finger, one to one. It used to travel more than twice as far as the
           hand did, which is the same thing that made the ring spin away from you. */
        var step = Math.max(-90, Math.min(90, -dy));
        (box && box !== document.body ? box : document.scrollingElement).scrollBy(0, step);
        st.scrollAt = { x: cur.x, y: cur.y };
      }
      st.dwellT = now; st.dwellAt = null;
      c.style.setProperty('--dwell', '0deg'); c.classList.remove('is-dwell');
      return;
    }

    /* an open hand over a draggable surface is a hover, the way a mouse resting on it would be,
       and taking the hand away is a leave: a surface that freezes itself while hovered (the crew
       globe stops turning so the thing under your finger holds still) has to hear about both */
    var surfHover = !holo && under && under.closest ? under.closest(DRAGGABLE) : null;
    if (heldByOther(surfHover, i)) surfHover = null;          /* the other hand is turning it */
    if (surfHover !== st.surfEl) { leaveSurf(st, cur); st.surfEl = surfHover; }
    if (surfHover) pev('pointermove', surfHover, cur.x, cur.y, { buttons: 0 });
    /* there is no third gesture: no hold to press, nothing that fires on its own */
    c.classList.toggle('is-point', !!m.point);
  }
  function leaveSurf(st, cur) {
    if (!st.surfEl) return;
    var x = cur ? cur.x : 0, y = cur ? cur.y : 0;
    pev('pointerout', st.surfEl, x, y, { buttons: 0 });
    pev('pointerleave', st.surfEl, x, y, { buttons: 0, bubbles: false });
    st.surfEl = null;
  }
  function endDrag(st, cur, abort) {
    if (!st.dragEl) return;
    var at = st.dragAt || cur;
    pev(abort ? 'pointercancel' : 'pointerup', st.dragEl, at.x, at.y);
    st.dragEl = null; st.dragAt = null; st.dragWas = null;
  }
  /* ---- the hand, drawn over itself in the card ----
     The camera sits in a 4:3 window and the frame is 16:9, so the video is cropped to cover it.
     The skeleton has to be cropped exactly the same way or the bones sit beside the hand. The
     canvas wears the same mirror as the video, so a landmark's own x can be used as it comes. */
  var BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[9,10],[10,11],[11,12],[13,14],[14,15],[15,16],[0,17],[17,18],[18,19],[19,20],[5,9],[9,13],[13,17]];
  var TIPS = { 4: 1, 8: 1, 12: 1, 16: 1, 20: 1 };
  /* the palette states its accent in oklch, so the only honest way to get its red, green and blue
     is to paint one pixel of it and read that pixel back */
  function accent() {
    var theme = document.documentElement.dataset.theme || '';
    if (H.accentAt === theme && H.accent) return H.accent;
    var probe = el('i'); probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--accent)';
    document.body.appendChild(probe);
    var str = getComputedStyle(probe).color;
    probe.remove();
    var c = [232, 99, 43];
    try {
      var one = document.createElement('canvas'); one.width = one.height = 1;
      var ox = one.getContext('2d', { willReadFrequently: true });
      ox.fillStyle = str; ox.fillRect(0, 0, 1, 1);
      var px = ox.getImageData(0, 0, 1, 1).data;
      if (px[3]) c = [px[0], px[1], px[2]];
    } catch (e) { /* the fallback ember is fine */ }
    H.accentAt = theme;
    H.accent = function (a) { return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; };
    return H.accent;
  }
  function paintBones(lms) {
    var cv = H.bones, ctx = H.bonesCtx;
    if (!cv || !ctx || !H.hud || H.hud.hidden) return;
    /* the card only changes size when the window does, so the box is measured then, not every frame */
    var box = H.bonesBox || (H.bonesBox = cv.getBoundingClientRect());
    if (!box.width || !box.height) { H.bonesBox = null; return; }
    var dpr = Math.min(2.5, window.devicePixelRatio || 1);
    var w = Math.round(box.width), h = Math.round(box.height);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!lms || !lms.length) return;
    var vw = H.vw || (H.video && H.video.videoWidth) || 1280, vh = H.vh || (H.video && H.video.videoHeight) || 720;
    var sc = Math.max(w / vw, h / vh), ox = (w - vw * sc) / 2, oy = (h - vh * sc) / 2;
    var at = function (p) { return { x: p.x * vw * sc + ox, y: p.y * vh * sc + oy }; };
    var A = accent(), unit = Math.max(1.2, Math.min(w, h) / 70);
    lms.forEach(function (lm) {
      if (!lm || lm.length < 21) return;
      var pts = lm.map(at);
      /* the hand glows through the frame. Two hands means two washes over the same small picture,
         so the glow is shared out between them rather than laid twice. */
      var palm = pts[9], span = Math.max(12, Math.hypot(pts[0].x - pts[9].x, pts[0].y - pts[9].y) * 2.3);
      var lift = lms.length > 1 ? .55 : 1;
      var g = ctx.createRadialGradient(palm.x, palm.y, 0, palm.x, palm.y, span);
      g.addColorStop(0, 'rgba(255,255,255,' + (.2 * lift).toFixed(3) + ')');
      g.addColorStop(.5, 'rgba(255,255,255,' + (.07 * lift).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.fillRect(palm.x - span, palm.y - span, span * 2, span * 2);
      /* the bones */
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.shadowColor = A(.6); ctx.shadowBlur = unit * 1.8;
      ctx.strokeStyle = A(.92); ctx.lineWidth = Math.max(.6, unit * .34);
      ctx.beginPath();
      BONES.forEach(function (b) { ctx.moveTo(pts[b[0]].x, pts[b[0]].y); ctx.lineTo(pts[b[1]].x, pts[b[1]].y); });
      ctx.stroke();
      /* the joints, the fingertips and the wrist bigger than the rest */
      pts.forEach(function (p, i) {
        var r = unit * (TIPS[i] ? 1.05 : i === 0 ? 1.15 : .62);
        ctx.shadowBlur = unit * (TIPS[i] ? 3 : 1.8);
        ctx.fillStyle = A(.16); ctx.beginPath(); ctx.arc(p.x, p.y, r * 2, 0, 6.2832); ctx.fill();
        ctx.fillStyle = A(1); ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.2832); ctx.fill();
      });
      ctx.shadowBlur = 0;
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      pts.forEach(function (p, i) { if (!TIPS[i] && i !== 0) return; ctx.beginPath(); ctx.arc(p.x, p.y, unit * .34, 0, 6.2832); ctx.fill(); });
    });
  }
  function ripple(x, y) {
    var r = el('i', 'hands-ripple'); r.style.left = x + 'px'; r.style.top = y + 'px';
    document.body.appendChild(r);
    requestAnimationFrame(function () { r.classList.add('is-on'); });
    setTimeout(function () { r.remove(); }, 600);
  }
  function frame(lms, now) {
    /* hands keep their slot by nearest palm, as in Holo */
    var out = [null, null], cand = lms.slice(0, 2), claimed = [false, false];
    [0, 1].forEach(function (i) {
      var st = H.hands[i]; if (!st.present || !st.m) return;
      var last = px(st.m.palm), bi = -1, bd = 1e9;
      cand.forEach(function (lm, k) { if (!lm || claimed[k]) return; var p = px({ x: (lm[0].x + lm[9].x) / 2, y: (lm[0].y + lm[9].y) / 2 }), d = dist(p, last); if (d < bd) { bd = d; bi = k; } });
      if (bi >= 0 && bd < 300) { out[i] = cand[bi]; claimed[bi] = true; }
    });
    cand.forEach(function (lm, k) { if (!lm || claimed[k]) return; var slot = out[0] == null ? 0 : out[1] == null ? 1 : -1; if (slot >= 0) { out[slot] = lm; claimed[k] = true; } });
    ingest(0, out[0], now); ingest(1, out[1], now);
    twoHands();
    paintBones(lms);
    /* the smoothed hands, for whatever wants to read them itself */
    /* x, y and pinch are what every reader has always had. The rest is for a surface that teaches
       or plays the whole hand (Pop): the raw pinch ratio against the thresholds in use, the shapes
       the hand is making, the palm, and all 21 points in viewport pixels. */
    document.dispatchEvent(new CustomEvent('nexora:hands-frame', { detail: { now: now, cal: { pinchIn: PINCH_IN, pinchOut: PINCH_OUT }, hands: H.hands.map(function (h) {
      var on = h.present && h.m;
      return { present: h.present, x: h.smooth ? h.smooth.x : 0, y: h.smooth ? h.smooth.y : 0, pinch: h.pinch,
        pinchRatio: on ? h.m.pinch : 1, fist: !!(on && h.m.fist), grab: !!(on && h.grab), grip: on ? h.m.grip : 0, curl: on ? h.m.curl : null, open: !!(on && h.m.open), peace: !!(on && h.m.peace), point: !!(on && h.m.point),
        palm: on ? px(h.m.palm) : null, pts: on && h.lm ? h.lm.map(px) : null };
    }) } }));
  }
  /* both hands pinched: the distance between them is the zoom, sent as the wheel the surface under
     the midpoint already listens to. A drag either hand had going is let go first. */
  function twoHands() {
    var a = H.hands[0], b = H.hands[1];
    var both = a.present && b.present && a.pinch && b.pinch && a.smooth && b.smooth;
    if (!both) { H.twoHand = null; return; }
    var d = dist(a.smooth, b.smooth), mid = { x: (a.smooth.x + b.smooth.x) / 2, y: (a.smooth.y + b.smooth.y) / 2 };
    var under = document.elementFromPoint(Math.max(0, Math.min(innerWidth - 1, mid.x)), Math.max(0, Math.min(innerHeight - 1, mid.y)));
    var zoom = under && under.closest ? under.closest(ZOOMABLE) : null;
    /* nothing under the hands takes a zoom, so this is not a two hand gesture at all: the hand
       that is already turning the ring keeps turning it, instead of everything stopping dead */
    if (!zoom) { H.twoHand = null; return; }
    if (!H.twoHand) {
      [a, b].forEach(function (st, i) { if (st.dragEl) { PID = 77 + i; endDrag(st, st.smooth, true); } });
      H.twoHand = { d0: d };
      return;
    }
    var delta = d - H.twoHand.d0;
    if (Math.abs(delta) < ZOOM_DEAD) return;                 /* a held pose wobbles: that is not a zoom */
    H.twoHand.d0 = d;
    zoom.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, clientX: mid.x, clientY: mid.y, deltaY: -delta * 2.4, deltaMode: 0 }));
  }

  /* ---- camera + tracker ---------------------------------------------------------------------- */
  function load() {
    if (H.landmarker) return Promise.resolve(H.landmarker);
    return import(new URL('lib/mediapipe/vision_bundle.mjs', document.baseURI).href).then(function (mp) {
      return mp.FilesetResolver.forVisionTasks(new URL('lib/mediapipe/wasm', document.baseURI).href).then(function (files) {
        var opts = function (d) { return { baseOptions: { modelAssetPath: new URL('lib/mediapipe/hand_landmarker.task', document.baseURI).href, delegate: d }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: .6, minHandPresenceConfidence: .6, minTrackingConfidence: .6 }; };
        return mp.HandLandmarker.createFromOptions(files, opts('GPU')).then(function (l) { H.delegate = 'GPU'; return l; }, function () { return mp.HandLandmarker.createFromOptions(files, opts('CPU')).then(function (l) { H.delegate = 'CPU'; return l; }); });
      });
    }).then(function (l) { H.landmarker = l; return l; });
  }
  function start() {
    if (EMBEDDED) return Promise.resolve(false);
    if (H.active) return Promise.resolve(true);
    if (H.starting) return H.starting;
    ensureHud();
    showHud(true);
    status('Loading hand tracking', '');
    H.starting = load().then(function () {
      status('Asking for the camera', '');
      return navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: 'user' } });
    }).then(function (stream) {
      H.stream = stream; H.video.srcObject = stream; H.active = true; H.starting = null;
      try { localStorage.setItem(STORE, 'on'); } catch (e) { /* private window */ }
      status('Hands live · on-device · ' + H.delegate, 'live');
      document.querySelectorAll('[data-hands-toggle]').forEach(function (b) { b.setAttribute('aria-pressed', 'true'); b.classList.add('is-on'); });
      var lastT = -1;
      var tick = function () {
        if (!H.active) return;
        var v = H.video;
        if (H.injecting) { H.raf = requestAnimationFrame(tick); return; }      /* the harness has the floor */
        if (v.currentTime !== lastT && v.videoWidth) {
          lastT = v.currentTime;
          updateMap(v.videoWidth, v.videoHeight);
          var res = H.landmarker.detectForVideo(v, performance.now());
          var hd = res.handednesses || res.handedness || [];
          var pair = (res.landmarks || []).map(function (lm, i) { return { lm: lm, s: (hd[i] && hd[i][0] && hd[i][0].score) || 1, side: hd[i] && hd[i][0] && hd[i][0].categoryName }; }).filter(function (p) { return p.s > .5; });
          /* One hand seen twice comes back as two near-identical hands. Two real hands brought
             together (a push, a clap, a two-handed grab) have a left and a right, so they are kept
             unless they sit right on top of each other. */
          if (pair.length === 2) {
            var pa = pair[0].lm, pb = pair[1].lm, da = dist(pa[0], pb[0]), span = Math.max(dist(pa[0], pa[9]), dist(pb[0], pb[9]));
            var twoSides = pair[0].side && pair[1].side && pair[0].side !== pair[1].side;
            if (da < span * (twoSides ? .45 : 1.35)) pair = [pair[0].s >= pair[1].s ? pair[0] : pair[1]];
          }
          var lms = pair.map(function (p) { return p.lm; });
          if (!(H.injectUntil > performance.now())) frame(lms, performance.now());   /* the harness's synthetic hand takes precedence */
          document.dispatchEvent(new CustomEvent('nexora:hands', { detail: { lms: lms, video: v, vw: v.videoWidth, vh: v.videoHeight } }));
        }
        H.raf = requestAnimationFrame(tick);
      };
      H.raf = requestAnimationFrame(tick);
      document.dispatchEvent(new CustomEvent('nexora:hands-state', { detail: { active: true } }));
      return true;
    }).catch(function (e) {
      H.starting = null;
      var name = e && e.name;
      /* The models are a separate 27 MB download, so the commonest failure here is not the
         camera at all: it is that lib/mediapipe is still empty. That threw a TypeError out of
         the import and got reported as "Hand tracking could not start", which sends people to
         their camera settings to fix a missing file. */
      var missing = name === 'TypeError' || /vision_bundle|hand_landmarker|Failed to fetch|dynamically imported/i.test(String(e && (e.message || e)));
      status(name === 'NotAllowedError' ? 'Camera blocked: allow it in the address bar' : name === 'NotFoundError' ? 'No camera on this device' : name === 'NotReadableError' ? 'The camera is busy in another app' : missing ? 'Hand tracking models are not downloaded yet: see lib/mediapipe/README.md' : 'Hand tracking could not start', 'error');
      setTimeout(function () { if (!H.active) showHud(false); }, 4000);
      return false;
    });
    return H.starting;
  }
  function stop(forget) {
    if (!H.active && !H.starting) return;
    H.active = false;
    if (H.raf) cancelAnimationFrame(H.raf);
    if (H.stream) { H.stream.getTracks().forEach(function (t) { t.stop(); }); H.stream = null; }
    if (H.video) H.video.srcObject = null;
    frame([], performance.now());
    showHud(false);
    if (forget) { try { localStorage.removeItem(STORE); } catch (e) { /* private window */ } }
    document.querySelectorAll('[data-hands-toggle]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); b.classList.remove('is-on'); });
    document.dispatchEvent(new CustomEvent('nexora:hands-state', { detail: { active: false } }));
  }

  /* the test harness stands in for a hand: a synthetic one at a viewport point */
  function fakeHand(x, y, pinched, fist, bent) {
    var nx = 1 - x / innerWidth, ny = y / innerHeight;
    nx = .5 + (nx - .5) / AMP; ny = .5 + (ny - .5) / AMP;
    var lm = [];
    for (var i = 0; i < 21; i++) lm.push({ x: nx, y: ny + .25 });
    lm[0] = { x: nx, y: ny + .28 }; lm[9] = { x: nx, y: ny + .12 }; lm[8] = { x: nx, y: ny };
    lm[4] = pinched ? { x: nx + .01, y: ny + .01 } : { x: nx + .12, y: ny + .1 };
    /* a closed hand for the harness: every tip drawn back behind its own knuckle and close to the
       palm, which is what metrics() reads as a fist. Without it nothing could test the click. */
    if (fist) {
      lm[6] = { x: nx, y: ny + .10 }; lm[8] = { x: nx, y: ny + .16 };
      lm[10] = { x: nx, y: ny + .10 }; lm[12] = { x: nx, y: ny + .17 };
      lm[14] = { x: nx, y: ny + .10 }; lm[16] = { x: nx, y: ny + .17 };
      lm[18] = { x: nx, y: ny + .10 }; lm[20] = { x: nx, y: ny + .17 };
      lm[4] = { x: nx + .04, y: ny + .18 };
    }
    /* the index bent at the knuckle and nothing else: what a tap looks like halfway through */
    lm[5] = { x: nx, y: ny + .16 };
    if (bent) { lm[8] = { x: nx, y: ny + .12 }; lm[6] = { x: nx, y: ny + .13 }; }
    return lm;
  }
  function injectPoint(x, y, pinched, x2, y2, pinched2, fist, bent) {
    updateMap(innerWidth, innerHeight);
    ensureHud();
    if (!(H.injectUntil > performance.now())) H.injectUntil = performance.now() + 300;
    var lms = [fakeHand(x, y, pinched, fist, bent)];
    if (x2 != null) lms.push(fakeHand(x2, y2, pinched2));
    frame(lms, performance.now());
  }

  /* the harness can also hand over real landmarks, to see the card draw a hand it never saw */
  function injectRaw(lms, ms) {
    return new Promise(function (done) {
      ensureHud();
      /* with no camera running nothing has told the layer how big a frame is: the viewport will do */
      if (!(H.video && H.video.videoWidth)) updateMap(innerWidth, innerHeight);
      H.injecting = true;
      var t0 = performance.now();
      var run = function () {
        var now = performance.now();
        H.injectUntil = now + 400;
        frame(lms, now);
        if (now - t0 >= (ms || 600)) { H.injecting = false; H.injectUntil = 0; done(); return; }
        requestAnimationFrame(run);
      };
      run();
    });
  }

  /* the harness plays a whole timed sequence inside the page, one frame at a time, because the
     tracker keeps the main thread too busy for a driver outside the page to feed frames itself */
  function injectSequence(steps) {
    return new Promise(function (resolve) {
      var i = 0, cur = null;
      H.injecting = true;
      var run = function () {
        var now = performance.now();
        if (!cur) { cur = steps[i]; if (!cur) { H.injectUntil = 0; H.injecting = false; frame([], now); resolve(); return; } cur.t0 = now; }
        var k = Math.min(1, (now - cur.t0) / Math.max(1, cur.ms || 0));
        var x = cur.from ? cur.from.x + (cur.x - cur.from.x) * k : cur.x, y = cur.from ? cur.from.y + (cur.y - cur.from.y) * k : cur.y;
        H.injectUntil = now + 400;
        if (cur.x2 != null) {
          var x2 = cur.from2 ? cur.from2.x + (cur.x2 - cur.from2.x) * k : cur.x2, y2 = cur.from2 ? cur.from2.y + (cur.y2 - cur.from2.y) * k : cur.y2;
          injectPoint(x, y, !!cur.pinched, x2, y2, !!cur.pinched2);
        } else injectPoint(x, y, !!cur.pinched, null, null, false, !!cur.fist, !!cur.bent);
        if (k >= 1) { i++; cur = null; }
        requestAnimationFrame(run);
      };
      run();
    });
  }

  document.addEventListener('click', function (e) {
    /* The switch only ever went one way. It asked whether the camera was running, but the panel
       also stands open with the camera off, so pressing it again in that state started the whole
       thing over instead of closing it. The only way out was a button inside the panel, which is
       not where anyone pressed. It closes whatever is open. */
    var t = e.target.closest('[data-hands-toggle]');
    if (t) { (H.active || (H.hud && !H.hud.hidden)) ? stop(true) : start(); return; }
    var f = e.target.closest('[data-fullscreen]'); if (f) fullscreen();
  });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && document.fullscreenElement) document.exitFullscreen().catch(function () {}); });

  window.NXHands = {
    start: start, stop: stop, fullscreen: fullscreen, injectPoint: injectPoint, injectSequence: injectSequence, injectRaw: injectRaw,
    quiet: function (on) { H.quiet = !!on; },
    calibration: function () { return { pinchIn: PINCH_IN, pinchOut: PINCH_OUT, custom: PINCH_IN !== PINCH_DEF[0] || PINCH_OUT !== PINCH_DEF[1] }; },
    peek: function () { return { frames: H.frames || 0, hands: H.hands.map(function (h) { return { present: h.present, seen: h.seen, pinch: h.pinch, cur: h.smooth, holding: h.holdEl && (h.holdEl.tagName + '.' + String(h.holdEl.className).split(' ')[0]), heldFor: h.holdT ? Math.round(performance.now() - h.holdT) : 0, done: !!h.holdDone }; }) }; },
    get active() { return H.active; }, get stream() { return H.stream; }, get delegate() { return H.delegate; }
  };
  /* inside the Holo panel this page never opens a camera: the parent hands it the finger */
  if (EMBEDDED) {
    window.addEventListener('message', function (e) {
      if (e.origin !== location.origin || !e.data || e.data.type !== 'nexora-hand') return;
      if (!e.data.present) { ensureHud(); frame([], performance.now()); return; }
      injectPoint(e.data.x, e.data.y, !!e.data.pinched);
    });
  } else {
    /* remembered on: resume after a reload (the browser remembers the permission) */
    try { if (localStorage.getItem(STORE) === 'on') setTimeout(start, 800); } catch (e) { /* private window */ }
  }
})();
