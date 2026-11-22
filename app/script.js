// Preserve browser preferences across the Scylax rename.
try { ['motion','lib-recent','globe-mode','terminal'].forEach(name => {
  const key='Scylax-'+name, old=localStorage.getItem('jarvis-'+name);
  if(localStorage.getItem(key)===null && old!==null)localStorage.setItem(key,old);
}); } catch(e) {}
/* Crew portraits, baked in. NOT part of the shim - the live dashboard keeps this. */
window.__AV__ = window.__PORTRAITS__;
window.AV = function (k) {
  const key = String(k).replace(/^.*\//, "");
  if (window.__AV__[key]) return window.__AV__[key];
  // A specialist with no portrait gets a badge of its own initials, not Scylax's face, so two
  // agents never look like the same agent. Built as an image URL so every caller still works.
  const c = (typeof CREW !== "undefined" ? CREW : []).find((m) => m.key === key);
  if (!c) return window.__AV__["default"];
  const i = Math.max(0, CREW.indexOf(c));
  const hue = ["#FFB84D", "#72D7FF", "#D5B37B", "#9BD4FF", "#A99BFF", "#5EE3B2", "#FF8FB1"][i % 7];
  const ini = String(c.initials || c.name || "?").slice(0, 2).replace(/[<&>"']/g, "");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">' +
    '<defs><radialGradient id="g" cx="40%" cy="32%" r="75%"><stop offset="0" stop-color="#1D2C44"/>' +
    '<stop offset="1" stop-color="#0A0F19"/></radialGradient></defs>' +
    '<rect width="128" height="128" fill="url(#g)"/>' +
    '<circle cx="64" cy="64" r="52" fill="none" stroke="' + hue + '" stroke-opacity="0.55" stroke-width="2"/>' +
    '<text x="64" y="64" dy="0.36em" text-anchor="middle" font-family="Inter, sans-serif" ' +
    'font-size="44" font-weight="600" letter-spacing="2" fill="' + hue + '">' + ini + "</text></svg>";
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
};
/* A portrait cropped to the head, for small sizes where a whole figure is too small to read.
   The crop itself is CSS (.face-crop in home.css). A generated initials badge is left whole. */
window.FACE = function (k, cls) {
  const src = AV(k), key = String(k).replace(/^.*\//, "").replace(/[^a-z0-9_-]/gi, "");
  return `<span class="${cls ? cls + " " : ""}face-crop${src.startsWith("data:") ? " is-badge" : ""}" data-face="${key}"><img src="${src}" alt="" loading="lazy"></span>`;
};


/* ============================================================
   IRON AGENT INTERFACE — template logic (vanilla JS, no deps)
   ------------------------------------------------------------
   Sections:
     1. Demo data          — edit these arrays to change content
     2. Boot overlay
     3. Clock (top bar)
     4. Wave engine        — animates all "live" numbers & charts
     5. Digit counter
     6. Event ticker
     7. Missions table
     8. Heartbeat line
     9. Globe (meridians + rotation)
    10. Particle field (canvas)
    11. City skyline (generated SVG, 3 parallax layers)
   ============================================================ */

"use strict";

/* ---------- 1. Live data ----------
   Every number in this HUD comes from /api/state on this server, which reads the
   real Hermes databases on this box. There is no demo data anywhere in this file.
   When the team has done nothing, panels show zero rather than an invented curve. */
let STATE = null;
let CREW = [];
let EVENTS = ["\u203a Connecting"];
let OPS = [];
let HOURLY = [];

/* ?nosse=1 loads one snapshot and skips the live stream AND the entrance
   animations. The SSE stream never reaches network idle and virtual-time
   screenshot tools do not advance CSS timelines, so without this a headless
   capture hangs and then shows every animated row frozen at opacity 0. */
const NO_SSE = /[?&]nosse\b/.test(location.search);
/* Screenshot mode also kills the view-in entrance animation and the boot
   overlay. Both use fill-mode both, so a capture tool that does not advance
   CSS timelines freezes the whole page at the 0% keyframe (a blank dashboard). */
if (NO_SSE) document.documentElement.classList.add("no-motion");

/* ---------- motion runtime ----------------------------------------------------
   The motion switches were CSS-only, and CSS reaches CSS animations and nothing
   else. Three things carried on regardless of the switches: the particle field's
   requestAnimationFrame loop (60 dots with shadowBlur EVERY frame), the globe's
   meridian loop, and 16 SMIL tags at repeatCount="indefinite" in the skyline,
   which the CSS `animation` property has no authority over at all.
   "Off" now means the work stops, not that the result of it is hidden. */
/* Seeded, never replaced: the pre-paint script in the page has already read localStorage
   and worked this out. Overwriting it here restarted the rAF loops and un-paused the
   skyline on a dashboard that had been told to be still, until /api/motion answered. */
window.__MOTION__ = window.__MOTION__ || { off: false, no: {} };
/* The backdrop (city, starfield, intro) is only drawn with the Immersive backdrop on, so its
   loops stop too when it is off - nothing should burn frames behind a plain page. */
var BACKDROP_KEYS = { scene: 1, windows: 1, citydrift: 1, turbines: 1, lights: 1, particles: 1, boot: 1 };
window.motionOff = function (key) {
  var m = window.__MOTION__ || {};
  if (key && BACKDROP_KEYS[key] && !document.documentElement.classList.contains("immersive")) return true;
  return !!(m.off || (key && m.no && m.no[key]));
};
window.motionLoop = function (key, frame) {
  var running = false;
  function step() {
    if (window.motionOff(key)) { running = false; return; }
    frame();
    requestAnimationFrame(step);
  }
  function start() {
    if (running || window.motionOff(key)) return;
    running = true;
    requestAnimationFrame(step);
  }
  window.addEventListener("motionchange", start);
  start();
};
var _smilWatch = null;
function _pauseIn(node) {
  if (!node || node.nodeType !== 1) return;
  if (node.tagName && node.tagName.toLowerCase() === "svg") {
    try { node.pauseAnimations(); } catch (e) {}
  }
  if (node.querySelectorAll) {
    node.querySelectorAll("svg").forEach(function (s) {
      try { s.pauseAnimations(); } catch (e) {}
    });
  }
}
window.motionSyncSmil = function () {
  var stop = window.motionOff("lights");
  document.querySelectorAll("svg").forEach(function (svg) {
    try { stop ? svg.pauseAnimations() : svg.unpauseAnimations(); } catch (e) {}
  });
  /* Views build their SVGs when their data arrives, after the switch was flipped, so a
     one-off sweep misses them - measured 42 paused and 13 still running for exactly that
     reason. Observed ONLY while motion is off, so there is no watcher cost normally. */
  if (stop && !_smilWatch && window.MutationObserver) {
    _smilWatch = new MutationObserver(function (recs) {
      for (var i = 0; i < recs.length; i++) {
        var added = recs[i].addedNodes;
        for (var j = 0; j < added.length; j++) _pauseIn(added[j]);
      }
    });
    _smilWatch.observe(document.documentElement, { childList: true, subtree: true });
  } else if (!stop && _smilWatch) {
    _smilWatch.disconnect();
    _smilWatch = null;
  }
};
let FIRST_PAINT = true;
/* Entrance motion plays on first paint only. Re-running it on every live update
   restarts the fade and leaves rows permanently dim (the trap Mission Control
   hit with animate-rise). */
const rise = (delay) =>
  (FIRST_PAINT && !NO_SSE) ? `animation: stagger-up 0.5s ease-out ${delay}s both` : "";

const ACCENTS = ["#FFB84D", "#72D7FF", "#D5B37B", "#9BD4FF"];
/* The team's own portrait rather than a glyph. The image fills whatever tile it is dropped
   into; if a portrait is missing the onerror hands the tile back to the icon it used to show,
   so an agent without a picture still looks deliberate. */
function avatarHTML(key, fallback, size) {
  return `<img class="av-img" src="${AV(key)}" alt=""
      onerror="this.closest('.av').classList.add('av-off'); this.remove();">
    <span class="av-glyph">${icon(fallback, size)}</span>`;
}

const CREW_ICONS = { default: "radar", dev: "code", research: "book", assistant: "penline" };

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (n) => (typeof n === "number" ? n.toLocaleString() : "\u2014");

/* Metrics, shortened: 2500 -> "2.5K", 1054908 -> "1.05M". Dashboards are read at a glance and
   a token count is an order of magnitude, not an audit - the exact figure stays on the element
   as a tooltip. Decimals taper as the number grows, so nothing is ever more than five
   characters wide: 2.5K, 25K, 1.05M, 12.3M. */
const short = (n) => {
  if (typeof n !== "number" || !isFinite(n)) return "\u2014";
  const a = Math.abs(n);
  if (a < 1000) return String(n);
  // The bounds are the ROUNDED ones, not the round ones: at a plain 1e6 cut, 999,999 rounds up
  // inside the K branch and prints "1000K". It hands over at the point the rounding would
  // otherwise embarrass itself.
  if (a < 999500)    return +(n / 1e3).toFixed(a < 1e4 ? 1 : 0) + "K";
  if (a < 999500000) return +(n / 1e6).toFixed(a < 1e7 ? 2 : a < 1e8 ? 1 : 0) + "M";
  return +(n / 1e9).toFixed(1) + "B";
};
const sum = (a) => (a || []).reduce((x, y) => x + y, 0);
// "switch" -> "switches", not "switchs". Words ending ch/sh/s/x/z take -es.
const plural = (n, word) =>
  `${n} ${word}${n === 1 ? "" : (/(?:s|x|z|ch|sh)$/i.test(word) ? "es" : "s")}`;
const pillClass = (state) => ({
  EXECUTING: "active", ACTIVE: "active", STANDBY: "standby", RETRY: "standby", IDLE: "idle",
}[state] || "idle");

/* ---------- 2. Boot overlay (plays once per load; click/key skips) ---------- */
(function bootOverlay() {
  const boot = document.getElementById("boot");
  if (!boot) return;
  const finish = () => { boot.querySelector("video")?.pause(); boot.remove(); };
  // Switched off in Control? Do not wait out the timeline - take it out now, before it
  // paints a frame. The class is set by the inline script at the top of the body.
  // The intro only plays with the Immersive backdrop on (Settings > Appearance).
  if (!document.documentElement.classList.contains("immersive") ||
      document.documentElement.classList.contains("m-no-boot") ||
      document.documentElement.classList.contains("m-off")) { finish(); return; }
  // The splash video ends and removes itself (the script after #boot in index.html). This is only
  // the backstop, so it must outlast the video: 10s of it, 700ms of fade, and time to load.
  setTimeout(finish, 20000);
  // A click or key still skips it - nobody should be held hostage by an animation.
  window.addEventListener("click", finish, { once: true });
  window.addEventListener("keydown", finish, { once: true });
})();

/* ---------- 3. Clock ---------- */
(function clock() {
  const timeEl = document.getElementById("clock-time");
  const dateEl = document.getElementById("clock-date");
  if (!timeEl || !dateEl) return;
  const update = () => {
    const now = new Date();
    timeEl.textContent = now.toLocaleTimeString("en-GB", { hour12: false });
    dateEl.textContent = now.toLocaleDateString("en-GB", {
      weekday: "short", day: "2-digit", month: "short", year: "numeric",
    });
  };
  update();
  setInterval(update, 1000);
})();

/* ---------- 4. Wave engine ----------
   Every element with class .wave carries data attributes:
     data-base  — resting value
     data-amp   — oscillation amplitude
     data-freq  — oscillation frequency
     data-kind  — "text" (default) | "text-pct" | "hbar" | "donut"
   One 500ms tick drives them all, so charts feel alive without a backend. */
let tick = 0;
const wave = (base, amp, freq, phase = 0) =>
  base + amp * Math.sin(tick * 0.25 * freq + phase);

function updateWaves() {
  document.querySelectorAll(".wave").forEach((el) => {
    // A figure the server could not read stays "—". Without this the 500ms tick painted
    // "0%" back over it immediately, which is how an unreadable CPU became a confident zero.
    if (el.dataset.unknown) return;
    const base = parseFloat(el.dataset.base);
    const amp = parseFloat(el.dataset.amp);
    const freq = parseFloat(el.dataset.freq);
    const v = wave(base, amp, freq);
    const kind = el.dataset.kind || "text";

    if (kind === "text") {
      el.textContent = v.toFixed(0);
    } else if (kind === "text-pct") {
      el.textContent = v.toFixed(0) + "%";
    } else if (kind === "hbar") {
      el.querySelector(".hbar-fill").style.width = Math.min(100, v) + "%";
      el.querySelector(".hbar-value").textContent = v.toFixed(0);
    } else if (kind === "donut") {
      const ring = el.querySelector(".donut-ring");
      const c = parseFloat(ring.getAttribute("stroke-dasharray"));
      ring.setAttribute("stroke-dashoffset", c - (v / 100) * c);
      el.querySelector(".donut-value").textContent = v.toFixed(0) + "%";
    }
  });

  // Vertical bar chart — the REAL last-13-hours event counts, oldest bar first.
  // An empty crew leaves every bar at its floor height instead of inventing a curve.
  const bars = document.querySelectorAll("#vbars .vbar");
  const series = HOURLY.length ? HOURLY : new Array(bars.length).fill(0);
  const max = Math.max(...series, 1);
  const nowH = new Date().getHours();
  bars.forEach((bar, i) => {
    const v = series[i] || 0;
    const fill = bar.querySelector(".vbar-fill");
    const label = bar.querySelector(".vbar-label");
    if (fill) fill.style.height = Math.max(2, (v / max) * 100) + "%";
    if (label) {
      const h = (nowH - (bars.length - 1 - i) + 24) % 24;
      label.textContent = String(h).padStart(2, "0");
    }
    bar.title = v + " events";
  });
}

setInterval(() => { tick++; updateWaves(); }, 500);
updateWaves();

/* ---------- 5. Token readout (real) ----------
   Was Math.random(). Now the team's real total token count. Over a million it
   switches to thousands and says so in the label, rather than truncating. */
function renderDigits(tokens) {
  const el = document.getElementById("digits");
  const lbl = document.querySelector('[data-live="digits-label"]');
  if (!el) return;
  let v = Math.max(0, Math.round(tokens || 0));
  let label = "Tokens";
  if (v > 999999) { v = Math.round(v / 1000); label = "Tokens \u00b7 K"; }
  el.innerHTML = String(v).padStart(6, "0").split("").map((d) => `<span>${d}</span>`).join("");
  if (lbl) lbl.textContent = label;
}

/* ---------- 6. Event ticker (real events) ---------- */
(function ticker() {
  const el = document.getElementById("ticker");
  if (!el) return;
  let idx = 0;
  const render = () => {
    if (!EVENTS.length) { el.innerHTML = ""; return; }
    idx = idx % EVENTS.length;
    el.innerHTML = `<div class="ticker-item">${esc(EVENTS[idx])}</div>`;
  };
  render();
  setInterval(() => { idx += 1; render(); }, 4200);
})();

/* ---------- 7. The live crew feed on Home ----------
   Keep the name renderHomeFeed. It was called renderMissions once, alongside a second function
   of the same name for the Missions tab - the later declaration silently replaced this one and
   the panel rendered nothing at all on a box with 24 recorded operations. The Missions tab has
   since been removed, but the name stays distinct so that cannot happen again. */
function renderHomeFeed() {
  const el = document.getElementById("missions");
  if (!el) return;
  if (!OPS.length) {
    el.innerHTML = `
      <div class="mission-row">
        <span class="mission-time">--:--</span>
        <div>
          <div class="mission-name">No activity yet</div>
          <div class="mission-region">Nothing has run on this box</div>
        </div>
        <span class="mission-code idle">\u2014</span>
      </div>`;
    return;
  }
  el.innerHTML = OPS.slice(0, 7).map((o, i) => {
    const cls = o.state === "OK" ? "active" : o.state === "FAILED" ? "idle" : "standby";
    return `
      <div class="mission-row" style="${rise(0.6 + i * 0.05)}">
        <span class="mission-time">${esc((o.t || "").slice(0, 5))}</span>
        <div>
          <div class="mission-name">${esc(o.agent)}</div>
          <div class="mission-region">${esc(o.op)}</div>
        </div>
        <span class="mission-code ${cls}">${esc(o.state)}</span>
      </div>`;
  }).join("");
}

/* ---------- 8. Heartbeat line ---------- */
(function heartbeat() {
  const svg = document.getElementById("heartbeat");
  if (!svg) return;
  const W = 260, H = 40, cy = H / 2, seg = 40, segs = 20;
  let d = `M 0 ${cy}`;
  for (let i = 0; i < segs; i++) {
    const x = i * seg;
    d += ` L ${x + 6} ${cy}`;
    d += ` L ${x + 10} ${cy - H * 0.35}`;
    d += ` L ${x + 14} ${cy + H * 0.42}`;
    d += ` L ${x + 18} ${cy - H * 0.18}`;
    d += ` L ${x + 22} ${cy}`;
    d += ` L ${x + seg} ${cy}`;
  }
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.querySelector("path").setAttribute("d", d);
})();

/* ---------- 9. Globe — meridians, parallels, smooth rotation ---------- */
(function globe() {
  const NS = "http://www.w3.org/2000/svg";
  const meridiansG = document.getElementById("globe-meridians");
  const parallelsG = document.getElementById("globe-parallels");
  if (!meridiansG || !parallelsG) return;

  for (let i = 0; i < 12; i++) {
    const rx = Math.abs(200 * Math.cos((i / 12) * Math.PI));
    const e = document.createElementNS(NS, "ellipse");
    e.setAttribute("cx", "250"); e.setAttribute("cy", "250");
    e.setAttribute("rx", rx); e.setAttribute("ry", "200");
    e.setAttribute("fill", "none");
    e.setAttribute("stroke", "rgba(114,215,255,0.34)");
    e.setAttribute("stroke-width", "0.6");
    meridiansG.appendChild(e);
  }
  for (let i = 0; i < 9; i++) {
    const phi = ((i + 1) / 10) * Math.PI;
    const e = document.createElementNS(NS, "ellipse");
    e.setAttribute("cx", "250");
    e.setAttribute("cy", 250 - 200 * Math.cos(phi));
    e.setAttribute("rx", 200 * Math.sin(phi));
    e.setAttribute("ry", Math.max(2, 200 * Math.sin(phi) * 0.5 * 0.15));
    e.setAttribute("fill", "none");
    e.setAttribute("stroke", "rgba(255,184,77,0.22)");
    e.setAttribute("stroke-width", "0.5");
    parallelsG.appendChild(e);
  }

  let t = 0;
  window.motionLoop("globe", () => {
    t += 0.15;
    meridiansG.setAttribute("transform", `rotate(${(t * 0.3) % 360} 250 250)`);
  });
})();

/* ---------- 10. Particle field ---------- */
(function particles() {
  const canvas = document.getElementById("particles");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const COUNT = 60;
  let w = 0, h = 0, dpr = window.devicePixelRatio || 1;
  let dots = [];

  const resize = () => {
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
  };
  const seed = () => {
    dots = Array.from({ length: COUNT }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      z: 0.3 + Math.random() * 0.7,
      r: 0.4 + Math.random() * 1.2,
    }));
  };
  resize(); seed();
  window.addEventListener("resize", () => { resize(); seed(); });

  let mx = 0, my = 0;
  window.addEventListener("mousemove", (e) => {
    mx = (e.clientX / window.innerWidth - 0.5) * 2;
    my = (e.clientY / window.innerHeight - 0.5) * 2;
  });

  let t = 0;
  const draw = () => {
    t += 0.003;
    ctx.clearRect(0, 0, w, h);
    for (const p of dots) {
      const px = p.x + mx * 20 * p.z + Math.sin(t + p.y * 0.01) * 0.4;
      const py = p.y + my * 20 * p.z + Math.cos(t + p.x * 0.01) * 0.4;
      const alpha = 0.15 + p.z * 0.55;
      ctx.beginPath();
      ctx.arc(px, py, p.r * p.z, 0, Math.PI * 2);
      const warm = p.z > 0.62;
      ctx.fillStyle = `rgba(114,215,255,${warm ? alpha * 0.9 : alpha})`;
      ctx.shadowBlur = (warm ? 9 : 7) * p.z;
      ctx.shadowColor = warm ? "rgba(83,184,255,0.75)" : "rgba(114,215,255,0.65)";
      ctx.fill();
    }
  };
  window.addEventListener("motionchange", function () {
    if (window.motionOff("particles")) ctx.clearRect(0, 0, w, h);
  });
  window.motionLoop("particles", draw);
})();

/* ---------- 11. City skyline ----------
   Three parallax layers of procedurally generated towers with lit windows,
   antennas, rooftop beacons, connecting data beams, wind turbines,
   searchlights, drones and a shimmering waterline. Deterministic seeds so
   the skyline is identical on every load. */
(function city() {
  const host = document.getElementById("city");
  // network.js draws the "internet cutaway" scene instead; remove data-scene="network" from
  // #city in index.html to bring this skyline back.
  if (!host || host.dataset.scene === "network") return;
  const H = 360, BASE = 320;

  // Deterministic pseudo-random generator (same numbers every load)
  function makeTowers(seedNum, o) {
    let s = seedNum * 9301 + 49297;
    const rand = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };
    const towers = [];
    let x = 0;
    for (let i = 0; i < o.count; i++) {
      const w = o.minW + rand() * (o.maxW - o.minW);
      const h = o.minH + rand() * (o.maxH - o.minH);
      const d = o.depth * (0.7 + rand() * 0.6);
      const antenna = rand() < o.antennaChance ? 10 + rand() * 30 : 0;
      const roll = rand();
      const crown = roll < 0.33 ? "spire" : roll < 0.66 ? "block" : "dome";
      const windows = [];
      if (o.windowChance) {
        const cols = Math.max(2, Math.floor(w / 5));
        const rows = Math.max(4, Math.floor(h / 9));
        for (let c = 0; c < cols; c++) {
          for (let r = 0; r < rows; r++) {
            if (rand() < o.windowChance) {
              windows.push({
                x: 2 + (c * (w - 4)) / Math.max(1, cols - 1) - 1,
                y: 8 + r * 8,
                flicker: rand() < 0.3 ? rand() * 9 : -1,
                bright: rand() < 0.18,
              });
            }
          }
        }
      }
      towers.push({ x, w, d, h, antenna, crown, windows, beacon: (o.beaconChance || 0) > rand() });
      x += w + (o.spacing || 4) + rand() * 14;
    }
    return towers;
  }

  const GOLD = "rgba(213,179,123,0.95)";
  const GOLD_BRIGHT = "rgba(255,214,143,1)";
  const GOLD_EDGE = "rgba(255,220,160,0.95)";
  const GOLD_GLOW = "rgba(213,179,123,0.85)";

  // Render one layer of towers to an SVG markup string
  function towerLayer(towers, c) {
    const agentSet = new Set(c.agentIndices || []);
    let out = "";
    const beams = [];

    towers.forEach((t, i) => {
      const topY = BASE - t.h;
      const agent = agentSet.has(i);
      const front = agent ? "rgba(46,32,10,0.96)" : c.front;
      const side = agent ? "rgba(26,18,6,0.98)" : c.side;
      const edge = agent ? GOLD_EDGE : c.edge;
      const glow = agent ? GOLD_GLOW : c.glow;
      const winCol = agent ? GOLD : c.window;
      const winBright = agent ? GOLD_BRIGHT : c.bright;

      out += `<g transform="translate(${t.x}, 0)">`;
      // side face + roof + front face
      out += `<polygon points="${t.w},${topY} ${t.w + t.d},${topY - t.d * 0.35} ${t.w + t.d},${BASE - t.d * 0.35} ${t.w},${BASE}" fill="${side}"/>`;
      out += `<polygon points="0,${topY} ${t.w},${topY} ${t.w + t.d},${topY - t.d * 0.35} ${t.d},${topY - t.d * 0.35}" fill="${edge}" opacity="0.9"/>`;
      out += `<rect x="0" y="${topY}" width="${t.w}" height="${t.h}" fill="${front}"${glow ? ` style="filter: drop-shadow(0 -2px ${agent ? 22 : 14}px ${glow})"` : ""}/>`;
      out += `<line x1="${t.w}" y1="${topY}" x2="${t.w}" y2="${BASE}" stroke="${edge}" stroke-width="${agent ? 0.6 : 0.4}" opacity="${agent ? 0.95 : 0.7}"/>`;
      out += `<line x1="0" y1="${topY}" x2="0" y2="${BASE}" stroke="${edge}" stroke-width="0.3" opacity="${agent ? 0.6 : 0.35}"/>`;

      // crown detail
      if (t.crown === "block") {
        out += `<rect x="${t.w * 0.2}" y="${topY - 4}" width="${t.w * 0.6}" height="4" fill="${front}"/>`;
        out += `<rect x="${t.w * 0.35}" y="${topY - 8}" width="${t.w * 0.3}" height="4" fill="${side}"/>`;
      } else if (t.crown === "dome") {
        out += `<ellipse cx="${t.w / 2}" cy="${topY}" rx="${t.w * 0.35}" ry="4" fill="${front}"/>`;
      } else {
        out += `<polygon points="${t.w * 0.4},${topY} ${t.w * 0.6},${topY} ${t.w / 2},${topY - 10}" fill="${edge}"/>`;
      }

      // antenna with blinking tip
      if (t.antenna) {
        const dur = ((agent ? 1.1 : 1.5) + (i % 5) * 0.35).toFixed(2);
        out += `<line x1="${t.w / 2}" x2="${t.w / 2}" y1="${topY}" y2="${topY - t.antenna}" stroke="${edge}" stroke-width="${agent ? 0.9 : 0.6}"/>`;
        out += `<circle cx="${t.w / 2}" cy="${topY - t.antenna}" r="${agent ? 1.8 : 1.4}" fill="${glow || edge}">` +
          `<animate attributeName="opacity" values="1;0.15;1" dur="${dur}s" repeatCount="indefinite"/>` +
          `<animate attributeName="r" values="${agent ? "1.8;3;1.8" : "1.4;2.2;1.4"}" dur="${dur}s" repeatCount="indefinite"/></circle>`;
        beams.push({ i, x: t.x + t.w / 2, y: topY - t.antenna, h: t.h });
      } else if (t.beacon || agent) {
        out += `<circle cx="${t.w / 2}" cy="${topY - 2}" r="${agent ? 1.6 : 1}" fill="${glow || edge}">` +
          `<animate attributeName="opacity" values="0.2;1;0.2" dur="${agent ? 1.2 : 2.4}s" repeatCount="indefinite"/>` +
          (agent ? `<animate attributeName="r" values="1.6;2.8;1.6" dur="1.2s" repeatCount="indefinite"/>` : "") +
          `</circle>`;
      }

      // agent aura halo
      if (agent) {
        out += `<circle cx="${t.w / 2}" cy="${topY}" r="6" fill="none" stroke="${GOLD_GLOW}" stroke-width="0.6" opacity="0.7">` +
          `<animate attributeName="r" values="4;18;4" dur="2.4s" repeatCount="indefinite"/>` +
          `<animate attributeName="opacity" values="0.9;0;0.9" dur="2.4s" repeatCount="indefinite"/></circle>`;
      }

      // windows — front face
      if (winCol) {
        t.windows.forEach((wd, wi) => {
          const goldWin = agent || wi % 7 === 3;
          const fill = goldWin
            ? (agent ? (wd.bright ? GOLD_BRIGHT : GOLD) : "rgba(213,179,123,0.92)")
            : (wd.bright && winBright ? winBright : winCol);
          let style = "";
          // Thinned: 752 infinite animations over a 3200-node SVG kept the compositor awake.
          // Agent towers keep every flicker; ordinary blocks show one in eight.
          if ((wd.flicker >= 0 && wi % 8 === 0) || agent) {
            const anim = agent
              ? `window-flicker ${(1.4 + (wi % 6) * 0.25).toFixed(2)}s ease-in-out ${((wi % 7) * 0.18).toFixed(2)}s infinite`
              : `window-flicker ${4 + (wi % 5)}s ease-in-out ${wd.flicker.toFixed(2)}s infinite`;
            style = ` style="animation: ${anim};${goldWin && agent ? ` filter: drop-shadow(0 0 3px rgba(213,179,123,0.9))` : ""}"`;
          } else {
            style = ` style="opacity: ${wd.bright ? 1 : 0.7};${goldWin && agent ? " filter: drop-shadow(0 0 2px rgba(213,179,123,0.7))" : ""}"`;
          }
          out += `<rect x="${wd.x}" y="${topY + wd.y}" width="1.6" height="2.6" fill="${fill}"${style}/>`;
        });
        // sparse windows on the side face
        t.windows.slice(0, Math.floor(t.windows.length / 4)).forEach((wd, wi) => {
          const fill = agent ? GOLD : wi % 6 === 0 ? "rgba(213,179,123,0.6)" : winCol;
          out += `<rect x="${t.w + (wd.x / t.w) * t.d * 0.6}" y="${topY + wd.y - t.d * 0.15}" width="1.12" height="2.34" fill="${fill}" opacity="${agent ? 0.55 : 0.35}"/>`;
        });
      }
      out += `</g>`;
    });

    // data beams between adjacent antenna tips
    if (c.drawBeams) {
      for (let k = 0; k < beams.length - 1; k++) {
        const a = beams[k], b = beams[k + 1];
        if (b.i - a.i === 1 && Math.abs(a.h - b.h) < 80) {
          const beamCol = c.beamColor || "rgba(114,215,255,0.52)";
          out += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${beamCol}" stroke-width="0.4" stroke-dasharray="2 4" opacity="0.55">` +
            `<animate attributeName="stroke-dashoffset" from="0" to="24" dur="${6 + (k % 3)}s" repeatCount="indefinite"/></line>`;
          out += `<circle r="0.9" fill="${c.beamColor || "#72D7FF"}">` +
            `<animateMotion dur="${4 + (k % 4)}s" repeatCount="indefinite" path="M ${a.x} ${a.y} L ${b.x} ${b.y}"/>` +
            `<animate attributeName="opacity" values="0;1;0" dur="${4 + (k % 4)}s" repeatCount="indefinite"/></circle>`;
        }
      }
    }
    return out;
  }

  function turbine(x, y, scale, dur) {
    const blade = (deg) =>
      `<g transform="rotate(${deg})">` +
      `<line x1="0" y1="0" x2="0" y2="-16" stroke="rgba(221,248,255,0.92)" stroke-width="1" stroke-linecap="round"/>` +
      `<line x1="-0.4" y1="-4" x2="-1.2" y2="-16" stroke="rgba(83,184,255,0.45)" stroke-width="0.5"/></g>`;
    return `<g transform="translate(${x}, ${y}) scale(${scale})">` +
      `<line x1="0" y1="0" x2="0" y2="38" stroke="rgba(114,215,255,0.7)" stroke-width="0.9"/>` +
      `<g style="transform-origin: 0 0; animation: turbine-spin ${dur}s linear infinite">` +
      blade(0) + blade(120) + blade(240) +
      `<circle r="1.4" fill="#72D7FF"/></g></g>`;
  }

  // --- build the three layers ---
  const back = makeTowers(11, { count: 60, minW: 8, maxW: 18, minH: 24, maxH: 64, depth: 4, antennaChance: 0.2, windowChance: 0.08, beaconChance: 0.15, spacing: 2 });
  const mid = makeTowers(29, { count: 44, minW: 14, maxW: 28, minH: 48, maxH: 110, depth: 8, antennaChance: 0.4, windowChance: 0.22, beaconChance: 0.35, spacing: 4 });
  const front = makeTowers(53, { count: 26, minW: 26, maxW: 52, minH: 80, maxH: 170, depth: 14, antennaChance: 0.6, windowChance: 0.36, beaconChance: 0.5, spacing: 8 });
  const agentIndices = [Math.floor(front.length * 0.18), Math.floor(front.length * 0.52), Math.floor(front.length * 0.82)];

  const widthOf = (towers, pad) => towers.reduce((a, t) => a + t.w + pad, 0);
  const backW = widthOf(back, 14), midW = widthOf(mid, 16), frontW = widthOf(front, 20);

  const backColors = { front: "rgba(7,20,38,0.86)", side: "rgba(3,10,22,0.92)", edge: "rgba(114,215,255,0.44)", window: "rgba(114,215,255,0.56)" };
  const midColors = { front: "rgba(5,16,34,0.96)", side: "rgba(2,7,18,0.98)", edge: "rgba(166,236,255,0.72)", glow: "rgba(83,184,255,0.50)", window: "rgba(114,215,255,0.88)", bright: "rgba(221,248,255,1)", drawBeams: true, beamColor: "rgba(114,215,255,0.68)" };
  const frontColors = { front: "rgba(4,10,22,0.98)", side: "rgba(2,6,14,1)", edge: "rgba(166,236,255,0.90)", glow: "rgba(114,215,255,0.78)", window: "rgba(114,215,255,0.96)", bright: "rgba(221,248,255,1)", drawBeams: true, beamColor: "rgba(114,215,255,0.80)", agentIndices };

  const midTurbines = [0.08, 0.22, 0.4, 0.58, 0.78, 0.92]
    .map((f, i) => turbine(midW * f, BASE - 210 - (i % 3) * 25, 0.9 + (i % 3) * 0.25, 9 + i * 2.3)).join("");

  // Each layer is doubled so a 0 → -50% translate loops seamlessly.
  const layer = (towers, colors, w, extra, opacity, driftDur, blur) => {
    const svgContent = towerLayer(towers, colors) + (extra || "");
    return `
      <div class="city-layer" style="height:${H}px; bottom:${BASE - H}px; opacity:${opacity}; width:${w * 2}px; animation: city-drift ${driftDur}s linear infinite;${blur ? ` filter: blur(${blur}px);` : ""}">
        <svg width="${w * 2}" height="${H}" viewBox="0 0 ${w * 2} ${H}" preserveAspectRatio="none">
          ${svgContent}
          <g transform="translate(${w}, 0)">${svgContent}</g>
        </svg>
      </div>`;
  };

  // stars / distant drones
  let stars = "";
  for (let i = 0; i < 40; i++) {
    const fill = i % 9 === 0 ? "rgba(213,179,123,0.85)" : i % 3 === 0 ? "rgba(114,215,255,0.78)" : "rgba(114,215,255,0.62)";
    stars += `<circle cx="${(i * 137) % 1600}" cy="${(i * 53) % 260}" r="${0.5 + ((i * 7) % 3) * 0.3}" fill="${fill}">` +
      `<animate attributeName="opacity" values="0.2;0.9;0.2" dur="${2 + (i % 5)}s" repeatCount="indefinite"/></circle>`;
  }

  host.innerHTML = `
    <!-- Atmosphere behind the towers. The ellipses are SIZED and anchored to the bottom on
         purpose: with default farthest-corner sizing they still carried alpha at this box top
         edge, and the box clips its overflow, so that got cut off in a straight line across
         the page and read as a seam against the dashboard background. The upper half of this
         layer is now genuinely transparent, so there is no edge left to band.
         NOTE: never use backticks in here, this markup lives inside a JS template literal. -->
    <div class="city-abs" style="inset:0; background:
      radial-gradient(ellipse 72% 40% at 54% 100%, rgba(114,215,255,0.18) 0%, rgba(114,215,255,0.06) 34%, transparent 72%),
      radial-gradient(ellipse 56% 28% at 48% 100%, rgba(213,179,123,0.09) 0%, transparent 74%),
      linear-gradient(180deg, transparent 0%, transparent 46%, rgba(83,184,255,0.04) 72%, rgba(2,4,9,0.9) 100%);"></div>

    <svg class="city-abs" style="inset:0; height:50%; width:100%" viewBox="0 0 1600 300" preserveAspectRatio="none">${stars}</svg>

    ${layer(back, backColors, backW, "", 0.42, 200, 0.6)}
    ${layer(mid, midColors, midW, midTurbines, 0.7, 120, 0)}
    ${layer(front, frontColors, frontW, "", 0.92, 70, 0)}

    <div class="city-abs" style="left:22%; bottom:160px; width:2px; height:260px;
      background: linear-gradient(180deg, rgba(114,215,255,0.72), transparent);
      transform-origin: 50% 100%; animation: searchlight-sweep 9s ease-in-out infinite; filter: blur(1px);"></div>
    <div class="city-abs" style="left:68%; bottom:180px; width:2px; height:300px;
      background: linear-gradient(180deg, rgba(83,184,255,0.60), transparent);
      transform-origin: 50% 100%; animation: searchlight-sweep 12s ease-in-out -3s infinite; filter: blur(1px);"></div>

    <svg class="city-abs" style="inset:0; width:100%; height:100%" viewBox="0 0 1600 600" preserveAspectRatio="none">
      <circle r="1.6" fill="#72D7FF">
        <animateMotion dur="26s" repeatCount="indefinite" path="M -20 120 Q 800 60 1620 180"/>
        <animate attributeName="opacity" values="0.2;1;0.2" dur="1.4s" repeatCount="indefinite"/>
      </circle>
      <circle r="1.3" fill="#ffffff">
        <animateMotion dur="34s" begin="6s" repeatCount="indefinite" path="M 1620 200 Q 800 130 -20 260"/>
        <animate attributeName="opacity" values="0.1;0.9;0.1" dur="1.8s" repeatCount="indefinite"/>
      </circle>
      <circle r="1.1" fill="#72D7FF">
        <animateMotion dur="42s" begin="14s" repeatCount="indefinite" path="M -20 80 Q 800 40 1620 100"/>
        <animate attributeName="opacity" values="0.2;1;0.2" dur="1.2s" repeatCount="indefinite"/>
      </circle>
    </svg>

    <!-- Ground shimmer. It used to START at 0.16 alpha with screen blending, which drew a
         hard bright line across the full width at its top edge, 90px above the bottom, with
         a visibly lighter band below it. Any layer that blends must start transparent. -->
    <div class="city-abs" style="left:0; right:0; bottom:0; height:120px;
      background: linear-gradient(180deg, transparent 0%, rgba(114,215,255,0.10) 45%, rgba(114,215,255,0.05) 72%, transparent 100%);
      animation: water-shimmer 6s ease-in-out infinite; mix-blend-mode: screen;"></div>
    <div class="city-abs" style="left:0; right:0; bottom:0; height:64px;
      background: linear-gradient(180deg, transparent, rgba(2,4,7,0.55));"></div>
  `;
})();

/* ---------- 12. Shared icon set (inline SVG, lucide-style) ---------- */
function icon(name, size = 16, style = "") {
  const paths = {
    penline: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    radar: '<path d="M19.07 4.93A10 10 0 0 0 6.99 3.34"/><path d="M4 6h.01M2.29 9.62a10 10 0 1 0 19.02-1.27"/><path d="M16.24 7.76a6 6 0 1 0-8.01 8.91"/><path d="M12 18h.01M17.99 11.66a6 6 0 0 1-2.22 5.01"/><circle cx="12" cy="12" r="2"/><path d="m13.41 10.59 5.66-5.66"/>',
    code: '<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>',
    book: '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    sparkles: '<path d="M9.94 15.5 8.5 14.06 2.37 12.48a.5.5 0 0 1 0-.96L8.5 9.94 9.94 8.5l1.58-6.13a.5.5 0 0 1 .96 0L14.06 8.5l1.44 1.44 6.13 1.58a.5.5 0 0 1 0 .96l-6.13 1.58-1.44 1.44-1.58 6.13a.5.5 0 0 1-.96 0z"/>',
    zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
    branch: '<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${style ? ` style="${style}"` : ""}>${paths[name] || ""}</svg>`;
}

/* Activity heatmap: hour-of-day across, one row per agent, last 7 days, local time.
   A grid reads far better than a flat strip, because you can see WHO is busy WHEN. sqrt scaling so a single event still glows, and a zero cell
   stays dark: this is a literal picture of when the team works, never filler.
   Also fills the real summary line under the page title. */
const HEAT_BASE = "rgba(6,11,20,0.92)";

function heatCell(count, max, tip) {
  if (!count) return `<div class="heat-cell" title="${esc(tip)}"></div>`;
  const t = Math.sqrt(count / Math.max(1, max));
  const pct = Math.round(22 + 78 * t);
  const glow = t > 0.65 ? `; box-shadow: 0 0 ${Math.round(11 * t)}px rgba(255,184,77,0.5)` : "";
  return `<div class="heat-cell on" title="${esc(tip)}"
    style="background: color-mix(in oklab, var(--hud-amber) ${pct}%, ${HEAT_BASE})${glow}"></div>`;
}

function renderCrewHeat() {
  const summary = document.getElementById("roster-summary");
  if (summary && STATE) {
    const tot = (STATE.sessions && STATE.sessions.totals) || {};
    const tasks = CREW.reduce((a, c) => a + (c.tasks || 0), 0);
    summary.innerHTML = [
      plural(CREW.length, "agent"),
      plural(tot.sessions || 0, "session"),
      `${short(tot.messages || 0)} messages`,
      plural(tasks, "logged task"),
      `${short(tot.tokens || 0)} tokens`,
    ].map((s) => `<span>${esc(s)}</span>`).join("");
  }

  const host = document.getElementById("crew-heat");
  const meta = document.getElementById("heat-meta");
  const h = STATE && STATE.heatmap;
  if (!host || !h || !(h.rows || []).length) return;

  if (meta) {
    const peak = (h.peak_hour === null || h.peak_hour === undefined)
      ? "no activity yet"
      : `peak ${String(h.peak_hour).padStart(2, "0")}:00`;
    meta.textContent = `${plural(h.total_events || 0, "event")} · ${peak}`;
  }

  const head = `
    <div class="heat-row heat-head">
      <div></div>
      ${Array.from({ length: 24 }, (_, hh) =>
        `<div class="heat-hour">${hh % 3 === 0 ? hh + "h" : ""}</div>`).join("")}
      <div class="heat-hour">total</div>
    </div>`;

  const rows = h.rows.map((r, i) => {
    const accent = ACCENTS[i % ACCENTS.length];
    return `
    <div class="heat-row">
      <div class="heat-agent">
        <span class="heat-glyph" style="color:${accent}; border-color:${accent}44">
          ${icon(CREW_ICONS[r.key] || "radar", 12)}
        </span>
        <span class="heat-name">${esc(r.name)}</span>
      </div>
      ${r.counts.map((c, hh) => heatCell(c, h.max,
        `${r.name} · ${String(hh).padStart(2, "0")}:00-${String((hh + 1) % 24).padStart(2, "0")}:00 · ${c} event${c === 1 ? "" : "s"}`)).join("")}
      <div class="heat-total${r.total ? " on" : ""}">${r.total}</div>
    </div>`;
  }).join("");

  const legend = `
    <div class="heat-foot">
      <span class="heat-axis-label">hour of day →</span>
      <span class="heat-scale">
        <span>less</span>
        <span class="heat-cell"></span>
        ${[35, 60, 100].map((pc) =>
          `<span class="heat-cell on" style="background: color-mix(in oklab, var(--hud-amber) ${pc}%, ${HEAT_BASE})"></span>`).join("")}
        <span>more</span>
      </span>
    </div>`;

  host.innerHTML = head + rows + legend;
}

/* ---------- 14. Operations page (real feed + real stats) ---------- */
function renderOps() {
  const rows = document.getElementById("ops-rows");
  const stats = document.getElementById("ops-stats");
  if (!rows || !stats) return;

  rows.innerHTML = OPS.length ? OPS.map((o, i) => `
    <div class="ops-row" style="${rise(0.2 + i * 0.06)}">
      <span class="ops-time">${esc(o.t)}</span>
      <span class="ops-agent">${esc(o.agent)}</span>
      <span class="ops-op">${esc(o.op)}</span>
      <span class="ops-state ${esc((o.state || "").toLowerCase())}">${esc(o.state)}</span>
    </div>`).join("") : `
    <div class="ops-row">
      <span class="ops-time">--:--:--</span>
      <span class="ops-agent">\u2014</span>
      <span class="ops-op">No operations recorded yet</span>
      <span class="ops-state queued">EMPTY</span>
    </div>`;

  const t = (STATE && STATE.sessions && STATE.sessions.totals) || {};
  const models = (STATE && STATE.sessions && STATE.sessions.by_model) || [];
  const cards = [
    { k: "Events \u00b7 13h", v: String(sum(HOURLY)), d: `peak ${(STATE && STATE.hourly_peak) || 0}/h` },
    { k: "Sessions", v: num(t.sessions || 0), d: `${t.sessions_24h || 0} in last 24h` },
    { k: "Messages", v: num(t.messages || 0), d: `${num(t.tool_calls || 0)} tool calls` },
    { k: "Tokens", v: short(t.tokens || 0), d: models.length ? esc(models[0].model) : "no model recorded" },
  ];
  stats.innerHTML = cards.map((s, i) => `
    <div class="stat-card hud-panel" style="${rise(0.3 + i * 0.08)}">
      <div class="k">${s.k}</div><div class="v">${s.v}</div><div class="d">${s.d}</div>
    </div>`).join("");
}

/* ---------- 13. Agent roster: the team as an orbital system ----------
   Scylax is the core; each specialist rides its own ring with sweep = share of crew
   activity, a faint track behind it, and a marker at the hour it last worked. Selecting
   an agent fills the dossier beside it. Chosen over a card grid after building three
   alternatives side by side and comparing them live. */
let PICK = "default";

/* The most recent real operation for an agent, used for "last seen" and the orbit marker. */
function lastOp(name) {
  return (OPS || []).find((o) => o.agent === name) || null;
}
function agentHours(key) {
  const rows = (STATE && STATE.heatmap && STATE.heatmap.rows) || [];
  const row = rows.find((r) => r.key === key);
  return row ? row.counts : [];
}

/* ---- C1: orbital command ---------------------------------------------------------- */
function polar(cx, cy, r, deg) {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}
function arcPath(cx, cy, r, startDeg, sweepDeg) {
  const s = polar(cx, cy, r, startDeg);
  const e = polar(cx, cy, r, startDeg + sweepDeg);
  const large = sweepDeg > 180 ? 1 : 0;
  return `M ${s[0].toFixed(1)} ${s[1].toFixed(1)} A ${r} ${r} 0 ${large} 1 ${e[0].toFixed(1)} ${e[1].toFixed(1)}`;
}

function renderRoster() {
  const stage = document.getElementById("roster-orbit");
  if (!stage || !CREW.length) return;

  const core = CREW[0];                       // Scylax, the chief of staff, is the core
  const ring = CREW.slice(1);
  const S = 560, C = S / 2;
  const radii = [118, 164, 210];

  let svg = `<svg viewBox="0 0 ${S} ${S}" class="orbit-svg">
    <defs>
      <radialGradient id="orb-core" cx="42%" cy="38%" r="70%">
        <stop offset="0%" stop-color="rgba(255,184,77,0.30)"/>
        <stop offset="60%" stop-color="rgba(255,184,77,0.06)"/>
        <stop offset="100%" stop-color="transparent"/>
      </radialGradient>
    </defs>`;

  // faint full tracks, so a short arc is legible as "a fraction of the whole"
  radii.forEach((r) => {
    svg += `<circle cx="${C}" cy="${C}" r="${r}" fill="none" stroke="rgba(255,255,255,0.055)" stroke-width="1"/>`;
  });

  // With more agents than rings, later agents share a ring; each one on a ring gets its own
  // start angle so their arcs and labels sit apart instead of on top of each other.
  const perRing = Math.ceil(ring.length / radii.length) || 1;
  ring.forEach((a, i) => {
    const r = radii[i % radii.length];
    const start = Math.floor(i / radii.length) * (360 / perRing);
    const accent = ACCENTS[(i + 1) % ACCENTS.length];
    const sweep = Math.min(360 / perRing - 24, Math.max(6, (a.share || 0) * 3.6));   // share% of the circle
    const active = a.state === "EXECUTING" || a.state === "ACTIVE";
    svg += `<path d="${arcPath(C, C, r, start, sweep)}" fill="none" stroke="${accent}"
      stroke-width="${a.key === PICK ? 9 : 6}" stroke-linecap="round"
      opacity="${a.key === PICK ? 1 : 0.72}"
      style="filter: drop-shadow(0 0 ${active ? 10 : 5}px ${accent}${active ? "" : "88"})"
      class="orbit-arc" data-pick="${esc(a.key)}"/>`;

    // marker at the hour of that agent's most recent real operation
    const op = lastOp(a.name);
    if (op && /^\d{2}:/.test(op.t || "")) {
      const hour = parseInt(op.t.slice(0, 2), 10);
      const p = polar(C, C, r, (hour / 24) * 360);
      svg += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3.4" fill="${accent}"
        style="filter: drop-shadow(0 0 6px ${accent})"><title>${esc(a.name)} last seen ${esc(op.t)}</title></circle>`;
    }

    // label sitting just past the end of the arc
    const lp = polar(C, C, r, start + sweep + 7);
    svg += `<text x="${lp[0].toFixed(1)}" y="${lp[1].toFixed(1)}" class="orbit-label"
      data-pick="${esc(a.key)}" fill="${accent}">${esc(a.name)} ${a.share}%</text>`;
  });

  const coreActive = core.state === "EXECUTING" || core.state === "ACTIVE";
  svg += `<circle cx="${C}" cy="${C}" r="96" fill="url(#orb-core)"/>
    <circle cx="${C}" cy="${C}" r="66" fill="rgba(4,8,16,0.92)" stroke="${ACCENTS[0]}"
      stroke-width="${core.key === PICK ? 2 : 1.2}" data-pick="${esc(core.key)}" class="orbit-core"
      style="filter: drop-shadow(0 0 ${coreActive ? 16 : 8}px rgba(255,184,77,0.5))"/>
    <text x="${C}" y="${C - 8}" class="orbit-core-name" data-pick="${esc(core.key)}">${esc(core.name)}</text>
    <text x="${C}" y="${C + 12}" class="orbit-core-sub" data-pick="${esc(core.key)}">${core.share}% of activity</text>
    <text x="${C}" y="${C + 30}" class="orbit-core-sub" data-pick="${esc(core.key)}">${esc(core.state)}</text>
  </svg>`;
  stage.innerHTML = svg;

  /* Centring only: crop the viewBox to the artwork's real ink so flex-centring lines up
     what you see, not an SVG box padded with empty space. This does not change the orbit
     drawing itself. Re-run once webfonts settle, since the first pass measures the labels
     with fallback metrics. */
  const tighten = () => {
    const el = stage.querySelector("svg");
    if (!el) return;
    let bb;
    try { bb = el.getBBox(); } catch (e) { return; }
    if (bb && bb.width > 10 && bb.height > 10) {
      const pad = 10;
      el.setAttribute("viewBox",
        `${(bb.x - pad).toFixed(1)} ${(bb.y - pad).toFixed(1)} ${(bb.width + pad * 2).toFixed(1)} ${(bb.height + pad * 2).toFixed(1)}`);
    }
  };
  requestAnimationFrame(tighten);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(tighten);

  renderAgentDots();
  renderRosterDossier();
}

/* The dossier is wide, so it carries everything real we hold on an agent: identity,
   six figures, its own hour-of-day profile, its recent operations and its newest session.
   Nothing here is derived from anything but /api/state. */
/* The dossier's right column flips between the agent's stats and a live chat with that
   agent. The chat reuses the SAME state as the Comms tab (CHAT_LOG / CHAT_BUSY / sendChat),
   so there is one source of truth and a conversation started here continues there. */
let DOS_FLIPPED = false;

/* ---------- Schedule: standing orders the CREW created ----------
   Every job here was made by an agent because you asked for something recurring. You can
   run one now, pause it, resume it, or delete it. Actions go through `hermes cron` on the
   server; nothing is faked client-side, and the list re-reads after every action so what is
   on screen is always what the scheduler actually holds. */
let CRON = [];

function renderSchedule() {
  const host = document.getElementById("cron-list");
  const sum = document.getElementById("cron-summary");
  if (!host) return;
  fetch("/api/cron", { cache: "no-store" }).then((r) => r.json()).then((d) => {
    CRON = d.jobs || [];
    const live = CRON.filter((j) => j.enabled).length;
    if (sum) sum.textContent = CRON.length
      ? `${CRON.length} scheduled job${CRON.length === 1 ? "" : "s"} · ${live} active`
      : "nothing scheduled";
    if (!CRON.length) {
      host.innerHTML = `<div class="cron-empty">
        No standing orders yet.<br><br>
        This page fills up when you ask an agent for something recurring — for example
        <em>"summarise my unread mail every morning at 8"</em>. The agent creates the job and it
        appears here, where you can pause or remove it.</div>`;
      return;
    }
    host.innerHTML = CRON.map((j) => {
      const paused = !j.enabled;
      const failed = (j.last_status || "").toLowerCase().indexOf("fail") >= 0 || j.last_error;
      return `<div class="cron-job${paused ? " paused" : ""}">
        <div>
          <div class="cron-name">${esc(j.name)}</div>
          <div class="cron-when">${esc(j.english)}${paused ? " · paused" : ""}</div>
          ${j.prompt ? `<div class="cron-prompt">${esc(j.prompt)}</div>` : ""}
          <div class="cron-meta">
            ${j.next_run_at ? `<span>next ${esc(String(j.next_run_at).replace("T", " ").slice(0, 16))}</span>` : ""}
            ${j.last_run_at ? `<span>last ${esc(String(j.last_run_at).replace("T", " ").slice(0, 16))}</span>` : "<span>never run</span>"}
            ${j.deliver ? `<span>to ${esc(j.deliver)}</span>` : ""}
            ${failed ? `<span class="bad">${esc(j.last_error || j.last_status)}</span>` : ""}
          </div>
        </div>
        <div class="cron-btns">
          <button type="button" class="cron-btn" data-cron="run" data-id="${esc(j.id)}">run now</button>
          <button type="button" class="cron-btn" data-cron="${paused ? "resume" : "pause"}" data-id="${esc(j.id)}">${paused ? "resume" : "pause"}</button>
          <button type="button" class="cron-btn danger" data-cron="delete" data-id="${esc(j.id)}">delete</button>
        </div>
      </div>`;
    }).join("");
  }).catch(() => { if (sum) sum.textContent = "could not read the schedule"; });
}

/* A short-lived notice, top-centre. Used when something finishes that the user is not
   necessarily looking at - a cron run in particular, whose only other signal was a Telegram
   message arriving somewhere else entirely. */
function toast(message, kind) {
  const host = document.getElementById("toast-host");
  if (!host) return;
  const el = document.createElement("div");
  el.className = "toast" + (kind === "bad" ? " bad" : kind === "good" ? " good" : "");
  el.innerHTML = `<span class="toast-dot"></span><span class="toast-text">${esc(message)}</span>`;
  host.appendChild(el);
  const kill = () => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 240);
  };
  el.addEventListener("click", kill);
  setTimeout(kill, 6500);
}

/* `hermes cron run` does not run the job inline - it marks it to fire on the scheduler's next
   tick. So "did it finish?" cannot be answered by the POST's response. We snapshot last_run_at
   before asking, then poll until it MOVES, which is the job's own record of having completed.
   Without this the button did nothing visible and the only evidence was a Telegram message
   arriving somewhere else. */
function watchCronRun(jobId, button, beforeRunAt) {
  const started = Date.now();
  const LIMIT = 240000;                 // 4 min, then stop claiming to know
  const tick = () => {
    fetch("/api/cron", { cache: "no-store" }).then((r) => r.json()).then((d) => {
      const job = (d.jobs || []).find((j) => j.id === jobId);
      if (!job) return;
      const moved = job.last_run_at && job.last_run_at !== beforeRunAt;
      if (moved) {
        const failed = (job.last_status || "").toLowerCase().indexOf("ok") < 0 || job.last_error;
        if (button) {
          button.textContent = failed ? "failed" : "completed";
          button.classList.remove("working");
          button.classList.add("done");
        }
        toast(failed ? `${job.name} failed — ${job.last_error || job.last_status}` : `${job.name} completed`,
              failed ? "bad" : "");
        // Let the result sit for a moment, then put the row back to its resting state.
        setTimeout(() => renderSchedule(), 3500);
        return;
      }
      if (Date.now() - started > LIMIT) {
        if (button) { button.textContent = "still running"; button.classList.remove("working"); }
        toast(`${job.name} is taking longer than usual — it will still deliver when it finishes`, "bad");
        setTimeout(() => renderSchedule(), 4000);
        return;
      }
      setTimeout(tick, 3000);
    }).catch(() => setTimeout(tick, 5000));
  };
  setTimeout(tick, 2500);
}

document.addEventListener("click", function (e) {
  const b = e.target.closest("[data-cron]");
  if (!b) return;
  const action = b.getAttribute("data-cron");
  const id = b.getAttribute("data-id");
  // Deleting a standing order is not undoable from here, so it asks first. Pause is the
  // reversible option and deliberately sits next to it.
  if (action === "delete") {
    const job = CRON.find((j) => j.id === id);
    if (!window.confirm(`Delete "${job ? job.name : id}"? This cannot be undone — pause it instead if you might want it back.`)) return;
  }
  const job = CRON.find((j) => j.id === id);
  const beforeRunAt = job ? job.last_run_at : null;
  b.disabled = true;
  if (action === "run") { b.textContent = "running"; b.classList.add("working"); }
  fetch(`/api/cron/action?action=${encodeURIComponent(action)}&id=${encodeURIComponent(id)}`, { method: "POST" })
    .then((r) => r.json())
    .then((res) => {
      if (!res.ok) {
        toast(`could not ${action} that job${res.message ? " — " + res.message : ""}`, "bad");
        renderSchedule();
        return;
      }
      if (action === "run") {
        toast(`${job ? job.name : "job"} queued — waiting for the scheduler`);
        watchCronRun(id, b, beforeRunAt);   // the row is NOT re-rendered, so the button survives
      } else {
        if (action === "delete") toast(`${job ? job.name : "job"} deleted`);
        renderSchedule();
      }
    })
    .catch(() => { toast("that action did not reach the server", "bad"); renderSchedule(); });
});

/* ---------- Library: what the team has written ----------
   Agents save long-form work as markdown under content/<agent>/. This lists the shelves and
   renders a chosen document. The markdown renderer below is deliberately small — headings,
   emphasis, lists, tables, quotes, code and links — because that is exactly the subset the
   agents are told to use in their operating rule. */

function mdToHtml(src) {
  const lines = String(src || "").split("\n");
  const out = [];
  let inCode = false, listType = null, inTable = false;
  const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null; } };
  const closeTable = () => { if (inTable) { out.push("</tbody></table>"); inTable = false; } };
  const inline = (t) => esc(t)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(/_([^_\n]+)_/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+|obsidian:\/\/open\?[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  for (let raw of lines) {
    const line = raw.replace(/\s+$/, "");
    if (line.trim().startsWith("```")) {
      closeList(); closeTable();
      out.push(inCode ? "</code></pre>" : "<pre><code>");
      inCode = !inCode; continue;
    }
    if (inCode) { out.push(esc(raw)); continue; }
    if (!line.trim()) { closeList(); closeTable(); continue; }

    const tbl = line.trim().match(/^\|(.+)\|$/);
    if (tbl) {
      const cells = tbl[1].split("|").map((c) => c.trim());
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;   // the |---| separator row
      closeList();
      if (!inTable) { out.push("<table><tbody>"); inTable = true; }
      const isHead = out[out.length - 1] === "<table><tbody>";
      out.push("<tr>" + cells.map((c) => isHead ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`).join("") + "</tr>");
      continue;
    }
    closeTable();

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) { closeList(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue; }
    if (/^>\s?/.test(line)) { closeList(); out.push(`<blockquote>${inline(line.replace(/^>\s?/, ""))}</blockquote>`); continue; }
    const ul = line.match(/^\s*[-*]\s+(.*)$/);
    if (ul) { if (listType !== "ul") { closeList(); out.push("<ul>"); listType = "ul"; } out.push(`<li>${inline(ul[1])}</li>`); continue; }
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) { if (listType !== "ol") { closeList(); out.push("<ol>"); listType = "ol"; } out.push(`<li>${inline(ol[1])}</li>`); continue; }
    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList(); closeTable();
  if (inCode) out.push("</code></pre>");
  return out.join("\n");
}

/* ---------- Library ----------
   Shelves and filters left, the document centre, its metadata right. Everything shown is
   measured from the file itself - word count, sections, size, timestamps. Nothing is
   inferred, and there are deliberately no invented "tags" or storage quota. */
let LIB = { agent: null, file: null, doc: null, filter: "all", q: "", find: "" };
let LIB_DATA = { shelves: [], total: 0 };
const LIB_RECENT_KEY = "Scylax-lib-recent";

function libRecent() {
  try { return JSON.parse(localStorage.getItem(LIB_RECENT_KEY) || "[]"); } catch (e) { return []; }
}
function libRemember(agent, file, title) {
  const list = libRecent().filter((r) => !(r.agent === agent && r.file === file));
  list.unshift({ agent, file, title, at: Date.now() });
  try { localStorage.setItem(LIB_RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch (e) {}
}
function libAgo(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return Math.round(s / 60) + "m ago";
  if (s < 86400) return Math.round(s / 3600) + "h ago";
  return Math.round(s / 86400) + "d ago";
}
function libKB(b) { return b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB"; }
function libDate(iso, withTime) {
  if (!iso) return "—";
  const d = new Date(iso);
  const day = d.toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" });
  return withTime ? day + " at " + d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : day;
}
function libAgentName(key) { if (key === "you") return "You"; const c = CREW.find((x) => x.key === key); return c ? c.name : key; }

function libAllDocs() {
  return LIB_DATA.shelves.flatMap((sh) => sh.docs.map((d) => ({ ...d, agent: sh.agent })));
}
function libVisible() {
  const q = LIB.q.trim().toLowerCase();
  return libAllDocs()
    .filter((d) => LIB.filter === "all" || d.agent === LIB.filter)
    .filter((d) => !LIB.status || d.status === LIB.status)
    .filter((d) => !q || [d.title,d.file,d.excerpt].some(x => (x || "").toLowerCase().includes(q)))
    .sort((a, b) => String(b.modified || "").localeCompare(String(a.modified || "")));
}

function renderLibrary() {
  const filters = document.getElementById("lib-filters");
  if (!filters) return;
  fetch("/api/content", { cache: "no-store" }).then((r) => r.json()).then((d) => {
    LIB_DATA = { shelves: d.shelves || [], total: d.total || 0 };
    renderLibRail();
    if (!LIB_DATA.total) {
      const reader = document.getElementById("lib-doc");
      if (reader) reader.innerHTML = `<div class="lib-empty">
        <strong style="color:#fff">Nothing on the shelves yet.</strong><br><br>
        Your team is told, in their memory, to save anything long-form &mdash; a report, a plan,
        a research summary &mdash; here as a formatted document rather than leaving it in chat.
        Ask one of them for a written piece and it will appear.</div>`;
      libClearMeta();
      return;
    }
    const list = libVisible();
    if (list.length && (!LIB.file || !list.some((x) => x.agent === LIB.agent && x.file === LIB.file))) {
      openDoc(list[0].agent, list[0].file);
    } else if (LIB.file) {
      renderLibRail();
    }
  }).catch(() => {});
}

function renderLibRail() {
  const filters = document.getElementById("lib-filters");
  const recent = document.getElementById("lib-recent");
  const storage = document.getElementById("lib-storage");
  if (!filters) return;

  const counts = { all: LIB_DATA.total };
  LIB_DATA.shelves.forEach((sh) => { counts[sh.agent] = sh.count; });
  const rows = [["all", "All documents", "book"]].concat(
    LIB_DATA.shelves.map((sh) => [sh.agent, libAgentName(sh.agent), CREW_ICONS[sh.agent] || (sh.agent === "you" ? "penline" : "radar")]));
  filters.innerHTML = rows.map(([key, label, ic], i) => {
    const accent = key === "all" ? "var(--hud-amber)" : ACCENTS[Math.max(0, CREW.findIndex((c) => c.key === key)) % ACCENTS.length];
    return `<button type="button" class="lib-filter${LIB.filter === key ? " active" : ""}" data-libfilter="${esc(key)}">
        <span style="color:${accent}; display:grid; place-items:center;">${icon(ic, 13)}</span>
        ${esc(label)}<span class="count">${counts[key] || 0}</span>
      </button>`;
  }).join("");

  if (recent) {
    const rec = libRecent();
    recent.innerHTML = rec.length ? rec.map((r) => `
      <button type="button" class="lib-recent-item${LIB.file === r.file && LIB.agent === r.agent ? " active" : ""}"
              data-libopen="${esc(r.file)}" data-agent="${esc(r.agent)}">
        <span style="color:rgba(255,255,255,0.3); display:grid; place-items:start;">${icon("book", 12)}</span>
        <span style="min-width:0">
          <span class="t">${esc(r.title)}</span>
          <span class="w">${esc(libAgo(r.at))}</span>
        </span>
      </button>`).join("")
      : `<div class="lib-block-title" style="margin-left:0; opacity:0.6">nothing opened yet</div>`;
  }

  if (storage) {
    // Real numbers only: total bytes on the shelves and how they split. No invented quota -
    // there is no storage limit here to be a percentage OF.
    const all = libAllDocs();
    const bytes = all.reduce((a, d) => a + (d.bytes || 0), 0);
    const words = all.reduce((a, d) => a + (d.words || 0), 0);
    const busiest = LIB_DATA.shelves.slice().sort((a, b) => b.count - a.count)[0];
    const pct = LIB_DATA.total && busiest ? Math.round((busiest.count / LIB_DATA.total) * 100) : 0;
    storage.innerHTML = `
      <div class="lib-storage-row"><span class="lib-storage-t">On the shelves</span><span class="lib-storage-v">${libKB(bytes)}</span></div>
      <div class="lib-storage-bar"><div class="lib-storage-fill" style="width:${pct}%"></div></div>
      <div class="lib-storage-row" style="margin-top:7px">
        <span class="lib-storage-t">${LIB_DATA.total} doc${LIB_DATA.total === 1 ? "" : "s"} · ${num(words)} words</span>
        <span class="lib-storage-v">${busiest && busiest.count ? esc(libAgentName(busiest.agent)) + " " + pct + "%" : ""}</span>
      </div>`;
  }
}

// Prints the rendered document alone, in black on white, from a hidden frame so
// the dashboard itself never reaches the printer.
function libPrint(d) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
  document.body.appendChild(frame);
  const body = mdToHtml((d.text || "").replace(/^\s*#\s+.*(\r?\n)+/, ""));
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.title || d.file)}</title><style>
    body{font:12pt/1.55 Georgia,serif;color:#111;background:#fff;margin:2cm;max-width:17cm}
    h1,h2,h3,h4{font-family:system-ui,sans-serif;line-height:1.25}h1{font-size:20pt;margin:0 0 4pt}
    .meta{font:9pt system-ui,sans-serif;color:#555;margin-bottom:18pt}
    pre,code{font:9.5pt ui-monospace,Menlo,monospace;background:#f3f3f3}pre{padding:8pt;white-space:pre-wrap}
    table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:3pt 6pt}a{color:#111}img{max-width:100%}
  </style></head><body><h1>${esc(d.title || d.file)}</h1>
  <div class="meta">${esc(libAgentName(d.agent))} · ${esc(libDate(d.modified, true))} · ${num(d.words || 0)} words</div>${body}</body></html>`);
  doc.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.onafterprint = done;
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); done(); }, 50);
}

function libClearMeta() {
  const meta = document.getElementById("lib-meta");
  const foot = document.getElementById("lib-foot");
  if (meta) meta.innerHTML = "";
  if (foot) foot.innerHTML = "";
  ["lib-crumb-agent", "lib-crumb-doc"].forEach((id) => { const e = document.getElementById(id); if (e) e.textContent = ""; });
}

function openDoc(agent, file) {
  const reader = document.getElementById("lib-doc");
  if (!reader) return;
  LIB.agent = agent; LIB.file = file;
  fetch(`/api/content/read?agent=${encodeURIComponent(agent)}&file=${encodeURIComponent(file)}`, { cache: "no-store" })
    .then((r) => r.json()).then((d) => {
      if (d.error) { reader.innerHTML = `<div class="lib-empty">${esc(d.error)}</div>`; return; }
      LIB.doc = d;
      libRemember(agent, file, d.title || file);

      const crumbA = document.getElementById("lib-crumb-agent");
      const crumbD = document.getElementById("lib-crumb-doc");
      if (crumbA) crumbA.textContent = libAgentName(agent);
      if (crumbD) crumbD.textContent = d.title || file;

      // The document's own H1 becomes the page title, so drop it from the body to avoid
      // printing the same heading twice.
      let body = d.text || "";
      body = body.replace(/^\s*#\s+.*(\r?\n)+/, "");
      let html = mdToHtml(body);
      // The lookahead below protects the INSIDE of a tag but not its opening bracket, so a
      // query containing "<" wrapped every "<" in a span and the whole document rendered as
      // visible HTML. Angle brackets are not something anyone searches a document for.
      const findQ = LIB.find.trim().replace(/[<>]/g, "");
      if (findQ) {
        const q = findQ.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        html = html.replace(new RegExp("(?![^<]*>)(" + q + ")", "ig"), '<span class="lib-hit">$1</span>');
      }
      reader.innerHTML = `
        <div><span class="lib-badge">${esc(libAgentName(agent))}</span><span class="lib-badge-date">${esc(libDate(d.created))}</span></div>
        <h1>${esc(d.title || file)}</h1>
        ${html}`;
      reader.scrollTop = 0;

      const foot = document.getElementById("lib-foot");
      if (foot) foot.innerHTML = `
        <span>Last written by ${esc(libAgentName(agent))}</span>
        <span>${esc(libDate(d.modified, true))}</span>
        <span class="right">${d.read_min || 1} min read · ${num(d.words || 0)} words</span>`;

      renderLibMeta(d);
      renderLibRail();
    }).catch(() => { reader.innerHTML = `<div class="lib-empty">could not read that document</div>`; });
}

function renderLibMeta(d) {
  const host = document.getElementById("lib-meta");
  if (!host) return;
  const row = (ic, k, v) => `<div class="lib-meta-row">
      <span class="lib-meta-ico">${icon(ic, 13)}</span>
      <span class="lib-meta-k">${esc(k)}</span><span class="lib-meta-v">${esc(v)}</span>
    </div>`;
  host.innerHTML = `
    <div>
      <div class="lib-block-title" style="margin-left:0">Document details</div>
      ${row("radar", "Author", libAgentName(d.agent))}
      ${row("book", "Sections", String(d.sections || 0))}
      ${row("penline", "Words", num(d.words || 0))}
      ${row("book", "Size", libKB(d.bytes || 0))}
      ${row("radar", "Created", libDate(d.created))}
      ${row("radar", "Modified", libDate(d.modified))}
      ${row("code", "File", d.file)}
    </div>
    <div>
      <div class="lib-block-title" style="margin-left:0">Actions</div>
      <button type="button" class="lib-act" data-libact="download">${icon("book", 13)} Download .md</button>
      <button type="button" class="lib-act" data-libact="copy">${icon("penline", 13)} Copy text</button>
      <button type="button" class="lib-act" data-libact="path">${icon("code", 13)} Copy file path</button>
      <button type="button" class="lib-act" data-libact="print">${icon("book", 13)} Print</button>
      <button type="button" class="lib-act danger" data-libact="delete">${icon("radar", 13)} Delete document</button>
    </div>`;
}

(function wireLibrary() {
  document.addEventListener("click", function (e) {
    const f = e.target.closest("[data-libfilter]");
    if (f) { LIB.filter = f.getAttribute("data-libfilter"); renderLibRail();
             const first = libVisible()[0]; if (first) openDoc(first.agent, first.file); return; }
    const o = e.target.closest("[data-libopen]");
    if (o) { openDoc(o.getAttribute("data-agent"), o.getAttribute("data-libopen")); return; }
    const a = e.target.closest("[data-libact]");
    if (!a || !LIB.doc) return;
    const act = a.getAttribute("data-libact"), d = LIB.doc;
    if (act === "download") {
      const url = URL.createObjectURL(new Blob([d.text], { type: "text/markdown" }));
      const link = document.createElement("a");
      link.href = url; link.download = d.file; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      toast(`${d.file} downloaded`);
    } else if (act === "copy") {
      copyText(d.text).then(() => toast("document copied")).catch(() => toast("could not copy", "bad"));
    } else if (act === "path") {
      copyText(d.path || "").then(() => toast("path copied")).catch(() => toast("could not copy", "bad"));
    } else if (act === "print") {
      libPrint(d);
    } else if (act === "delete") {
      if (!window.confirm(`Delete "${d.title}"? It moves to data/docs-deleted, so it can still be recovered.`)) return;
      fetch(`/api/content/delete?agent=${encodeURIComponent(d.agent)}&file=${encodeURIComponent(d.file)}`, { method: "POST" })
        .then(() => { toast(`${d.file} deleted`); LIB.file = null; LIB.doc = null; libClearMeta(); renderLibrary(); })
        .catch(() => toast("delete failed", "bad"));
    }
  });
  document.addEventListener("input", function (e) {
    if (!e.target) return;
    if (e.target.id === "lib-search") { LIB.q = e.target.value; renderLibRail();
      // A query that matches nothing used to leave the last document open and the page
      // unchanged, so the search looked broken rather than empty.
      if (!libVisible().length) {
        const reader = document.getElementById("lib-doc");
        if (reader) reader.innerHTML = `<div class="lib-empty">nothing on the shelves matches ` +
          `&ldquo;${esc(e.target.value)}&rdquo;</div>`;
        // Clear FIRST, then label. libClearMeta empties the breadcrumbs too, so setting the
        // label before calling it left the trail reading "/ / " with nothing on the end.
        libClearMeta();
        const crumb = document.getElementById("lib-crumb-doc");
        if (crumb) crumb.textContent = "no match";
        return;
      }
      const first = libVisible()[0]; if (first) openDoc(first.agent, first.file); }
    if (e.target.id === "lib-find") { LIB.find = e.target.value; if (LIB.agent && LIB.file) openDoc(LIB.agent, LIB.file); }
  });
})();

document.addEventListener("click", function (e) {
  const item = e.target.closest("[data-doc]");
  if (item) { openDoc(item.getAttribute("data-agent"), item.getAttribute("data-doc")); return; }
  const del = e.target.closest("[data-libdel]");
  if (!del) return;
  const file = del.getAttribute("data-libdel"), agent = del.getAttribute("data-agent");
  if (!window.confirm(`Delete "${file}"? It moves to data/docs-deleted, so it can still be recovered.`)) return;
  fetch(`/api/content/delete?agent=${encodeURIComponent(agent)}&file=${encodeURIComponent(file)}`, { method: "POST" })
    .then(() => { LIB = { agent: null, file: null }; renderLibrary(); })
    .catch(() => renderLibrary());
});

/* ---------- Globe portrait concept ----------
   A preview, not a redesign: the wire globe is untouched and this only adds a class. Default
   is OFF, the choice is remembered per browser, and ?globe=portrait / ?globe=wire forces
   either one for a screenshot without changing what is stored. */
const GLOBE_KEY = "Scylax-globe-mode";

function setGlobeMode(mode, remember) {
  const globe = document.querySelector(".globe");
  const btn = document.getElementById("globe-flip");
  const label = document.getElementById("globe-flip-label");
  if (!globe) return;
  const on = mode === "portrait";
  globe.classList.toggle("portrait", on);
  if (btn) btn.classList.toggle("on", on);
  if (label) label.textContent = on ? "wire globe" : "portrait";
  if (remember) { try { localStorage.setItem(GLOBE_KEY, mode); } catch (e) {} }
}

(function wireGlobeFlip() {
  // Rebuilt: the portrait carries the identity better than the
  // wire globe did.
  // The wire globe is NOT deleted: every ring, pin, orbit and the satellite are still in the
  // markup, just hidden by the .portrait class. That is deliberately a better safety net than
  // a file backup - going back is one click on the switch under the globe (or ?globe=wire),
  // with no restore and no redeploy.
  // Rebuilt: the wire globe is no longer needed. The design keeps only the
  // image". The portrait is now THE homepage, not a concept behind a switch.
  //
  // The saved preference is deliberately ignored rather than read: anyone who clicked the old
  // switch to compare had "wire" written into their browser, and that would have quietly
  // overridden the new default forever. Ignoring it means the decision actually takes effect.
  //
  // ?globe=wire still forces the wire globe for a screenshot or a look back. Every ring, pin,
  // orbit and the satellite are still in the markup - hidden, not deleted - so reversing this
  // is one line, not a rebuild.
  const forced = new URLSearchParams(location.search).get("globe");
  setGlobeMode(forced === "wire" ? "wire" : "portrait", false);
  try { localStorage.removeItem(GLOBE_KEY); } catch (e) {}   // clear the stale choice
  return;

})();

/* Declared HERE, beside its only user. It used to live in the Images block, and when that block
   was removed the flag went with it while warmAvatars() stayed - so every render after the roster
   threw ReferenceError and stopped. Silently: applyState is wrapped in a catch that keeps the
   last good snapshot, so Comms and the whole Agents dossier simply rendered nothing with
   a clean console. */
let AVATARS_WARMED = false;

function warmAvatars() {
  if (AVATARS_WARMED || !CREW.length) return;
  AVATARS_WARMED = true;
  CREW.forEach((c) => { const im = new Image(); im.src = AV(c.key); });
}

/* The quick-switch rail. Same PICK + renderRoster() path the orbit arcs use, so the two stay
   in step whichever you click. */
function renderAgentDots() {
  const host = document.getElementById("agent-dots");
  if (!host || !CREW.length) return;
  host.classList.add('orbit-managed');
  host.innerHTML = CREW.map((c, i) => {
    const accent = ACCENTS[i % ACCENTS.length];
    return `<button type="button" class="agent-dot${c.key === PICK ? " active" : ""}"
              style="color:${accent}" data-pick="${esc(c.key)}"
              title="${esc(c.name)}" aria-label="${esc(c.name)}"
              aria-current="${c.key === PICK ? "true" : "false"}">
              <i></i><img class="agent-dot-face" src="${AV(c.key)}" alt="" loading="lazy" onerror="this.remove()"><span>${esc(c.name)}</span><small class="agent-dot-role">${esc(c.role || "")}</small>
            </button>`;
  }).join("");
}

/* ---------- Home: which agent the globe IS ----------
   The globe used to be Scylax and only Scylax. It now holds whoever is selected, and the
   microphone follows - so a voice turn from the home page reaches DEV or RESEARCH just as
   easily. Everything else (the stage, the waveform, the reply) is agent-agnostic already. */
let HOME_AGENT = "default";

function homeAgentName() {
  const c = CREW.find((x) => x.key === HOME_AGENT);
  return c ? c.name : "Atlas";
}

function setHomeAgent(key, { greet = true, alwaysGreet = false } = {}) {
  if (!CREW.some((c) => c.key === key)) return;
  HOME_AGENT = key;
  const img = document.getElementById("globe-portrait-img");
  if (img) img.setAttribute("href", key === "default" && !window.__CUSTOM_PORTRAITS__?.default ? "/avatar-default-cutout.png" : AV(key));
  if (greet) greetAsAgent(key, alwaysGreet);
  renderHomeCrew();
}

/* A short greeting in the agent's own voice when you switch to them. The reasoning: a system notice
   like "the globe is now DEV" is nonsense - "Hey, DEV here, what can I do for you?" is
   a person answering. It uses the line under the globe (empty at rest) and clears itself, so
   it greets without becoming permanent clutter over the team faces. */
let OWNER_NAME = "";
let GREET_TIMER = null;

let OWNER_GREETINGS = {};    // what the agent will actually SAY, from voices.json

fetch("/api/owner", { cache: "no-store" })
  .then((r) => r.json()).then((d) => {
    OWNER_NAME = (d && d.name) || "";
    // The card and the audio must agree on the WORDS. /api/owner serves the same
    // voices.json lines the speech engine reads; the hard-coded map below is only a
    // fallback for an old server, and it had already drifted for RESEARCH and ASSISTANT
    // (screen said "What should I look into?", the voice said "What do you want to know?").
    OWNER_GREETINGS = (d && d.greetings) || {};
  })
  .catch(() => {});

const GREETINGS = {
  default:   (n) => `${n}Atlas here. What do you need?`,
  dev:       (n) => `${n}DEV here. What are we building?`,
  research:  (n) => `${n}RESEARCH here. What should I look into?`,
  assistant: (n) => `${n}ASSISTANT here. What can I take off your plate?`,
};

let GREET_AUDIO = null;
let GREET_SEQ = 0;              // which greeting is current; a newer one cancels an older one
let GREET_MIC_TIMER = null;

function greetAsAgent(key, alwaysGreet = false) {
  if (!VOICE_CFG.auto_greet && !alwaysGreet) return;   // being called by name is always answered
  const card = document.getElementById("globe-greet");
  const txt = document.getElementById("globe-greet-text");
  if (!card || !txt) return;
  // Never over a live turn: if the mic is open or an agent is mid-reply, that matters more.
  if (ptt.listening || ptt.busy) return;

  const who = CREW.find((c) => c.key === key);
  const prefix = OWNER_NAME ? "Hey " + OWNER_NAME + ", " : "";
  txt.textContent = OWNER_GREETINGS[key]
    || (GREETINGS[key] || ((n) => `${n}${who ? who.name : "agent"} here. What do you need?`))(prefix);
  card.hidden = false;
  card.classList.remove("leaving");
  void card.offsetWidth;                       // restart the entrance if it is already showing

  /* The agent SAYS it. Synthesised once on the server and cached to disk, so this is a static
     file after the first play - no ElevenLabs characters spent per click, and it starts in
     milliseconds rather than waiting on a round trip to a voice engine. */
  /* Being greeted IS the start of a conversation - nobody says hello to a dashboard and then
     goes looking for a button. The shell opens now, while the agent is still talking: the
     microphone arrives, the faces step aside, the chat panel comes up empty. The mic itself
     waits for the greeting to finish, or it would hear the greeting and answer it. */
  const token = ++GREET_SEQ;
  convoBegin();
  renderConvoMic();
  renderConvoPanel();

  // THE CHECK BELONGS HERE, not at the call sites. There are four routes into the mic - the
  // clip ending, its error handler, a rejected play() promise, and a 9s stall timer - and only
  // the error handler was guarded, so on a machine with no engine the play() rejection opened
  // the mic 900ms later anyway and replaced "no speech engine here" with "did not catch that,
  // tap the globe and speak". One gate, and every route passes through it.
  const noEngineHere = () =>
    VOICE_CFG && VOICE_CFG.engine_up === false && !VOICE_CFG.el_key_present && !VOICE_CFG.google_key_present;
  const openMic = () => {
    clearTimeout(GREET_MIC_TIMER);
    if (token !== GREET_SEQ) return;                  // a different agent was picked since
    if (!ptt.convo || ptt.listening || ptt.busy) return;
    if (noEngineHere()) return;                       // no engine: this conversation is text
    pttStart();
    ptt.latched = true;
  };

  try {
    if (GREET_AUDIO) { GREET_AUDIO.onended = null; GREET_AUDIO.pause(); GREET_AUDIO.currentTime = 0; }
    if (noEngineHere()) {
      pttState(VOICE_CFG && VOICE_CFG.cloud_hosted
        ? "no cloud speech key configured — add ElevenLabs or Google TTS, or type to talk"
        : "no speech engine here — type to talk", "warn");
    } else {
      GREET_AUDIO = new Audio("/api/greeting?agent=" + encodeURIComponent(key));
      GREET_AUDIO.volume = 0.95;
      GREET_AUDIO.onended = openMic;
      GREET_AUDIO.onerror = () => {
        // The conversation used to open in full voice mode after a greeting that never played:
        // mic listening, a "speaking" state, and nothing anywhere saying this machine has no
        // engine. Said through pttState, because the conversation log is rebuilt from CHAT_LOG
        // on every render and an appended line would vanish at the next one.
        const noEngine = noEngineHere();
        pttState(noEngine ? (VOICE_CFG && VOICE_CFG.cloud_hosted
                            ? "no cloud speech key configured — add ElevenLabs or Google TTS, or type to talk"
                            : "no speech engine here — type to talk")
                          : "that greeting could not be spoken — text still works", "warn");
        // And do NOT then open the mic. Saying "no speech engine" and immediately starting a
        // listening cycle overwrote the notice 260ms later and ended on "did not catch that,
        // tap the globe and speak" - blaming the buyer for silence on a machine that cannot
        // speak or listen. A transient failure still opens it; a machine with no voice at all
        // opens in text, which is the mode it actually has.
        setTimeout(openMic, 250);     // openMic itself declines when there is no engine
      };
      // Autoplay is allowed here because this only ever runs from a click or a keypress. A
      // rejected promise costs the voice, never the greeting on screen - and the mic still opens,
      // just without waiting for a sentence that is never going to be spoken.
      const played = GREET_AUDIO.play();
      if (played && played.catch) played.catch(() => setTimeout(openMic, 800));
      // If the file stalls, do not strand the user in a conversation whose mic never opens.
      clearTimeout(GREET_MIC_TIMER);
      GREET_MIC_TIMER = setTimeout(openMic, 9000);
    }
  } catch (e) { setTimeout(openMic, 800); }

  clearTimeout(GREET_TIMER);
  GREET_TIMER = setTimeout(() => {
    card.classList.add("leaving");
    setTimeout(() => { card.hidden = true; card.classList.remove("leaving"); }, 300);
  }, 5200);
}

let HOME_CREW_SIG = "";

/* Agents on Home as a status list: who is working, who waits on you, who is blocked, and what
   on. Status comes from the Work board (home.js publishes it), falling back to the team state. */
const AGENT_STATE = {
  blocked: [0, "Blocked", "blk"], review: [1, "Waiting on you", "wait"],
  running: [2, "Working", "run"], idle: [3, "Idle", "idle"],
};
const AGENT_EMOJI = { blk: "🚧", wait: "👀", run: "⚡", idle: "💤" };
let HOME_AGENT_ROWS = [], HOME_AGENTS_SIG = "", HOME_NEED_YOU = -1;
/* What each agent would say about their own status, Slack-status style. */
const AGENT_LINE = {
  blk: (t) => `Stuck on ${t}. Could use a hand`,
  wait: (t) => `Finished ${t}. Waiting for your thumbs up`,
  run: (t) => `Heads down on ${t}`,
  idle: () => "Free right now. Got something for me?",
};
function homeConfetti() {
  const host = document.querySelector(".home-agents");
  if (!host || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const bits = ["🎉", "✨", "🙌", "🎊", "⭐"];
  for (let i = 0; i < 14; i++) {
    const b = document.createElement("span");
    b.className = "home-confetti"; b.textContent = bits[i % bits.length]; b.setAttribute("aria-hidden", "true");
    b.style.left = (8 + Math.random() * 84) + "%"; b.style.animationDelay = (Math.random() * 0.35) + "s";
    b.style.setProperty("--dx", (Math.random() * 60 - 30) + "px");
    host.appendChild(b);
    b.addEventListener("animationend", () => b.remove());
  }
}
function renderHomeAgents() {
  const list = document.getElementById("home-agents");
  if (!list || !CREW.length) return;
  const tasks = (window.__jarvisHomeWorkSnapshot && window.__jarvisHomeWorkSnapshot.tasks) || [];
  const rows = CREW.map((c) => {
    const mine = tasks.filter((t) => t.assignee === c.key);
    const pick = (s) => mine.find((t) => t.status === s);
    const task = pick("running") || pick("review") || pick("blocked");
    const key = task ? task.status : "idle";
    const [rank, label, cls] = AGENT_STATE[key] || AGENT_STATE.idle;
    return { c, task, rank, label, cls };
  }).sort((a, b) => a.rank - b.rank || CREW.indexOf(a.c) - CREW.indexOf(b.c));
  // The state snapshot lands every few seconds; only redraw when something actually changed,
  // so the faces do not blink and a hover is not interrupted.
  const sig = rows.map((r) => r.c.key + ":" + r.cls + ":" + (r.task ? r.task.id : "")).join("|") + "::" + HOME_AGENT;
  if (sig === HOME_AGENTS_SIG) return;
  HOME_AGENTS_SIG = sig;
  HOME_AGENT_ROWS = rows;
  const needYou = rows.filter((r) => r.rank < 2).length;
  const count = document.getElementById("home-agents-count");
  if (count) count.textContent = needYou ? `${needYou} need you` : "🎉 all clear";
  // What the badges mean, with how many agents are in each state.
  const legend = document.getElementById("home-agents-legend");
  if (legend) legend.innerHTML = [["blk", "blocked"], ["wait", "waiting on you"], ["run", "working"], ["idle", "free"]]
    .map(([cls, text]) => [cls, text, rows.filter((r) => r.cls === cls).length]).filter((x) => x[2])
    .map(([cls, text, n]) => `<span data-state="${cls}"><i aria-hidden="true">${AGENT_EMOJI[cls]}</i>${n} ${text}</span>`).join("");
  // The moment the last one stops needing you is worth a small celebration.
  if (HOME_NEED_YOU > 0 && needYou === 0) homeConfetti();
  HOME_NEED_YOU = needYou;
  if (list.children.length) list.classList.add("arrived");   // the pop-in plays once
  list.innerHTML = rows.map(({ c, label, cls }, i) => `
    <li style="--i:${i}"><button type="button" class="home-agent-tile${c.key === HOME_AGENT ? " is-voice" : ""}" data-homeagent="${esc(c.key)}"
        aria-label="${esc(c.name)}, ${esc(label)}. Talk to ${esc(c.name)}">
      <span class="home-agent-pic">${FACE(c.key)}<i class="home-agent-dot" data-state="${cls}" aria-hidden="true">${AGENT_EMOJI[cls] || ""}</i></span>
      <span class="home-agent-name">${esc(c.name)}</span>
    </button></li>`).join("");
  showAgentHero(HOME_AGENT);
  // The voice circle shows whoever voice is pointed at (home.css draws it behind the waveform).
  const wrap = document.getElementById("globe-wrap");
  if (wrap) {
    const small = AV(HOME_AGENT), big = /-sm\.(webp|png|jpe?g)/.test(small) ? small.replace("-sm.", ".") : small;
    wrap.style.setProperty("--voice-avatar", `url("${big}"), url("${small}")`);
  }
}
/* The card under the faces: whoever you are hovering, otherwise whoever voice is pointed at. */
function showAgentHero(key) {
  const hero = document.getElementById("home-agent-hero");
  const row = HOME_AGENT_ROWS.find((r) => r.c.key === key) || HOME_AGENT_ROWS.find((r) => r.c.key === HOME_AGENT) || HOME_AGENT_ROWS[0];
  if (!hero || !row) return;
  const { c, task, label, cls } = row;
  hero.innerHTML = `${FACE(c.key, "home-agent-hero-pic")}
    <div class="home-agent-hero-text">
      <div class="home-agent-hero-name">${esc(c.name)}${c.key === HOME_AGENT ? '<span class="home-agent-hero-tag">on voice</span>' : ""}</div>
      <div class="home-agent-hero-role">${esc(c.role || "")}</div>
      <div class="home-agent-hero-status" data-state="${cls}"><span aria-hidden="true">${AGENT_EMOJI[cls] || ""}</span> ${esc((AGENT_LINE[cls] || AGENT_LINE.idle)(task ? "“" + (task.title || task.id) + "”" : ""))}</div>
    </div>`;
}
(function () {
  const list = document.getElementById("home-agents");
  if (!list) return;
  const key = (e) => e.target.closest && e.target.closest("[data-homeagent]")?.getAttribute("data-homeagent");
  list.addEventListener("mouseover", (e) => { const k = key(e); if (k) showAgentHero(k); });
  list.addEventListener("focusin", (e) => { const k = key(e); if (k) showAgentHero(k); });
  list.addEventListener("mouseleave", () => showAgentHero(HOME_AGENT));
  // Picking someone for voice gets a wave back.
  list.addEventListener("click", (e) => {
    const tile = e.target.closest && e.target.closest(".home-agent-tile");
    const pic = tile && tile.querySelector(".home-agent-pic");
    if (!pic || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const wave = document.createElement("span");
    wave.className = "home-agent-wave"; wave.textContent = "👋"; wave.setAttribute("aria-hidden", "true");
    const box = pic.getBoundingClientRect();
    wave.style.left = (box.left + box.width / 2) + "px"; wave.style.top = box.top + "px";
    document.body.appendChild(wave);
    wave.addEventListener("animationend", () => wave.remove());
  });
  list.addEventListener("focusout", () => showAgentHero(HOME_AGENT));
})();
document.addEventListener("scylax:home-work", renderHomeAgents);

function renderHomeCrew() {
  const host = document.getElementById("home-crew");
  renderHomeAgents();
  if (!host || !CREW.length) return;
  // The state snapshot lands every 3 seconds and calls this each time. Rebuilding identical
  // markup on that cadence is wasted work, and once these faces animate in it would restart
  // the animation every 3 seconds - a permanent pulse. Only redraw when the team or the
  // selection actually differs.
  const sig = JSON.stringify(CREW.map((c) => [c.key, c.name, c.role])) + "::" + HOME_AGENT;
  if (sig === HOME_CREW_SIG) return;
  HOME_CREW_SIG = sig;
  // A redraw after the first is an agent switch: the entrance must not play again.
  if (host.children.length) host.classList.add("arrived");
  // Whoever is in the globe is the focus, so the ring is everyone else. Each keeps their CREW
  // position for the number key, whichever slot they land in.
  const ring = CREW.map((c, i) => ({ c, i })).filter(({ c }) => c.key !== HOME_AGENT);
  host.innerHTML = ring.map(({ c, i }, slot) => {
    const accent = ACCENTS[i % ACCENTS.length];
    const angle = (slot / ring.length) * 360 - 90;   // first slot at 12 o'clock
    return `<button type="button" class="home-face" style="color:${accent};--a:${angle.toFixed(2)}deg;--i:${slot}"
              data-homeagent="${esc(c.key)}"
              aria-label="Talk to ${esc(c.name)}" aria-describedby="home-orbit-info-${esc(c.key)}">
              <span class="ring"></span>
              <span class="key">${i + 1}</span>
              ${FACE(c.key)}
              <span class="nm" role="tooltip" id="home-orbit-info-${esc(c.key)}"><strong>${esc(c.name)}</strong><span>${esc(c.role || 'Team agent')}</span></span>
            </button>`;
  }).join("");
}

// Freeze immediately for reading, then ramp back to normal speed without
// resetting the animation's current position.
(function wireHomeOrbitSpeed() {
  let frame = 0;
  function sync() {
    cancelAnimationFrame(frame);
    const host = document.getElementById('home-crew');
    const orbit = host?.getAnimations().find(a => a.animationName === 'home-ring-spin');
    if (!orbit || !document.documentElement.classList.contains('immersive')) return;
    if (host.querySelector('.home-face:is(:hover, :focus-visible)')) {
      orbit.playbackRate = 0;
      return;
    }
    const initial = orbit.playbackRate;
    if (initial === 1) return;
    const start = performance.now();
    function resume(now) {
      const progress = Math.min(1, (now - start) / 700);
      const eased = progress * progress * (3 - 2 * progress);
      orbit.playbackRate = initial + (1 - initial) * eased;
      if (progress < 1) frame = requestAnimationFrame(resume);
    }
    frame = requestAnimationFrame(resume);
  }
  for (const type of ['pointerover', 'pointerout', 'focusin', 'focusout']) {
    document.addEventListener(type, event => {
      if (event.target.closest('.home-face')) {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(sync);
      }
    });
  }
})();

// Keep orbit labels inside the centre panel and the visible window.
function positionHomeCrewTooltip(face) {
  if (!face || !document.documentElement.classList.contains('immersive')) return;
  const tip = face.querySelector('.nm');
  const panel = face.closest('.col-mid');
  if (!tip || !panel) return;
  tip.style.setProperty('--tooltip-shift', '0px');
  tip.classList.remove('below');
  const bounds = panel.getBoundingClientRect();
  const left = Math.max(8, bounds.left + 8);
  const right = Math.min(innerWidth - 8, bounds.right - 8);
  tip.style.maxWidth = `${Math.max(1, right - left)}px`;
  const rect = tip.getBoundingClientRect();
  // Account for the slight scale applied to the hovered avatar itself.
  const scale = face.getBoundingClientRect().width / face.offsetWidth || 1;
  const shift = Math.max(left - rect.left, Math.min(0, right - rect.right));
  tip.style.setProperty('--tooltip-shift', `${shift / scale}px`);
  if (rect.top < Math.max(8, bounds.top + 8)) tip.classList.add('below');
}
document.addEventListener('pointerover', (event) => {
  const face = event.target.closest('.home-face');
  if (face && !face.contains(event.relatedTarget)) positionHomeCrewTooltip(face);
});
document.addEventListener('focusin', (event) => positionHomeCrewTooltip(event.target.closest('.home-face')));
const repositionHomeCrewTooltip = () => positionHomeCrewTooltip(document.querySelector('.home-face:is(:hover, :focus-visible)'));
window.addEventListener('resize', repositionHomeCrewTooltip);
document.addEventListener('scroll', repositionHomeCrewTooltip, true);

/* ---------- home keyboard ----------
   Deliberately NOT Ctrl+1..4: Chrome, Firefox and Safari all reserve those for switching
   browser tabs, and a page cannot preventDefault a browser accelerator - the tab would change
   and the agent would not. Plain digits work everywhere and are faster anyway; Alt+digit does
   the same for anyone whose fingers expect a modifier.
   Space is already hold-to-talk (see the push-to-talk block), so it is not rebound here. */
function homeVisible() {
  const v = document.querySelector('[data-view="home"]');
  return !!v && !v.hidden;
}

function typingSomewhere() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName || "";
  return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
}

/* One row per thing you can do. Alt+1..4 still works - the handler ignores the Alt modifier -
   but it is the same action as 1..4, and listing one action twice makes a reference card into
   a puzzle. */
const KEY_HINTS = [
  ["1 - 4", "talk to that agent"],
  ["Space", "hold to talk, tap to start"],
  ["Esc", "end the conversation"],
  ["?", "this list"],
];

function toggleKeyHelp(show) {
  let el = document.getElementById("kbd-help");
  if (!el) {
    el = document.createElement("div");
    el.id = "kbd-help";
    el.className = "kbd-help";
    el.innerHTML = '<div class="kbd-help-t">Keyboard</div>' + KEY_HINTS.map(
      ([k, w]) => `<div class="kbd-row"><span class="kbd">${esc(k)}</span><span>${esc(w)}</span></div>`).join("");
    document.body.appendChild(el);
  }
  const on = show === undefined ? !el.classList.contains("on") : !!show;
  el.classList.toggle("on", on);
}

document.addEventListener("keydown", function (e) {
  if (!homeVisible() || typingSomewhere()) return;
  if (e.ctrlKey || e.metaKey) return;          // leave the browser's own shortcuts alone
  if (e.key === "Escape") { toggleKeyHelp(false); if (ptt.convo) convoEnd("conversation ended"); return; }
  if (e.key === "?") { e.preventDefault(); toggleKeyHelp(); return; }
  if (e.repeat) return;
  // e.code, not e.key: on macOS Option+1 delivers "¡" (and Option+3 "£"), so reading e.key
  // made the documented Alt+number shortcut a no-op on every Mac. e.code is the physical key.
  let n = parseInt(e.key, 10);
  if (Number.isNaN(n) && /^Digit[1-9]$/.test(e.code || "")) n = parseInt(e.code.slice(5), 10);
  if (!(n >= 1 && n <= 9) || n > CREW.length) return;
  e.preventDefault();
  toggleKeyHelp(false);
  setHomeAgent(CREW[n - 1].key);               // same path a click takes, greeting included
});

document.addEventListener("click", function (e) {
  const b = e.target.closest("[data-homeagent]");
  if (!b) return;
  // No notification here on purpose. The face changing IS the confirmation - announcing it
  // in words as well is noise on an action you just took and can already see.
  setHomeAgent(b.getAttribute("data-homeagent"));
});

function renderRosterDossier() {
  warmAvatars();
  const dos = document.getElementById("roster-dossier");
  if (!dos || !CREW.length) return;
  /* While the chat face is showing, do NOT re-render the whole dossier: the snapshot
     arrives every 3s and would wipe whatever is typed in the input and reset the scroll.
     Just refresh the messages. The stats behind it catch up when it flips back. */
  if (DOS_FLIPPED && dos.querySelector(".dos-flip")) { renderDossierChat(); return; }
  const i = Math.max(0, CREW.findIndex((c) => c.key === PICK));
  const a = CREW[i] || CREW[0];
  const accent = ACCENTS[i % ACCENTS.length];
  const mix = a.mix || {};
  const hours = agentHours(a.key);
  const hMax = Math.max(...hours, 1);
  const hTotal = hours.reduce((x, y) => x + y, 0);
  const peak = hTotal ? hours.indexOf(Math.max(...hours)) : null;
  const ops = (OPS || []).filter((o) => o.agent === a.name).slice(0, 5);
  const sess = (((STATE || {}).sessions || {}).recent || []).filter((s) => s.agent === a.key)[0];

  const figs = [
    [a.share + "%", "share of activity"],
    [short(a.sessions), "sessions", a.sessions],
    [short(a.messages), "messages", a.messages],
    [short(a.tokens), "tokens", a.tokens],
    [short(a.tasks), "logged tasks", a.tasks],
    [short(a.events), "events \u00b7 80h", a.events],
  ];
  const rows = [
    ["Last observed model", esc(a.runtimeModel?.model || "Not yet observed") +
      (a.runtimeModel?.provider ? " · " + esc(a.runtimeModel.provider) : "") +
      (a.runtimeModel?.status === "fallback" ? ' <strong class="runtime-model-status">Fallback</strong>' :
        a.runtimeModel?.status === "different" ? ' <strong class="runtime-model-status">Different model</strong>' : "")],
    ["Configured model", esc(a.configuredModel || a.model || "Not set")],
    ["Channel", esc(a.channel) + (a.telegram ? " \u00b7 live thread" : "")],
    ["Own session store", a.reachable ? "yes" : "not created yet"],
    ["Outcomes", `${mix.completed || 0} done \u00b7 ${mix.running || 0} running \u00b7 ${mix.failed || 0} failed`],
    ["Peak hour", peak === null ? "no activity yet" : String(peak).padStart(2, "0") + ":00"],
  ];

  dos.innerHTML = `
    <div class="dos-grid has-portrait">
      <!-- PORTRAIT COLUMN. A band of its own down the left of the card, full height, so the
           face is actually legible instead of a crushed thumbnail. If the agent has no image
           the onerror handler removes the whole column and the grid falls back to two, so a
           faceless agent looks intentional rather than gappy. -->
      <div class="dos-portrait">
        <img src="${AV(a.key)}" alt="${esc(a.name)}"
             onerror="var g=this.closest('.dos-grid'); if(g){g.classList.remove('has-portrait');} var c=this.closest('.dos-portrait'); if(c){c.remove();}">
        <span class="dos-portrait-tag" style="color:var(--hud)">${esc(a.code)}</span>
      </div>
      <div class="dos-col">
        <div class="dos-head">
          <span class="dos-code">${esc(a.code)} \u00b7 ${esc(a.role)}</span>
          <span class="status-pill ${pillClass(a.state)}"><span class="dot"></span><span>${esc(a.state)}</span></span>
        </div>
        <div class="dos-name" style="color:var(--hud-amber)">${esc(a.name)}</div>
        <p class="dos-brief">${esc(a.tagline)}</p>
        <div class="dos-figs">
          ${figs.map(([v, k, exact]) => `<div><div class="dos-fig"${
            typeof exact === "number" ? ` title="${num(exact)}"` : ""}>${v}</div><div class="dos-k">${k}</div></div>`).join("")}
        </div>
        ${rows.map(([k, v]) => `<div class="dos-row"><span class="meter-label">${k}</span><span>${v}</span></div>`).join("")}
        <button class="btn-dispatch dos-btn" data-flip="comms" data-flip-agent="${esc(a.key)}"${DOS_FLIPPED ? " disabled" : ""}>Chat with ${esc(a.name)}</button>
      </div>

      <div class="dos-col dos-flip" data-flipped="false">
      <div class="dos-face dos-face-front">
        <div class="meter-head">
          <span class="meter-label">Hour of day \u00b7 last 7 days</span>
          <span class="meter-value">${plural(hTotal, "event")}</span>
        </div>
        <div class="dos-hours">
          ${hours.map((v, h) => `<div class="dos-hour${v ? " on" : ""}" title="${String(h).padStart(2, "0")}:00 \u00b7 ${v} event${v === 1 ? "" : "s"}"
            style="${v ? `--v:${Math.round(30 + 70 * Math.sqrt(v / hMax))}%;background: color-mix(in oklab, ${accent} ${Math.round(30 + 70 * Math.sqrt(v / hMax))}%, rgba(6,11,20,0.92))` : ""}"></div>`).join("")}
        </div>
        <div class="dos-hour-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>

        <div class="meter-label dos-section">Recent operations</div>
        <div class="dos-ops">
          ${ops.length ? ops.map((o) => `
            <div class="dos-op">
              <span>${esc(o.t)}</span>
              <span>${esc(o.op)}</span>
              <span class="ops-state ${esc((o.state || "").toLowerCase())}">${esc(o.state)}</span>
            </div>`).join("")
            : `<div class="dos-op muted"><span>--:--</span><span>Nothing recorded for this agent yet</span><span></span></div>`}
        </div>

        <div class="meter-label dos-section">Newest session</div>
        ${sess ? `
          <div class="dos-sess">
            <div class="dos-sess-title">${esc(sess.title || (sess.source + " session"))}</div>
            <div class="dos-sess-meta">${esc(sess.source)} \u00b7 ${esc(sess.model || "unknown model")} \u00b7
              ${plural(sess.messages || 0, "message")} \u00b7 ${num(sess.tokens)} tokens</div>
            <div class="dos-sess-id">${esc(sess.id)}</div>
          </div>`
          : `<div class="dos-op muted"><span></span><span>No session yet</span><span></span></div>`}
      </div>

      <div class="dos-face dos-face-back">
        <div class="dchat-head">
          <div>
            <div class="dchat-who">${esc(a.name)}</div>
            <div class="dchat-sub" id="dchat-sub">live turn \u00b7 spends tokens</div>
          </div>
          <div class="dchat-tools">
            <span class="chat-state" id="dchat-state">idle</span>
            <button type="button" class="task-btn" data-flip="stats" title="Back to the agent's stats">\u2190 stats</button>
          </div>
        </div>
        <div class="dchat-log" id="dchat-log"></div>
        <form class="dchat-input" id="dchat-form" autocomplete="off">
          <input id="dchat-text" type="text" placeholder="Message ${esc(a.name)}" aria-label="Message ${esc(a.name)}" />
          <button type="submit" class="btn-dispatch" id="dchat-send">Send</button>
        </form>
      </div>
      </div>
    </div>`;
  if (DOS_FLIPPED) {
    const flip = dos.querySelector(".dos-flip");
    if (flip) flip.setAttribute("data-flipped", "true");
    renderDossierChat();
  }
}

/* Renders the flipped chat face. Same CHAT_LOG the Comms tab uses, so a conversation
   started here shows up there and vice versa. */
function renderDossierChat() {
  const log = document.getElementById("dchat-log");
  if (!log) return;
  const key = PICK;
  const a = CREW.find((c) => c.key === key) || CREW[0];
  const meta = CHAT_META[key] || {};
  const state = document.getElementById("dchat-state");
  const sub = document.getElementById("dchat-sub");
  const send = document.getElementById("dchat-send");
  const input = document.getElementById("dchat-text");
  if (state) state.textContent = CHAT_BUSY[key] ? "thinking" : "idle";
  if (sub) {
    sub.textContent = meta.session
      ? (meta.telegram ? "live telegram thread \u00b7 spends tokens" : "live session \u00b7 spends tokens")
      : "no session yet \u00b7 the first message starts one";
  }
  if (send) send.disabled = !!CHAT_BUSY[key];
  if (input && a) input.placeholder = "Message " + a.name;

  const msgs = CHAT_LOG[key] || [];
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.innerHTML = msgs.length
    ? msgs.map((m) => `<div class="chat-msg ${m.role === "user" ? "user" : "agent"}${m.pending ? " pending" : ""}">${esc(m.text)}</div>`).join("")
    : `<div class="chat-empty">No messages in this session yet</div>`;
  if (atBottom) log.scrollTop = log.scrollHeight;
}

function flipDossier(to, agentKey) {
  const dos = document.getElementById("roster-dossier");
  const flip = dos && dos.querySelector(".dos-flip");
  if (!flip) return;
  if (to === "comms") {
    if (agentKey && agentKey !== PICK) { PICK = agentKey; renderRoster(); }
    DOS_FLIPPED = true;
    const f = document.querySelector("#roster-dossier .dos-flip");
    if (f) f.setAttribute("data-flipped", "true");
    const btn = document.querySelector("#roster-dossier .dos-btn");
    if (btn) btn.disabled = true;
    loadChat(PICK);                      // pulls this agent's real history
    renderDossierChat();
    const input = document.getElementById("dchat-text");
    if (input) setTimeout(() => input.focus(), 380);
  } else {
    DOS_FLIPPED = false;
    flip.setAttribute("data-flipped", "false");
    renderRosterDossier();               // stats face refreshed with the latest snapshot
  }
}

document.addEventListener("click", function (e) {
  const f = e.target.closest("[data-flip]");
  if (!f) return;
  flipDossier(f.getAttribute("data-flip"), f.getAttribute("data-flip-agent"));
});

document.addEventListener("submit", function (e) {
  if (e.target && e.target.id === "dchat-form") {
    e.preventDefault();
    const input = document.getElementById("dchat-text");
    if (!input) return;
    const text = input.value.trim();
    input.value = "";
    sendChat(text, PICK);
  }
});

/* one delegated picker for the roster */
document.addEventListener("click", function (e) {
  const p = e.target.closest("[data-pick]");
  if (!p) return;
  PICK = p.getAttribute("data-pick");
  renderRoster();
});

/* ---------- 15d. Push to talk ----------
   Hold the button (or hold Space), speak, release. The browser transcribes, the text goes to
   Scylax as a normal chat turn, and his reply is spoken back. Browser-native on purpose: no
   API cost and nothing to install. Requires a secure context: an HTTPS url, or localhost.
   Cannot be tested headlessly (no microphone), so the wiring is verified by structure only. */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
// Set once the browser's recogniser refuses service (see pttStart's onerror). From then on
// listening records and the server transcribes, as scenario 3 does.
let SR_REFUSED = false;
function canServerTranscribe() {
  return !!(VOICE_CFG.el_key_present && navigator.mediaDevices && window.MediaRecorder);
}
// Kept as the empty string rather than deleted: several paths still reset to "rest", and a
// single named constant makes it obvious that rest means SHOWING NOTHING, not a hint.
const IDLE_HINT = "";
let ptt = { rec: null, listening: false, said: "", busy: false, latched: false,
             // hands-free conversation
             convo: false,      // the loop is running: reopen the mic after every reply
             speaking: false,   // the agent currently has the floor (audio playing)
             abort: false,      // conversation ended while a reply was in flight: do not speak it
             replyTurn: 0, finishReply: null, chatAbort: null,
             heard: false,      // this turn has picked up actual speech
             saidFinal: false,  // the recogniser has closed the latest phrase
             silenceWaitMs: null,
             lastVoiceAt: 0, turnStartedAt: 0, watch: null };

/* How long a pause has to be before it counts as "I am done".

   This is the number a user will feel most, and it has history: recognition used to run with
   continuous=false, which cut the turn at the FIRST pause: the moment you paused for breath it
   cut the audio and sent what it had. That was ~0.5s and mid-sentence. A single 2.2s wait fixed
   that but added 2.2s to every reply, so the wait now depends on what was said. It is measured
   from the recogniser's last update, which itself lands a little after the last word. */
const CONVO_SILENCE_MS = 2200;              // mid-thought, or no transcript to judge
const CONVO_SILENCE_FINISHED_MS = 800;      // the recogniser closed the phrase, or it ends in . ? !
const CONVO_SILENCE_UNSURE_MS = 1400;       // the words look complete but are still provisional
const CONVO_TRAILING_WORD = /\b(and|or|but|so|because|if|then|the|a|an|to|of|for|with|from|in|on|at|my|your|is|are|was|that|um|uh|er|like)$/i;
function convoSilenceMs(text, phraseFinal) {
  const said = String(text || "").trim();
  if (!said || CONVO_TRAILING_WORD.test(said.replace(/[.,!?;:…]+$/, ""))) return CONVO_SILENCE_MS;
  return phraseFinal || /[.?!]$/.test(said) ? CONVO_SILENCE_FINISHED_MS : CONVO_SILENCE_UNSURE_MS;
}
const CONVO_IDLE_MS    = 30000;   // heard nothing at all: close the mic rather than sit open
const CONVO_VOICE_LVL  = 0.055;   // scenario 3 only, where there are no interim results

// The globe carries the listening state, so the whole page reads as the microphone.
function globeLive(on) {
  const g = document.querySelector(".globe");
  if (g) g.classList.toggle("live", !!on);
}

/* Swap the team row for the microphone, and colour the mic by whose turn it is: amber and
   pulsing while it is listening to you, blue and still while the agent is answering. */
/* ---------- CONVERSATION PANEL ----------
   A circle is the worst shape for prose - every line is a different width, and the old fitter
   had to shrink the type until a long answer fitted inside the globe. This is a tall
   rectangle that scrolls instead.

   It renders from CHAT_LOG, which pttSend already appends both sides of every turn to, so the
   panel shows the whole conversation rather than just the last thing said. */
function convoAgentKey() { return (typeof HOME_AGENT !== "undefined" && HOME_AGENT) || "default"; }

/* When the current conversation started. The panel shows this conversation, not the whole
   thread behind it. */
let CONVO_SINCE = 0;

/* Opening a conversation, as opposed to taking the next turn in one already running - the
   hands-free loop calls pttStart again after every reply, and only the first of those is the
   start of anything. */
function convoBegin() {
  if (ptt.convo) return;
  CONVO_SINCE = Date.now();
  ptt.convo = true;
}

function renderConvoPanel() {
  const panel = document.getElementById("convo-panel");
  const log   = document.getElementById("convo-log");
  if (!panel || !log) return;
  const on = !!ptt.convo;

  document.body.classList.toggle("convo-open", on);
  panel.hidden = !on;
  // Calm layout: while a conversation runs, the voice stage (waveform, state, cancel) lies over
  // the chat, with the agent's portrait behind both. It goes back under the talk bar afterwards.
  const stage = document.getElementById("vstage"), wrap = document.getElementById("globe-wrap");
  if (stage && wrap) {
    const merged = on && !document.documentElement.classList.contains("immersive");
    if (merged && stage.parentElement !== panel) panel.insertBefore(stage, log);
    else if (!merged && stage.parentElement !== wrap) wrap.appendChild(stage);
  }
  if (!on) return;

  const key   = convoAgentKey();
  const crew  = (typeof CREW !== "undefined" ? CREW : []).find((c) => c.key === key) || {};
  const nameEl = document.getElementById("convo-name");
  const stEl   = document.getElementById("convo-state");
  const avEl   = document.getElementById("convo-avatar");
  if (nameEl) nameEl.textContent = crew.name || key.toUpperCase();
  if (stEl) {
    stEl.textContent = VS.state || (ptt.listening ? "listening" : "");
    stEl.className = "convo-state" + (VS.cls ? " " + VS.cls : "");
  }
  if (avEl) {
    const want = AV(key);
    if (avEl.getAttribute("src") !== want) { avEl.src = want; avEl.style.display = ""; }
  }
  // The same agent as the backdrop: the full-size portrait where there is one, else the small one.
  const bgEl = document.getElementById("convo-bg");
  if (bgEl && bgEl.dataset.agent !== key) {
    const small = AV(key), big = /-sm\.(webp|png|jpe?g)/.test(small) ? small.replace("-sm.", ".") : small;
    bgEl.dataset.agent = key;
    bgEl.onerror = () => { bgEl.onerror = null; bgEl.src = small; };
    bgEl.src = big;
  }

  // Everything said in THIS conversation, plus whatever is being said right now. The turns
  // before it are still in CHAT_LOG and still on the Comms tab; they are just not what you are
  // talking about. Anything without a timestamp came from loaded history, so it is old.
  const all = (typeof CHAT_LOG !== "undefined" && CHAT_LOG[key]) ? CHAT_LOG[key] : [];
  const hist = all.filter((m) => (m.at || 0) >= CONVO_SINCE);
  const rows = hist.slice(-40).map((m) =>
    `<div class="cbub ${m.role === "user" ? "user" : "agent"}"${
      m.live ? ' style="opacity:.62"' : ""}>${esc(m.text || "")}</div>`);

  // The live transcript: what you are saying before it has been sent. The provisional bubble in
  // CHAT_LOG now carries this and is drawn in the loop above, so appending VS.said as well
  // showed every sentence TWICE while it was being spoken. Fall back to VS.said only when no
  // live bubble exists, so any other path that sets it still works.
  const pending = (!all.some((m) => m.live) && ptt.listening && VS.said) ? VS.said : "";
  if (pending) rows.push(`<div class="cbub user" style="opacity:.62">${esc(pending)}</div>`);
  if (VS.cls === "think") rows.push(`<div class="cbub agent typing"><i></i><i></i><i></i></div>`);

  const html = rows.length ? rows.join("")
    : `<div class="convo-empty">say something &mdash; it will appear here</div>`;
  if (log.dataset.sig !== html) {          // only touch the DOM when it actually changed,
    log.dataset.sig = html;                // or the bubble animation restarts every tick
    log.innerHTML = html;
    log.scrollTop = log.scrollHeight;      // newest message always in view
  }
}

(function wireConvoEnd() {
  const b = document.getElementById("convo-end");
  if (b) b.addEventListener("click", (e) => { e.stopPropagation(); convoEnd("conversation ended"); });
})();

function renderConvoMic() {
  const mic  = document.getElementById("convo-mic");
  const dock = document.getElementById("convo-dock");
  const crew = document.getElementById("home-crew");
  // Keyed to the CONVERSATION, not to VS.open. The transcript overlay stays up after the
  // conversation ends so the last reply is still readable; the microphone must not, or it
  // sits there implying it is still listening.
  const on   = !!ptt.convo;
  if (dock) dock.classList.toggle("on", on);
  if (mic) {
    mic.classList.toggle("on", on);
    mic.classList.toggle("live", on && ptt.listening);
    mic.classList.toggle("speaking", on && !ptt.listening);
  }
  if (crew) {
    if (on) { crew.classList.remove("in"); crew.classList.add("out"); }
    else if (crew.classList.contains("out")) {
      // Only animate them back if they actually left. Otherwise every state tick on a fresh
      // page would replay the return animation on faces that never went anywhere.
      crew.classList.remove("out"); crew.classList.add("in");
    }
  }
}

function pttState(msg, cls) {
  const el = document.getElementById("ptt-state");
  if (el) { el.textContent = msg; el.className = "ptt-state" + (cls ? " " + cls : ""); }
  const b = document.getElementById("ptt");
  if (b) b.classList.toggle("live", ptt.listening);
  VS.state = msg; VS.cls = cls || ""; renderVStage();
}
/* Pin a transcript box to its last line. Speech recognition rewrites the whole string on
   every interim result, so this runs on each update - cheap, and it is the only thing that
   keeps the words you just said on screen. */
function pinToLatest(el) {
  if (el && el.scrollHeight > el.clientHeight) el.scrollTop = el.scrollHeight;
}
// Whisper labels non-speech instead of returning nothing: "[typing]", "[pause]", "[BLANK_AUDIO]",
// "(silence)". Those reached an agent as real messages, because a non-empty string looks like
// something was said. Strip the annotations; if nothing is left, it was noise.
function sttClean(t) {
  const s = (t || "").trim();
  if (!s) return "";
  return s.replace(/[\[(][^\])]*[\])]/g, " ").replace(/\s+/g, " ").trim();
}

// A provisional bubble, updated in place while the owner is still talking. pttSend promotes it
// to the authoritative transcript; chatLiveDrop removes it if nothing was heard, so a failed
// turn never leaves a stub behind.
function chatLiveUser(text) {
  const who = HOME_AGENT || "default";
  CHAT_LOG[who] = CHAT_LOG[who] || [];
  let e = CHAT_LOG[who].find((x) => x.live);
  if (!e) { e = { role: "user", text: "", at: Date.now(), live: true }; CHAT_LOG[who].push(e); }
  e.text = text || "";
  renderChatLog(); renderDossierChat(); renderConvoPanel();
}

function chatLiveDrop() {
  const who = HOME_AGENT || "default";
  const arr = CHAT_LOG[who] || [];
  const i = arr.findIndex((x) => x.live);
  if (i >= 0) { arr.splice(i, 1); renderChatLog(); renderDossierChat(); renderConvoPanel(); }
}

function pttSaid(text) {
  const el = document.getElementById("ptt-said");
  if (el) { el.textContent = text || ""; pinToLatest(el); }
  VS.said = text || ""; renderVStage();
}

/* ---------- VOICE STAGE ----------
   The transcript used to sit in a slot under the globe. it was easy to miss down there. The conversation now renders ON the
   globe.

   The rules for this:
     - BOTH sides stay visible: what he said (small, dim) AND the reply (full size).
     - It does NOT auto-dismiss. It stays until he taps to start the next turn.

   A panel-replaces-globe alternative was built alongside this, compared live, and deleted
   once the owner picked the in-globe version. */
const VS = { open: false, said: "", reply: "", state: "", cls: "" };

function renderVStage() {
  if (window.renderConversationShell) window.renderConversationShell();
  const stage = document.getElementById("vstage");
  const wrap  = document.getElementById("globe-wrap");
  if (!stage || !wrap) return;
  stage.hidden = !VS.open;
  wrap.classList.toggle("vs-open", VS.open);
  renderConvoMic();                 // BEFORE the early return: closing a turn has to run it too
  if (!VS.open) return;

  const said  = document.getElementById("vstage-said");
  const reply = document.getElementById("vstage-reply");
  const state = document.getElementById("vstage-state");

  if (said)  { said.textContent = VS.said || ""; said.hidden = !VS.said; pinToLatest(said); }
  renderConvoPanel();               // the words live in the right column now, not the globe
  if (state) { state.textContent = VS.state || ""; state.className = "vstage-state" + (VS.cls ? " " + VS.cls : ""); }
  // Only while the mic is actually open. "think" means the turn is already sent.
  const cancelBtn = document.getElementById("vstage-cancel");
  if (cancelBtn) cancelBtn.hidden = VS.cls !== "live";
  if (reply) {
    // Full text goes in. fitVStage() decides how it is sized and whether any of it has to
    // go. A hard character cap was the old approach and it was wrong in both directions:
    // too tight on a big screen, still too loose on a small one, because the globe is
    // clamp(380px, 44vw, 620px) and changes with the window.
    reply.textContent = (VS.reply || "").slice(0, 1500);   // bound the fit loop, nothing more
    reply.hidden = !VS.reply;
  }
  fitVStage();
}

/* Shrink the reply until it fits inside the sphere, and only trim it if shrinking is not
   enough. The stage is a square inscribed in a circle, so there is no room to grow into:
   the text has to come to the box.

   Order matters. Shrink first, trim last: losing words is worse than smaller type, but
   type below about 11px stops being readable on a wall-mounted screen, so there is a floor
   and past it words do have to go. Whatever is trimmed is still in Comms in full, and
   Scylax speaks the entire reply either way. */
const VS_MIN_PX = 11;

function fitVStage() {
  const stage = document.getElementById("vstage");
  const reply = document.getElementById("vstage-reply");
  const inner = stage && stage.querySelector(".vstage-inner");
  if (!stage || !reply || !inner || stage.hidden || !VS.reply) return;

  const avail = stage.clientHeight;
  if (!avail) return;                       // not laid out yet (hidden tab, fonts pending)

  // First guess from length, so a long reply does not visibly jump from huge to tiny while
  // the loop runs. These are starting points, not the answer.
  const n = VS.reply.length;
  let size = n < 90 ? 21 : n < 180 ? 18 : n < 300 ? 15.5 : 13.5;
  reply.style.fontSize = size + "px";

  let guard = 30;
  while (inner.scrollHeight > avail && size > VS_MIN_PX && guard-- > 0) {
    size -= 0.5;
    reply.style.fontSize = size + "px";
  }

  // Still overflowing at the floor: trim on a WORD boundary, never mid-word.
  if (inner.scrollHeight > avail) {
    let text = VS.reply;
    let steps = 20;
    while (inner.scrollHeight > avail && text.length > 40 && steps-- > 0) {
      text = text.slice(0, Math.floor(text.length * 0.88));
      reply.textContent = text.replace(/\s+\S*$/, "") + "\u2026";
    }
    stage.setAttribute("data-trimmed", "1");
  } else {
    stage.setAttribute("data-trimmed", "0");
  }
}

/* The globe is sized in vw, so a resize changes how much text fits. Re-fit, debounced,
   or a drag would run the loop on every frame. */
let _vsFitTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(_vsFitTimer);
  _vsFitTimer = setTimeout(() => { renderVStage(); }, 150);
});
/* Playfair arrives after first paint and its metrics differ from the fallback serif, so a
   reply measured against the fallback can overflow once the real font lands. */
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => { if (VS.open) fitVStage(); });
}


