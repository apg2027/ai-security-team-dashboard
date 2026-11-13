/* Agents > Profiles, calm layout: a vertical feed with one agent per full-height page.

   You move through the team the way you move through anything long: scroll, swipe, or press
   ↑ ↓ (also ← → J K, Page Up/Down). Each page snaps into place. The rail of faces on the right
   shows where you are and jumps to an agent on click.

   Each page answers "what is this agent doing for me?": the task it is on now (from the Work
   board), what is waiting on you, its activity this week, its last few operations, and actions
   to chat, see its work or change its setup. Pages are built once and updated in place as data
   arrives, so the scroll position and any hover survive the routine refresh. */
(function () {
  "use strict";
  const feed = document.getElementById("pf-feed"), rail = document.getElementById("pf-rail");
  if (!feed || !rail) return;
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const calm = () => !document.documentElement.classList.contains("immersive");
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const crew = () => (typeof CREW !== "undefined" ? CREW : []);
  const shortN = (n) => (typeof short === "function" ? short(n || 0) : String(n || 0));
  const portrait = (k) => (typeof AV === "function" ? AV(k) : "");
  const accentOf = (i) => (typeof ACCENTS !== "undefined" ? ACCENTS[i % ACCENTS.length] : "var(--accent)");

  let keys = "", active = null, work = { tasks: [] }, workAt = 0;
  const seen = new Set();   // agents whose page has played its entrance

  /* ---------- Work board: what each agent is on ---------- */
  function loadWork() {
    if (Date.now() - workAt < 30000) return;
    workAt = Date.now();
    const snap = window.__jarvisHomeWorkSnapshot;
    if (snap && Array.isArray(snap.tasks)) { work = snap; update(); }
    fetch("/api/work", { cache: "no-store" }).then((r) => r.ok ? r.json() : null).then((d) => { if (d && Array.isArray(d.tasks)) { work = d; update(); } }).catch(() => {});
  }
  function workFor(key) {
    const mine = work.tasks.filter((t) => t.assignee === key && !["done", "archived"].includes(t.status));
    const pick = (s) => mine.find((t) => t.status === s);
    return { now: pick("running") || pick("review") || pick("blocked") || pick("ready") || null, open: mine.length,
             waiting: mine.filter((t) => t.status === "review" || t.status === "blocked").length };
  }
  const NOW_LABEL = { running: "Working on", review: "Waiting for your review", blocked: "Blocked on", ready: "Up next" };

  /* ---------- Build once per team ---------- */
  function build() {
    const list = crew();
    feed.innerHTML = list.map((c, i) => `
      <article class="pf-page" data-key="${esc(c.key)}" style="--agent:${accentOf(i)}" aria-roledescription="slide" aria-label="${esc(c.name)}, ${i + 1} of ${list.length}">
        <figure class="pf-portrait">
          <img src="${esc(portrait(c.key))}" alt="${esc(c.name)}" loading="${i < 2 ? "eager" : "lazy"}" onerror="this.closest('.pf-portrait').classList.add('is-missing')">
          <figcaption><span class="pf-code">${esc(c.code || "")}</span><span class="pf-pos">${i + 1} / ${list.length}</span></figcaption>
        </figure>
        <div class="pf-body">
          <p class="pf-eyebrow"><span data-pf="role">${esc(c.role || "")}</span><span class="pf-state" data-pf="state"></span></p>
          <h2 class="pf-name">${esc(c.name)}</h2>
          <p class="pf-tagline" data-pf="tagline">${esc(c.tagline || "")}</p>
          <section class="pf-now" data-pf="now" aria-label="Current work"></section>
          <dl class="pf-stats">
            <div><dt>Share of activity</dt><dd data-pf="share"></dd></div>
            <div><dt>Sessions</dt><dd data-pf="sessions"></dd></div>
            <div><dt>Messages</dt><dd data-pf="messages"></dd></div>
            <div><dt>Tokens</dt><dd data-pf="tokens"></dd></div>
          </dl>
          <section class="pf-week" aria-label="Activity by hour, last 7 days">
            <header><span>This week, by hour</span><span data-pf="peak"></span></header>
            <div class="pf-bars" data-pf="bars"></div>
            <div class="pf-axis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
          </section>
          <section class="pf-recent" aria-label="Recent operations"><header>Recent</header><ol data-pf="ops"></ol></section>
          <div class="pf-actions">
            <button type="button" class="pf-btn is-primary" data-cr-chat="${esc(c.key)}">Chat with ${esc(c.name)}</button>
            <button type="button" class="pf-btn" data-pf-work="${esc(c.key)}">Their work</button>
            <button type="button" class="pf-btn is-quiet" data-cr-setup="${esc(c.key)}">Setup</button>
          </div>
        </div>
        ${i < list.length - 1 ? `<button type="button" class="pf-next" data-pf-go="${esc(list[i + 1].key)}" aria-label="Next: ${esc(list[i + 1].name)}">Next: ${esc(list[i + 1].name)} <span aria-hidden="true">↓</span></button>` : ""}
      </article>`).join("");
    rail.innerHTML = `<span class="pf-count" aria-live="polite"></span>` + list.map((c, i) => `
      <button type="button" class="pf-dot" data-pf-go="${esc(c.key)}" style="--agent:${accentOf(i)}" aria-label="${esc(c.name)}">
        <img src="${esc(portrait(c.key))}" alt="" loading="lazy"><span class="pf-dot-name">${esc(c.name)}</span>
      </button>`).join("");
    feed.querySelectorAll(".pf-page").forEach((p) => observer.observe(p));
  }

  /* ---------- Fill and refresh in place ---------- */
  function update() {
    if (!feed.children.length) return;
    const list = crew();
    list.forEach((c, i) => {
      const page = feed.querySelector(`.pf-page[data-key="${CSS.escape(c.key)}"]`);
      if (!page) return;
      const set = (k, v) => { const el = page.querySelector(`[data-pf="${k}"]`); if (el && el.dataset.v !== String(v)) { el.dataset.v = String(v); el.textContent = v; flash(el, page); } };
      const w = workFor(c.key);
      const live = w.now && w.now.status === "running";
      const stateEl = page.querySelector('[data-pf="state"]');
      const state = live ? "Working" : w.waiting ? "Needs you" : (c.state || "idle");
      stateEl.textContent = state;
      stateEl.dataset.tone = live ? "run" : w.waiting ? "wait" : "idle";
      set("share", (c.share || 0) + "%");
      set("sessions", shortN(c.sessions));
      set("messages", shortN(c.messages));
      set("tokens", shortN(c.tokens));

      const now = page.querySelector('[data-pf="now"]');
      const sig = w.now ? w.now.id + w.now.status + w.open + w.waiting : "free" + w.open;
      if (now.dataset.sig !== sig) {
        now.dataset.sig = sig;
        now.innerHTML = w.now
          ? `<span class="pf-now-label" data-tone="${esc(w.now.status)}">${esc(NOW_LABEL[w.now.status] || "On")}</span>
             <button type="button" class="pf-now-task" data-pf-task="${esc(w.now.id)}">${esc(w.now.title || w.now.id)}</button>
             <span class="pf-now-meta">${w.open} open task${w.open === 1 ? "" : "s"}${w.waiting ? ` · <b>${w.waiting} waiting on you</b>` : ""}</span>`
          : `<span class="pf-now-label" data-tone="free">Free right now</span><span class="pf-now-meta">Nothing assigned. Give ${esc(c.name)} something from the Work board.</span>`;
      }

      const hours = (typeof agentHours === "function" ? agentHours(c.key) : []) || [];
      const total = hours.reduce((a, b) => a + b, 0), max = Math.max(1, ...hours);
      const peakH = total ? hours.indexOf(Math.max(...hours)) : -1;
      set("peak", total ? `${total} events · busiest ${String(peakH).padStart(2, "0")}:00` : "Quiet this week");
      const bars = page.querySelector('[data-pf="bars"]');
      const bsig = hours.join(",");
      if (bars.dataset.sig !== bsig) {
        bars.dataset.sig = bsig;
        bars.innerHTML = Array.from({ length: 24 }, (_, h) => {
          const v = hours[h] || 0;
          return `<i style="--h:${v ? Math.max(10, Math.round(100 * Math.sqrt(v / max))) : 4}%;--d:${h * 18}ms" class="${v ? "on" : ""}${h === peakH ? " peak" : ""}" title="${String(h).padStart(2, "0")}:00 · ${v} event${v === 1 ? "" : "s"}"></i>`;
        }).join("");
      }

      const ops = (typeof OPS !== "undefined" ? OPS : []).filter((o) => o.agent === c.name).slice(0, 3);
      const ol = page.querySelector('[data-pf="ops"]');
      const osig = ops.map((o) => o.t + o.op + o.state).join("|");
      if (ol.dataset.sig !== osig) {
        ol.dataset.sig = osig;
        ol.innerHTML = ops.length ? ops.map((o) => `<li><time>${esc(o.t)}</time><span>${esc(String(o.op || "").replace(/^Comms:\s*/, ""))}</span><i data-ok="${/ok|done|success/i.test(o.state || "") ? 1 : 0}" title="${esc(o.state || "")}"></i></li>`).join("")
          : `<li class="is-empty">Nothing recorded yet.</li>`;
      }
    });
  }
  function flash(el, page) {
    if (still() || !page.classList.contains("is-seen")) return;
    el.classList.remove("pf-flash"); void el.offsetWidth; el.classList.add("pf-flash");
  }

  /* ---------- Which page is in view ---------- */
  // The page that crosses a line 40% down the feed is the one in view. A ratio of the page would
  // never be met on a phone, where a page is taller than the screen.
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) setActive(e.target.dataset.key); });
  }, { root: feed, rootMargin: "-40% 0px -59% 0px", threshold: 0 });

  function setActive(key) {
    if (key === active) return;
    active = key;
    const list = crew(), i = list.findIndex((c) => c.key === key);
    feed.querySelectorAll(".pf-page").forEach((p) => p.classList.toggle("is-active", p.dataset.key === key));
    rail.querySelectorAll(".pf-dot").forEach((d) => {
      const on = d.dataset.pfGo === key;
      d.classList.toggle("is-on", on);
      if (on) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current");
    });
    const count = rail.querySelector(".pf-count");
    if (count) count.textContent = `${i + 1} / ${list.length}`;
    const page = feed.querySelector(`.pf-page[data-key="${CSS.escape(key)}"]`);
    if (page && !seen.has(key)) { seen.add(key); enter(page); }
    if (typeof PICK !== "undefined") PICK = key;            // other views follow the agent you are looking at
    try { localStorage.setItem("scylax-profile", key); } catch (e) { /* not remembered */ }
  }

  function enter(page) {
    page.classList.add("is-seen");
    if (still()) return;
    page.querySelectorAll(".pf-stats dd").forEach(countUp);
  }
  function countUp(el) {
    const text = el.textContent.trim(), m = text.match(/^([\d.]+)(.*)$/);
    if (!m) return;
    const target = parseFloat(m[1]), dec = (m[1].split(".")[1] || "").length;
    if (!target) return;
    const t0 = performance.now();
    (function step(now) {
      const p = Math.min(1, (now - t0) / 700), e = 1 - Math.pow(1 - p, 3);
      el.textContent = p < 1 ? (target * e).toFixed(dec) + m[2] : text;
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  }

  /* ---------- Moving ---------- */
  function go(key, smooth = true) {
    const page = feed.querySelector(`.pf-page[data-key="${CSS.escape(key)}"]`);
    if (!page) return;
    // Snapping is paused for a jump: with "stop at every page" on, a smooth scroll past several
    // pages would halt at the first one.
    feed.classList.add("is-jumping");
    const done = () => { feed.classList.remove("is-jumping"); feed.removeEventListener("scrollend", done); };
    feed.addEventListener("scrollend", done);
    setTimeout(done, 1200);
    feed.scrollTo({ top: page.offsetTop, behavior: smooth && !still() ? "smooth" : "auto" });   // the feed is the offset parent
  }
  function step(d) {
    const list = crew(), i = list.findIndex((c) => c.key === active);
    const next = list[Math.max(0, Math.min(list.length - 1, i + d))];
    if (next) go(next.key);
  }
  [rail, feed].forEach((el) => el.addEventListener("click", (e) => { const b = e.target.closest("[data-pf-go]"); if (b) go(b.dataset.pfGo); }));
  const open = () => { const s = feed.closest(".pf"); return s && !s.hidden && calm() && s.offsetParent; };
  document.addEventListener("keydown", (e) => {
    if (!open() || e.altKey || e.metaKey || e.ctrlKey) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || (t.closest && t.closest('[role="tablist"], dialog')))) return;
    const d = { ArrowDown: 1, ArrowRight: 1, j: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, k: -1, PageUp: -1 }[e.key];
    if (d) { e.preventDefault(); step(d); }
    if (e.key === "Home") { e.preventDefault(); go(crew()[0]?.key); }
    if (e.key === "End") { e.preventDefault(); go(crew()[crew().length - 1]?.key); }
  });

  /* Actions that need more than the shared Chat / Setup hooks. */
  document.addEventListener("click", (e) => {
    const w = e.target.closest && e.target.closest("[data-pf-work]");
    if (w) {
      const key = w.dataset.pfWork;
      if (window.showView) window.showView("work");
      setTimeout(() => { const chip = document.querySelector(`.wk-chip[data-filter="${CSS.escape(key)}"]`); if (chip && chip.getAttribute("aria-pressed") !== "true") chip.click(); }, 60);
      return;
    }
    const t = e.target.closest && e.target.closest("[data-pf-task]");
    if (t) {
      if (window.showView) window.showView("work");
      setTimeout(() => { const card = document.querySelector(`#work-columns [data-task-id="${CSS.escape(t.dataset.pfTask)}"]`); if (card) card.click(); }, 120);
    }
  });

  /* ---------- Size the feed to the window ---------- */
  function fit() {
    const section = feed.closest(".pf");
    if (!section || section.hidden) return;
    const stage = document.querySelector(".stage");
    const top = section.getBoundingClientRect().top + (stage ? stage.scrollTop : 0);
    section.style.setProperty("--pf-top", Math.round(top) + "px");
  }
  window.addEventListener("resize", fit);

  /* ---------- Lifecycle ---------- */
  function sync() {
    if (!calm()) return;
    const list = crew();
    const k = list.map((c) => c.key).join("|");
    if (!list.length) return;
    if (k !== keys) {
      keys = k; seen.clear(); active = null; build();
      let start = null; try { start = localStorage.getItem("scylax-profile"); } catch (e) { /* first visit */ }
      update();
      requestAnimationFrame(() => { fit(); go(list.some((c) => c.key === start) ? start : list[0].key, false); });
    } else update();
    loadWork();
  }
  window.addEventListener("scylax:state", sync);
  document.addEventListener("scylax:view", () => requestAnimationFrame(() => { fit(); sync(); }));
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest('[data-subnav="agents"] [data-sub="profiles"]')) requestAnimationFrame(() => { fit(); sync(); }); });
  sync();
  window.ScylaxProfiles = { go, step, state: () => ({ active, pages: feed.children.length }) };
})();
