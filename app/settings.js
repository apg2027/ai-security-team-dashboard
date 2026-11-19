/* Settings view: the section rail, Appearance (this device only), Workspace details and reset.
   Agent models, Voice, Integrations and Motion are rendered by script.js into the same ids they
   always used; this file only decides which section is on screen.

   Appearance is stored in localStorage under "scylax-appearance" as the RESOLVED values
   ({accent, hud, glow, amber, size}), so the inline pre-paint script in index.html can apply
   them before first paint without carrying its own copy of the palette table. */
(function () {
  "use strict";

  var KEY = "scylax-appearance";
  var SECTION_KEY = "scylax-settings-section";

  var ACCENTS = [
    { id: "cyan",    label: "Cyan and gold",   hud: "#72D7FF", glow: "#A6ECFF", amber: "#D5B37B" },
    { id: "emerald", label: "Emerald",         hud: "#5EE3B2", glow: "#A8F5D8", amber: "#C9C27A" },
    { id: "violet",  label: "Violet",          hud: "#A99BFF", glow: "#D2CBFF", amber: "#E0B4D8" },
    { id: "rose",    label: "Rose",            hud: "#FF8FB1", glow: "#FFC6D7", amber: "#E8B27D" },
    { id: "ember",   label: "Ember",           hud: "#FFB36B", glow: "#FFD8AE", amber: "#F0C987" },
  ];
  /* Scylax Enterprise (dark and light) is the default: neutral surfaces and one blue accent.
     --hud-amber carries the same blue so the old cyan-plus-gold pairing collapses to one accent. */
  var THEMES = [
    /* Webnisa family (from website-automation): charcoal-style grounds, one orange accent, Geist type.
       webnisa.css adds the rest of the look for any preset whose id starts with "wn-". */
    { id:"wn-original", label:"Original", note:"Charcoal · original palette", hud:"#FF4F2E", glow:"#FF7A5C", amber:"#FF4F2E", bg:"#0F1012", fg:"#F1F1EE", dim:"#9A9CA1", mode:"dark" },
    { id:"wn-midnight", label:"Midnight", note:"Deep navy · cool silver", hud:"#FF4F2E", glow:"#FF7A5C", amber:"#FF4F2E", bg:"#0C121C", fg:"#E9F0F8", dim:"#9BAFC5", mode:"dark" },
    { id:"wn-aurora", label:"Aurora Glass", note:"Frosted navy · blue & violet", hud:"#FF4F2E", glow:"#FF7A5C", amber:"#FF4F2E", bg:"#0B1426", fg:"#F4F8FF", dim:"#BDCBE0", mode:"dark" },
    { id:"wn-clear", label:"Clear Glass", note:"Transparent · light through glass", hud:"#FF4F2E", glow:"#FF7A5C", amber:"#FF4F2E", bg:"#11151D", fg:"#F8F9FC", dim:"#D0D2DC", mode:"dark" },
    { id:"wn-nexora", label:"NEXORA", note:"Warm cream · orange", hud:"#E5431F", glow:"#FF6A45", amber:"#E5431F", bg:"#F1EBE1", fg:"#221E1B", dim:"#6A625A", mode:"light" },
    { id:"scylax-enterprise", label:"Scylax Dark", note:"Neutral · one blue accent", hud:"#5C9DFF", glow:"#8DB8FF", amber:"#5C9DFF", bg:"#0B0D12", fg:"#E8EBF1", dim:"#A7B0BF", mode:"dark" },
    { id:"scylax-enterprise-light", label:"Scylax Light", note:"White · slate · one blue accent", hud:"#1E5FD0", glow:"#3B78E0", amber:"#1E5FD0", bg:"#F6F7F9", fg:"#101828", dim:"#475467", mode:"light" },
    { id:"scylax-midnight", label:"Scylax Midnight", note:"Navy · cyan · warm gold", hud:"#72D7FF", glow:"#A6ECFF", amber:"#D5B37B", bg:"#090C14", fg:"#FFFFFF", dim:"#9EB4C9", mode:"dark" },
    { id:"tokyo-night-moon", label:"Tokyo Night Moon", note:"Indigo · blue · violet", hud:"#82AAFF", glow:"#C099FF", amber:"#FFC777", bg:"#222436", fg:"#C8D3F5", dim:"#A9B8E8", mode:"dark" },
    { id:"catppuccin-mocha", label:"Catppuccin Mocha", note:"Mocha · teal · mauve", hud:"#89DCEB", glow:"#CBA6F7", amber:"#F9E2AF", bg:"#1E1E2E", fg:"#CDD6F4", dim:"#A6ADC8", mode:"dark" },
    { id:"scylax-porcelain", label:"Scylax Porcelain", note:"Cool white · slate · blue", hud:"#386B91", glow:"#5A83A4", amber:"#A66B35", bg:"#EEF3F7", fg:"#203247", dim:"#52677D", mode:"light" },
    { id:"ember", label:"Ember", note:"Warm cream · vivid orange · charcoal", hud:"#FF4A0B", glow:"#FF7540", amber:"#C8864A", bg:"#F1EDE4", fg:"#171512", dim:"#625B52", mode:"light" },
    { id:"ember-dark", label:"Ember Dark", note:"Near black · vivid orange · cream", hud:"#FF4A0B", glow:"#FF7540", amber:"#E0A06D", bg:"#100F0D", fg:"#F1EDE4", dim:"#B7AEA2", mode:"dark" }
  ];
  var SIZES = [90, 100, 110, 120];
  var DEFAULT = { accent: "cyan", size: 100, mode: "dark", theme:"wn-original", immersive: false };
  /* Version 3 moved the default to the webnisa Original theme. A device still on an old default
     (Scylax Dark or Scylax Midnight) is moved once; anyone who picks one again after that keeps it. */
  var APPEARANCE_VERSION = 3;
  var OLD_DEFAULTS = ["scylax-enterprise", "scylax-midnight"];
  var MODES = [{ id: "dark", label: "Dark" }, { id: "light", label: "Light" }, { id: "system", label: "System" }];

  function $(id) { return document.getElementById(id); }

  function load() {
    try {
      var a = JSON.parse(localStorage.getItem(KEY) || "{}");
      if (a.v !== APPEARANCE_VERSION && (!a.theme || OLD_DEFAULTS.indexOf(a.theme) >= 0)) { a.theme = DEFAULT.theme; a.mode = "dark"; }
      return { immersive: a.immersive === true, accent: a.accent || DEFAULT.accent, size: SIZES.indexOf(a.size) >= 0 ? a.size : DEFAULT.size,
        mode: MODES.some(function (m) { return m.id === a.mode; }) ? a.mode : DEFAULT.mode,
        theme: THEMES.some(function (t) { return t.id === a.theme; }) ? a.theme : DEFAULT.theme };
    } catch (e) { return { immersive: false, accent: DEFAULT.accent, size: DEFAULT.size, mode: DEFAULT.mode, theme: DEFAULT.theme }; }
  }

  function accentOf(id) {
    for (var i = 0; i < ACCENTS.length; i++) if (ACCENTS[i].id === id) return ACCENTS[i];
    return ACCENTS[0];
  }

  function apply(a) {
    var root = document.documentElement.style;
    document.documentElement.dataset.mode = a.mode;
    document.documentElement.dataset.resolvedMode = a.mode === "system" && window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : a.mode === "light" ? "light" : "dark";
    var t = THEMES.filter(function (item) { return item.id === a.theme; })[0] || THEMES[0];
    document.documentElement.dataset.themePreset = t.id;
    var wasImmersive = document.documentElement.classList.contains("immersive");
    document.documentElement.classList.toggle("immersive", a.immersive === true);
    if (wasImmersive !== (a.immersive === true)) window.dispatchEvent(new Event("motionchange"));   // restart or stop the backdrop loops
    root.setProperty("--hud", t.hud); root.setProperty("--hud-glow", t.glow);
    root.setProperty("--hud-amber", t.amber); root.setProperty("--hud-dim", t.dim);
    root.setProperty("--background", t.bg); root.setProperty("--foreground", t.fg);
    root.setProperty("--text-zoom", String(a.size / 100));
  }

  window.matchMedia("(prefers-color-scheme: light)").addEventListener("change", function () {
    var a = load();
    if (a.mode === "system") { apply(a); document.dispatchEvent(new Event("scylax:theme")); }
  });

  function save(a, themeChanged) {
    var t = THEMES.filter(function (item) { return item.id === a.theme; })[0] || THEMES[0];
    try {
      localStorage.setItem(KEY, JSON.stringify({ v: APPEARANCE_VERSION, accent: a.accent, size: a.size, mode: a.mode, theme:t.id, immersive: a.immersive === true }));
    } catch (e) { /* private mode: still applied for this visit */ }
    apply(a);
    if (themeChanged) document.dispatchEvent(new Event("scylax:theme"));
    flash("Saved on this device");
  }

  var flashTimer = null;
  function flash(text) {
    var el = $("set-saved");
    if (!el) return;
    el.textContent = text;
    el.classList.add("on");
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { el.classList.remove("on"); }, 1800);
  }

  /* ---------- Crew archive: live workspace data and recoverable profile actions ---------- */
  var archiveState = { agents: [], archived: [], selected: {}, pending: [], loading: false, busy: false, error: "", loaded: false };
  function archiveEsc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function renderCrewArchive() {
    var host = $("crew-archive-root");
    if (!host) return;
    var s = archiveState;
    if (s.loading) { host.innerHTML = '<p class="set-panel-sub">Loading crew…</p>'; return; }
    if (s.error && !s.loaded) {
      host.innerHTML = '<p class="crew-archive-error" role="alert">' + archiveEsc(s.error) +
        ' <button type="button" class="model-refresh" data-crew-archive-refresh>Retry</button></p>';
      return;
    }
    var count = Object.keys(s.selected).filter(function (key) { return s.selected[key]; }).length;
    var pendingNames = s.pending.map(function (key) {
      var agent = s.agents.find(function (item) { return item.key === key; });
      return agent ? agent.name : key;
    });
    var active = s.agents.length ? s.agents.map(function (agent) {
      var key = archiveEsc(agent.key);
      return '<div class="crew-archive-row">' +
        '<input type="checkbox" data-crew-select="' + key + '" aria-label="Select ' + archiveEsc(agent.name) + ' for archive" ' + (s.selected[agent.key] ? "checked" : "") + (s.busy ? " disabled" : "") + '>' +
        '<span class="crew-archive-agent"><strong>' + archiveEsc(agent.name) + '</strong><small>' + archiveEsc(agent.key) + '</small></span>' +
        '<button type="button" class="model-refresh set-danger" data-crew-archive-one="' + key + '" ' + (s.busy ? "disabled" : "") + '>Disable and archive</button>' +
        '</div>';
    }).join("") : '<p class="crew-archive-empty">There are no active agents to archive.</p>';
    var archived = s.archived.length ? s.archived.map(function (agent) {
      var expiry = new Date(Number(agent.purge_at) * 1000);
      var days = Math.max(0, Math.ceil((expiry.getTime() - Date.now()) / 86400000));
      return '<div class="crew-archive-row"><span class="crew-archive-agent"><strong>' + archiveEsc(agent.name) +
        '</strong><small>Permanent deletion in ' + days + ' days · ' + archiveEsc(expiry.toLocaleDateString()) +
        '</small></span><button type="button" class="model-refresh" data-crew-restore="' + archiveEsc(agent.id) + '" ' +
        (s.busy ? "disabled" : "") + '>Restore</button></div>';
    }).join("") : '<p class="crew-archive-empty">No agents are archived.</p>';
    host.innerHTML = '<div class="crew-archive">' +
      '<div class="crew-archive-toolbar"><button type="button" class="model-refresh" data-crew-select-all ' + (!s.agents.length || s.busy ? "disabled" : "") + '>Select all</button>' +
      '<button type="button" class="model-refresh" data-crew-clear ' + (!count || s.busy ? "disabled" : "") + '>Clear selection</button>' +
      '<span class="crew-archive-count" aria-live="polite">' + count + ' selected</span>' +
      '<button type="button" class="model-refresh crew-archive-danger" data-crew-archive-selected ' + (!count || s.busy ? "disabled" : "") + '>Archive selected (' + count + ')</button></div>' +
      (s.error ? '<p class="crew-archive-error" role="alert">' + archiveEsc(s.error) + '</p>' : '') +
      (pendingNames.length ? '<div class="crew-archive-confirm" role="group" aria-label="Confirm archive"><p>Archive ' + pendingNames.length +
        (pendingNames.length === 1 ? ' agent' : ' agents') + ': <strong>' + pendingNames.map(archiveEsc).join(", ") +
        '</strong>? They can be restored for 30 days.</p><button type="button" class="model-refresh crew-archive-danger" data-crew-archive-confirm ' +
        (s.busy ? "disabled" : "") + '>Confirm archive</button><button type="button" class="model-refresh" data-crew-archive-cancel ' +
        (s.busy ? "disabled" : "") + '>Cancel</button></div>' : '') +
      '<section><div class="meter-label">Active agents</div><div class="crew-archive-list">' + active + '</div></section>' +
      '<section><div class="meter-label">Archived agents</div><div class="crew-archive-list">' + archived + '</div></section>' +
      '<p class="set-panel-sub">Credential files are not included in archives. A restored agent may need its provider sign-in configured again.</p></div>';
  }
  function loadCrewArchive(force, keepError) {
    if (archiveState.loading || (archiveState.loaded && !force)) return;
    archiveState.loading = true;
    if (!keepError) archiveState.error = "";
    renderCrewArchive();
    fetch("/api/crew/archive", { cache: "no-store" }).then(function (response) {
      return response.json().then(function (data) { if (!response.ok) throw new Error(data.error || "Agent archive could not be loaded"); return data; });
    }).then(function (data) {
      archiveState.agents = Array.isArray(data.agents) ? data.agents : [];
      archiveState.archived = Array.isArray(data.archived) ? data.archived : [];
      archiveState.selected = {};
      archiveState.loaded = true;
    }).catch(function (error) {
      archiveState.error = error.message || "Agent archive could not be loaded";
    }).finally(function () {
      archiveState.loading = false;
      renderCrewArchive();
    });
  }
  function archiveOne(key) {
    var agent = archiveState.agents.find(function (item) { return item.key === key; });
    if (!agent) return Promise.resolve(false);
    return fetch("/api/crew/archive/archive", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: key, confirm: key })
    }).then(function (response) {
      return response.json().then(function (data) { if (!response.ok || !data.ok) throw new Error(data.error || (agent.name + " could not be archived")); return true; });
    });
  }
  function archiveSelected(keys) {
    if (!keys.length || archiveState.busy) return;
    archiveState.busy = true;
    archiveState.error = "";
    renderCrewArchive();
    var failures = [];
    keys.reduce(function (promise, key) {
      return promise.then(function () {
        return archiveOne(key).catch(function (error) { failures.push(error.message); });
      });
    }, Promise.resolve()).then(function () {
      archiveState.busy = false;
      archiveState.selected = {};
      archiveState.pending = [];
      archiveState.loaded = false;
      archiveState.error = failures.length ? failures.join("; ") : "";
      loadCrewArchive(true, failures.length > 0);
      if (!failures.length) flash(keys.length === 1 ? "Agent archived for 30 days" : keys.length + " agents archived for 30 days");
    });
  }
  function restoreCrewAgent(id) {
    if (archiveState.busy) return;
    archiveState.busy = true;
    renderCrewArchive();
    fetch("/api/crew/archive/restore", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: id })
    }).then(function (response) {
      return response.json().then(function (data) { if (!response.ok || !data.ok) throw new Error(data.error || "Agent could not be restored"); return data; });
    }).then(function (data) {
      archiveState.busy = false; archiveState.loaded = false; loadCrewArchive(true);
      flash(data.route_warning ? "Agent restored; " + data.route_warning
        : data.telegram ? "Agent restored with a new Telegram topic, “" + data.telegram.topic + "”. Run hermes gateway restart so it answers there"
        : "Agent restored");
    }).catch(function (error) {
      archiveState.busy = false; archiveState.error = error.message || "Agent could not be restored"; renderCrewArchive();
    });
  }

  /* ---------- Appearance controls ---------- */
  function renderAppearance() {
    var a = load();
    var themes = $("set-themes");
    if (themes) {
      /* Webnisa themes first, as big cards with a mini preview (like webnisa's own Settings);
         the older themes stay one click away under "More themes". */
      var card = function (t, big) {
        var on = t.id === a.theme;
        var style = 'style="--theme-bg:' + t.bg + ';--theme-fg:' + t.fg + ';--theme-accent:' + t.hud + ';--theme-glow:' + t.glow + '"';
        if (!big) return '<button type="button" class="set-theme-card' + (on ? " on" : "") + '" role="radio" aria-checked="' + on + '" data-theme-choice="' + t.id + '" ' + style + '><span class="set-theme-preview"><i></i><i></i><i></i></span><span class="set-theme-name">' + t.label + '</span><span class="set-theme-note">' + t.note + '</span></button>';
        return '<button type="button" class="wn-theme-card' + (on ? " on" : "") + '" role="radio" aria-checked="' + on + '" data-theme-choice="' + t.id + '" data-wn-theme="' + t.id + '" ' + style + '>' +
          '<span class="wn-theme-mini" aria-hidden="true"><i class="d"></i><i class="n"></i><b><i class="l1"></i><i class="l2"></i><i class="btn"></i></b></span>' +
          '<span class="wn-theme-copy"><strong>' + t.label + '</strong><small>' + t.note + '</small></span>' +
          '<span class="wn-theme-check" aria-hidden="true"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg></span></button>';
      };
      var wn = THEMES.filter(function (t) { return t.id.indexOf("wn-") === 0; });
      var rest = THEMES.filter(function (t) { return t.id.indexOf("wn-") !== 0; });
      var restOn = rest.some(function (t) { return t.id === a.theme; });
      themes.innerHTML = '<div class="wn-theme-grid">' + wn.map(function (t) { return card(t, true); }).join("") + '</div>' +
        '<p class="wn-theme-hint">Your choice is kept in this browser.</p>' +
        '<details class="set-more-themes"' + (restOn ? " open" : "") + '><summary>More themes (' + rest.length + ')</summary><div class="set-themes-classic">' +
        rest.map(function (t) { return card(t, false); }).join("") + '</div></details>';
    }
    /* Webnisa puts Dark / Light on the right of the Appearance heading: move the mode picker there once. */
    var modeField = $("set-modes"), head = document.querySelector('[data-set-panel="appearance"] .set-panel-head');
    if (modeField && head && modeField.parentElement !== head) {
      var oldField = modeField.closest(".set-field");
      head.appendChild(modeField);
      if (oldField) oldField.hidden = true;
    }
    var modes = $("set-modes");
    if (modes) modes.innerHTML = MODES.map(function (m) {
      var on = m.id === a.mode;
      return '<button type="button" class="set-seg-item' + (on ? " on" : "") + '" role="radio" aria-checked="' + on +
        '" data-mode-choice="' + m.id + '">' + m.label + '</button>';
    }).join("");
    var sw = $("set-accents");
    if (sw) {
      sw.innerHTML = ACCENTS.map(function (c) {
        var on = c.id === a.accent;
        return '<button type="button" class="set-swatch' + (on ? " on" : "") + '" role="radio" aria-checked="' + on +
          '" data-accent="' + c.id + '" style="--sw:' + c.hud + ';--sw2:' + c.amber + '">' +
          '<span class="set-swatch-dot"></span><span class="set-swatch-label">' + c.label + "</span></button>";
      }).join("");
    }
    var imm = $("set-immersive");
    if (imm) {
      imm.setAttribute("aria-checked", String(a.immersive === true));
      var st = imm.querySelector(".set-switch-state");
      if (st) st.textContent = a.immersive ? "On" : "Off";
    }
    var sz = $("set-sizes");
    if (sz) {
      sz.innerHTML = SIZES.map(function (n) {
        var on = n === a.size;
        return '<button type="button" class="set-seg-item' + (on ? " on" : "") + '" role="radio" aria-checked="' + on +
          '" data-size="' + n + '">' + n + "%</button>";
      }).join("");
    }
  }

  document.addEventListener("click", function (e) {
    var theme = e.target.closest && e.target.closest("[data-theme-choice]");
    if (theme) { var th = load(); th.theme = theme.getAttribute("data-theme-choice");
      var selectedTheme = THEMES.filter(function (item) { return item.id === th.theme; })[0]; if (selectedTheme) th.mode = selectedTheme.mode;
      save(th, true); renderAppearance(); return; }
    var mode = e.target.closest && e.target.closest("[data-mode-choice]");
    if (mode) { var m = load(); m.mode = mode.getAttribute("data-mode-choice"); save(m, true); renderAppearance(); return; }
    var acc = e.target.closest && e.target.closest("[data-accent]");
    if (acc) { var a = load(); a.accent = acc.getAttribute("data-accent"); save(a, true); renderAppearance(); return; }
    var immersive = e.target.closest && e.target.closest("#set-immersive");
    if (immersive) { var im = load(); im.immersive = !im.immersive; save(im, true); renderAppearance(); return; }
    var siz = e.target.closest && e.target.closest("[data-size]");
    if (siz) { var b = load(); b.size = parseInt(siz.getAttribute("data-size"), 10); save(b); renderAppearance(); return; }
  });

  /* ---------- Rail ---------- */
  function pick(name) {
    var items = document.querySelectorAll(".set-rail-item");
    var panels = document.querySelectorAll("[data-set-panel]");
    var found = false;
    panels.forEach(function (p) { if (p.getAttribute("data-set-panel") === name) found = true; });
    if (!found) name = "appearance";
    items.forEach(function (b) {
      var on = b.getAttribute("data-set") === name;
      b.classList.toggle("on", on);
      if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
    });
    panels.forEach(function (p) { p.hidden = p.getAttribute("data-set-panel") !== name; });
    try { localStorage.setItem(SECTION_KEY, name); } catch (e) {}
    if (name === "crew-archive") loadCrewArchive(false);
  }

  document.querySelectorAll(".set-rail-item").forEach(function (b) {
    b.addEventListener("click", function () { pick(b.getAttribute("data-set")); });
  });

  document.addEventListener("change", function (event) {
    var checkbox = event.target.closest && event.target.closest("[data-crew-select]");
    if (!checkbox) return;
    archiveState.selected[checkbox.getAttribute("data-crew-select")] = checkbox.checked;
    archiveState.pending = [];
    renderCrewArchive();
  });
  document.addEventListener("click", function (event) {
    var target = event.target.closest && event.target.closest("[data-crew-select-all], [data-crew-clear], [data-crew-archive-selected], [data-crew-archive-one], [data-crew-archive-confirm], [data-crew-archive-cancel], [data-crew-restore], [data-crew-archive-refresh]");
    if (!target) return;
    if (target.hasAttribute("data-crew-select-all")) {
      archiveState.agents.forEach(function (agent) { archiveState.selected[agent.key] = true; });
      archiveState.pending = [];
      renderCrewArchive();
    } else if (target.hasAttribute("data-crew-clear")) {
      archiveState.selected = {}; archiveState.pending = []; renderCrewArchive();
    } else if (target.hasAttribute("data-crew-archive-selected")) {
      archiveState.pending = Object.keys(archiveState.selected).filter(function (key) { return archiveState.selected[key]; });
      renderCrewArchive();
    } else if (target.hasAttribute("data-crew-archive-one")) {
      archiveState.pending = [target.getAttribute("data-crew-archive-one")];
      renderCrewArchive();
    } else if (target.hasAttribute("data-crew-archive-confirm")) {
      archiveSelected(archiveState.pending.slice());
    } else if (target.hasAttribute("data-crew-archive-cancel")) {
      archiveState.pending = []; renderCrewArchive();
    } else if (target.hasAttribute("data-crew-restore")) {
      restoreCrewAgent(target.getAttribute("data-crew-restore"));
    } else if (target.hasAttribute("data-crew-archive-refresh")) {
      archiveState.loaded = false; loadCrewArchive(true);
    }
  });

  /* ---------- The owner's picture ---------- */
  var ownerName = "";
  function renderOwnerPicture() {
    var badge = $("set-owner-badge"), add = $("set-owner-photo"), remove = $("set-owner-photo-remove");
    var url = window.__OWNER_AVATAR__;
    if (!badge) return;
    badge.textContent = "";
    if (url) {
      var image = document.createElement("img");
      image.src = url;
      image.alt = "";
      badge.appendChild(image);
    } else {
      badge.textContent = ownerName ? ownerName.charAt(0).toUpperCase() : "?";
    }
    if (add) add.textContent = url ? "Change picture" : "Add picture";
    if (remove) remove.hidden = !url;
  }
  function chooseOwnerPicture() {
    window.ScylaxAvatars.choose("owner").then(function () { flash("Picture saved"); }, function (e) { flash(e.message); });
  }
  ["set-owner-badge", "set-owner-photo"].forEach(function (id) {
    var button = $(id);
    if (button) button.addEventListener("click", chooseOwnerPicture);
  });
  var removePicture = $("set-owner-photo-remove");
  if (removePicture) removePicture.addEventListener("click", function () {
    window.ScylaxAvatars.remove("owner").then(function () { flash("Picture removed"); }, function (e) { flash(e.message); });
  });
  window.addEventListener("scylax:avatars", renderOwnerPicture);

  /* ---------- Workspace details ---------- */
  function renderWorkspace() {
    var addr = $("set-ws-address");
    if (addr) addr.textContent = window.location.host || "—";
    var reach = $("set-ws-reach");
    if (reach) {
      var h = window.location.hostname;
      reach.textContent = (h === "127.0.0.1" || h === "localhost" || h === "::1")
        ? "Served on this machine only. Other devices reach it through an SSH tunnel or your private network."
        : "Reached over the network. Make sure only your own devices can open this address.";
    }
    fetch("/api/owner", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        var name = (d && d.name) || "";
        var badge = $("set-owner-badge"), label = $("set-owner-name"), ws = $("set-ws-owner");
        ownerName = name;
        renderOwnerPicture();
        if (label) label.textContent = name || "Owner not set";
        if (ws) ws.textContent = name || "Not set";
      })
      .catch(function () {});
  }

  /* ---------- Reset ---------- */
  var reset = $("set-reset");
  if (reset) reset.addEventListener("click", function () {
    try { localStorage.removeItem(KEY); } catch (e) {}
    apply(load());
    renderAppearance();
    flash("Appearance reset on this device");
  });

  apply(load());
  renderAppearance();
  renderWorkspace();
  var start = "appearance";
  try { start = localStorage.getItem(SECTION_KEY) || start; } catch (e) {}
  pick(start);
})();