/* A new turn wipes the last one. This is the ONLY thing that clears the stage, which is
   what "stays until you tap again" means. */
function vsBeginTurn(keepReply) {
  // keepReply: the conversation just handed the floor back. Wiping the answer the instant it
  // finished being spoken would mean you never get to read it - it stays until the first word
  // of the next thing you say.
  VS.open = true; VS.said = ""; if (!keepReply) VS.reply = "";
  renderVStage();
  vwDraw();                      // paint the resting meter immediately, before any audio
}

(function vsPreview() {
  /* ?vsdemo=1 fills the stage with a sample exchange. Headless captures cannot click a
     globe, so this is the only way to screenshot the stage with content in it. Same
     reason ?comms= and ?chip= exist. Without the parameter nothing here runs. */
  const demo = new URLSearchParams(location.search).get("vsdemo");
  if (!demo) return;
  VS.open = true;
  VS.said = "how is the team doing";
  VS.reply = demo === "long"
    ? "All four are healthy. Atlas has handled thirty-one events today, mostly your own voice "
    + "turns and the messaging thread. RESEARCH ran five, including the research sweep you asked "
    + "for this morning, which finished cleanly and is in the library. DEV and ASSISTANT have one "
    + "apiece and have been idle since. Nothing has failed and nothing is blocked. Disk is at "
    + "two percent and memory at eleven, so the machine is barely breathing. The only thing I "
    + "would flag is that the gateway heartbeat is over an hour old, which is normal for a "
    + "quiet day but worth knowing."
    : "The team is quiet: Atlas has run 31 events today, RESEARCH 5, DEV and ASSISTANT one each. "
    + "Nothing has failed.";
  VS.state = "tap the globe to talk again";
  VS.cls = "";
  renderVStage();

  // Fill the meter with a speech-shaped curve so a capture shows the style rather than a
  // flat line. Screenshot scaffolding only, gated behind ?vsdemo.
  //
  // DEFERRED on purpose. This IIFE sits above the waveform block, and `const VW` is not
  // initialised until that block executes, so touching VW here synchronously throws a
  // ReferenceError (temporal dead zone) and silently kills the rest of this function.
  // setTimeout(0) runs it after the whole script has evaluated.
  setTimeout(() => {
  VW.demo = true;
  VW.time = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 256;
    VW.time[i] = 128 + Math.round(84 * Math.sin(t * Math.PI * 6.2) * Math.exp(-Math.abs(t - 0.5) * 2.4));
  }
  vwDraw();
  }, 0);
})();

