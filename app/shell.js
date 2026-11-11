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
