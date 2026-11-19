/* App shell: the left sidebar's extra controls and the ⌘K command palette.

   The sidebar is the existing header restyled by shell.css at desktop widths, so the nav
   buttons, their handlers and the phone drawer stay exactly as they were. This file adds:
     - an Approvals entry with the live review count (it opens the same dialog as Home's
       Reviews button),
     - a search button and ⌘K / Ctrl+K palette that runs any [data-nav] destination or a
       handful of actions, by keyboard. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  /* ---------- Approvals entry ---------- */
  var nav = $("nav-approvals"), navCount = $("nav-approvals-count");
  var homeCount = $("home-review-count"), homeButton = $("home-review-button");
  function syncCount() {
    if (!navCount || !homeCount) return;
    var n = parseInt(homeCount.textContent, 10) || 0;
    navCount.textContent = n ? String(n) : "";
    navCount.hidden = !n;
    if (nav) nav.setAttribute("aria-label", n ? "Approvals, " + n + " waiting" : "Approvals");
  }
  if (homeCount) {
    new MutationObserver(syncCount).observe(homeCount, { childList: true, characterData: true, subtree: true, attributes: true });
    syncCount();
  }
  if (nav && homeButton) nav.addEventListener("click", function () { homeButton.click(); });

  /* ---------- Sub-pages ----------
     A long page is split into groups of sections. <nav data-subnav="page"> holds the tabs and
     every [data-sub-panel] in the same view belongs to one of them. The choice is remembered. */
  function pickSub(navEl, name, focus) {
    var view = navEl.closest(".view") || document, found = false;
    navEl.querySelectorAll("[data-sub]").forEach(function (b) { if (b.getAttribute("data-sub") === name) found = true; });
    if (!found) name = navEl.querySelector("[data-sub]").getAttribute("data-sub");
    navEl.querySelectorAll("[data-sub]").forEach(function (b) {
      var on = b.getAttribute("data-sub") === name;
      b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    // A page marked data-subnav-calm shows everything at once under the Immersive backdrop.
    var all = navEl.hasAttribute("data-subnav-calm") && document.documentElement.classList.contains("immersive");
    navEl.hidden = all;
    view.querySelectorAll("[data-sub-panel]").forEach(function (p) { p.hidden = !all && p.getAttribute("data-sub-panel") !== name; });
    try { localStorage.setItem("scylax-sub-" + navEl.getAttribute("data-subnav"), name); } catch (e) {}
    // Canvases and charts in a panel that was hidden need to measure themselves again.
    requestAnimationFrame(function () { window.dispatchEvent(new Event("resize")); });
  }
  document.querySelectorAll("[data-subnav]").forEach(function (navEl) {
    var saved = null;
    try { saved = localStorage.getItem("scylax-sub-" + navEl.getAttribute("data-subnav")); } catch (e) {}
    // Agents opens on Office (11 Nov 2026): a choice remembered before that change is dropped once.
    if (navEl.getAttribute("data-subnav") === "agents") {
      try { if (localStorage.getItem("scylax-sub-agents-v") !== "2") { saved = null; localStorage.setItem("scylax-sub-agents-v", "2"); } } catch (e) {}
    }
    pickSub(navEl, saved || "");
    document.addEventListener("scylax:theme", function () {
      var cur = navEl.querySelector('[aria-selected="true"]');
      pickSub(navEl, cur ? cur.getAttribute("data-sub") : "");
    });
    navEl.addEventListener("click", function (e) {
      var b = e.target.closest("[data-sub]");
      if (b) pickSub(navEl, b.getAttribute("data-sub"));
    });
    navEl.addEventListener("keydown", function (e) {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      var tabs = Array.prototype.slice.call(navEl.querySelectorAll("[data-sub]"));
      var i = tabs.findIndex(function (b) { return b.getAttribute("aria-selected") === "true"; });
      var next = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      e.preventDefault(); pickSub(navEl, next.getAttribute("data-sub"), true);
    });
  });
  window.ScylaxSubnav = { pick: function (page, name) { var n = document.querySelector('[data-subnav="' + page + '"]'); if (n) pickSub(n, name); } };

  /* ---------- Command palette ---------- */
  var dlg = $("cmdk"), input = $("cmdk-input"), list = $("cmdk-list");
  if (!dlg || !input || !list) return;
  var items = [], shown = [], active = 0;

  function label(el) { return (el.textContent || "").replace(/[⌄›]/g, "").replace(/\s+/g, " ").trim(); }
  function collect() {
    var seen = {};
    items = [];
    document.querySelectorAll(".topbar [data-nav]").forEach(function (el) {
      var key = el.getAttribute("data-nav"), name = label(el);
      if (!name || seen[key]) return;
      seen[key] = 1;
      items.push({ name: name, hint: "Go to", run: function () { el.click(); } });
    });
    items.push({ name: "Approvals", hint: "Open", run: function () { if (homeButton) homeButton.click(); } });
    document.querySelectorAll("[data-subnav]").forEach(function (navEl) {
      var page = navEl.getAttribute("data-subnav"), tab = document.querySelector('.topbar [data-nav="' + page + '"]');
      navEl.querySelectorAll("[data-sub]").forEach(function (b) {
        items.push({ name: (tab ? label(tab) : page) + " · " + label(b), hint: "Go to", run: function () { if (tab) tab.click(); pickSub(navEl, b.getAttribute("data-sub")); } });
      });
    });
    var chat = document.querySelector("[data-conversation-toggle], #conversation-shell [data-conversation-open]");
    if (chat) items.push({ name: "Ask assistant", hint: "Open", run: function () { chat.click(); } });
    var talk = document.querySelector("[data-conversation-voice]");
    if (talk) items.push({ name: "Talk to assistant", hint: "Voice", run: function () { talk.click(); } });
    items.push({ name: "Appearance", hint: "Settings", run: function () {
      var s = document.querySelector('.topbar [data-nav="settings"]'); if (s) s.click();
      var a = document.querySelector('.set-rail-item[data-set="appearance"]'); if (a) a.click();
    } });
  }
  function score(name, q) {
    if (!q) return 1;
    var n = name.toLowerCase();
    if (n.indexOf(q) === 0) return 3;
    if (n.indexOf(q) > 0) return 2;
    var i = 0;                                   // letters in order, e.g. "kb" finds "Knowledge base"
    for (var c = 0; c < n.length && i < q.length; c++) if (n[c] === q[i]) i++;
    return i === q.length ? 1 : 0;
  }
  function render() {
    var q = input.value.trim().toLowerCase();
    shown = items.map(function (it) { return { it: it, s: score(it.name, q) }; })
      .filter(function (x) { return x.s > 0; })
      .sort(function (a, b) { return b.s - a.s; })
      .map(function (x) { return x.it; });
    active = Math.min(active, Math.max(0, shown.length - 1));
    list.innerHTML = "";
    if (!shown.length) {
      var empty = document.createElement("li");
      empty.className = "cmdk-empty";
      empty.textContent = "No matches";
      list.appendChild(empty);
      input.removeAttribute("aria-activedescendant");
      return;
    }
    shown.forEach(function (it, i) {
      var li = document.createElement("li");
      li.id = "cmdk-opt-" + i;
      li.setAttribute("role", "option");
      li.setAttribute("aria-selected", String(i === active));
      li.className = "cmdk-item";
      var n = document.createElement("span"); n.textContent = it.name;
      var h = document.createElement("small"); h.textContent = it.hint;
      li.appendChild(n); li.appendChild(h);
      li.addEventListener("mousemove", function () { if (active !== i) { active = i; mark(); } });
      li.addEventListener("click", function () { run(i); });
      list.appendChild(li);
    });
    mark();
  }
  function mark() {
    list.querySelectorAll(".cmdk-item").forEach(function (li, i) { li.setAttribute("aria-selected", String(i === active)); });
    input.setAttribute("aria-activedescendant", "cmdk-opt-" + active);
    var el = $("cmdk-opt-" + active);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
  }
  function open() {
    if (dlg.open) return;
    collect();
    input.value = "";
    active = 0;
    render();
    dlg.showModal();
    input.focus();
  }
  function close() { if (dlg.open) dlg.close(); }
  function run(i) {
    var it = shown[i];
    close();
    if (it) it.run();
  }

  input.addEventListener("input", function () { active = 0; render(); });
  input.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); if (shown.length) { active = (active + 1) % shown.length; mark(); } }
    else if (e.key === "ArrowUp") { e.preventDefault(); if (shown.length) { active = (active - 1 + shown.length) % shown.length; mark(); } }
    else if (e.key === "Enter") { e.preventDefault(); run(active); }
  });
  dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); });
  document.addEventListener("keydown", function (e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === "k" || e.key === "K")) {
      e.preventDefault();
      if (dlg.open) close(); else open();
    }
  });
  var trigger = $("nav-search");
  if (trigger) trigger.addEventListener("click", open);
  window.ScylaxCommandPalette = { open: open, close: close };
})();