// Scylax speaks with Kokoro, a neural voice running locally on this server. No API key, no
// per-word bill, and nothing spoken here leaves the box. The browser's own speechSynthesis
// is kept ONLY as a fallback for when the voice unit is down, because a silent Scylax is
// worse than a cheap-sounding one.
let VOICE = { name: "bm_lewis", speed: 1.0, audio: null, ok: null, turn: 0,
              requests: new Set(), finishAudio: null, finishBrowser: null, echoText: [] };

// Which voice scenario is live. The SERVER owns this; the page just mirrors it, so a
// change applies to the next thing said without a reload.
//   1 chrome listens, kokoro speaks    2 chrome listens, elevenlabs speaks
//   3 elevenlabs listens and speaks
let VOICE_OPTIONS = {};
let VOICE_CFG = { scenario: 1, el_key_present: false, google_key_present: false, el_voice: "", el_voice_name: "", engine_up: true, speed: 1, auto_greet: false, interaction_mode: "manual", cast: {} };

const SCENARIOS = [
  { n: 1, name: "Local", listen: "Chrome listens",
    line: "Your browser recognises speech; the local service speaks replies. Browser recognition may use its provider’s cloud service.",
    tags: [["free", "free"], ["", "chrome only"], ["", "private"]] },
  { n: 2, name: "Better voice", listen: "Chrome listens",
    line: "Chrome still hears you, but ElevenLabs speaks the reply. The voice is the part that improves.",
    tags: [["cost", "costs credits"], ["", "chrome only"]] },
  { n: 3, name: "Any browser", listen: "ElevenLabs listens",
    line: "ElevenLabs both hears and answers. Works in Firefox and Safari, where the other two cannot hear you at all.",
    tags: [["cost", "costs credits"], ["", "any browser"]] },
  { n: 4, name: "Google", listen: "Chrome listens",
    line: "Chrome hears you, Google Cloud speaks the reply.",
    tags: [["cost", "Google Cloud billing"], ["", "needs server key"]] },
];

