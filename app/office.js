/* Scylax adapter for Alfred's Agent Office scene. State comes from Scylax's
   existing /api/state stream; this adapter does not poll or alter agent data. */
(() => {
  'use strict';
  const S = { agents: null, offline: false };
  const seams = Object.create(null);
  const hooks = [];
  let rosterStateSignature = null;
  const $ = (selector, root = document) => root && root.querySelector(selector);
  const $$ = (selector, root = document) => root ? Array.from(root.querySelectorAll(selector)) : [];
  const roster = () => (S.agents && S.agents.agents) || [];
  const byCode = code => roster().find(agent => String(agent.code).toLowerCase() === String(code || '').toLowerCase());
  const num = value => value == null || Number.isNaN(Number(value)) ? '—' : Math.round(Number(value)).toLocaleString('en-GB');
  const tokens = value => value == null ? '—' : Number(value) >= 1e6 ? (Number(value) / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : Number(value) >= 1e3 ? (Number(value) / 1e3).toFixed(1).replace(/\.0$/, '') + 'K' : String(value);
  const secs = value => value == null ? '—' : Number(value) < 10 ? Number(value).toFixed(1).replace(/\.0$/, '') + 's' : Math.round(Number(value)) + 's';
  const ago = value => {
    if (!value) return 'Never';
    const seconds = Date.now() / 1000 - Number(value);
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
    if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
    return Math.floor(seconds / 86400) + 'd ago';
  };
  const plural = (value, word) => num(value) + ' ' + word + (Number(value) === 1 ? '' : 's');
  const fleet = () => (S.agents && S.agents.fleet) || { links: [], handoffs_recent: [] };
  const seam = (name, fn) => { seams[name] = fn; };
  const currentPage = () => {
    const view = document.querySelector('[data-view="agents"]');
    return view && !view.hidden ? 'city3d' : 'other';
  };
  const on = (page, name, fn) => { hooks.push({ page, name, fn }); };
  const applyAll = () => {
    const page = currentPage();
    hooks.filter(hook => hook.page === page || hook.page === '*').forEach(hook => hook.fn(page));
  };
  const pollAgents = async () => {
    if (window.ScylaxState) acceptState(window.ScylaxState);
  };
  const fetchJSON = async path => {
    try {
      const response = await fetch(path, { cache: 'no-store' });
      return response.ok ? await response.json() : {};
    } catch (_) { return {}; }
  };
  window.scylaxLive = seams;
  window.NX = { $, $$, S, on, roster, byCode, fleet, seam, currentPage, applyAll, pollAgents, fetchJSON,
    avatar: agent => window.AV ? { thumb: window.AV(agent && (agent.key || agent.code) || agent) } : null,
    num, tokens, secs, ago, plural };

  function acceptState(data) {
    if (!data || !Array.isArray(data.crew)) return;
    const nextSignature = JSON.stringify(data.crew.map(agent => [agent.key, agent.name, agent.role, agent.state, agent.reachable, agent.last_seen]));
    const rebuildScene = rosterStateSignature !== null && rosterStateSignature !== nextSignature && currentPage() === 'city3d';
    rosterStateSignature = nextSignature;
    S.offline = false;
    S.agents = {
      agents: data.crew.map(agent => {
        const working = /^(working|active|executing)$/i.test(String(agent.state || ''));
        const seen = agent.last_seen ? Date.parse(agent.last_seen) / 1000 : null;
        return {
          ...agent,
          code: agent.key,
          short: agent.name,
          building: agent.role || agent.name,
          status: working ? 'working' : 'idle',
          status_label: working ? 'Working' : agent.reachable === false ? 'Offline' : 'Ready',
          last_active: Number.isFinite(seen) ? seen : null,
          stats: {
            sessions_total: Number(agent.sessions) || 0,
            messages_7d: Number(agent.messages) || 0,
            tokens_24h: null
          }
        };
      }),
      fleet: { links: [], handoffs_recent: [] }
    };
    window.NX.applyAll();
    if (rebuildScene && window.__cityUnbind && window.__cityBind) {
      window.__cityUnbind();
      requestAnimationFrame(() => window.__cityBind());
    }
  }
  window.officeStateUpdate = acceptState;
  window.addEventListener('scylax:state', event => acceptState(event.detail));
  if (window.ScylaxState) acceptState(window.ScylaxState);
})();

/* scripts/city-campus.js */
/* Agent office: preserve the roster/link seams while arranging a single expandable room. */
(() => {
  const { S, seam, roster, fleet, byCode, plural, ago } = NX;
  const campus = { count: 0, shown: 0, hidden: 0, radius: 24, width: 28, depth: 28 };
  window.__scylaxCampus = campus;
  const liveLinks = () => S.offline ? [] : fleet().links || [];
  // Metadata changes refresh names and portraits as well as roster membership.
  campus.signature = () => JSON.stringify([roster().map(a => [a.code, a.name, a.role, a.building, a.avatar, a.portrait]),
    liveLinks().map(l => [l.from, l.to, l.title])]);
  const names = { EX:'Chief of Staff HQ', RS:'Research Institute', DA:'Data Citadel', CW:'Content Atelier', EA:'Comms Tower' };
  seam('city3dAgents', agents => {
    agents.splice(0, agents.length, ...roster().map(a => ({ id:a.code, seat:a.code, name:a.name,
      role:names[a.code] || a.building || a.role || a.name, height:3.2, x:0, z:0 })));
    campus.count = campus.shown = agents.length;
    campus.hidden = 0;
    campus.describe(agents);
  });
  campus.describe = agents => agents.forEach(a => {
    const seat = byCode(a.seat);
    if (!seat) return;
    const links = liveLinks(), out = links.find(l => l.from === seat.code), inc = links.find(l => l.to === seat.code);
    a.status = S.offline ? 'Offline' : seat.status_label;
    a.working = !S.offline && seat.status === 'working';
    a.task = out ? `Handing “${out.title}” to ${byCode(out.to)?.name || out.to}`
      : inc ? `Working on “${inc.title}” from ${byCode(inc.from)?.name || inc.from}`
      : seat.stats.sessions_total ? `${plural(seat.stats.sessions_total, 'session')} · last active ${ago(seat.last_active).toLowerCase()}` : 'No sessions yet';
    a.loadLabel = `${plural(seat.stats.messages_7d, 'message')} recorded`;
  });
  seam('city3dPlan', agents => {
    const columns = Math.min(8, Math.max(2, Math.ceil(Math.sqrt(agents.length || 1) / 2) * 2));
    const rows = Math.max(1, Math.ceil(agents.length / columns));
    const pitch = 6.8, aisle = 3.8;
    const span = (columns - 1) * pitch + aisle;
    agents.forEach((a, i) => {
      const col = i % columns, row = Math.floor(i / columns);
      a.x = col * pitch - span / 2 + (col >= columns / 2 ? aisle : 0);
      a.z = row * 7.8 - (rows - 1) * 7.8 / 2;
      a.row = row;
    });
    // Give the Chief of Staff a central desk at the front, with every other row behind them.
    const lead = agents.find(a => {
      const profile = byCode(a.seat);
      return /^(?:EX|default)$/i.test(a.seat) || /^(?:executor|chief of staff)\b/i.test(a.name || '')
        || /^chief of staff\b/i.test(profile?.role || '')
        || /^chief of staff\b/i.test(profile?.name || '')
        || String(profile?.profile || '').toLowerCase() === 'default'
        || (profile?.aliases || []).some(alias => /^default$/i.test(alias));
    });
    if (lead) {
      agents.filter(a => a !== lead).forEach(a => { a.z -= 3.9; });
      lead.x = 0;
      lead.z = rows * 3.9;
      lead.row = rows;
      lead.facingInward = true;
    }
    campus.width = Math.max(26, span + 10);
    campus.depth = Math.max(28, (rows + (lead ? 1 : 0)) * 7.8 + 18);
    campus.radius = Math.hypot(campus.width, campus.depth) / 2;
    return { width:campus.width, depth:campus.depth, columns, rows };
  });
  seam('city3dLinks', agents => {
    const index = new Map(agents.map((a,i) => [a.seat,i]));
    return liveLinks().map(l => [index.get(l.from),index.get(l.to),l.title])
      .filter(([a,b]) => a !== undefined && b !== undefined && a !== b);
  });
})();



/* scripts/city-scene.js */
/* Office controls and live cards, adapted from the original Agent HQ module. */
/* SCYLAX live · Agent HQ 3D camera controls
 *
 * The design shipped orbit-only controls with a low tilt limit, so the campus could not be moved: tilting toward the
 * horizon left it stuck at the bottom of the stage under empty sky. This gives it map-style navigation:
 *   drag                  move the city (any direction, so it can be pushed up or down the screen)
 *   right-drag / Shift+drag  rotate and tilt
 *   scroll                zoom toward the pointer
 *   double-click          fly to a landmark, or zoom in on the spot clicked
 *   buttons + keys        zoom (+/-), rotate (Q/E), tilt (W/S), move (arrows), reset (R)
 * The view never leaves the campus: the orbit target is kept inside its perimeter.
 */
(() => {
  const { $, $$, S, on, seam, currentPage, fleet, plural } = NX;
  const HINT = 'Drag to move · Right-drag or Shift-drag to rotate · Scroll to zoom · Double-click to fly in';
  const LIMIT = { radius: 38, low: 0.5, high: 5 };

  /* the palette's own "working" colour, resolved to an rgb() three.js can read */
  const workColour = () => {
    const probe = document.createElement('span');
    probe.setAttribute('aria-hidden', 'true');
    probe.setAttribute('data-probe', '');
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none';
    probe.style.color = 'var(--city3d-work)';
    (document.querySelector('.agent-city') || document.documentElement).append(probe);
    const value = getComputedStyle(probe).color;
    probe.remove();
    if (!value) return '#2b5fc4';
    /* a token that resolved through color-mix comes back as oklab(), which three.js cannot read;
       one pixel of canvas turns anything CSS accepts into plain 8-bit sRGB */
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const cx = canvas.getContext('2d', { willReadFrequently: true });
    cx.fillStyle = '#2b5fc4';
    cx.fillStyle = value;
    cx.fillRect(0, 0, 1, 1);
    const [r, g, b] = cx.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
  };

  let scene3d = null;
  let lastView = null;                                   // camera kept across rebuilds so the view does not jump

  seam('city3dScene', ctx => {
    const { T, scene, camera, controls, renderer, host, agents, roots, select } = ctx;
    const canvas = renderer.domElement;
    let disposed = false;
    const alive = () => !disposed && host.isConnected;
    window.__olvCityDrop.push(() => { disposed = true; });
    const campus = window.__scylaxCampus || { radius: 36 };
    const scale = `${campus.width}:${campus.depth}`;
    LIMIT.radius = campus.radius;
    const home = { position: camera.position.clone(), target: controls.target.clone() };
    if (lastView && lastView.scale === scale) {
      camera.position.copy(lastView.position);
      controls.target.copy(lastView.target);
    }
    campus.describe?.(agents);
    scene3d = { ctx, signature: campus.signature ? campus.signature() : '' };
    // Cards over the map, as on the 2D Agent HQ: live transfers bottom left, the selected landmark bottom right.
    // They reuse the 2D city's own card styles; the plain footer under the map is replaced by them.
    const footer = document.querySelector('.city3d-footer');
    if (footer) footer.hidden = true;
    const feedCard = document.createElement('aside');
    feedCard.className = 'city-live-feed';
    feedCard.setAttribute('aria-label', 'Live transfers');   /* named, so the landmark list says which one it is */
    const dossier = document.createElement('aside');
    dossier.className = 'city-dossier';
    dossier.setAttribute('aria-label', 'Selected agent');
    dossier.setAttribute('aria-live', 'polite');
    dossier.innerHTML = '<div class="city-dossier-head"><div><small></small><h3></h3></div><div class="avatar"></div></div><p></p>'
      + '<div class="city-dossier-grid"><div><small>Sessions</small><b></b></div><div><small>Tokens</small><b></b></div>'
      + '<div><small>Reply</small><b></b></div></div>';
    host.append(feedCard, dossier);
    let cardState = '', cardFor;
    const paintCards = () => {
      const f = fleet();
      const seatOf = code => NX.byCode(code);
      const shortOf = code => seatOf(code)?.short || code;
      const links = S.offline ? [] : (f.links || []).map(l => ({ ...l, open: true }));
      const rows = [...links, ...(S.offline ? [] : f.handoffs_recent || [])].slice(0, 3);
      const chosen = agents.find(a => a.label && a.label.classList.contains('selected')) || agents[0];
      const seat = chosen && seatOf(chosen.seat || chosen.id);
      const key = JSON.stringify([rows, chosen && chosen.id, seat && [seat.status_label, seat.stats.sessions_total, seat.stats.tokens_24h,
        seat.stats.avg_response_s, seat.last_active, seat.portrait, (seat.avatar || {}).id], chosen && chosen.task, S.offline]);
      if (key === cardState) return;
      if (chosen && chosen.id !== cardFor) {
        if (cardFor !== undefined) { dossier.classList.remove('is-fresh'); void dossier.offsetWidth; dossier.classList.add('is-fresh'); }
        cardFor = chosen.id;
      }
      cardState = key;
      const esc = v => String(v ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
      feedCard.innerHTML = `<small>Live transfers</small>` + (rows.length ? rows.map(h => `<div class="city-handoff"><i>${esc(h.from)}</i>`
        + `<div><b>${esc(shortOf(h.from))} → ${esc(shortOf(h.to))}</b><span>${esc(h.title || 'Board task')}</span></div>`
        + `<em>${h.open ? (h.status === 'running' ? 'In transit' : 'Queued') : esc(NX.ago(h.at))}</em></div>`).join('')
        : `<div class="city-handoff"><i>↔</i><div><b>${S.offline ? 'Live data unavailable' : 'No handoffs right now'}</b>`
          + `<span>Couriers set off when one agent passes work to another</span></div><em></em></div>`);
      if (!chosen || !seat) { $('h3', dossier).textContent = 'No agents yet'; $('p', dossier).textContent = 'Deploy an agent to give them a desk in your office.'; return; }
      $('small', dossier).textContent = `${chosen.role || seat.name} · ${S.offline ? 'Offline' : seat.status_label}`;
      $('h3', dossier).textContent = chosen.name;
      const avatar = $('.avatar', dossier);
      const pic = NX.avatar(seat);
      const art = pic ? pic.thumb : seat.portrait ? new URL(`assets/thumbs/${seat.portrait}.webp`, document.baseURI).href : '';
      avatar.textContent = art ? '' : seat.code;
      avatar.style.background = art ? `center/cover url('${art}')` : '';
      $('p', dossier).textContent = chosen.task || seat.role;
      const values = [NX.num(seat.stats.sessions_total), NX.tokens(seat.stats.tokens_24h), NX.secs(seat.stats.avg_response_s)];
      $$('.city-dossier-grid b', dossier).forEach((b, i) => { b.textContent = S.offline ? '—' : values[i]; });
    };
    // Click a building or its pin: a bubble rises above it. Chat opens the agent chat box; Watch
    // opens a read-only terminal tailing what the agent is doing (scripts/agent-watch.js).
    const pop = document.createElement('div');
    pop.className = 'city3d-chat-pop';
    pop.setAttribute('role', 'group');
    pop.hidden = true;
    pop.innerHTML = '<button type="button" data-pop="chat"></button><button type="button" data-pop="watch">▸ Watch</button>';
    host.appendChild(pop);
    let popFor = null;
    const showPop = agent => {
      const seat = agent && NX.byCode(agent.seat || agent.id);
      if (!seat) return;
      popFor = agent;
      const [chatBtn, watchBtn] = pop.children;
      chatBtn.textContent = `✦ Chat with ${seat.short || seat.name}`;
      chatBtn.setAttribute('aria-label', `Chat with ${seat.name}`);
      watchBtn.setAttribute('aria-label', `Watch what ${seat.name} is doing`);
      pop.setAttribute('aria-label', seat.name);
      pop.hidden = false;
    };
    pop.addEventListener('click', e => {
      e.stopPropagation();
      const btn = e.target.closest('button');
      if (!btn || !popFor) return;
      const code = popFor.seat || popFor.id;
      if (btn.dataset.pop === 'watch') window.__scylaxAgentWatch?.open(code);
      else window.__scylaxAgentChat?.open(code);
      pop.hidden = true;
    });
    agents.forEach(a => a.label && a.label.addEventListener('click', () => showPop(a)));
    let pressAt = null;
    canvas.addEventListener('pointerdown', e => { pressAt = [e.clientX, e.clientY]; });
    const popRay = new T.Raycaster();
    const popPointer = new T.Vector2();
    canvas.addEventListener('click', e => {
      if (!pressAt || Math.hypot(e.clientX - pressAt[0], e.clientY - pressAt[1]) > 5) return;   // a drag, not a click
      const rect = canvas.getBoundingClientRect();
      popPointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      popRay.setFromCamera(popPointer, camera);
      let owner = popRay.intersectObjects(roots, true)[0]?.object;
      while (owner && !owner.userData.agent) owner = owner.parent;
      if (owner) showPop(owner.userData.agent); else pop.hidden = true;                          // empty ground hides it
    });
    const followPop = () => {
      if (!alive()) return;
      if (!pop.hidden && popFor && popFor.label) {
        const pin = popFor.label;
        if (pin.hidden || pin.classList.contains('is-crowded')) { pop.style.opacity = '0'; } else {
          pop.style.opacity = '';
          pop.style.left = pin.style.left;
          pop.style.top = `${parseFloat(pin.style.top) - pin.offsetHeight - 8}px`;
        }
      }
      requestAnimationFrame(followPop);
    };
    requestAnimationFrame(followPop);
    host.addEventListener('city:selection', paintCards);
    window.__olvCityDrop.push(() => host.removeEventListener('city:selection', paintCards));
    paintCards();
    const cardLoop = setInterval(() => { if (!alive()) { clearInterval(cardLoop); return; } paintCards(); }, 400);

    window.__olvCityDrop.push(() => clearInterval(cardLoop));

    // Busy signal: the taupe ring at the foot of each landmark turns blue and pulses while its agent is working,
    // with a soft wave spreading out from it. Blue = working, as the retired Agents Office towers used it,
    // and it stands apart from the amber detailing already on every building.
    const WORK_BLUE = new T.Color(ctx.workColor || workColour());             // --city3d-work: the palette's own 'working' colour
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pulses = roots.map(root => {
      const ring = root.userData.activityRing;
      if (!ring) return null;
      const outer = ring.geometry.parameters.outerRadius;
      const liveMat = new T.MeshStandardMaterial({ color: WORK_BLUE.clone(), emissive: WORK_BLUE, emissiveIntensity: 0.5, roughness: 0.55 });
      const wave = new T.Mesh(new T.RingGeometry(outer - 0.05, outer + 0.18, 32),
        new T.MeshBasicMaterial({ color: WORK_BLUE, transparent: true, opacity: 0, depthWrite: false }));
      wave.rotation.x = -Math.PI / 2;
      wave.position.copy(ring.position);
      wave.position.y += 0.015;
      wave.visible = false;
      root.add(wave);
      window.__olvCityDrop.push(() => liveMat.dispose());
      return { root, ring, idleMat: ring.material, liveMat, wave, agent: root.userData.agent };
    }).filter(Boolean);
    // "Test pulse": show the busy signal on three random desks for a few seconds. Visual only - no agent is run.
    let previewUntil = 0;
    let previewSet = new Set();
    const toolbar = $('.city3d-toolbar');
    const toolGroup = toolbar && $('div', toolbar);
    const testButton = toolbar && $$('button', toolbar).find(b => b.dataset.pulseTest);
    const test = testButton || document.createElement('button');
    if (!testButton && toolGroup) {
      test.type = 'button';
      test.dataset.pulseTest = '1';
      test.title = 'Preview the busy pulse on three desks for 8 seconds (no agent is run)';
      toolGroup.insertBefore(test, document.querySelector('[data-city3d="reset"]'));
    }
    test.textContent = 'Test pulse';
    test.onclick = () => {
      previewUntil = previewUntil > performance.now() ? 0 : performance.now() + 8000;
      const shuffled = pulses.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
      previewSet = new Set(shuffled.slice(0, 3));
      if (!previewUntil) test.textContent = 'Test pulse';
      agents.forEach(a => { a.previewWorking = false; });
    };
    const beat = now => {
      if (!alive()) return;
      const phase = ((now / 1000) % 1.6) / 1.6;
      const previewing = now < previewUntil;
      if (previewUntil) {
        const left = Math.ceil((previewUntil - now) / 1000);
        const label = previewing ? `Stop test · ${left}s` : 'Test pulse';
        if (test.textContent !== label) test.textContent = label;
        if (!previewing) previewUntil = 0;
      }
      pulses.forEach(x => {
        x.agent.previewWorking = previewing && previewSet.has(x);
        const on = !!x.agent.working || !!x.agent.missionWorking || x.agent.previewWorking;
        if (x.agent.label) x.agent.label.classList.toggle('working', on);
        const mat = on ? x.liveMat : x.idleMat;
        if (x.ring.material !== mat) x.ring.material = mat;
        x.wave.visible = on;
        if (!on) return;
        x.liveMat.emissiveIntensity = reducedMotion ? 0.55 : 0.3 + 0.45 * Math.sin(Math.PI * phase);
        x.wave.scale.setScalar(reducedMotion ? 1.08 : 1 + phase * 0.42);
        x.wave.material.opacity = reducedMotion ? 0.35 : 0.5 * (1 - phase);
      });
      requestAnimationFrame(beat);
    };
    requestAnimationFrame(beat);
    controls.addEventListener('end', () => { lastView = { position: camera.position.clone(), target: controls.target.clone(), scale }; });

    controls.enablePan = true;
    controls.screenSpacePanning = true;              // vertical drags move the city up and down the screen
    controls.panSpeed = 1.15;
    controls.zoomToCursor = true;
    controls.minDistance = 4;
    controls.maxDistance = Math.max(50, campus.radius * 2.5);
    controls.minPolarAngle = 0.12;                   // allow an almost straight-down view
    controls.maxPolarAngle = 1.48;
    controls.mouseButtons = { LEFT: T.MOUSE.PAN, MIDDLE: T.MOUSE.DOLLY, RIGHT: T.MOUSE.ROTATE };  // Shift/Ctrl+left rotates
    controls.touches = { ONE: T.TOUCH.PAN, TWO: T.TOUCH.DOLLY_ROTATE };

    // Keep the orbit point and interior camera inside the enclosed atrium so the view never clips through walls or ceiling.
    const clamp = () => {
      if (window.__city3dInIntro) return;
      const t = controls.target;
      const before = t.clone();
      t.x = Math.max(-campus.width/2 + 1, Math.min(campus.width/2 - 1, t.x));
      t.z = Math.max(-campus.depth/2 + 1, Math.min(campus.depth/2 - 1, t.z));
      t.y = Math.min(LIMIT.high, Math.max(LIMIT.low, t.y));
      if (!before.equals(t)) camera.position.add(t.clone().sub(before));
      camera.position.x = Math.max(-campus.width/2 + 0.9, Math.min(campus.width/2 - 0.9, camera.position.x));
      camera.position.z = Math.max(-campus.depth/2 + 0.9, Math.min(campus.depth/2 - 0.6, camera.position.z));
      camera.position.y = Math.max(1.2, Math.min(10.8, camera.position.y));
    };
    controls.addEventListener('change', clamp);

    canvas.style.cursor = 'grab';
    canvas.addEventListener('pointerdown', () => { canvas.style.cursor = 'grabbing'; });
    /* Taken off again when the scene goes. Added anonymously on every build, it kept the canvas
       alive after the page had left, and with it the graphics context: after about sixteen
       visits the browser started losing the oldest one. */
    const handUp = () => { canvas.style.cursor = 'grab'; };
    window.addEventListener('pointerup', handUp);
    if (window.__olvCityDrop) window.__olvCityDrop.push(() => window.removeEventListener('pointerup', handUp));

    // --------------------------------------------------------------------------------------------- flights
    let flight = 0;
    const fly = (position, target, ms = 650) => {
      window.__city3dBuilding?.yieldToInterior?.();
      cancelAnimationFrame(flight);
      if (reducedMotion) ms = 1;
      const p0 = camera.position.clone();
      const t0 = controls.target.clone();
      const start = performance.now();
      const lift = ms >= 600 ? Math.min(1.4, p0.distanceTo(position) * 0.04) : 0;
      const step = now => {
        if (!alive()) return;
        const k = Math.min(1, (now - start) / ms);
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        camera.position.lerpVectors(p0, position, e);
        if (lift) camera.position.y += Math.sin(Math.PI * e) * lift;
        controls.target.lerpVectors(t0, target, e);
        controls.update();
        if (k < 1) flight = requestAnimationFrame(step);
        else lastView = { position:camera.position.clone(), target:controls.target.clone(), scale };
      };
      flight = requestAnimationFrame(step);
    };
    const cancelFlight = () => cancelAnimationFrame(flight);
    controls.addEventListener('start', cancelFlight);
    window.__olvCityDrop.push(cancelFlight);
    const offset = () => camera.position.clone().sub(controls.target);
    const zoom = factor => {
      const off = offset();
      const dist = Math.min(controls.maxDistance, Math.max(controls.minDistance, off.length() * factor));
      fly(controls.target.clone().add(off.setLength(dist)), controls.target.clone(), 280);
    };
    const orbit = (dTheta, dPhi) => {
      const s = new T.Spherical().setFromVector3(offset());
      s.theta += dTheta;
      s.phi = Math.min(controls.maxPolarAngle, Math.max(controls.minPolarAngle, s.phi + dPhi));
      fly(controls.target.clone().add(new T.Vector3().setFromSpherical(s)), controls.target.clone(), 320);
    };
    const move = (dx, dz) => {
      // Along the ground, relative to where the camera faces.
      const forward = new T.Vector3(controls.target.x - camera.position.x, 0, controls.target.z - camera.position.z).normalize();
      const right = new T.Vector3().crossVectors(forward, new T.Vector3(0, 1, 0));
      const step = offset().length() * 0.12;
      const delta = right.multiplyScalar(dx * step).add(forward.multiplyScalar(dz * step));
      fly(camera.position.clone().add(delta), controls.target.clone().add(delta), 260);
    };
    const reset = () => fly(home.position.clone(), home.target.clone());

    const flyToAgent = a => {
      select(a);
      const target = new T.Vector3(a.x,1.65,a.z+(a.facingInward?0.3:-0.3));
      fly(target.clone().add(new T.Vector3(3.6,4.5,a.facingInward?-7.5:7.5)),target);
    };
    agents.forEach(a => a.label.addEventListener('dblclick', () => flyToAgent(a)));

    // ---------------------------------------------------------------------------------------- double-click
    const ray = new T.Raycaster();
    const pointer = new T.Vector2();
    const ground = new T.Plane(new T.Vector3(0, 1, 0), 0);
    canvas.addEventListener('dblclick', e => {
      const rect = canvas.getBoundingClientRect();
      pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(roots, true)[0];
      let owner = hit && hit.object;
      while (owner && !owner.userData.agent) owner = owner.parent;
      const off = offset();
      if (owner) {
        const a = owner.userData.agent;
        flyToAgent(a);
        return;
      }
      const spot = ray.ray.intersectPlane(ground, new T.Vector3());
      if (!spot) return;
      const dist = Math.max(controls.minDistance, off.length() * 0.6);
      fly(spot.clone().add(off.setLength(dist)), spot);
    });

    // --------------------------------------------------------------------------------------------- toolbar
    const bar = $('.city3d-toolbar');
    const hint = $('span', bar);
    if (hint) hint.textContent = HINT;
    const group = bar && $('div', bar);
    group?.querySelectorAll('[data-office-view]').forEach(b => b.remove());
    if (group) {
      group.dataset.scylax = '1';
      const make = (label, aria, fn) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.officeView = '1';
        b.textContent = label;
        b.setAttribute('aria-label', aria);
        b.title = aria;
        b.addEventListener('click', fn);
        return b;
      };
      group.prepend(
        make('−', 'Zoom out', () => zoom(1.25)),
        make('+', 'Zoom in', () => zoom(0.8)),
        make('⟲', 'Rotate left', () => orbit(0.35, 0)),
        make('⟳', 'Rotate right', () => orbit(-0.35, 0)),
        make('⤒', 'Tilt toward a top view', () => orbit(0, -0.18)),
        make('⤓', 'Tilt toward the horizon', () => orbit(0, 0.18)),
      );
    }
    const resetButton = document.querySelector('[data-city3d="reset"]');
    if (resetButton) resetButton.onclick = reset;

    // -------------------------------------------------------------------------------------------- keyboard
    host.tabIndex = 0;
    host.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight + - Q E W S R');
    const keydown = e => {
      if (e.target !== host && e.target !== canvas) return;
      const keys = {
        ArrowUp: () => move(0, 1), ArrowDown: () => move(0, -1), ArrowLeft: () => move(-1, 0), ArrowRight: () => move(1, 0),
        '+': () => zoom(0.8), '=': () => zoom(0.8), '-': () => zoom(1.25), _: () => zoom(1.25),
        q: () => orbit(0.35, 0), e: () => orbit(-0.35, 0), w: () => orbit(0, -0.18), s: () => orbit(0, 0.18), r: reset,
      };
      const fn = keys[e.key] || keys[e.key.toLowerCase()];
      if (!fn || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      fn();
    };
    host.addEventListener('keydown', keydown);
    window.__olvCityDrop.push(() => host.removeEventListener('keydown', keydown));
  });

  // ------------------------------------------------------------------------------------------ live state
  on('city3d', 'city3d-live', () => {
    const campus = window.__scylaxCampus;
    const root = $('.agent-city');
    if (!root || !campus) return;
    const links = S.offline ? [] : fleet().links || [];
    const readouts = $$('.city-readouts > div', root);
    const set = (el, label, value) => {
      if (!el) return;
      if ($('small', el).textContent !== label) $('small', el).textContent = label;
      if ($('b', el).textContent !== String(value)) $('b', el).textContent = String(value);
    };
    set(readouts[0], 'Residents', campus.count || '—');
    set(readouts[1], 'Live handoffs', links.length);
    const lead = $('.city-hero p', root);
    const copy = `${plural(campus.count || 0, 'agent')}, one shared office. Every agent you deploy gets their own `
      + 'desk, and couriers follow the aisles whenever one agent hands work to another.';
    if (lead && lead.textContent !== copy) lead.textContent = copy;
    const feedLabel = $('.city3d-footer small', root);
    if (feedLabel && feedLabel.textContent !== 'Live handoffs') feedLabel.textContent = 'Live handoffs';
    const feed = $('#city3d-transfer');
    if (feed && !links.length) {
      const idle = 'No handoffs right now. Couriers appear when an agent passes work to another on the Hermes board.';
      if (feed.textContent !== idle) feed.textContent = idle;
    }
    const note = $('.city3d-toolbar span', root);
    if (note && campus.hidden) {
      const more = ` · ${plural(campus.hidden, 'more agent')} not shown`;
      if (!note.textContent.endsWith(more)) note.textContent = note.textContent.replace(/ · \d+ more agents? not shown$/, '') + more;
    }
    if (!scene3d || !scene3d.ctx.host.isConnected) return;
    const { agents } = scene3d.ctx;
    campus.describe(agents);
    agents.forEach(a => {
      if (!a.label) return;
      a.label.classList.toggle('working', !!a.working);
      a.label.title = `${a.name} · ${a.status} · Double-click to fly closer`;
      a.label.setAttribute('aria-label', `Select ${a.name}, ${a.status}`);
    });
    // The crew or the handoffs changed: rebuild the campus (the camera view is kept).
    if (campus.signature() !== scene3d.signature && currentPage() === 'city3d' && typeof renderPage === 'function' && !scene3d.rebuilding) {
      scene3d.rebuilding = true;
      setTimeout(() => { if (currentPage() === 'city3d') renderPage('city3d'); }, 80);
    }
  });
})();


/* scripts/city.js */
/* Agent Office: a shared room with individually selectable desks and seated avatars.
 * The existing NX roster, live handoff, camera, dossier and activity seams remain in use.
 * Geometry is deliberately lightweight; desk primitives share geometry and material resources.
 */
(() => {
  'use strict';

  let city3dCleanup = () => {};
  let selectedSeat = null;
  // A seat with no chosen picture wears the same default the voice rail gives it.
  const DEFAULT_PORTRAITS = ['agent-software-developer-classic', 'agent-scene-researcher-01',
    'agent-finance-assistant-classic', 'agent-product-manager-classic', 'agent-customer-support-lead-classic'];
  /* Avatar pictures cut out of their dark studio backdrop, kept across rebuilds. The backdrop is a
     flat near-black but the suits are dark too, so it is found in 4px blocks (dark and untextured)
     flooded in from the top edge, which stops at the head and shoulders instead of eating the
     fabric. The bottom edge fades out behind the desk. */
  const cutouts = new Map();
  // Draws one picture (an image or a decoded frame) into an N x N square and keys out its backdrop.
  // Supplied circular badges have white corners; older portraits have near-black backdrops.
  const keyOut = (src, w, h, N) => {
        const B = 4, G = N / B, c = document.createElement('canvas'); c.width = c.height = N;
        const x = c.getContext('2d', { willReadFrequently: true }), k = Math.min(w, h);
        x.drawImage(src, (w - k) / 2, (h - k) / 2, k, k, 0, 0, N, N);
        const d = x.getImageData(0, 0, N, N).data, plain = new Uint8Array(G * G), keyed = new Uint8Array(G * G);
        const lightBackdrop = d[0] >= 240 && d[1] >= 240 && d[2] >= 240;
        for (let by = 0; by < G; by++) for (let bx = 0; bx < G; bx++) {
          let sum = 0, max = 0;
          for (let v = 0; v < B; v++) for (let u = 0; u < B; u++) {
            const i = ((by * B + v) * N + bx * B + u) * 4, l = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
            sum += l; if (l > max) max = l;
          }
          plain[by * G + bx] = lightBackdrop ? sum / (B * B) >= 245 : sum / (B * B) <= 9 && max <= 16;
        }
        const stack = [];
        for (let bx = 0; bx < G; bx++) if (plain[bx]) { keyed[bx] = 1; stack.push(bx); }
        while (stack.length) {
          const i = stack.pop(), bx = i % G;
          [bx > 0 && i - 1, bx < G - 1 && i + 1, i - G, i + G].forEach(j => {
            if (j !== false && j >= 0 && j < G * G && plain[j] && !keyed[j]) { keyed[j] = 1; stack.push(j); }
          });
        }
        const m = document.createElement('canvas'); m.width = m.height = G;
        const mx = m.getContext('2d'), md = mx.createImageData(G, G);
        keyed.forEach((v, i) => { md.data[i * 4 + 3] = v ? 0 : 255; });
        mx.putImageData(md, 0, 0);
        x.globalCompositeOperation = 'destination-in'; x.imageSmoothingEnabled = true; x.drawImage(m, 0, 0, N, N);
        const fade = x.createLinearGradient(0, N * 0.8, 0, N);
        fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, '#000');
        x.globalCompositeOperation = 'destination-out'; x.fillStyle = fade; x.fillRect(0, N * 0.8, N, N * 0.2);
        return c;
  };
  const cutout = url => {
    if (!cutouts.has(url)) cutouts.set(url, new Promise((done, fail) => {
      const img = new Image();
      img.onerror = fail;
      img.onload = () => done(keyOut(img, img.width, img.height, 384));
      img.src = url;
    }).catch(err => { cutouts.delete(url); throw err; }));
    return cutouts.get(url);
  };
  /* The same portraits also ship as short looping WebP animations (assets/motion/, what the voice
     page plays): lit visors flicker and circuit light runs over the suits. Every frame is keyed out
     once and packed into one atlas, so playing it in the office only moves texture coordinates.
     Resolves to null where the browser cannot decode animation frames; the still is used then. */
  const motions = new Map();
  const motion = url => {
    if (!motions.has(url)) motions.set(url, (async () => {
      if (typeof ImageDecoder !== 'function') return null;
      const res = await fetch(url);
      if (!res.ok || !/image\/webp/.test(res.headers.get('content-type') || '')) return null;
      const dec = new ImageDecoder({ data: await res.arrayBuffer(), type: 'image/webp' });
      await dec.tracks.ready;
      const count = Math.min(dec.tracks.selectedTrack.frameCount, 32);
      if (count < 2) { dec.close(); return null; }
      const N = 256, cols = 8, rows = Math.ceil(count / cols), atlas = document.createElement('canvas');
      atlas.width = cols * N; atlas.height = rows * N;
      const ax = atlas.getContext('2d');
      let total = 0;
      for (let i = 0; i < count; i++) {
        const { image } = await dec.decode({ frameIndex: i });
        total += image.duration || 0;
        ax.drawImage(keyOut(image, image.displayWidth, image.displayHeight, N), (i % cols) * N, Math.floor(i / cols) * N);
        image.close();
      }
      dec.close();
      return { atlas, count, cols, rows, frameMs: Math.max(40, total / count / 1000 || 90) };
    })().catch(() => null));
    return motions.get(url);
  };
  let transfersPaused = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* The campus takes its colours from the same root tokens the rest of the dashboard does: the
     --city3d-* family in styles/shell.css. A token may hold an oklch() or a color-mix(), neither of
     which three.js can parse, so the value is read back off a probe element: getComputedStyle always
     reports a resolved rgb(), whatever the token was written as. The probe is attached to the
     office scope, so it inherits Scylax's local palette tokens while attached. */
  const paint = (() => {
    let probe = null, cx = null;
    /* Every material asked for its colour separately, and every ask was a getImageData, which is a
       synchronous read off the GPU: Chromium logged "GPU stall due to ReadPixels" on every visit
       to this page and to Health. A token resolves to one colour, so it is read once and kept. The
       cache is dropped when the palette changes, which is the only time an answer can differ. */
    const held = new Map();
    document.addEventListener('scylax:theme', () => held.clear());
    return name => {
      if (held.has(name)) return held.get(name);
      if (!probe) {
        probe = document.createElement('span');
        probe.setAttribute('aria-hidden', 'true');
        probe.setAttribute('data-probe', '');
        probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none';
        (document.querySelector('.agent-city') || document.documentElement).append(probe);
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        cx = canvas.getContext('2d', { willReadFrequently: true });
      }
      probe.style.color = '';
      probe.style.color = `var(${name})`;
      const value = getComputedStyle(probe).color;
      if (!value) return '#000';
      /* getComputedStyle hands back whatever colour space the token resolved in: a hex comes back
         as rgb(), but a color-mix(in oklab, …) comes back as oklab(), which three.js cannot read.
         One pixel of canvas converts anything CSS accepts into plain 8-bit sRGB. */
      cx.fillStyle = '#000';
      cx.fillStyle = value;
      cx.clearRect(0, 0, 1, 1);
      cx.fillRect(0, 0, 1, 1);
      const [r, g, b] = cx.getImageData(0, 0, 1, 1).data;
      const out = `rgb(${r}, ${g}, ${b})`;
      held.set(name, out);
      return out;
    };
  })();

  const initCity3D = async () => {
    const host = document.querySelector('#city3d-stage');
    if (!host) return;
    let stopped = false, frame = 0, observer, renderer, controls;
    /* Anything the scene hangs on the window rather than on its own canvas registers the way to
       undo itself here, so leaving the page really does leave nothing behind. */
    window.__olvCityDrop = [];
    const cleanup = () => {
      stopped = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      controls?.dispose();
      (window.__olvCityDrop || []).forEach(off => { try { off(); } catch (err) { /* already gone */ } });
      window.__olvCityDrop = [];
      if (renderer) {
        scene?.traverse(o => {
          o.geometry?.dispose();
          if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.map?.dispose(); m.dispose(); });
        });
        renderer.dispose();
        /* dispose frees what three.js allocated; the browser only takes the graphics context back when
           it is told to lose it, and it keeps about sixteen of them alive at most */
        try { renderer.forceContextLoss(); } catch (err) { /* older builds have no such method */ }
        if (renderer.domElement) renderer.domElement.remove();
        renderer = null;
      }
    };
    let scene;
    city3dCleanup = cleanup;

    let T, O;
    if (!host.querySelector('canvas')) {
      host.innerHTML = '<div class="city3d-status-state" role="status" aria-live="polite"><b>Initializing Scylax Agent Office…</b><span>Preparing architectural exterior, portal systems and live agent telemetry.</span></div>';
    }
    try {
      T = await import('three');
      ({ OrbitControls: O } = await import('three/addons/controls/OrbitControls.js'));
    } catch {
      host.innerHTML = '<div class="city3d-status-state is-error" role="alert"><b>The Scylax Agent Office could not load.</b><span>Please refresh the page and check your network connection.</span></div>';
      return;
    }
    if (stopped || !host.isConnected) return;
    const lowPower = innerWidth < 768 || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
    try { renderer = new T.WebGLRenderer({ antialias: !lowPower, powerPreference: 'high-performance' }); } catch {
      host.innerHTML = '<div class="city3d-status-state is-error" role="alert"><b>3D rendering is unavailable in this browser.</b><span>Enable hardware-accelerated WebGL to enter the interactive 3D workplace. Use the Agent Roster below to manage all agents.</span></div>';
      return;
    }
    host.textContent = '';
    host.append(renderer.domElement);
    // Fade the office in the first time only; live rebuilds swap the canvas without a flash.
    if (!window.__city3dShown) { window.__city3dShown = true; renderer.domElement.classList.add('is-entering'); }
    renderer.setPixelRatio(Math.min(devicePixelRatio, lowPower ? 1.5 : 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;

    scene = new T.Scene();
    // Reference palette: black glass, charcoal cloth, aged bronze and restrained amber light.
    const CP = {
      void:paint('--ink'), floor:paint('--ink-elevated'), plate:paint('--ink-elevated'),
      metal:paint('--secondary-foreground'), steel:paint('--ink-muted'),
      accent:paint('--accent'), light:paint('--ink-foreground'), bronze:paint('--accent-2'),
      amber:paint('--accent-2'), gold:paint('--accent-2'), work:paint('--city3d-work'),
    };
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const aniso = renderer.capabilities.getMaxAnisotropy();
    renderer.toneMappingExposure = 1.05;
    const camera = new T.PerspectiveCamera(50, 1, 0.1, 450);
    camera.position.set(0, 45, 61);
    controls = new O(camera, renderer.domElement);
    controls.target.set(0, 2, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;                  // a little glide after the hand lets go
    controls.rotateSpeed = 0.75;
    controls.zoomSpeed = 0.85;
    controls.minDistance = 23;
    controls.maxDistance = 82;
    controls.maxPolarAngle = 1.28;

    // Low ambient, a soft daylight key through the windows, and a accent wash from either side.
    scene.add(new T.HemisphereLight(CP.light, CP.void, 1.15));
    const sun = new T.DirectionalLight(CP.light, 2.4);
    sun.position.set(-12, 28, 18);
    scene.add(sun);
    const fill = new T.DirectionalLight(CP.bronze, 0.78);
    fill.position.set(20, 12, -15);
    scene.add(fill);
    const rim = new T.DirectionalLight(CP.accent, 1.65);
    rim.position.set(-22, 8, -10);
    scene.add(rim);
    // A warm front light, like the amber glow behind the crew portraits, puts gold highlights on the helmets.
    const warm = new T.DirectionalLight(CP.light, 0.95);
    warm.position.set(4, 10, 30);
    scene.add(warm);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    sun.castShadow = true;
    sun.shadow.mapSize.set(lowPower ? 1024 : 2048, lowPower ? 1024 : 2048);
    Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 85 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;

    /* A small accent room, rendered once into an environment map, gives the helmets, the desk glass and
       the floor something to reflect. Without it a black gloss reads as flat black. */
    const pmrem = new T.PMREMGenerator(renderer);
    const envScene = new T.Scene();
    envScene.background = new T.Color(CP.void);
    const envBox = new T.BoxGeometry(1, 1, 1);
    [[CP.bronze,-6,2,-4,0.4,6,8], [CP.light,6,3,-2,0.4,5,9], [CP.light,0,7,0,10,0.4,4], [CP.steel,0,2,8,5,4,0.4], [CP.accent,-4,-1,6,4,1,0.4]]
      .forEach(([c,x,y,z,w,h,d]) => {
        const m = new T.Mesh(envBox, new T.MeshBasicMaterial({ color: c }));
        m.position.set(x, y, z); m.scale.set(w, h, d); envScene.add(m);
      });
    const envTarget = pmrem.fromScene(envScene, 0.035);
    const envMap = envTarget.texture;
    envScene.traverse(o => o.material?.dispose());
    envBox.dispose();
    pmrem.dispose();
    scene.environment = envMap;
    window.__olvCityDrop.push(() => envTarget.dispose());

    const material = (color, roughness = 0.75, metalness = 0.02) => new T.MeshStandardMaterial({ color, roughness, metalness });
    // Accent: unlit and outside tone mapping, so it stays saturated instead of washing to white.
    const glow = (color, opacity = 1, extra = {}) => new T.MeshBasicMaterial({ color, toneMapped: false,
      ...(opacity < 1 ? { transparent: true, opacity, depthWrite: false } : {}), ...extra });
    const floorMat = material(CP.floor, 0.42, 0.22), plate = material(CP.plate, 0.52, 0.48);
    const metal = material(CP.metal, 0.35, 0.78), steel = material(CP.steel, 0.3, 0.82);
    const blackGlass = material('#14120f', 0.16, 0.42), leather = material('#171614', 0.7, 0.02);
    const archGlass = new T.MeshPhysicalMaterial({ color: '#1b2630', roughness: 0.14, metalness: 0.18, transparent: true, opacity: 0.34, depthWrite: false });
    const warmGlass = new T.MeshPhysicalMaterial({ color: '#2b2116', roughness: 0.18, metalness: 0.24, transparent: true, opacity: 0.42, depthWrite: false });
    const gold = new T.MeshStandardMaterial({ color: CP.gold, roughness: 0.26, metalness: 1, emissive: '#26170a', emissiveIntensity: 0.12 });
    const shell = new T.MeshPhysicalMaterial({ color: '#0b0a09', roughness: 0.21, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.12 });
    const tie = material('#08080a', 0.35, 0.2);
    // The crew portraits light every helmet and lapel in cyan, with small orange pips.
    const visorLight = glow('#3fd6ff'), visorDim = glow('#3fd6ff', 0.55, { transparent: true }), pip = glow(CP.accent);
    blackGlass.envMapIntensity = 0.5; shell.envMapIntensity = 1.35; floorMat.envMapIntensity = 0.78; archGlass.envMapIntensity = 1.1;
    const amberLine = glow(CP.accent), warmLine = glow(CP.light, 0.88), bronzeLine = glow(CP.bronze, 0.85), workLine = glow(CP.work, 0.85);
    const amberDim = glow('#6b4426'), bronzeDim = material('#5b4937',0.46,0.74);
    const holoWire = glow(CP.light, 0.65, { wireframe: true });
    // Desk trim and holo screen: city-mood fades both to the working colour while an agent is busy.
    const trim = new T.MeshStandardMaterial({ color: CP.accent, emissive: CP.accent, emissiveIntensity: 0.16, roughness: 0.42 });
    const screen = new T.MeshStandardMaterial({ color: '#756754', emissive: '#c9af88', emissiveIntensity: 0.28, roughness: 0.58, side: T.DoubleSide });
    const ledMats = [CP.accent, CP.light, CP.bronze, CP.work].map(c => { const m = glow(c); m.userData.base = new T.Color(c); return m; });
    // Smooth curves throughout: the helmets, rings and cylinders are what the eye reads first.
    const unitBox = new T.BoxGeometry(1,1,1), unitCylinder = new T.CylinderGeometry(1,1,1,40);
    const sphere = new T.SphereGeometry(1,24,16);
    const cuffGeo = new T.CylinderGeometry(1,1,1,16);
    const limbGeo = new T.CapsuleGeometry(1, 1, 5, 12);
    const earGeo = new T.TorusGeometry(0.095, 0.009, 8, 32);
    const emblemRing = new T.TorusGeometry(0.37, 0.025, 12, 96), emblemHalo = new T.TorusGeometry(0.46, 0.008, 8, 96);
    const windowViews = [];
    const add = (g, geo, mat, x=0,y=0,z=0) => {
      const m = new T.Mesh(geo,mat); m.position.set(x,y,z);
      m.castShadow = m.receiveShadow = !mat.isMeshBasicMaterial && !mat.transparent;
      g.add(m); return m;
    };
    const box = (g,w,h,d,x,y,z,mat=plate) => { const m=add(g,unitBox,mat,x,y,z);m.scale.set(w,h,d);return m; };
    const cyl = (g,r,h,x,y,z,mat=plate) => { const m=add(g,unitCylinder,mat,x,y,z);m.scale.set(r,h,r);return m; };
    const orb = (g,r,x,y,z,mat) => { const m=add(g,sphere,mat,x,y,z);m.scale.setScalar(r);return m; };
    // Canvas art is drawn at twice its nominal size and filtered anisotropically, so it stays sharp at an angle.
    const canvasTexture = (w, h, draw, k = 2) => {
      const c = document.createElement('canvas'); c.width = w * k; c.height = h * k;
      const cx = c.getContext('2d'); cx.scale(k, k);
      draw(cx, w, h);
      const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = aniso; return t;
    };
    // Low brightness display artwork; live state still colours the screen and desk trim.
    const monitorArt = canvasTexture(384,216,(x,w,h)=>{
      x.fillStyle=CP.void;x.fillRect(0,0,w,h);
      x.fillStyle=CP.accent;x.font='600 13px "IBM Plex Mono", monospace';x.fillText('SCYLAX // NODE TELEMETRY',16,24);
      x.fillStyle=CP.bronze;x.fillRect(16,34,w-32,1.5);
      for(let i=0;i<7;i++){
        x.fillStyle=i%3?CP.steel:CP.amber;x.fillRect(18,52+i*18,86+(i*37)%165,3.5);
        x.fillStyle=CP.void;x.fillRect(18,60+i*18,50+(i*23)%110,2);
      }
      x.strokeStyle=CP.accent;x.lineWidth=2.2;x.beginPath();
      [0,14,8,28,22,40,34,58].forEach((y,i)=>i?x.lineTo(260+i*14,192-y):x.moveTo(260,192));x.stroke();
    });
    screen.map=screen.emissiveMap=monitorArt;
    const slateArt = canvasTexture(160,240,(x,w,h)=>{
      x.fillStyle=CP.void;x.fillRect(0,0,w,h);
      x.fillStyle=CP.bronze;x.fillRect(12,16,w-24,3);
      for(let i=0;i<9;i++){
        x.fillStyle=i%2?CP.steel:CP.amber;
        x.fillRect(14,34+i*20,36+(i*29)%88,4);
      }
    });
    const slateMat = glow('#d8cfc2', 0.88, { map: slateArt, side: T.DoubleSide });
    window.__olvCityDrop.push(() => { monitorArt.dispose(); slateArt.dispose(); });
    // Restrained architectural twilight sky gradient
    scene.background = canvasTexture(4, 256, (x, w, h) => {
      const g = x.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#0a0d12');
      g.addColorStop(0.46, '#12151a');
      g.addColorStop(0.76, '#1d1915');
      g.addColorStop(1, CP.void);
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    }, 1);
    window.__olvCityDrop.push(() => scene.background.dispose());
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    const agents = [];
    window.scylaxLive?.city3dAgents?.(agents);
    const plan = window.scylaxLive.city3dPlan(agents);
    const {width,depth} = plan;
    const wallH = 11.6, mezzY = 5.0;
    scene.fog = new T.Fog(CP.void, 52 + depth * 0.55, 165 + depth * 1.35);
    // Settled interior camera sits inside the enclosed atrium beneath the 11.6m coffered ceiling.
    camera.position.set(0, 8.6, depth / 2 - 1.4);
    controls.target.set(0, 2.6, Math.max(-2.0, (plan.rows - 3) * 3.5));
    camera.far = Math.max(340, depth * 5);
    camera.updateProjectionMatrix();
    const shadowSpan = Math.max(width,depth)/2+16;
    Object.assign(sun.shadow.camera,{left:-shadowSpan,right:shadowSpan,top:shadowSpan,bottom:-shadowSpan,far:depth+130});
    sun.shadow.camera.updateProjectionMatrix();

    // ------------------------------------------------------------------ Architectural Plinth & Floor
    box(scene,width+1.6,0.52,depth+1.6,0,-0.32,0,metal);
    box(scene,width+2.2,0.08,depth+2.2,0,-0.56,0,bronzeDim);
    const tile = canvasTexture(256, 256, (x, w, h) => {
      x.fillStyle = CP.floor; x.fillRect(0, 0, w, h);
      x.strokeStyle = 'rgba(195, 162, 118, 0.11)'; x.lineWidth = 2;
      x.strokeRect(1, 1, w - 2, h - 2);
      x.strokeStyle = 'rgba(185, 152, 110, 0.04)'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(w/2, 0); x.lineTo(w/2, h); x.moveTo(0, h/2); x.lineTo(w, h/2); x.stroke();
      x.fillStyle = 'rgba(205, 170, 122, 0.12)'; [[0,0],[w,0],[0,h],[w,h]].forEach(([px,py]) => { x.beginPath(); x.arc(px, py, 4, 0, Math.PI*2); x.fill(); });
    });
    tile.wrapS = tile.wrapT = T.RepeatWrapping;
    tile.repeat.set((width - 1) / 3.2, (depth - 1) / 3.2);
    floorMat.map = tile; floorMat.color.set('#ffffff');
    box(scene,width-0.6,0.06,depth-0.6,0,0,0,floorMat);
    [-width/2+0.55, width/2-0.55].forEach(x => box(scene,0.04,0.02,depth-1.2,x,0.045,0,amberDim));
    [-depth/2+0.55, depth/2-0.55].forEach(z => box(scene,width-1.2,0.02,0.04,0,0.045,z,amberDim));

    // Central Architectural Walkway down the main atrium aisle (x = 0)
    box(scene,3.4,0.025,depth-1.2,0,0.042,0,blackGlass);
    [-1.7,1.7].forEach(x=>box(scene,0.045,0.03,depth-1.2,x,0.06,0,bronzeDim));
    [-1.58,1.58].forEach(x=>box(scene,0.02,0.025,depth-1.6,x,0.064,0,amberDim));
    for(let z=-depth/2+2.6;z<depth/2-1.8;z+=3.2){
      box(scene,3.1,0.018,0.06,0,0.056,z,bronzeDim);
    }

    // ------------------------------------------------------------------ Enclosed Multi-Level Interior Atrium (y = 0..11.6m)
    const back = new T.Group(); scene.add(back);
    // Back structural command wall rising full height to meet the 11.6m coffered ceiling
    box(back,width+0.8,wallH,0.38,0,wallH/2,-depth/2,plate);
    box(back,width,0.07,0.12,0,0.42,-depth/2+0.2,warmLine);
    box(back,width,0.06,0.12,0,mezzY,-depth/2+0.22,bronzeLine);
    box(back,width,0.08,0.16,0,wallH-0.28,-depth/2+0.24,warmLine);
    [-width/2+1.2,-6.4,6.4,width/2-1.2].forEach(x=>{
      box(back,0.38,wallH,0.44,x,wallH/2,-depth/2+0.18,metal);
      box(back,0.06,wallH-0.8,0.08,x,wallH/2,-depth/2+0.41,bronzeDim);
    });

    // Recessed Ground-Floor Operations Briefing Alcove at center of Back Wall (y = 0..4.8m)
    const coreZ = -depth/2 + 0.52;
    box(back,8.6,4.6,0.75,0,2.35,-depth/2+0.22,blackGlass);
    box(back,8.8,0.14,0.92,0,4.72,-depth/2+0.28,metal);
    box(back,8.4,0.04,0.08,0,4.62,-depth/2+0.72,warmLine);
    [-4.1, -2.1, 2.1, 4.1].forEach(x => {
      box(back,0.18,4.5,0.28,x,2.3,coreZ,metal);
      box(back,0.04,4.2,0.05,x,2.3,coreZ+0.15,bronzeDim);
    });
    // Low architectural briefing table & warm indirect wall wash
    box(back,3.6,0.12,1.1,0,0.82,coreZ+0.35,blackGlass);
    box(back,3.65,0.03,1.14,0,0.88,coreZ+0.35,gold);
    [-1.4, 1.4].forEach(x => box(back,0.14,0.76,0.7,x,0.42,coreZ+0.35,metal));

    // Second-Floor Operations Gallery Walkway spanning the Back Wall (y = 5.0m)
    const bridgeD = 2.3, bridgeZ = -depth/2 + bridgeD/2 + 0.15;
    box(back,width-0.8,0.22,bridgeD,0,mezzY,bridgeZ,metal);
    box(back,width-1.2,0.04,0.07,0,mezzY-0.08,bridgeZ+bridgeD/2+0.02,warmLine);
    box(back,width-1.2,1.05,0.05,0,mezzY+0.62,bridgeZ+bridgeD/2-0.05,archGlass);
    box(back,width-1.0,0.06,0.09,0,mezzY+1.16,bridgeZ+bridgeD/2-0.05,gold);
    for(let x=-width/2+2.5;x<=width/2-2.5;x+=4.5){
      box(back,0.07,1.1,0.07,x,mezzY+0.6,bridgeZ+bridgeD/2-0.05,steel);
    }
    [-7.5, -2.5, 2.5, 7.5].forEach(x => {
      if (Math.abs(x) < width/2 - 2) {
        box(back,1.5,0.76,0.5,x,mezzY+0.46,bridgeZ+0.3,blackGlass);
        box(back,1.35,0.03,0.04,x,mezzY+0.86,bridgeZ+0.52,gold);
      }
    });

    // Dusk city skyline visible through the West and East window bays
    const skyline = canvasTexture(2048, 512, (x, w, h) => {
      const sky = x.createLinearGradient(0,0,0,h);
      sky.addColorStop(0,'#0e1217'); sky.addColorStop(0.55,'#1e2024'); sky.addColorStop(1,'#473728');
      x.fillStyle = sky; x.fillRect(0,0,w,h);
      const lights = ['#cda574','#c7bfad','#9a7b56','#fbe6bf'];
      [[140,320,'#1f1d1b',0.28],[190,410,'#141311',0.42]].forEach(([lo,hi,fillC,lit]) => {
        for (let bx = 0; bx < w;) {
          const bw = 44 + rnd()*105, bh = lo + rnd()*(hi-lo), top = h - bh;
          x.fillStyle = fillC; x.fillRect(bx, top, bw, bh);
          for (let wy = top + 8; wy < h - 6; wy += 9) for (let wx = bx + 5; wx < bx + bw - 6; wx += 7) {
            if (rnd() > lit) continue;
            x.globalAlpha = 0.24 + rnd()*0.42; x.fillStyle = lights[rnd() < 0.62 ? 0 : (rnd()*4)|0]; x.fillRect(wx, wy, 3, 4);
          }
          x.globalAlpha = 1;
          bx += bw + 3 + rnd()*14;
        }
      });
    });
    skyline.wrapS = T.RepeatWrapping;

    // West Curtain Wall & Second-Floor Mezzanine Gallery (x = -width/2, y = 0..11.6m)
    const side = new T.Group(); scene.add(side);
    box(side,0.38,wallH,depth+0.6,-width/2,wallH/2,0,plate);
    box(side,0.44,0.48,depth,-width/2,wallH-0.24,0,metal);
    box(side,0.07,0.05,depth-0.8,-width/2+0.24,wallH-0.48,0,warmLine);
    // West Mezzanine Gallery at y = 5.0m
    box(side,2.0,0.22,depth-1.6,-width/2+1.05,mezzY,0,metal);
    box(side,0.05,0.04,depth-1.8,-width/2+2.02,mezzY-0.07,0,warmLine);
    box(side,0.05,1.0,depth-1.8,-width/2+1.98,mezzY+0.58,0,archGlass);
    box(side,0.07,0.06,depth-1.8,-width/2+1.98,mezzY+1.1,0,gold);
    for(let z=-depth/2+3;z<depth/2-1;z+=5.5){
      const view = skyline.clone(); view.repeat.set(0.3, 1); view.offset.set(rnd()*0.7, 0); view.needsUpdate = true; windowViews.push({ view, base: view.offset.x });
      const pane = add(side,new T.PlaneGeometry(4.9,8.8),new T.MeshBasicMaterial({map:view,color:'#bfb7a8',toneMapped:false}),-width/2+0.21,5.6,z);
      pane.rotation.y = Math.PI/2;
      box(side,0.38,wallH-0.4,0.22,-width/2+0.12,wallH/2,z-2.7,metal);
      box(side,0.05,wallH-0.8,0.05,-width/2+0.31,wallH/2,z-2.7,bronzeDim);
      box(side,0.24,0.06,4.9,-width/2+0.16,1.12,z,amberDim);
    }

    // East Two-Story Specialist Wing & Mezzanine Gallery (x = +width/2, y = 0..11.6m)
    const rightWing = new T.Group(); scene.add(rightWing);
    box(rightWing,0.38,wallH,depth+0.6,width/2,wallH/2,0,plate);
    box(rightWing,0.44,0.48,depth,width/2,wallH-0.24,0,metal);
    box(rightWing,0.07,0.05,depth-0.8,width/2-0.24,wallH-0.48,0,warmLine);
    // East Second-Floor Mezzanine Gallery (y = 5.0m)
    box(rightWing,2.1,0.22,depth-1.6,width/2-1.1,mezzY,0,metal);
    box(rightWing,0.05,0.04,depth-1.8,width/2-2.12,mezzY-0.07,0,warmLine);
    box(rightWing,0.05,1.0,depth-1.8,width/2-2.08,mezzY+0.58,0,archGlass);
    box(rightWing,0.07,0.06,depth-1.8,width/2-2.08,mezzY+1.1,0,gold);
    for(let z=-depth/2+3.5;z<depth/2-2;z+=6.2){
      const view = skyline.clone(); view.repeat.set(0.28, 0.65); view.offset.set(rnd()*0.7, 0.25); view.needsUpdate = true; windowViews.push({ view, base: view.offset.x });
      const pane = add(rightWing,new T.PlaneGeometry(5.5,4.2),new T.MeshBasicMaterial({map:view,color:'#b8b0a2',toneMapped:false}),width/2-0.21,7.8,z);
      pane.rotation.y = -Math.PI/2;
      box(rightWing,0.36,wallH-0.4,0.22,width/2-0.12,wallH/2,z-3.1,metal);
      box(rightWing,0.05,wallH-0.8,0.05,width/2-0.31,wallH/2,z-3.1,bronzeDim);
    }
    // Ground-Floor Glass-Walled Specialist Breakout Suites along East Wing (y = 0..4.8m)
    [0, 1, 2].forEach(idx => {
      const sz = -depth/2 + 5.5 + idx * Math.max(7.2, (depth - 11) / 2.6);
      if (sz > depth/2 - 3.5) return;
      const podW = 2.0, podD = 5.4, px = width/2 - podW/2 - 0.18;
      box(rightWing,0.05,4.5,podD,width/2-podW,2.3,sz,archGlass);
      box(rightWing,podW,4.5,0.05,px,2.3,sz-podD/2,archGlass);
      box(rightWing,podW,4.5,0.05,px,2.3,sz+podD/2,archGlass);
      box(rightWing,0.08,0.1,podD,width/2-podW,4.6,sz,gold);
      box(rightWing,0.05,0.04,podD-0.4,width/2-podW-0.03,0.12,sz,bronzeDim);
      // Meeting table inside each glass suite
      box(rightWing,1.0,0.08,2.4,px,0.74,sz,blackGlass);
      box(rightWing,1.04,0.025,2.44,px,0.78,sz,gold);
      [-0.7, 0.7].forEach(dz => cyl(rightWing,0.08,0.7,px,0.38,sz+dz,steel));
    });

    // ------------------------------------------------------------------ Coffered Architectural Atrium Ceiling (y = 11.1..11.8m)
    // Permanently encloses the top of the room so the interior view reads as inside a real building, never an open-top box.
    const ceilingGroup = new T.Group(); scene.add(ceilingGroup);
    const roofDeck = box(ceilingGroup, width + 1.2, 0.42, depth + 1.2, 0, wallH + 0.05, 0, plate);
    roofDeck.raycast = () => {};
    // Longitudinal structural ceiling beams creating architectural coffer bays
    [-width/2 + 0.35, -width/4, 0, width/4, width/2 - 0.35].forEach(bx => {
      const b = box(ceilingGroup, 0.36, 0.34, depth, bx, wallH - 0.22, 0, metal); b.raycast = () => {};
      const t = box(ceilingGroup, 0.42, 0.05, depth - 0.8, bx, wallH - 0.39, 0, bronzeDim); t.raycast = () => {};
    });
    // Transverse structural ceiling beams & warm recessed linear light troughs across the atrium
    const beamStep = Math.max(5.8, depth / 6);
    for (let bz = -depth/2 + 0.3; bz <= depth/2 - 0.2; bz += beamStep) {
      const tb = box(ceilingGroup, width, 0.38, 0.42, 0, wallH - 0.24, bz, metal); tb.raycast = () => {};
      const tl = box(ceilingGroup, width - 1.8, 0.04, 0.11, 0, wallH - 0.44, bz, warmLine); tl.raycast = () => {};
      // Recessed warm coffer light panels between the beams
      if (bz + beamStep <= depth/2 + 0.5) {
        const midZ = bz + beamStep / 2;
        [-width * 0.34, 0, width * 0.34].forEach(cx => {
          const panel = box(ceilingGroup, width * 0.22, 0.04, beamStep * 0.58, cx, wallH - 0.14, midZ, blackGlass);
          panel.raycast = () => {};
          const rimL = box(ceilingGroup, width * 0.21, 0.025, 0.06, cx, wallH - 0.16, midZ - beamStep * 0.28, warmLine);
          rimL.raycast = () => {};
        });
      }
    }

    // Server racks with subtle status lights stand along the perimeter
    const rack = (x,z,turn) => {
      const r = new T.Group(); r.position.set(x,0,z); r.rotation.y = turn; scene.add(r);
      box(r,1.1,2.8,0.9,0,1.4,0,metal);
      box(r,1,2.6,0.02,0,1.4,0.46,blackGlass);
      for(let row=0;row<9;row++) for(let k=0;k<3;k++)
        if((rnd()*4)|0) box(r,0.08,0.035,0.02,-0.3+k*0.12,0.35+row*0.27,0.475,ledMats[(row+k+((rnd()*2)|0))%4]);
      box(r,0.02,2.6,0.02,0.5,1.4,0.47,warmLine);
      box(r,1.1,0.03,0.03,0,0.02,0.45,bronzeLine);
    };
    for(let z=-depth/2+3;z<depth/2-3;z+=12){rack(-width/2+1.4,z,Math.PI/2);}
    [-6.2,-4.8,4.8,6.2].forEach(x=>{ if(Math.abs(x)<width/2-2) rack(x,-depth/2+0.85,0); });

    // West Collaboration Lounge with tailored leather seating & low obsidian table
    const loungeZ=-depth/2+3.4;
    box(scene,5,0.04,3.5,-5.4,0.06,loungeZ,plate);
    [-1.75,1.75].forEach(d=>box(scene,5,0.02,0.04,-5.4,0.09,loungeZ+d,bronzeDim));
    [-2.5,2.5].forEach(d=>box(scene,0.04,0.02,3.5,-5.4+d,0.09,loungeZ,bronzeDim));
    box(scene,3.5,0.65,1.1,-5.4,0.6,loungeZ-0.5,leather);
    box(scene,3.5,0.85,0.3,-5.4,1.1,loungeZ-1,leather);
    box(scene,3.4,0.04,0.04,-5.4,0.25,loungeZ+0.06,bronzeLine);
    cyl(scene,0.8,0.08,-5.4,0.58,loungeZ+0.9,blackGlass);
    add(scene,new T.TorusGeometry(0.8,0.022,10,96),gold,-5.4,0.62,loungeZ+0.9).rotation.x=-Math.PI/2;
    cyl(scene,0.09,0.55,-5.4,0.28,loungeZ+0.9,steel);

    // Back Wall Architectural Signage & Telemetry Displays (y = 6.8..9.4m, well below the 11.2m coffered ceiling)
    const signTexture = canvasTexture(1024, 220, (s) => {
      s.textAlign = 'center';
      s.letterSpacing = '22px';
      s.font = '700 92px "IBM Plex Mono", ui-monospace, monospace';
      s.shadowColor = CP.accent; s.fillStyle = CP.accent;
      s.shadowBlur = 4; s.fillText('SCYLAX', 512, 106);
      s.letterSpacing = '8px';
      s.font = '500 24px "IBM Plex Mono", ui-monospace, monospace';
      s.shadowColor = CP.light; s.fillStyle = CP.light; s.shadowBlur = 6;
      s.fillText('AI AGENTS HQ', 512, 172);
    });
    add(back,new T.PlaneGeometry(9.6,2.0),glow('#ffffff',0.999,{map:signTexture}),0,8.1,-depth/2+0.28);
    // The front door, at the end of the walkway: glass leaves in a lit frame, under a SCYLAX HQ plate.
    {
      const dz=-depth/2+0.26, doorPlate=canvasTexture(512,96,(x,w,h)=>{
        x.fillStyle='#0d0c0b';x.fillRect(0,0,w,h);
        x.textAlign='center';x.textBaseline='middle';x.letterSpacing='12px';
        x.font='700 46px "IBM Plex Mono", ui-monospace, monospace';
        x.shadowColor=CP.accent;x.shadowBlur=10;x.fillStyle=CP.light;x.fillText('SCYLAX HQ',w/2+6,h/2+2);
      });
      window.__olvCityDrop.push(()=>doorPlate.dispose());
      box(back,2.9,3.25,0.1,0,1.62,dz-0.03,metal);
      [-1,1].forEach(side=>{
        box(back,1.1,2.9,0.05,side*0.57,1.5,dz+0.03,blackGlass);
        box(back,0.035,1.1,0.06,side*0.13,1.45,dz+0.08,gold);
        box(back,0.05,3.05,0.07,side*1.2,1.55,dz+0.05,warmLine);
      });
      box(back,0.025,2.9,0.06,0,1.5,dz+0.06,amberLine);
      box(back,2.45,0.05,0.07,0,3.06,dz+0.05,warmLine);
      add(back,new T.PlaneGeometry(2.3,0.43),glow('#ffffff',0.999,{map:doorPlate}),0,3.42,dz+0.06);
      box(back,2.6,0.02,0.6,0,0.07,dz+0.32,amberLine);
    }
    const dataTexture = canvasTexture(512, 320, (x, w, h) => {
      x.fillStyle = '#12110f'; x.fillRect(0,0,w,h);
      x.strokeStyle = '#2a2620'; x.lineWidth = 1;
      for (let gx = 0; gx < w; gx += 32) { x.beginPath(); x.moveTo(gx,0); x.lineTo(gx,h); x.stroke(); }
      for (let gy = 0; gy < h; gy += 32) { x.beginPath(); x.moveTo(0,gy); x.lineTo(w,gy); x.stroke(); }
      for (let i = 0; i < 18; i++) { const v = 30 + rnd()*110; x.fillStyle = i % 4 === 0 ? CP.bronze : '#5e4e3c'; x.fillRect(24 + i*26, h - 24 - v, 16, v); }
      x.strokeStyle = CP.accent; x.lineWidth = 2.4; x.beginPath();
      for (let i = 0, y = 150; i <= 24; i++) { y = Math.max(40, Math.min(170, y + (rnd()-0.5)*46)); i ? x.lineTo(i*21, y) : x.moveTo(0, y); }
      x.stroke();
      x.fillStyle = CP.light; x.font = '500 18px "IBM Plex Mono", monospace';
      x.fillText('OPERATIONS / TELEMETRY', 18, 30);
    });
    const dataWallX = Math.min(width/2 - 4.2, width/4 + 3.6);
    for(let x=-width/2+2;x<width/2-1;x+=4) if(Math.abs(x)>5.4 && Math.abs(Math.abs(x)-dataWallX)>2.4) box(back,0.18,wallH-0.4,0.14,x,wallH/2,-depth/2+0.2,metal);
    [-1,1].forEach(s => {
      add(back,new T.PlaneGeometry(4.0,2.45),glow('#e2dcd3',1,{map:dataTexture}),s*dataWallX,8.0,-depth/2+0.28);
      box(back,4.15,0.035,0.05,s*dataWallX,6.72,-depth/2+0.3,bronzeDim);
      box(back,4.15,0.035,0.05,s*dataWallX,9.28,-depth/2+0.3,bronzeDim);
    });

    const roots = [];
    // Four tailorings, after the crew portraits: black, charcoal, an ivory jacket, and black with a white shirt.
    const tailoring = [['#181715','#111110'],['#302d28','#161513'],['#bfb6a4','#141311'],['#211c17','#c7c1b5']].map(([suit,shirt]) => ({
      suit: material(suit, 0.92, 0),
      lapel: material(new T.Color(suit).offsetHSL(0, 0, suit === '#bfb6a4' ? -0.04 : 0.009), 0.66, 0.02),
      shirt: material(shirt, 0.7, 0.02),
    }));
    // Shared smooth profiles keep a large crew affordable; identity stays stable when reordered.
    const profile = rows => new T.LatheGeometry(rows.map(([r,y]) => new T.Vector2(r,y)),32);
    const jacketGeo = profile([[0.3,1.12],[0.36,1.17],[0.37,1.35],[0.4,1.6],[0.47,1.88],[0.44,1.98],[0.24,2.08],[0.16,2.1]]);
    const helmetGeo = profile([[0.12,2.02],[0.18,2.05],[0.245,2.17],[0.30,2.36],[0.315,2.55],[0.28,2.72],[0.20,2.83],[0.08,2.89],[0,2.90]]);
    const edgePath = new T.CatmullRomCurve3([
      [-0.01,2.055,0.153],[-0.17,2.14,0.173],[-0.245,2.4,0.181],[-0.24,2.66,0.162],
      [-0.14,2.82,0.125],[0,2.868,0.11],[0.14,2.82,0.125],[0.24,2.66,0.162],
      [0.245,2.4,0.181],[0.17,2.14,0.173],[0.01,2.055,0.153]
    ].map(v => new T.Vector3(...v)));
    const helmetEdge = new T.TubeGeometry(edgePath,48,0.008,6,false);
    const fabric = canvasTexture(128,128,(x,w,h)=>{
      x.fillStyle='#b8b8b8';x.fillRect(0,0,w,h);
      for(let y=0;y<h;y+=2) for(let u=0;u<w;u+=2){
        x.fillStyle=(u+y)%4?'#b0b0b0':'#cacaca';x.fillRect(u,y,1,2);
      }
    },1);
    fabric.wrapS=fabric.wrapT=T.RepeatWrapping;fabric.repeat.set(5,5);
    tailoring.forEach(look=>{look.suit.bumpMap=fabric;look.suit.bumpScale=0.012;});
    window.__olvCityDrop.push(()=>fabric.dispose());
    const clothPanel = (g,points,mat,z) => {
      const shape=new T.Shape();points.forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
      return add(g,new T.ShapeGeometry(shape),mat,0,0,z);
    };
    // A thin glowing line on a flat cloth panel, for the circuit traces on the portraits' suits.
    const trace = (g,[x1,y1],[x2,y2],z,mat=visorLight) => {
      const m=box(g,Math.hypot(x2-x1,y2-y1),0.011,0.008,(x1+x2)/2,(y1+y2)/2,z,mat);
      m.rotation.z=Math.atan2(y2-y1,x2-x1);return m;
    };
    const headband = new T.TorusGeometry(0.34,0.022,8,40,Math.PI);
    const cardGeo = new T.PlaneGeometry(1.75,1.75);
    /* The busy rig: what a desk does while its agent is actually working (on a run, on a mission or in
       a Test pulse preview): its hands type, the keys light under each fingertip and code scrolls up a
       hologram beside the desk. Every desk shares one code sheet and scrolls its own copy. */
    const busyCode = canvasTexture(256, 512, (x, w, h) => {
      const rnd = (() => { let v = 7; return () => (v = v * 16807 % 2147483647) / 2147483647; })();
      x.font = '600 11px "IBM Plex Mono",monospace';
      for (let y = 14, indent = 0; y < h; y += 15) {
        indent = Math.max(0, Math.min(4, indent + Math.round(rnd() * 2 - 1)));
        let px = 10 + indent * 14;
        for (let k = 0, n = 1 + Math.floor(rnd() * 4); k < n && px < w - 20; k++) {
          const len = 14 + rnd() * 54;
          x.fillStyle = rnd() < 0.25 ? CP.accent : rnd() < 0.5 ? '#e8f6ff' : CP.work;
          x.globalAlpha = 0.55 + rnd() * 0.45;
          x.fillRect(px, y - 7, Math.min(len, w - 14 - px), 6);
          px += len + 7;
        }
      }
    });
    busyCode.wrapT = T.RepeatWrapping; busyCode.repeat.set(1, 0.5);
    window.__olvCityDrop.push(() => busyCode.dispose());
    const busyPanelGeo = new T.PlaneGeometry(1.25, 0.8), keyFlashGeo = new T.BoxGeometry(0.075, 0.006, 0.07);
    const cuffRingGeo = new T.TorusGeometry(0.078, 0.008, 6, 24);
    const busyGlow = () => new T.MeshBasicMaterial({ color: CP.work, transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    // The lit glyph on each visor, after the portrait the agent wears: a diamond for design, a
    // triangle for marketing, a network for product and research, a lens for SEO and video, and
    // otherwise the two eyes with a small circuit node beneath.
    const glyph = (pts) => { const sh=new T.Shape();pts.forEach(([x,y],i)=>i?sh.lineTo(x,y):sh.moveTo(x,y));sh.closePath();return new T.ShapeGeometry(sh); };
    const visorFace = (kind,z) => {
      const f=new T.Group();f.name='visor-face';f.position.set(0,2.47,z);
      if(/design|brand/.test(kind)){
        add(f,glyph([[-0.13,0],[0,0.05],[0.13,0],[0,-0.05]]),visorDim,0,0,0.006);
        add(f,glyph([[-0.045,0],[0,0.028],[0.045,0],[0,-0.028]]),visorLight,0,0,0.01);
      } else if(/marketing/.test(kind)){
        add(f,glyph([[-0.13,0.06],[0.13,0.06],[0,-0.13]]),visorDim);
        [0.03,-0.01,-0.05].forEach((y,i)=>trace(f,[-0.09+i*0.03,y],[0.09-i*0.03,y],0.004));
      } else if(/product|research|scene/.test(kind)){
        orb(f,0.03,0,-0.01,0,visorLight);
        for(let i=0;i<6;i++){const t=i*Math.PI/3,x=Math.cos(t)*0.1,y=Math.sin(t)*0.1-0.01;
          trace(f,[0,-0.01],[x,y],-0.004,visorDim);orb(f,0.016,x,y,0,visorLight);}
      } else if(/seo|search|video/.test(kind)){
        add(f,new T.TorusGeometry(0.075,0.01,8,40),visorLight,0,0,0);
        if(/video/.test(kind)) orb(f,0.03,0,0,0,visorDim); else trace(f,[0.05,-0.05],[0.12,-0.12],0);
      } else {
        [-1,1].forEach(sign=>{const eye=box(f,0.125,0.05,0.014,sign*0.1,0.015,-0.004,visorLight);eye.rotation.y=sign*0.32;});
        trace(f,[0,-0.06],[0,-0.13],-0.012,visorDim);
        add(f,new T.TorusGeometry(0.016,0.005,6,20),visorLight,0,-0.135,-0.014);
      }
      return f;
    };
    // A capsule between anatomical joints gives bent sleeves and trousers, without boxy elbows.
    const limb = (g,from,to,radius,mat,depth=1) => {
      const a=new T.Vector3(...from),b=new T.Vector3(...to),dir=b.clone().sub(a);
      const m=add(g,limbGeo,mat);m.position.copy(a).add(b).multiplyScalar(0.5);
      m.scale.set(radius,dir.length()/3,radius*depth);
      m.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),dir.normalize());return m;
    };
    agents.forEach(a => {
      const g=new T.Group();g.position.set(a.x,0,a.z);if(a.facingInward)g.rotation.y=Math.PI;g.userData.agent=a;scene.add(g);roots.push(g);
      const lit=trim.clone(), display=screen.clone();a.skin={lit,glass:display};
      // Upgraded Architectural Workstation Pod: chamfered platform with glowing perimeter rails & corner nodes
      box(g,5.7,0.045,5.4,0,0.055,0.15,plate);
      box(g,5.2,0.02,4.9,0,0.085,0.15,blackGlass);
      [-2.55,2.85].forEach(z=>box(g,5.7,0.022,0.05,0,0.09,z,bronzeDim));
      [-2.85,2.85].forEach(x=>box(g,0.05,0.022,5.4,x,0.09,0.15,bronzeDim));
      [[-2.75,-2.45],[2.75,-2.45],[-2.75,2.75],[2.75,2.75]].forEach(([cx,cz])=>cyl(g,0.08,0.06,cx,0.1,cz,lit));
      // Wrap-around obsidian glass command desk on sculpted bronze/steel legs; the trim is the busy signal
      const desk=box(g,4.6,0.2,2.15,0,1.65,0,blackGlass);g.userData.desk=desk;
      box(g,1.15,0.16,1.45,-1.78,1.62,-0.55,blackGlass);
      [-1.95,1.95].forEach(x=>{box(g,0.16,1.5,1.8,x,0.82,0,metal);box(g,0.035,1.34,0.035,x,0.82,0.92,lit);});
      box(g,4.5,0.032,0.045,0,1.64,1.1,lit);
      box(g,3.8,1.15,0.06,0,1.0,0.98,plate);
      // Low curved acoustic glass privacy baffle along the front of the pod (kept below y=1.34 for unobstructed sightlines)
      box(g,4.2,0.42,0.03,0,1.12,1.14,warmGlass);
      box(g,4.25,0.028,0.04,0,1.33,1.14,gold);
      // Primary Holo screen off to one side and turned toward the agent, plus secondary telemetry slate
      const holo=new T.Group();holo.position.set(-1.15,0,0.15);holo.rotation.y=0.55;g.add(holo);g.userData.holo=holo;
      box(holo,0.08,0.22,0.08,0,1.85,0,steel);
      box(holo,1.36,0.78,0.02,0,2.26,0.02,display);
      box(holo,1.38,0.032,0.04,0,2.66,0.02,lit);
      const auxSlate = box(holo,0.52,0.68,0.018,1.02,2.18,0.18,slateMat); auxSlate.rotation.y = -0.28;
      box(g,1.05,0.04,0.42,0,1.77,-0.48,blackGlass);
      box(g,0.96,0.014,0.35,0,1.8,-0.48,material('#514737',0.8));
      // Warm articulated architectural desk lamp & beacon column on the right wing
      cyl(g,0.13,0.34,1.55,1.91,-0.25,metal);
      cyl(g,0.135,0.045,1.55,2.09,-0.25,bronzeLine);
      cyl(g,0.025,0.52,1.85,2.0,-0.65,gold);
      box(g,0.36,0.035,0.14,1.72,2.26,-0.55,gold);
      box(g,0.32,0.018,0.1,1.72,2.24,-0.55,warmLine);
      // A task folio and pen on each desk
      box(g,0.55,0.035,0.74,1,1.78,0.32,leather);
      box(g,0.035,0.025,0.55,1.4,1.78,0.3,gold);
      // Leather task chair, edged in bronze.
      const chairZ=-1.35;
      box(g,1.05,0.16,0.95,0,1.22,chairZ,leather);
      box(g,1.1,1.6,0.16,0,2.05,chairZ-0.48,leather);
      [-0.56,0.56].forEach(x=>box(g,0.025,1.55,0.025,x,2.05,chairZ-0.4,metal));
      cyl(g,0.085,1.05,0,0.55,chairZ,steel);
      box(g,1.2,0.09,0.12,0,0.15,chairZ,steel);box(g,0.12,0.09,1.2,0,0.15,chairZ,steel);
      // The agent: a seated figure in a tailored suit under a glossy black helmet, as in the portraits.
      const avatar=new T.Group();g.add(avatar);g.userData.avatar=avatar;
      avatar.position.y=0.3;
      const seat=NX.byCode(a.seat);
      // The picture this agent wears everywhere else: its chosen avatar, its portrait, or the default.
      // Styled by the portrait's id, never its url: the single file edition serves embedded data urls.
      const pic=NX.avatar(seat);
      const portraitId=pic?(pic.kind==='library'?pic.id:''):(seat?.portrait||DEFAULT_PORTRAITS[Math.max(0,NX.roster().indexOf(seat))%DEFAULT_PORTRAITS.length]);
      const art=pic?(pic.url||pic.thumb):new URL(`assets/web/${portraitId}.webp`,document.baseURI).href;
      const kind=String(portraitId||seat?.role||'').toLowerCase();
      const style=/support|research|social/.test(kind)?2:/finance|project/.test(kind)?3:0;
      const look=tailoring[style], front=chairZ+0.265;
      const torso=add(avatar,jacketGeo,look.suit,0,0,chairZ);torso.scale.z=0.62;
      clothPanel(avatar,[[-0.18,2.03],[0.18,2.03],[0.10,1.43],[-0.1,1.43]],look.shirt,front);
      [-1,1].forEach(sign=>{
        clothPanel(avatar,[[sign*0.18,2.07],[sign*0.4,1.96],[sign*0.27,1.81],[sign*0.31,1.74],[sign*0.025,1.38]],look.lapel,front+0.018);
        clothPanel(avatar,[[sign*0.02,2.055],[sign*0.16,2.07],[sign*0.13,1.89]],look.shirt,front+0.028);
      });
      if(style===3){
        clothPanel(avatar,[[-0.055,1.97],[0.055,1.97],[0.035,1.89],[0.065,1.49],[0,1.42],[-0.065,1.49],[-0.035,1.89]],tie,front+0.035);
        box(avatar,0.12,0.018,0.022,0,1.62,front+0.05,gold);
      } else {
        // The dark-shirted portraits wear a lit seam down the chest instead of a tie.
        box(avatar,0.012,0.5,0.01,0,1.75,front+0.034,visorDim);
        orb(avatar,0.022,0,1.98,front+0.036,pip);
      }
      // Circuit traces down each lapel, ending in a node, and a lit pocket edge.
      [-1,1].forEach(sign=>{
        trace(avatar,[sign*0.33,1.95],[sign*0.24,1.82],front+0.03);
        trace(avatar,[sign*0.24,1.82],[sign*0.13,1.56],front+0.03);
        orb(avatar,0.016,sign*0.13,1.56,front+0.032,visorLight);
        orb(avatar,0.014,sign*0.36,1.9,front+0.03,pip);
      });
      box(avatar,0.14,0.012,0.012,0.29,1.79,front+0.03,visorLight);
      [1.25,1.39].forEach(y=>orb(avatar,0.025,0.04,y,front,leather));
      cyl(avatar,0.115,0.15,0,2.10,chairZ,shell);
      const helmet=add(avatar,helmetGeo,shell,0,0,chairZ);helmet.scale.z=0.9;
      helmet.name='sculpted-helmet';
      add(avatar,helmetEdge,visorLight,0,0,chairZ);
      avatar.add(visorFace(kind,chairZ+0.285));
      const band=add(avatar,headband,metal,0,2.47,chairZ-0.025);band.scale.y=1.36;
      [-0.07,0,0.07].forEach(x=>orb(avatar,0.014,x,2.885,chairZ+0.06,pip));
      [-1,1].forEach(sign=>{
        const pod=cyl(avatar,0.125,0.07,sign*0.31,2.47,chairZ-0.025,shell);pod.rotation.z=Math.PI/2;
        add(avatar,earGeo,visorLight,sign*0.348,2.47,chairZ-0.025).rotation.y=Math.PI/2;
        orb(avatar,0.018,sign*0.35,2.6,chairZ+0.04,pip);
        limb(avatar,[sign*0.43,1.92,chairZ],[sign*0.53,1.48,chairZ+0.18],0.15,look.suit);
        limb(avatar,[sign*0.53,1.49,chairZ+0.18],[sign*0.40,1.51,chairZ+0.84],0.115,look.suit);
        const cuff=add(avatar,cuffGeo,look.shirt,sign*0.4,1.51,chairZ+0.85);cuff.scale.set(0.10,0.06,0.10);cuff.rotation.x=Math.PI/2;
        orb(avatar,1,sign*0.38,1.51,chairZ+0.96,leather).scale.set(0.095,0.055,0.14);
        limb(avatar,[sign*0.23,1.18,chairZ],[sign*0.29,1.09,chairZ+0.67],0.18,look.suit);
        limb(avatar,[sign*0.29,1.09,chairZ+0.67],[sign*0.29,0.01,chairZ+0.78],0.13,look.suit);
        orb(avatar,1,sign*0.29,-0.10,chairZ+0.88,shell).scale.set(0.15,0.09,0.28);
      });
      // Identification remains on the desk and in the full information card, never on a face plane.
      // The agent's own picture, upright in the chair and turned to the camera. The sculpted figure
      // stays underneath for a picture that cannot be loaded.
      const card=add(g,cardGeo,new T.MeshBasicMaterial({transparent:true,alphaTest:0.04,toneMapped:false}),0,2.38,chairZ+0.15);
      card.visible=false;card.name='avatar-picture';g.userData.cutout=card;a.cutout=card;
      // The Chief of Staff sits at the front facing the crew, so its picture faces them too; the
      // camera behind sees the back of the helmet and suit as a dark silhouette.
      const rear=new T.Mesh(cardGeo,new T.MeshBasicMaterial({transparent:true,alphaTest:0.04,color:'#2a2f36',toneMapped:false}));
      rear.rotation.y=Math.PI;rear.visible=!!a.facingInward;card.add(rear);
      a.phase=(Number(a.seat)||NX.roster().indexOf(seat)+1)*1.7;
      const wear=(c,anim)=>{
        if(stopped)return;
        const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.anisotropy=aniso;
        if(anim){map.repeat.set(1/anim.cols,1/anim.rows);a.anim=anim;}
        window.__olvCityDrop.push(()=>map.dispose());
        card.material.map?.dispose();
        card.material.map=map;card.material.needsUpdate=true;card.visible=true;avatar.visible=false;
        rear.material.map=map;rear.material.needsUpdate=true;
      };
      cutout(art).then(c=>{
        if(!card.material.map)wear(c);
        // The motion loop takes over from the still once its frames are ready.
        const moving=portraitId&&!still?motion(new URL(`assets/motion/${portraitId}.webp`,document.baseURI).href):null;
        return moving&&moving.then(anim=>anim&&wear(anim.atlas,anim));
      }).catch(()=>{});
      {
        const rig=new T.Group();rig.name='busy-rig';rig.visible=false;g.add(rig);
        const code=busyCode.clone();code.offset.y=(a.phase%1);
        window.__olvCityDrop.push(()=>code.dispose());
        const panelMat=busyGlow();panelMat.color.set('#ffffff');panelMat.map=code;
        const panel=add(rig,busyPanelGeo,panelMat,1.55,2.6,-0.3);panel.rotation.y=-0.8;
        const frameMat=busyGlow();
        box(rig,1.27,0.012,0.012,1.55,3.01,-0.3,frameMat).rotation.y=-0.8;
        box(rig,1.27,0.012,0.012,1.55,2.19,-0.3,frameMat).rotation.y=-0.8;
        /* Forearms come out from behind the picture, which ends at the chest, to gloved hands on the
           keyboard. Sleeves are the agent's own tailoring, with the portraits' lit cuff. Each finger
           hinges at the knuckle, and a key under its tip lights when it strikes. */
        const hands=new T.Group();hands.name='typing-hands';hands.visible=false;g.add(hands);
        const sides=[-1,1].map(side=>{
          const HS=1.45, elbow=[side*0.46,1.92,-1.12], wrist=[side*0.21,1.875,-0.76];
          limb(hands,elbow,wrist,0.088,look.suit);
          const yaw=Math.atan2(wrist[0]-elbow[0],wrist[2]-elbow[2]);
          const cuff=add(hands,cuffRingGeo,visorLight,...wrist);cuff.rotation.y=yaw;cuff.scale.setScalar(1.25);
          const hand=new T.Group();hand.position.set(...wrist);hand.rotation.y=yaw;hand.scale.setScalar(HS);hands.add(hand);
          trace(hand,[-0.05,0.032],[0.05,0.032],0.13,visorLight).rotation.x=-Math.PI/2;
          orb(hand,1,0,-0.005,0.075,shell).scale.set(0.078,0.034,0.1);
          orb(hand,1,side*-0.065,-0.012,0.07,shell).scale.set(0.022,0.02,0.045);
          const fingers=[-0.045,-0.015,0.015,0.045].map((x,k)=>{
            const knuckle=new T.Group();knuckle.position.set(x,-0.004,0.16);hand.add(knuckle);
            const f=add(knuckle,limbGeo,shell,0,0,0.032);f.scale.set(0.0135,0.022-Math.abs(k-1.5)*0.002,0.0135);f.rotation.x=Math.PI/2;
            const tip=new T.Vector3(x*HS,0,0.225*HS).applyAxisAngle(new T.Vector3(0,1,0),yaw).add(new T.Vector3(...wrist));
            const flashMat=busyGlow();
            const flash=add(rig,keyFlashGeo,flashMat,tip.x,1.814,tip.z);flash.scale.setScalar(1.2);flash.rotation.y=yaw;
            return {knuckle,flashMat,press:0};
          });
          return {hand,wrist,fingers,seed:a.phase*3.1+(side+1)*1.37,rate:side<0?5.4:6.1};
        });
        a.busy={rig,hands,code,mats:[panelMat,frameMat],panelMat,sides,mix:0};
        a.cutoutHands=hands;
      }
      const initials = canvasTexture(128,128,x=>{
        x.fillStyle='#171410';x.fillRect(0,0,128,128);
        x.fillStyle='#cfac82';x.textAlign='center';x.textBaseline='middle';
        x.font='500 38px "IBM Plex Mono",monospace';x.fillText(String(a.seat||'').slice(0,3),64,66);
      });
      add(g,emblemRing,gold,0,1.05,1.03);
      add(g,emblemHalo,bronzeDim,0,1.05,1.03);
      add(g,new T.CircleGeometry(0.35,32),glow('#ffffff',1,{map:initials}),0,1.05,1.02);
      const ring=add(g,new T.TorusGeometry(2.7,0.035,8,160),lit,0,0.13,0);ring.rotation.x=-Math.PI/2;ring.visible=false;g.userData.ring=ring;
      const activity=add(g,new T.RingGeometry(0.24,0.32,64),steel,1.7,1.77,0.65);activity.rotation.x=-Math.PI/2;
      g.userData.activityRing=activity;
    });
    // Handoffs follow the cross-aisles and central corridor, clear of desks and seated agents.
    const links = window.scylaxLive?.city3dLinks?.(agents) || [];
    const makeCourier = (accentMat = amberLine) => {
      const courier=new T.Group();scene.add(courier);
      box(courier,0.52,0.16,0.52,0,0.42,0,metal);
      box(courier,0.32,0.06,0.32,0,0.52,0,accentMat);
      add(courier,new T.TorusGeometry(0.38,0.03,10,64),warmLine,0,0.42,0).rotation.x=-Math.PI/2;
      add(courier,new T.CircleGeometry(0.44,48),glow(CP.light,0.18),0,-0.11,0).rotation.x=-Math.PI/2;
      return courier;
    };
    const routes=links.map(([from,to,title],index)=>{
      const a=agents[from],b=agents[to];
      const aFront=a.facingInward?-1:1,bFront=b.facingInward?-1:1;
      const points=[[a.x,a.z+3.2*aFront],[0,a.z+3.2*aFront],[0,b.z+3.2*bFront],[b.x,b.z+3.2*bFront]];
      const path=new T.CurvePath();
      points.slice(1).forEach((v,i)=>{const prev=points[i];if(v[0]!==prev[0]||v[1]!==prev[1])path.add(new T.LineCurve3(new T.Vector3(prev[0],0.18,prev[1]),new T.Vector3(v[0],0.18,v[1])));});
      add(scene,new T.TubeGeometry(path,Math.min(120,Math.ceil(path.getLength()*3)),0.025,8,false),amberDim);
      const courier = makeCourier(amberLine);
      return {a,b,title,path,courier,progress:index*0.23};
    });
    const labelLayer = document.createElement('div');
    labelLayer.className = 'city3d-labels';
    host.append(labelLayer);
    agents.forEach(a => {
      const button = document.createElement('button');
      button.className = 'city3d-pin';
      button.type = 'button';
      button.textContent = a.name;
      button.setAttribute('aria-label', 'Select ' + a.name);
      button.onclick = () => {
        window.__city3dBuilding?.skip?.();
        select(a);
      };
      labelLayer.append(button);
      a.label = button;
    });

    /* measured once, while every pin is on screen: the text of a pin never changes, and reading
       offsetWidth inside the animation frame would force a layout fifteen times a frame */
    let declutterTick = 0;
    const declutter = () => {
      const taken = [];
      const card = host.querySelector('.city-dossier');
      if (card && card.offsetWidth) {
        const c = card.getBoundingClientRect(), h = host.getBoundingClientRect();
        taken.push({ l: c.left - h.left, r: c.right - h.left, t: c.top - h.top, b: c.bottom - h.top });
      }
      agents.filter(a => !a.label.hidden)
        .sort((a, b) => (Number(b.seat === selectedSeat) - Number(a.seat === selectedSeat)) || (Number(!!b.busyNow) - Number(!!a.busyNow)) || a.pz - b.pz)
        .forEach(a => {
          if (!a.pinW) { a.pinW = a.label.offsetWidth; a.pinH = a.label.offsetHeight; }
          if (!a.pinW) return;
          const box = { l: a.px - a.pinW / 2 - 4, r: a.px + a.pinW / 2 + 4, t: a.py - a.pinH - 4, b: a.py + 4 };
          const clash = taken.some(k => box.l < k.r && box.r > k.l && box.t < k.b && box.b > k.t);
          /* the selected building keeps its name whatever else is around it */
          const stand = clash && !a.label.classList.contains('selected');
          a.label.classList.toggle('is-crowded', stand);
          a.label.tabIndex = stand ? -1 : 0;
          if (!stand) taken.push(box);
        });
    };

    const panel = document.querySelector('#city3d-detail'), feed = document.querySelector('#city3d-transfer');
    function select(a) {
      if (!a) return;
      selectedSeat = a.seat;
      roots.forEach(g => { g.userData.ring.visible = g.userData.agent === a; });
      panel.querySelector('h3').textContent = a.name;
      panel.querySelector('p').textContent = a.task;
      panel.querySelector('small').textContent = a.role + ' · ' + a.status;
      panel.querySelector('b').textContent = a.loadLabel || (a.load + ' capacity');
      agents.forEach(v => { v.label.classList.toggle('selected', v === a); v.label.setAttribute('aria-pressed', String(v === a)); });
      host.dispatchEvent(new Event('city:selection'));
    }
    select(agents.find(a => a.seat === selectedSeat) || agents[0]);
    /* SCYLAX live seam: camera controls for the campus */
    window.scylaxLive?.city3dScene?.({ T, scene, camera, controls, renderer, host, agents, roots, routes, select, workColor: CP.work });
    /* SCYLAX live seam: the busy colour across a whole empire, and the arcs between agents
       working the same mission. Runs after city3dScene so the pin buttons already exist. */
    window.scylaxLive?.city3dMood?.({ T, scene, host, agents, roots, paint, workColor: CP.work });

    const pause = document.querySelector('[data-city3d="pause"]');
    const paintPause = () => { pause.textContent = transfersPaused ? 'Resume transfers' : 'Pause transfers'; pause.setAttribute('aria-pressed', String(transfersPaused)); };
    paintPause();
    pause.onclick = () => { transfersPaused = !transfersPaused; paintPause(); };

    const ray = new T.Raycaster(), pointer = new T.Vector2();
    let down;
    renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    renderer.domElement.addEventListener('click', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1);
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(roots, true)[0];
      if (hit) {
        let o = hit.object;
        while (o && !o.userData.agent) o = o.parent;
        if (o) select(o.userData.agent);
      }
    });

    const resize = () => {
      renderer.setSize(host.clientWidth, host.clientHeight);
      camera.aspect = host.clientWidth / host.clientHeight;
      // Preserve horizontal context on a phone instead of cropping to an empty aisle.
      camera.fov = T.MathUtils.radToDeg(2 * Math.atan(Math.tan(T.MathUtils.degToRad(25)) / Math.min(1, camera.aspect)));
      camera.updateProjectionMatrix();
    };
    observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    const projected = new T.Vector3();
    let last = 0, elapsed = 0, lastFeed = -1, hotUntil = 0;
    controls.addEventListener('change', () => { hotUntil = performance.now() + 450; });

    // Subtle pointer parallax applied only during render
    const lean = { x: 0, y: 0, tx: 0, ty: 0 };
    const canvasEl = renderer.domElement;
    canvasEl.addEventListener('pointermove', e => {
      if (e.buttons || e.pointerType !== 'mouse') { lean.tx = lean.ty = 0; return; }
      const r = canvasEl.getBoundingClientRect();
      lean.tx = ((e.clientX - r.left) / r.width) * 2 - 1;
      lean.ty = ((e.clientY - r.top) / r.height) * 2 - 1;
    });
    canvasEl.addEventListener('pointerleave', () => { lean.tx = lean.ty = 0; });
    const keepPos = new T.Vector3(), keepQuat = new T.Quaternion(), axisX = new T.Vector3(), axisY = new T.Vector3();
    const baseRim = rim.intensity, baseWarm = warm.intensity, baseFill = fill.intensity;
    let ringRoot = null, ringSince = 0;

    let motionOff = false;
    try { motionOff = localStorage.getItem('city3d-motion') === 'off'; } catch {}
    const fx = (() => {
      const deaf = o => { o.raycast = () => {}; o.castShadow = o.receiveShadow = false; return o; };
      const accent = new T.Color(CP.accent), lightC = new T.Color(CP.light);
      const drop = f => window.__olvCityDrop.push(f);
      renderer.toneMappingExposure = 1.08;

      // ------------------------------------------------------------------ Freestanding Enclosed SCYLAX HQ Building
      // Complete 4-sided architectural envelope + solid roof deck + setback penthouse cap.
      const frontZ = depth / 2 + 2.6;
      const backZ = -depth / 2 - 0.8;
      const bWidth = width + 3.6;
      const bDepth = frontZ - backZ;
      const bMidZ = (frontZ + backZ) / 2;
      const extH = 14.4;
      const extGroup = new T.Group(); scene.add(extGroup);

      // Warm inhabited upper-floor office window texture (restrained warm architectural practical lighting)
      const extWinTex = canvasTexture(512, 256, (x, w, h) => {
        x.fillStyle = '#11100e'; x.fillRect(0, 0, w, h);
        const cols = 8, rows = 2, cw = w / cols, ch = h / rows;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const rx = c * cw + 6, ry = r * ch + 8, rw = cw - 12, rh = ch - 16;
          const lit = rnd() > 0.16;
          if (lit) {
            const bright = rnd() > 0.35;
            const g = x.createLinearGradient(rx, ry, rx, ry + rh);
            g.addColorStop(0, bright ? '#f3d9b1' : '#c9a679');
            g.addColorStop(0.38, bright ? '#8f6c45' : '#634b32');
            g.addColorStop(1, '#1c1814');
            x.fillStyle = g; x.fillRect(rx, ry, rw, rh);
            // Recessed linear ceiling fixture inside each bay
            x.fillStyle = bright ? '#fdf0d8' : '#dfc59e';
            x.fillRect(rx + 6, ry + 4, rw - 12, 3);
            // Architectural horizontal blinds / louvers & desk silhouette
            x.fillStyle = 'rgba(20, 18, 15, 0.32)';
            for (let ly = ry + 12; ly < ry + rh - 18; ly += 6) x.fillRect(rx + 2, ly, rw - 4, 1.5);
            x.fillStyle = '#141210';
            x.fillRect(rx + 8, ry + rh - 14, rw - 16, 14);
          } else {
            x.fillStyle = '#171614'; x.fillRect(rx, ry, rw, rh);
          }
          x.strokeStyle = '#3d3226'; x.lineWidth = 2; x.strokeRect(rx, ry, rw, rh);
        }
      });
      extWinTex.wrapS = extWinTex.wrapT = T.RepeatWrapping;
      drop(() => extWinTex.dispose());

      const extWinMat = new T.MeshStandardMaterial({
        color: '#1b1815', roughness: 0.2, metalness: 0.55,
        emissive: '#ffffff', emissiveMap: extWinTex, emissiveIntensity: 0.88,
      });
      const sideWinTex = extWinTex.clone();
      sideWinTex.repeat.set(1.35, 1); sideWinTex.needsUpdate = true;
      drop(() => sideWinTex.dispose());
      const sideWinMat = new T.MeshStandardMaterial({
        color: '#1b1815', roughness: 0.22, metalness: 0.55,
        emissive: '#ffffff', emissiveMap: sideWinTex, emissiveIntensity: 0.82,
      });
      const extLobbyGlassMat = new T.MeshPhysicalMaterial({
        color: '#181a1d', roughness: 0.12, metalness: 0.32, clearcoat: 0.85,
        transparent: true, opacity: 0.68,
      });
      const doorGlassMat = new T.MeshPhysicalMaterial({
        color: '#1b1d20', roughness: 0.12, metalness: 0.26, clearcoat: 0.9,
        transparent: true, opacity: 0.42, depthWrite: false,
      });
      const doorEdgeMat = glow(CP.gold, 0.9);

      // 1. Exterior West & East Side Facades (x = -bWidth/2 and +bWidth/2, spanning full depth backZ..frontZ)
      [-1, 1].forEach(s => {
        const sx = s * (bWidth / 2);
        // Full-height structural side wall enclosure backing
        deaf(box(extGroup, 0.48, extH, bDepth, sx - s * 0.22, extH / 2, bMidZ, plate));
        // Horizontal architectural stone & bronze spandrel bands (plinth, Floor 2, Floor 3, Roof fascia)
        deaf(box(extGroup, 0.62, 0.72, bDepth + 0.2, sx, 0.36, bMidZ, metal));
        deaf(box(extGroup, 0.58, 0.68, bDepth + 0.2, sx, 5.15, bMidZ, metal));
        deaf(box(extGroup, 0.64, 0.10, bDepth + 0.25, sx, 5.52, bMidZ, gold));
        deaf(box(extGroup, 0.58, 0.64, bDepth + 0.2, sx, 9.45, bMidZ, metal));
        deaf(box(extGroup, 0.64, 0.10, bDepth + 0.25, sx, 9.78, bMidZ, bronzeDim));
        deaf(box(extGroup, 0.64, 0.78, bDepth + 0.3, sx, 13.85, bMidZ, metal));
        // Illuminated side window ribbons (Ground/Mezzanine & Upper floors)
        const sideWinLower = deaf(add(extGroup, new T.PlaneGeometry(bDepth - 2.4, 3.8), sideWinMat, sx + s * 0.06, 2.75, bMidZ));
        sideWinLower.rotation.y = s * Math.PI / 2;
        const sideWinUpper = deaf(add(extGroup, new T.PlaneGeometry(bDepth - 2.4, 7.4), sideWinMat, sx + s * 0.06, 9.45, bMidZ));
        sideWinUpper.rotation.y = s * Math.PI / 2;
        // Rhythmic vertical structural pilasters along both side elevations
        const sideBays = Math.max(6, Math.round(bDepth / 4.8));
        for (let b = 0; b <= sideBays; b++) {
          const pz = backZ + (b / sideBays) * bDepth;
          const isCorner = b === 0 || b === sideBays;
          deaf(box(extGroup, isCorner ? 0.85 : 0.56, extH, isCorner ? 0.85 : 0.42, sx, extH / 2, pz, isCorner ? plate : metal));
          deaf(box(extGroup, 0.62, extH - 0.6, 0.10, sx, extH / 2, pz, isCorner ? gold : bronzeDim));
        }
      });

      // 2. Exterior Back Facade Wall (z = backZ)
      deaf(box(extGroup, bWidth, extH, 0.55, 0, extH / 2, backZ, plate));
      deaf(box(extGroup, bWidth + 0.3, 0.75, 0.68, 0, 13.85, backZ, metal));

      // 3. Front Elevation (z = frontZ) & Interior Front Atrium Wall (z = depth/2)
      const portalHalfW = 3.1, sideSpan = (bWidth / 2) - portalHalfW;
      [-1, 1].forEach(s => {
        const cx = s * (portalHalfW + sideSpan / 2);
        // Ground-floor stone plinth & bronze sill
        deaf(box(extGroup, sideSpan, 0.68, 0.58, cx, 0.34, frontZ, metal));
        deaf(box(extGroup, sideSpan, 0.08, 0.64, cx, 0.70, frontZ, gold));
        // Ground-floor architectural lobby glazing (y = 0.7..4.9m)
        deaf(box(extGroup, sideSpan - 0.2, 4.15, 0.08, cx, 2.78, frontZ + 0.06, extLobbyGlassMat));
        // Warm-lit interior lobby wall behind the flanking ground-floor glass so exterior reads as solid & inhabited
        deaf(box(extGroup, sideSpan - 0.3, 4.85, 0.36, cx, 2.45, depth / 2, plate));
        const lobbyGlow = deaf(add(extGroup, new T.PlaneGeometry(sideSpan - 0.8, 3.8), sideWinMat, cx, 2.75, frontZ - 0.32));
        lobbyGlow.raycast = () => {};
        // Ground-floor vertical structural piers & bronze mullions
        const bays = Math.max(3, Math.round(sideSpan / 3.8));
        for (let b = 0; b <= bays; b++) {
          const mx = s * (portalHalfW + (b / bays) * sideSpan);
          deaf(box(extGroup, 0.38, extH, 0.56, mx, extH / 2, frontZ, metal));
          deaf(box(extGroup, 0.10, extH - 0.6, 0.62, mx, extH / 2, frontZ, b === 0 ? gold : bronzeDim));
        }
        // Horizontal mid-height transom across ground-floor glass
        deaf(box(extGroup, sideSpan, 0.14, 0.42, cx, 2.95, frontZ + 0.05, bronzeDim));
      });

      // Upper Front Facade Stories (Floors 2 & 3, y = 4.9..14.4m, continuous across full bWidth)
      // Solid structural upper facade wall enclosing the atrium & upper stories from outside
      deaf(box(extGroup, bWidth, extH - 4.85, 0.52, 0, 4.85 + (extH - 4.85) / 2, frontZ - 0.22, plate));
      // Interior upper front wall face (z = depth/2, y = 4.85..wallH) so the atrium is enclosed on all 4 sides
      deaf(box(extGroup, width, wallH - 4.85, 0.34, 0, 4.85 + (wallH - 4.85) / 2, depth / 2, plate));
      deaf(box(extGroup, width - 0.8, 0.24, 0.48, 0, mezzY, depth / 2 - 0.18, metal));
      // Illuminated upper-floor window bands across the front facade (y = 5.5..13.3m)
      deaf(add(extGroup, new T.PlaneGeometry(bWidth - 1.6, 7.6), extWinMat, 0, 9.35, frontZ + 0.06));
      // Deep horizontal stone & bronze spandrel beams across the front elevation
      deaf(box(extGroup, bWidth + 0.4, 0.68, 0.68, 0, 5.15, frontZ, metal));
      deaf(box(extGroup, bWidth + 0.5, 0.10, 0.74, 0, 5.52, frontZ, gold));
      deaf(box(extGroup, bWidth + 0.4, 0.64, 0.68, 0, 9.45, frontZ, metal));
      deaf(box(extGroup, bWidth + 0.5, 0.10, 0.74, 0, 9.78, frontZ, bronzeDim));
      deaf(box(extGroup, bWidth + 0.4, 0.78, 0.72, 0, 13.85, frontZ, metal));
      // Center bay vertical structural mullions above the entrance canopy
      [-1.55, 0, 1.55].forEach(mx => {
        deaf(box(extGroup, 0.28, extH - 5.2, 0.52, mx, 5.2 + (extH - 5.2) / 2, frontZ, metal));
        deaf(box(extGroup, 0.08, extH - 5.4, 0.58, mx, 5.2 + (extH - 5.2) / 2, frontZ, bronzeDim));
      });

      // 4. Complete Overhanging Roof Slab, Perimeter Cornice & Setback Rooftop Penthouse (y = 14.2..19.0m)
      // Solid architectural roof slab capping the entire building footprint
      deaf(box(extGroup, bWidth + 1.4, 0.52, bDepth + 1.4, 0, extH + 0.12, bMidZ, metal));
      deaf(box(extGroup, bWidth + 1.65, 0.16, bDepth + 1.65, 0, extH + 0.42, bMidZ, gold));
      deaf(box(extGroup, bWidth + 0.9, 0.06, bDepth + 0.9, 0, extH - 0.15, bMidZ, warmLine));
      // Setback Architectural Rooftop Penthouse Pavilion (y = 14.6..18.8m)
      const pentW = bWidth * 0.56, pentD = bDepth * 0.44, pentH = 4.0, pentY = extH + 0.5 + pentH / 2, pentZ = bMidZ + 2.2;
      deaf(box(extGroup, pentW, pentH, pentD, 0, pentY, pentZ, plate));
      deaf(add(extGroup, new T.PlaneGeometry(pentW - 1.4, pentH - 0.9), extWinMat, 0, pentY, pentZ + pentD / 2 + 0.04));
      [-1, 1].forEach(s => {
        const pw = deaf(add(extGroup, new T.PlaneGeometry(pentD - 1.4, pentH - 0.9), sideWinMat, s * (pentW / 2 + 0.04), pentY, pentZ));
        pw.rotation.y = s * Math.PI / 2;
      });
      for (let px = -pentW / 2 + 1.2; px <= pentW / 2 - 1.2; px += 3.4) {
        deaf(box(extGroup, 0.24, pentH, 0.36, px, pentY, pentZ + pentD / 2, metal));
      }
      // Penthouse cantilevered flat roof cap & bronze parapet
      deaf(box(extGroup, pentW + 1.1, 0.42, pentD + 1.1, 0, extH + 0.5 + pentH + 0.15, pentZ, metal));
      deaf(box(extGroup, pentW + 1.3, 0.14, pentD + 1.3, 0, extH + 0.5 + pentH + 0.40, pentZ, gold));

      // 5. Main Entrance Porte-Cochère Canopy, Architectural Wordmark & Sliding Portal Doors
      const canopyD = 4.6, canopyW = 12.2, canopyZ = frontZ + canopyD / 2;
      deaf(box(extGroup, canopyW, 0.44, canopyD, 0, 5.12, canopyZ, metal));
      deaf(box(extGroup, canopyW + 0.24, 0.12, canopyD + 0.24, 0, 5.38, canopyZ, gold));
      // Warm recessed soffit lighting beneath the entrance canopy
      deaf(box(extGroup, canopyW - 1.4, 0.04, canopyD - 0.9, 0, 4.88, canopyZ, glow('#f3dfc1', 0.42)));
      [-3.2, 3.2].forEach(px => {
        deaf(box(extGroup, 0.48, 5.1, 0.58, px, 2.55, frontZ + 0.18, metal));
        deaf(box(extGroup, 0.32, 5.0, 0.32, px * 1.42, 2.5, frontZ + canopyD - 0.45, metal));
        deaf(box(extGroup, 0.38, 0.12, 0.38, px * 1.42, 0.06, frontZ + canopyD - 0.45, gold));
      });
      // Restrained architectural wordmark ("SCYLAX") on the canopy fascia
      const fasciaTex = canvasTexture(1024, 128, (x, w, h) => {
        x.fillStyle = '#141210'; x.fillRect(0, 0, w, h);
        x.strokeStyle = '#5b4937'; x.lineWidth = 2; x.strokeRect(3, 3, w - 6, h - 6);
        x.textAlign = 'center'; x.textBaseline = 'middle';
        x.font = '600 46px "IBM Plex Mono", ui-monospace, monospace';
        x.fillStyle = '#e8d5b7';
        x.fillText('S C Y L A X', w / 2, h / 2 + 2);
      });
      drop(() => fasciaTex.dispose());
      deaf(add(extGroup, new T.PlaneGeometry(7.6, 0.54), glow('#ffffff', 1, { map: fasciaTex }), 0, 5.14, frontZ + canopyD + 0.02));

      // Readable arrival cue above the doorway: slim architectural transom bar
      let lastTransomState = -1;
      const transomCanvas = document.createElement('canvas');
      transomCanvas.width = 768; transomCanvas.height = 96;
      const transomCx = transomCanvas.getContext('2d');
      const transomTex = new T.CanvasTexture(transomCanvas);
      transomTex.colorSpace = T.SRGBColorSpace; transomTex.anisotropy = aniso;
      drop(() => transomTex.dispose());
      const drawTransom = (openState) => {
        const mode = openState > 0.15 ? 1 : 0;
        if (mode === lastTransomState) return;
        lastTransomState = mode;
        const w = 768, h = 96;
        transomCx.fillStyle = '#141210'; transomCx.fillRect(0, 0, w, h);
        transomCx.strokeStyle = '#5b4937'; transomCx.lineWidth = 3;
        transomCx.strokeRect(3, 3, w - 6, h - 6);
        transomCx.fillStyle = mode ? '#dfbe8f' : '#8c7252';
        transomCx.beginPath(); transomCx.arc(44, h / 2, 7, 0, Math.PI * 2); transomCx.fill();
        transomCx.beginPath(); transomCx.arc(w - 44, h / 2, 7, 0, Math.PI * 2); transomCx.fill();
        transomCx.textAlign = 'center'; transomCx.textBaseline = 'middle';
        transomCx.font = '500 24px "IBM Plex Mono", ui-monospace, monospace';
        transomCx.fillStyle = '#e6d4b8';
        transomCx.fillText(mode ? 'MAIN ENTRANCE  ·  OPEN' : 'MAIN ENTRANCE  ·  HEADQUARTERS', w / 2, h / 2 + 1);
        transomTex.needsUpdate = true;
      };
      drawTransom(0);
      deaf(box(extGroup, 6.2, 0.44, 0.28, 0, 4.66, frontZ + 0.14, metal));
      deaf(add(extGroup, new T.PlaneGeometry(5.8, 0.36), glow('#ffffff', 1, { map: transomTex }), 0, 4.66, frontZ + 0.29));

      // Weighted Sliding Double Entrance Doors (Outer at z = frontZ + 0.1, Inner at z = depth/2 + 0.1)
      const buildDoorPair = (zPos) => {
        const left = new T.Group(), right = new T.Group();
        left.position.set(0, 0, zPos); right.position.set(0, 0, zPos);
        extGroup.add(left, right);
        [[-1, left], [1, right]].forEach(([s, dGroup]) => {
          const leafW = 1.48, leafH = 4.42, cx = s * (leafW / 2 + 0.015);
          deaf(box(dGroup, leafW - 0.1, leafH - 0.16, 0.05, cx, leafH / 2 + 0.03, 0, doorGlassMat));
          deaf(box(dGroup, leafW, 0.12, 0.10, cx, leafH + 0.01, 0, gold));
          deaf(box(dGroup, leafW, 0.14, 0.10, cx, 0.08, 0, gold));
          deaf(box(dGroup, 0.10, leafH, 0.10, s * (leafW - 0.04), leafH / 2 + 0.03, 0, metal));
          deaf(box(dGroup, 0.08, leafH, 0.12, s * 0.04, leafH / 2 + 0.03, 0, gold));
          deaf(box(dGroup, 0.025, leafH - 0.3, 0.13, s * 0.015, leafH / 2 + 0.03, 0, doorEdgeMat));
          [1.08, 2.25, 3.42].forEach(hy => deaf(box(dGroup, leafW - 0.14, 0.04, 0.09, cx, hy, 0, hy === 1.08 ? gold : bronzeDim)));
        });
        return { left, right };
      };
      const outerDoors = buildDoorPair(frontZ + 0.1);
      const innerDoors = buildDoorPair(depth / 2 + 0.1);

      // Enclosed Entrance Vestibule linking the outer doorway (frontZ) to the interior atrium (depth/2)
      [-3.12, 3.12].forEach(vx => {
        deaf(box(extGroup, 0.24, 4.88, 2.7, vx, 2.44, depth / 2 + 1.3, metal));
        deaf(box(extGroup, 0.06, 4.5, 2.3, vx * 0.96, 2.4, depth / 2 + 1.3, bronzeDim));
      });
      deaf(box(extGroup, 6.4, 0.24, 2.7, 0, 4.88, depth / 2 + 1.3, metal));
      deaf(box(extGroup, 5.6, 0.03, 2.1, 0, 4.75, depth / 2 + 1.3, warmLine));
      const portalLight = new T.PointLight(CP.light, 14, 22, 1.4);
      portalLight.position.set(0, 4.5, frontZ + 0.8);
      scene.add(portalLight);

      // 6. Restrained Architectural Forecourt Plaza (z = frontZ..frontZ + 38m)
      const plazaD = 38, plazaZ = frontZ + plazaD / 2;
      // Matte basalt paving: the glossy interior plate caught the sky as a cyan glare outdoors.
      const pavingMat = new T.MeshStandardMaterial({ color: '#191714', roughness: 0.86, metalness: 0.08, envMapIntensity: 0.25 });
      deaf(box(extGroup, bWidth + 24, 0.2, plazaD, 0, -0.1, plazaZ, pavingMat));
      const stillWaterMat = new T.MeshStandardMaterial({ color: '#0b0a09', roughness: 0.96, metalness: 0, envMapIntensity: 0.04 });
      deaf(box(extGroup, 9.2, 0.04, plazaD, 0, 0.01, plazaZ, stillWaterMat));
      [-4.6, 4.6].forEach(px => deaf(box(extGroup, 0.08, 0.03, plazaD, px, 0.03, plazaZ, bronzeDim)));
      for (let pz = frontZ + 3.6; pz < frontZ + plazaD - 2; pz += 4.6) {
        deaf(box(extGroup, 9.0, 0.02, 0.08, 0, 0.03, pz, bronzeDim));
      }
      // Flanking calm reflecting basins & low warm stone bollard lights
      [-1, 1].forEach(s => {
        const poolX = s * 11.2, poolZ = frontZ + 13.5, poolW = 9.4, poolL = 19.0;
        deaf(box(extGroup, poolW, 0.03, poolL, poolX, 0.015, poolZ, stillWaterMat));
        deaf(box(extGroup, poolW + 0.24, 0.10, 0.16, poolX, 0.05, poolZ - poolL / 2, bronzeDim));
        deaf(box(extGroup, poolW + 0.24, 0.10, 0.16, poolX, 0.05, poolZ + poolL / 2, bronzeDim));
        [5.0, 12.0, 19.0, 26.0].forEach(dz => {
          const lx = s * 5.2, lz = frontZ + dz;
          deaf(box(extGroup, 0.26, 1.15, 0.26, lx, 0.58, lz, metal));
          deaf(box(extGroup, 0.06, 0.85, 0.08, lx - s * 0.11, 0.58, lz, warmLine));
          deaf(box(extGroup, 0.34, 0.05, 0.34, lx, 1.18, lz, gold));
        });
      });

      // Distant urban context: low-contrast architectural massing on the horizon
      const ground = deaf(new T.Mesh(new T.PlaneGeometry(width + 280, depth + 280), new T.MeshStandardMaterial({
        color: '#0e0d0b', roughness: 0.92,
      })));
      ground.rotation.x = -Math.PI / 2; ground.position.y = -0.45; scene.add(ground);
      const windowsTex = () => {
        const t = canvasTexture(64, 128, (x, w, h) => {
          x.fillStyle = '#0c0b09'; x.fillRect(0, 0, w, h);
          for (let y = 6; y < h - 4; y += 7) for (let u = 4; u < w - 4; u += 6) {
            const r = rnd(); if (r < 0.65) continue;
            x.fillStyle = r > 0.82 ? '#d9be96' : '#856c4b'; x.fillRect(u, y, 3, 3);
          }
        }, 1);
        t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(1, 3); drop(() => t.dispose()); return t;
      };
      const towerMats = [0, 1].map(() => {
        const tex = windowsTex();
        const m = new T.MeshStandardMaterial({ color: '#141210', roughness: 0.45, metalness: 0.5, emissive: '#ffffff', emissiveMap: tex, emissiveIntensity: 0.45 });
        m.userData.tex = tex; return m;
      });
      const spots = [];
      [22, 38, 56].forEach((gap, layer) => {
        const run = width * 1.9 + layer * 36, n = Math.ceil(run / (6.5 + layer * 1.8));
        for (let i = 0; i < n; i++) spots.push([-run / 2 + (i + 0.5) * run / n + (rnd() - 0.5) * 2, -depth / 2 - gap - rnd() * 4, layer]);
        const sideL = depth + 26 + layer * 20, m = Math.ceil(sideL / (6.5 + layer * 1.8));
        for (let i = 0; i < m; i++) {
          const z = -depth / 2 - 14 - layer * 10 + (i + 0.5) * sideL / m;
          spots.push([-width / 2 - gap - rnd() * 4, z, layer], [width / 2 + gap + rnd() * 4, z, layer]);
        }
      });
      towerMats.forEach((mat, k) => {
        const mine = spots.filter((_, i) => i % 2 === k);
        const mesh = deaf(new T.InstancedMesh(unitBox, mat, mine.length));
        const m4 = new T.Matrix4(), q = new T.Quaternion(), v = new T.Vector3(), sc = new T.Vector3();
        mine.forEach(([x, z, layer], i) => {
          const h = 4 + layer * 3.5 + rnd() * (6 + layer * 10);
          sc.set(3.0 + rnd() * 3.5, h, 3.0 + rnd() * 3.5); v.set(x, h / 2 - 0.45, z);
          mesh.setMatrixAt(i, m4.compose(v, q, sc));
        });
        scene.add(mesh);
      });

      // Subtle warm key light over the selected agent's desk
      const focusLight = new T.PointLight(accent, 0, 14, 1.5); scene.add(focusLight);
      const focusPos = new T.Vector3();
      let focusRoot = null;

      // ------------------------------------------------------------------ Coherent Exterior-to-Interior Camera Journey
      // Settled interior camera sits inside the enclosed atrium beneath the 11.6m coffered ceiling.
      const homePos = new T.Vector3(0, 8.6, depth / 2 - 1.4);
      const homeTarget = new T.Vector3(0, 2.6, Math.max(-2.0, (plan.rows - 3) * 3.5));
      // 3/4 architectural establishing view outside the building showing the full front facade, receding West side wall, roof cornice, and penthouse cap.
      const extPos = new T.Vector3(-(bWidth / 2 + 8.5), 11.2, frontZ + 46);
      const extTarget = new T.Vector3(-2.0, 6.8, frontZ - 10);
      const establishPos = new T.Vector3(-(bWidth / 2 + 4.2), 9.4, frontZ + 36);
      const establishTarget = new T.Vector3(-1.2, 5.8, frontZ - 8);
      const alignPos = new T.Vector3(-1.6, 3.6, frontZ + 12.5);
      const alignTarget = new T.Vector3(0, 2.8, frontZ - 4);
      const portalPos = new T.Vector3(0, 2.75, frontZ + 1.2);
      const portalTarget = new T.Vector3(0, 2.5, 0);
      const atriumPos = new T.Vector3(0, 3.1, depth / 2 - 1.4);
      const atriumTarget = new T.Vector3(0, 2.5, -3.0);
      /* Portrait screens widen the vertical field of view to keep horizontal context, so the same
         framing would leave the HQ small under a tall sky and the interior dominated by ceiling.
         Narrow aspects get a closer establishing shot and a lower interior sightline. */
      const adaptFraming = () => {
        const narrow = camera.aspect < 0.85;
        if (narrow) {
          extPos.set(-(bWidth / 2 + 5.5), 9.0, frontZ + 36);
          extTarget.set(-1.5, 6.4, frontZ - 10);
          homePos.set(0, 7.0, depth / 2 - 1.4);
          homeTarget.set(0, 0.6, Math.max(-4.0, (plan.rows - 3) * 3.5 - 2.5));
        } else {
          extPos.set(-(bWidth / 2 + 8.5), 11.2, frontZ + 46);
          extTarget.set(-2.0, 6.8, frontZ - 10);
          homePos.set(0, 8.6, depth / 2 - 1.4);
          homeTarget.set(0, 2.6, Math.max(-2.0, (plan.rows - 3) * 3.5));
        }
      };
      adaptFraming();

      let visitedBefore = false;
      try {
        visitedBefore = sessionStorage.getItem('scylax-city-visited') === '1';
        sessionStorage.setItem('scylax-city-visited', '1');
      } catch {}
      const INTRO_MS = visitedBefore ? 3800 : 4400;

      // Minimal arrival control bar inside #city3d-stage
      const shell = host.closest('.city3d-shell') || host;
      const hud = document.createElement('div');
      hud.className = 'city3d-arrival-hud';
      hud.innerHTML = `<div class="city3d-skip-bar"><span data-hud-status>SCYLAX HQ · EXTERIOR</span><button type="button" data-city3d-hud-skip aria-label="Skip entrance animation and enter workplace">Skip intro →</button></div>`;
      host.append(hud);
      drop(() => hud.remove());
      const hudStatus = hud.querySelector('[data-hud-status]');
      const hudSkipBtn = hud.querySelector('[data-city3d-hud-skip]');
      const skipBar = hud.querySelector('.city3d-skip-bar');

      // Ensure toolbar has Replay entrance and Skip intro controls (even in standalone test fixtures)
      const bar = document.querySelector('.city3d-toolbar div');
      let replayBtn = document.querySelector('[data-city3d="replay"]');
      if (!replayBtn && bar) {
        replayBtn = document.createElement('button');
        replayBtn.type = 'button';
        replayBtn.dataset.city3d = 'replay';
        replayBtn.textContent = 'Replay entrance';
        bar.append(replayBtn);
      }
      let skipBtn = document.querySelector('[data-city3d="skip"]');
      if (!skipBtn && bar) {
        skipBtn = document.createElement('button');
        skipBtn.type = 'button';
        skipBtn.dataset.city3d = 'skip';
        skipBtn.textContent = 'Skip intro';
        bar.append(skipBtn);
      }

      let doorOpen = 1, interiorBlend = 1, stagePhase = 'interior';
      let intro = !motionOff && !window.__city3dIntroDone, introAt = window.__city3dIntroStart || 0, reducedTimer = 0;

      const syncSkipVisibility = () => {
        const active = intro || stagePhase !== 'interior';
        if (skipBtn) skipBtn.hidden = !active;
        if (hudSkipBtn) hudSkipBtn.hidden = !active;
        if (skipBar) skipBar.hidden = !active;
      };

      const applyArchitectureState = (dOpen, iBlend, phaseName) => {
        doorOpen = Math.max(0, Math.min(1, dOpen));
        interiorBlend = Math.max(0, Math.min(1, iBlend));
        stagePhase = phaseName;
        if (host.dataset.stagePhase !== phaseName) host.dataset.stagePhase = phaseName;
        if (shell.dataset.stagePhase !== phaseName) shell.dataset.stagePhase = phaseName;
        // Weighted double entrance doors slide open into their pocket frames; building envelope stays 100% intact.
        const slide = doorOpen * 1.48;
        outerDoors.left.position.x = -slide;
        outerDoors.right.position.x = slide;
        innerDoors.left.position.x = -slide * 0.96;
        innerDoors.right.position.x = slide * 0.96;
        doorEdgeMat.color.copy(accent).lerp(lightC, doorOpen * 0.5);
        drawTransom(doorOpen);
        // Warm vestibule light swells subtly as the portal opens
        portalLight.intensity = 12 + Math.sin(doorOpen * Math.PI * 0.5) * 6;
        if (hudStatus) {
          hudStatus.textContent = phaseName === 'exterior'
            ? 'SCYLAX HQ · EXTERIOR'
            : phaseName === 'entering'
              ? 'MAIN ENTRANCE · ENTERING'
              : 'INTERIOR OPERATIONS';
        }
        syncSkipVisibility();
      };

      const syncCameraImmediate = () => {
        controls.update();
        camera.lookAt(controls.target);
        camera.updateMatrixWorld(true);
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      };

      const skipIntro = () => {
        adaptFraming();
        if (reducedTimer) { clearTimeout(reducedTimer); reducedTimer = 0; }
        intro = false;
        window.__city3dIntroDone = true;
        window.__city3dIntroStart = 0;
        window.__city3dInIntro = false;
        applyArchitectureState(1, 1, 'interior');
        camera.position.copy(homePos);
        controls.target.copy(homeTarget);
        syncCameraImmediate();
        hotUntil = Math.max(hotUntil, performance.now() + 120);
      };

      const yieldToInterior = () => {
        if (!intro && stagePhase === 'interior') return;
        if (reducedTimer) { clearTimeout(reducedTimer); reducedTimer = 0; }
        const stillOutside = camera.position.z > depth / 2 - 0.5 || interiorBlend < 0.65;
        intro = false;
        window.__city3dIntroDone = true;
        window.__city3dIntroStart = 0;
        window.__city3dInIntro = false;
        applyArchitectureState(1, 1, 'interior');
        if (stillOutside) {
          camera.position.copy(homePos);
          controls.target.copy(homeTarget);
          syncCameraImmediate();
        }
        hotUntil = Math.max(hotUntil, performance.now() + 120);
      };

      const replayIntro = () => {
        adaptFraming();
        if (reducedTimer) { clearTimeout(reducedTimer); reducedTimer = 0; }
        introAt = 0;
        window.__city3dIntroStart = 0;
        window.__city3dIntroDone = false;
        if (still) {
          // Reduced motion: show enclosed exterior establishing frame briefly, then step cleanly to stable interior
          intro = false;
          window.__city3dIntroDone = true;
          window.__city3dInIntro = true;
          applyArchitectureState(0, 0, 'exterior');
          camera.position.copy(extPos);
          controls.target.copy(extTarget);
          syncCameraImmediate();
          hotUntil = Math.max(hotUntil, performance.now() + 100);
          reducedTimer = setTimeout(() => {
            reducedTimer = 0;
            skipIntro();
          }, 850);
          return;
        }
        intro = true;
        window.__city3dInIntro = true;
        applyArchitectureState(0, 0, 'exterior');
        camera.position.copy(extPos);
        controls.target.copy(extTarget);
        syncCameraImmediate();
        hotUntil = Math.max(hotUntil, performance.now() + INTRO_MS + 400);
      };

      drop(() => {
        if (reducedTimer) clearTimeout(reducedTimer);
        window.__city3dInIntro = false;
      });

      if (replayBtn) replayBtn.onclick = e => { e.stopPropagation(); replayIntro(); };
      if (skipBtn) skipBtn.onclick = e => { e.stopPropagation(); skipIntro(); };
      if (hudSkipBtn) hudSkipBtn.onclick = e => { e.stopPropagation(); skipIntro(); };

      // Start the initial entrance experience
      if (intro) {
        if (still) {
          replayIntro();
        } else {
          introAt = window.__city3dIntroStart || 0;
          window.__city3dInIntro = true;
          applyArchitectureState(0, 0, 'exterior');
          camera.position.copy(extPos);
          controls.target.copy(extTarget);
          syncCameraImmediate();
        }
      } else {
        window.__city3dInIntro = false;
        applyArchitectureState(1, 1, 'interior');
      }

      window.__city3dBuilding = {
        get phase() { return stagePhase; },
        get doorOpen() { return doorOpen; },
        get interiorBlend() { return interiorBlend; },
        get inIntro() { return intro || window.__city3dInIntro; },
        replay: replayIntro,
        skip: skipIntro,
        yieldToInterior,
      };

      const ac = new AbortController(); drop(() => ac.abort());
      const onUserInteract = e => {
        if (e && e.target && e.target.closest && e.target.closest('[data-city3d="replay"]')) return;
        if (intro || window.__city3dInIntro) yieldToInterior();
      };
      ['pointerdown', 'wheel', 'keydown'].forEach(ev => canvasEl.addEventListener(ev, onUserInteract, { passive: true, signal: ac.signal }));
      host.addEventListener('keydown', onUserInteract, { passive: true, signal: ac.signal });
      controls.addEventListener('start', onUserInteract);

      // Pause motion: an always-available off switch for everything ambient (WCAG 2.2.2).
      bar?.querySelectorAll('[data-city3d-motion]').forEach(b => b.remove());
      const motionBtn = document.createElement('button');
      motionBtn.type = 'button'; motionBtn.dataset.city3dMotion = '1';
      motionBtn.title = 'Pause or resume the ambient animation. Transfers keep their own control.';
      const paintMotion = () => {
        motionBtn.textContent = motionOff ? 'Resume motion' : 'Pause motion';
        motionBtn.setAttribute('aria-pressed', String(motionOff));
        shell.classList.toggle('is-calm', motionOff || still);
      };
      motionBtn.onclick = () => {
        motionOff = !motionOff; if (motionOff) skipIntro();
        try { localStorage.setItem('city3d-motion', motionOff ? 'off' : 'on'); } catch {}
        paintMotion();
      };
      if (!still && bar) bar.append(motionBtn);
      paintMotion();

      const smoothstep = (edge0, edge1, x) => {
        const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
        return t * t * (3 - 2 * t);
      };

      let flickerAt = 0;
      return {
        cameraStep(now, dt, quiet) {
          if (intro && !quiet) {
            if (!introAt) {
              introAt = now;
              window.__city3dIntroStart = now;
            }
            const u = Math.min(1, (now - introAt) / INTRO_MS);
            const dOpen = smoothstep(0.22, 0.54, u);
            const iBlend = smoothstep(0.58, 0.92, u);
            const phaseName = u < 0.26 ? 'exterior' : u < 0.92 ? 'entering' : 'interior';
            applyArchitectureState(dOpen, iBlend, phaseName);

            if (u < 0.24) {
              // Phase 1: Restrained 3/4 exterior establishing shot showing the complete enclosed building
              const k = smoothstep(0, 0.24, u);
              camera.position.lerpVectors(extPos, establishPos, k);
              controls.target.lerpVectors(extTarget, establishTarget, k);
            } else if (u < 0.50) {
              // Phase 2: Controlled forecourt approach aligning with the porte-cochère entrance
              const k = smoothstep(0.24, 0.50, u);
              camera.position.lerpVectors(establishPos, alignPos, k);
              controls.target.lerpVectors(establishTarget, alignTarget, k);
            } else if (u < 0.68) {
              // Phase 3: Advance under the canopy to the open outer portal doors
              const k = smoothstep(0.50, 0.68, u);
              camera.position.lerpVectors(alignPos, portalPos, k);
              controls.target.lerpVectors(alignTarget, portalTarget, k);
            } else if (u < 0.80) {
              // Phase 4: Travel physically through the open doorway & vestibule into the atrium
              const k = smoothstep(0.68, 0.80, u);
              camera.position.lerpVectors(portalPos, atriumPos, k);
              controls.target.lerpVectors(portalTarget, atriumTarget, k);
            } else {
              // Phase 5: Calm ascent inside the enclosed atrium to the settled interior overview
              const k = smoothstep(0.80, 1.0, u);
              camera.position.lerpVectors(atriumPos, homePos, k);
              controls.target.lerpVectors(atriumTarget, homeTarget, k);
            }
            if (u >= 1) {
              intro = false;
              window.__city3dIntroDone = true;
              window.__city3dIntroStart = 0;
              window.__city3dInIntro = false;
              applyArchitectureState(1, 1, 'interior');
            }
            return true;
          }
          return false;
        },
        update(now, dt, quiet) {
          const t = now / 1000;
          let hot = intro || window.__city3dInIntro;
          renderer.toneMappingExposure = 1.06 + (1 - interiorBlend) * 0.05;
          if (!quiet) {
            // Subtle warm architectural window light variation
            extWinMat.emissiveIntensity = 0.84 + 0.06 * Math.sin(t * 0.65);
            sideWinMat.emissiveIntensity = 0.78 + 0.05 * Math.cos(t * 0.55);
            if (t - flickerAt > 1.8) {
              flickerAt = t;
              towerMats.forEach(m => {
                const c = m.userData.tex.image.getContext('2d');
                for (let n = 0; n < 3; n++) {
                  const on = rnd() < 0.45;
                  c.fillStyle = on ? '#d9be96' : '#0c0b09';
                  c.fillRect(4 + ((rnd() * 9) | 0) * 6, 6 + ((rnd() * 17) | 0) * 7, 3, 3);
                }
                m.userData.tex.needsUpdate = true;
              });
            }
          }

          const sel = roots.find(g => g.userData.ring.visible) || null;
          if (!sel) { focusLight.intensity = 0; focusRoot = null; return hot; }
          if (sel !== focusRoot) {
            if (!focusRoot || quiet) focusPos.copy(sel.position);
            focusRoot = sel;
          }
          focusPos.lerp(sel.position, quiet ? 1 : 1 - Math.pow(0.001, dt));
          if (focusPos.distanceToSquared(sel.position) > 1e-4) hot = true;
          focusLight.position.set(focusPos.x, 4.8, focusPos.z);
          focusLight.intensity = 18;
          return hot;
        },
      };
    })();
    function animate(now) {
      if (stopped) return;
      frame = requestAnimationFrame(animate);
      // Full rate while the camera moves (drags, glides, flights) so orbiting stays fluid; 30fps at rest.
      if (now - last < (now < hotUntil ? 0 : 33)) return;
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (document.hidden) return;
      const quiet = still || motionOff;               // reduced motion or the toolbar's Pause motion
      if (!transfersPaused) elapsed += dt;
      if (fx.cameraStep(now, dt, quiet)) hotUntil = Math.max(hotUntil, now + 50);
      controls.update();
      /* Lean is eased per frame and snaps once settled: name pins ride on this projection, so a
         view that never stops drifting would leave them creeping under the cursor. */
      const k = 1 - Math.pow(0.002, dt);
      lean.x = Math.abs(lean.tx - lean.x) < 0.002 ? lean.tx : lean.x + (lean.tx - lean.x) * k;
      lean.y = Math.abs(lean.ty - lean.y) < 0.002 ? lean.ty : lean.y + (lean.ty - lean.y) * k;
      if (lean.x !== lean.tx || lean.y !== lean.ty) hotUntil = Math.max(hotUntil, now + 50);
      const reach = camera.position.distanceTo(controls.target);
      const ox = quiet ? 0 : lean.x * 0.018 * reach;
      const oy = quiet ? 0 : -lean.y * 0.012 * reach;
      const leaning = Math.abs(ox) + Math.abs(oy) > 1e-4;
      if (leaning) {
        keepPos.copy(camera.position); keepQuat.copy(camera.quaternion);
        axisX.setFromMatrixColumn(camera.matrixWorld, 0); axisY.setFromMatrixColumn(camera.matrixWorld, 1);
        camera.position.addScaledVector(axisX, ox).addScaledVector(axisY, oy);
        camera.lookAt(controls.target);
        camera.updateMatrixWorld();
      }
      routes.forEach((r, i) => {
        const progress = (elapsed / (10 + i * 2) + r.progress) % 1, p = r.path.getPoint(progress);
        r.courier.position.copy(p);
        r.courier.position.y = 0.18;
        const tangent = r.path.getTangent(progress);
        r.courier.rotation.y = Math.atan2(tangent.x, tangent.z);
      });
      const index = routes.length ? Math.floor(elapsed / 7) % routes.length : -1;
      if (routes.length && index !== lastFeed) {
        const r = routes[index];
        feed.textContent = r.a.name + ' → ' + r.b.name + ' · ' + r.title;
        lastFeed = index;
      }
      agents.forEach(a => {
        projected.set(a.x, a.height + 0.3, a.z + (a.facingInward ? 1.35 : -1.35)).project(camera);
        a.px = (projected.x * 0.5 + 0.5) * host.clientWidth;
        a.py = (-projected.y * 0.5 + 0.5) * host.clientHeight;
        a.pz = projected.z;
        if (a.cutout?.visible) {
          const c = a.cutout, t = now / 1000 + a.phase;
          if (a.facingInward) c.rotation.set(0, quiet ? c.rotation.y : Math.sin(t * 0.22) * 0.42, 0);
          else c.lookAt(camera.position.x, c.position.y, camera.position.z);
          if (a.anim && !quiet) {
            const i = Math.floor(now / a.anim.frameMs + a.phase * 7) % a.anim.count;
            c.material.map.offset.set((i % a.anim.cols) / a.anim.cols, 1 - (Math.floor(i / a.anim.cols) + 1) / a.anim.rows);
          }
          if (!quiet) {
            // Breathing lifts the shoulders; a busy agent leans in over the keys with a quicker nod.
            const busy = a.busy ? a.busy.mix : 0;
            const breath = Math.sin(t * (1.4 + busy * 1.2));
            c.scale.set(1 - breath * 0.006, 1 + breath * 0.012, 1);
            c.position.y = 2.38 + breath * 0.012 + busy * (Math.sin(t * 5.8) * 0.006 - 0.03);
            c.rotateZ(Math.sin(t * 0.7) * (0.018 - busy * 0.01));
            c.rotateX(-0.06 * busy);
          }
        }
        const b = a.busy;
        if (b) {
          // Fades in over about half a second when work starts and out when it ends.
          const want = (a.busyNow ?? a.working) ? 1 : 0;
          b.mix += Math.sign(want - b.mix) * Math.min(Math.abs(want - b.mix), dt * 2.2);
          b.rig.visible = b.mix > 0.01;
          b.hands.visible = !!a.cutout?.visible;
          if (b.rig.visible) {
            const m = b.mix;
            b.mats.forEach(mat => { mat.opacity = m; });
            b.panelMat.opacity = m * 0.85;
            if (!quiet) b.code.offset.y = (b.code.offset.y + dt * 0.12) % 1;
          }
          if (!quiet && (b.hands.visible || b.rig.visible)) {
            const m = b.mix, t = now / 1000;
            b.sides.forEach(h => {
              /* A keystroke every 1/rate seconds lands on one finger chosen by a hash of its count, so
                 the two hands never fall into step. Now and then a hand pauses, as if reading back. */
              const beat = t * h.rate + h.seed, n = Math.floor(beat), within = beat - n;
              const pause = Math.sin(t * 0.83 + h.seed * 2.3) > 0.72;
              const finger = ((n * 2654435761) >>> 0) % 4;
              const strike = pause ? 0 : Math.sin(Math.min(1, within / 0.55) * Math.PI);
              h.hand.position.set(h.wrist[0] + Math.sin(t * 1.1 + h.seed) * 0.035 * m,
                h.wrist[1] + 0.022 * m + (pause ? 0.012 * m : strike * 0.006 * m), h.wrist[2] + Math.cos(t * 0.7 + h.seed) * 0.02 * m);
              h.hand.rotation.z = Math.sin(t * 1.9 + h.seed) * 0.05 * m;
              h.fingers.forEach((f, k) => {
                const target = k === finger ? strike : 0;
                f.press += (target - f.press) * Math.min(1, dt * 30);
                // Lifted a little while working, pressed down through the key on a strike.
                f.knuckle.rotation.x = (-0.18 * m) + f.press * 0.55 * m + 0.12;
                f.flashMat.opacity = Math.max(0, f.press) * b.mix;
              });
            });
          }
        }
        a.label.style.left = a.px + 'px';
        a.label.style.top = a.py + 'px';
        a.label.hidden = a.pz > 1 || a.pz < -1 || Math.abs(projected.x) > 1.1 || Math.abs(projected.y) > 1.1;
      });
      if ((declutterTick = (declutterTick + 1) % 6) === 0) declutter();
      if (!quiet) {
        // Subtle rack indicator modulation without distracting bobbing or particle drift
        ledMats.forEach((m, i) => m.color.copy(m.userData.base).multiplyScalar(0.78 + 0.22 * (0.5 + 0.5 * Math.sin(now / (1400 + i * 320) + i * 1.7))));
        rim.intensity = baseRim;
        warm.intensity = baseWarm;
        fill.intensity = baseFill;
      }
      const sel = roots.find(g => g.userData.ring.visible) || null;
      if (sel !== ringRoot) { ringRoot = sel; ringSince = now; }
      if (sel) {
        const u = Math.min(1, (now - ringSince) / 420);
        const spring = quiet ? 1 : 1 - 0.12 * Math.exp(-6 * u) * Math.cos(u * 8);
        sel.userData.ring.scale.setScalar(spring);
        if (now - ringSince < 450) hotUntil = Math.max(hotUntil, now + 50);
      }
      const px = camera.position.x * 0.002, pz = camera.position.z * 0.003;
      windowViews.forEach(w => { w.view.offset.x = w.base + pz + px; });
      if (fx.update(now, dt, quiet)) hotUntil = Math.max(hotUntil, now + 50);
      renderer.render(scene, camera);
      if (leaning) { camera.position.copy(keepPos); camera.quaternion.copy(keepQuat); camera.updateMatrixWorld(); }
    }
    renderer.render(scene, camera);
    renderer.shadowMap.autoUpdate = false;
    frame = requestAnimationFrame(animate);
  };

  /* -------------------------------------------------------------------------------- router hooks */

  // scripts/city-scene.js rebuilds the campus when the crew or the handoffs change, by calling the
  // design's own global `renderPage`. Here that only ever means: tear the city down and build it again.
  window.renderPage = page => {
    if (page !== 'city3d') return;
    city3dCleanup();
    city3dCleanup = () => {};
    const host = document.querySelector('#city3d-stage');
    if (!host) return;
    host.replaceChildren();                                  // drop the old canvas, pins and cards
    document.querySelectorAll('.city3d-footer').forEach(f => { f.hidden = false; });
    initCity3D();
  };

  // Called by app.js when #city is rendered. The roster has to be in hand before the scene is built,
  // because the city3dAgents seam turns the designed five into one landmark per real agent.
  window.__cityBind = async () => {
    if (window.NX && !NX.S.agents) await NX.pollAgents();
    if (location.hash.replace(/^#\/?/, '') !== 'agents') return;
    city3dCleanup();
    await initCity3D();
    window.NX?.applyAll();
  };

  // Called by app.js when the router leaves #city: stops the animation frame, drops the resize
  // observer and the controls, and disposes every geometry, material and the renderer itself.
  // The rAF loops the live module starts (pins, chat popup, busy pulse) end on their own, because
  // each one checks host.isConnected and main's children have already been replaced.
  window.__cityUnbind = () => {
    city3dCleanup();
    city3dCleanup = () => {};
  };

  /* A palette change has to reach the campus: the scene reads the --city3d-* tokens once, when it
     builds its materials, so the only honest way to recolour it is to build it again. Only while
     the page is actually on screen; anywhere else the next visit picks the new palette up. */
  document.addEventListener('scylax:theme', () => {
    if (location.hash.replace(/^#\/?/, '').toLowerCase() !== 'agents') return;
    if (!document.querySelector('#city3d-stage')) return;
    city3dCleanup();
    city3dCleanup = () => {};
    window.__cityBind();
  });
})();


/* scripts/city-mood.js */
/* Agent Office activity: the monitor and desk edge change to the working colour.
 * Low arcs connect agents on the same mission. Test Pulse supplies preview flags only;
 * server activity and mission membership remain independent and are never overwritten.
 * window.__cityMood exposes visual state for regression tests.
 */
(() => {
  'use strict';

  const { seam, fetchJSON, S } = NX;

  const MISSION_LIVE = ['running', 'blocked', 'launching'];   // a mission with agents actually on it
  const POLL_MS = 5000;
  const FADE_MS = 520;                                        // how long a desk takes to change colour
  const BEAT_MS = 1600;                                       // shared with the ring pulse, so they breathe together

  /* Crews come from two places and are kept apart on purpose. `missionCrews` is what the server
     says and is replaced wholesale every poll. `extraCrews` is the toolbar's preview and anything
     a test harness stands up, and it has to survive those polls, which is exactly what went wrong
     when they shared one list. */
  let missionCrews = [];                                      // [{ id, name, codes: [] }]
  let extraCrews = [];
  let pretending = false;                                     // a harness has taken the wheel

  const allCrews = () => missionCrews.concat(extraCrews);
  const onMission = () => new Set(allCrews().flatMap(c => c.codes));

  /* ------------------------------------------------------------------ missions */

  /* The agents with work in the mission (its team), not every agent it was allowed to use. A mission
     of one agent counts too: it used to need two before anyone lit up, so a one-agent mission never
     showed in the city. The arcs between agents still need two of them, and check that themselves. */
  const teamOf = m => {
    const team = (m.team || []).map(t => (t && typeof t === 'object') ? t.agent : t).filter(Boolean);
    return team.length ? team : (m.agents || []);
  };
  const liveCrews = missions => (missions || [])
    .filter(m => MISSION_LIVE.includes(m.status))
    .map(m => ({ id: m.id, name: m.name, codes: [...new Set(teamOf(m))] }))
    .filter(c => c.codes.length > 0);

  /* Scylax has no /api/missions (that is Alfred's). Its missions and loose tasks come from the work
     board, /api/work: a mission is a list of steps, each with an assignee and a status. Turn that into
     the shape liveCrews() reads: a mission is live while a step is running, or blocked/in review, and its
     team is the agents on those steps; a loose running task is a crew of one. */
  const ACTIVE_STEP = ['running', 'blocked', 'review'];
  function fromWorkBoard(data) {
    const missions = (data.missions || []).map(m => {
      const steps = (m.steps || []).filter(s => ACTIVE_STEP.includes(s.status));
      const status = steps.some(s => s.status === 'running') ? 'running' : steps.length ? 'blocked' : 'idle';
      return { id: m.id, name: String(m.goal || '').split('\n')[0] || 'Mission', status,
               team: steps.map(s => s.assignee).filter(Boolean) };
    });
    const loose = (data.tasks || []).filter(t => !t.mission_id && t.status === 'running' && t.assignee)
      .map(t => ({ id: t.id, name: t.title || t.id, status: 'running', team: [t.assignee] }));
    return { missions: missions.concat(loose) };
  }

  async function pollMissions() {
    if (pretending) return;
    if (S.offline) { missionCrews = []; return; }
    let data;
    try { data = fromWorkBoard(await fetchJSON('/api/work')); } catch (err) { return; }   // keep the last good answer
    /* Checked again on the way out: a request that was already in the air when the page changed
       its mind would otherwise land afterwards and overwrite the newer answer with the older one. */
    if (pretending) return;
    missionCrews = liveCrews(data && data.missions);
  }

  /* ------------------------------------------------------------------ the seam */

  seam('city3dMood', ctx => {
    const { T, scene, host, agents, paint } = ctx;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const code = a => a.seat || a.id;
    let disposed = false;
    const alive = () => !disposed && host.isConnected;
    window.__olvCityDrop.push(() => { disposed = true; });

    /* The working colour, read off the palette the same way every other campus colour is. In the
       default theme it is a deep cobalt; a palette that names a different working colour gets that
       one, because the point is the change, not one particular hue. */
    const work = new T.Color(ctx.workColor || paint('--city3d-work'));
    const workDeep = work.clone().lerp(new T.Color(0, 0, 0), 0.18);   // windows sit a shade below the trim

    /* The name pin fills with the working colour, so its text has to be chosen from that colour's
       brightness rather than fixed. A palette is free to name a pale working colour, and white on
       pale is unreadable. This is the same relative-luminance sum the contrast standard uses. */
    const channel = v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const srgb = work.clone().convertLinearToSRGB();
    const brightness = 0.2126 * channel(srgb.r) + 0.7152 * channel(srgb.g) + 0.0722 * channel(srgb.b);
    host.style.setProperty('--city-work-ink', brightness > 0.24 ? '#14120f' : '#ffffff');

    /* Each workstation's own materials, with the colours they were built in, so a desk can be turned
       back to amber as exactly as it was turned blue. */
    const skins = agents.map(a => {
      const s = a.skin;
      if (!s || !s.lit || !s.glass) return null;
      return {
        agent: a,
        lit: s.lit, glass: s.glass,
        litColour: s.lit.color.clone(), litGlow: s.lit.emissive.clone(), litLevel: s.lit.emissiveIntensity,
        glassColour: s.glass.color.clone(), glassGlow: s.glass.emissive.clone(), glassLevel: s.glass.emissiveIntensity,
        mix: 0                                                  // 0 amber, 1 the working colour
      };
    }).filter(Boolean);

    /* Busy means: the crew figures say this agent is working, or it is named on a running mission,
       or the toolbar's own preview is showing it as busy. The preview writes the same class the
       real state does, so reading the pin covers both without duplicating the rule. */
    // Server working state is never modified by a visual preview.
    const isBusy = a => a.busyNow !== undefined ? a.busyNow : !!a.working;

    /* ---------------------------------------------------------------- crew arcs */

    const arcLayer = new T.Group();
    scene.add(arcLayer);
    let arcs = [], drawn = '';

    const deskTop = () => 2.9;

    const clearArcs = () => {
      arcs.forEach(arc => {
        arcLayer.remove(arc.group);
        arc.group.traverse(o => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        });
      });
      arcs = [];
    };

    /* One arc per neighbouring pair, walking the crew in a circle rather than joining every agent
       to every other. A crew of five drawn as a complete graph is ten arcs and reads as a scribble;
       walked as a ring it is five, and the shape itself says "these belong together". */
    const pairsFor = members => {
      if (members.length < 2) return [];
      if (members.length === 2) return [[members[0], members[1]]];
      const cx = members.reduce((t, a) => t + a.x, 0) / members.length;
      const cz = members.reduce((t, a) => t + a.z, 0) / members.length;
      const round = [...members].sort((p, q) => Math.atan2(p.z - cz, p.x - cx) - Math.atan2(q.z - cz, q.x - cx));
      return round.map((a, i) => [a, round[(i + 1) % round.length]]);
    };

    function buildArcs() {
      const want = (S.offline ? allCrews().filter(c => c.id === 'preview') : allCrews())
        .map(c => ({ crew: c, members: c.codes.map(x => agents.find(a => code(a) === x)).filter(Boolean) }))
        .filter(x => x.members.length > 1);
      const signature = want.map(x => x.crew.id + ':' + x.members.map(code).sort().join('-')).sort().join('|');
      if (signature === drawn) return;
      drawn = signature;
      clearArcs();

      want.forEach(({ crew, members }) => {
        pairsFor(members).forEach(([a, b]) => {
          const ay = deskTop(a), by = deskTop(b);
          const span = Math.hypot(b.x - a.x, b.z - a.z);
          /* The arc lifts clear of whatever stands between the two desks, and a longer hop lifts
             higher, so a link across the campus still reads as one line rather than a roofline. */
          const peak = Math.max(ay, by) + 0.6 + Math.min(2, span * 0.04);
          const path = new T.CatmullRomCurve3([
            new T.Vector3(a.x, ay, a.z),
            new T.Vector3((a.x + b.x) / 2, peak, (a.z + b.z) / 2),
            new T.Vector3(b.x, by, b.z)
          ]);
          const group = new T.Group();
          const line = new T.Mesh(
            new T.TubeGeometry(path, 32, 0.035, 5, false),
            new T.MeshBasicMaterial({ color: work, transparent: true, opacity: 0.52, depthWrite: false })
          );
          group.add(line);
          /* A brighter bead runs the arc from one desk to the other. It is the part that says the
             two are talking now, rather than merely being on the same list. */
          const bead = new T.Mesh(
            new T.SphereGeometry(0.12, 12, 8),
            new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false })
          );
          const halo = new T.Mesh(
            new T.SphereGeometry(0.26, 12, 8),
            new T.MeshBasicMaterial({ color: work, transparent: true, opacity: 0.42, depthWrite: false })
          );
          bead.add(halo);
          group.add(bead);
          arcLayer.add(group);
          arcs.push({ group, line, bead, path, crew, offset: Math.random() });
        });
      });
    }

    /* ---------------------------------------------------------------- the loop */

    const ease = (from, to, step) => from + (to - from) * step;
    const DIM = new T.Color(0, 0, 0);
    const cross = (out, from, to, m) => {
      if (m < 0.5) out.copy(from).lerp(DIM, m * 2 * 0.62);
      else out.copy(to).lerp(DIM, (1 - m) * 2 * 0.62);
    };

    let last = performance.now();
    const tick = now => {
      if (!alive()) return;                            // the page left; every loop here ends with it
      const dt = Math.min(120, now - last); last = now;
      const phase = ((now % BEAT_MS) / BEAT_MS);
      const breath = 0.5 - 0.5 * Math.cos(phase * Math.PI * 2);  // 0 to 1 and back, no corner at the seam

      // Keep server activity, mission membership and visual preview independent.
      const crewed = onMission();
      agents.forEach(a => {
        a.missionWorking = !S.offline && crewed.has(code(a));
        a.busyNow = !!a.working || a.missionWorking || !!a.previewWorking;
        a.label?.classList.toggle('is-busy',a.busyNow);
      });

      skins.forEach(sk => {
        const target = sk.agent.busyNow ? 1 : 0;
        if (sk.mix !== target) {
          const step = Math.min(1, dt / FADE_MS);
          sk.mix = Math.abs(target - sk.mix) < 0.01 ? target : ease(sk.mix, target, step);
        }
        const m = sk.mix;
        if (m <= 0) {
          sk.lit.color.copy(sk.litColour); sk.lit.emissive.copy(sk.litGlow); sk.lit.emissiveIntensity = sk.litLevel;
          sk.glass.color.copy(sk.glassColour); sk.glass.emissive.copy(sk.glassGlow); sk.glass.emissiveIntensity = sk.glassLevel;
          return;
        }
        /* Mixing amber straight into blue passes through pink at the halfway mark. Going by way
           of a dimmed version of each colour reads as the lights changing over instead. */
        cross(sk.lit.color, sk.litColour, work, m);
        cross(sk.lit.emissive, sk.litGlow, work, m);
        cross(sk.glass.color, sk.glassColour, workDeep, m);
        cross(sk.glass.emissive, sk.glassGlow, work, m);
        /* Once it is blue it also breathes, so a still photograph and a moving city both say the
           same thing. Reduced motion keeps the colour and drops the breathing. */
        const lift = still ? 0.22 : 0.22 * breath;
        sk.lit.emissiveIntensity = sk.litLevel + (0.3 + lift) * m;
        sk.glass.emissiveIntensity = sk.glassLevel + (0.18 + lift * 0.6) * m;
      });

      extraCrews = extraCrews.filter(c => c.id !== 'preview');
      const previewCodes = agents.filter(a => a.previewWorking).map(code);
      if (previewCodes.length > 1) extraCrews.push({id:'preview',name:'Test pulse',codes:previewCodes});
      buildArcs();
      arcs.forEach(arc => {
        arc.line.material.opacity = still ? 0.56 : 0.44 + 0.22 * breath;
        const t = still ? 0.5 : (phase + arc.offset) % 1;
        arc.path.getPoint(t, arc.bead.position);
        arc.bead.material.opacity = still ? 0.9 : 0.55 + 0.45 * Math.sin(Math.PI * t);
      });

      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    /* Missions are polled here rather than by the shared shim, because only this page needs them
       and the poll should stop when the page does. */
    pollMissions();
    const poll = setInterval(() => {
      if (!alive()) { clearInterval(poll); return; }
      if (!document.hidden) pollMissions();
    }, POLL_MS);

    window.__olvCityDrop.push(() => { clearInterval(poll); extraCrews = extraCrews.filter(c => c.id !== 'preview'); });

    window.__cityMood = {
      /* test hooks, in the same spirit as the ones in scripts/hands.js: a harness can stand a crew
         up without a real mission running, and mark an agent busy without a real turn in flight */
      pretend: list => {
        pretending = !!(list && list.length);
        missionCrews = list || [];
        if (!pretending) pollMissions();
      },
      mark: (codeWanted, on) => {
        /* Holds one agent busy for a harness, as a crew of one. It has to be held rather than
           assigned, because the crew figures rewrite a.working every few seconds. A crew of one
           draws no arcs, so this marks without connecting anything. */
        extraCrews = extraCrews.filter(c => c.id !== 'held:' + codeWanted);
        if (on !== false) extraCrews = extraCrews.concat([{ id: 'held:' + codeWanted, name: 'held', codes: [codeWanted] }]);
      },
      colours: () => skins.map(sk => ({
        code: code(sk.agent), mix: Number(sk.mix.toFixed(2)),
        lit: '#' + sk.lit.color.getHexString(), glass: '#' + sk.glass.color.getHexString()
      })),
      crews: () => allCrews(),
      busy: () => agents.filter(isBusy).map(code),
      state: () => ({
        busy: agents.filter(isBusy).map(code),
        mixed: skins.filter(s => s.mix > 0.5).map(s => code(s.agent)),
        crews: allCrews().map(c => ({ id: c.id, codes: c.codes })),
        arcs: arcs.length,
        work: '#' + work.getHexString()
      })
    };
  });
})();

if (window.NX.currentPage() === 'city3d') requestAnimationFrame(() => window.__cityBind());