/* ---------- Webnisa layout: HeyGen-style icon rail + section panel ----------
   With a "wn-" theme at desktop widths (shell.css), the sidebar becomes a narrow icon rail and
   this panel sits beside it, listing the current section's sub-pages: Home and Agents tabs, the
   Settings sections (plus Admin and Help), or the Tools. Every entry clicks the real control, so
   routing and state stay where they were; the panel only mirrors them. */
(function () {
  "use strict";
  var topbar = document.querySelector(".topbar");
  if (!topbar) return;
  var TOOLS = ["agent-setup", "jobsmgr", "spatial", "terminal"];
  var BLURB = {
    chat: "Talk to any agent, one to one or as a team.",
    work: "Everything your crew is doing, on one board.",
    schedule: "Jobs that run on their own, on a schedule.",
    library: "Documents and files your agents keep.",
    knowledge: "What your crew knows, and where it came from.",
  };
  var KEY = "scylax-wn-panel";
  var override = null;   // "tools" while the Tools rail item is showing its list

  var panel = document.createElement("aside");
  panel.id = "wn-panel";
  panel.className = "wn-panel";
  panel.setAttribute("aria-label", "Section navigation");
  topbar.insertAdjacentElement("afterend", panel);

  var opener = document.createElement("button");
  opener.type = "button";
  opener.className = "wn-panel-open";
  opener.title = "Show the section panel";
  opener.setAttribute("aria-label", "Show the section panel");
  opener.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg>';
  var brand = topbar.querySelector(".brand");
  if (brand) brand.insertAdjacentElement("afterend", opener);

  function setClosed(closed) {
    document.documentElement.classList.toggle("wn-panel-closed", closed);
    try { localStorage.setItem(KEY, closed ? "closed" : "open"); } catch (e) {}
    window.dispatchEvent(new Event("resize"));
  }
  try { if (localStorage.getItem(KEY) === "closed") document.documentElement.classList.add("wn-panel-closed"); } catch (e) {}
  opener.addEventListener("click", function () { setClosed(false); });

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function label(el) { return (el.textContent || "").replace(/[⌄›]/g, "").replace(/\s+/g, " ").trim(); }
  function current() {
    var a = topbar.querySelector(".nav-tools-item.active[data-nav], .nav-tab.active[data-nav]");
    return a ? a.getAttribute("data-nav") : "home";
  }
  function section(nav) {
    if (override) return override;
    if (TOOLS.indexOf(nav) >= 0) return "tools";
    if (nav === "admin" || nav === "docs") return "settings";
    return nav;
  }

  var actions = [];   // index -> function, for the delegated click below
  function item(text, on, run, note) {
    actions.push(run);
    return '<button type="button" class="wn-panel-item' + (on ? " on" : "") + '"' + (on ? ' aria-current="page"' : "") +
      ' data-wn-act="' + (actions.length - 1) + '"><span>' + esc(text) + "</span>" + (note ? "<small>" + esc(note) + "</small>" : "") + "</button>";
  }

  var lastHtml = "";
  function render() {
    var nav = current(), sec = section(nav);
    var railBtn = sec === "tools" ? document.getElementById("nav-tools-toggle") : topbar.querySelector('.nav-tab[data-nav="' + sec + '"]');
    var title = railBtn ? label(railBtn) : "Home";
    actions = [];
    var body = "";
    var sub = document.querySelector('[data-subnav="' + sec + '"]');
    if (sub) {
      body += '<p class="wn-panel-label">Pages</p>';
      sub.querySelectorAll("[data-sub]").forEach(function (b) {
        body += item(label(b), b.getAttribute("aria-selected") === "true", function () { b.click(); });
      });
    } else if (sec === "settings") {
      body += '<p class="wn-panel-label">Settings</p>';
      document.querySelectorAll(".set-rail-item").forEach(function (b) {
        var name = b.querySelector(".set-rail-top"), note = b.querySelector(".set-rail-note");
        body += item(name ? label(name).replace(/^[^A-Za-z]+/, "") : label(b), nav === "settings" && b.classList.contains("on"), function () {
          if (current() !== "settings") { var s = topbar.querySelector('.nav-tab[data-nav="settings"]'); if (s) s.click(); }
          b.click();
        }, note ? label(note) : "");
      });
      body += '<p class="wn-panel-label">More</p>';
      topbar.querySelectorAll("#nav-settings-menu [data-nav]").forEach(function (b) {
        body += item(label(b), nav === b.getAttribute("data-nav"), function () { b.click(); });
      });
    } else if (sec === "tools") {
      body += '<p class="wn-panel-label">Tools</p>';
      topbar.querySelectorAll("#nav-tools-menu [data-nav]").forEach(function (b) {
        body += item(label(b), nav === b.getAttribute("data-nav"), function () { override = null; b.click(); });
      });
    } else if (BLURB[sec]) {
      body += '<p class="wn-panel-blurb">' + esc(BLURB[sec]) + "</p>";
    }
    var html = '<div class="wn-panel-head"><h2>' + esc(title) + '</h2><button type="button" class="wn-panel-close" title="Hide the section panel" aria-label="Hide the section panel">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/></svg></button></div>' +
      '<button type="button" class="wn-panel-search"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>Search or jump to…<kbd>⌘K</kbd></button>' +
      '<nav class="wn-panel-nav">' + body + "</nav>";
    if (html !== lastHtml) { panel.innerHTML = html; lastHtml = html; }
    document.documentElement.dataset.wnSection = sec;
  }

  panel.addEventListener("click", function (e) {
    if (e.target.closest(".wn-panel-close")) { setClosed(true); return; }
    if (e.target.closest(".wn-panel-search")) { if (window.ScylaxCommandPalette) window.ScylaxCommandPalette.open(); return; }
    var b = e.target.closest("[data-wn-act]");
    if (b && actions[+b.getAttribute("data-wn-act")]) actions[+b.getAttribute("data-wn-act")]();
  });

  // In the rail, Tools shows its list in the panel instead of opening a dropdown.
  var toolsToggle = document.getElementById("nav-tools-toggle");
  function railMode() {
    return matchMedia("(min-width: 1100px)").matches && (document.documentElement.dataset.themePreset || "").indexOf("wn-") === 0 &&
      !document.querySelector('.view[data-view="spatial"]:not([hidden])');
  }
  if (toolsToggle) toolsToggle.addEventListener("click", function (e) {
    if (!railMode()) return;
    e.preventDefault(); e.stopImmediatePropagation();
    override = "tools"; setClosed(false); render();
  }, true);
  topbar.addEventListener("click", function (e) {
    if (e.target.closest(".nav-tab[data-nav], .nav-tools-item[data-nav]")) override = null;
  }, true);

  var pending = false;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; render(); }); }
  var watch = { attributes: true, subtree: true, attributeFilter: ["class", "aria-selected"] };
  new MutationObserver(schedule).observe(topbar, watch);
  document.querySelectorAll("[data-subnav], .set-rail").forEach(function (el) { new MutationObserver(schedule).observe(el, watch); });
  document.addEventListener("scylax:theme", schedule);
  render();
})();