function renderVoiceSettings() {
  const grid = document.getElementById("scenario-grid");
  const foot = document.getElementById("scenario-foot");
  if (!grid) return;
  const keyed = !!VOICE_CFG.el_key_present;
  const googleKeyed = !!VOICE_CFG.google_key_present;
  // engine_up is false when the local speech engine was never installed (JMC_NO_VOICE) or is
  // not answering. Scenario 1 IS that engine, so calling it "active" then is a straight lie -
  // and it was the only thing the page ever said about a missing voice.
  const engineUp = VOICE_CFG.engine_up !== false;
  grid.innerHTML = SCENARIOS.map((s) => {
    const needsLocal = s.n === 1;  // 1 and 2 speak with the local engine
    const dead = needsLocal && !engineUp;
    const locked = ((s.n === 2 || s.n === 3) && !keyed) || (s.n === 4 && !googleKeyed) || dead;
    const isActive = s.n === VOICE_CFG.scenario && !dead;
    return `<div class="scenario-card${isActive ? " active" : ""}${locked ? " locked" : ""}"
                 data-scenario="${s.n}" role="button" tabindex="${locked ? -1 : 0}"
                 title="${locked ? (dead ? (VOICE_CFG && VOICE_CFG.cloud_hosted
                                            ? "Local speech engine is not installed in cloud staging. Use ElevenLabs or Google Cloud TTS."
                                            : "The local speech engine is not running on this machine.")
                                          : (s.n === 4 ? "Set GOOGLE_TTS_API_KEY on the Scylax server." : "Add an ElevenLabs key in Settings to use this voice."))
                                 : esc(s.name)}">
      <div class="scenario-num">scenario ${s.n}${isActive ? " · active" : (dead ? " · unavailable" : (locked ? " · needs a key" : ""))}</div>
      <div class="scenario-name">${esc(s.name)}</div>
      <div class="scenario-line">${esc(s.line)}</div>
      <div class="scenario-tags">${s.tags.map((t) =>
        `<span class="scenario-tag ${t[0]}">${esc(t[1])}</span>`).join("")}</div>
    </div>`;
  }).join("");

  const speed = document.getElementById("voice-speed");
  const speedLabel = document.getElementById("voice-speed-label");
  const auto = document.getElementById("voice-auto-greet");
  const interaction = document.getElementById("voice-interaction");
  if (speed) { speed.value = VOICE_CFG.speed || 1; if (speedLabel) speedLabel.textContent = Number(speed.value).toFixed(1) + "×"; }
  if (auto) auto.checked = !!VOICE_CFG.auto_greet;
  document.querySelectorAll?.("[data-voice-start]")?.forEach((option) => {
    const chosen = (option.dataset.voiceStart === "name") === !!VOICE_CFG.always_listen;
    option.classList.toggle("active", chosen);
    option.setAttribute("aria-pressed", String(chosen));
  });
  if (interaction) interaction.value = VOICE_CFG.interaction_mode || "manual";
  const localEngine = document.getElementById("voice-local-engine");
  if (localEngine) localEngine.value = VOICE_CFG.local_engine || "kokoro";
  const inputMode = document.getElementById("voice-input-mode");
  if (inputMode) {
    inputMode.value = VOICE_CFG.input_mode || "browser";
    inputMode.querySelector('[value="studio"]').disabled = !VOICE_CFG.el_key_present;
    inputMode.querySelector('[value="google"]').disabled = !VOICE_CFG.google_stt_ready;
  }
  const castHost = document.getElementById("voice-cast");
  if (castHost) {
    // The live crew, so agents added or retired later appear here without a code change.
    const labels = Object.fromEntries((typeof CREW !== "undefined" ? CREW : []).map((member) => [member.key, member.name]));
    castHost.innerHTML = `<div class="meter-label">Agent voices</div>` + Object.entries(labels).map(([key,label]) => {
      const chosen = (VOICE_CFG.cast || {})[key] || {};
      const defaults = (VOICE_CFG.cast_defaults || {})[key] || {};
      return `<div class="voice-cast-row"><strong>${label}</strong>` + ["kokoro", "elevenlabs", "google"].map(engine => {
        const current = chosen[engine] || defaults[engine] || (engine === "google" ? "en-GB-Neural2-B" : "");
        const options = (VOICE_OPTIONS[engine] || []).map(item => typeof item === "string" ? {id:item,name:item} : {id:item.id || item.voice_id || item.name,name:item.name || item.id});
        if (current && !options.some(item => item.id === current)) options.unshift({id:current,name:current});
        return `<label>${engine === "kokoro" ? "Local" : engine === "elevenlabs" ? "ElevenLabs" : "Google"}<select data-cast-agent="${key}" data-cast-engine="${engine}"><option value="">Provider default</option>${options.map(item => `<option value="${esc(item.id)}" ${item.id === current ? "selected" : ""}>${esc(item.name)}</option>`).join("")}</select></label>`;
      }).join("") + `</div>`;
    }).join("");
  }
  VOICE.speed = Number(VOICE_CFG.speed || 1);

  renderIntegrations();
  cmpStatus();          // mail + calendar panel, state read from the server

  if (!engineUp && VOICE_CFG.scenario === 1) {
    foot.className = "scenario-foot warn";
    if (keyed || googleKeyed) {
      const ready = [keyed ? "scenarios 2 and 3 (ElevenLabs)" : "", googleKeyed ? "scenario 4 (Google Cloud TTS)" : ""].filter(Boolean).join(" and ");
      foot.textContent = "the local speech engine is not running - " + ready + " can speak now";
    } else if (VOICE_CFG && VOICE_CFG.cloud_hosted) {
      foot.textContent = "no cloud speech key is configured on this server yet - add an ElevenLabs key in Settings (scenarios 2-3) or set GOOGLE_TTS_API_KEY (scenario 4); text chat works normally";
    } else {
      foot.textContent = VOICE_CFG && VOICE_CFG.engine_installed === false
        ? "voice was not installed on this machine, so the team answers in text - re-run the installer without JMC_NO_VOICE, add an ElevenLabs key, or set GOOGLE_TTS_API_KEY"
        : "the local speech engine is not running, so there is no voice yet - restart the Scylax-voice service, add an ElevenLabs key, or set GOOGLE_TTS_API_KEY";
    }
  } else if (!keyed && VOICE_CFG.scenario !== 4) {
    foot.className = "scenario-foot warn";
    foot.textContent = "scenarios 2 and 3 need an elevenlabs key - add one below";
  } else if (VOICE_CFG.scenario === 4) {
    foot.className = "scenario-foot";
    foot.textContent = "Google Cloud TTS · speed and per-agent voices are configured below";
  } else if (VOICE_CFG.scenario > 1 && !VOICE_CFG.el_voice) {
    foot.className = "scenario-foot warn";
    foot.textContent = "no elevenlabs voice chosen yet, so Scylax falls back to kokoro";
  } else {
    foot.className = "scenario-foot";
    foot.textContent = VOICE_CFG.scenario === 1
      ? "voice: Kokoro, running locally"
      : VOICE_CFG.scenario === 4 ? "voice: Google Cloud TTS" : "voice: " + (VOICE_CFG.el_voice_name || VOICE_CFG.el_voice) + ", via elevenlabs";
  }

  grid.querySelectorAll(".scenario-card").forEach((card) => {
    if (card.classList.contains("locked")) return;
    card.addEventListener("click", () => setScenario(+card.dataset.scenario));
  });
}

async function saveVoicePreference(patch) {
  const response = await fetch("/api/voice/config", { method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(patch) });
  const config = await response.json();
  if (config.error) throw new Error(config.error);
  VOICE_CFG = config;
  renderVoiceSettings();
}

document.getElementById("voice-local-engine")?.addEventListener("change", event => saveVoicePreference({local_engine:event.target.value}).then(loadVoiceConfig).catch(e => toast(e.message, "bad")));
document.getElementById("voice-input-mode")?.addEventListener("change", event => saveVoicePreference({input_mode:event.target.value}).catch(e => toast(e.message, "bad")));
document.getElementById("voice-speed")?.addEventListener("input", event => {
  const label = document.getElementById("voice-speed-label");
  if (label) label.textContent = Number(event.target.value).toFixed(1) + "×";
});
document.getElementById("voice-speed")?.addEventListener("change", event => saveVoicePreference({speed:Number(event.target.value)}).catch(e => toast(e.message, "bad")));
document.getElementById("voice-auto-greet")?.addEventListener("change", event => saveVoicePreference({auto_greet:event.target.checked}).catch(e => toast(e.message, "bad")));
document.querySelectorAll?.("[data-voice-start]")?.forEach((option) => option.addEventListener("click", () => {
  saveVoicePreference({ always_listen: option.dataset.voiceStart === "name" }).catch((e) => toast(e.message, "bad"));
}));
document.getElementById("voice-interaction")?.addEventListener("change", event => saveVoicePreference({interaction_mode:event.target.value}).catch(e => toast(e.message, "bad")));
document.getElementById("voice-cast")?.addEventListener("change", event => {
  const input = event.target.closest("[data-cast-agent]"); if (!input) return;
  const cast = {[input.dataset.castAgent]: {[input.dataset.castEngine]: input.value.trim()}};
  saveVoicePreference({cast}).catch(e => toast(e.message, "bad"));
});

function setScenario(n) {
  if (n === VOICE_CFG.scenario) return;
  fetch("/api/voice/config", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scenario: n }),
  }).then((r) => r.json()).then((c) => {
    if (c.error) { const f = document.getElementById("scenario-foot");
                   if (f) { f.className = "scenario-foot warn"; f.textContent = c.error; } return; }
    VOICE_CFG = c;
    renderVoiceSettings();
    // Say it out loud on the new setting: the fastest way to judge is to hear it.
    speak("Scenario " + n + " active.");
  }).catch(() => {});
}

// Refresh whenever the Voice settings come into view, so a key added after this page loaded shows up.
if (window.IntersectionObserver && typeof document.querySelector === "function") {
  const voiceSection = document.querySelector(".voice-settings.ctl-voice");
  if (voiceSection) new IntersectionObserver((seen) => {
    if (seen.some((entry) => entry.isIntersecting)) loadVoiceConfig();
  }).observe(voiceSection);
}

function loadVoiceConfig() {
  return Promise.all([fetch("/api/voice/config").then(r => r.json()), fetch("/api/voice/options").then(r => r.json()).catch(() => ({}))])
    .then(([config, options]) => { VOICE_OPTIONS = options; return config; })
    .then((c) => { VOICE_CFG = c; renderVoiceSettings(); return c; })
    .catch(() => VOICE_CFG);   // offline: keep whatever we had, never break the page
}

// Returns a promise like speak() does, so the conversation loop can wait for the fallback
// voice too - otherwise the mic would reopen while the browser was still talking.
function speakBrowser(text) {
  if (!window.speechSynthesis || !text) return Promise.resolve();
  rememberSpokenText(text.slice(0, 700));
  return new Promise((resolve) => {
  try {
    window.speechSynthesis.cancel();
    const done = () => {
      if (VOICE.finishBrowser === done) VOICE.finishBrowser = null;
      resolve();
    };
    VOICE.finishBrowser = done;
    const u = new SpeechSynthesisUtterance(text.slice(0, 700));
    u.rate = 1.02;
    u.pitch = 0.95;
    const vs = window.speechSynthesis.getVoices() || [];
    u.voice = vs.find((v) => /en-GB/i.test(v.lang) && /male|daniel|george|arthur/i.test(v.name))
           || vs.find((v) => /en-GB/i.test(v.lang))
           || vs.find((v) => /^en/i.test(v.lang)) || null;
    u.onend = done;
    u.onerror = done;
    window.speechSynthesis.speak(u);
  } catch (e) { VOICE.finishBrowser = null; resolve(); }
  });
}

function voiceStop() {
  VOICE.turn++;            // invalidates any queue still waiting on a render
  if (VOICE.cancelQueue) { VOICE.cancelQueue(); VOICE.cancelQueue = null; }
  stopInterruptRecognition();
  VOICE.requests.forEach((request) => request.abort());
  VOICE.requests.clear();
  if (VOICE.audio) {
    try { VOICE.audio.pause(); } catch (e) {}
    VOICE.audio = null;
  }
  // Some browsers emit no pause/end event when cancelled before playback starts.
  if (VOICE.finishAudio) VOICE.finishAudio();
  if (window.speechSynthesis) { try { window.speechSynthesis.cancel(); } catch (e) {} }
  if (VOICE.finishBrowser) VOICE.finishBrowser();
}

// Speak in sentence-sized pieces rather than one big render.
// Kokoro renders roughly 1.2x faster than realtime, so a 20-second reply would mean ~16
// seconds of silence before the first word. Splitting means the first piece is ready in
// about a second, and each later piece renders while the previous one is still playing.
// It also makes the disk cache far more effective: Scylax reuses whole sentences.
function splitForSpeech(text) {
  // The FIRST piece is deliberately small and later pieces are larger. Time-to-first-word
  // is what makes Scylax feel responsive, and a short opening sentence renders in about a
  // second. After that we are racing playback, not the user, so bigger pieces are better:
  // they sound more natural and cost less per-call overhead.
  const FIRST = 60, REST = 190;
  const out = [];
  let buf = "";
  // Split on sentence ends, keeping the punctuation. Pieces below the target get merged,
  // because very short chunks sound clipped when played back to back.
  for (const part of String(text).split(/(?<=[.!?])\s+/)) {
    buf = buf ? buf + " " + part : part;
    if (buf.length >= (out.length === 0 ? FIRST : REST)) { out.push(buf); buf = ""; }
  }
  if (buf.trim()) out.push(buf);
  return out.length ? out : [String(text)];
}

function fetchSpeech(chunk, agent = HOME_AGENT) {
  const request = new AbortController();
  VOICE.requests.add(request);
  return fetch("/api/voice", {
    method: "POST",
    signal: request.signal,
    headers: { "Content-Type": "application/json" },
    // Say WHO is speaking, so a reply from DEV is read in DEV's voice rather than the
    // one house voice. The server falls back to the configured default if it is unset.
    // NO `voice` FIELD. The server reads a supplied voice as an OVERRIDE, and VOICE.name is a
    // hardcoded "bm_lewis" that nothing in the app ever changes - so every agent greeted in its
    // own voice (daniel / fable / george / alice) and then answered in a fifth voice belonging
    // to none of them. ASSISTANT greeted as a woman and replied as a man. Sending only the
    // agent lets the server resolve that agent's voice from voices.json, which is what the
    // line above has always claimed to do.
    body: JSON.stringify({ agent: agent || "default",
                           text: chunk, speed: VOICE.speed }),
  }).then((r) => {
    if (!r.ok) throw new Error("voice " + r.status);
    return r.blob();
  }).then((b) => {
    if (!/audio/.test(b.type)) throw new Error("not audio");  // a JSON error body is still a 200-shaped blob
    return b;   // wav from kokoro or mp3 from elevenlabs; Audio() plays either
  }).finally(() => VOICE.requests.delete(request));
}

function playBlob(blob, onPlaying) {
  return new Promise((resolve) => {
    const a = new Audio(URL.createObjectURL(blob));
    VOICE.audio = a;
    // Route the reply through the analyser so the meter moves with Scylax's actual voice.
    // vwFromElement connects it on to destination; without that it would play silently.
    vwFromElement(a);
    // Idempotent, and it also fires on PAUSE. voiceStop() pauses the element to cut the
    // agent off mid-sentence; without this the promise would never settle, speak() would
    // never return, and the turn would stay "busy" for ever - so barge-in would hang the
    // whole conversation loop on its first use.
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      try { if (a.src) URL.revokeObjectURL(a.src); } catch (e) {}
      if (VOICE.audio === a) VOICE.audio = null;
      if (VOICE.finishAudio === done) VOICE.finishAudio = null;
      resolve();
    };
    VOICE.finishAudio = done;
    a.onplaying = () => { if (onPlaying) onPlaying(); };
    a.onended = done;
    a.onerror = done;
    a.onpause = done;
    a.play().catch(done);   // autoplay blocked: resolve rather than hang the queue forever
  });
}

async function speak(text) {
  if (!text) return;
  voiceStop();
  VOICE.echoText = [];
  const chunks = splitForSpeech(text);
  const turn = ++VOICE.turn;   // a newer speak() cancels this one mid-queue
  watchSpokenInterrupt();
  try {
    // Kick off the next render before playing the current piece, so synthesis and playback
    // overlap instead of taking turns.
    let pending = fetchSpeech(chunks[0]);
    for (let i = 0; i < chunks.length; i++) {
      const blob = await pending;
      if (VOICE.turn !== turn) return;
      pending = i + 1 < chunks.length ? fetchSpeech(chunks[i + 1]) : null;
      // A prefetched request may reject while this piece is still playing.
      if (pending) pending.catch(() => {});
      VOICE.ok = true;
      // Uncover this piece as it starts playing, so the text tracks the voice. A reveal that
      // throws must never stop the speech.
      if (typeof VOICE.reveal === "function") {
        try { VOICE.reveal(chunks.slice(0, i + 1).join(" ")); } catch (e) {}
      }
      rememberSpokenText(chunks[i]);
      await playBlob(blob);
      if (VOICE.turn !== turn) return;
    }
  } catch (e) {
    if (VOICE.turn !== turn) return;
    VOICE.ok = false;
    await speakBrowser(text);   // local voice unavailable: say it badly rather than not at all
  }
}

/* ---------- HANDS-FREE CONVERSATION ----------
   The watchdog does one job: decide when a pause means "your turn". It never ends a turn it
   has not heard anything in - an empty turn is closed by CONVO_IDLE_MS or by a tap, never by
   silence, because sending nothing is what made the old auto-cut feel broken. */
function convoLevel() {
  if (!VW.analyser || !VW.time) return 0;
  try { VW.analyser.getByteTimeDomainData(VW.time); } catch (e) { return 0; }
  let peak = 0;
  for (let i = 0; i < VW.time.length; i++) {
    const a = Math.abs(VW.time[i] - 128) / 128;
    if (a > peak) peak = a;
  }
  return peak;
}

function convoArm() {
  ptt.heard = false;
  ptt.lastVoiceAt = Date.now();
  ptt.turnStartedAt = Date.now();
  if (ptt.watch) clearInterval(ptt.watch);
  ptt.watch = setInterval(convoTick, 160);
}
function convoDisarm() {
  if (ptt.watch) { clearInterval(ptt.watch); ptt.watch = null; }
}
function convoTick() {
  if (!ptt.listening) { convoDisarm(); return; }
  const now = Date.now();
  // Scenario 3 records instead of recognising, so there are no interim results to time
  // against - the microphone's own level is the only signal available.
  if (VOICE_CFG.input_mode !== "browser" && convoLevel() > CONVO_VOICE_LVL) {
    ptt.heard = true; ptt.lastVoiceAt = now;
  }
  const silenceMs = VOICE_CFG.input_mode === "browser" ? convoSilenceMs(ptt.said, ptt.saidFinal) : CONVO_SILENCE_MS;
  if (VOICE_CFG.interaction_mode === "hands_free" && ptt.heard && now - ptt.lastVoiceAt > silenceMs) {
    ptt.silenceWaitMs = silenceMs;
    convoDisarm();
    ptt.latched = false;
    pttStop();                       // deliberate stop: onend sends what it heard
    return;
  }
  if (VOICE_CFG.interaction_mode !== "hands_free" && !ptt.heard && now - ptt.turnStartedAt > CONVO_IDLE_MS) {
    convoEnd("conversation ended, tap the globe to start again");
  }
}

// The reply has finished playing: hand the floor back.
function convoNext() {
  if (!ptt.convo || ptt.listening || ptt.busy) return;
  if (VOICE_CFG.interaction_mode !== "hands_free") { pttState("tap the globe to continue", ""); return; }
  pttStart(true);
  ptt.latched = true;
}

/* Back to the resting page once a conversation is over: long enough to read why it ended,
   short enough that you are not left looking at a dead overlay waiting for something. */
const CONVO_REST_MS = 1100;
let convoRestTimer = null;

function convoRest(tries = 0) {
  clearTimeout(convoRestTimer);
  convoRestTimer = setTimeout(() => {
    // Someone may have started talking again while this was waiting - vsBeginTurn owns the
    // stage in that case, and wiping it here would erase a live turn.
    if (ptt.convo) return;
    if (ptt.listening) {
      // The conversation is over but a stopped recogniser can be slow to report that it has
      // ended, or never report it. Giving up here froze the globe on "conversation ended".
      if (tries < 2) { convoRest(tries + 1); return; }
      const rec = ptt.rec;
      ptt.rec = null;                 // its handlers check this and ignore anything it says later
      try { if (rec && rec.abort) rec.abort(); } catch (e) { /* already stopped */ }
      ptt.listening = false; ptt.latched = false; ptt.stopping = false; ptt.cancelled = false;
      globeLive(false);
      vwStopMic(); vwStop();
    }
    VS.open = false; VS.said = ""; VS.reply = "";
    // The greeting card runs on its own 5.2s timer from when it appeared, so after a short
    // conversation it sat on the globe for seconds after everything else had reset. It belongs
    // to the conversation; it goes with it.
    const greet = document.getElementById("globe-greet");
    if (greet && !greet.hidden) {
      clearTimeout(GREET_TIMER);
      greet.classList.add("leaving");
      setTimeout(() => { greet.hidden = true; greet.classList.remove("leaving"); }, 300);
    }
    // pttState, not VS.state = "": the words live in the #ptt-state ELEMENT and clearing the
    // VS copy alone left "cancelled" sitting under the team faces until a reload. pttState
    // clears both and renders.
    pttState("", "");
    const said = document.getElementById("ptt-said");
    if (said) said.textContent = "";
  }, CONVO_REST_MS);
}

function convoEnd(msg) {
  if (ptt.finishReply) ptt.finishReply();
  ptt.finishReply = null;
  ptt.replyTurn++;                 // pending replies no longer own the microphone or stage
  if (ptt.chatAbort) { ptt.chatAbort.abort(); ptt.chatAbort = null; }
  ptt.convo = false;
  setTimeout(renderConvoMic, 0);     // put the team back, take the microphone away
  setTimeout(renderConvoPanel, 0);   // and slide the chat away, bringing the panels back
  ptt.abort = ptt.busy;              // a reply still in flight must not start talking to itself
  ptt.busy = false;
  convoDisarm();
  ptt.speaking = false;
  voiceStop();
  if (ptt.listening) pttCancel(); else { globeLive(false); pttState(msg || "", ""); }
  if (msg) setTimeout(() => pttState(msg, ""), 0);
  convoRest();
}

// All interruption gestures transfer ownership before reopening the microphone. A paused
// audio element can finish asynchronously, so clearing busy alone is not sufficient.
function pttInterrupt(latched = true, capture = null) {
  if (!ptt.speaking) return;
  if (ptt.finishReply) ptt.finishReply();
  ptt.finishReply = null;
  ptt.replyTurn++;
  if (ptt.chatAbort) { ptt.chatAbort.abort(); ptt.chatAbort = null; }
  // Transfer the running recogniser before stopping playback, so voiceStop does not abort
  // the user's utterance. Its callbacks are replaced by pttStart below, without restarting.
  if (capture) { ptt.interruptRec = null; ptt.interruptStream = null; }
  voiceStop();
  VOICE.reveal = null;
  ptt.busy = false;
  ptt.speaking = false;
  pttStart(true, capture);
  ptt.latched = latched;
}

function rememberSpokenText(text) {
  VOICE.echoText.push(text);
  if (VOICE.echoText.length > 2) VOICE.echoText.shift();
}

