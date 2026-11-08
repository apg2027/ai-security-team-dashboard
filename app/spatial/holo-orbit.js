/* scripts/holo-orbit.js */
/* SCYLAX Holo, the crew orbit: what "Talk to the crew" opens.

   The Chief of Staff holds the middle and every other agent sits in its own petal around it, the way a
   radial diagram lays out. Flat and face on, not on the ring's tilted plane. The whole wheel spins:
   drag it sideways, use the wheel, the arrows or the keyboard, and the petals turn while the faces
   and the names stay upright. Clicking a petal brings that agent to the middle and opens the line
   to it; the microphone is wired in the next pass, so the state is shown but no audio is captured.

   window.__olvOrbit = { mount, unmount, open, close, isOpen, state } */
(function () {
  'use strict';

  var S = null;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function svgEl(tag, attrs) { var n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (var k in attrs) n.setAttribute(k, attrs[k]); return n; }
  function polar(cx, cy, r, deg) { var a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function wedge(cx, cy, r1, r2, a0, a1) {
    var p0 = polar(cx, cy, r2, a0), p1 = polar(cx, cy, r2, a1), p2 = polar(cx, cy, r1, a1), p3 = polar(cx, cy, r1, a0);
    var big = a1 - a0 > 180 ? 1 : 0;
    return 'M' + p0.join(' ') + ' A' + r2 + ' ' + r2 + ' 0 ' + big + ' 1 ' + p1.join(' ')
      + ' L' + p2.join(' ') + ' A' + r1 + ' ' + r1 + ' 0 ' + big + ' 0 ' + p3.join(' ') + 'Z';
  }
  function roster() { return window.NX ? NX.roster() : []; }
  function crew() {
    var all = roster();
    var lead = all.filter(function (a) { return a.code === 'default'; })[0] || all[0] || null;
    return { lead: lead, others: all.filter(function (a) { return a !== lead; }) };
  }
  function face(node, a) {
    var pic = window.NX && NX.avatar(a);
    var art = pic ? pic.thumb : (a && a.portrait ? new URL('assets/thumbs/' + a.portrait + '.webp', document.baseURI).href : '');
    var quad = { RS: '0% 0%', DA: '100% 0%', CW: '0% 100%', EA: '100% 100%' };
    node.textContent = '';
    node.style.backgroundSize = ''; node.style.backgroundPosition = '';
    if (art) node.style.backgroundImage = 'url("' + art + '")';
    else if (a && a.code === 'default') node.style.backgroundImage = 'url("' + new URL('assets/web/presence-executive.webp', document.baseURI).href + '")';
    else if (a && quad[a.code]) {
      node.style.backgroundImage = 'url("' + new URL('assets/web/presence-specialists.webp', document.baseURI).href + '")';
      node.style.backgroundSize = '200% 200%'; node.style.backgroundPosition = quad[a.code];
    } else { node.style.backgroundImage = ''; node.textContent = a ? a.code : ''; }
  }
  function working(a) { return !!a && (a.status === 'working' || a.status === 'busy'); }

  /* ---- build ---------------------------------------------------------------------------------- */
  function build(host) {
    var wrap = el('div', 'olv-orbit');
    wrap.hidden = true;

    var head = el('div', 'olv-orbit-head');
    var back = el('button', 'olv-btn olv-orbit-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(back);
    var title = el('div', 'olv-orbit-title');
    title.innerHTML = '<span class="olv-eyebrow">Talk to the crew</span><h2 data-orbit-name>Chief of Staff</h2><p data-orbit-role></p>';
    head.appendChild(title);
    wrap.appendChild(head);

    var scene = el('div', 'olv-orbit-scene');
    var svg = svgEl('svg', { viewBox: '0 0 800 800', class: 'olv-orbit-rays' });
    scene.appendChild(svg);
    var nodes = el('div', 'olv-orbit-nodes');
    scene.appendChild(nodes);

    var core = el('button', 'olv-orbit-core'); core.type = 'button';
    core.innerHTML = '<span class="olv-orbit-core-ring" aria-hidden="true"></span>'
      + '<span class="olv-orbit-core-ring is-two" aria-hidden="true"></span>'
      + '<i class="olv-orbit-face"></i>'
      + '<span class="olv-orbit-core-copy"><b data-core-name></b><small data-core-state>Tap to talk</small></span>';
    scene.appendChild(core);

    /* while a line is open the wheel gives up a third of the room and the conversation stands in
       it, so you can read what you said and what came back, as the Presence page does */
    var body = el('div', 'olv-orbit-body');
    body.appendChild(scene);
    var convo = el('aside', 'olv-orbit-convo');
    convo.innerHTML = '<header class="olv-orbit-convo-head">'
      + '<span class="olv-eyebrow">The line</span><b data-convo-who></b>'
      + '<em class="olv-orbit-engine" data-convo-engine hidden></em>'
      + '<div class="olv-orbit-pick" data-convo-pick hidden>'
      + '<button type="button" data-engine="kokoro">Kokoro</button>'
      + '<button type="button" data-engine="piper">Piper</button></div>'
      + '<div class="olv-orbit-acts"><button type="button" class="olv-orbit-fresh" data-convo-fresh>Fresh start</button>'
      + '<button type="button" class="olv-orbit-hang" data-convo-hang>Hang up</button></div></header>'
      + '<div class="olv-orbit-turns" data-convo-turns></div>'
      + '<div class="olv-orbit-clock" data-convo-clock hidden>'
      + '<b data-clock-time>0.0</b><span>s</span><small data-clock-what>since your message went out</small></div>'
      + '<div class="olv-orbit-runs" data-convo-runs hidden></div>'
      + '<p class="olv-orbit-convo-foot" data-convo-foot>Speak when it says it is listening, or type below.</p>'
      /* typing, for a demo room, a bad microphone or a quiet office: the same turn as speaking */
      + '<form class="olv-orbit-type" data-convo-type autocomplete="off">'
      + '<input type="text" data-convo-input placeholder="Or type a message\u2026" aria-label="Type a message to the agent" maxlength="4000">'
      + '<button type="submit" data-convo-send>Send</button></form>';
    body.appendChild(convo);
    wrap.appendChild(body);

    var foot = el('div', 'olv-orbit-foot');
    foot.innerHTML = '<div class="olv-orbit-line" data-line hidden><b data-line-who></b><p data-line-text></p></div>'
      + '<span class="olv-orbit-hint">Drag to turn the wheel · tap an agent to put it in the middle, tap the middle to talk</span>';
    wrap.appendChild(foot);

    host.appendChild(wrap);
    return { wrap: wrap, svg: svg, nodes: nodes, core: core, back: back, head: head, foot: foot, scene: scene };
  }

  /* ---- the petals and the faces ---------------------------------------------------------------- */
  function rebuild() {
    if (!S) return;
    var c = crew(), n = Math.max(1, c.others.length), step = 360 / n, gap = Math.min(3.2, step * 0.14);
    S.crew = c;
    S.ui.svg.replaceChildren();
    S.ui.nodes.replaceChildren();
    S.petals = []; S.marks = [];
    S.ui.svg.appendChild(svgEl('circle', { cx: 400, cy: 400, r: 168, class: 'olv-orbit-hub' }));
    S.ui.svg.appendChild(svgEl('circle', { cx: 400, cy: 400, r: 386, class: 'olv-orbit-edge' }));
    c.others.forEach(function (a, i) {
      var a0 = i * step + gap / 2, a1 = (i + 1) * step - gap / 2;
      var g = svgEl('g', { class: 'olv-orbit-petal', 'data-code': a.code });
      g.appendChild(svgEl('path', { d: wedge(400, 400, 186, 378, a0, a1), class: 'olv-orbit-petal-fill' }));
      g.appendChild(svgEl('path', { d: wedge(400, 400, 370, 378, a0, a1), class: 'olv-orbit-petal-lip' }));
      S.ui.svg.appendChild(g);
      S.petals.push(g);

      var node = el('button', 'olv-orbit-node'); node.type = 'button';
      node.dataset.code = a.code;
      node.innerHTML = '<i class="olv-orbit-face"></i><b></b><span class="olv-orbit-dot" aria-hidden="true"></span>';
      S.ui.nodes.appendChild(node);
      S.marks.push({ el: node, agent: a, mid: (a0 + a1) / 2, petal: g });
      var over = function (on) { g.classList.toggle('is-hover', on); node.classList.toggle('is-hover', on); };
      node.addEventListener('pointerenter', function () { over(true); });
      node.addEventListener('pointerleave', function () { over(false); });
      g.addEventListener('pointerenter', function () { over(true); });
      g.addEventListener('pointerleave', function () { over(false); });
    });
    if (!S.selected || !roster().some(function (a) { return a.code === S.selected; })) S.selected = c.lead ? c.lead.code : null;
    paint();
  }

  function paint() {
    if (!S || S.ui.wrap.hidden) return;
    var sel = roster().filter(function (a) { return a.code === S.selected; })[0] || (S.crew && S.crew.lead);
    if (sel) {
      $('[data-orbit-name]', S.ui.head).textContent = sel.name;
      $('[data-orbit-role]', S.ui.head).textContent = sel.role || '';
      $('[data-core-name]', S.ui.core).textContent = sel.short || sel.name;
      $('[data-core-state]', S.ui.core).textContent = working(sel) ? 'Working right now' : 'Tap to talk';
      face($('.olv-orbit-face', S.ui.core), sel);
      S.ui.core.classList.toggle('is-working', working(sel));
      S.ui.core.classList.toggle('is-live', S.talking);
    }
    S.marks.forEach(function (m) {
      var a = roster().filter(function (x) { return x.code === m.agent.code; })[0] || m.agent;
      m.agent = a;
      face($('.olv-orbit-face', m.el), a);
      $('b', m.el).textContent = a.short || a.name;
      m.el.classList.toggle('is-working', working(a));
      m.el.classList.toggle('is-selected', a.code === S.selected);
    });
    S.petals.forEach(function (g) {
      var code = g.getAttribute('data-code');
      g.classList.toggle('is-working', working(roster().filter(function (a) { return a.code === code; })[0]));
      g.classList.toggle('is-selected', code === S.selected);
    });
  }

  /* ---- layout every frame ----------------------------------------------------------------------- */
  function layout() {
    if (!S) return;
    S.raf = requestAnimationFrame(layout);
    if (S.ui.wrap.hidden) return;
    if (!S.drag) { var d = S.target - S.spin; if (Math.abs(d) < .02) S.spin = S.target; else S.spin += d * .12; }
    var box = S.ui.scene.getBoundingClientRect();
    var size = Math.min(box.width, box.height);
    if (!size) return;
    S.ui.svg.style.transform = 'rotate(' + S.spin.toFixed(2) + 'deg)';
    var R = size * 0.355;                        /* where the faces ride, matching the petal band */
    S.marks.forEach(function (m) {
      var a = m.mid + S.spin;
      var p = polar(box.width / 2, box.height / 2, R, a);
      /* the node itself never rotates: the face and the name stay upright however far the wheel turns */
      m.el.style.transform = 'translate(' + (p[0] - box.width / 2).toFixed(1) + 'px,' + (p[1] - box.height / 2).toFixed(1) + 'px)';
    });
  }

  /* ---- spin and pick ---------------------------------------------------------------------------- */
  /* ---- the voice line -------------------------------------------------------------------------- */
  function hooks(code) {
    var name = function () { var a = roster().filter(function (x) { return x.code === code; })[0]; return a ? (a.short || a.name) : code; };
    return {
      state: function (st, detail) {
        if (!S) return;
        if (detail) {
          var tag = $('[data-convo-engine]', S.ui.wrap);
          if (tag) { tag.textContent = detail; tag.hidden = false; }
        }
        S.voice = st;
        S.talking = st !== 'idle';
        var core = S.ui.core;
        core.classList.toggle('is-live', S.talking);
        core.dataset.voice = st;
        /* the panel stays once a conversation has started: hanging up must not take the transcript,
           the timings or the voice picker away with it */
        if (S.talking) S.ui.wrap.classList.add('has-convo');
        var foot = $('[data-convo-foot]', S.ui.wrap);
        if (foot) foot.textContent = st === 'listening' ? 'Listening. Say it now.'
          : st === 'thinking' ? 'Working on it.'
          : st === 'speaking' ? 'Speaking.'
          : 'Tap the middle to talk again.';
        if (st === 'thinking') startClock('since your message went out');
        else if (st === 'listening' || st === 'idle') stopClock(true);
        var say = { listening: 'Listening · tap to hang up', thinking: 'Thinking', speaking: 'Speaking', idle: 'Tap to talk' };
        $('[data-core-state]', core).textContent = say[st] || 'Tap to talk';
      },
      turnStart: function (text) { return turn('them', name(), text || '…'); },
      partial: function (text) { line('You', text); turn('you', 'You', text, true); },
      heard: function (text) { line('You', text); turn('you', 'You', text, true); settleDraft(); },
      said: function (text, row) { line(name(), text); turn('them', name(), text, false, row); },
      timing: function (t) {
        stamp(t, t.turnRow);
        stopClock(false);
        var c = clockEls();
        if (c) {
          /* the number is the whole wait: from your message going out to the first sound coming
             back. The two halves are underneath it, because only the second one changes when the
             voice engine does. */
          c.time.textContent = ((t.think + t.voice) / 1000).toFixed(1);
          c.what.textContent = 'from sending to its first word \u00b7 ' + (t.think / 1000).toFixed(1)
            + 's thinking, ' + (t.voice / 1000).toFixed(1) + 's making the sound \u00b7 ' + (t.engine || 'this voice');
        }
        paintRuns(saveRun(t));
      },
      error: function (msg) { line('SCYLAX', msg); turn('note', 'SCYLAX', msg); }
    };
  }
  function line(who, text) {
    if (!S) return;
    var box = $('[data-line]', S.ui.foot);
    box.hidden = !text;
    $('[data-line-who]', box).textContent = who;
    $('[data-line-text]', box).textContent = text || '';
  }
  /* ---- the conversation on the right ---- */
  function turns() { return $('[data-convo-turns]', S.ui.wrap); }
  function clearTurns() { if (S && turns()) turns().textContent = ''; }
  function turn(side, who, text, draft, existingRow) {
    if (!S || (!text && !existingRow)) return null;
    var box = turns();
    if (!box) return null;
    var row = existingRow || (draft ? $('.is-draft', box) : null);
    if (!row) {
      row = el('div', 'olv-turn is-' + side + (draft ? ' is-draft' : ''));
      row.innerHTML = '<b></b><p></p>';
      box.appendChild(row);
    }
    if (draft) row.className = 'olv-turn is-' + side + ' is-draft';
    else if (row.classList.contains('is-draft')) row.classList.remove('is-draft');
    $('b', row).textContent = who;
    $('p', row).textContent = text || '';
    box.scrollTop = box.scrollHeight;
    return row;
  }
  function settleDraft() { if (!S) return; var d = $('.is-draft', turns()); if (d) d.classList.remove('is-draft'); }
  /* under the agent's own words, what each half of the wait cost */
  function stamp(t, turnRow) {
    if (!S || !t) return;
    var box = turns(), rows = box ? box.querySelectorAll('.olv-turn.is-them') : [];
    var row = turnRow && box && box.contains(turnRow) ? turnRow : rows[rows.length - 1];
    if (!row) return;
    var tag = $('.olv-turn-time', row) || (function () { var n = el('small', 'olv-turn-time'); row.appendChild(n); return n; })();
    tag.textContent = ((t.think + t.voice) / 1000).toFixed(1) + 's from sending to its first word · '
      + (t.think / 1000).toFixed(1) + 's thinking + ' + (t.voice / 1000).toFixed(1) + 's voice'
      + (t.engine ? ' · ' + t.engine : '');
  }

  /* ---- the clock, so nobody has to hold a phone to the screen ----
     It starts the moment you stop talking and stops on the first sound of the answer. What it
     counts is the only thing worth counting: the silence between the two. */
  var RUNS = 'nx.voice.runs';
  function clockEls() { var c = $('[data-convo-clock]', S.ui.wrap); return c ? { box: c, time: $('[data-clock-time]', c), what: $('[data-clock-what]', c) } : null; }
  function startClock(what) {
    var c = clockEls(); if (!c) return;
    stopClock(true);
    S.clockFrom = (window.performance && performance.now) ? performance.now() : Date.now();
    c.box.hidden = false; c.box.classList.add('is-running');
    c.what.textContent = what || 'waiting';
    c.time.textContent = '0.0';
    S.clockT = setInterval(function () {
      if (!S) return;
      var n = ((window.performance && performance.now) ? performance.now() : Date.now()) - S.clockFrom;
      c.time.textContent = (n / 1000).toFixed(1);
    }, 100);
  }
  function stopClock(hide) {
    if (!S) return;
    if (S.clockT) { clearInterval(S.clockT); S.clockT = null; }
    var c = clockEls(); if (!c) return;
    c.box.classList.remove('is-running');
    if (hide) c.box.hidden = true;
  }
  function loadRuns() { try { return JSON.parse(localStorage.getItem(RUNS) || '[]') || []; } catch (e) { return []; } }
  function saveRun(t) {
    var all = loadRuns();
    all.push({ engine: t.engine || 'kokoro', think: t.think, voice: t.voice, at: Date.now() });
    if (all.length > 60) all = all.slice(-60);
    try { localStorage.setItem(RUNS, JSON.stringify(all)); } catch (e) { /* private window */ }
    return all;
  }
  function paintRuns(all) {
    if (!S) return;
    var box = $('[data-convo-runs]', S.ui.wrap); if (!box) return;
    all = all || loadRuns();
    var by = {};
    all.forEach(function (r) { var k = r.engine || 'kokoro'; (by[k] = by[k] || []).push(r); });
    var names = Object.keys(by);
    if (!names.length) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<span class="olv-eyebrow">What it has cost so far</span>' + names.map(function (k) {
      var rows = by[k];
      var mean = function (f) { return rows.reduce(function (t, r) { return t + f(r); }, 0) / rows.length / 1000; };
      return '<div class="olv-run"><b>' + k + '</b>'
        + '<span>' + mean(function (r) { return r.think + r.voice; }).toFixed(1) + 's</span>'
        + '<small>the whole wait · ' + mean(function (r) { return r.think; }).toFixed(1) + 's thinking + '
        + mean(function (r) { return r.voice; }).toFixed(1) + 's voice · '
        + rows.length + (rows.length === 1 ? ' run' : ' runs') + '</small></div>';
    }).join('') + '<button type="button" class="olv-orbit-clear" data-convo-clear>Clear the tally</button>';
  }

  /* ---- which engine this agent's voice is made by ---- */
  function paintPick(code) {
    if (!S) return;
    var pick = $('[data-convo-pick]', S.ui.wrap);
    if (!pick || !window.NX) return;
    SPX.get('/api/voice/config').then(function (cfg) {
      if (!S || !cfg) return;
      var have = (cfg.piper_voices || []).length;
      pick.hidden = !have;
      var on = (cfg.agent_engines || {})[String(code).toUpperCase()] || 'kokoro';
      Array.prototype.forEach.call(pick.children, function (b) { b.classList.toggle('is-on', b.dataset.engine === on); });
    }).catch(function () {});
  }
  /* A run is only comparable against another if the agent has not heard the question before, so
     the conversation is dropped whenever the voice changes, and on demand. */
  function fresh(code, note) {
    if (!S || !window.NX) return Promise.resolve();
    if (window.__olvVoice && __olvVoice.talking()) __olvVoice.stop();
    return SPX.post('/api/chat/forget', { agent: code }).then(function (r) {
      if (!S) return;
      clearTurns();
      turn('note', 'SCYLAX', note || ('Clean slate. ' + name2(code) + ' has forgotten what was said, so ask it fresh.'));
    }).catch(function () {});
  }
  function setEngine(code, engine) {
    if (!S || !window.NX) return;
    SPX.post('/api/voice/engine', { agent: code, engine: engine }).then(function (r) {
      if (!S || !r || !r.ok) return;
      paintPick(code);
      fresh(code, name2(code) + ' speaks through ' + engine + ' now, and has forgotten the last run. Ask it the same thing again.');
    }).catch(function () {});
  }
  function name2(code) { var a = roster().filter(function (x) { return x.code === code; })[0]; return a ? (a.short || a.name) : code; }
  function talk(code) {
    if (!S || !window.__olvVoice) return;
    if (S.convoWith !== code) { clearTurns(); S.convoWith = code; }
    S.ui.wrap.classList.add('has-convo');
    var tag = $('[data-convo-engine]', S.ui.wrap); if (tag) tag.hidden = true;
    paintPick(code);
    paintRuns();
    var who = $('[data-convo-who]', S.ui.wrap);
    if (who) { var a = roster().filter(function (x) { return x.code === code; })[0]; who.textContent = a ? (a.name || a.short || code) : code; }
    __olvVoice.start(code, hooks(code));
  }

  function bring(code) {
    if (!S) return;
    var i = -1;
    S.marks.forEach(function (m, k) { if (m.agent.code === code) i = k; });
    if (i < 0) { S.selected = code; paint(); return; }
    /* turn the wheel until that petal sits at the top, then move it into the middle */
    var want = -S.marks[i].mid;
    var k2 = Math.round((S.spin - want) / 360);
    S.target = want + k2 * 360;
    S.selected = code;
    line('', '');
    talk(code);                                   /* the line opens on the agent you just chose */
    paint();
  }
  function wire() {
    var w = S.ui.wrap;
    w.setAttribute('data-hands-orbit', 'wheel');          /* to the Hands layer: pinch here is a drag, not a scroll */
    w.addEventListener('pointerdown', function (e) {
      if (!S) return;
      /* the head and the conversation are not the wheel: a press there must reach the button or
         scroll the transcript, not start turning the crew */
      if (e.target.closest('.olv-orbit-back, .olv-orbit-convo, .olv-orbit-head')) return;
      var petal = e.target.closest('.olv-orbit-petal');
      S.drag = { x0: e.clientX, spin0: S.spin, moved: 0,
        node: e.target.closest('.olv-orbit-node'),
        code: petal ? petal.getAttribute('data-code') : null,
        core: e.target.closest('.olv-orbit-core') };
      try { w.setPointerCapture(e.pointerId); } catch (err) { /* touch already captured */ }
    });
    w.addEventListener('pointermove', function (e) {
      if (!S || !S.drag) return;
      var dx = e.clientX - S.drag.x0;
      S.drag.moved = Math.max(S.drag.moved, Math.abs(dx));
      S.spin = S.drag.spin0 + dx * 0.26;
    });
    var up = function () {
      if (!S || !S.drag) return;
      var d = S.drag; S.drag = null;
      if (d.moved < 6 && d.node) { bring(d.node.dataset.code); return; }
      if (d.moved < 6 && d.code) { bring(d.code); return; }
      if (d.moved < 6 && d.core) { talk(S.selected); return; }
      S.target = S.spin;
    };
    w.addEventListener('pointerup', up);
    w.addEventListener('pointercancel', function () { if (!S || !S.drag) return; S.drag = null; S.target = S.spin; });
    w.addEventListener('wheel', function (e) {
      if (S.ui.wrap.hidden) return;
      var d = e.deltaX || e.deltaY;
      if (Math.abs(d) < 2) return;
      e.preventDefault();
      S.target += (d > 0 ? -1 : 1) * (360 / Math.max(1, S.marks.length));
    }, { passive: false });
    S.ui.back.addEventListener('click', close);
    var hang = $('[data-convo-hang]', S.ui.wrap);
    if (hang) hang.addEventListener('click', function () { if (window.__olvVoice) __olvVoice.stop(); });
    var typeForm = $('[data-convo-type]', S.ui.wrap);
    if (typeForm) typeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = $('[data-convo-input]', typeForm), text = (input.value || '').trim();
      if (!text || !S || !S.convoWith || !window.__olvVoice) return;
      input.value = '';
      /* say() puts your line in the transcript itself and speaks the answer back, as after speaking */
      __olvVoice.say(S.convoWith, text, hooks(S.convoWith));
    });
    /* keys typed into the box belong to the box, not to the ring's shortcuts */
    if (typeForm) typeForm.addEventListener('keydown', function (e) { e.stopPropagation(); });
    var runs = $('[data-convo-runs]', S.ui.wrap);
    if (runs) runs.addEventListener('click', function (e) {
      if (!e.target.closest('[data-convo-clear]')) return;
      try { localStorage.removeItem(RUNS); } catch (err) { /* private window */ }
      paintRuns([]);
    });
    var fr = $('[data-convo-fresh]', S.ui.wrap);
    if (fr) fr.addEventListener('click', function () { if (S.convoWith) fresh(S.convoWith); });
    var pick = $('[data-convo-pick]', S.ui.wrap);
    if (pick) pick.addEventListener('click', function (e) {
      var b = e.target.closest('[data-engine]');
      if (b && S.convoWith) setEngine(S.convoWith, b.dataset.engine);
    });
    S.onKey = function (e) {
      if (S.ui.wrap.hidden) return;
      var step = 360 / Math.max(1, S.marks.length);
      if (e.key === 'ArrowLeft') S.target += step;
      else if (e.key === 'ArrowRight') S.target -= step;
      /* Escape hangs up the line first, and only then leaves the wheel */
      else if (e.key === 'Escape') { if (window.__olvVoice && __olvVoice.talking()) __olvVoice.stop(); else close(); }
    };
    document.addEventListener('keydown', S.onKey);
  }

  /* ---- open and close ----------------------------------------------------------------------------- */
  function open() {
    if (!S) return;
    rebuild();
    S.ui.wrap.hidden = false;
    S.talking = false;
    if (S.host) S.host.classList.add('is-fb');   /* the stage header steps aside, as it does for every other view */
    if (window.__olvRing) __olvRing.hide();
    document.dispatchEvent(new CustomEvent('nexora:holo-orbit', { detail: { open: true } }));
    paint();
  }
  function close() {
    if (S && S.host) S.host.classList.remove('is-fb');
    if (!S) return;
    if (window.__olvVoice) __olvVoice.stop();
    line('', '');
    S.ui.wrap.hidden = true;
    stopClock(true);
    S.ui.wrap.classList.remove('has-convo');       /* leaving the wheel does put the panel away */
    S.convoWith = null;
    clearTurns();
    S.talking = false;
    if (window.__olvRing) __olvRing.show();
    document.dispatchEvent(new CustomEvent('nexora:holo-orbit', { detail: { open: false } }));
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), spin: 0, target: 0, drag: null, marks: [], petals: [], selected: null, talking: false, crew: null };
    wire();
    S.raf = requestAnimationFrame(layout);
    if (window.NX) NX.on('holo-orbit', 'live', function () { if (S && !S.ui.wrap.hidden) paint(); });
  }
  function unmount() {
    if (S && S.host) S.host.classList.remove('is-fb');
    if (!S) return;
    if (window.__olvVoice) __olvVoice.stop();
    cancelAnimationFrame(S.raf);
    document.removeEventListener('keydown', S.onKey);
    S.ui.wrap.remove();
    S = null;
  }

  window.__olvOrbit = {
    mount: mount, unmount: unmount, open: open, close: close,
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    state: function () { return S ? { open: !S.ui.wrap.hidden, selected: S.selected, spin: Math.round(S.spin), petals: S.marks.length, talking: S.talking, convoWith: S.convoWith } : null; },
    /* for the harness: the same hooks the panel uses, so a turn can be played without a microphone */
    hooks: function (code) { if (!S) return null; if (S.convoWith !== code) { clearTurns(); S.convoWith = code; S.ui.wrap.classList.add('has-convo'); paintPick(code); } return hooks(code); }
  };
})();
