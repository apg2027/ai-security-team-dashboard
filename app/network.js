/* ---------- Network cutaway backdrop ----------------------------------------------------
   Replaces the skyline in #city with a side-on cross-section of the internet: data centre
   campus (one hall per agent) -> internet exchange -> backbone fibre -> street cabinets,
   a cell tower and a satellite dish -> homes. The ground is cut open so the cables show.

   It is driven by the crew, not decoration only:
     - an agent thinking (dashboard chat in flight, or a running task) lights its hall:
       racks blink faster, the roof turns gold, its cooling fans spin up, the tower steams;
     - a new exchange sends a cyan request pulse from YOUR home to that hall and a gold
       reply back. Telegram agents go over the cell tower, dashboard ones over fibre;
     - everything else is a quiet trickle of background traffic so the city never looks dead.

   Performance: one canvas. Buildings, ground and cables are painted once to an offscreen
   layer and rebuilt only on resize, theme or crew change. Each frame blits that and draws
   the moving parts (LEDs, fans, pulses) with pre-rendered glow sprites, no shadowBlur.
   Motion settings are honoured per key, and with everything off it draws one still frame
   and stops its loop entirely. */
(function netScene() {
  "use strict";
  const host = document.getElementById("city");
  if (!host || host.dataset.scene !== "network") return;

  const canvas = document.createElement("canvas");
  canvas.className = "net-canvas";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");

  const reduceMQ = window.matchMedia ? matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
  const STILL = /[?&]nosse\b/.test(location.search);
  const off = (k) => STILL || reduceMQ.matches || (window.motionOff ? window.motionOff(k) : false);
  const hidden = () => !document.documentElement.classList.contains("immersive") || !!(window.__MOTION__ && window.__MOTION__.no && window.__MOTION__.no.scene);
  const anyMotion = () => !(off("lights") && off("windows") && off("turbines") && off("citydrift"));

  // ---------- small helpers ----------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  function rng(seed) {   // mulberry32: same city on every load
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const probe = document.createElement("span");
  probe.style.display = "none";
  document.documentElement.appendChild(probe);
  function rgbOf(css, fallback) {
    probe.style.color = "";
    probe.style.color = css;
    const s = probe.style.color ? getComputedStyle(probe).color : "";
    let m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
    if (m) return [+m[1], +m[2], +m[3]];
    m = s.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
    if (m) return [m[1] * 255, m[2] * 255, m[3] * 255].map(Math.round);
    return fallback;
  }
  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const mixC = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

  // ---------- palette (follows the theme, re-read when it changes) ----------
  let P = null;
  function palette() {
    const root = document.documentElement;
    const cs = getComputedStyle(root);
    const light = root.getAttribute("data-resolved-mode") === "light";
    const hud = rgbOf(cs.getPropertyValue("--hud").trim() || "#72D7FF", [114, 215, 255]);
    const gold = rgbOf(cs.getPropertyValue("--hud-amber").trim() || "#D5B37B", [213, 179, 123]);
    const font = (cs.getPropertyValue("--font-mono").trim() || "Montserrat, ui-sans-serif, system-ui, sans-serif");
    if (!light) {
      return {
        light, hud, gold, font, blend: "lighter",
        line: hud, ink: hud, goldInk: gold,
        far: "rgba(9,20,38,0.62)", farEdge: rgba(hud, 0.16),
        front: "rgb(6,12,24)", side: "rgb(3,7,15)", roof: "rgb(10,20,36)",
        edge: rgba(hud, 0.5), facade: rgba(hud, 0.07),
        rackBg: "rgb(2,5,11)", rackLine: rgba(hud, 0.12),
        soilTop: "rgba(4,10,20,0.97)", soilBot: "rgba(1,3,8,1)", strata: rgba(hud, 0.05),
        duct: "rgba(10,22,40,0.95)", ductEdge: rgba(hud, 0.22), core: rgba(hud, 0.3),
        ground: rgba(hud, 0.42), house: "rgb(8,15,28)", houseRoof: "rgb(13,24,42)",
        winOff: rgba(hud, 0.07), warm: [255, 206, 140], screen: hud,
        seaTop: rgba(mixC(hud, [0, 30, 60], 0.6), 0.32), seaBot: "rgba(2,8,18,0.9)",
        label: rgba(hud, 0.62), caption: rgba(hud, 0.3),
        glowHorizon: rgba(hud, 0.16), glowGold: rgba(gold, 0.08),
        star: hud, steam: [190, 230, 255], cloud: [120, 170, 210],
      };
    }
    const ink = mixC(hud, [27, 48, 71], 0.52);
    const goldInk = mixC(gold, [90, 60, 20], 0.35);
    return {
      light, hud, gold, font, blend: "source-over",
      line: ink, ink, goldInk,
      far: "rgba(196,212,226,0.7)", farEdge: rgba(ink, 0.12),
      front: "rgb(233,240,246)", side: "rgb(210,222,233)", roof: "rgb(220,230,239)",
      edge: rgba(ink, 0.45), facade: rgba(ink, 0.08),
      rackBg: "rgb(24,38,56)", rackLine: rgba(hud, 0.18),
      soilTop: "rgba(214,225,235,0.98)", soilBot: "rgba(190,205,219,1)", strata: rgba(ink, 0.07),
      duct: "rgba(236,242,247,1)", ductEdge: rgba(ink, 0.3), core: rgba(ink, 0.35),
      ground: rgba(ink, 0.45), house: "rgb(240,245,249)", houseRoof: "rgb(198,212,225)",
      winOff: rgba(ink, 0.1), warm: [214, 150, 60], screen: ink,
      seaTop: "rgba(150,190,215,0.55)", seaBot: "rgba(120,160,190,0.75)",
      label: rgba(ink, 0.8), caption: rgba(ink, 0.45),
      glowHorizon: rgba(hud, 0.12), glowGold: rgba(gold, 0.08),
      star: ink, steam: [255, 255, 255], cloud: [255, 255, 255],
    };
  }

  // Pre-rendered soft glow sprite per colour, so no frame ever uses shadowBlur.
  const spriteCache = new Map();
  function sprite(c, hard) {
    const key = c.join(",") + (hard ? "h" : "");
    let s = spriteCache.get(key);
    if (s) return s;
    s = document.createElement("canvas");
    s.width = s.height = 64;
    const g = s.getContext("2d");
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, rgba(mixC(c, [255, 255, 255], 0.55), 1));
    grd.addColorStop(hard ? 0.12 : 0.08, rgba(c, 0.95));
    grd.addColorStop(hard ? 0.3 : 0.25, rgba(c, 0.35));
    grd.addColorStop(1, rgba(c, 0));
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    spriteCache.set(key, s);
    return s;
  }
  function glow(c, x, y, r, a) {
    if (a <= 0.003) return;
    ctx.globalAlpha = Math.min(1, a);
    ctx.drawImage(sprite(c), x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 1;
  }

  // ---------- crew + scene state ----------
  const DEFAULT_CREW = [
    { key: "default", name: "Atlas" }, { key: "dev", name: "Dev" },
    { key: "research", name: "Research" }, { key: "assistant", name: "Assistant" },
  ];
  let crew = DEFAULT_CREW.map((c) => ({ ...c }));
  const agentInfo = {};        // key -> { heat, target, channel, messages, lastChat }
  const chatSeen = {};         // key -> last CHAT_BUSY value seen
  let seededMessages = false;

  let W = 0, H = 0, DPR = 1;
  let L = null;                // layout
  let staticLayer = null;
  const pulses = [];
  const puffs = [];
  let lastT = 0, clock = 0, trickleIn = 0.6, steamIn = 0, ringPhase = 0, satPhase = 0.18;

  // ---------- layout ----------
  function build() {
    const r = host.getBoundingClientRect();
    W = Math.max(320, Math.round(r.width));
    H = Math.max(300, Math.round(r.height));
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    P = palette();

    const R = rng(7);
    const narrow = W < 760;
    const medium = !narrow && W < 1100;
    const k = clamp(H / 620, 0.8, 1.1) * (narrow ? 0.8 : 1);   // building height scale
    L = { k };
    const G = H - clamp(Math.round(H * 0.2), 84, 118);   // ground line
    const trunkY = G + clamp(Math.round((H - G) * 0.36), 28, 40);
    const accessY = G + 13;
    const seaW = narrow ? 0 : clamp(Math.round(W * 0.055), 56, 120);

    const dcX0 = seaW + (narrow ? 10 : 34);
    const dcX1 = Math.round(W * (narrow ? 0.46 : medium ? 0.38 : 0.34));
    const ixX = Math.round(W * (narrow ? 0.5 : medium ? 0.45 : 0.405));
    const midX0 = ixX + 52, midX1 = Math.round(W * 0.56);
    const homeX0 = narrow ? Math.round(W * 0.73) : Math.round(W * 0.585);
    const homeX1 = W - (narrow ? 10 : 26);

    // --- halls: one per agent, in up to three rows that fill as the crew grows ---
    // Each row holds as many as fit at a readable width. Past what the campus can hold
    // (12 at most, fewer on small screens) the last slot becomes an annex labelled "+N",
    // which lights up if any of the agents it stands for is thinking.
    const towerW = narrow || medium ? 0 : 58;                      // cooling tower at the left of the campus
    const campusX0 = dcX0 + towerW + (towerW ? 14 : 0);
    const avail = dcX1 - campusX0;
    const perRowCap = clamp(Math.floor(avail / 64), 1, 6);
    const maxRows = narrow || medium ? 2 : 3;
    const cap = Math.min(12, perRowCap * maxRows);
    const all = crew.length ? crew : [{ key: "", name: "" }];
    const shown = all.slice(0, all.length > cap ? cap - 1 : cap);
    const overflow = all.length > cap ? all.slice(cap - 1) : [];
    const items = shown.map((c) => ({ agent: c }));
    if (overflow.length) items.push({ agent: { key: "", name: "+" + overflow.length + " more" }, more: overflow.map((c) => c.key) });
    const rows = clamp(Math.ceil(items.length / 4), 1, maxRows);
    const per = Math.min(perRowCap, Math.ceil(items.length / rows));
    const halls = [];
    const rowSpec = [
      { hMin: 86, hVar: 24, wf: 1, inset: 14 },     // front
      { hMin: 128, hVar: 26, wf: 0.8, inset: 0 },   // back
      { hMin: 166, hVar: 24, wf: 0.66, inset: 0 },  // rear
    ];
    for (let r = 0; r < rows; r++) {
      const rowItems = items.slice(r * per, (r + 1) * per);
      if (!rowItems.length) break;
      const sp = rowSpec[r];
      const slot = avail / rowItems.length;
      rowItems.forEach((it, i) => {
        const w = Math.round(r === 0 ? slot - sp.inset : Math.min(slot - 14, (avail / per) * sp.wf));
        const h = Math.round((sp.hMin + R() * sp.hVar) * k);
        // back rows sit centred in their slot and nudged right, so they read as further away
        const x = r === 0 ? Math.round(campusX0 + i * slot) : Math.round(campusX0 + i * slot + (slot - w) / 2 + 4 + r * 3);
        const hall = makeHall(it.agent, x, G, w, h, r > 0);
        hall.row = r;
        if (it.more) hall.more = it.more;
        halls.push(hall);
      });
    }

    // --- internet exchange ---
    const ix = { x: ixX, w: narrow ? 54 : 76, h: Math.round(166 * k) };
    ix.x0 = ix.x - ix.w / 2;
    ix.top = G - ix.h;
    ix.coreY = G - Math.round(ix.h * 0.42);
    ix.nodes = [];
    for (let r2 = 0; r2 < 4; r2++) for (let c = 0; c < 3; c++) {
      ix.nodes.push({ x: ix.x - 14 + c * 14, y: ix.coreY - 18 + r2 * 12, ph: R() * 6.28 });
    }
    ix.flash = 0;

    // --- middle: office towers, satellite dish, cell tower ---
    const offices = [];
    if (!narrow) {
      let x = midX0;
      while (x < midX1 - 30) {
        const w = 28 + Math.round(R() * 22), h = Math.round((96 + R() * 84) * k);
        offices.push(makeOffice(x, G, w, h, R));
        x += w + 10 + Math.round(R() * 12);
      }
    }
    const dish = narrow ? null : { x: Math.round(lerp(midX0, midX1, 0.35)), y: G - 34, r: 12 };
    const tower = { x: narrow ? Math.round(W * 0.66) : Math.round(lerp(midX1, homeX0, 0.5)), h: Math.round(184 * k) };
    tower.top = G - tower.h;

    // --- homes ---
    const homes = [];
    const cabinets = [];
    const lamps = [];
    {
      let x = homeX0 + 6;
      let hi = 0;
      while (x < homeX1 - 30) {
        const flats = !narrow && (hi === 3 || hi === 9);
        const w = flats ? 64 + Math.round(R() * 12) : Math.round((32 + R() * 16) * Math.min(k, 1.15));
        if (x + w > homeX1) break;
        homes.push(flats ? makeFlats(x, G, w, Math.round((104 + R() * 34) * k), R) : makeHouse(x, G, w, R, k));
        x += w + 8 + Math.round(R() * 10);
        hi++;
      }
      // street cabinets every ~4 homes, lamps between houses
      for (let i = 0; i < homes.length; i += 4) {
        const a = homes[i], b = homes[Math.min(homes.length - 1, i + 3)];
        const cx = Math.round((a.x + b.x + b.w) / 2);
        cabinets.push({ x: cx, y: G });
        for (let j = i; j <= Math.min(homes.length - 1, i + 3); j++) homes[j].cab = cabinets.length - 1;
      }
      for (let i = 1; i < homes.length; i += 2) lamps.push({ x: Math.round(homes[i].x - 5), y: G });
    }
    // Your home: a house near the middle of the street, both fibre and tower can reach it.
    const houseIdx = homes.map((h, i) => (h.kind === "house" ? i : -1)).filter((i) => i >= 0);
    const you = homes[houseIdx[Math.floor(houseIdx.length * 0.45)] ?? 0];
    if (you) you.you = true;

    // --- sky ---
    const stars = [];
    for (let i = 0; i < (narrow ? 26 : 56); i++) {
      stars.push({ x: R() * W, y: 150 + R() * Math.max(40, G - 330), r: 0.5 + R() * 1.1, ph: R() * 6.28, sp: 0.6 + R() * 1.6, gold: R() < 0.12 });
    }
    const clouds = [];
    for (let i = 0; i < 4; i++) clouds.push({ x: R() * W, y: G - 210 - R() * 90, w: 160 + R() * 220, h: 18 + R() * 14, sp: 4 + R() * 6, a: 0.5 + R() * 0.5 });
    const cars = [];
    for (let i = 0; i < (narrow ? 2 : 4); i++) cars.push({ x: lerp(ixX, W, R()), dir: i % 2 ? -1 : 1, sp: 26 + R() * 22, lane: i % 2 });

    // far skyline for depth
    const far = [];
    {
      let x = -10;
      while (x < W + 10) {
        const w = 14 + R() * 26, h = (40 + R() * 130) * k;
        far.push({ x, w, h, lit: [] });
        const lit = far[far.length - 1].lit;
        for (let j = 0; j < 3 + R() * 5; j++) lit.push({ x: 3 + R() * (w - 6), y: 8 + R() * (h - 14) });
        x += w + 2 + R() * 8;
      }
    }

    const coolH = Math.round(96 * k);
    const cool = towerW ? { x: dcX0 + towerW / 2, w: towerW, h: coolH, top: G - coolH } : null;
    const landing = seaW ? { x: seaW + 8, y: G } : null;

    L = { k, narrow, G, trunkY, accessY, seaW, dcX0, dcX1, ixX, homeX0, homeX1, halls, ix, offices, dish, tower, homes, cabinets, lamps, you, stars, clouds, cars, far, cool, landing };
    for (const h of halls) h.drop = { x: h.x + Math.round(h.w * 0.5), y: G };
    paintStatic();
  }

  function makeHall(agent, x, G, w, h, back) {
    const top = G - h;
    const rack = { x: x + 8, y: top + 16, w: w - 16, h: Math.round(h * (back ? 0.32 : 0.46)) };
    const leds = [];
    const R = rng(x * 31 + h);
    const cols = Math.max(3, Math.floor(rack.w / 9));
    const rows = Math.max(2, Math.floor(rack.h / 6));
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        if (R() < 0.82) leds.push({ x: rack.x + 4 + c * ((rack.w - 8) / Math.max(1, cols - 1)), y: rack.y + 4 + r * ((rack.h - 8) / Math.max(1, rows - 1)), ph: R() * 6.28, sp: 0.6 + R() * 2.4, gold: R() < 0.1 });
      }
    }
    const fans = [];
    const nf = Math.max(1, Math.floor(w / 26));
    for (let i = 0; i < nf; i++) fans.push({ x: x + (w / nf) * (i + 0.5), y: top - 4, r: back ? 4 : 5.5, a: R() * 6.28 });
    return { key: agent ? agent.key : "", name: agent ? String(agent.name || agent.key) : "", x, w, h, top, back, rack, leds, fans, d: back ? 6 : 10 };
  }
  function makeOffice(x, G, w, h, R) {
    const wins = [];
    for (let yy = G - h + 8; yy < G - 8; yy += 7) for (let xx = x + 4; xx < x + w - 4; xx += 5) if (R() < 0.2) wins.push({ x: xx, y: yy, warm: R() < 0.3 });
    return { x, w, h, top: G - h, wins, antenna: R() < 0.6 ? 12 + R() * 16 : 0, ph: R() * 6 };
  }
  function makeHouse(x, G, w, R, k) {
    k = Math.min(k || 1, 1.2);
    const h = Math.round((28 + R() * 12) * k), roof = Math.round((14 + R() * 6) * k);
    const wins = [];
    const nw = w > 40 ? 2 : 1;
    for (let i = 0; i < nw; i++) wins.push({ x: x + (w / (nw + 1)) * (i + 1) - 3.5, y: G - h + 7, w: 7, h: 8, screen: R() < 0.45, ph: R() * 6.28 });
    return { kind: "house", x, w, h, roof, top: G - h - roof, wins, wifiY: G - h - roof - 6, flash: 0, wifi: 0 };
  }
  function makeFlats(x, G, w, h, R) {
    const wins = [];
    for (let yy = G - h + 8; yy < G - 10; yy += 11) for (let xx = x + 6; xx < x + w - 8; xx += 10) wins.push({ x: xx, y: yy, w: 5, h: 6, screen: R() < 0.4, on: R() < 0.6, ph: R() * 6.28 });
    return { kind: "flats", x, w, h, roof: 0, top: G - h, wins, wifiY: G - h - 6, flash: 0, wifi: 0 };
  }

  // ---------- static layer: everything that does not move ----------
  function paintStatic() {
    staticLayer = staticLayer || document.createElement("canvas");
    staticLayer.width = canvas.width;
    staticLayer.height = canvas.height;
    const g = staticLayer.getContext("2d");
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.clearRect(0, 0, W, H);
    const { G, trunkY, accessY } = L;

    // horizon glow
    // Glows are squashed ellipses that reach zero well inside the canvas, so no edge shows.
    const softGlow = (cx, rx, ry, col) => {
      g.save(); g.translate(cx, G); g.scale(1, ry / rx);
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
      gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(-rx, -rx, rx * 2, rx);
      g.restore();
    };
    softGlow(W * 0.45, W * 0.6, Math.min(G - 10, 300), P.glowHorizon);
    softGlow(L.dcX0 + (L.dcX1 - L.dcX0) / 2, W * 0.25, Math.min(G - 10, 200), P.glowGold);
    let grd;

    // far skyline
    for (const f of L.far) {
      g.fillStyle = P.far; g.fillRect(f.x, G - f.h, f.w, f.h);
      g.fillStyle = P.farEdge; g.fillRect(f.x, G - f.h, f.w, 1);
      g.fillStyle = rgba(P.hud, P.light ? 0.18 : 0.22);
      for (const w of f.lit) g.fillRect(f.x + w.x, G - f.h + w.y, 1.4, 2);
    }

    // back-row halls first, then cooling tower, then front row
    for (const h of L.halls) if (h.row === 2) hall(g, h);
    for (const h of L.halls) if (h.row === 1) hall(g, h);
    if (L.cool) coolingTower(g, L.cool, G);
    for (const h of L.halls) if (h.row === 0) hall(g, h);
    // roof tags last, so a nearer building never covers the name of one behind it
    for (const h of L.halls) if (h.row > 0) roofTag(g, h);

    // offices
    for (const o of L.offices) {
      box(g, o.x, o.top, o.w, o.h, 7, P.front, P.side, P.edge);
      for (const w of o.wins) { g.fillStyle = w.warm ? rgba(P.warm, P.light ? 0.5 : 0.55) : rgba(P.hud, P.light ? 0.35 : 0.4); g.fillRect(w.x, w.y, 1.6, 2.6); }
      if (o.antenna) { g.strokeStyle = P.edge; g.lineWidth = 0.7; g.beginPath(); g.moveTo(o.x + o.w / 2, o.top); g.lineTo(o.x + o.w / 2, o.top - o.antenna); g.stroke(); }
    }

    // internet exchange
    const ix = L.ix;
    box(g, ix.x0, ix.top, ix.w, ix.h, 12, P.front, P.side, P.edge);
    g.fillStyle = P.rackBg; roundRect(g, ix.x - 22, ix.coreY - 26, 44, 50, 4); g.fill();
    g.strokeStyle = rgba(P.hud, 0.28); g.lineWidth = 0.6;
    g.beginPath();
    for (const a of ix.nodes) for (const b of ix.nodes) if (b !== a && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) <= 15) { g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
    g.stroke();
    for (let yy = ix.top + 8; yy < ix.coreY - 32; yy += 6) { g.fillStyle = P.facade; g.fillRect(ix.x0 + 5, yy, ix.w - 10, 1); }
    g.strokeStyle = P.edge; g.lineWidth = 0.7;
    g.beginPath(); g.moveTo(ix.x - 10, ix.top); g.lineTo(ix.x - 10, ix.top - 16); g.moveTo(ix.x + 12, ix.top); g.lineTo(ix.x + 12, ix.top - 24); g.stroke();
    label(g, "EXCHANGE", ix.x, G - 9, P.label, 8, "center");

    // satellite dish on a small building
    if (L.dish) {
      const d = L.dish;
      box(g, d.x - 16, d.y + 8, 32, G - d.y - 8, 6, P.front, P.side, P.edge);
      g.strokeStyle = P.edge; g.lineWidth = 1.1;
      g.beginPath(); g.moveTo(d.x, d.y + 8); g.lineTo(d.x, d.y + 1); g.stroke();
      g.fillStyle = P.roof;
      g.beginPath(); g.ellipse(d.x, d.y, d.r, d.r * 0.42, -0.55, Math.PI, 0); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(d.x, d.y - 1); g.lineTo(d.x - 5, d.y - 9); g.stroke();
    }

    // cell tower: lattice mast with antenna panels
    {
      const t = L.tower;
      g.strokeStyle = rgba(P.line, P.light ? 0.55 : 0.6); g.lineWidth = 0.8;
      const bw = 14;
      g.beginPath();
      g.moveTo(t.x - bw / 2, G); g.lineTo(t.x - 2, t.top + 10); g.lineTo(t.x + 2, t.top + 10); g.lineTo(t.x + bw / 2, G);
      for (let y = G; y > t.top + 16; y -= 14) {
        const f1 = (G - y) / (G - t.top - 10), f2 = (G - (y - 14)) / (G - t.top - 10);
        const w1 = lerp(bw / 2, 2, f1), w2 = lerp(bw / 2, 2, Math.min(1, f2));
        g.moveTo(t.x - w1, y); g.lineTo(t.x + w2, y - 14); g.moveTo(t.x + w1, y); g.lineTo(t.x - w2, y - 14);
      }
      g.moveTo(t.x, t.top + 10); g.lineTo(t.x, t.top - 8);
      g.stroke();
      g.fillStyle = P.light ? rgba(P.ink, 0.6) : rgba(P.hud, 0.55);
      g.fillRect(t.x - 6, t.top + 4, 3, 9); g.fillRect(t.x + 3, t.top + 4, 3, 9); g.fillRect(t.x - 1.5, t.top - 2, 3, 8);
    }

    // homes, lamps, cabinets
    for (const h of L.homes) home(g, h);
    for (const l of L.lamps) {
      g.strokeStyle = rgba(P.line, 0.4); g.lineWidth = 0.8;
      g.beginPath(); g.moveTo(l.x, G); g.lineTo(l.x, G - 22); g.lineTo(l.x + 5, G - 23); g.stroke();
      grd = g.createRadialGradient(l.x + 5, G - 21, 0, l.x + 5, G - 21, 26);
      grd.addColorStop(0, rgba(P.warm, P.light ? 0.25 : 0.22)); grd.addColorStop(1, rgba(P.warm, 0));
      g.fillStyle = grd; g.beginPath(); g.moveTo(l.x + 5, G - 22); g.lineTo(l.x - 10, G); g.lineTo(l.x + 20, G); g.closePath(); g.fill();
      g.fillStyle = rgba(P.warm, 0.9); g.fillRect(l.x + 3.5, G - 23.5, 3, 1.6);
    }
    for (const c of L.cabinets) {
      g.fillStyle = P.front; g.strokeStyle = P.edge; g.lineWidth = 0.7;
      roundRect(g, c.x - 4, G - 11, 8, 11, 1.5); g.fill(); g.stroke();
      g.fillStyle = rgba(P.hud, 0.6); g.fillRect(c.x - 1, G - 8, 2, 1.4);
    }
    if (L.you) {
      const y = L.you;
      label(g, "YOU", y.x + y.w / 2, y.top - 12, rgba(P.goldInk, P.light ? 0.95 : 0.9), 8, "center");
    }

    // ---- the cutaway: sea on the left, soil, strata, ducts ----
    if (L.seaW) {
      grd = g.createLinearGradient(0, G, 0, H);
      grd.addColorStop(0, P.seaTop); grd.addColorStop(1, P.seaBot);
      g.fillStyle = grd;
      g.beginPath(); g.moveTo(0, G + 4); g.lineTo(L.seaW, G + 4); g.quadraticCurveTo(L.seaW + 14, G + 30, L.seaW + 26, H); g.lineTo(0, H); g.closePath(); g.fill();
    }
    grd = g.createLinearGradient(0, G, 0, H);
    grd.addColorStop(0, P.soilTop); grd.addColorStop(1, P.soilBot);
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(L.seaW, G); g.lineTo(W, G); g.lineTo(W, H); g.lineTo(L.seaW + 26, H);
    if (L.seaW) g.quadraticCurveTo(L.seaW + 14, G + 30, L.seaW, G + 4);
    g.closePath(); g.fill();
    // strata
    g.save();
    g.beginPath(); g.rect(L.seaW + 10, G + 2, W, H - G); g.clip();
    g.strokeStyle = P.strata; g.lineWidth = 1;
    const R = rng(91);
    for (let y = G + 22; y < H; y += 15) {
      g.setLineDash([6 + R() * 30, 4 + R() * 10]);
      g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= W; x += 80) g.lineTo(x, y + Math.sin(x * 0.01 + y) * 2); g.stroke();
    }
    g.setLineDash([]);
    g.restore();

    // ground line
    g.strokeStyle = P.ground; g.lineWidth = 1;
    g.beginPath(); g.moveTo(L.seaW, G + 0.5); g.lineTo(W, G + 0.5); g.stroke();

    // backbone duct
    const x0 = L.landing ? L.landing.x : 0;
    duct(g, x0, trunkY, W, 7);
    // second (protection) duct under it
    duct(g, x0 + 30, trunkY + 16, L.ixX + 40, 5);
    // drops from halls / exchange / dish / tower / cabinets into the trunk
    for (const h of L.halls) { if (!h.back) vline(g, h.drop.x, G, trunkY); else vline(g, h.drop.x, G, trunkY + 16); }
    vline(g, L.ixX - 6, G, trunkY); vline(g, L.ixX + 6, G, trunkY);
    if (L.dish) vline(g, L.dish.x, G, trunkY);
    vline(g, L.tower.x, G, trunkY);
    for (const c of L.cabinets) vline(g, c.x, G, trunkY);
    // access laterals from cabinets to each home
    g.strokeStyle = rgba(P.line, P.light ? 0.3 : 0.2); g.lineWidth = 0.8;
    g.beginPath();
    for (const h of L.homes) {
      const c = L.cabinets[h.cab];
      const hx = h.x + h.w / 2;
      g.moveTo(c.x, accessY); g.lineTo(hx, accessY); g.lineTo(hx, G);
    }
    g.stroke();
    // subsea cable + landing station
    if (L.landing) {
      const lx = L.landing.x;
      g.strokeStyle = P.core; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(-10, H - 18); g.quadraticCurveTo(lx * 0.6, H - 14, lx - 6, trunkY + 8); g.lineTo(lx, trunkY); g.stroke();
      box(g, lx - 10, G - 16, 20, 16, 5, P.front, P.side, P.edge);
      vline(g, lx, G, trunkY);
    }

    // zone captions, like a technical cutaway
    const cy = H - 12;
    const cap = (t, x) => label(g, t, x, cy, P.caption, 7, "left");
    if (W >= 1100) {
      if (L.landing) cap("SUBSEA", 10);
      cap("DATA CENTRE  ·  CREW", L.dcX0 + 46);
      cap("EXCHANGE", L.ixX - 26);
      cap("BACKBONE FIBRE", L.ixX + 70);
      cap("LAST MILE", L.homeX0 + 4);
    }
  }

  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }
  function label(g, text, x, y, color, size, align, spacing) {
    g.save();
    g.font = `600 ${size}px ${P.font}`;
    if ("letterSpacing" in g) g.letterSpacing = (spacing == null ? 1.6 : spacing) + "px";
    g.textAlign = align; g.textBaseline = "alphabetic";
    g.fillStyle = color;
    g.fillText(text, x, y);
    g.restore();
  }
  function box(g, x, y, w, h, d, front, side, edge) {
    g.fillStyle = side;
    g.beginPath(); g.moveTo(x + w, y); g.lineTo(x + w + d, y - d * 0.35); g.lineTo(x + w + d, y + h - d * 0.35); g.lineTo(x + w, y + h); g.closePath(); g.fill();
    g.fillStyle = P.roof;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w + d, y - d * 0.35); g.lineTo(x + d, y - d * 0.35); g.closePath(); g.fill();
    g.fillStyle = front; g.fillRect(x, y, w, h);
    g.strokeStyle = edge; g.lineWidth = 0.6;
    g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y); g.lineTo(x + w, y); g.lineTo(x + w + d, y - d * 0.35); g.moveTo(x + w, y); g.lineTo(x + w, y + h); g.stroke();
  }
  function hall(g, h) {
    box(g, h.x, h.top, h.w, h.h, h.d, P.front, P.side, P.edge);
    // louvres
    for (let y = h.rack.y + h.rack.h + 6; y < h.top + h.h - 14; y += 5) { g.fillStyle = P.facade; g.fillRect(h.x + 4, y, h.w - 8, 1); }
    // rack window
    g.fillStyle = P.rackBg; roundRect(g, h.rack.x, h.rack.y, h.rack.w, h.rack.h, 3); g.fill();
    g.strokeStyle = P.rackLine; g.lineWidth = 0.6;
    const cols = Math.max(3, Math.floor(h.rack.w / 9));
    g.beginPath();
    for (let c = 0; c <= cols; c++) { const x = h.rack.x + 2 + c * ((h.rack.w - 4) / cols); g.moveTo(x, h.rack.y + 2); g.lineTo(x, h.rack.y + h.rack.h - 2); }
    g.stroke();
    // roof fans' housings
    for (const f of h.fans) { g.strokeStyle = P.edge; g.lineWidth = 0.7; g.beginPath(); g.ellipse(f.x, f.y, f.r + 1.5, (f.r + 1.5) * 0.5, 0, 0, Math.PI * 2); g.stroke(); }
    // name plate
    if (h.name && !h.back) {
      const size = h.w < 80 ? 7 : 8;
      const room = h.w - 18;
      g.save(); g.font = `600 ${size}px ${P.font}`;
      let t = h.name.toUpperCase(), sp = 1.6;
      const fit = () => { if ("letterSpacing" in g) g.letterSpacing = sp + "px"; return g.measureText(t).width <= room; };
      while (!fit() && sp > 0.4) sp -= 0.3;              // tighten before cutting letters off
      while (t.length > 2 && !fit()) t = t.slice(0, -1);
      if (t !== h.name.toUpperCase()) t = t.slice(0, -1) + "…";
      g.restore();
      label(g, t, h.x + 14, h.top + h.h - 7, P.label, size, "left", sp);
      h.dot = { x: h.x + 8, y: h.top + h.h - 9.5 };
    }
  }
  // Name tag on the roof of a back-row building: a small pill above the fans, with the
  // status dot inside it. Pill background so it reads over whatever is behind.
  function roofTag(g, h) {
    if (!h.name) return;
    const size = 7;
    const maxW = Math.max(34, h.w + 16);
    g.save(); g.font = `600 ${size}px ${P.font}`;
    let t = h.name.toUpperCase(), sp = 1.4;
    const width = () => { if ("letterSpacing" in g) g.letterSpacing = sp + "px"; return g.measureText(t).width; };
    while (width() > maxW - 16 && sp > 0.4) sp -= 0.3;
    let cut = false;
    while (t.length > 2 && width() > maxW - 16) { t = t.slice(0, -1); cut = true; }
    if (cut) t = t.slice(0, -1) + "…";
    const tw = width();
    g.restore();
    const pw = tw + 16, ph = 12;
    const cx = h.x + h.w / 2 + h.d / 2;
    const px = Math.round(cx - pw / 2), py = Math.round(h.top - h.d * 0.35 - 9 - ph - 3);
    g.fillStyle = P.light ? "rgba(248,251,254,0.92)" : "rgba(5,10,20,0.88)";
    g.strokeStyle = h.more ? rgba(P.gold, 0.5) : P.edge; g.lineWidth = 0.7;
    roundRect(g, px, py, pw, ph, 6); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(cx, py + ph); g.lineTo(cx, py + ph + 4); g.stroke();   // tick down to the roof
    label(g, t, px + 11, py + 8.6, h.more ? rgba(P.goldInk, 0.9) : P.label, size, "left", sp);
    h.dot = { x: px + 6, y: py + ph / 2 };
  }
  function coolingTower(g, c, G) {
    const x = c.x, w = c.w, top = c.top;
    g.fillStyle = P.front; g.strokeStyle = P.edge; g.lineWidth = 0.7;
    g.beginPath();
    g.moveTo(x - w / 2, G);
    g.bezierCurveTo(x - w * 0.28, G - 30, x - w * 0.24, top + 20, x - w * 0.32, top);
    g.lineTo(x + w * 0.32, top);
    g.bezierCurveTo(x + w * 0.24, top + 20, x + w * 0.28, G - 30, x + w / 2, G);
    g.closePath(); g.fill(); g.stroke();
    for (let y = G - 10; y > top + 6; y -= 9) { g.fillStyle = P.facade; g.fillRect(x - w * 0.22, y, w * 0.44, 1); }
  }
  function home(g, h) {
    const G = L.G;
    if (h.kind === "house") {
      g.fillStyle = P.house; g.fillRect(h.x, G - h.h, h.w, h.h);
      g.fillStyle = P.houseRoof; g.strokeStyle = P.edge; g.lineWidth = 0.6;
      g.beginPath(); g.moveTo(h.x - 3, G - h.h); g.lineTo(h.x + h.w / 2, G - h.h - h.roof); g.lineTo(h.x + h.w + 3, G - h.h); g.closePath(); g.fill(); g.stroke();
      g.beginPath(); g.moveTo(h.x, G - h.h); g.lineTo(h.x, G); g.moveTo(h.x + h.w, G - h.h); g.lineTo(h.x + h.w, G); g.stroke();
      g.fillStyle = rgba(P.line, 0.25); g.fillRect(h.x + h.w - 9, G - 9, 5, 9);   // door
    } else {
      box(g, h.x, h.top, h.w, h.h, 7, P.house, P.side, P.edge);
    }
    for (const w of h.wins) { g.fillStyle = P.winOff; g.fillRect(w.x, w.y, w.w, w.h); }
  }
  function pylon(g, x, G, h) {
    g.beginPath();
    g.moveTo(x - 8, G); g.lineTo(x - 2, G - h); g.lineTo(x + 2, G - h); g.lineTo(x + 8, G);
    g.moveTo(x - 12, G - h + 4); g.lineTo(x + 12, G - h + 4);
    g.moveTo(x - 9, G - h + 14); g.lineTo(x + 9, G - h + 14);
    for (let y = G; y > G - h + 16; y -= 12) { g.moveTo(x - lerp(8, 2, (G - y) / h), y); g.lineTo(x + lerp(8, 2, (G - y + 12) / h), y - 12); }
    g.stroke();
  }
  function duct(g, x0, y, x1, th) {
    g.fillStyle = P.duct; g.strokeStyle = P.ductEdge; g.lineWidth = 0.7;
    roundRect(g, x0, y - th / 2, x1 - x0, th, th / 2); g.fill(); g.stroke();
    g.strokeStyle = P.core; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x0 + 3, y); g.lineTo(x1 - 3, y); g.stroke();
  }
  function vline(g, x, y0, y1) {
    g.strokeStyle = P.core; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x + 0.5, y0); g.lineTo(x + 0.5, y1); g.stroke();
  }

  // ---------- routes for pulses ----------
  function mkPath(pts) {
    const lens = [0];
    for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, lens, total: lens[lens.length - 1] };
  }
  function at(path, d) {
    const { pts, lens } = path;
    d = clamp(d, 0, path.total);
    let i = 1;
    while (i < lens.length - 1 && lens[i] < d) i++;
    const seg = lens[i] - lens[i - 1] || 1;
    const t = (d - lens[i - 1]) / seg;
    return [lerp(pts[i - 1][0], pts[i][0], t), lerp(pts[i - 1][1], pts[i][1], t)];
  }
  function curve(a, c, b, n) {
    const out = [];
    for (let i = 1; i <= n; i++) {
      const t = i / n, u = 1 - t;
      out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]);
    }
    return out;
  }
  // Hall -> exchange -> (fibre | tower | satellite | subsea) -> endpoint
  function route(hall, dest, via) {
    const { G, trunkY } = L;
    const marks = [];
    if (via === "subsea" && L.landing) {
      const pts = [[hall.drop.x, hall.rack.y + hall.rack.h / 2], [hall.drop.x, G], [hall.drop.x, trunkY],
        [L.landing.x, trunkY], [L.landing.x - 6, trunkY + 8], [L.landing.x * 0.45, H - 15], [-12, H - 18]];
      return { path: mkPath(pts), marks };
    }
    // back-row halls feed the protection duct, which joins the trunk at the exchange
    const ty = hall.back ? trunkY + 16 : trunkY;
    const pts = [[hall.drop.x, hall.rack.y + hall.rack.h / 2], [hall.drop.x, G], [hall.drop.x, ty]];
    if (ty !== trunkY) pts.push([L.ixX - 6, ty]);
    // through the exchange core
    pts.push([L.ixX - 6, trunkY]);
    marks.push(mkPath(pts).total + (trunkY - L.ix.coreY));   // distance at which it reaches the core
    pts.push([L.ixX - 6, L.ix.coreY], [L.ixX + 6, L.ix.coreY], [L.ixX + 6, trunkY]);
    if (via === "sat" && L.dish) {
      const s = satPos();
      pts.push([L.dish.x, trunkY], [L.dish.x, L.dish.y]);
      pts.push(...curve([L.dish.x, L.dish.y], [(L.dish.x + s[0]) / 2, Math.min(L.dish.y, s[1]) - 20], s, 10));
      return { path: mkPath(pts), marks };
    }
    const h = dest;
    const hx = h.x + h.w / 2;
    const win = h.wins[0];
    const wy = win ? win.y + win.h / 2 : G - 8;
    if (via === "tower") {
      const t = L.tower;
      pts.push([t.x, trunkY], [t.x, G], [t.x, t.top + 2]);
      pts.push(...curve([t.x, t.top + 2], [(t.x + hx) / 2, Math.min(t.top, h.top) - 40], [hx, h.wifiY], 16));
      pts.push([hx, wy]);
    } else {
      const c = L.cabinets[h.cab];
      pts.push([c.x, trunkY], [c.x, L.accessY], [hx, L.accessY], [hx, G], [hx, wy]);
    }
    return { path: mkPath(pts), marks };
  }
  function reversePath(p) {
    const pts = p.pts.slice().reverse();
    return mkPath(pts);
  }
  // Marks are distances from the start; going backwards, the core is entered from its other
  // side, 12px (the width of the crossing) earlier in the reversed distance.
  const reverseMarks = (path, marks) => marks.map((m) => path.total - m - 12).sort((a, b) => a - b);

  function spawn(opts) {
    if (pulses.length > 90) return null;
    const p = {
      path: opts.path, d: 0, speed: opts.speed || 260, col: opts.col, size: opts.size || 7,
      trail: opts.trail || 46, alpha: opts.alpha == null ? 1 : opts.alpha, onArrive: opts.onArrive,
      marks: (opts.marks || []).slice(), delay: opts.delay || 0,
    };
    pulses.push(p);
    return p;
  }
  function frontHalls() { return L.halls; }
  function hallFor(key) { return L.halls.find((h) => h.key === key) || L.halls.find((h) => h.more && h.more.includes(key)) || null; }

  // Background trickle: dim cyan packets on random routes, both directions.
  function trickle() {
    const halls = frontHalls();
    if (!halls.length || !L.homes.length) return;
    const h = halls[(Math.random() * halls.length) | 0];
    const roll = Math.random();
    let via = "fibre";
    if (roll < 0.18) via = "tower";
    else if (roll < 0.26 && L.dish && satVisible()) via = "sat";
    else if (roll < 0.36 && L.landing) via = "subsea";
    const dest = L.homes[(Math.random() * L.homes.length) | 0];
    const r = route(h, dest, via);
    const inbound = Math.random() < 0.45 && via !== "sat";
    const path = inbound ? reversePath(r.path) : r.path;
    const marks = inbound ? reverseMarks(path, r.marks) : r.marks;
    spawn({
      path, marks, col: P.hud, size: 4.5, trail: 30, alpha: P.light ? 0.55 : 0.5, speed: 190 + Math.random() * 120,
      onArrive: () => { if (!inbound && via !== "sat" && via !== "subsea") { dest.wifi = 1; } },
    });
  }

  // A real exchange: request from your home to the hall, then a gold reply back.
  function exchange(key, opts) {
    opts = opts || {};
    const h = hallFor(key);
    const you = L.you || L.homes[0];
    if (!h || !you) return;
    const info = agentInfo[key] || {};
    const via = info.channel === "telegram" ? "tower" : "fibre";
    const r = route(h, you, via);
    const reply = () => spawn({
      path: r.path, marks: r.marks, col: P.gold, size: 9, trail: 70, speed: 300,
      onArrive: () => { you.flash = 1; you.wifi = 1; },
    });
    if (opts.replyOnly) { reply(); return; }
    const back = reversePath(r.path);
    spawn({
      path: back, marks: reverseMarks(back, r.marks), col: P.hud, size: 8, trail: 60, speed: 320,
      onArrive: () => { h.hit = 1; if (!opts.requestOnly) setTimeout(reply, 700); },
    });
  }

  // ---------- satellite ----------
  function satPos() {
    const t = satPhase;
    const x = lerp(-0.08, 1.08, t) * W;
    const y = L.G - 250 + Math.pow((t - 0.5) * 2, 2) * 70;
    return [x, Math.max(160, y)];
  }
  function satVisible() { const [x] = satPos(); return L.dish && x > -10 && x < W + 10 && Math.abs(x - L.dish.x) < W * 0.4; }

  // ---------- crew wiring ----------
  function heatTarget(c) {
    const busy = (typeof CHAT_BUSY !== "undefined" && CHAT_BUSY[c.key]) || (c.mix && c.mix.running > 0);
    if (busy) return 1;
    if (c.state === "active") return 0.42;
    if (c.state === "standby") return 0.16;
    if (c.state === "stopped") return 0.02;
    return 0.07;
  }
  function onState(d) {
    if (!d || !Array.isArray(d.crew) || !d.crew.length) return;
    const next = d.crew.map((c) => ({ key: c.key, name: c.name || c.key }));
    const sig = (a) => a.map((c) => c.key + ":" + c.name).join("|");
    const rebuild = sig(next) !== sig(crew);
    crew = next;
    const now = Date.now();
    for (const c of d.crew) {
      const a = agentInfo[c.key] || (agentInfo[c.key] = { heat: 0.1, target: 0.1, messages: null, lastChat: 0 });
      a.channel = c.channel;
      a.raw = c;
      a.target = heatTarget(c);
      const m = c.messages || 0;
      if (seededMessages && a.messages != null && m > a.messages && now - a.lastChat > 25000 && L) exchange(c.key);
      a.messages = m;
    }
    seededMessages = true;
    if (rebuild) build();
    kick();
    if (!raf && L && !hidden()) draw(0);
  }
  function pollChat() {
    let changed = false;
    if (typeof CHAT_BUSY === "undefined" || !L) return changed;
    for (const c of crew) {
      const now = !!CHAT_BUSY[c.key];
      if (now !== !!chatSeen[c.key]) {
        chatSeen[c.key] = now;
        changed = true;
        const a = agentInfo[c.key] || (agentInfo[c.key] = { heat: 0.1, target: 0.1, messages: null, lastChat: 0 });
        a.lastChat = Date.now();
        a.target = now ? 1 : heatTarget(a.raw || c);
        if (now) exchange(c.key, { requestOnly: true });
        else exchange(c.key, { replyOnly: true });
      }
    }
    return changed;
  }

  // ---------- per-frame drawing ----------
  function draw(dt) {
    const t = clock;
    const mLights = !off("lights"), mWin = !off("windows"), mFans = !off("turbines"), mDrift = !off("citydrift");
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const G = L.G;

    // sky: stars, clouds, satellite
    for (const s of L.stars) {
      const a = mWin ? 0.25 + 0.6 * (0.5 + 0.5 * Math.sin(t * s.sp + s.ph)) : 0.55;
      ctx.fillStyle = rgba(s.gold ? P.gold : P.star, a * (P.light ? 0.45 : 0.85));
      ctx.fillRect(s.x, s.y, s.r, s.r);
    }
    for (const c of L.clouds) {
      if (mDrift) { c.x += c.sp * dt; if (c.x - c.w > W) c.x = -c.w; }
      const grd = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.w / 2);
      grd.addColorStop(0, rgba(P.cloud, (P.light ? 0.5 : 0.045) * c.a)); grd.addColorStop(1, rgba(P.cloud, 0));
      ctx.save(); ctx.translate(c.x, c.y); ctx.scale(1, c.h / (c.w / 2)); ctx.translate(-c.x, -c.y);
      ctx.fillStyle = grd; ctx.fillRect(c.x - c.w / 2, c.y - c.w / 2, c.w, c.w); ctx.restore();
    }
    if (L.dish) {
      if (mDrift) { satPhase += dt / 80; if (satPhase > 1.1) satPhase = -0.1; }
      const [sx, sy] = satPos();
      if (satVisible() && mLights) {
        ctx.strokeStyle = rgba(P.hud, P.light ? 0.25 : 0.18); ctx.lineWidth = 0.8; ctx.setLineDash([2, 5]);
        ctx.lineDashOffset = -t * 18;
        ctx.beginPath(); ctx.moveTo(L.dish.x, L.dish.y); ctx.quadraticCurveTo((L.dish.x + sx) / 2, Math.min(L.dish.y, sy) - 20, sx, sy); ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(-0.2);
      ctx.fillStyle = rgba(P.light ? P.ink : P.hud, 0.85); ctx.fillRect(-2.5, -2, 5, 4);
      ctx.fillStyle = rgba(P.light ? P.ink : P.hud, 0.45); ctx.fillRect(-12, -1.3, 8, 2.6); ctx.fillRect(4, -1.3, 8, 2.6);
      ctx.restore();
      glow(P.hud, sx, sy, 8, 0.5 * (0.5 + 0.5 * Math.sin(t * 3)));
    }

    // static city
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(staticLayer, 0, 0);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);

    // heat easing
    let totalHeat = 0;
    for (const h of L.halls) {
      let target;
      if (h.more) target = Math.max(0.05, ...h.more.map((key) => (agentInfo[key] ? agentInfo[key].target : 0.05)));
      else target = agentInfo[h.key] ? agentInfo[h.key].target : 0.1;
      h.heat = h.heat == null || !dt ? target : h.heat + (target - h.heat) * Math.min(1, dt * 1.6);   // still mode: jump straight to the new state
      totalHeat += h.heat;
      h.hit = Math.max(0, (h.hit || 0) - dt * 1.2);
    }

    // steam from the cooling tower
    if (L.cool) {
      if (mFans) {
        steamIn -= dt;
        if (steamIn <= 0) {
          steamIn = 0.9 / (0.35 + totalHeat);
          puffs.push({ x: L.cool.x + (Math.random() - 0.5) * L.cool.w * 0.4, y: L.cool.top - 2, r: 6, a: 0.0, life: 0, vx: 4 + Math.random() * 5, vy: -(10 + Math.random() * 8) });
        }
      }
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        if (mFans) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.r += dt * 9; }
        const a = Math.sin(Math.min(1, p.life / 5) * Math.PI) * (P.light ? 0.5 : 0.12);
        if (p.life > 5) { puffs.splice(i, 1); continue; }
        ctx.globalAlpha = a; ctx.drawImage(sprite(P.steam), p.x - p.r, p.y - p.r, p.r * 2, p.r * 2); ctx.globalAlpha = 1;
      }
    }

    // halls: LEDs, scan sweep, roof glow, fans, status dot
    ctx.globalCompositeOperation = P.blend;
    for (const h of L.halls) {
      const heat = h.heat;
      const busy = heat > 0.7;
      const rate = 1 + heat * 3.2;
      const base = 0.3 + heat * 0.65;
      const scanX = h.rack.x + ((t * 0.55) % 1) * h.rack.w;
      for (const l of h.leds) {
        let a = mWin ? base * (0.45 + 0.55 * (0.5 + 0.5 * Math.sin(t * l.sp * rate + l.ph))) : base * 0.8;
        if (busy && mWin) a += Math.max(0, 1 - Math.abs(l.x - scanX) / 10) * 0.8;
        a += h.hit * 0.6;
        const col = l.gold || busy ? P.gold : P.hud;
        ctx.fillStyle = rgba(col, clamp(a, 0, 1));
        ctx.fillRect(l.x - 1.2, l.y - 0.9, 2.6, 1.8);
      }
      if (heat > 0.05) glow(busy ? P.gold : P.hud, h.rack.x + h.rack.w / 2, h.rack.y + h.rack.h / 2, h.rack.w * 0.7, heat * (P.light ? 0.18 : 0.22) + h.hit * 0.3);
      // roof line turns gold while thinking
      if (heat > 0.5) {
        ctx.strokeStyle = rgba(P.gold, (heat - 0.5) * 1.6 * (P.light ? 0.8 : 0.95)); ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(h.x, h.top); ctx.lineTo(h.x + h.w, h.top); ctx.lineTo(h.x + h.w + h.d, h.top - h.d * 0.35); ctx.stroke();
      }
      // fans
      for (const f of h.fans) {
        if (mFans) f.a += dt * (2 + heat * 14);
        ctx.strokeStyle = rgba(busy ? P.gold : P.light ? P.ink : P.hud, 0.45 + heat * 0.4); ctx.lineWidth = 0.9;
        ctx.beginPath();
        for (let b = 0; b < 3; b++) {
          const ang = f.a + (b * Math.PI * 2) / 3;
          ctx.moveTo(f.x, f.y); ctx.lineTo(f.x + Math.cos(ang) * f.r, f.y + Math.sin(ang) * f.r * 0.5);
        }
        ctx.stroke();
      }
      // status dot by the name plate
      if (h.dot) {
        const col = busy ? P.gold : P.hud;
        ctx.fillStyle = rgba(col, 0.35 + heat * 0.65);
        ctx.beginPath(); ctx.arc(h.dot.x, h.dot.y, 1.8, 0, Math.PI * 2); ctx.fill();
        if (busy && mLights) {
          const k = (t * 0.9) % 1;
          ctx.strokeStyle = rgba(P.gold, (1 - k) * 0.8); ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.arc(h.dot.x, h.dot.y, 2 + k * 7, 0, Math.PI * 2); ctx.stroke();
        }
      }
    }

    // exchange core
    const ix = L.ix;
    ix.flash = Math.max(0, ix.flash - dt * 2.5);
    for (const nd of ix.nodes) {
      const a = 0.3 + 0.3 * (0.5 + 0.5 * Math.sin(t * 2.2 + nd.ph)) + ix.flash * 0.6;
      ctx.fillStyle = rgba(P.hud, clamp(a, 0, 1));
      ctx.beginPath(); ctx.arc(nd.x, nd.y, 1.4, 0, Math.PI * 2); ctx.fill();
    }
    glow(P.hud, ix.x, ix.coreY, 34, 0.12 + ix.flash * 0.35);

    // office antenna blinkers
    for (const o of L.offices) if (o.antenna) {
      const a = mLights ? 0.5 + 0.5 * Math.sin(t * 2 + o.ph) : 0.7;
      glow(P.light ? P.ink : P.hud, o.x + o.w / 2, o.top - o.antenna, 5, a * 0.8);
    }

    // cell tower signal rings
    {
      const tw = L.tower;
      if (mLights) ringPhase += dt * (0.45 + totalHeat * 0.25);
      for (let i = 0; i < 3; i++) {
        const k = (ringPhase + i / 3) % 1;
        const r = 8 + k * 46;
        ctx.strokeStyle = rgba(P.light ? P.ink : P.hud, (1 - k) * (P.light ? 0.4 : 0.35)); ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.arc(tw.x, tw.top + 4, r, -Math.PI * 0.85, -Math.PI * 0.15); ctx.stroke();
      }
      glow(P.light ? P.ink : P.hud, tw.x, tw.top - 8, 6, mLights ? 0.5 + 0.5 * Math.sin(t * 3.1) : 0.7);
    }

    // homes: windows, wifi, your-home flash
    ctx.globalCompositeOperation = "source-over";
    for (const h of L.homes) {
      h.flash = Math.max(0, h.flash - dt * 0.8);
      h.wifi = Math.max(0, h.wifi - dt * 0.9);
      for (const w of h.wins) {
        if (h.kind === "flats" && !w.on && !h.you) continue;
        let a = w.screen
          ? (mWin ? 0.45 + 0.25 * Math.sin(t * 1.7 + w.ph) + 0.15 * Math.sin(t * 7.3 + w.ph * 3) : 0.55)
          : 0.55;
        const col = h.flash > 0 ? mixC(w.screen ? P.screen : P.warm, P.gold, h.flash) : (w.screen ? P.screen : P.warm);
        a = clamp(a + h.flash * 0.5, 0, 1) * (P.light ? 0.75 : 0.8);
        ctx.fillStyle = rgba(col, a);
        ctx.fillRect(w.x, w.y, w.w, w.h);
      }
      if (h.flash > 0.02) glow(P.gold, h.x + h.w / 2, (h.wins[0] ? h.wins[0].y : L.G - 10) + 3, 26, h.flash * 0.6);
      if (h.wifi > 0.02 && mLights) {
        const cx = h.x + h.w / 2, cy = h.wifiY + 4;
        for (let i = 0; i < 3; i++) {
          const k = (1 - h.wifi + i * 0.18);
          if (k > 1) continue;
          ctx.strokeStyle = rgba(h.you ? P.gold : (P.light ? P.ink : P.hud), (1 - k) * 0.7); ctx.lineWidth = 0.8;
          ctx.beginPath(); ctx.arc(cx, cy, 3 + k * 12, -Math.PI * 0.8, -Math.PI * 0.2); ctx.stroke();
        }
      }
    }
    if (L.you) {
      // a soft, slow beacon over your home so it can be found at a glance
      const y = L.you;
      glow(P.gold, y.x + y.w / 2, y.top - 2, 10, 0.25 + (mLights ? 0.15 * Math.sin(t * 1.5) : 0));
    }

    // cars on the street
    for (const c of L.cars) {
      if (mDrift) {
        c.x += c.dir * c.sp * dt;
        if (c.x > W + 30) c.x = L.ixX - 20;
        if (c.x < L.ixX - 30) c.x = W + 20;
      }
      const y = G - 3.5 - c.lane * 1.5;
      ctx.fillStyle = P.light ? "rgba(60,80,100,0.75)" : "rgba(16,30,52,0.95)";
      roundRect(ctx, c.x - 6, y - 3, 12, 4, 1.5); ctx.fill();
      roundRect(ctx, c.x - 3.5, y - 5, 7, 2.5, 1); ctx.fill();
      const hx = c.x + c.dir * 6;
      ctx.globalCompositeOperation = P.blend;
      const grd = ctx.createLinearGradient(hx, y, hx + c.dir * 22, y);
      grd.addColorStop(0, rgba(P.warm, P.light ? 0.35 : 0.35)); grd.addColorStop(1, rgba(P.warm, 0));
      ctx.fillStyle = grd; ctx.beginPath(); ctx.moveTo(hx, y - 1.5); ctx.lineTo(hx + c.dir * 22, y - 4); ctx.lineTo(hx + c.dir * 22, y + 2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,110,90,0.7)"; ctx.fillRect(c.x - c.dir * 6 - 0.7, y - 1.5, 1.4, 1.4);
      ctx.globalCompositeOperation = "source-over";
    }

    // sea surface
    if (L.seaW) {
      ctx.strokeStyle = rgba(P.light ? P.ink : P.hud, P.light ? 0.4 : 0.35); ctx.lineWidth = 1;
      for (let k = 0; k < 2; k++) {
        ctx.beginPath();
        for (let x = 0; x <= L.seaW + 2; x += 3) {
          const y = G + 4 + k * 5 + Math.sin(x * 0.12 + (mDrift ? t : 0) * (1.6 - k * 0.5) + k) * 1.4;
          x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.globalAlpha = 1 - k * 0.5; ctx.stroke(); ctx.globalAlpha = 1;
      }
    }

    // pulses
    ctx.globalCompositeOperation = P.blend;
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      if (p.delay > 0) { p.delay -= dt; continue; }
      if (mLights) p.d += p.speed * dt;
      while (p.marks.length && p.d >= p.marks[0]) { p.marks.shift(); ix.flash = Math.min(1, ix.flash + 0.6); }
      if (p.d >= p.path.total + p.trail) { pulses.splice(i, 1); continue; }
      if (p.d >= p.path.total && p.onArrive) { const f = p.onArrive; p.onArrive = null; f(); }
      // trail: a fading line along the path, then the head sprite
      const steps = 9;
      const head = Math.min(p.d, p.path.total);
      let prev = at(p.path, head);
      for (let s = 1; s <= steps; s++) {
        const dd = p.d - (p.trail * s) / steps;
        if (dd < 0) break;
        const pt = at(p.path, Math.min(dd, p.path.total));
        ctx.strokeStyle = rgba(p.col, p.alpha * (1 - s / steps) * (P.light ? 0.8 : 0.9));
        ctx.lineWidth = Math.max(0.6, (p.size / 4) * (1 - s / (steps + 2)));
        ctx.beginPath(); ctx.moveTo(prev[0], prev[1]); ctx.lineTo(pt[0], pt[1]); ctx.stroke();
        prev = pt;
      }
      if (p.d <= p.path.total) {
        const [x, y] = at(p.path, p.d);
        glow(p.col, x, y, p.size * 1.6, p.alpha);
      }
    }
    ctx.globalCompositeOperation = "source-over";
  }

  // ---------- loop ----------
  let raf = 0;
  function frame(ts) {
    raf = 0;
    if (!L || hidden()) { lastT = 0; return; }   // Settings > Motion > Background scene: off
    const dt = lastT ? Math.min(0.05, (ts - lastT) / 1000) : 0.016;
    lastT = ts;
    const moving = anyMotion();
    if (moving) clock += dt;
    pollChat();
    if (off("lights")) pulses.length = 0;   // a frozen pulse would keep the loop alive forever
    if (moving && !off("lights")) {
      trickleIn -= dt;
      if (trickleIn <= 0) {
        let busy = 0;
        for (const h of L.halls) busy += h.heat || 0;
        trickleIn = (0.55 + Math.random() * 0.9) / (1 + busy * 0.6);
        trickle();
      }
    }
    draw(moving ? dt : 0);
    if (moving || pulses.length) raf = requestAnimationFrame(frame);
    else lastT = 0;
  }
  function kick() { if (!raf) raf = requestAnimationFrame(frame); }

  // ---------- wiring ----------
  let rebuildT = 0;
  const scheduleBuild = () => { clearTimeout(rebuildT); rebuildT = setTimeout(() => { build(); kick(); }, 120); };
  if (window.ResizeObserver) new ResizeObserver(scheduleBuild).observe(host);
  else window.addEventListener("resize", scheduleBuild);
  // Theme / light mode: rebuild only when the palette actually changes.
  let palSig = "";
  new MutationObserver(() => {
    const p = palette();
    const sig = [p.light, p.hud, p.gold].join("|");
    if (sig !== palSig) { palSig = sig; scheduleBuild(); }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-resolved-mode", "data-theme", "style", "class"] });
  window.addEventListener("motionchange", kick);
  if (reduceMQ.addEventListener) reduceMQ.addEventListener("change", kick);
  window.addEventListener("scylax:state", (e) => onState(e.detail));
  // Polling CHAT_BUSY each frame only happens while the loop runs; when motion is off,
  // check now and then so a still dashboard still lights the thinking hall.
  let stillSig = "";
  setInterval(() => {
    if (raf || !L || hidden()) return;
    pollChat();
    const sig = L.halls.map((h) => (agentInfo[h.key] ? agentInfo[h.key].target : 0)).join(",");
    if (sig !== stillSig) { stillSig = sig; pulses.length = 0; draw(0); }
  }, 800);
  document.addEventListener("visibilitychange", () => { lastT = 0; if (!document.hidden) kick(); });

  build();
  palSig = [P.light, P.hud, P.gold].join("|");
  if (window.ScylaxState) onState(window.ScylaxState);
  kick();

  // Handy for testing and for other views: NetScene.exchange("dev")
  window.NetScene = { exchange: (k) => { exchange(k); kick(); }, rebuild: () => { build(); kick(); } };
})();