// Recognition may hear the speakers. Ignore exact spoken passages, and remove a leading
// passage when the same interim result contains both speaker echo and a new instruction.
// Keep original wording and punctuation for everything that belongs to the user.
function voiceWithoutEcho(text, spoken = VOICE.echoText) {
  const raw = String(text || "").trim();
  const wordsOf = (value) => [...value.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)];
  const normalise = (word) => word[0].toLowerCase().replace(/['’]/g, "");
  const words = wordsOf(raw), normal = words.map(normalise);
  if (!words.length) return "";
  let prefix = 0;
  for (const passage of spoken) {
    const reference = wordsOf(passage).map(normalise);
    const padded = " " + reference.join(" ") + " ";
    if (padded.includes(" " + normal.join(" ") + " ")) return "";
    for (let count = Math.min(normal.length - 1, reference.length); count >= 3; count--) {
      if (padded.endsWith(" " + normal.slice(0, count).join(" ") + " ")) {
        prefix = Math.max(prefix, count);
        break;
      }
    }
  }
  return raw.slice(words[prefix].index).trim();
}

function voiceStopCommand(text) {
  let value = String(text || "").toLowerCase().replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim();
  const names = [homeAgentName(), HOME_AGENT, "scylax"];
  CREW.forEach((agent) => names.push(agent.name, agent.short));
  const aliases = names.filter(Boolean).map((name) => String(name).toLowerCase().replace(/_/g, " ").trim())
    .sort((a, b) => b.length - a.length);
  const named = aliases.find((name) => value.startsWith("hey " + name + " "));
  if (named) value = value.slice(named.length + 4).trim();
  return /^(?:please\s+)?(stop|cancel|interrupt)(?:\s+\1)?(?:\s+(?:now|please))?$/.test(value);
}

// wake:true needs "Hey Gate" or "Talk to Gate", so a sentence in a reply that opens with a name cannot match.
function voiceCallsAnotherAgent(words) {
  const call = agentCallIn(words, CREW, HOME_AGENT, { wake: true });
  return !!call && call.key !== HOME_AGENT;
}

function stopInterruptRecognition() {
  clearTimeout(ptt.interruptTimer);
  ptt.interruptTimer = null;
  const rec = ptt.interruptRec;
  ptt.interruptRec = null;
  if (ptt.interruptStream) {
    ptt.interruptStream.getTracks().forEach((track) => track.stop());
    ptt.interruptStream = null;
  }
  if (!rec) return;
  rec.onresult = rec.onend = rec.onerror = null;
  try { rec.abort(); } catch (e) {}
}

// Browser hands-free input can take over the running local recogniser mid-reply. Cloud
// transcription keeps its configured provider and uses this listener only for commands.
function watchSpokenInterrupt(restarts = 0, localOnly = true) {
  const turn = VOICE.turn;
  const active = () => VOICE.turn === turn && ptt.convo && ptt.speaking && !ptt.listening
    && VOICE_CFG.interaction_mode === "hands_free" && !document.hidden;
  if (!SR || !active() || ptt.interruptRec || ptt.interruptTimer) return;
  const fallbackToConfiguredInput = () => {
    if (!localOnly || VOICE_CFG.input_mode !== "browser") return false;
    stopInterruptRecognition();
    ptt.interruptTimer = setTimeout(() => {
      ptt.interruptTimer = null;
      if (active()) watchSpokenInterrupt(0, false);
    }, 0);
    return true;
  };
  let rec;
  try {
    rec = new SR();
    // Chrome recognises from an echo-cancelled microphone track. The desktop app's web view cannot, so
    // the agent's own voice reaches the recogniser, and only a stop command or a call by name may interrupt.
    const hearsOnlyTheOwner = "processLocally" in rec;
    if (localOnly && !hearsOnlyTheOwner) { fallbackToConfiguredInput(); return; }
    rec.lang = "en-US";
    rec.quality = VOICE_CFG.input_mode === "browser" ? "dictation" : "command";
    if (hearsOnlyTheOwner) {
      rec.processLocally = localOnly;
      if (localOnly && !rec.processLocally) { fallbackToConfiguredInput(); return; }
    }
    rec.continuous = true;
    rec.interimResults = true;
    ptt.interruptRec = rec;
    const startedAt = Date.now();
    rec.onresult = (event) => {
      if (!active() || ptt.interruptRec !== rec) return;
      for (let i = event.resultIndex || 0; i < (event.results || []).length; i++) {
        const words = voiceWithoutEcho(event.results[i]?.[0]?.transcript);
        if (!words) continue;
        if (voiceStopCommand(words)) { pttInterrupt(); return; }
        if (VOICE_CFG.input_mode === "browser" && (hearsOnlyTheOwner || voiceCallsAnotherAgent(words))) {
          pttInterrupt(true, { rec, event, from: i, echoText: VOICE.echoText.slice(), stream: ptt.interruptStream });
          return;
        }
      }
    };
    rec.onerror = (event) => {
      if (event.error === "language-not-supported" && fallbackToConfiguredInput()) return;
      if (ptt.interruptRec === rec && event.error !== "no-speech") stopInterruptRecognition();
    };
    rec.onend = () => {
      if (ptt.interruptRec !== rec) return;
      stopInterruptRecognition();
      const attempts = Date.now() - startedAt >= 1000 ? 0 : restarts;
      if (!active() || attempts >= 3) return;
      ptt.interruptTimer = setTimeout(() => {
        ptt.interruptTimer = null;
        if (active()) watchSpokenInterrupt(attempts + 1);
      }, 100);
    };
    if (hearsOnlyTheOwner && navigator.mediaDevices?.getUserMedia) {
      // Feed processed microphone audio into recognition so the browser can remove the
      // reply coming from the speakers. The same live track follows an adopted utterance.
      navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      } }).then((stream) => {
        if (!active() || ptt.interruptRec !== rec) { stream.getTracks().forEach((track) => track.stop()); return; }
        ptt.interruptStream = stream;
        rec.start(stream.getAudioTracks()[0]);
    }).catch(() => { if (ptt.interruptRec === rec) fallbackToConfiguredInput() || stopInterruptRecognition(); });
    } else rec.start();
  } catch (e) { fallbackToConfiguredInput() || stopInterruptRecognition(); }
}

async function streamVoiceReply(who, text, signal, onDelta, onTiming, onTool) {
  const payload = JSON.stringify({ agent: who, text });
  const response = await fetch('/api/chat/stream', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, signal,
  });
  // Only these responses mean the server did not begin a turn.
  if (response.status === 404 || response.status === 405) {
    const old = await fetch('/api/chat/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, signal,
    });
    if (!old.ok) throw new Error('chat ' + old.status);
    return old.text();
  }
  if (!response.ok || !response.body) throw new Error('chat ' + response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', reply = null;
  const frame = async (raw) => {
    const kind = /^event: (.+)$/m.exec(raw)?.[1];
    const data = /^data: (.+)$/m.exec(raw)?.[1];
    if (!kind || !data) return;
    const value = JSON.parse(data);
    if (kind === 'delta') onDelta(value.text || '');
    else if (kind === 'tool') { if (onTool) onTool(value.phrase || ''); }
    else if (kind === 'done') { reply = value.reply || ''; if (onTiming) onTiming(value.timing); }
    else if (kind === 'approval') {
      const choice = window.JarvisApprovalCenter
        ? await window.JarvisApprovalCenter.requestVoice(value, signal)
        : ((value.choices || []).includes('once') && window.confirm(
          'Hermes needs approval for one action.\n\n' + [value.tool, value.message, value.command].filter(Boolean).join('\n') + '\n\nAllow once?') ? 'once' : 'deny');
      if (signal.aborted) return;
      const decision = await fetch('/api/chat/voice-approval', { method: 'POST', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: value.token, choice }) });
      if (!decision.ok) throw new Error('the action approval could not be sent');
    }
    else if (kind === 'error') throw new Error(value.error || 'the agent could not answer');
  };
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      buffer += decoder.decode(part.value, { stream: true }).replace(/\r\n/g, '\n');
      let end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        await frame(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
      }
    }
    if (buffer.trim()) await frame(buffer);
    if (reply === null) throw new Error('the agent reply ended before completion');
    return reply;
  } catch (error) {
    try { await reader.cancel(); } catch (cancelError) { /* connection already closed */ }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

const VOICE_ABBREVIATIONS = new Set(['mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'vs', 'etc', 'eg', 'ie', 'st', 'inc', 'ltd', 'corp']);
function firstVoiceSentence(text) {
  const source = String(text || '');
  const punctuation = /([.!?]+)(?=\s|$)/g;
  let match;
  while ((match = punctuation.exec(source)) !== null) {
    const end = match.index + match[1].length;
    if (match[1] === '.') {
      const before = source.slice(0, match.index);
      const word = before.match(/([a-z]+)$/i)?.[1]?.toLowerCase();
      if (word && (VOICE_ABBREVIATIONS.has(word) || (word.length === 1 && word !== 'a' && word !== 'i'))) continue;
      if (/\d$/.test(before) && (end === source.length || /^\s*\d/.test(source.slice(end)))) continue;
      if (/(?:https?:\/\/|www\.)\S*$/i.test(before)) continue;
    }
    const sentence = source.slice(0, end).trim();
    if (sentence && sentence.length <= 240) return sentence;
  }
  return '';
}

// The few fixed "Checking your calendar." lines come back often, so render each only once.
const TOOL_PHRASE_AUDIO = new Map();
function fetchToolPhrase(text, who) {
  const key = [who, VOICE.speed, text].join('|');
  if (!TOOL_PHRASE_AUDIO.has(key)) {
    const pending = fetchSpeech(text, who);
    TOOL_PHRASE_AUDIO.set(key, pending);
    pending.catch(() => TOOL_PHRASE_AUDIO.delete(key));
  }
  return TOOL_PHRASE_AUDIO.get(key);
}

// One cancellable playback queue for the whole streamed turn. Keep at most two
// synthesis requests ahead of playback so long answers do not flood the provider.
function createVoiceQueue(who, signal, current, reveal, timing) {
  voiceStop();
  VOICE.echoText = [];
  const turn = ++VOICE.turn;
  const entries = [];
  let offset = 0, source = '', cursor = 0, finished = false, cancelled = false, wake = null;
  let phraseUsed = false, answering = false;
  const active = () => !cancelled && !signal.aborted && current() && VOICE.turn === turn;
  const notify = () => { if (wake) { const done = wake; wake = null; done(); } };
  const cancel = () => { cancelled = true; notify(); };
  VOICE.cancelQueue = cancel;
  signal.addEventListener('abort', cancel, { once: true });
  const prefetch = () => {
    for (let i = cursor; i < Math.min(entries.length, cursor + 2); i++) {
      const entry = entries[i];
      if (entry.pending || !active()) continue;
      const at = performance.now();
      // A tool phrase is cover for a wait, so the timings below stay about the answer itself.
      const firstAnswer = !entry.phrase && entries.find(item => !item.phrase) === entry;
      if (firstAnswer && timing.first_synthesis_ms === undefined) timing.first_synthesis_ms = at - timing.started;
      entry.pending = (entry.phrase ? fetchToolPhrase : fetchSpeech)(entry.text, who).then(blob => {
        if (firstAnswer && timing.first_audio_ready_ms === undefined) {
          timing.first_audio_ready_ms = performance.now() - timing.started;
          timing.first_synthesis_duration_ms = performance.now() - at;
        }
        return blob;
      });
      entry.pending.catch(() => {});
    }
  };
  const enqueue = (text, phrase = false) => {
    if (!text.trim() || !active()) return;
    if (!entries.length) {
      ptt.speaking = true;
      watchSpokenInterrupt();
    }
    if (!phrase && !answering) {
      answering = true;
      pttState('', '');
    }
    entries.push({ text, phrase });
    prefetch();
    notify();
  };
  // Covers the silence before a first tool only: once per turn, never over words already coming.
  const toolStarted = text => {
    if (phraseUsed || entries.length || source.trim() || !text || !active()) return;
    phraseUsed = true;
    timing.tool_phrase_ms = performance.now() - timing.started;
    enqueue(text, true);
  };
  const feed = (text, final = false) => {
    if (!active()) return;
    const next = String(text).trimStart();
    if (offset && next.slice(0, offset) !== source.slice(0, offset)) {
      if (final) {
        // Hermes can stream a progress comment before returning a different
        // final answer. Keep that comment and speak the final answer, skipping
        // any complete sentences already queued from its unchanged prefix.
        let remainder = next;
        for (const entry of entries) {
          if (entry.phrase) continue;
          if (!remainder.startsWith(entry.text)) break;
          remainder = remainder.slice(entry.text.length).trimStart();
        }
        if (remainder) splitForSpeech(remainder).forEach(enqueue);
        source = next;
        offset = next.length;
        return;
      }
      throw new Error('the streamed reply changed after speech started');
    }
    source = next;
    while (offset < source.length) {
      const tail = source.slice(offset);
      const sentence = firstVoiceSentence(tail);
      if (!sentence) break;
      offset += tail.indexOf(sentence) + sentence.length;
      enqueue(sentence);
    }
    if (final) {
      const tail = source.slice(offset).trim();
      if (tail) splitForSpeech(tail).forEach(enqueue);
      offset = source.length;
    }
  };
  const done = (async () => {
    try {
      while (active()) {
        if (cursor >= entries.length) {
          if (finished) return;
          await new Promise(resolve => { wake = resolve; });
          continue;
        }
        prefetch();
        const entry = entries[cursor];
        let blob;
        try { blob = await entry.pending; }
        catch (error) {
          if (!active()) return;
          VOICE.ok = false;
        }
        if (!active()) return;
        if (!entry.phrase) reveal(entries.slice(0, cursor + 1).filter(item => !item.phrase).map(item => item.text).join(' '));
        rememberSpokenText(entry.text);
        if (blob) {
          VOICE.ok = true;
          await playBlob(blob, () => {
            if (!entry.phrase && timing.first_playback_ms === undefined) timing.first_playback_ms = performance.now() - timing.started;
          });
        } else await speakBrowser(entry.text);
        cursor++;
        prefetch();
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      if (VOICE.cancelQueue === cancel) VOICE.cancelQueue = null;
    }
  })();
  done.catch(() => {});
  return { feed, toolStarted, async finish(text) { feed(text, true); finished = true; notify(); await done; } };
}

function pttSend(text) {
  if (!text) { pttState("did not catch that", "bad"); return; }
  const call = agentCallIn(text, CREW, HOME_AGENT);
  if (call) {
    chatLiveDrop();     // what was just said belongs to the agent being called, not the one left behind
    if (!call.rest) {
      pttSaid(""); pttState("", "");
      setHomeAgent(call.key, { alwaysGreet: true });
      return;
    }
    setHomeAgent(call.key, { greet: false });
    text = call.rest;
  }
  const turn = ++ptt.replyTurn;
  const current = () => ptt.replyTurn === turn;
  let agentEntry = null;
  const showReply = (soFar) => {
    if (!current() || !agentEntry) return;
    agentEntry.text = soFar;
    VS.reply = soFar;
    const el = document.getElementById("ptt-said");
    if (el) el.textContent = soFar.slice(0, 240);
    renderChatLog(); renderDossierChat(); renderConvoPanel(); renderVStage();
  };
  ptt.finishReply = () => { if (agentEntry) showReply(agentEntry.full); };
  ptt.busy = true;
  pttState(homeAgentName().toLowerCase() + " is thinking", "think");
  // Whoever is in the globe, not always Scylax.
  const who = HOME_AGENT || "default";
  CHAT_LOG[who] = CHAT_LOG[who] || [];
  // THE FIX. This used to push the message and then wait for the reply before rendering, so
  // everything said sat invisible in the log for the whole turn. Promote the live bubble (or
  // create one) and paint it NOW, before the request even goes out.
  const liveEntry = CHAT_LOG[who].find((x) => x.live);
  if (liveEntry) { liveEntry.text = text; delete liveEntry.live; }
  else CHAT_LOG[who].push({ role: "user", text: text, at: Date.now() });
  renderChatLog(); renderDossierChat(); renderConvoPanel();
  const controller = new AbortController();
  ptt.chatAbort = controller;
  const timing = { started: performance.now(), input_mode: VOICE_CFG.input_mode,
    pause_wait_ms: ptt.heard && ptt.lastVoiceAt
      ? Math.max(0, Date.now() - ptt.lastVoiceAt - (ptt.transcriptionMs || 0)) : null,
    silence_wait_ms: ptt.silenceWaitMs,
    transcription_ms: ptt.transcriptionMs ?? null };
  ptt.transcriptionMs = null;
  ptt.silenceWaitMs = null;
  let partial = '';
  const speech = createVoiceQueue(who, controller.signal, current, (spoken) => {
    if (!agentEntry) {
      agentEntry = { role: 'agent', text: '', at: Date.now(), full: '' };
      CHAT_LOG[who].push(agentEntry);
    }
    showReply(spoken);
  }, timing);
  const onDelta = (delta) => {
    if (!current()) return;
    if (timing.first_text_ms === undefined) timing.first_text_ms = performance.now() - timing.started;
    partial += delta;
    speech.feed(partial);
  };
  const onTool = (phrase) => { if (current()) speech.toolStarted(phrase); };
  streamVoiceReply(who, text, controller.signal, onDelta, backend => { timing.backend = backend; }, onTool).then(async (reply) => {
    if (!current()) return;
    const clean = (reply || '').trim() || '(no reply)';
    if (!agentEntry) {
      agentEntry = { role: 'agent', text: '', at: Date.now(), full: clean };
      CHAT_LOG[who].push(agentEntry);
    }
    agentEntry.full = clean;
    pttState('', '');
    if (ptt.abort) { ptt.abort = false; voiceStop(); showReply(clean); return; }
    await speech.finish(clean);
    timing.outcome = current() ? 'completed' : 'cancelled';
  }).catch((e) => {
    if (!current()) return;
    timing.outcome = 'failed';
    voiceStop();
    pttState("could not reach " + homeAgentName().toLowerCase() + ': ' + e.message, "bad");
  })
    .finally(() => {
      timing.total_ms = performance.now() - timing.started;
      if (!timing.outcome) timing.outcome = controller.signal.aborted ? 'cancelled' : 'failed';
      const { started, ...record } = timing;
      window.__jarvisVoiceTimings = [...(window.__jarvisVoiceTimings || []), record].slice(-50);
      // Measurement must never disturb the conversation, so any failure here is ignored.
      try {
        fetch('/api/voice/timing', { method: 'POST', keepalive: true,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record) }).catch(() => {});
      } catch (error) { /* measurement only */ }
      if (ptt.chatAbort === controller) ptt.chatAbort = null;
      if (!current()) return;
      stopInterruptRecognition();
      // Whatever became of the audio - failed, cancelled, blocked by the browser - the FULL
      // reply has to be on screen. A half-revealed answer left behind is worse than no reveal.
      VOICE.reveal = null;
      ptt.finishReply();
      ptt.finishReply = null;
      ptt.busy = false;
      ptt.speaking = false;
      if (window.renderConversationShell) window.renderConversationShell();
      // The agent has stopped talking, so give the microphone straight back. The short gap
      // keeps the tail of the reply out of the mic on speakers.
      if (ptt.convo) setTimeout(() => { if (current()) convoNext(); }, 320);
    });
}

// Scenario 3: record with MediaRecorder, which EVERY browser has, and let the server transcribe.
// This is the whole point of scenario 3: speech recognition in the browser is a Chrome
// feature, so on Firefox or Safari scenario 1 and 2 simply cannot hear you.
function recStart() {
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    pttState("this browser cannot record", "bad"); return;
  }
  vsBeginTurn();                      // scenario 3 can be entered directly, not only via pttStart
  convoBegin();
  ptt.listening = true;
  ptt.stopping = false;
  globeLive(true);
  convoArm();
  // MediaRecorder records until it is told to stop, so scenario 3 never had the
  // cut-on-pause problem that scenario 1 and 2 had. Same wording so the two feel identical.
  pttState("listening, just pause when you are done", "live");
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    if (!ptt.listening) { stream.getTracks().forEach((t) => t.stop()); return; }
    const mr = new MediaRecorder(stream);
    const chunks = [];
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };

    // ---- live preview -----------------------------------------------------------------
    // Scenario 3 cannot know the words until the clip is uploaded, so the screen used to stay
    // empty for the whole sentence. This fills it, and NEVER feeds what gets sent: `mr` above
    // is untouched, and its transcript replaces the preview the moment it arrives.
    //
    // Chrome's recogniser is preferred - word by word, instant, and free. Where it does not
    // exist, a SECOND recorder posts the clip-so-far every 2.5s instead. That one is billed per
    // call, which is why it is the fallback and not the default.
    let prev = null, pre = null, flight = 0, seq = 0, done = 0;
    const pchunks = [];
    const preview = (raw) => {
      if (done || !ptt.listening) return;
      const t = sttClean(raw);
      if (t) { pttSaid(t); chatLiveUser(t); }
    };
    if (SR && !SR_REFUSED) {
      try {
        prev = new SR();
        prev.lang = "en-GB";
        prev.interimResults = true;
        prev.continuous = true;
        prev.onresult = (e) => {
          let said = "";
          for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript;
          preview(said);
        };
        prev.onerror = () => {};
        // Chrome closes the recogniser on a pause. Reopen it, or the preview dies mid-sentence.
        prev.onend = () => { if (!done && ptt.listening && prev) { try { prev.start(); } catch (e) {} } };
        prev.start();
      } catch (e) { prev = null; }
    }
    if (!prev) {
      const interim = () => {
        if (flight || done || !ptt.listening || !pchunks.length) return;
        const part = new Blob(pchunks, { type: pchunks[0].type || "audio/webm" });
        if (part.size < 1200) return;
        const mine = ++seq;
        flight = 1;
        fetch("/api/transcribe", { method: "POST", headers: { "Content-Type": part.type }, body: part })
          .then((r) => r.json())
          .then((d) => { if (mine === seq) preview(d && d.text); })
          .catch(() => {})
          .finally(() => { flight = 0; });
      };
      try {
        pre = new MediaRecorder(stream);
        pre.ondataavailable = (e) => { if (e.data && e.data.size) pchunks.push(e.data); interim(); };
      } catch (e) { pre = null; }
    }

    mr.onstop = () => {
      const cancelled = ptt.cancelled || !ptt.convo;
      done = 1; seq++;                   // retire the preview, whichever kind it is
      try { if (prev) { prev.onend = null; prev.onresult = null; prev.stop(); } } catch (e) {}
      try { if (pre && pre.state !== "inactive") pre.stop(); } catch (e) {}
      vwStop();
      stream.getTracks().forEach((t) => t.stop());   // release the mic, drop the browser dot
      ptt.listening = false;
      ptt.latched = false;
      globeLive(false);
      if (cancelled) { ptt.cancelled = false; return; }
      const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
      if (blob.size < 1200) { pttState("did not catch that", "bad"); return; }
      pttState("transcribing", "think");
      const transcribeAt = performance.now();
      fetch("/api/transcribe", {
        method: "POST", headers: { "Content-Type": blob.type }, body: blob,
      }).then((r) => r.json()).then((d) => {
        ptt.transcriptionMs = performance.now() - transcribeAt;
        const said = sttClean(d && d.text);
        if (said) { pttSaid(said); pttSend(said); }
        else { chatLiveDrop();     // nothing heard: take the provisional bubble back out
               pttState(d.error ? "could not transcribe" : "did not catch that", "bad"); }
      }).catch(() => pttState("could not reach the transcriber", "bad"));
    };
    ptt.rec = mr;
    VW.micStream = stream;
    vwFromStream(stream);        // reuse the recorder's stream, do not open a second mic
    mr.start();                  // UNCHANGED: one continuous blob is what gets transcribed
    if (pre) { try { pre.start(2500); } catch (e) { pre = null; } }
  }).catch((e) => {
    ptt.listening = false; globeLive(false);
    pttState(e && e.name === "NotAllowedError"
      ? "microphone blocked, allow it in the browser" : "could not open the microphone", "bad");
  });
}

/* ---------- ALWAYS LISTEN ----------
   Optional, off by default. While nobody is being talked to, the mic listens for an agent being
   called. Everything heard is only compared against agent calls here: nothing is kept or sent on
   by this page. It stands aside whenever a conversation, dictation or spoken reply needs the mic. */
const WAKE = { rec: null, blocked: false, refused: 0, failures: 0, startedAt: 0, retryAt: 0, guesses: [], pause: null, notes: 0 };
const WAKE_PAUSE_MS = 900;
const WAKE_REFUSALS_BEFORE_BLOCK = 3;

// Event names only, and a limited number per page, so a silent failure can be diagnosed from the
// timings file. Words never go here: the server keeps only known labels.
function wakeNote(wake) {
  if (WAKE.notes++ >= 40) return;
  try {
    fetch("/api/voice/timing", { method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ wake }) }).catch(() => {});
  } catch (e) { /* diagnostics must never disturb listening */ }
}

function wakeStop() {
  const rec = WAKE.rec;
  clearTimeout(WAKE.pause);
  if (!rec) return;
  WAKE.rec = null;
  rec.onresult = rec.onerror = rec.onend = null;
  try { rec.abort(); } catch (e) { /* it had already stopped */ }
}

function wakeAnswer(call) {
  wakeStop();
  if (!call.rest) { setHomeAgent(call.key, { alwaysGreet: true }); return; }
  setHomeAgent(call.key, { greet: false });
  convoBegin();
  renderConvoMic();
  renderConvoPanel();
  pttSend(call.rest);
}

function wakeStart() {
  const rec = new SR();
  rec.lang = "en-GB";
  rec.continuous = true;
  // A continuous recogniser may not close a phrase until it is stopped, so results are read as
  // they build up and judged at the first pause, the same way a conversation turn is.
  rec.interimResults = true;
  rec.maxAlternatives = 3;            // a name the first guess got wrong is often in the second
  rec.onresult = (e) => {
    if (WAKE.rec !== rec || !e.results.length) return;
    WAKE.refused = 0;                 // it is hearing, so access is fine
    const earlier = Array.from(e.results).slice(0, -1).map((r) => r[0].transcript).join(" ");
    WAKE.guesses = Array.from(e.results[e.results.length - 1]).map((a) => (earlier + " " + a.transcript).trim());
    clearTimeout(WAKE.pause);
    WAKE.pause = setTimeout(() => wakeJudge(rec), WAKE_PAUSE_MS);
  };
  rec.onerror = (e) => {
    wakeNote("error-" + (e.error || "unknown"));
    if (e.error !== "not-allowed" && e.error !== "service-not-allowed") return;
    wakeStop();
    // The speech system can refuse one start while access is granted, so retry quietly. Refusals in
    // a row with nothing heard between them mean access really is off.
    WAKE.refused += 1;
    if (WAKE.refused < WAKE_REFUSALS_BEFORE_BLOCK) { WAKE.retryAt = Date.now() + 2000 * WAKE.refused; return; }
    WAKE.blocked = true;              // no retrying into a refusal until the owner next clicks
    pttState("always listen needs microphone and speech access", "bad");
  };
  rec.onend = () => {
    // Speech services end a long listen on their own, so restart, backing off if it keeps failing.
    wakeNote("ended");
    clearTimeout(WAKE.pause);
    WAKE.rec = null;
    WAKE.failures = Date.now() - WAKE.startedAt < 1000 ? WAKE.failures + 1 : 0;
    WAKE.retryAt = Date.now() + Math.min(30000, 500 * 2 ** WAKE.failures);
  };
  WAKE.rec = rec;
  WAKE.startedAt = Date.now();
  WAKE.guesses = [];
  wakeNote("started");
  try { rec.start(); } catch (e) { wakeNote("start-failed"); WAKE.rec = null; WAKE.retryAt = Date.now() + 2000; }
}

// The speaker paused. A call is answered; anything else is dropped, and listening starts afresh
// so the next sentence is judged on its own rather than added to what came before.
function wakeJudge(rec) {
  if (WAKE.rec !== rec) return;
  wakeNote("heard");
  for (const guess of WAKE.guesses) {
    const call = agentCallIn(guess, CREW, HOME_AGENT, { wake: true });
    if (call) { wakeNote("matched"); wakeAnswer(call); return; }
  }
  wakeStop();
  WAKE.retryAt = Date.now() + 300;
}

function wakeTick() {
  const free = VOICE_CFG.always_listen && SR && CREW.length && !WAKE.blocked
    && !ptt.convo && !ptt.listening && !ptt.busy && !ptt.speaking && !DICT.on && !VOICE.audio;
  if (!free) wakeStop();
  else if (!WAKE.rec && Date.now() >= WAKE.retryAt) wakeStart();
}
setInterval(wakeTick, 1000);

// A browser that refuses the mic until the owner has touched the page gets another try on that touch.
document.addEventListener("pointerdown", () => {
  if (!WAKE.blocked) return;
  WAKE.blocked = false;
  WAKE.refused = 0;
  WAKE.retryAt = 0;
  pttState("", "");                   // the warning no longer applies; a tap that opens the mic sets its own
  wakeTick();
}, true);

function pttStart(keepReply, capture = null) {
  if (ptt.busy || ptt.listening) return;
  wakeStop();                         // the browser only lets one listener hold the mic
  convoBegin();                       // every start opens a conversation, not a single turn
  ptt.abort = false;
  vsBeginTurn(keepReply);             // wipes the previous exchange off the globe
  if (VOICE_CFG.input_mode === "studio" || VOICE_CFG.input_mode === "google") return recStart();
  if ((!SR || SR_REFUSED) && canServerTranscribe()) return recStart();
  if (!SR) { pttState("this browser cannot listen, use comms", "bad"); return; }
  try {
    const rec = capture ? capture.rec : new SR();
    if (!capture) rec.lang = "en-GB";
    rec.interimResults = true;
    // CONTINUOUS. With continuous=false the browser stops at the FIRST pause and fires
    // onend, which sent the half-finished sentence: the moment you paused for breath,
    // it cuts the audio and sends it". A thinking pause is not the end of a turn. Only a
    // second tap ends it now.
    rec.continuous = true;
    ptt.said = "";
    ptt.saidFinal = false;
    ptt.finalText = "";
    ptt.stopping = false;
    ptt.restarts = 0;
    let recognitionStartedAt = Date.now();
    ptt.cancelled = false;
    let baseIndex = capture ? capture.from : 0, completedText = "";
    const inputStream = capture && capture.stream;
    const inputTrack = inputStream && inputStream.getAudioTracks()[0];
    const results = new Map();

    rec.onresult = (e) => {
      if (ptt.rec !== rec || !ptt.listening || ptt.stopping || ptt.cancelled) return;
      // Results at a given index are revisions, including the interim -> final transition.
      // An adopted recogniser can also have older, finalised speaker-echo results to skip.
      for (const index of results.keys()) { if (index >= e.results.length) results.delete(index); }
      for (let i = Math.max(baseIndex, e.resultIndex || 0); i < e.results.length; i++) {
        const r = e.results[i];
        const raw = r[0].transcript.trim();
        const text = capture && i === capture.from ? voiceWithoutEcho(raw, capture.echoText) : raw;
        results.set(i, { text, final: r.isFinal });
      }
      const pieces = [...results.entries()].sort((a, b) => a[0] - b[0]).map((item) => item[1]);
      ptt.finalText = [completedText, ...pieces.filter((item) => item.final).map((item) => item.text)].filter(Boolean).join(" ");
      ptt.said = [completedText, ...pieces.map((item) => item.text)].filter(Boolean).join(" ");
      ptt.saidFinal = pieces.length > 0 && pieces[pieces.length - 1].final;
      if (ptt.said) {
        ptt.heard = true;
        ptt.lastVoiceAt = Date.now();   // this IS the silence detector for scenarios 1 and 2
        if (VS.reply) VS.reply = "";    // first words of the new turn clear the old answer
      }
      pttSaid(ptt.said);
    };

    rec.onerror = (e) => {
      if (ptt.rec !== rec || !ptt.listening) return;
      // "no-speech" and "aborted" are normal while waiting through a pause. Ending the
      // turn on those would reintroduce exactly the bug this is fixing.
      if (e.error === "no-speech" || e.error === "aborted") return;
      // The browser's own recogniser refused, not the microphone: the desktop app's WebKit
      // (Apple's recogniser) answers service-not-allowed, Brave answers network. Record and let
      // the server transcribe instead, for this turn and every later one on this page.
      if ((e.error === "service-not-allowed" || e.error === "network") && canServerTranscribe()) {
        SR_REFUSED = true;
        ptt.rec = null;                 // retire this recogniser: its onend must not act
        ptt.listening = false;
        convoDisarm(); vwStopMic(); vwStop();
        recStart();
        return;
      }
      ptt.listening = false;
      ptt.latched = false;
      ptt.stopping = false;
      convoDisarm(); vwStopMic(); vwStop();
      globeLive(false);
      pttState(e.error === "not-allowed" ? "microphone blocked, allow it in the browser"
        : e.error === "service-not-allowed" ? "speech recognition blocked, allow it in System Settings, Privacy"
        : "listening failed", "bad");
    };

    rec.onend = () => {
      if (ptt.rec !== rec || !ptt.listening) return;
      // Deliberate stop (second tap, or releasing a hold): finish the turn and send.
      if (ptt.stopping || !ptt.latched) {
        ptt.listening = false;
        ptt.latched = false;
        ptt.stopping = false;
        globeLive(false);
        vwStopMic(); vwStop();      // mic released; meter rests until the reply plays
        if (ptt.cancelled) {
          // Wipe the half-said sentence off the stage too, or the abandoned words sit there
          // looking like they were sent.
          ptt.cancelled = false;
          VS.said = ""; VS.reply = "";
          pttSaid("");
          pttState("cancelled", "");
          return;
        }
        if (ptt.said) pttSend(ptt.said);
        // Ending a turn having heard nothing is a FAILURE, not a return to rest. The idle
        // hint was indistinguishable from "nothing happened" and hid the real problem.
        else pttState("did not catch that, tap the globe and speak", "bad");
        return;
      }
      // Otherwise the browser ended it on its own, which Chrome does after a few seconds
      // of silence even with continuous=true. Restart so the mic stays open. The counter
      // is a backstop: a genuinely broken mic would otherwise spin here forever.
      ptt.restarts = Date.now() - recognitionStartedAt < 1000 ? ptt.restarts + 1 : 0;
      if (ptt.restarts > 10) {
        ptt.listening = false; ptt.latched = false; globeLive(false);
        convoDisarm(); vwStopMic(); vwStop();
        pttState("microphone kept dropping, tap to try again", "bad");
        return;
      }
      recognitionStartedAt = Date.now();
      completedText = ptt.said;
      results.clear();
      baseIndex = 0;
      capture = null;
      try { if (inputTrack) rec.start(inputTrack); else rec.start(); } catch (err) { /* already restarting */ }
    };

    ptt.rec = rec;
    ptt.listening = true;
    globeLive(true);
    convoArm();
    pttState("listening, just pause when you are done", "live");
    if (capture) rec.onresult(capture.event); else rec.start();
    // SpeechRecognition does the listening but never hands over its audio, so the meter
    // needs its own stream. Permission is already granted at this point, so no second
    // prompt. Failure here costs the animation, never the turn.
    if (inputStream) {
      VW.micStream = inputStream;
      vwFromStream(inputStream);
    } else if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      navigator.mediaDevices.getUserMedia({ audio: true }).then((st) => {
        if (ptt.rec !== rec || !ptt.listening) { st.getTracks().forEach((t) => t.stop()); return; }
        VW.micStream = st;
        vwFromStream(st);
      }).catch(() => {});
    }
  } catch (e) { ptt.listening = false; globeLive(false); pttState("could not start the microphone", "bad"); }
}

// Abandon the turn: close the mic and send NOTHING. Distinct from pttStop(), which ends a
// turn and submits whatever was heard.
function pttCancel() {
  if (!ptt.listening) return;
  convoDisarm();
  ptt.cancelled = true;
  ptt.latched = false;
  ptt.stopping = true;              // so onend takes the deliberate branch, not the restart
  // ptt.rec holds a SpeechRecognition (scenarios 1-2) or a MediaRecorder (scenario 3).
  // Both expose stop(), and both land in a handler that checks ptt.cancelled.
  if (ptt.rec) { try { ptt.rec.stop(); } catch (e) { /* already stopped */ } }
}
function pttStop() {
  convoDisarm();
  // Mark the stop as deliberate BEFORE calling stop(), so onend sends instead of
  // restarting. Works for both engines: SpeechRecognition and MediaRecorder each
  // expose stop().
  ptt.stopping = true;
  if (ptt.rec && ptt.listening) { try { ptt.rec.stop(); } catch (e) { /* already stopped */ } }
}

