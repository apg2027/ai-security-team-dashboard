/* Agents > Profiles: interaction and motion on top of the roster that script.js draws.

   script.js rebuilds the ring and the profile card from fresh data every few seconds. That is
   right for the data and wrong for interaction: a rebuild drops hover states, restarts nothing
   useful and would replay any animation. So this module wraps those renders:
   - nothing changed: the old DOM is kept as it was (hover, tilt and focus survive);
   - the same agent with new numbers: the card updates and the changed figures flash;
   - another agent: the card slides in from the side you moved towards and its figures count up.
   It also links hover across the ring, the rail and the card, adds previous/next, keyboard and
   swipe, tilts the portrait under the pointer, reads out the hour bars, and keeps the ring's
   labels from landing on top of each other. Calm layout only; Immersive keeps the original. */
(function () {
  "use strict";
  if (typeof renderRoster !== "function" || typeof renderRosterDossier !== "function") return;
  const calm = () => !document.documentElement.classList.contains("immersive");
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const crew = () => (typeof CREW !== "undefined" ? CREW : []);
  const indexOf = (key) => crew().findIndex((c) => c.key === key);

  let shownKey = null;          // agent the card currently shows
  let hoverKey = null;          // agent under the pointer in the ring or rail
  let lastFigs = [];            // figure texts last shown, to spot live changes

  /* ---------- 1. Keep, update or switch ---------- */
  const baseDossier = renderRosterDossier;
  let lastBase = "";                              // the base render's own output, before decoration
  window.renderRosterDossier = function () {
    const dos = document.getElementById("roster-dossier");
    // The in-card chat refreshes itself in place; leave that path exactly as it is.
    if (!dos || !calm() || (typeof DOS_FLIPPED !== "undefined" && DOS_FLIPPED)) return baseDossier.apply(this, arguments);
    const kept = document.createDocumentFragment();
    while (dos.firstChild) kept.appendChild(dos.firstChild);
    baseDossier.apply(this, arguments);
    const fresh = dos.innerHTML;
    if (fresh === lastBase && kept.childNodes.length) {   // nothing new: put the live nodes back
      dos.textContent = "";
      dos.appendChild(kept);
      decorate(dos, false);
      return;
    }
    lastBase = fresh;
    const key = typeof PICK !== "undefined" ? PICK : null;
    const switched = key !== shownKey;
    const from = indexOf(shownKey), to = indexOf(key);
    shownKey = key;
    decorate(dos, true);
    if (switched) enter(dos, from < 0 ? 0 : Math.sign(to - from));
    else flashChanged(dos);
  };

  const baseRoster = renderRoster;
  window.renderRoster = function () {
    baseRoster.apply(this, arguments);
    if (!calm()) return;
    spreadLabels();
    applyHover();
    markRail();
  };

  /* ---------- 2. Entering a new agent ---------- */
  function enter(dos, dir) {
    lastFigs = figs(dos).map((f) => f.textContent);
    if (still()) return;
    const grid = dos.querySelector(".dos-grid");
    if (!grid) return;
    grid.style.setProperty("--dir", dir || 1);
    grid.classList.remove("pm-enter");
    void grid.offsetWidth;                        // restart the animation
    grid.classList.add("pm-enter");
    figs(dos).forEach((f) => countUp(f));
    dos.querySelectorAll(".dos-hour").forEach((b, i) => { b.style.setProperty("--d", i * 14 + "ms"); });
  }

  /* "64%", "365K", "2.01M", "48": count the number up, keep the format. */
  function countUp(el) {
    const text = el.textContent.trim();
    const m = text.match(/^(-?[\d.,]+)(.*)$/);
    if (!m) return;
    const target = parseFloat(m[1].replace(/,/g, ""));
    if (!isFinite(target) || target === 0) return;
    const decimals = (m[1].split(".")[1] || "").length, suffix = m[2], comma = m[1].includes(",");
    const fmt = (v) => { const s = v.toFixed(decimals); return (comma ? Number(s).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : s) + suffix; };
    const t0 = performance.now(), dur = 650;
    el.setAttribute("aria-label", text);
    (function step(now) {
      const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = p < 1 ? fmt(target * e) : text;
      if (p < 1 && el.isConnected) requestAnimationFrame(step);
    })(t0);
  }

  /* Same agent, new data: a short tint on each figure whose value moved. */
  function flashChanged(dos) {
    const now = figs(dos);
    now.forEach((f, i) => {
      if (lastFigs[i] !== undefined && lastFigs[i] !== f.textContent && !still()) {
        f.classList.remove("pm-changed"); void f.offsetWidth; f.classList.add("pm-changed");
      }
    });
    lastFigs = now.map((f) => f.textContent);
  }
  const figs = (dos) => [...dos.querySelectorAll(".dos-fig")];

  /* ---------- 3. Per-render decoration of the card ---------- */
  function decorate(dos, fresh) {
    const head = dos.querySelector(".dos-head");
    if (head && !head.querySelector(".pm-nav")) {
      const n = crew().length, i = indexOf(PICK);
      head.insertAdjacentHTML("beforeend", `<span class="pm-nav" role="group" aria-label="Switch agent">
        <button type="button" class="pm-step" data-pm-step="-1" aria-label="Previous agent" title="Previous agent (←)">‹</button>
        <span class="pm-count">${i + 1} / ${n}</span>
        <button type="button" class="pm-step" data-pm-step="1" aria-label="Next agent" title="Next agent (→)">›</button></span>`);
    }
    const portrait = dos.querySelector(".dos-portrait");
    if (portrait && !portrait.querySelector(".pm-glare")) portrait.insertAdjacentHTML("beforeend", '<span class="pm-glare" aria-hidden="true"></span>');
    // Hour bars: the busiest hour gets a marker; hovering any bar reads it out in the heading.
    const bars = [...dos.querySelectorAll(".dos-hour")];
    const counts = bars.map((b) => { const m = (b.getAttribute("title") || "").match(/·\s*(\d+)/); return m ? +m[1] : 0; });
    const peak = Math.max(0, ...counts);
    bars.forEach((b, i) => { b.classList.toggle("pm-peak", peak > 0 && counts[i] === peak); b.tabIndex = -1; });
    if (fresh && !lastFigs.length) lastFigs = figs(dos).map((f) => f.textContent);
  }

  /* ---------- 4. Hover linking: ring, rail and card point at the same agent ---------- */
  function applyHover() {
    const stage = document.getElementById("roster-orbit");
    if (!stage) return;
    stage.classList.toggle("pm-hovering", !!hoverKey);
    stage.querySelectorAll("[data-pick]").forEach((n) => n.classList.toggle("pm-hot", n.getAttribute("data-pick") === hoverKey));
    document.querySelectorAll("#agent-dots .agent-dot").forEach((d) => d.classList.toggle("pm-hot", d.getAttribute("data-pick") === hoverKey));
    // The centre of the ring previews whoever is hovered, then goes back to the core agent.
    const core = crew()[0];
    const who = crew().find((c) => c.key === hoverKey) || core;
    const texts = stage.querySelectorAll(".orbit-core-name, .orbit-core-sub");
    if (who && texts.length >= 3) {
      texts[0].textContent = who.name;
      texts[1].textContent = `${who.share || 0}% of activity`;
      texts[2].textContent = who.state || "";
    }
  }
  function markRail() {
    document.querySelectorAll("#agent-dots .agent-dot").forEach((d) => {
      const c = crew().find((x) => x.key === d.getAttribute("data-pick"));
      if (c) d.style.setProperty("--share", (c.share || 0) + "%");
    });
  }
  document.addEventListener("pointerover", (e) => {
    if (!calm()) return;
    const n = e.target.closest && e.target.closest("#roster-orbit [data-pick], #agent-dots [data-pick]");
    const key = n ? n.getAttribute("data-pick") : null;
    if (key !== hoverKey) { hoverKey = key; applyHover(); }
  });

  /* ---------- 5. Previous / next, keyboard and swipe ---------- */
  function step(d) {
    const list = crew();
    if (!list.length) return;
    const i = indexOf(PICK);
    PICK = list[(i + d + list.length) % list.length].key;
    window.renderRoster();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-pm-step]");
    if (b) { e.preventDefault(); step(+b.getAttribute("data-pm-step")); }
  });
  const profilesOpen = () => {
    const panel = document.querySelector('[data-view="agents"]:not([hidden]) .orbit-wrap[data-sub-panel="profiles"]');
    return panel && !panel.hidden;
  };
  document.addEventListener("keydown", (e) => {
    if (!calm() || !profilesOpen() || e.altKey || e.metaKey || e.ctrlKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (t && t.closest && t.closest('[role="tablist"]')) return;   // arrows move between tabs there
    const d = { ArrowRight: 1, ArrowDown: 1, j: 1, ArrowLeft: -1, ArrowUp: -1, k: -1 }[e.key];
    if (d) { e.preventDefault(); step(d); }
  });
  let swipe = null;
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "touch" || !e.target.closest || !e.target.closest("#roster-dossier .dos-portrait, #roster-dossier .dos-head")) return;
    swipe = { x: e.clientX, y: e.clientY };
  }, { passive: true });
  document.addEventListener("pointerup", (e) => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* ---------- 6. Portrait tilt and glare ---------- */
  let tiltFrame = 0;
  document.addEventListener("pointermove", (e) => {
    if (!calm() || still() || e.pointerType === "touch") return;
    const p = e.target.closest && e.target.closest("#roster-dossier .dos-portrait");
    if (!p) return;
    cancelAnimationFrame(tiltFrame);
    tiltFrame = requestAnimationFrame(() => {
      const r = p.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      p.style.setProperty("--rx", (-y * 7).toFixed(2) + "deg");
      p.style.setProperty("--ry", (x * 9).toFixed(2) + "deg");
      p.style.setProperty("--gx", ((x + 0.5) * 100).toFixed(1) + "%");
      p.style.setProperty("--gy", ((y + 0.5) * 100).toFixed(1) + "%");
      p.classList.add("pm-tilting");
    });
  });
  document.addEventListener("pointerout", (e) => {
    const p = e.target.closest && e.target.closest("#roster-dossier .dos-portrait");
    if (p && !p.contains(e.relatedTarget)) { cancelAnimationFrame(tiltFrame); p.classList.remove("pm-tilting"); p.style.removeProperty("--rx"); p.style.removeProperty("--ry"); }
  });

  /* Hour bars: hovering one reads it out in place of the total. */
  document.addEventListener("pointerover", (e) => {
    const bar = e.target.closest && e.target.closest("#roster-dossier .dos-hour");
    const value = document.querySelector("#roster-dossier .dos-face-front .meter-value");
    if (!value) return;
    if (!value.dataset.total) value.dataset.total = value.textContent;
    if (bar) value.textContent = (bar.getAttribute("title") || "").replace(/^(\d\d:00)\s*·\s*/, "$1 · ");
    else if (!e.target.closest || !e.target.closest("#roster-dossier .dos-hours")) value.textContent = value.dataset.total;
  });

  /* ---------- 7. Ring labels that do not collide ---------- */
  function spreadLabels() {
    const svg = document.querySelector("#roster-orbit svg");
    if (!svg) return;
    const labels = [...svg.querySelectorAll(".orbit-label")];
    const boxes = [];
    labels.forEach((t) => {
      let b; try { b = t.getBBox(); } catch (e) { return; }
      let y = 0, guard = 0;
      const hits = (bb) => boxes.some((o) => !(bb.x + bb.width < o.x || o.x + o.width < bb.x || bb.y + bb.height < o.y || o.y + o.height < bb.y));
      while (hits({ x: b.x, y: b.y + y, width: b.width, height: b.height }) && guard++ < 6) y += b.height + 2;
      if (y) t.setAttribute("y", (parseFloat(t.getAttribute("y")) + y).toFixed(1));
      boxes.push({ x: b.x, y: b.y + y, width: b.width, height: b.height });
    });
  }

  // First paint: the roster may already be drawn by the time this file runs.
  if (document.getElementById("roster-dossier")?.children.length) window.renderRoster();
  window.ScylaxProfiles = { step, state: () => ({ shownKey, hoverKey }) };
})();
