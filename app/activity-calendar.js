/* Activity views on Agents > Activity: Year (a contribution calendar, like GitHub's), Month and
   Week (one row per agent, one column per day), and By hour (the hour-of-day grid script.js draws).

   Data: GET /api/activity/history gives each agent's events as sparse UTC hours
   ([[epoch_hour, count], ...]) for the last 53 weeks. Days are built here in the viewer's own
   time zone, so a day ends at local midnight. Nothing is invented: an empty cell is a day with
   no logged events. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const body = $("act-body"), hoursBox = $("act-hours"), pick = $("act-agent"), sub = $("act-sub"), meta = $("heat-meta");
  const tabs = document.querySelector(".act-views");
  if (!body || !tabs) return;

  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const DAY = 86400000;
  const KEY_VIEW = "scylax-activity-view", KEY_AGENT = "scylax-activity-agent";
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* the choice just is not remembered */ } },
  };

  // Opens on By hour (11 Nov 2026); a view remembered before that change is dropped once.
  if (store.get(KEY_VIEW + "-v") !== "2") { store.set(KEY_VIEW, "hours"); store.set(KEY_VIEW + "-v", "2"); }
  let view = ["year", "month", "week", "hours"].includes(store.get(KEY_VIEW)) ? store.get(KEY_VIEW) : "hours";
  let agent = store.get(KEY_AGENT) || "";
  let data = null, loading = null, loadedAt = 0, failed = "";

  /* Local calendar day for a timestamp, as a sortable key and a Date at local midnight. */
  const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d; };
  const keyOf = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  const plural = (n, w) => `${n.toLocaleString()} ${w}${n === 1 ? "" : "s"}`;

  /* key -> { dayKey: count } in local days. */
  function byDay() {
    const out = {};
    (data?.agents || []).forEach((a) => {
      const days = (out[a.key] = {});
      a.hours.forEach(([h, c]) => { const k = keyOf(new Date(h * 3600000)); days[k] = (days[k] || 0) + c; });
    });
    return out;
  }
  const agentsShown = () => (data?.agents || []).filter((a) => !agent || a.key === agent);

  /* Four steps of the accent, by square root so one event still shows against a busy day. */
  const level = (c, max) => (!c ? 0 : Math.max(1, Math.min(4, Math.ceil(4 * Math.sqrt(c / Math.max(1, max))))));
  const legend = () => `<div class="act-legend" aria-hidden="true"><span>Less</span>${[0, 1, 2, 3, 4].map((l) => `<i class="act-c act-l${l}"></i>`).join("")}<span>More</span></div>`;

  function streaks(counts, first, last) {
    let longest = 0, run = 0, current = 0;
    for (let d = new Date(first); d <= last; d = addDays(d, 1)) {
      if (counts[keyOf(d)]) { run += 1; longest = Math.max(longest, run); } else run = 0;
    }
    for (let d = new Date(last); d >= first && counts[keyOf(d)]; d = addDays(d, -1)) current += 1;
    return { longest, current };
  }

  function renderYear(days) {
    const today = dayStart(Date.now());
    // 53 columns ending with the current week; weeks start on Monday.
    const lastCol = addDays(today, (7 - ((today.getDay() + 6) % 7)) - 1);
    const first = addDays(lastCol, -53 * 7 + 1);
    const counts = {};
    agentsShown().forEach((a) => Object.entries(days[a.key] || {}).forEach(([k, c]) => { counts[k] = (counts[k] || 0) + c; }));
    let total = 0, max = 0, best = null;
    for (let d = new Date(first); d <= today; d = addDays(d, 1)) {
      const c = counts[keyOf(d)] || 0; total += c;
      if (c > max) { max = c; best = new Date(d); }
    }
    const cols = [];
    const months = [];
    for (let w = 0; w < 53; w += 1) {
      const start = addDays(first, w * 7);
      const cells = [];
      for (let i = 0; i < 7; i += 1) {
        const d = addDays(start, i);
        if (d > today) { cells.push('<i class="act-c act-future"></i>'); continue; }
        const c = counts[keyOf(d)] || 0;
        cells.push(`<i class="act-c act-l${level(c, max)}" title="${esc((c ? plural(c, "event") : "No events") + " on " + fmtDay(d))}"></i>`);
      }
      // A month label sits over the first column that contains the 1st, or the first column.
      const firstOfMonth = [...Array(7).keys()].map((i) => addDays(start, i)).find((d) => d.getDate() === 1);
      months.push(firstOfMonth && w < 52 ? firstOfMonth.toLocaleDateString(undefined, { month: "short" }) : "");
      cols.push(`<div class="act-week">${cells.join("")}</div>`);
    }
    const s = streaks(counts, first, today);
    const who = agent ? (data.agents.find((a) => a.key === agent) || {}).name : "the team";
    if (sub) sub.textContent = `${plural(total, "event")} by ${who} in the last year · local time`;
    body.innerHTML = `
      <div class="act-year" role="img" aria-label="${esc(`${plural(total, "event")} by ${who} in the last year`)}">
        <div class="act-scroll">
          <div class="act-grid">
            <div class="act-months">${months.map((m) => `<span>${esc(m)}</span>`).join("")}</div>
            <div class="act-days" aria-hidden="true"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span></span></div>
            <div class="act-weeks">${cols.join("")}</div>
          </div>
        </div>
        <div class="act-foot">
          <dl class="act-stats">
            <div><dt>Total</dt><dd>${total.toLocaleString()}</dd></div>
            <div><dt>Busiest day</dt><dd>${best ? esc(fmtDay(best)) + ` <small>${plural(max, "event")}</small>` : "—"}</dd></div>
            <div><dt>Current streak</dt><dd>${plural(s.current, "day")}</dd></div>
            <div><dt>Longest streak</dt><dd>${plural(s.longest, "day")}</dd></div>
          </dl>
          ${legend()}
        </div>
      </div>`;
    const scroller = body.querySelector(".act-scroll");
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;   // the most recent weeks in view
  }

  /* Month and Week: one row per agent, one column per local day, oldest on the left. */
  function renderRange(days, n) {
    const today = dayStart(Date.now());
    const range = [...Array(n).keys()].map((i) => addDays(today, i - n + 1));
    const rows = agentsShown();
    let max = 0, total = 0;
    rows.forEach((a) => range.forEach((d) => { const c = (days[a.key] || {})[keyOf(d)] || 0; max = Math.max(max, c); total += c; }));
    const wide = n <= 7;
    // Month: a label on each Monday, with the month name on the first one and where the month turns.
    let lastMonth = -1;
    const head = range.map((d) => {
      let label = "";
      if (wide) label = d.toLocaleDateString(undefined, { weekday: "short" }) + "<br>" + d.getDate();
      else if (d.getDay() === 1) {
        label = d.getMonth() !== lastMonth ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : String(d.getDate());
        lastMonth = d.getMonth();
      }
      return `<span class="${d.getDay() % 6 === 0 ? "is-weekend" : ""}">${label}</span>`;
    }).join("");
    const body_rows = rows.map((a) => {
      const sum = range.reduce((s, d) => s + ((days[a.key] || {})[keyOf(d)] || 0), 0);
      return `<div class="act-row"><span class="act-name">${esc(a.name)}</span>${range.map((d) => {
        const c = (days[a.key] || {})[keyOf(d)] || 0;
        return `<i class="act-c act-l${level(c, max)}" title="${esc(a.name + " · " + (c ? plural(c, "event") : "no events") + " · " + fmtDay(d))}">${wide && c ? c : ""}</i>`;
      }).join("")}<span class="act-total${sum ? " on" : ""}">${sum}</span></div>`;
    }).join("");
    if (sub) sub.textContent = `${plural(total, "event")} in the last ${n === 7 ? "week" : n + " days"} · local time`;
    body.innerHTML = `
      <div class="act-range${wide ? " is-week" : ""}" style="--n:${n}">
        <div class="act-scroll"><div class="act-table">
          <div class="act-row act-head"><span></span>${head}<span class="act-total">Total</span></div>
          ${body_rows || '<p class="act-empty">No agents to show.</p>'}
        </div></div>
        <div class="act-foot">${legend()}</div>
      </div>`;
    const scroller = body.querySelector(".act-scroll");
    if (scroller) scroller.scrollLeft = scroller.scrollWidth;   // today in view on a narrow screen
  }

  function render() {
    tabs.querySelectorAll("[data-act-view]").forEach((b) => {
      const on = b.dataset.actView === view;
      b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1;
    });
    const hours = view === "hours";
    body.hidden = hours;
    if (hoursBox) hoursBox.hidden = !hours;
    if (meta) meta.hidden = !hours;
    if (pick) pick.closest(".act-who").hidden = hours;
    if (hours) { if (sub) sub.textContent = "Who is busy when · last 7 days · local time"; return; }
    if (failed) { body.innerHTML = `<p class="act-empty">${esc(failed)}</p>`; return; }
    if (!data) { body.innerHTML = '<p class="act-empty">Loading activity…</p>'; return; }
    const days = byDay();
    if (view === "year") renderYear(days);
    else renderRange(days, view === "month" ? 30 : 7);
  }

  function fillAgents() {
    if (!pick || !data) return;
    const want = '<option value="">Everyone</option>' + data.agents.map((a) => `<option value="${esc(a.key)}">${esc(a.name)}</option>`).join("");
    if (pick.innerHTML !== want) pick.innerHTML = want;
    if (agent && !data.agents.some((a) => a.key === agent)) agent = "";
    pick.value = agent;
  }

  function load(force) {
    if (loading || (!force && data && Date.now() - loadedAt < 5 * 60000)) return loading;
    loading = fetch("/api/activity/history", { cache: "no-store" })
      .then((r) => r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)))
      .then((json) => { data = json; loadedAt = Date.now(); failed = json.available === false ? "The activity log could not be read." : ""; fillAgents(); })
      .catch(() => { if (!data) failed = "Activity history is unavailable right now."; })
      .finally(() => { loading = null; render(); });
    return loading;
  }

  tabs.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act-view]");
    if (!b) return;
    view = b.dataset.actView; store.set(KEY_VIEW, view); render();
  });
  tabs.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const all = [...tabs.querySelectorAll("[data-act-view]")];
    const i = all.findIndex((b) => b.dataset.actView === view);
    view = all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length].dataset.actView;
    store.set(KEY_VIEW, view); e.preventDefault(); render();
    tabs.querySelector(`[data-act-view="${view}"]`).focus();
  });
  if (pick) pick.addEventListener("change", () => { agent = pick.value; store.set(KEY_AGENT, agent); render(); });

  // Load when the panel is first on screen, then at most every five minutes while it is viewed.
  const panel = body.closest("section") || body;
  new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) load(); }).observe(panel);
  // A day boundary passes at midnight; redraw so "today" moves on.
  setInterval(() => { if (data && !panel.hidden) render(); }, 10 * 60000);
  render();
  window.ScylaxActivity = { load, render, state: () => ({ view, agent, loaded: !!data }) };
})();