(function wirePtt() {
  // The GLOBE is the button: it is the biggest thing on the page, it is
  // always on screen whatever the window size, and a separate round button kept getting
  // pushed below the fold on short windows.
  //
  // Two gestures, both of which he asked for:
  //   TAP   - a quick press latches the mic ON. It stays open through pauses and closes
  //           ONLY on the next tap. This is the primary gesture.
  //   HOLD  - press and hold, speak, let go. Walkie-talkie. Cannot leave the mic open.
  // A press is a HOLD only if it ran past HOLD_MS *and* the mic actually heard something.
  //
  // A latched mic used to close itself at the first pause, because recognition ran with
  // continuous=false, which cuts the audio and sends the moment you pause for breath.
  // Recognition is continuous now and pttStart() restarts it if the browser drops it, so
  // only a second tap ends the turn. Do not set continuous=false again.
  // Cancel lives inside the voice stage, which overlays the globe. stopPropagation keeps the
  // click off the globe's own mousedown handler, which would toggle the mic straight back on.
  const cancelEl = document.getElementById("vstage-cancel");
  if (cancelEl) {
    cancelEl.addEventListener("mousedown", (e) => e.stopPropagation());
    cancelEl.addEventListener("click", (e) => { e.stopPropagation(); pttCancel(); });
  }
  const globe = document.querySelector(".globe");
  if (!globe) return;
  // 300ms was far too short. A deliberate click on a 620px globe routinely lasts longer,
  // so ordinary clicks were classified as holds and pttStop() ran on RELEASE - closing the
  // mic before the user had said a word. The turn then ended with an empty transcript and the
  // idle hint, which reads as "the button does nothing".
  // Tapping again showed "tap the globe to talk" instead of ending the turn, which reads as a bug.
  const HOLD_MS = 700;
  let pressAt = 0;
  let swallowPress = false;   // the press that closes a latched mic must not reopen it

  function down(e) {
    if (e && e.button !== undefined && e.button !== 0) return;   // left button only
    // ANY press while the mic is open ends the turn - not only a press while LATCHED.
    // Several paths clear the latch while the microphone is still open (a recognition
    // error, a browser-initiated end, touchcancel, the keyboard handler). In that state
    // the next tap fell through to pttStart(), which returns immediately because it is
    // already listening - so the tap did NOTHING and the mic could not be closed.
    // Observed mid-demo: you get "listening", you tap again when you are done, but when you tap
    // again, it doesn't work." Ending the turn is always right here, so the latch is no
    // longer part of the decision.
    if (ptt.listening) {
      swallowPress = true;
      ptt.latched = false;
      // A pause already ends the turn, so a tap no longer has to mean "send". With words in
      // hand it means "send it NOW, do not wait for the pause"; with nothing said there is
      // nothing to send, so it means "we are done".
      if (ptt.said) pttStop();
      else convoEnd("conversation ended");
      return;
    }
    // The agent is mid-sentence. Take the floor instead of ignoring the press - this is the
    // interruption you want when it has misunderstood and is three sentences into an answer.
    if (ptt.speaking) {
      swallowPress = true;
      pttInterrupt();
      return;
    }
    if (ptt.busy) {                    // still thinking: nothing to interrupt, so stop instead
      swallowPress = true;
      convoEnd("conversation ended");
      return;
    }
    swallowPress = false;
    pressAt = Date.now();
    pttStart();
  }

  function up() {
    if (swallowPress) { swallowPress = false; return; }
    if (!ptt.listening) return;
    // Ending a turn on release is only right for a walkie-talkie hold, and a hold that heard
    // NOTHING was not a hold - it was a slow click. Releasing with an empty transcript
    // therefore LATCHES instead of ending the turn, so the mic stays open and the user can
    // speak. Only a real second tap, or a hold they actually spoke during, closes it.
    if (Date.now() - pressAt >= HOLD_MS && ptt.said) {
      pttStop();                       // a genuine hold, with speech in it
      return;
    }
    ptt.latched = true;                // tap, or a slow click: keep listening through pauses
    pttState("listening, just pause when you are done", "live");
  }

  globe.addEventListener("mousedown", down);
  globe.addEventListener("touchstart", (e) => { e.preventDefault(); down(); }, { passive: false });
  globe.addEventListener("mouseup", up);
  globe.addEventListener("touchend", up);
  globe.addEventListener("touchcancel", () => { ptt.latched = false; pttStop(); });
  // NOT mouseleave. Dragging off a 620px globe mid-sentence is easy, and cutting someone
  // off for moving the mouse is the kind of thing that makes a feature feel broken.

  // Keyboard: hold space. Ignored while typing, so Comms is unaffected.
  document.addEventListener("keydown", (e) => {
    if (e.code !== "Space" || e.repeat) return;
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    e.preventDefault();
    if (ptt.listening) {                                             // same rule as the globe
      ptt.latched = false;
      if (ptt.said) pttStop(); else convoEnd("conversation ended");
      return;
    }
    if (ptt.speaking) { pttInterrupt(false); return; }
    if (ptt.busy) { convoEnd("conversation ended"); return; }
    pttStart();
  });
  document.addEventListener("keyup", (e) => {
    if (e.code !== "Space") return;
    if (ptt.latched) return;           // latched by tap: space should not end it
    pttStop();
  });

  if (!SR) pttState("this browser cannot listen, use comms", "bad");
})();

/* ---------- 16. Comms (real agent turns) ----------
   Each send resumes that agent's newest live Hermes session on this box, so the
   reply has full memory and really does spend tokens. Busy state is per agent,
   so a slow turn with one agent never blocks talking to another. */
let CHAT_AGENT = "default";
const CHAT_LOG = {};    // agent key -> [{role, text}]
const CHAT_BUSY = {};   // agent key -> bool
const CHAT_META = {};   // agent key -> {session, telegram}

/* The team list scrolls when the window is short. Marked here rather than in CSS because
   "is this element scrolling" is not something a stylesheet can ask. */
function markRosterScroll() {
  const r = document.getElementById("chat-roster");
  if (r) r.classList.toggle("scrolls", r.scrollHeight > r.clientHeight + 1);
}

function renderChatRoster() {
  const host = document.getElementById("chat-roster");
  if (!host || !CREW.length) return;
  host.innerHTML = CREW.map((c, i) => {
    const accent = ACCENTS[i % ACCENTS.length];
    const busy = CHAT_BUSY[c.key];
    return `
      <button type="button" class="chat-agent${c.key === CHAT_AGENT ? " active" : ""}" data-chat="${esc(c.key)}">
        <span class="chat-avatar av" style="color:${accent}; border-color:${accent}44">
          ${avatarHTML(c.key, CREW_ICONS[c.key] || "radar", 15)}
        </span>
        <span class="grow">
          <span class="who">${esc(c.name)}</span>
          <span class="role">${esc(c.role)}</span>
        </span>
        <span class="comms-dot${busy ? " busy" : ""}" style="background:${busy ? "var(--hud-amber)" : accent}"></span>
      </button>`;
  }).join("");
  markRosterScroll();
}

/* The right rail: who you are talking to, what they are for, and how the work is split
   across the team. */
/* The ring answers to BOTH dimensions - as wide as most of the rail, never taller than the room
   left above the legend - and CSS can hold an aspect ratio or a height cap, not both at once
   without a breakpoint per window size. So it is measured here, once per render and again
   whenever the rail changes size. */
function sizeDonut() {
  const wrap = document.querySelector(".comms-donut-wrap");
  const ring = wrap && wrap.querySelector(".comms-donut");
  const legend = document.querySelector(".comms-legend");
  const crew = wrap && wrap.parentElement;
  if (!ring || !legend || !crew) return;

  const n = legend.children.length || 1;
  if (!document.documentElement.classList.contains("immersive")) {
    const side = Math.round(Math.max(120, Math.min(196, wrap.clientWidth * 0.66)));
    ring.style.width = side + "px"; ring.style.height = side + "px";
    legend.style.setProperty("--rowh", "32px");
    wrap.style.display = "";
    ring.classList.toggle("tiny", false);
    return;
  }
  const GAP = 5, CREW_GAP = 14;
  const avail = crew.clientHeight;          // basis 0, so this is the room left, not the content

  // Rows take a real share of the column - not a third but closer to half - because the ring
  // is capped by the rail's WIDTH and cannot grow to absorb a tall window on its own. Whatever
  // the rows do not take turns into empty panel. Bounds are what reads well: under 26px the
  // type crowds its box, over 56px a row stops looking like a legend.
  const rowH = Math.max(26, Math.min(56, Math.round((avail * 0.42 - (n - 1) * GAP) / n)));
  legend.style.setProperty("--rowh", rowH + "px");

  // The ring gets the rest, still square and still short of the panel edges.
  const room = avail - (n * rowH + (n - 1) * GAP) - CREW_GAP;
  let side = Math.max(64, Math.min(Math.round(wrap.clientWidth * 0.88), room));
  ring.style.width = side + "px";
  ring.style.height = side + "px";

  // Correction pass, in the order things should be given up. The arithmetic above works from
  // the column it was handed, which on a short window is still ~80px optimistic - and what fell
  // out of the bottom of the panel was the legend, with nothing on screen to say it had.
  // The legend is the data: four names and their share. The ring is the picture of it. So the
  // ring shrinks, then the ring goes, and only then do the rows tighten.
  const rail = document.getElementById("comms-info");
  const over = () => (rail ? rail.scrollHeight - rail.clientHeight : 0);

  if (over() > 1) {                                  // 1. take it off the ring
    side = Math.max(64, side - over());
    ring.style.width = side + "px";
    ring.style.height = side + "px";
  }
  if (over() > 1) {                                  // 2. drop the ring, keep the key
    wrap.style.display = "none";
  } else {
    wrap.style.display = "";
  }
  if (over() > 1) {                                  // 3. tighten the rows
    const tight = Math.max(22, rowH - Math.ceil(over() / n));
    legend.style.setProperty("--rowh", tight + "px");
  }
  // 4. and if it STILL will not fit - an 800px-tall window ran 53px over with the ring already
  // gone and the rows already at their floor - the tagline goes. Losing one line of description
  // beats losing half the team off the bottom of the panel.
  const about = rail && rail.children[1];
  if (about) about.style.display = over() > 1 ? "none" : "";
  ring.classList.toggle("tiny", side < 130);
}

(function watchRail() {
  const rail = document.getElementById("comms-info");
  if (rail && window.ResizeObserver) new ResizeObserver(sizeDonut).observe(rail);
})();

function renderCommsInfo() {
  const host = document.getElementById("comms-info");
  if (!host || !CREW.length) return;
  const i = Math.max(0, CREW.findIndex((c) => c.key === CHAT_AGENT));
  const c = CREW[i] || CREW[0];
  const accent = ACCENTS[i % ACCENTS.length];
  const busy = CHAT_BUSY[c.key];

  // Team activity as a segmented DONUT, one arc per member sized by that member's share of
  // logged sessions. Real numbers only - an even split is what you SHOULD see when nobody has
  // done anything yet.
  const vals = CREW.map((x) => Math.max(0, x.sessions || 0));
  const total = vals.reduce((a, b) => a + b, 0);
  const R = 43, SW = 3, SW_ON = 4.4, GAP = 4.5, CIRC = 2 * Math.PI * R;
  let at = 0;
  const ring = CREW.map((x, k) => {
    const share = total ? (vals[k] / total) : (1 / CREW.length);
    const on = x.key === c.key;
    const w = on ? SW_ON : SW;
    // A round cap sticks out by half the stroke at each END, so the drawn length is shortened
    // by a whole stroke width plus the gap. Without that the caps overlap their neighbours and
    // four colours read as one smear. Clamped to a hair so a 1% agent is still a visible dot
    // rather than vanishing.
    const len = Math.max(0.1, share * CIRC - GAP - w);
    const start = at + (GAP + w) / 2;
    at += share * CIRC;
    const calm = !document.documentElement.classList.contains("immersive");
    const stroke = calm ? (on ? "var(--accent)" : "var(--line-strong)") : ACCENTS[k % ACCENTS.length];
    return `<circle cx="50" cy="50" r="${R}" fill="none" stroke="${stroke}"
        stroke-width="${w}" stroke-linecap="round" opacity="${on || calm ? 1 : 0.5}"
        stroke-dasharray="${len.toFixed(2)} ${(CIRC - len).toFixed(2)}"
        stroke-dashoffset="${(-start).toFixed(2)}"/>`;
  }).join("");
  const selPct = total ? Math.round((vals[i] / total) * 100) : Math.round(100 / CREW.length);

  host.innerHTML = `
    <div class="comms-card">
      <span class="comms-card-avatar av" style="color:${accent}; border-color:${accent}55">
        ${avatarHTML(c.key, CREW_ICONS[c.key] || "radar", 21)}
      </span>
      <div class="comms-card-name">${esc(c.name)}</div>
      <div class="comms-card-role">${esc(c.role)}</div>
      <span class="comms-pill${busy ? " thinking" : ""}">${busy ? "thinking" : "online"}</span>
    </div>

    <div>
      <div class="comms-block-title">About ${esc(c.name)}</div>
      <div class="comms-about">${esc(c.tagline || "")}</div>
    </div>

    <div class="comms-activity">
      <div class="comms-block-title">Team activity<span class="comms-block-note">${
        total ? num(total) + " sessions" : "nothing logged yet"}</span></div>
      <div class="comms-crew">
        <div class="comms-donut-wrap">
          <div class="comms-donut">
            <svg viewBox="0 0 100 100" role="img"
                 aria-label="Share of logged sessions, per agent">
              <!-- only the arcs are rotated to start at twelve o'clock; the text must not be -->
              <g transform="rotate(-90 50 50)">
                <circle cx="50" cy="50" r="${R}" fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="${SW}"/>
                ${ring}
              </g>
              <text class="donut-pct" x="50" y="46" text-anchor="middle" dominant-baseline="central" font-size="17">${selPct}%</text>
              <text class="donut-who" x="50" y="60" text-anchor="middle" dominant-baseline="central" font-size="6.5" fill="${accent}">${esc(c.name || "")}</text>
            </svg>
          </div>
        </div>
        <div class="comms-legend">
          ${CREW.map((x, k) => {
            const pct = total ? Math.round((vals[k] / total) * 100) : Math.round(100 / CREW.length);
            const a = ACCENTS[k % ACCENTS.length];
            // data-chat is the same hook the team list on the left uses, so a row is a way to
            // switch agent as well as a key to the ring.
            return `<button type="button" class="comms-leg${x.key === c.key ? " on" : ""}"
                data-chat="${esc(x.key)}" style="--c:${a}; --c-glow:${a}2E; --c-line:${a}73"
                title="${esc(x.name)} - ${num(x.sessions || 0)} sessions">
                <span class="comms-dot" style="background:${a}"></span>
                <span class="comms-leg-name">${esc(x.name)}</span>
                <span class="comms-leg-pct">${pct}%</span>
              </button>`;
          }).join("")}
        </div>
      </div>
    </div>`;
  sizeDonut();
}

function gatewayStatus(gateway = {}) {
  if (gateway.packaged) {
    return { level: "healthy", text: "Local",
      detail: "Running on this Mac. Telegram and scheduled jobs need a Hermes gateway, which this app does not run." };
  }
  if (gateway.local_only) {
    return { level: "healthy", text: "Gateway off by design",
      detail: "This local test copy runs without a gateway. Typed chat and voice still work." };
  }
  if (gateway.state === "degraded") {
    const unavailable = (gateway.unavailable_platforms || []).join(", ");
    return { level: "partial", text: "Gateway degraded",
      detail: "Gateway process is running with limited service." + (unavailable ? ` Unavailable platforms: ${unavailable}.` : "") };
  }
  if (gateway.state === "starting" || gateway.state === "stopping") {
    return { level: "partial", text: `Gateway ${gateway.state}`, detail: `Gateway is ${gateway.state}.` };
  }
  if (gateway.state !== "running") {
    return { level: "down", text: "Gateway down", detail: "Gateway is not running." };
  }
  // The API's connected Telegram state is "up"; adapter membership alone is not health.
  if (gateway.telegram === "up" || gateway.telegram === "connected") {
    return { level: "healthy", text: "Fully healthy", detail: "Gateway is running; Telegram is connected." };
  }
  if (gateway.telegram === "disabled") {
    return { level: "healthy", text: "Gateway running",
      detail: "Gateway is running. Telegram is intentionally disabled for this local dashboard." };
  }
  const telegram = gateway.telegram === "disabled" ? "disabled" : "not connected";
  return { level: "partial", text: `Partial · Telegram ${telegram}`,
    detail: `Gateway is running; Telegram is ${telegram}.` };
}

let gatewayNoticeCursor;
function notifyGatewayEvents(feed) {
  if (!feed || !feed.runId || !Array.isArray(feed.events)) return;
  if (gatewayNoticeCursor === undefined) {
    try { gatewayNoticeCursor = JSON.parse(sessionStorage.getItem('local-gateway-notices') || 'null'); }
    catch (_) { gatewayNoticeCursor = null; }
  }
  if (!gatewayNoticeCursor || gatewayNoticeCursor.runId !== feed.runId) {
    // Establish a baseline on opening the dashboard; do not replay old incidents.
    gatewayNoticeCursor = {runId: feed.runId, id: Math.max(0, ...feed.events.map(e => e.id))};
  } else {
    for (const event of feed.events) {
      if (event.id <= gatewayNoticeCursor.id) continue;
      if (event.kind === 'crashed' || event.kind === 'recovered') {
        toast(event.message, event.kind === 'crashed' ? 'bad' : 'good');
      }
      gatewayNoticeCursor.id = event.id;
    }
  }
  try { sessionStorage.setItem('local-gateway-notices', JSON.stringify(gatewayNoticeCursor)); }
  catch (_) { /* The in-memory cursor still prevents duplicate notices. */ }
}

function renderGatewayStatus(gateway) {
  notifyGatewayEvents(gateway && gateway.notifications);
  const status = gatewayStatus(gateway || {});
  document.querySelectorAll(".uplink, #comms-sys").forEach((element) => {
    element.dataset.health = status.level;
    element.title = status.detail;
    element.setAttribute("aria-label", `${status.text}. ${status.detail}`);
    const text = element.querySelector(".uplink-text, .comms-sys-sub");
    if (text) text.textContent = status.text;
  });
}

function renderCommsSys() {
  renderGatewayStatus(STATE && STATE.gateway);
}

// Declared ABOVE its first reader on purpose: `let` is not hoisted like `var`, and a
// render triggered before this line would throw on the temporal dead zone.
let COMMS_Q = "";

/* Pin the Comms transcript to its newest message.
   `settle` re-runs it across the next two animation frames. Entering the view is the reason
   it exists: renderChatLog already pins, but while the section is hidden the log has no
   scrollHeight to pin to, so that pin is a no-op and the transcript opens on the very first
   message - which is what the owner kept having to scroll past. */
function pinChatLog(settle) {
  const log = document.getElementById("chat-log");
  if (!log) return;
  const jump = () => { if (log.scrollHeight > log.clientHeight) log.scrollTop = log.scrollHeight; };
  jump();
  if (settle) requestAnimationFrame(() => { jump(); requestAnimationFrame(jump); });
}

function renderChatLog() {
  if (window.renderConversationShell) window.renderConversationShell();
  const log = document.getElementById("chat-log");
  const who = document.getElementById("chat-who");
  const sub = document.getElementById("chat-sub");
  const state = document.getElementById("chat-state");
  const input = document.getElementById("chat-text");
  const send = document.getElementById("chat-send");
  const headAv = document.getElementById("comms-head-avatar");
  if (!log) return;

  const idx = Math.max(0, CREW.findIndex((x) => x.key === CHAT_AGENT));
  const c = CREW[idx];
  const accent = ACCENTS[idx % ACCENTS.length];
  const meta = CHAT_META[CHAT_AGENT] || {};
  const busy = !!CHAT_BUSY[CHAT_AGENT];

  if (who) who.textContent = c ? c.name : "\u2014";
  if (headAv && c) {
    headAv.style.color = accent;
    headAv.style.borderColor = accent + "55";
    headAv.classList.add("av");
    headAv.classList.remove("av-off");
    headAv.innerHTML = avatarHTML(c.key, CREW_ICONS[c.key] || "radar", 20);
  }
  if (sub) {
    sub.textContent = c
      ? (meta.session ? (meta.telegram ? "live telegram thread" : "live session " + meta.session)
                      : "no session yet — the first message starts one")
      : "select an agent";
  }
  if (state) {
    state.textContent = busy ? "thinking" : "online";
    state.className = "comms-pill" + (busy ? " thinking" : "");
  }
  if (input) input.placeholder = c ? `Message ${c.name}\u2026` : "Type your message\u2026";
  if (send) send.disabled = busy;

  const q = (COMMS_Q || "").trim().toLowerCase();
  const msgs = (CHAT_LOG[CHAT_AGENT] || []).filter((m) => !q || (m.text || "").toLowerCase().includes(q));
  const mark = (t) => {
    if (!q) return esc(t);
    // Split the RAW text on the query and escape each piece, rather than escaping first and then
    // running a regex over the result. Searching "t" used to match inside the entity "&lt;" and
    // split it into "&<span>lt</span>;", so the message showed its own HTML back at the reader.
    const rx = new RegExp("(" + q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")", "ig");
    return String(t || "").split(rx).map((part, i) =>
      (i % 2 ? '<span class="comms-hit">' + esc(part) + "</span>" : esc(part))).join("");
  };

  // Built as a string and compared before assigning: this render now runs on a timer (see
  // pollChatHistory), and re-assigning identical innerHTML restarts every bubble animation and
  // fights the scroll position.
  let _html = msgs.length
    ? msgs.map((m) => {
        const mine = m.role === "user";
        const av = mine ? "" : `<span class="comms-row-avatar av" style="color:${accent}; border-color:${accent}44">${avatarHTML(CHAT_AGENT, CREW_ICONS[CHAT_AGENT] || "radar", 14)}</span>`;
        const time = m.at ? new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
        // The index into the unfiltered log, so "Save to Library" still finds the reply while searching.
        const at = (CHAT_LOG[CHAT_AGENT] || []).indexOf(m);
        const save = !mine && !m.pending && (m.text || "").trim()
          ? ` <button type="button" class="chat-save" data-chat-save="${at}" title="Save this reply as a Library document">Save to Library</button>` : "";
        return `<div class="comms-row ${mine ? "user" : "agent"}">
            ${av}
            <div>
              <div class="comms-bubble${m.pending ? " pending" : ""}">${mark(m.text)}</div>
              <div class="comms-meta">${esc(time)}${mine ? ' <span class="comms-tick">\u2713\u2713</span>' : ""}${save}</div>
            </div>
          </div>`;
      }).join("")
    : `<div class="comms-empty">${q ? "nothing matches that" : "no messages in this session yet"}</div>`;

  // A real "typing" state, driven by the same flag that disables the send button.
  if (busy) {
    _html += `<div class="comms-typing">
        <span class="comms-row-avatar av" style="color:${accent}; border-color:${accent}44">${avatarHTML(CHAT_AGENT, CREW_ICONS[CHAT_AGENT] || "radar", 14)}</span>
        <div class="comms-typing-bubble">
          <span class="comms-typing-text">${esc(c ? c.name : "agent")} is typing</span>
          <span class="comms-eq"><i></i><i></i><i></i><i></i><i></i><i></i></span>
        </div>
      </div>`;
  }

  if (log.dataset.sig !== _html) {     // unchanged conversation: leave the DOM alone
    log.dataset.sig = _html;
    log.innerHTML = _html;
    pinChatLog();
  }

  const count = document.getElementById("comms-search-count");
  if (count) count.textContent = q ? `${msgs.length} match${msgs.length === 1 ? "" : "es"}` : "";
  renderCommsInfo();
  renderCommsSys();
}

(function wireComms() {
  document.addEventListener("click", function (e) {
    if (e.target.closest("[data-comms-home]")) { if (window.showView) window.showView("home"); return; }
    if (e.target.closest("#comms-search-btn")) {
      const bar = document.getElementById("comms-search");
      if (bar) {
        bar.hidden = !bar.hidden;
        if (bar.hidden) {
          // Clear the BOX too, not just the query behind it. Leaving the words there made a
          // reopened search look active while showing the whole unfiltered thread.
          COMMS_Q = "";
          const f = document.getElementById("comms-search-input");
          if (f) f.value = "";
          renderChatLog();
        }
        else { const f = document.getElementById("comms-search-input"); if (f) f.focus(); }
      }
      return;
    }
  });
  document.addEventListener("input", function (e) {
    if (e.target && e.target.id === "comms-search-input") { COMMS_Q = e.target.value; renderChatLog(); }
  });
})();

/* ---------- dictation on Comms ----------
   Speech to TEXT and nothing else: it fills the message box and stops there. The reply comes
   back in writing, which is the whole point of this page - the talking version lives on Home.
   Tap to start, tap to stop.

   Chrome hears you itself and the words appear as you speak. Everywhere else the clip is
   recorded and the server transcribes it when you stop, so the feature exists on Safari and Firefox
   too, just without the running commentary. */
const DICT = { on: false, rec: null, mr: null, stream: null, base: "", busy: false,
               sent: 0 };   // bumped on every send; stale writers check it

function dictBox() { return document.getElementById("chat-text"); }

function dictRender() {
  const btn = document.getElementById("comms-mic");
  if (!btn) return;
  btn.classList.toggle("on", DICT.on);
  btn.classList.toggle("busy", DICT.busy);
  btn.title = DICT.busy ? "Transcribing\u2026"
            : DICT.on ? "Listening - tap to stop"
            : "Dictate - tap to start, tap to stop";
}

function dictBase() {
  const box = dictBox();
  const v = box ? box.value.replace(/\s+$/, "") : "";
  return v ? v + " " : "";
}

function dictStart() {
  const box = dictBox();
  if (!box || DICT.on || DICT.busy) return;
  wakeStop();
  DICT.base = dictBase();
  const sentAt = DICT.sent;        // anything sent after this point invalidates what follows
  box.focus();

  if (SR) {
    let started = 0, quickEnds = 0;
    try {
      const rec = new SR();
      rec.lang = "en-GB";
      rec.interimResults = true;
      rec.continuous = true;
      rec.onstart = () => { started = Date.now(); };
      rec.onresult = (e) => {
        // Belt and braces with the detach in dictStop: a result already in flight must not
        // land in a box that has been stopped or sent since.
        if (DICT.rec !== rec || DICT.sent !== sentAt) return;
        let said = "";
        for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript;
        box.value = DICT.base + said.trim();
      };
      rec.onerror = () => dictStop();
      // Chrome closes the stream on its own after a pause, so reopen it - a breath must not end
      // the dictation, only the button does. But when it ends the INSTANT it starts there is no
      // speech service behind it, and reopening forever would be a hot loop. Three of those in
      // a row and it gives up quietly rather than spinning.
      rec.onend = () => {
        if (!DICT.on || DICT.rec !== rec) return;
        if (Date.now() - started < 400) {
          if (++quickEnds >= 3) { DICT.on = false; DICT.rec = null; dictRender(); return; }
        } else quickEnds = 0;
        DICT.base = dictBase();
        try { rec.start(); } catch (e) { DICT.on = false; DICT.rec = null; dictRender(); }
      };
      DICT.rec = rec;
      rec.start();
      DICT.on = true; dictRender();
      return;
    } catch (e) {
      // The recogniser exists but will not run. Fall through and record instead of leaving a
      // button that does nothing when pressed.
      DICT.rec = null;
    }
  }

  // No usable speech recognition: record, and let the server transcribe on stop.
  if (!navigator.mediaDevices || !window.MediaRecorder) return;
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    if (DICT.on === false && DICT.stream === null && !DICT.busy) { /* still wanted */ }
    const mr = new MediaRecorder(stream);
    const chunks = [];
    mr.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      DICT.stream = null;
      const blob = new Blob(chunks, { type: chunks.length ? chunks[0].type : "audio/webm" });
      if (!blob.size) { DICT.busy = false; dictRender(); return; }
      DICT.busy = true; dictRender();
      fetch("/api/transcribe", { method: "POST", headers: { "Content-Type": blob.type }, body: blob })
        .then((r) => r.json())
        .then((d) => {
          if (DICT.sent !== sentAt) return;      // sent while the server was transcribing
          if (d && d.text) { const b = dictBox(); if (b) b.value = DICT.base + d.text.trim(); }
        })
        .catch(() => {})
        .finally(() => { DICT.busy = false; dictRender(); const b = dictBox(); if (b) b.focus(); });
    };
    DICT.mr = mr; DICT.stream = stream;
    mr.start();
    DICT.on = true; dictRender();
  }).catch(() => { DICT.on = false; dictRender(); });
}

function dictStop() {
  if (!DICT.on) return;
  DICT.on = false;
  if (DICT.rec) {
    // Every handler, not just onend: the recogniser delivers its final result AFTER stop(),
    // and that result used to rewrite the message box once it had been sent.
    const rec = DICT.rec;
    DICT.rec = null;
    try { rec.onend = rec.onresult = rec.onerror = rec.onstart = null; rec.stop(); } catch (e) {}
  }
  if (DICT.mr && DICT.mr.state !== "inactive") { try { DICT.mr.stop(); } catch (e) {} }
  DICT.mr = null;
  dictRender();
  const b = dictBox(); if (b) b.focus();
}

document.addEventListener("click", function (e) {
  if (!e.target.closest("#comms-mic")) return;
  e.preventDefault();
  DICT.on ? dictStop() : dictStart();
});

// Sending finishes the dictation - the box is about to be emptied, and nothing that was
// listening beforehand may write into it afterwards.
document.addEventListener("submit", function (e) {
  if (!e.target || e.target.id !== "chat-form") return;
  DICT.sent++;
  if (DICT.on) dictStop();
}, true);

function loadChat(key, select = true) {
  if (select) { CHAT_AGENT = key; renderChatRoster(); renderChatLog(); }
  api(`/api/chat/history?agent=${encodeURIComponent(key)}`).then((d) => {
    const prevMeta = CHAT_META[key] || {};
    CHAT_META[key] = { session: d.session, telegram: d.telegram };
    // The cache used to be kept whenever it held anything, so a conversation retired on the
    // server stayed on screen until a reload - indistinguishable from "the memory was not
    // cleared". A different session id (or none) means the cached one is gone: take the
    // server's version. Never while a turn is in flight, or the message being spoken vanishes.
    const inFlight = (typeof ptt !== "undefined" && (ptt.busy || ptt.listening))
                     || (CHAT_LOG[key] || []).some((m) => m.live);
    const staleSession = prevMeta.session !== undefined && prevMeta.session !== d.session;
    if (!inFlight && (staleSession || !CHAT_LOG[key] || !CHAT_LOG[key].length)) {
      // `at`, from `ts`: the history endpoint calls it ts, the renderer reads at, and dropping
      // it here is why not one loaded message had a time against it while freshly sent ones did.
      CHAT_LOG[key] = (d.messages || []).map((m) => ({ role: m.role, text: m.text, at: m.ts || m.at }));
    }
    if (CHAT_AGENT === key) renderChatLog();
    if (DOS_FLIPPED && key === PICK) renderDossierChat();
  }).catch(() => { /* an agent with no session yet is normal, not an error */ });
}

function sendChat(text, forKey) {
  const key = forKey || CHAT_AGENT;
  if (!text || CHAT_BUSY[key] || ptt.busy && HOME_AGENT === key) return;
  const resumeVoice = ptt.convo && HOME_AGENT === key;
  const voiceTurn = ptt.replyTurn;
  if (resumeVoice && ptt.listening) pttCancel();
  CHAT_LOG[key] = CHAT_LOG[key] || [];
  CHAT_LOG[key].push({ role: "user", text, at: Date.now() });
  const entry = { role: "agent", text: "…", pending: true, at: Date.now() };
  CHAT_LOG[key].push(entry);
  CHAT_BUSY[key] = true;
  renderChatRoster(); renderChatLog(); renderDossierChat();
  return fetch("/api/chat/send", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent: key, text }),
  }).then(response => {
    if (!response.ok) throw new Error('chat ' + response.status);
    return response.text();
  }).then(reply => {
      entry.text = reply || '(no reply)';
      // A reply that arrives while the window is in the background raises a native notification.
      if (document.hidden) notifyUser(key + " replied", (reply || "").replace(/\s+/g, " ").slice(0, 200));
    })
    .catch(error => { entry.text = '[could not reach the server: ' + error.message + ']'; })
    .finally(() => {
      entry.pending = false;
      CHAT_BUSY[key] = false;
      renderChatRoster(); renderChatLog(); renderDossierChat();
      loadChat(key, CHAT_AGENT === key);
      if (resumeVoice && ptt.convo && HOME_AGENT === key && ptt.replyTurn === voiceTurn) convoNext();
    });
}

/* Typed chat: "Hey Gate" moves the conversation to Gate, and anything after the name goes to Gate. */
function sendChatOrCallAgent(text) {
  const call = agentCallIn(text, CREW, CHAT_AGENT);
  if (!call) return sendChat(text, CHAT_AGENT);
  if (ptt.convo) {
    if (ptt.listening) pttCancel();
    setHomeAgent(call.key, call.rest ? { greet: false } : { alwaysGreet: true });
  }
  loadChat(call.key);
  if (call.rest) return sendChat(call.rest, call.key);
}

document.addEventListener("click", function (e) {
  const pick = e.target.closest("[data-chat]");
  if (pick) { loadChat(pick.dataset.chat); return; }
});

document.addEventListener("submit", function (e) {
  if (e.target && e.target.id === "chat-form") {
    e.preventDefault();
    const input = document.getElementById("chat-text");
    if (!input) return;
    const text = input.value.trim();
    input.value = "";
    sendChatOrCallAgent(text);
  }
});

/* ---------- DOCS ----------
   The owner's manual, rendered from docs.md in the project folder. Markdown rather than
   markup so the manual is edited as a document; blockquotes become callout cards and the
   crew list becomes cards in each agent's colour. */
let DOCS_LOADED = false;
const DOCS_CREW = {
  Atlas:     { accent: "#D5B37B", icon: "M12 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10ZM3 22a9 9 0 0 1 18 0" },
  DEV:       { accent: "#72D7FF", icon: "m8 6-6 6 6 6M16 6l6 6-6 6" },
  RESEARCH:  { accent: "#9BE8B0", icon: "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM21 21l-4.35-4.35" },
  ASSISTANT: { accent: "#C9A6FF", icon: "M4 5h16v14H4zM4 6l8 6 8-6" },
};

function docsIcon(d, accent) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="${accent}" stroke-width="1.6"
    stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
}

function docsEnrich(host) {
  // blockquotes -> callout cards
  host.querySelectorAll("blockquote").forEach((q) => {
    const box = document.createElement("div");
    box.className = "docs-callout";
    box.innerHTML = `<div class="docs-callout-i">${docsIcon(
      "M12 16v-4M12 8h.01M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Z", "var(--hud-amber)")}</div>
      <div class="docs-callout-t">${q.innerHTML}</div>`;
    q.replaceWith(box);
  });

  // the team list -> cards, one per agent, in that agent's colour
  host.querySelectorAll("ul").forEach((ul) => {
    const items = [...ul.querySelectorAll(":scope > li")];
    const parsed = items.map((li) => {
      const b = li.querySelector("b");
      if (!b) return null;
      const name = b.textContent.trim().toUpperCase();
      if (!DOCS_CREW[name]) return null;
      const rest = li.textContent.slice(li.textContent.indexOf(b.textContent) + b.textContent.length);
      const m = rest.replace(/^\s*[—-]\s*/, "").match(/^([^.]+)\.\s*([\s\S]*)$/);
      return { name, role: m ? m[1].trim() : "", body: m ? m[2].trim() : rest.trim() };
    });
    if (parsed.length < 2 || parsed.some((p) => !p)) return;
    const grid = document.createElement("div");
    grid.className = "docs-crew";
    grid.innerHTML = parsed.map((p) => {
      const c = DOCS_CREW[p.name];
      return `<div class="docs-agent" style="--a:${c.accent}">
          <div class="docs-agent-h">
            <span class="docs-agent-i">${docsIcon(c.icon, c.accent)}</span>
            <span><span class="docs-agent-n">${esc(p.name)}</span>
              <span class="docs-agent-r">${esc(p.role)}</span></span>
          </div>
          <p>${esc(p.body)}</p>
        </div>`;
    }).join("");
    ul.replaceWith(grid);
  });
}

function docsBuildToc(host) {
  const toc = document.getElementById("docs-toc");
  if (!toc) return;
  const heads = [...host.querySelectorAll("h3")];
  heads.forEach((h, i) => { if (!h.id) h.id = "docs-s" + i; });
  toc.innerHTML = heads.map((h) =>
    `<a href="#${h.id}" data-doc="${h.id}">${esc(h.textContent)}</a>`).join("");
  toc.querySelectorAll("a").forEach((a) => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      document.getElementById(a.dataset.doc)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });
  // Highlight the section actually being read. rootMargin pins the trigger line near the top
  // so a heading counts as "current" while its body is on screen, not only as it crosses.
  if (window.IntersectionObserver) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        toc.querySelectorAll("a").forEach((a) =>
          a.classList.toggle("on", a.dataset.doc === en.target.id));
      });
    }, { rootMargin: "-10% 0px -80% 0px", threshold: 0 });
    heads.forEach((h) => io.observe(h));
  }
}

function renderDocs() {
  const host = document.getElementById("docs-body");
  if (!host || DOCS_LOADED) return;
  DOCS_LOADED = true;
  host.innerHTML = `<div class="ctl-empty">Loading the manual\u2026</div>`;

  const paint = (raw) => {
    // .trim() first: the seed below is an indented block, so its text starts with a newline
    // and an untrimmed ^# never matches, putting a raw "# Mission Control" on screen.
    host.innerHTML = mdLite(raw.trim().replace(/^# [^\n]*\n/, ""));
    docsEnrich(host);
    const sum = document.getElementById("docs-summary");
    const heads = [...host.querySelectorAll("h3")].map((h) => h.textContent);
    if (sum) {
      sum.innerHTML = heads.slice(0, 4).map((s) => `<span>${esc(s)}</span>`).join("");
    }
    docsBuildToc(host);
  };

  // A docs.md in the project folder always wins - that is the one you edit. The seed baked into
  // the page is the fallback, so this tab is never empty: it ships with a manual and keeps
  // working from a downloaded copy with no server behind it at all.
  const seed = document.getElementById("docs-seed");
  fetch("/docs.md", { cache: "no-store" })
    .then((r) => { if (!r.ok) throw new Error("no docs.md"); return r.text(); })
    .then(paint)
    .catch(() => {
      if (seed && seed.textContent.trim()) { paint(seed.textContent); return; }
      DOCS_LOADED = false;
      host.innerHTML = `<div class="ctl-empty">No manual yet. Ask DEV to write docs.md ` +
                       `in the project folder and it appears here.</div>`;
    });
}

function mdLite(src) {
  const rows = [];
  let out = esc(src)
    .replace(/^## (.+)$/gm, "<h3>$1</h3>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.split("\n\n").map((p) => {
    if (/^\s*\|/.test(p)) {
      const lines = p.trim().split("\n").filter((l) => !/^\s*\|[\s|:-]+\|\s*$/.test(l));
      const cells = lines.map((l) => l.trim().replace(/^\||\|$/g, "").split("|"));
      return "<table class=\"tg-table\">" + cells.map((c, i) =>
        "<tr>" + c.map((x) => `<${i ? "td" : "th"}>${x.trim()}</${i ? "td" : "th"}>`).join("") + "</tr>"
      ).join("") + "</table>";
    }
    if (/^<h3>/.test(p)) return p;
    // Blockquote: every line prefixed with >. Strip the markers and join - the Docs tab
    // upgrades these into callout cards, and without this they render as literal > text.
    if (/^\s*&gt;\s?/.test(p)) {
      const body = p.split("\n").map((l) => l.replace(/^\s*&gt;\s?/, "")).join(" ").trim();
      return `<blockquote><p>${body}</p></blockquote>`;
    }
    // A wrapped list line is a CONTINUATION of the item above it, not a new item - splitting
    // on every newline turned a 5-step list into 11 numbered fragments.
    const asList = (tag, marker) => {
      const items = [];
      for (const line of p.split("\n")) {
        if (marker.test(line)) items.push(line.replace(marker, ""));
        else if (items.length) items[items.length - 1] += " " + line.trim();
      }
      return `<${tag}>` + items.map((x) => `<li>${x}</li>`).join("") + `</${tag}>`;
    };
    if (/^\s*[-*] /.test(p)) return asList("ul", /^\s*[-*] /);
    if (/^\s*\d+\. /.test(p)) return asList("ol", /^\s*\d+\. /);
    if (/^-{3,}$/.test(p.trim())) return "<hr class=\"tg-rule\">";
    return p.trim() ? `<p>${p.replace(/\n/g, " ")}</p>` : "";
  }).join("");
  return out;
}

/* ============================================================
   VIEW SWITCHING  (single-page shell)
   The four pages are now sections in one index.html. The nav
   swaps which section is visible instead of loading a new
   document, so the boot sequence plays once and every panel
   keeps its state (and its timers) when you move between tabs.
   The hash is kept in sync so a view is linkable and survives
   a refresh.
   ============================================================ */
(function () {
  var views = Array.prototype.slice.call(document.querySelectorAll("[data-view]"));
  var tabs  = Array.prototype.slice.call(document.querySelectorAll("[data-nav]"));
  if (!views.length || !tabs.length) return;

  // Loads the embedded app on first visit only, so moving between tabs keeps its place.
  var jobsManagerRequested = false;
  function openJobsManager() {
    var frame = document.getElementById("jobsmgr-frame");
    var note = document.getElementById("jobsmgr-note");
    if (!frame || !note || jobsManagerRequested) return;
    jobsManagerRequested = true;
    function explain(text) { note.textContent = text; note.hidden = false; jobsManagerRequested = false; }
    note.textContent = "Starting Jobs Manager…";
    note.hidden = false;
    fetch("/auth/jobsmgr/status", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (status) {
      if (!status.available) return explain("Jobs Manager is only available from the dashboard running on this Mac.");
      if (!status.built) return explain("Jobs Manager hasn't been built yet. Run scripts/build-jobsmgr.sh, then come back to this page.");
      if (!status.backend) return explain("Jobs Manager's local backend didn't start. Check that Postgres is running and that ~/LinkedIn-Job-Scout/backend is set up, then try this page again.");
      note.hidden = true;
      frame.hidden = false;
      frame.src = "/jobsmgr/dashboard/";
    }).catch(function () { explain("Jobs Manager couldn't be loaded. Try this page again."); });
  }

  function show(name) {
    // Control was renamed Settings; old #control links and bookmarks still land there.
    if (name === "control") name = "settings";
    // A section switched off in Admin stays closed to old links and bookmarks too.
    if ((window.__SECTIONS_OFF__ || []).indexOf(name) >= 0) name = "home";
    var officeWasVisible = !!document.querySelector('[data-view="agents"]:not([hidden])');
    var found = false;
    views.forEach(function (v) {
      var match = v.getAttribute("data-view") === name;
      v.hidden = !match;
      if (match) found = true;
    });
    if (!found) return show("home");
    if (name === "agents") {
      if (!officeWasVisible && window.__cityBind) requestAnimationFrame(function () { window.__cityBind(); });
    } else if (officeWasVisible && window.__cityUnbind) {
      window.__cityUnbind();
    }
    tabs.forEach(function (t) {
      var navName = t.getAttribute("data-nav");
      t.classList.toggle("active", navName === name);
    });
    var controlButton = document.getElementById("nav-tools-toggle");
    if (controlButton) controlButton.classList.toggle("active", name === "terminal" || name === "agent-setup" || name === "spatial" || name === "jobsmgr");
    // Settings and its Help item: the Settings tab is active on its page, and Help lights up on its own page.
    var helpItem = document.querySelector('#nav-settings-menu [data-nav="docs"]');
    if (helpItem) helpItem.classList.toggle("active", name === "docs");
    var settingsToggle = document.getElementById("nav-settings-toggle");
    if (settingsToggle) settingsToggle.classList.toggle("active", name === "settings" || name === "docs" || name === "admin");
    if (name === "agent-setup" && window.agentSetupEnter) window.agentSetupEnter();
    if (name === "jobsmgr") openJobsManager();
    // re-run the entry animation so a swap feels deliberate, not instant
    var el = document.querySelector('[data-view="' + name + '"]');
    if (el) { el.classList.remove("view-in"); void el.offsetWidth; el.classList.add("view-in"); }
    // These two read their own endpoints rather than /api/state, so they refresh on entry.
    if (name === "chat") pinChatLog(true);
    // Deferred by a tick on purpose: this switcher calls show() while the file is still being
    // evaluated, and `const MODELS` is declared further down - touching it any earlier throws
    // on the temporal dead zone. Entering the view is the trigger, so the back button and a
    // plain #control link fill the grid too, which a click listener alone did not.
    if (name === "settings") setTimeout(() => { if (!MODELS.loaded) modelsLoad(false); }, 0);
    if (name === "docs") renderDocs();
    if (name === "schedule") renderSchedule();
    if (name === "library") renderLibrary();
    if (window.location.hash.slice(1) !== name) {
      history.replaceState(null, "", name === "home" ? "#" : "#" + name);
    }
    document.dispatchEvent(new CustomEvent("scylax:view", { detail: name }));
  }

  window.showView = show;   // so Dispatch on an agent card can jump into Comms
  tabs.forEach(function (t) {
    t.addEventListener("click", function () { show(t.getAttribute("data-nav")); });
  });
  window.addEventListener("hashchange", function () {
    show(window.location.hash.slice(1) || "home");
  });
  show(window.location.hash.slice(1) || "home");
})();

/* ============================================================
   LIVE DATA LAYER
   One fetch of /api/state fills every view. An SSE stream pushes
   a fresh snapshot every 3s, with polling as the fallback.
   ============================================================ */
function api(path, opts) {
  return fetch(path, opts).then((r) => {
    if (!r.ok) throw new Error(path + " -> " + r.status);
    return r.json();
  });
}

function setText(sel, value) {
  document.querySelectorAll(sel).forEach((el) => { el.textContent = value; });
}

function setWaveBase(sel, value) {
  document.querySelectorAll(sel).forEach((el) => {
    // A figure we could not read is not zero. Drawing "0%" for an unreadable CPU told every
    // Mac buyer their machine was idle; "—" says we do not know, which is the truth.
    if (value == null) {
      el.dataset.base = "0";
      el.dataset.unknown = "1";
      if (el.dataset.kind === "text-pct") el.textContent = "\u2014";
      return;
    }
    delete el.dataset.unknown;
    el.dataset.base = String(value);
  });
}

function applyState(d) {
  STATE = d;
  CREW = d.crew || [];
  window.ScylaxState = d;
  window.dispatchEvent(new CustomEvent("scylax:state", { detail: d }));
  renderHomeCrew();   // the faces under the globe follow whoever the team are
  OPS = d.ops || [];
  HOURLY = d.hourly || [];
  EVENTS = (d.events && d.events.length) ? d.events : ["\u203a No activity to report"];

  const t = (d.sessions && d.sessions.totals) || {};
  const box = d.box || {};

  // Agent Statistics
  setText('[data-live="tokens"]', num(t.tokens || 0));
  setText('[data-live="sessions"]', num(t.sessions || 0));

  // Token usage. TOKENS ONLY, on purpose: some plans bill a flat fee rather than per token, so every
  // cost column in Hermes is zero. Rendering "$0.00" would read as "free", and inventing a
  // price per token for a subscription would be worse - so the card states the reason instead.
  const tIn = t.input || 0, tOut = t.output || 0, tCache = t.cache_read || 0;
  setText('[data-live="tok-total"]', num(t.tokens || 0));
  setText('[data-live="tok-input"]', num(tIn));
  setText('[data-live="tok-output"]', num(tOut));
  setText('[data-live="tok-cache"]', num(tCache));
  setText('[data-live="tok-reason"]', num(t.reasoning || 0));
  const io = tIn + tOut;
  const segIn = document.querySelector('[data-live-bar="tok-in"]');
  const segOut = document.querySelector('[data-live-bar="tok-out"]');
  if (segIn) segIn.style.width = io ? ((tIn / io) * 100).toFixed(1) + "%" : "0%";
  if (segOut) segOut.style.width = io ? ((tOut / io) * 100).toFixed(1) + "%" : "0%";
  const tokNote = document.querySelector('[data-live="tok-note"]');
  if (tokNote) {
    const ratio = io ? (tCache / io) : 0;
    const cost = t.cost || 0;
    tokNote.textContent = (ratio >= 0.05 ? ratio.toFixed(1) + "\u00d7 read from cache \u00b7 " : "")
      + (cost > 0 ? "$" + cost.toFixed(2) + " spent"
                  : "no cost shown \u2014 this model bills a flat fee, not per token");
  }

  // Distribution
  setText('[data-live="messages"]', num(t.messages || 0));
  setText('[data-live="tools"]', num(t.tool_calls || 0));
  setText('[data-live="tasks"]', num(CREW.reduce((a, c) => a + (c.tasks || 0), 0)));
  setText('[data-live="failed"]', num(CREW.reduce((a, c) => a + (c.failed || 0), 0)));

  // Crew share bars + globe node labels
  CREW.forEach((c, i) => {
    const bar = document.querySelector(`[data-crew="${i}"]`);
    if (bar) {
      bar.dataset.base = String(c.share || 0);
      const label = bar.querySelector(".hbar-label");
      if (label) label.textContent = c.name;
    }
    const pin = document.querySelector(`[data-pin="${i}"]`);
    if (pin) pin.textContent = c.name;
  });

  // Real host telemetry
  setWaveBase('[data-live-donut="disk"]', box.disk_pct);
  setWaveBase('[data-live-donut="mem"]', box.mem_pct);
  setWaveBase('[data-live-pct="cpu"]', box.cpu_pct);
  setWaveBase('[data-live-pct="mem"]', box.mem_pct);
  setWaveBase('[data-live-pct="load"]',
    box.load1 != null && box.cores ? Math.round((box.load1 / box.cores) * 100) : 0);

  // Header + readouts
  renderGatewayStatus(d.gateway);
  setText('[data-live="brand-sub"]', (box.hostname ? box.hostname + " \u00b7 " : "") + "Security operations");
  setText("[data-version]", d.version || "v1.0");
  setText('[data-live="peak"]', String(d.hourly_peak || 0));

  // Chips
  setText('[data-live="alerts"]', String((d.alerts || []).length));
  /* Mail and Meets come from the Composio poller's cache (Gmail every 5 minutes,
     Calendar every 10). Rules: no reading yet or an error shows a dash, never a fake 0. A real
     0 shows as 0. An old reading still shows its number but is marked stale, with the age
     in the tooltip, so a number on screen is never silently out of date. */
  Object.entries(d.capabilities || {}).forEach(([name, cap]) => {
    document.querySelectorAll(`[data-cap="${name}"]`).forEach((el) => {
      const has = cap.connected && typeof cap.count === "number";
      /* CONNECTED BUT NO READING YET IS NOT THE SAME AS OFF. Composio's first poll can take
         several minutes, and until it lands this chip was drawn exactly like the
         not-connected one - same dim, same dash - so a buyer who had just finished connecting
         mail saw a dead icon and concluded the install had failed. Only a genuinely absent
         connection goes dim now; a connection still waiting on its first reading says so. */
      const pending = !!cap.connected && !has;
      el.textContent = has ? String(cap.count) : (pending ? "loading" : "\u2014");
      const perAccount = has && Array.isArray(cap.accounts) && cap.accounts.length > 1
        ? cap.accounts.map((a) => `${a.count}${a.partial ? "+" : ""} ${a.label}`) : [];
      el.classList.toggle("multi", perAccount.length > 0);
      if (perAccount.length) {
        el.replaceChildren(...perAccount.map((text) => {
          const line = document.createElement("span");
          line.textContent = text;
          return line;
        }));
      }
      const chip = el.closest(".chip");
      if (!chip) return;
      chip.classList.toggle("off", !cap.connected);
      chip.classList.toggle("loading", pending);
      chip.classList.toggle("stale", !!(has && cap.stale));
      const age = typeof cap.age_min === "number"
        ? (cap.age_min < 1 ? "just now" : `${Math.round(cap.age_min)} min ago`)
        : null;
      let tip;
      if (!cap.connected) {
        tip = cap.reason || "not connected";
      } else if (!has) {
        tip = cap.reason || "connected, waiting for the first reading (this can take a few minutes)";
      } else if (name === "mail") {
        // "partial" means we stopped counting, so the figure is a floor and must not pretend
        // to be exact.
        tip = perAccount.length ? `Unread in inbox: ${perAccount.join(", ")}` : `${cap.count}${cap.partial ? "+" : ""} unread in inbox`;
      } else {
        tip = cap.count === 1 ? "1 upcoming meeting in the next 7 days" : `${cap.count}${cap.partial ? "+" : ""} upcoming meetings in the next 7 days`;
        if (cap.next && cap.next.at) {
          const date = new Date(cap.next.at);
          const when = Number.isNaN(date.getTime()) ? "soon" : date.toLocaleString([], {weekday:"short",month:"short",day:"numeric",hour:cap.next.all_day ? undefined : "2-digit",minute:cap.next.all_day ? undefined : "2-digit"});
          tip += ` \u00b7 next ${when} ${cap.next.summary || ""}`.trimEnd();
        }
      }
      if (age) tip += ` \u00b7 checked ${age}`;
      chip.title = tip;
    });
    // The loop above only covers the two capability chips. Tasks and Alerts are [data-live] and
    // had no tooltip at all, which reads as two of the four being broken.
    document.querySelectorAll('[data-view="home"] .chip').forEach((chip) => {
      const el = chip.querySelector("[data-live]");
      if (!el || chip.title) return;          // the capability chips already have theirs
      const label = (chip.querySelector(".chip-label") || {}).textContent || "";
      const n = (el && el.textContent || "").trim();
      const kind = String(el && el.getAttribute("data-live") || "");
      chip.title = kind === "alerts"
        ? (n === "0" ? "nothing wrong right now" : n + " needing attention")
        : (n === "0" ? "no tasks on the board" : n + " on the board");
    });
  });

  renderBuildsChip(d.github || {});
  renderChipDetail();
  renderDigits(t.tokens || 0);

  renderHomeFeed();
  renderCrewHeat();
  renderRoster();
  if (window.onCrewState) window.onCrewState(CREW);
  if (FIRST_PAINT) {
    const m = /[?&]comms=([a-z]+)/.exec(location.search);
    if (m && CREW.some((c) => c.key === m[1])) flipDossier("comms", m[1]);
    /* ?chip=mail|calendar|alerts opens that chip's detail on load. Useful as a
       deep link, and the only way to screenshot-test the open panel. */
    const c = /[?&]chip=(mail|calendar|alerts|github)/.exec(location.search);
    if (c) {
      CHIP_OPEN = c[1];
      const el = document.querySelector(`[data-cap="${c[1]}"], [data-live="${c[1]}"]`);
      const chip = el && el.closest(".chip");
      if (chip) chip.classList.add("open");
      renderChipDetail();
    }
  }
  renderOps();
  renderChatRoster();
  if (FIRST_PAINT) loadChat(CHAT_AGENT);
  // Once, not on every state push: this render runs every 3 seconds.
  if (FIRST_PAINT) loadVoiceConfig();
  updateWaves();
  FIRST_PAINT = false;
}

/* ---------- Clickable chips: Mail / Tasks / Alerts / Meets ----------
   Mail, meetings and builds reuse /api/state readings. Microsoft Security makes a bounded
   read only when its preview opens; website navigation is an explicit action inside the panel. */
let CHIP_OPEN = null;
let CHIP_TRIGGER = null;
let SECURITY_PREVIEW = { title: "Microsoft Security", note: "Loading incidents…", rows: [] };
let SECURITY_LOADING = false;
let SECURITY_CHECKED = 0;

async function loadSecurityPreview() {
  if (SECURITY_LOADING || Date.now() - SECURITY_CHECKED < 30000) return;
  SECURITY_LOADING = true;
  try {
    const response = await fetch('/api/connections/read-action', {method:'POST', signal:AbortSignal.timeout(15000), headers:{'Content-Type':'application/json'},
      body:JSON.stringify({provider:'microsoft_security',slug:'MICROSOFT_SECURITY_LIST_INCIDENTS',arguments:{top:5,include_alerts:false}})});
    const result = await response.json();
    if (!response.ok) throw Error(result.error || 'Microsoft Security could not be read.');
    const incidents = result.data?.data?.value;
    if (!Array.isArray(incidents)) throw Error('Microsoft Security returned an unreadable incident response.');
    SECURITY_PREVIEW = {title:'Microsoft Security',note:incidents.length ? 'Recent Defender incidents' : 'No incidents returned.',
      rows:incidents.map(item => ({when:item.severity || '',who:item.status || '',what:item.displayName || 'Incident',sub:'',href:''}))};
  } catch (error) {
    SECURITY_PREVIEW = {title:'Microsoft Security',note:error.message || 'Microsoft Security could not be read.',rows:[]};
  } finally {
    SECURITY_LOADING = false; SECURITY_CHECKED = Date.now();
    if (CHIP_OPEN === 'security') renderChipDetail();
  }
}

/* Calendar values cross two systems with different date semantics. Timed events are
   instants; all-day events are exclusive-end calendar dates and must never be parsed as
   UTC midnight. Keep the rules in one helper so Home and the expanded chip agree. */
window.ScylaxCalendar = (() => {
  const ymdPattern = /^\d{4}-\d{2}-\d{2}$/;
  const validTimezone = (value) => {
    try { new Intl.DateTimeFormat("en-GB", {timeZone:value}).format(); return value; }
    catch (_) { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; }
  };
  const ymd = (date, timezone) => {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: validTimezone(timezone), year:"numeric", month:"2-digit", day:"2-digit",
    }).formatToParts(date).reduce((out, part) => (out[part.type] = part.value, out), {});
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const validYmd = (value) => {
    if (!ymdPattern.test(String(value || ""))) return false;
    const [year, month, day] = value.split("-").map(Number);
    const check = new Date(Date.UTC(year, month - 1, day));
    return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
  };
  const addDay = (value) => {
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(Date.UTC(year, month - 1, day + 1));
    return date.toISOString().slice(0, 10);
  };
  const normalize = (raw, timezone) => {
    if (!raw || typeof raw !== "object") return null;
    const allDay = !!raw.all_day;
    const start = String(raw.start || raw.at || "");
    let end = String(raw.end || raw.end_at || "");
    if (allDay) {
      if (!validYmd(start)) return null;
      if (!validYmd(end) || end <= start) return null;
    } else {
      const startMs = Date.parse(start);
      if (!Number.isFinite(startMs)) return null;
      if (!Number.isFinite(Date.parse(end)) || Date.parse(end) <= startMs) return null;
    }
    const calendarId = String(raw.calendar_id || "primary");
    const id = String(raw.id || raw.uid || `${start}:${raw.summary || "event"}`);
    return {...raw, start, end, all_day:allDay, uid:String(raw.uid || `${calendarId}:${id}`),
      calendar_id:calendarId, timezone:validTimezone(raw.timezone || timezone)};
  };
  const state = (event, now = new Date()) => {
    if (event.all_day) {
      const today = ymd(now, event.timezone);
      if (event.end <= today) return "ended";
      return event.start <= today ? "in_progress" : "upcoming";
    }
    const value = now.getTime(), start = Date.parse(event.start), end = Date.parse(event.end);
    if (end <= value) return "ended";
    return start <= value ? "in_progress" : "upcoming";
  };
  const groupDate = (event, now = new Date()) => state(event, now) === "in_progress"
    ? ymd(now, event.timezone)
    : event.all_day ? event.start : ymd(new Date(event.start), event.timezone);
  const sortTime = event => event.all_day ? Date.parse(`${event.start}T00:00:00Z`) : Date.parse(event.start);
  const active = (cap, now = new Date()) => (Array.isArray(cap?.items) ? cap.items : [])
    .map((event) => normalize(event, cap?.timezone)).filter(Boolean)
    .map((event) => ({...event, state:state(event, now), group_ymd:groupDate(event, now)}))
    .filter((event) => event.state !== "ended")
    .sort((a, b) => (a.state === "in_progress" ? -1 : 0) - (b.state === "in_progress" ? -1 : 0)
      || a.group_ymd.localeCompare(b.group_ymd) || Number(b.all_day) - Number(a.all_day)
      || sortTime(a) - sortTime(b) || a.uid.localeCompare(b.uid));
  const dayLabel = (value, timezone, now = new Date()) => {
    const today = ymd(now, timezone), tomorrow = addDay(today);
    if (value === today) return "Today";
    if (value === tomorrow) return "Tomorrow";
    const [year, month, day] = value.split("-").map(Number);
    return new Intl.DateTimeFormat([], {timeZone:"UTC", weekday:"short", month:"short", day:"numeric"})
      .format(new Date(Date.UTC(year, month - 1, day)));
  };
  const timeLabel = (event) => {
    if (event.all_day) return "All day";
    const options = {timeZone:event.timezone, hour:"2-digit", minute:"2-digit"};
    const start = new Intl.DateTimeFormat([], options).format(new Date(event.start));
    const end = new Intl.DateTimeFormat([], options).format(new Date(event.end));
    return start === end ? start : `${start}–${end}`;
  };
  return {normalize, active, state, groupDate, dayLabel, timeLabel, ymd, validTimezone};
})();

/* Builds chip: failing builds across tracked repos + your PRs, from the GitHub poller's cache.
   Same honesty rules as Mail and Meets: no reading is a dash, never a fake 0. */
function ghAgo(iso) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 1) return "just now";
  if (min < 60) return min + "m ago";
  if (min < 48 * 60) return Math.round(min / 60) + "h ago";
  return Math.round(min / 1440) + "d ago";
}
function renderBuildsChip(gh) {
  const el = document.querySelector('[data-cap="github"]');
  const chip = el && el.closest(".chip");
  if (!chip) return;
  const dep = (STATE && STATE.deployment) || {};
  const isDeploying = dep.state === "running" && !dep.stale;
  const deploymentVerified = dep.verified === true && dep.health === "Healthy" && !dep.stale;
  const has = gh.connected && typeof gh.failures === "number";
  const pending = !!gh.configured && !has;

  if (isDeploying) {
    el.textContent = "⚡";
    chip.classList.add("deploying");
    chip.title = `Azure deployment in progress: Step ${dep.step}/${dep.total_steps} (${dep.step_name})`;
    return;
  }
  chip.classList.remove("deploying");
  el.textContent = has ? String(gh.failures) : (pending ? "loading" : "\u2014");
  chip.classList.toggle("off", !gh.configured);
  chip.classList.toggle("loading", pending);
  chip.classList.toggle("stale", !!(has && gh.stale));
  chip.classList.toggle("failing", has && gh.failures > 0);
  let tip = !gh.configured ? (gh.reason || "GitHub is not connected")
    : !has ? (gh.reason || "waiting for the first GitHub reading")
    : gh.failures ? `${gh.failures} failing build${gh.failures === 1 ? "" : "s"}: ${(gh.failing_repos || []).join(", ") || "your pull requests"}`
    : `all builds passing across ${(gh.repos || []).length} tracked repos`;
  if (dep.revision || dep.candidate_revision || dep.last_known_revision) {
    const shortSha = isDeploying
      ? (dep.candidate_short_sha || dep.short_sha || "pending")
      : (deploymentVerified ? (dep.short_sha || "live") : (dep.last_known_short_sha || dep.short_sha || "unknown"));
    const status = isDeploying ? "deploying" : deploymentVerified ? "verified live" : "not verified";
    tip += ` · Azure ${status}: ${shortSha}`;
  }
  if (has && typeof gh.age_min === "number") tip += ` \u00b7 checked ${gh.age_min < 1 ? "just now" : Math.round(gh.age_min) + " min ago"}`;
  chip.title = tip;
}

function chipRows(kind) {
  const caps = (STATE && STATE.capabilities) || {};
  const fmtTime = (iso) => {
    if (!iso) return "--:--";
    const s = String(iso);
    if (s.length <= 10) return "all day";
    const d = new Date(s);
    return isNaN(d) ? s.slice(11, 16) : d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  };
  if (kind === "mail") {
    const cap = caps.mail || {};
    const items = cap.items || [];
    if (!cap.connected) return { title: "Mail", note: cap.reason || "not connected", rows: [] };
    if (cap.reason && !items.length) return { title: "Mail", note: cap.reason, rows: [] };
    if (typeof cap.count !== 'number' && !items.length) return { title: "Mail", note: "Waiting for the first inbox reading…", rows: [] };
    if (!items.length) return { title: "Mail", note: "nothing unread in your inbox", rows: [] };
    const accountOrder = (cap.accounts || []).map((a) => a.label);
    const split = accountOrder.length > 1;
    const listed = split ? [...items].sort((a, b) => accountOrder.indexOf(a.account_label) - accountOrder.indexOf(b.account_label)) : items;
    return {
      title: `Unread in inbox${cap.capped ? ` · showing ${items.length} of ${cap.count}` : ""}`,
      note: cap.age_min != null ? `checked ${cap.age_min < 1 ? "just now" : Math.round(cap.age_min) + " min ago"}` : "",
      rows: listed.map((m) => ({
        group: split ? m.account_label : undefined,
        when: fmtTime(m.at), who: m.from, what: m.subject, sub: m.snippet, href: m.url,
        // subjects are ellipsised in the row, so the tooltip carries the full one
        tip: m.addr ? `${m.subject}\n${m.addr}` : m.subject,
      })),
    };
  }
  if (kind === "calendar") {
    const cap = caps.calendar || {};
    const items = window.ScylaxCalendar.active(cap);
    if (!cap.connected) return { title: "Meetings", note: cap.reason || "not connected", rows: [] };
    if (!items.length) return { title: "Upcoming meetings in the next 7 days", note: "nothing upcoming on your primary calendar in the next 7 days", rows: [] };
    return {
      title: "Upcoming meetings in the next 7 days",
      note: cap.timezone || "",
      rows: items.map((e) => ({ group: window.ScylaxCalendar.dayLabel(e.group_ymd, e.timezone), uid: e.uid,
        when: window.ScylaxCalendar.timeLabel(e),
        who: e.state === "in_progress" ? "In progress" : (e.calendar_name || ""),
        what: e.summary, sub: e.location || "", href: "" })),
    };
  }
  if (kind === "alerts") {
    const rows = ((STATE && STATE.alerts) || []).map((a) => ({
      when: (a.level || "").toUpperCase(), who: "", what: a.text, sub: "", href: "",
    }));
    return { title: "Alerts", note: rows.length ? "" : "nothing wrong right now", rows };
  }
  if (kind === "security") return SECURITY_PREVIEW;
  if (kind === "github") {
    const gh = (STATE && STATE.github) || {};
    const dep = (STATE && STATE.deployment) || {};
    const icon = { failing: "\u2717 failing", running: "\u25cf running", passing: "\u2713 passing", cancelled: "\u2013 cancelled" };
    const rows = [];

    // Azure Container Apps live deployment card
    if (dep && (dep.revision || dep.candidate_revision || dep.last_known_revision || dep.reason)) {
      const isRunning = dep.state === "running" && !dep.stale;
      const isHealthy = dep.verified === true && dep.health === "Healthy" && !dep.stale;
      const isFailed = dep.state === "failed";
      const stateBadge = isRunning ? "⚡ DEPLOYING" : (isHealthy ? "✓ LIVE" : (isFailed ? "✕ FAILED" : "? UNVERIFIED"));
      const servingRevision = dep.serving_revision || dep.revision || "";
      const shortSha = isRunning
        ? (dep.candidate_short_sha || dep.short_sha || "pending")
        : (dep.short_sha || dep.last_known_short_sha || "unknown");
      const whatText = isRunning
        ? `Deploying commit ${shortSha}${dep.short_sha ? `; serving ${dep.short_sha} until ready` : ""}`
        : isHealthy
          ? `Active revision: ${servingRevision}`
          : isFailed
            ? `Latest deployment failed${servingRevision ? `; last ready revision: ${servingRevision}` : ""}`
            : `Azure status not verified${dep.last_known_short_sha ? `; last recorded ${dep.last_known_short_sha}` : ""}`;
      const subText = [
        dep.deployed_at ? `deployed ${ghAgo(dep.deployed_at)}` : "",
        (dep.checked_at || dep.updated_at) ? `checked ${ghAgo(dep.checked_at || dep.updated_at)}` : "",
        dep.stale ? "status may be stale" : "",
        !isHealthy && !isRunning && dep.reason ? dep.reason : ""
      ].filter(Boolean).join(" · ");

      rows.push({
        group: "Azure Cloud Deployment",
        when: stateBadge,
        who: "hermes-dev-candidate",
        what: whatText,
        sub: subText,
        href: dep.app_url || "https://hermes-dev-candidate.bravefield-1d6c8bd2.westeurope.azurecontainerapps.io",
        tip: "open live deployment in browser"
      });

      if (isRunning && dep.steps && dep.steps.length) {
        dep.steps.forEach((st) => {
          const stIcon = st.state === "done" ? "✓" : (st.state === "running" ? "●" : "○");
          rows.push({
            group: "Deployment Progress",
            when: stIcon,
            who: st.state.toUpperCase(),
            what: st.name,
            sub: "",
            href: ""
          });
        });
      }
    }

    if (gh.configured && gh.connected) {
    (gh.repos || []).filter((r) => r.state).sort((a, b) => (a.state === "failing" ? -1 : 0) - (b.state === "failing" ? -1 : 0))
      .forEach((r) => rows.push({ group: "Main branch", when: icon[r.state] || r.state, who: r.repo,
        what: (r.runs || []).map((x) => `${x.workflow} ${x.status}`).join(" \u00b7 ") || "checks",
        sub: [r.branch, ghAgo(r.at)].filter(Boolean).join(" \u00b7 "), href: r.link || r.url, tip: "open the run on GitHub" }));
    (gh.prs || []).filter((p) => p.checks).forEach((p) => rows.push({ group: "Pull requests", when: icon[p.checks] || p.checks,
      who: `${p.repo} #${p.number}${p.agent ? " \u00b7 by " + p.agent : ""}`, what: p.title,
      sub: [p.review, p.conflicts ? "conflicts" : "", p.draft ? "draft" : ""].filter(Boolean).join(" \u00b7 "),
      href: p.url, tip: "open the pull request on GitHub" }));
    (gh.notifications || []).filter((n) => n.reason === "ci_activity").forEach((n) => rows.push({ group: "Notifications",
      when: n.failed ? "\u2717 failed" : "CI", who: n.repo, what: n.title, sub: ghAgo(n.at), href: n.url, tip: "open on GitHub" }));
    }
    const note = (gh.failures ? `${gh.failures} failing` : "all passing") +
      (typeof gh.age_min === "number" ? ` \u00b7 checked ${gh.age_min < 1 ? "just now" : Math.round(gh.age_min) + " min ago"}` : "");
    return { title: "Builds & Azure Deploys", note: rows.length ? note : (dep.revision ? "Azure live" : "no Actions runs on your tracked repos yet"), rows };
  }
  return null;
}

function renderChipDetail() {
  const host = document.getElementById("chip-detail");
  if (!host) return;
  if (!CHIP_OPEN) { host.hidden = true; host.innerHTML = ""; return; }
  const d = chipRows(CHIP_OPEN);
  if (!d) { host.hidden = true; return; }
  host.hidden = false;
  host.innerHTML = `
    <div class="cd-head">
      <div>
        <div class="cd-title">${esc(d.title)}</div>
        ${d.note ? `<div class="cd-note">${esc(d.note)}</div>` : ""}
      </div>
      <button type="button" class="task-btn" data-chip-close="1" aria-label="Close preview" title="Close">\u00d7</button>
    </div>
    ${d.rows.length ? `<div class="cd-rows">${d.rows.map((r, index) => {
      const heading = r.group && (index === 0 || d.rows[index - 1].group !== r.group)
        ? `<h3 class="home-day-heading">${esc(r.group)}</h3>` : "";
      const inner = `
        <span class="cd-when">${esc(r.when)}</span>
        <span class="cd-main">
          ${r.who ? `<span class="cd-who">${esc(r.who)}</span>` : ""}
          <span class="cd-what">${esc(r.what)}</span>
          ${r.sub ? `<span class="cd-sub">${esc(r.sub)}</span>` : ""}
        </span>`;
      return heading + (r.href
        ? `<a class="cd-row" href="${esc(r.href)}" target="_blank" rel="noopener noreferrer" title="${esc(r.tip || "Open item in browser")}">${inner}</a>`
        : r.uid ? `<button type="button" class="cd-row" data-home-event="${esc(r.uid)}">${inner}</button>`
        : `<div class="cd-row">${inner}</div>`);
    }).join("")}</div>` : ""}`;
  const destination = CHIP_OPEN === 'mail' ? window.ScylaxLinks?.homeUrl('mail', STATE?.capabilities?.mail)
    : CHIP_OPEN === 'github' ? 'https://github.com/' : CHIP_OPEN === 'security'
      ? 'https://security.microsoft.com/' : null;
  if (destination) host.insertAdjacentHTML('beforeend', `<a class="home-preview-link" href="${esc(destination)}" target="_blank" rel="noopener noreferrer">Open ${CHIP_OPEN === 'mail' ? 'mailbox' : CHIP_OPEN === 'github' ? 'GitHub' : 'Microsoft Security'} in browser ↗</a>`);
}

/* chips toggle their detail; the close button and Escape shut it */
function closeChipPreview(restoreFocus = false) {
  CHIP_OPEN = null;
  document.querySelectorAll('.chip.open, [data-home-chip]').forEach(control => {
    control.classList.remove('open'); control.setAttribute('aria-expanded','false');
  });
  renderChipDetail();
  if (restoreFocus) CHIP_TRIGGER?.focus();
  CHIP_TRIGGER = null;
}
function positionLaunchPreview() {
  const host = document.getElementById('chip-detail');
  if (!host?.classList.contains('launch-preview') || host.hidden) return;
  const rect = host.parentElement.getBoundingClientRect();
  const below = window.innerHeight - rect.bottom - 20, above = rect.top - 20;
  const upwards = below < 320 && above > below;
  host.classList.toggle('preview-above',upwards);
  host.style.setProperty('--preview-height',`${Math.max(120,Math.min(480,upwards ? above : below))}px`);
}
document.addEventListener("click", function (e) {
  if (e.target.closest("[data-chip-close]")) {
    // Clear the lit state too. Escape did this; the x did not, so closing with the button left
    // a chip glowing with no panel under it.
    closeChipPreview(true);
    return;
  }
  const launch = e.target.closest('[data-home-chip]');
  const chip = launch || e.target.closest(".chip");
  if (!chip) {
    if (CHIP_OPEN && !e.target.closest('#chip-detail')) closeChipPreview();
    return;
  }
  const el = launch || chip.querySelector("[data-cap], [data-live]");
  if (!el) return;
  const kind = launch?.dataset.homeChip || el.getAttribute("data-cap") || el.getAttribute("data-live");
  const opening = CHIP_OPEN !== kind || CHIP_TRIGGER !== chip;
  closeChipPreview();
  if (!opening) return;
  CHIP_OPEN = kind; CHIP_TRIGGER = chip;
  const host = document.getElementById('chip-detail');
  (launch ? launch.closest('.home-launch') : chip.closest('.chips')).append(host);
  host.classList.toggle('launch-preview',!!launch);
  chip.classList.add("open"); chip.setAttribute('aria-expanded','true');
  renderChipDetail();
  positionLaunchPreview();
  if (kind === 'security') loadSecurityPreview();
});
document.addEventListener("keydown", function (e) {
  if (e.key === "Escape" && CHIP_OPEN) { e.preventDefault(); closeChipPreview(true); }
});
document.addEventListener('scylax:view', () => closeChipPreview());
window.addEventListener('resize',positionLaunchPreview);

function hydrate() {
  return api("/api/state").then(applyState).catch((e) => {
    EVENTS = ["\u203a Dashboard cannot reach its server: " + e.message];
  });
}

function connectSSE() {
  try {
    const es = new EventSource("/events");
    es.addEventListener("state", (ev) => {
      try {
        applyState(JSON.parse(ev.data));
      } catch (e) {
        // Keep the last good snapshot - a bad push must not blank a working dashboard. But SAY
        // so: this catch once hid a ReferenceError that stopped every render after the roster,
        // leaving Comms and the Agents dossier empty with a completely clean console.
        // A failure nobody can see survives deploys.
        console.error("applyState failed, keeping the previous snapshot:", e);
      }
    });
    /* One honest bar across the top when this page cannot reach its own server. Cleared the
       moment the stream reconnects, so it can never linger and lie the other way. */
    function setOffline(down) {
      let bar = document.getElementById("offline-bar");
      if (down) {
        if (!bar) {
          bar = document.createElement("div");
          bar.id = "offline-bar";
          bar.textContent = "Connection to the dashboard lost — the numbers below are the last ones received. Retrying…";
          document.body.appendChild(bar);
        }
        document.documentElement.classList.add("is-offline");
      } else {
        if (bar) bar.remove();
        document.documentElement.classList.remove("is-offline");
      }
    }

    es.onerror = () => {
      es.close();
      // Silently retrying forever is why a dead server looked perfectly healthy: the header
      // still read "gateway running" and every panel kept its last numbers, so the buyer had
      // no way to tell live data from a frozen page.
      setOffline(true);
      setTimeout(connectSSE, 5000);
    };
    es.onopen = () => setOffline(false);
  } catch (e) {
    setInterval(hydrate, 6000);
  }
}

/* The header is fixed, so the scrolling band below it has to know exactly how tall the
   header actually is. Measure it rather than hardcoding, because it changes with the
   viewport (and it bit me once already when the nav grew). */
// From 1100px the header is a left sidebar (shell.css), so there is no band above the page,
// except in Spatial mode, which keeps the top bar.
const SIDEBAR_MQ = window.matchMedia("(min-width: 1100px)");
function setFrameVars() {
  const bar = document.querySelector(".topbar");
  if (bar) {
    const spatial = !!document.querySelector('.view[data-view="spatial"]:not([hidden])');
    document.documentElement.style.setProperty("--header-h", SIDEBAR_MQ.matches && !spatial ? "0px" : Math.round(bar.offsetHeight) + "px");
  }
}
setFrameVars();
window.addEventListener("resize", setFrameVars);
// The layout changes when Spatial opens or closes; measure after the view has switched.
document.addEventListener("scylax:view", () => requestAnimationFrame(setFrameVars));
hydrate().then(() => { if (!NO_SSE) connectSSE(); });
const CTL_POLL_MS = 5000;

/* ---------- Agent model picker ----------
   Reads /api/models (Hermes's own signed-in provider list) and lets one agent be pointed at
   one model. Writing the profile config is enough - hermes caches config.yaml on its mtime,
   so the agent picks the new model up on its next turn with no gateway restart. */
const MODELS = { data: null, busy: {}, err: null, loaded: false, retry: null,
                 // provider chosen in the UI but not yet committed, per agent
                 pick: {} };

const _mref = document.getElementById("model-refresh");
if (_mref) _mref.addEventListener("click", () => modelsLoad(true));

function modelsLoad(force) {
  const btn = document.getElementById("model-refresh");
  if (btn && force) { btn.disabled = true; btn.textContent = "Refreshing\u2026"; }
  return fetch("/api/models" + (force ? "?refresh=1" : ""))
    .then((r) => r.json())
    .then((d) => { MODELS.data = d; MODELS.err = d.error || null; MODELS.loaded = true; })
    .catch((e) => { MODELS.err = String(e); MODELS.loaded = true; })
    .finally(() => {
      if (btn) { btn.disabled = false; btn.textContent = "Refresh list"; }
      renderModels();
    });
}

function renderModels() {
  const grid = document.getElementById("model-grid");
  const note = document.getElementById("model-note");
  if (!grid) return;
  if (!MODELS.loaded) { grid.innerHTML = `<div class="ctl-empty">Reading the model list\u2026</div>`; return; }
  // The provider list can still be on its way; the agent cards do not wait for it. Ask once
  // more shortly so the dropdowns fill themselves in without the user doing anything.
  if ((MODELS.data || {}).loading && !MODELS.retry) {
    MODELS.retry = setTimeout(() => { MODELS.retry = null; modelsLoad(false); }, 2200);
  }

  const d = MODELS.data || {};
  const provs = d.providers || [];
  if (note) {
    if (MODELS.err) { note.className = "model-note warn"; note.textContent = MODELS.err; }
    else {
      note.className = "model-note";
      const n = provs.reduce((a, p) => a + (p.models || []).length, 0);
      note.textContent = provs.length
        ? `${n} models across ${provs.length} signed-in providers \u00b7 a change applies on that agent's next message`
        : ((MODELS.data || {}).loading
            ? "fetching the model list from hermes\u2026"
            : "no providers signed in \u2014 run `hermes model` on this server to add one");
    }
  }
  const agents = d.agents || [];
  if (!agents.length) { grid.innerHTML = `<div class="ctl-empty">No agents found.</div>`; return; }

  grid.innerHTML = agents.map((a, i) => {
    const accent = ACCENTS[i % ACCENTS.length];
    const busy = MODELS.busy[a.key];
    const provName = (provs.find((p) => p.slug === a.provider) || {}).name || a.provider || "unset";

    // Which provider the two dropdowns are showing: what the user picked, else what the
    // agent is actually on, else the first signed-in one.
    const shown = MODELS.pick[a.key] || a.provider || (provs[0] || {}).slug || "";
    const prov = provs.find((p) => p.slug === shown) || null;
    const models = (prov && prov.models) || [];
    const isLive = shown === a.provider;          // are we looking at the agent's own provider?

    const provOpts = provs.map((p) =>
      `<option value="${esc(p.slug)}"${p.slug === shown ? " selected" : ""}>${esc(p.name)}</option>`
    ).join("");

    // Inside a provider, group by the vendor prefix when the ids have one. Nous alone
    // carries 35 models; "anthropic/…", "openai/…" turns that into a handful of short lists.
    const groups = {};
    const flat = [];
    models.forEach((m) => {
      const i = m.indexOf("/");
      if (i > 0) { const g = m.slice(0, i); (groups[g] = groups[g] || []).push(m); }
      else flat.push(m);
    });
    const opt = (m) => `<option value="${esc(m)}"${isLive && m === a.model ? " selected" : ""}>${esc(m)}</option>`;
    let modelOpts = flat.map(opt).join("");
    Object.keys(groups).sort().forEach((g) => {
      modelOpts += `<optgroup label="${esc(g)}">${groups[g].map(opt).join("")}</optgroup>`;
    });
    // Nothing preselected unless we are showing the agent's real provider AND its real
    // model - otherwise a stray change event could commit something nobody chose.
    const hasCurrent = isLive && models.indexOf(a.model) >= 0;
    if (!hasCurrent) {
      modelOpts = `<option value="" selected>${isLive && a.model ? esc(a.model) + " (set by hand)" : "choose a model\u2026"}</option>` + modelOpts;
    }

    const waiting = !provs.length && (d.loading || false);
    return `<div class="model-card${busy ? " busy" : ""}">
      <div class="model-card-top">
        <span class="model-badge" style="color:${accent}">${esc(a.initials || (a.name || "?").slice(0, 2))}</span>
        <div class="model-who">
          <div class="model-name">${esc(a.name)}</div>
          <div class="model-role">${esc(a.role || "")}</div>
        </div>
      </div>
      <div class="model-current">${esc(a.model || "not set")}
        <span class="prov">\u00b7 ${esc(provName)}</span></div>
      <div class="model-field">
        <label class="model-flabel" for="mp-${esc(a.key)}">Provider</label>
        <select class="model-select" id="mp-${esc(a.key)}" data-provider-for="${esc(a.key)}"
                ${busy || waiting ? "disabled" : ""}>${
          waiting ? `<option>loading\u2026</option>` : provOpts}</select>
      </div>
      <div class="model-field">
        <label class="model-flabel" for="mm-${esc(a.key)}">Model${
          models.length ? ` <span class="model-count">${models.length}</span>` : ""}</label>
        <select class="model-select" id="mm-${esc(a.key)}" data-model-for="${esc(a.key)}"
                data-current="${esc(a.model || "")}"
                ${busy || waiting ? "disabled" : ""}>${
          waiting ? `<option>loading\u2026</option>` : modelOpts}</select>
      </div>
    </div>`;
  }).join("");

  // Choosing a provider only re-filters the second dropdown - it never commits anything.
  grid.querySelectorAll("[data-provider-for]").forEach((sel) => {
    sel.addEventListener("change", () => {
      MODELS.pick[sel.getAttribute("data-provider-for")] = sel.value;
      renderModels();
    });
  });
  // Picking a model no longer commits it. A dropdown is one careless scroll away from changing
  // which model an agent thinks with, and that is a change worth a deliberate second step - so
  // the choice becomes PENDING and a confirm strip appears inside the card.
  grid.querySelectorAll("[data-model-for]").forEach((sel) => {
    sel.addEventListener("change", () => {
      const agent = sel.getAttribute("data-model-for");
      if (!sel.value) return;                          // the placeholder
      modelConfirm(sel, agent);
    });
  });
}

function modelConfirm(sel, agent) {
  const card = sel.closest(".model-card");
  if (!card) return;
  const current = sel.getAttribute("data-current") || "";
  const old = card.querySelector(".model-confirm");
  if (old) old.remove();
  if (sel.value === current) return;                   // put back to where it was: nothing to do

  const strip = document.createElement("div");
  strip.className = "model-confirm";
  strip.innerHTML = `<span class="model-note">switch to <b>${esc(sel.value)}</b>?</span>
    <button type="button" class="model-refresh tiny go" data-mok="1">ok</button>
    <button type="button" class="model-refresh tiny" data-mcancel="1">cancel</button>`;
  card.appendChild(strip);

  strip.querySelector("[data-mcancel]").addEventListener("click", () => {
    sel.value = current;                               // visibly put it back, not just internally
    strip.remove();
  });
  strip.querySelector("[data-mok]").addEventListener("click", () => {
    const prov = MODELS.pick[agent] || (MODELS.data.agents.find((x) => x.key === agent) || {}).provider;
    const note = strip.querySelector(".model-note");
    strip.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    if (note) note.textContent = "applying\u2026";
    modelsSet(agent, prov, sel.value, (ok, msg) => {
      if (!ok) {
        if (note) { note.className = "model-note warn"; note.textContent = msg || "could not change it"; }
        strip.querySelectorAll("button").forEach((b) => { b.disabled = false; });
        return;
      }
      // Confirm in place rather than only in a toast: the card is what was changed, so the card
      // is where the answer belongs.
      strip.innerHTML = `<span class="model-note model-done">model updated \u2014 ${esc(sel.value)}</span>`;
      setTimeout(() => { const n = card.querySelector(".model-confirm"); if (n) n.remove(); }, 3200);
    });
  });
}

function modelsSet(agent, provider, model, done) {
  MODELS.busy[agent] = true;
  // Only repaint when nothing is waiting on the DOM. The confirm strip lives inside a card, and
  // renderModels() rebuilds every card - so repainting here detached the strip and the
  // "model updated" line was written into a node that was no longer on the page. That is why
  // the card greyed out, came back, and said nothing. The strip shows its own busy state.
  if (!done) renderModels();
  fetch("/api/models/set", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent: agent, provider: provider, model: model }),
  }).then((r) => r.json()).then((res) => {
    if (res.ok) {
      delete MODELS.pick[agent];        // stop overriding: follow what the agent actually is
      toast(`${agent === "default" ? "Atlas" : agent.toUpperCase()} now runs on ${model}`);
      if (done) done(true);
    } else {
      toast(res.error || "could not change the model", "bad");
      if (done) done(false, res.error);
    }
  }).catch(() => { toast("could not reach the dashboard", "bad"); if (done) done(false, "could not reach the dashboard"); })
    .finally(() => {
      delete MODELS.busy[agent];
      // Re-rendering immediately would wipe the "model updated" line the user just earned, so
      // the reload waits for the confirmation to have been read.
      setTimeout(() => modelsLoad(false), done ? 3400 : 0);
    });
}

/* ============================================================
   VOICE WAVEFORM — driven by REAL audio, never by a timer.

   Two sources feed the same analyser:
     - the MICROPHONE while you speak
     - the reply AUDIO ELEMENT while Scylax speaks
   When neither is running the bars sit flat. That is deliberate. Animating them while he
   is "thinking" would be inventing telemetry, which is exactly what this dashboard had
   stripped out of it. A flat line is the honest answer to
   "is there sound right now".

   THREE styles are live so the owner can compare: 1 bars, 2 mirrored, 3 line.
   ============================================================ */
const VW = {
  ctx: null, analyser: null, time: null,
  raf: null, node: null, micStream: null, level: 0,
  // Set ONLY by ?vsdemo, so a headless screenshot has something to draw. Never set in
  // normal use: without real audio the meter must sit flat, or it is inventing telemetry.
  demo: false,
};

function vwCtx() {
  if (!VW.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    VW.ctx = new AC();
    VW.analyser = VW.ctx.createAnalyser();
    VW.analyser.fftSize = 256;              // 128 bins: plenty for bars, cheap to draw
    VW.analyser.smoothingTimeConstant = 0.78;  // stops the bars strobing on plosives
    VW.time = new Uint8Array(VW.analyser.fftSize);
  }
  // Browsers start the context suspended until a gesture. Tapping the globe is that gesture.
  if (VW.ctx.state === "suspended") VW.ctx.resume().catch(() => {});
  return VW.ctx;
}

function vwDetach() {
  if (VW.node) { try { VW.node.disconnect(); } catch (e) {} VW.node = null; }
  // The ANALYSER is shared between the microphone path and the reply-audio path, and
  // vwFromElement() connects it to the speakers so the reply can be heard. That connection
  // used to outlive the turn, so the next vwFromStream() ran
  //   microphone -> analyser -> speakers
  // and you heard yourself. Clearing the analyser's outputs here means only the element
  // path ever re-establishes them, which it does on every call.
  if (VW.analyser) { try { VW.analyser.disconnect(); } catch (e) {} }
}

/* Microphone. Scenario 3 already holds a stream for MediaRecorder, so it passes that in
   rather than opening a second one. Scenarios 1 and 2 use SpeechRecognition, which never
   exposes its stream, so they have to open their own. Permission is already granted by
   then, so there is no second prompt. */
function vwFromStream(stream) {
  const ctx = vwCtx();
  if (!ctx || !stream) return;
  vwDetach();
  try {
    VW.node = ctx.createMediaStreamSource(stream);
    VW.node.connect(VW.analyser);           // NOT to destination: that would echo you back
    vwLoop();
  } catch (e) { /* analysis is a nicety, never break the turn for it */ }
}

/* Scylax's reply. createMediaElementSource can only ever be called ONCE per element, which
   is fine because playBlob() makes a new Audio for every chunk. The chain MUST reach
   destination or the reply plays silently. */
function vwFromElement(el) {
  const ctx = vwCtx();
  if (!ctx || !el) return;
  vwDetach();
  try {
    VW.node = ctx.createMediaElementSource(el);
    VW.node.connect(VW.analyser);
    VW.analyser.connect(ctx.destination);
    vwLoop();
  } catch (e) { /* already wired, or blocked: let the audio play unanalysed */ }
}

function vwStopMic() {
  if (VW.micStream) {
    VW.micStream.getTracks().forEach((t) => t.stop());
    VW.micStream = null;
  }
}

function vwLoop() {
  if (VW.raf) return;
  const step = () => {
    VW.raf = requestAnimationFrame(step);
    vwDraw();
  };
  VW.raf = requestAnimationFrame(step);
}

function vwStop() {
  if (VW.raf) { cancelAnimationFrame(VW.raf); VW.raf = null; }
  vwDetach();
  VW.level = 0;
  vwDraw();                                  // one last frame, so it settles flat
}

function vwDraw() {
  const cv = document.getElementById("vwave");
  const stage = document.getElementById("vstage");
  if (!cv || !stage || stage.hidden) return;
  const ctx2d = cv.getContext("2d");
  if (!ctx2d) return;

  // Match the backing store to the CSS size so the trace is crisp, not blurry.
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
  if (w && h && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; }
  ctx2d.clearRect(0, 0, cv.width, cv.height);

  const live = VW.demo || (!!VW.node && !!VW.analyser);
  // Time domain, not frequency: this draws the actual pressure wave, which is why it
  // ripples with the shape of a voice rather than bouncing like a level meter. Bar and
  // mirrored-bar styles were built alongside this, compared live, and deleted.
  if (live && !VW.demo) VW.analyser.getByteTimeDomainData(VW.time);

  const W = cv.width, H = cv.height;
  ctx2d.lineWidth = Math.max(1.5, 2 * dpr);
  // Fades into the panel at both ends so the trace does not stop dead against the edge.
  const grad = ctx2d.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0,    "rgba(114,215,255,0.12)");
  grad.addColorStop(0.5,  "rgba(213,179,123,0.95)");
  grad.addColorStop(1,    "rgba(114,215,255,0.12)");
  ctx2d.strokeStyle = grad;
  ctx2d.shadowColor = "rgba(255,184,77,0.5)";
  ctx2d.shadowBlur = 12 * dpr;
  ctx2d.beginPath();
  const n = VW.time ? VW.time.length : 128;

  // AUTO-GAIN. getByteTimeDomainData centres on 128, and ordinary speech through a laptop mic
  // only swings about +/-10 of that - roughly 0.08 of full scale. Drawn raw on a ~90px panel
  // that is a 3px wiggle, which is why the trace looked flat while someone was speaking. Scale
  // to a DECAYING PEAK instead: quiet speech still fills the panel, a shout does not clip into
  // a square wave, and the decay lets it settle afterwards. Below the noise floor the gain
  // stays at 1, so silence reads as a resting line rather than amplified room hiss.
  let gain = 1;
  if (live && !VW.demo && VW.time) {
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(VW.time[i] - 128) / 128;
      if (a > peak) peak = a;
    }
    VW.peak = Math.max(peak, (VW.peak || 0) * 0.90);
    if (VW.peak > 0.012) gain = Math.min(0.9 / VW.peak, 12);
  }

  for (let i = 0; i < n; i++) {
    let v = live ? ((VW.time[i] - 128) / 128) * gain : 0;
    if (v > 1) v = 1; else if (v < -1) v = -1;
    const x = (i / (n - 1)) * W;
    const y = H / 2 + v * (H / 2) * 0.86;
    i ? ctx2d.lineTo(x, y) : ctx2d.moveTo(x, y);
  }
  ctx2d.stroke();
  ctx2d.shadowBlur = 0;
}


/* ---------- PHONE NAVIGATION ----------
   Ten tabs do not fit on a phone, and the strip was being clipped rather than scrolled, so
   most of the dashboard could not be reached at all. The same buttons become a drawer.
   Everything here is additive: the tab handlers are untouched, this only opens and closes. */
/* The visible way out of a conversation. Tapping the globe with nothing said already ends
   it, but nothing on screen said so - so there is an explicit button under the microphone. */
(function convoStop() {
  const btn = document.getElementById("convo-stop");
  if (!btn) return;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();               // the globe is a button too; do not restart the mic
    convoEnd("conversation ended");
  });
})();

(function mobileNav() {
  const burger = document.getElementById("nav-burger");
  const nav    = document.getElementById("nav-tabs");
  const scrim  = document.getElementById("nav-scrim");
  const controlToggle = document.getElementById("nav-tools-toggle");
  const controlMenu = document.getElementById("nav-tools-menu");
  if (!burger || !nav || !scrim) return;

  function setControlMenu(on) {
    if (!controlToggle || !controlMenu) return;
    controlMenu.hidden = !on;
    controlToggle.setAttribute("aria-expanded", on ? "true" : "false");
  }
  if (controlToggle) controlToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setControlMenu(controlMenu.hidden);
  });

  function setOpen(on) {
    document.body.classList.toggle("nav-open", on);
    burger.setAttribute("aria-expanded", on ? "true" : "false");
    scrim.hidden = !on;
    // The lock is `body.nav-open { overflow: hidden }` in the mobile stylesheet, so it is
    // tied to the class rather than to an inline style only this function knows how to undo.
  }
  burger.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!document.body.classList.contains("nav-open"));
  });
  scrim.addEventListener("click", () => setOpen(false));
  // Picking a section closes the drawer. Delegated, so it survives any future re-render.
  nav.addEventListener("click", (e) => {
    if (e.target.closest("[data-nav]")) { setControlMenu(false); setOpen(false); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.body.classList.contains("nav-open")) setOpen(false);
    if (e.key === "Escape" && controlMenu && !controlMenu.hidden) { setControlMenu(false); controlToggle.focus(); }
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#nav-tools-group")) setControlMenu(false);
  });
  // Settings dropdown (Help). Same behaviour as the Tools menu, separate state.
  const settingsToggle = document.getElementById("nav-settings-toggle");
  const settingsMenu = document.getElementById("nav-settings-menu");
  function setSettingsMenu(on) {
    if (!settingsToggle || !settingsMenu) return;
    settingsMenu.hidden = !on;
    settingsToggle.setAttribute("aria-expanded", on ? "true" : "false");
  }
  if (settingsToggle) settingsToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    setControlMenu(false);
    setSettingsMenu(settingsMenu.hidden);
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#nav-settings-group")) setSettingsMenu(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && settingsMenu && !settingsMenu.hidden) { setSettingsMenu(false); settingsToggle.focus(); }
  });
  nav.addEventListener("click", (e) => {
    if (e.target.closest("#nav-settings-menu [data-nav]")) setSettingsMenu(false);
  });
  // Rotating to landscape can cross the breakpoint with the drawer still open, which would
  // leave body overflow hidden on a layout that has no drawer.
  window.addEventListener("resize", () => {
    if (window.innerWidth > 820) setOpen(false);
  });
})();

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-tgcopy]");
  if (!b) return;
  const body = TG_BODIES[Number(b.dataset.tgcopy)] || "";
  copyText(body).then(() => {
    const was = b.textContent; b.textContent = "Copied"; b.classList.add("ok");
    setTimeout(() => { b.textContent = was; b.classList.remove("ok"); }, 1400);
  });
});



// Nothing here needs to animate while you are looking at another tab.
document.addEventListener("visibilitychange", function () {
  document.body.classList.toggle("tab-idle", document.hidden);
});

// ---------- Motion controls ----------
// One master switch plus one per moving thing. State lives on <html> as classes so CSS does all
// the work, and it is written to localStorage and re-applied before first paint (see the inline
// script at the top of the body) - otherwise the boot animation plays before the page is told
// to be still.
(function () {
  const KEY = "Scylax-motion";
  const ITEMS = ["scene", "windows", "citydrift", "turbines", "lights", "globe", "particles",
                "pulses", "transitions", "boot"];
  const root = document.documentElement;

  function load() {
    try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) { return {}; }
  }
  function save(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }

  function apply(s) {
    root.classList.toggle("m-off", !!s.all);
    ITEMS.forEach(function (k) { root.classList.toggle("m-no-" + k, !!s[k]); });
    /* Classes only reach CSS. Everything that burns frames is driven from here. */
    var no = {};
    ITEMS.forEach(function (k) { no[k] = !!s[k]; });
    window.__MOTION__ = { off: !!s.all, no: no };
    if (window.motionSyncSmil) window.motionSyncSmil();
    window.dispatchEvent(new Event("motionchange"));
  }

  // "scene" hides the backdrop rather than stilling it, so the master switch leaves it alone.
  const MOTION_ITEMS = ITEMS.filter(function (k) { return k !== "scene"; });
  function allStill(s) { return !!s.all || MOTION_ITEMS.every(function (k) { return s[k]; }); }
  function paint(s) {
    document.querySelectorAll("[data-motion]").forEach(function (b) {
      const key = b.getAttribute("data-motion");
      const off = (key !== "scene" && !!s.all) || !!s[key];
      b.setAttribute("aria-pressed", String(off));
      const st = b.querySelector(".motion-state");
      if (st) st.textContent = off ? "off" : "on";
    });
    const all = document.getElementById("motion-all");
    // "All still" means the master switch OR every single item off - the label used to read
    // "Turn all off" over a dashboard with all nine items stopped, and pressing it did nothing visible.
    if (all) all.textContent = allStill(s) ? "Turn all on" : "Turn all off";
    const sub = document.getElementById("motion-sub");
    if (sub) {
      const n = MOTION_ITEMS.filter(function (k) { return s[k]; }).length;
      sub.textContent = allStill(s) ? "everything is still" :
        n ? n + " of " + MOTION_ITEMS.length + " stopped" : "what moves, and what stays still";
    }
  }

  const state = load();
  apply(state); paint(state);

  // The browser on its own is not a dependable place for this. localStorage is per-ORIGIN, so
  // reaching the same dashboard by its tailnet name and by IP:port gives two separate stores;
  // "clear site data on exit" wipes it on shutdown; and Chrome flushes it lazily, so a machine
  // restarted soon after the click can lose the write. The server now holds the real answer
  // and this stays as the pre-paint cache, which is what keeps the boot animation from
  // flashing before we know to be still.
  function push(s) {
    try {
      fetch("/api/motion", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: s })
      }).catch(function () {});
    } catch (e) {}
  }

  fetch("/api/motion").then(function (r) { return r.json(); }).then(function (srv) {
    if (!srv || typeof srv !== "object") return;
    if (srv.saved) {
      var s = srv.state || {};
      save(s); apply(s); paint(s);
    } else if (Object.keys(state).length) {
      push(state);          // first load after this change: adopt what this browser already had
    }
  }).catch(function () {});  // offline, or the template's stub - the cache already applied

  document.addEventListener("click", function (e) {
    const item = e.target.closest("[data-motion]");
    const all = e.target.closest("#motion-all");
    if (!item && !all) return;
    const s = load();
    if (all) {
        /* Master switch sets every item too. Flipping only s.all left the per-item "off" flags
           in place, so "Turn all on" turned nothing on. */
        const still = !allStill(s);
        s.all = still;
        MOTION_ITEMS.forEach(function (k) { s[k] = still; });
      }
    else { const k = item.getAttribute("data-motion"); s[k] = !s[k]; s.all = false; }
    save(s); apply(s); paint(s); push(s);
    if (typeof toast === "function") toast(all ? (s.all ? "all motion off" : "motion on") : "motion updated");
  });
})();

/* ---------- Telegram -> dashboard ----------
   The other half of the mirror. A turn taken on a phone is written to the SAME session this page
   reads, so the words are already on disk — the page just never looked again after the first
   load. Without this, a conversation can move from the desk to the phone but never back.

   Only the agent on screen is polled, and never while a turn is in flight: replacing the log
   mid-turn would pull away the message being spoken or the reply being revealed. It also
   replaces only when the server really is ahead, so the optimistic bubble of a message just sent
   is not undone before the server has recorded it. */
function pollChatHistory() {
  const key = (typeof CHAT_AGENT !== "undefined") ? CHAT_AGENT : "";
  if (!key || document.hidden) return;
  if (CHAT_BUSY[key]) return;                                        // dashboard turn running
  if ((CHAT_LOG[key] || []).some((m) => m.live)) return;             // still being spoken
  if (typeof ptt !== "undefined" && (ptt.busy || ptt.listening)) return;

  api(`/api/chat/history?agent=${encodeURIComponent(key)}`).then((d) => {
    if (!d || CHAT_AGENT !== key) return;                            // switched agent mid-flight
    if (CHAT_BUSY[key] || (CHAT_LOG[key] || []).some((m) => m.live)) return;
    const mine = CHAT_LOG[key] || [];
    const theirs = (d.messages || []).map((m) => ({ role: m.role, text: m.text, at: m.ts || m.at }));
    const last = (a) => (a.length ? String(a[a.length - 1].text || "") : "");
    if (theirs.length < mine.length) return;                         // server behind us
    if (theirs.length === mine.length && last(theirs) === last(mine)) return;   // nothing new
    CHAT_META[key] = { session: d.session, telegram: d.telegram };
    CHAT_LOG[key] = theirs;
    renderChatLog();
    renderDossierChat();
  }).catch(() => { /* a missed poll is not worth a console full of noise */ });
}
setInterval(pollChatHistory, 5000);

/* ---------- ElevenLabs key, from the dashboard ----------
   The installer lets the key be skipped and tells the buyer to "add it later in Control - Voice".
   Nothing here could do that until now, so skipping at install meant reinstalling to get premium
   voices. The row below closes that.

   The key is validated by the SERVER before it is stored, so a typo cannot leave the machine
   claiming premium voices it cannot use. Nothing is kept in the page: the input is cleared on
   success and only `el_key_present` ever comes back. */


/* ---------- native bridge (packaged app only) ----------
 * window.mpa exists only on the app's own origin (see NativeBridge.swift). Each helper falls back to
 * the browser API when it is absent, so the same dashboard still works in an ordinary browser. */
function mpaAvailable() { return !!(window.mpa && typeof window.mpa.call === "function"); }
function mpaCall(action, args) {
  return mpaAvailable() ? window.mpa.call(action, args) : Promise.reject(new Error("native features are not available here"));
}
function copyText(text) {
  if (mpaAvailable()) return mpaCall("clipboard.write", { text: String(text || "") });
  return navigator.clipboard.writeText(text);
}
function notifyUser(title, body) {
  if (!mpaAvailable()) return Promise.resolve(null);
  return mpaCall("notify", { title: String(title).slice(0, 120), body: String(body).slice(0, 500) }).catch(() => null);
}

function submitElKey(remove) {
  const input = document.getElementById("elkey-input");
  const msg = document.getElementById("elkey-msg");
  const save = document.getElementById("elkey-save");
  const key = remove ? "" : (input ? input.value.trim() : "");
  if (!remove && !key) {
    msg.className = "elkey-msg warn";
    msg.textContent = "paste a key first";
    return;
  }
  msg.className = "elkey-msg";
  msg.textContent = remove ? "removing\u2026" : "checking the key with elevenlabs\u2026";
  if (save) save.disabled = true;
  // In the packaged app the key is kept in the macOS Keychain (store: "keychain"): the server checks it
  // and holds it in memory only. In a browser the server keeps its usual 0600 file.
  const native = mpaAvailable();
  fetch("/api/voice/elevenlabs-key", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: key, store: native ? "keychain" : undefined }),
  }).then((r) => r.json()).then((d) => {
    if (save) save.disabled = false;
    // Clear the field whatever the answer was.
    if (input) input.value = "";
    VOICE_CFG.el_key_present = !!(d && d.el_key_present);
    if (native && d && d.ok) {
      const keychainCall = remove
        ? mpaCall("keychain.delete", { account: "elevenlabs" })
        : mpaCall("keychain.set", { account: "elevenlabs", value: key });
      keychainCall.catch(() => {
        if (msg) { msg.className = "elkey-msg warn"; msg.textContent = "the key works, but the Keychain did not store it"; }
      });
    }
    if (d && d.ok) {
      msg.className = "elkey-msg ok";
      msg.textContent = remove
        ? "key removed \u2014 scenarios 2 and 3 are off again"
        : "key accepted (" + (d.detail || "active") + ") \u2014 scenarios 2 and 3 are unlocked";
    } else {
      msg.className = "elkey-msg warn";
      // Say what is actually wrong, and be explicit that nothing changed.
      msg.textContent = (d && d.detail ? d.detail : "that key could not be checked")
        + " \u2014 nothing was saved, premium voices stay off";
    }
    renderVoiceSettings();          // re-render: the cards lock or unlock from el_key_present
  }).catch(() => {
    if (save) save.disabled = false;
    msg.className = "elkey-msg warn";
    msg.textContent = "could not reach this dashboard's server";
  });
}

/* ---------- mail and calendar, connected from Control ----------
   The installer still offers this during setup; this is the second route, for anyone who said no
   there. Skipping should be recoverable, not permanent.

   Every step shows a LINK rather than opening anything: the dashboard usually runs on a server
   reached through an SSH tunnel, so the browser that must do the OAuth is the one you are reading
   this in, not one on that machine. `link --no-browser --no-wait` gives us the URL and exits, so
   nothing blocks server-side waiting for a browser it cannot see.

   State is re-read from the server on every poll, never remembered, so a connection that expires
   stops claiming to be live. */
const CMP = { poll: null, busy: false, url: null, step: null, status: null, msg: null, warn: false };



function cmpStatus() {
  return api("/api/composio/status").then((s) => {
    if (!s) return null;
    // A link that has been completed is no longer worth showing.
    if (CMP.step && CMP.step !== "install" && s[CMP.step] === "ACTIVE") { CMP.url = null; CMP.step = null; CMP.msg = null; }
    if (CMP.step === "login" && s.logged_in) { CMP.url = null; CMP.step = null; CMP.msg = null; }
    CMP.status = s; renderIntegrations(s);
    const settled = s.cli && !s.installing &&
                    (!CMP.step || (CMP.step !== "install" && !CMP.url));
    if (settled && CMP.poll) { clearInterval(CMP.poll); CMP.poll = null; }
    return s;
  }).catch(() => null);
}

function cmpWatch() {
  if (CMP.poll) return;
  CMP.poll = setInterval(cmpStatus, 4000);
}

function cmpDo(what) {
  /* Feedback lives in CMP state and renders inside the card itself. The old #cmp-msg node was
     removed with the panel it lived in, which made every message here invisible: the button
     read as doing nothing. State that renders cannot rot with the markup. */
  if (CMP.busy) return;
  CMP.busy = true;
  CMP.step = what; CMP.url = null; CMP.warn = false;
  CMP.msg = what === "install" ? "starting the download…" : "asking composio for a link…";
  renderIntegrations();

  if (what === "install") {
    fetch("/api/composio/install", { method: "POST" })
      .then(() => { CMP.busy = false; CMP.msg = null; cmpWatch(); cmpStatus(); })
      .catch(() => { CMP.busy = false; CMP.warn = true; CMP.msg = "could not start the download"; renderIntegrations(); });
    return;
  }

  fetch("/api/composio/link", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ what: what }),
  }).then((r) => r.json()).then((d) => {
    CMP.busy = false;
    if (d && d.ok && d.url) {
      CMP.url = d.url; CMP.msg = null;
      cmpWatch();                       // poll until it turns ACTIVE on its own
      cmpStatus();
    } else {
      CMP.warn = true;
      CMP.msg = (d && d.error) ? d.error : "composio did not return a link";
      renderIntegrations();
    }
  }).catch(() => {
    CMP.busy = false; CMP.warn = true;
    CMP.msg = "could not reach this dashboard's server";
    renderIntegrations();
  });
}

/* ---------- INTEGRATIONS — one section, not three bolted-on boxes ----------
   Replaces the separate ElevenLabs and Composio panels. Same logic underneath (submitElKey,
   cmpDo, cmpStatus are untouched); only the rendering changed, because the first version was a
   pair of form-boxes stacked under the scenario cards and looked exactly like what it was.

   A key is pasted once and changed almost never, so the resting state is a STATUS LINE and the
   input appears only when you ask for it. Rows read: dot, name, what it does, state, action. */
const INTG = { open: null };          // which row has its editor showing




function intgAct(what) {
  if (what === "elkey")        { INTG.open = INTG.open === "elkey" ? null : "elkey"; renderIntegrations(); return; }
  if (what === "elkey-save")   { submitElKey(false); return; }
  if (what === "elkey-remove") { submitElKey(true);  return; }
  cmpDo(what);                                  // install / login / gmail / googlecalendar
}

/* ---------- INTEGRATIONS — cards ----------
   Rewritten from rows to cards. The tab already has this pattern one section higher (the
   scenario cards), and three attempts at a bespoke list all read as "bolted on" because they
   were a third visual language on one screen. Each card: icon, name, what it does, a status
   pill, and one action. The key field appears only when asked for - a key is pasted once and
   changed almost never, so a permanent input is a form pretending to be a status display. */



/* ---------- INTEGRATIONS ----------
   Renders with the tab's OWN classes - .scenario-card, .scenario-num, .scenario-name,
   .scenario-line, .scenario-tag, .model-refresh - rather than any of mine. Three earlier
   attempts drifted because I wrote fresh CSS each time: 8px labels where this tab uses 9px,
   amber buttons where every other control here is blue. Reusing the classes makes drift
   impossible. */
function intgHost() {
  let box = document.getElementById("intg");
  if (box) return box;
  const foot = document.getElementById("scenario-foot");
  if (!foot) return null;
  box = document.createElement("div");
  box.id = "intg";
  box.style.marginTop = "2rem";
  box.innerHTML = `<div class="meter-label">Integrations</div>
                   <div class="ctl-voice-sub">what Scylax can reach</div>
                   <div class="scenario-grid" id="intg-grid"></div>`;
  foot.parentNode.insertBefore(box, foot.nextSibling);
  ["elkey-row", "cmp-box"].forEach((id) => { const n = document.getElementById(id); if (n) n.remove(); });
  return box;
}

function intgCard(o) {
  const tags = (o.tags || []).map((t) =>
    `<span class="scenario-tag ${t[0]}">${esc(t[1])}</span>`).join("");
  return `<div class="scenario-card intgc${o.on ? " on" : ""}">
    <div class="scenario-num">${esc(o.kicker)}</div>
    <div class="scenario-name">${esc(o.name)}</div>
    <div class="scenario-line">${esc(o.line)}</div>
    ${tags ? `<div class="scenario-tags">${tags}</div>` : ""}
    ${o.foot || ""}
    ${o.edit || ""}
  </div>`;
}

function renderIntegrations(s) {
  const box = intgHost();
  if (!box) return;
  const grid = document.getElementById("intg-grid");
  if (!grid) return;
  const keyed = !!VOICE_CFG.el_key_present;
  s = s || CMP.status || {};
  const btn = (act, label, dis) =>
    `<button type="button" class="model-refresh" data-intg="${act}"${dis ? " disabled" : ""}>${esc(label)}</button>`;
  const foot = (inner) => `<div class="intg-line2">${inner}</div>`;
  const linkMsg = (what) => {
    let out = "";
    if (CMP.url && CMP.step === what)
      out += `<div class="scenario-line">open this in your browser, then come back. This card updates itself.<br>
        <a href="${esc(CMP.url)}" target="_blank" rel="noopener noreferrer" style="color:#9ccfff;word-break:break-all">${esc(CMP.url)}</a></div>`;
    if (CMP.msg && CMP.step === what)
      out += `<div class="scenario-line${CMP.warn ? " warn" : ""}">${esc(CMP.msg)}</div>`;
    return out;
  };

  let html = intgCard({
    kicker: "voice · elevenlabs", name: "ElevenLabs", on: keyed,
    line: "Premium voices. Unlocks scenarios 2 and 3.",
    tags: [[keyed ? "live" : "", keyed ? "connected" : "optional"]],
    foot: foot(btn("elkey", keyed ? "change key" : "add key")),
    edit: INTG.open === "elkey" ? `<div class="intg-line2">
        <input id="elkey-input" class="intg-in" type="password" autocomplete="off" spellcheck="false"
               onkeydown="if(event.key==='Enter'){event.preventDefault();submitElKey(false);}"
               placeholder="paste your elevenlabs api key" aria-label="ElevenLabs API key">
        ${btn("elkey-save", "save")}
        ${keyed ? btn("elkey-remove", "remove") : ""}
      </div><div id="elkey-msg" class="scenario-line"></div>` : "",
  });

  if (window.JarvisConnections) { window.JarvisConnections.render(grid, html); return; }

  if (!s.cli) {
    html += intgCard({
      kicker: "composio · mail and calendar", name: "Mail and calendar",
      line: "Reads Gmail and Google Calendar, and blocks time when asked. Brokered by Composio.",
      tags: [["", s.installing ? "installing" : "optional"]],
      foot: foot(btn("install", s.installing ? "working…" : "set up", !!s.installing)),
      edit: (s.install_error ? `<div class="scenario-line">${esc(s.install_error)}</div>` : "") + linkMsg("install"),
    });
  } else if (!s.logged_in) {
    html += intgCard({
      kicker: "composio · account", name: "Composio",
      line: "Sign in once, then connect Gmail and Calendar.",
      tags: [["", "sign-in needed"]], foot: foot(btn("login", "sign in")), edit: linkMsg("login"),
    });
  } else {
    html += intgCard({
      kicker: "composio · mail", name: "Gmail", on: s.gmail === "ACTIVE",
      line: "Read-only. It can never send, reply or delete.",
      tags: [[s.gmail === "ACTIVE" ? "live" : "", s.gmail === "ACTIVE" ? "connected" : "not connected"]],
      foot: s.gmail === "ACTIVE" ? "" : foot(btn("gmail", "connect")), edit: linkMsg("gmail"),
    });
    html += intgCard({
      kicker: "composio · calendar", name: "Google Calendar", on: s.googlecalendar === "ACTIVE",
      line: "Read-only, plus blocking time when you ask.",
      tags: [[s.googlecalendar === "ACTIVE" ? "live" : "", s.googlecalendar === "ACTIVE" ? "connected" : "not connected"]],
      foot: s.googlecalendar === "ACTIVE" ? "" : foot(btn("googlecalendar", "connect")),
      edit: linkMsg("googlecalendar"),
    });
  }

  if (grid.dataset.sig === html) return;   // polls every 4s; do not repaint a field being typed in
  grid.dataset.sig = html;
  grid.innerHTML = html;
  grid.querySelectorAll("[data-intg]").forEach((b) =>
    b.addEventListener("click", () => intgAct(b.dataset.intg)));
}
