/* Agent setup: edit each agent's instructions, memory and configuration.

   Server side is resource_files.py (/api/files/*): a fixed list of editable files per agent, a
   copy of the previous version taken before every write, and a 409 if the file changed on disk
   after it was opened. Restoring a saved version loads its text into the editor; saving it goes
   through the same write, so the version being replaced is kept too. Nothing here writes any
   other way. */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  var MEMORY_FILES = [
    { path: "memories/USER.md", note: "Long term notes about the operator." },
    { path: "memories/MEMORY.md", note: "Long term notes the agent keeps for itself." },
  ];
  var GROUP_NOTES = {
    soul: "Instructions the agent reads every turn.",
    config: "Model, tools and platform settings.",
    memory: "Long term notes, kept between sessions.",
    skills: "",
  };
  var GROUP_LABELS = { soul: "Instructions", config: "Configuration", memory: "Memory", skills: "Skills you added" };

  /* What each file does to the agent, said before the first edit. Every file gets one: a SOUL.md
     edit changes the agent's behaviour as surely as a config edit, just less visibly. */
  var WARNINGS = {
    "SOUL.md": {
      eyebrow: "Instructions", sensitive: false,
      title: function (n) { return "This is who " + n + " is."; },
      body: function (n) { return n + " reads this file at the start of every turn. Changing it changes how " + n +
        " speaks, what it focuses on and what it refuses, from its next message. A copy of the current version is kept before you save."; },
    },
    "config.yaml": {
      eyebrow: "Sensitive file", sensitive: true,
      title: function (n) { return "This file controls how " + n + " loads."; },
      body: function () { return "Model, tools and platform settings live here. A mistake can stop the agent starting. " +
        "Text that does not look like YAML is refused, and a copy of the current version is saved before any change."; },
    },
    "memories/USER.md": {
      eyebrow: "Memory about you", sensitive: false,
      title: function (n) { return "This is what " + n + " remembers about you."; },
      body: function (n) { return n + " adds to this file as it learns about you and treats every line as true. " +
        "Delete a line and it forgets it; add one and it will act on it. Saving starts " + n + " on a fresh session. A copy of the current version is kept."; },
    },
    "memories/MEMORY.md": {
      eyebrow: "Agent's own memory", sensitive: false,
      title: function (n) { return "These are " + n + "'s own notes."; },
      body: function (n) { return n + " writes here itself, to remember what it has learned between sessions. " +
        "It can add to this file while you edit; if it does, your save is refused rather than overwriting its notes. Saving starts " + n + " on a fresh session. A copy of the current version is kept."; },
    },
  };
  var unlockedOnce = {};   // agent|path -> true once the warning was accepted this page visit

  var state = {
    loaded: false, agents: [], backups: 0, agent: null,
    file: null,        // {path, note, sensitive, exists}
    // state.agent is the PROFILE key, not the code: specialist codes (S-01...) are numbered
    // alphabetically and shift when a profile is created.
    original: "", mtime: null, unlocked: false, version: null,
  };

  function api(url, body) {
    var opts = body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
                    : { cache: "no-store" };
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var e = new Error((d && (d.error || d.detail)) || ("HTTP " + r.status)); e.status = r.status; throw e; }
        return d;
      });
    });
  }

  function when(ts) {
    if (!ts) return "—";
    var d = new Date(ts * 1000), now = Date.now(), diff = (now - d.getTime()) / 1000;
    if (diff < 60) return "just now";
    if (diff < 3600) return Math.round(diff / 60) + " min ago";
    if (diff < 86400) return Math.round(diff / 3600) + " h ago";
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }
  function stamp(ts) { return ts ? new Date(ts * 1000).toLocaleString() : ""; }
  function size(n) { return n < 1024 ? n + " B" : (n / 1024).toFixed(1) + " KB"; }

  function status(text, kind) {
    var el = $("as-status");
    if (!el) return;
    el.textContent = text || "";
    el.className = "as-status" + (kind ? " " + kind : "");
  }

  /* ---------- data ---------- */
  function filesOf(agent) {
    var out = [];
    (agent.groups || []).forEach(function (g) {
      var files = (g.files || []).map(function (f) {
        return { path: f.path, name: f.name, note: f.note, sensitive: g.id === "config",
                 size: f.size, mtime: f.mtime, exists: true, folder: g.id === "skills" };
      });
      if (g.id === "memory") {
        MEMORY_FILES.forEach(function (m) {
          if (!files.some(function (f) { return f.path === m.path; }))
            files.push({ path: m.path, name: m.path.split("/").pop(), note: m.note, exists: false, sensitive: false });
        });
      }
      out.push({ id: g.id, label: GROUP_LABELS[g.id] || g.label, note: g.id === "skills" ? g.note : (GROUP_NOTES[g.id] || g.note), files: files });
    });
    return out;
  }

  function wirePortrait() {
    var box = $("as-portrait");
    if (!box) return;
    box.addEventListener("click", function (event) {
      var button = event.target.closest("[data-as-picture]"), a = currentAgent();
      if (!button || !a) return;
      var subject = "agents/" + a.profile;
      var work = button.dataset.asPicture === "choose" ? window.ScylaxAvatars.choose(subject) : window.ScylaxAvatars.remove(subject);
      work.then(function (url) { renderPortrait(url ? "Picture saved" : "Back to the original"); },
                function (e) { renderPortrait(e.message, true); });
    });
    window.addEventListener("scylax:avatars", function () { renderAgents(); renderPortrait(); });
  }
  wirePortrait();

  function load() {
    return api("/api/files/tree").then(function (d) {
      state.agents = d.agents || [];
      state.backups = d.backups_total || 0;
      state.loaded = true;
      renderTiles();
      if (state.agent && !currentAgent()) state.agent = null;   // profile gone
      if (!state.agent && state.agents.length) state.agent = state.agents[0].profile;
      renderAgents();
      renderFiles();
    }).catch(function (e) {
      $("as-agents").innerHTML = '<li class="as-empty">Could not read the agents: ' + esc(e.message) + "</li>";
    });
  }

  function renderTiles() {
    var files = 0, latest = 0;
    state.agents.forEach(function (a) {
      filesOf(a).forEach(function (g) {
        g.files.forEach(function (f) {
          if (f.exists && !f.folder) { files++; if (f.mtime > latest) latest = f.mtime; }
        });
      });
    });
    $("as-tile-agents").textContent = state.agents.length;
    $("as-tile-files").textContent = files;
    $("as-tile-changed").textContent = when(latest);
    $("as-tile-changed").title = stamp(latest);
    $("as-tile-backups").textContent = state.backups;
  }

  function editable(agent) {
    var n = 0;
    filesOf(agent).forEach(function (g) { g.files.forEach(function (f) { if (!f.folder) n++; }); });
    return n;
  }

  function currentAgent() {
    for (var i = 0; i < state.agents.length; i++) if (state.agents[i].profile === state.agent) return state.agents[i];
    return null;
  }

  /* ---------- lists ---------- */
  function query(id) { var el = $(id); return el ? el.value.trim().toLowerCase() : ""; }

  function renderAgents() {
    var q = query("as-agent-search");
    var shown = state.agents.filter(function (a) {
      return !q || (a.name + " " + a.role + " " + a.profile).toLowerCase().indexOf(q) >= 0;
    });
    $("as-agents-count").textContent = q ? shown.length + "/" + state.agents.length : state.agents.length;
    if (!shown.length) {
      $("as-agents").innerHTML = '<li class="as-empty">No agent matches “' + esc(q) + "”.</li>";
      return;
    }
    $("as-agents").innerHTML = shown.map(function (a) {
      var on = a.profile === state.agent;
      var initials = (a.short || a.name || "?").slice(0, 2).toUpperCase();
      return '<li><button type="button" class="as-agent' + (on ? " on" : "") + '" data-as-agent="' + esc(a.profile) + '"' +
        (on ? ' aria-current="true"' : "") + '>' +
        '<span class="as-agent-badge">' + (customPicture(a) ? '<img src="' + esc(customPicture(a)) + '" alt="">' : esc(initials)) + "</span>" +
        '<span class="as-agent-text"><b>' + esc(a.name) + "</b><small>" + esc(a.role || a.profile) + "</small></span>" +
        '<span class="as-count" title="Editable files">' + editable(a) + "</span></button></li>";
    }).join("");
  }

  function customPicture(agent) {
    return (window.__CUSTOM_PORTRAITS__ || {})[agent.profile] || "";
  }

  function renderPortrait(note, isError) {
    var a = currentAgent(), box = $("as-portrait");
    if (!box) return;
    if (!a) { box.innerHTML = ""; return; }
    box.innerHTML = '<img class="as-portrait-img" src="' + esc(window.AV(a.profile)) + '" alt="">' +
      '<div class="as-portrait-text"><b>Picture</b><span class="as-portrait-actions">' +
      '<button type="button" data-as-picture="choose">' + (customPicture(a) ? "Change" : "Upload") + "</button>" +
      (customPicture(a) ? '<button type="button" data-as-picture="remove">Reset</button>' : "") + "</span>" +
      (note ? '<small class="as-portrait-note' + (isError ? " error" : "") + '">' + esc(note) + "</small>" : "") + "</div>";
  }

  function renderFiles() {
    var a = currentAgent();
    renderPortrait();
    if (!a) { $("as-files").innerHTML = ""; return; }
    $("as-files-title").textContent = a.name + " files";
    var q = query("as-file-search"), n = 0;
    var groups = filesOf(a).map(function (g) {
      if (!q) return g;
      return { id: g.id, label: g.label, note: g.note, files: g.files.filter(function (f) {
        return (f.path + " " + g.label).toLowerCase().indexOf(q) >= 0;
      }) };
    });
    if (q && !groups.some(function (g) { return g.files.length; })) {
      $("as-files").innerHTML = '<p class="as-empty">No file matches “' + esc(q) + "”.</p>";
      $("as-files-count").textContent = 0;
      return;
    }
    $("as-files").innerHTML = groups.map(function (g) {
      if (!g.files.length && (g.id === "skills" || q)) return "";
      return '<div class="as-group"><div class="as-group-head"><span class="meter-label">' + esc(g.label) + "</span>" +
        (g.note ? '<span class="as-group-note">' + esc(g.note) + "</span>" : "") + "</div>" +
        (g.files.length ? '<ul class="as-list">' + g.files.map(function (f) {
          if (!f.folder) n++;
          var on = state.file && state.file.path === f.path;
          if (f.folder) {
            return '<li><div class="as-file folder" title="A skill folder. Open it from Library to edit its files.">' +
              '<span class="as-file-glyph">▤</span><span class="as-file-text"><b>' + esc(f.path.split("/").pop()) +
              "</b><small>Skill folder · edit in Library</small></span></div></li>";
          }
          return '<li><button type="button" class="as-file' + (on ? " on" : "") + (f.exists ? "" : " missing") +
            '" data-as-file="' + esc(f.path) + '">' +
            '<span class="as-file-glyph">' + (f.path.slice(-5) === ".yaml" ? "⚙" : "¶") + "</span>" +
            '<span class="as-file-text"><b>' + esc(f.name) + "</b><small>" +
            (f.exists ? esc(when(f.mtime)) + " · " + esc(size(f.size)) : "Not created yet") + "</small></span>" +
            (f.sensitive ? '<span class="as-pill warn">Sensitive</span>' : "") + "</button></li>";
        }).join("") + "</ul>" : '<p class="as-empty">Nothing here yet.</p>') + "</div>";
    }).join("");
    $("as-files-count").textContent = n;
  }

  /* ---------- editor ---------- */
  function dirty() { return !!state.file && $("as-code").value !== state.original; }

  function mayLeave() {
    return !dirty() || window.confirm("You have unsaved changes to " + state.file.path + ". Discard them?");
  }

  function refreshEditorChrome() {
    var f = state.file, code = $("as-code");
    var isDirty = dirty();
    $("as-pill-dirty").hidden = !isDirty;
    $("as-pill-version").hidden = !state.version;
    var locked = f && !state.unlocked;
    code.readOnly = !!locked;
    if (!locked) $("as-gate").hidden = true;
    $("as-save").disabled = !isDirty || !!locked;
    $("as-revert").disabled = !isDirty;
    var text = code.value;
    $("as-foot-lines").textContent = (text ? text.split("\n").length : 0) + " lines";
    $("as-foot-size").textContent = size(new Blob([text]).size);
    $("as-foot-mtime").textContent = state.mtime ? "Saved " + stamp(state.mtime) : "Not saved yet";
  }

  function openFile(path) {
    var a = currentAgent();
    if (!a) return;
    var meta = null;
    filesOf(a).forEach(function (g) { g.files.forEach(function (f) { if (f.path === path) meta = f; }); });
    if (!meta || meta.folder) return;
    if (!mayLeave()) return;
    status("Opening…");
    var done = function (text, mtime) {
      state.file = meta; state.original = text; state.mtime = mtime;
      state.unlocked = !!unlockedOnce[a.profile + "|" + path]; state.version = null;
      $("as-blank").hidden = true; $("as-work").hidden = false;
      $("as-crumb-agent").textContent = a.name;
      $("as-crumb-path").textContent = path;
      $("as-pill-kind").textContent = path.slice(-5) === ".yaml" ? "yaml" : "markdown";
      $("as-pill-sensitive").hidden = !meta.sensitive;
      $("as-pill-saved").hidden = true;
      $("as-code").value = text;
      $("as-history").hidden = true;
      var w = WARNINGS[path];
      if (w) {
        $("as-gate-eyebrow").textContent = w.eyebrow;
        $("as-gate-h").textContent = w.title(a.name);
        $("as-gate-p").textContent = w.body(a.name);
        $("as-gate").classList.toggle("calm", !w.sensitive);
      }
      $("as-gate").hidden = state.unlocked;
      status(meta.exists ? "" : "This file does not exist yet. Saving creates it.");
      refreshEditorChrome();
      renderFiles();
    };
    if (!meta.exists) { done("", null); return; }
    api("/api/files/read?agent=" + encodeURIComponent(a.profile) + "&path=" + encodeURIComponent(path))
      .then(function (d) { done(d.text || "", d.mtime); })
      .catch(function (e) { status("Could not open it: " + e.message, "bad"); });
  }

  function save() {
    var a = currentAgent(), f = state.file;
    if (!a || !f || !dirty()) return;
    if (!state.unlocked) return;
    var text = $("as-code").value;
    $("as-save").disabled = true;
    status("Saving…");
    api("/api/files/write", { agent: a.profile, path: f.path, text: text, mtime: state.mtime })
      .then(function (d) {
        var restored = !!state.version;
        state.original = text; state.mtime = d.mtime; state.version = null;
        f.exists = true;
        $("as-pill-saved").hidden = false;
        status(restored ? "Restored. The version it replaced was kept." : "Saved. The previous version was kept.", "ok");
        refreshEditorChrome();
        return load();
      })
      .catch(function (e) {
        status(e.status === 409 ? e.message : "Not saved: " + e.message, "bad");
        refreshEditorChrome();
      });
  }

  function revert() {
    if (!state.file) return;
    $("as-code").value = state.original;
    state.version = null;
    status("Reverted to the saved file.");
    refreshEditorChrome();
  }

  /* ---------- saved versions ---------- */
  function loadHistory() {
    var a = currentAgent(), f = state.file;
    if (!a || !f) return;
    var list = $("as-history-list");
    list.innerHTML = '<li class="as-empty">Loading…</li>';
    api("/api/files/backups?agent=" + encodeURIComponent(a.profile) + "&path=" + encodeURIComponent(f.path))
      .then(function (d) {
        var b = d.backups || [];
        $("as-history-count").textContent = b.length;
        list.innerHTML = b.length ? b.map(function (x) {
          var on = state.version === x.path;
          return '<li><button type="button" class="as-version' + (on ? " on" : "") + '" data-as-version="' + esc(x.path) + '">' +
            "<b>" + esc(stamp(x.at)) + "</b><small>" + esc(size(x.size)) + " · " + esc(when(x.at)) + "</small></button></li>";
        }).join("") : '<li class="as-empty">No saved versions yet. One is kept each time you save.</li>';
      })
      .catch(function (e) { list.innerHTML = '<li class="as-empty">Could not list them: ' + esc(e.message) + "</li>"; });
  }

  function openVersion(backupPath) {
    var a = currentAgent(), f = state.file;
    if (!a || !f) return;
    if (dirty() && !state.version && !window.confirm("Load this saved version? Your unsaved changes will be replaced.")) return;
    api("/api/files/backup?agent=" + encodeURIComponent(a.profile) + "&path=" + encodeURIComponent(f.path) +
        "&backup=" + encodeURIComponent(backupPath))
      .then(function (d) {
        $("as-code").value = d.text || "";
        state.version = backupPath;
        $("as-pill-saved").hidden = true;
        status("Showing the version from " + stamp(d.at) + ". Save to restore it, or Revert to go back.");
        refreshEditorChrome();
        loadHistory();
      })
      .catch(function (e) { status("Could not open that version: " + e.message, "bad"); });
  }

  function selectAgent(profile) {
    if (profile === state.agent || !mayLeave()) return false;
    state.agent = profile; state.file = null; state.original = ""; state.version = null;
    $("as-work").hidden = true; $("as-blank").hidden = false; status("");
    var fs = $("as-file-search"); if (fs) fs.value = "";
    renderAgents(); renderFiles();
    return true;
  }

  function unlock() {
    var a = currentAgent();
    state.unlocked = true;
    if (a && state.file) unlockedOnce[a.profile + "|" + state.file.path] = true;
    $("as-gate").hidden = true;
    status("");
    refreshEditorChrome();
    $("as-code").focus();
  }

  /* ---------- events ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : null;
    if (!t) return;
    var ag = t.closest("[data-as-agent]");
    if (ag) {
      var code = ag.getAttribute("data-as-agent");
      selectAgent(code);
      return;
    }
    var fl = t.closest("[data-as-file]");
    if (fl) { openFile(fl.getAttribute("data-as-file")); return; }
    var vr = t.closest("[data-as-version]");
    if (vr) { openVersion(vr.getAttribute("data-as-version")); return; }
  });

  var code = $("as-code");
  if (code) code.addEventListener("input", function () { $("as-pill-saved").hidden = true; refreshEditorChrome(); });
  // After "Just read it", typing brings the warning back rather than doing nothing silently.
  if (code) code.addEventListener("keydown", function (e) {
    if (!code.readOnly || !state.file || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter") $("as-gate").hidden = false;
  });
  var onType = function (id, fn) { var el = $(id); if (el) el.addEventListener("input", fn); };
  onType("as-agent-search", renderAgents);
  onType("as-file-search", renderFiles);
  var bind = function (id, fn) { var el = $(id); if (el) el.addEventListener("click", fn); };
  bind("as-save", save);
  bind("as-revert", revert);
  bind("as-gate-yes", unlock);
  bind("as-gate-no", function () { $("as-gate").hidden = true; status("Read only. Start typing to unlock it."); });
  bind("as-history-toggle", function () {
    var h = $("as-history");
    h.hidden = !h.hidden;
    if (!h.hidden) loadHistory();
  });

  document.addEventListener("keydown", function (e) {
    var view = document.querySelector('[data-view="agent-setup"]');
    if (!view || view.hidden) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
  });
  window.addEventListener("beforeunload", function (e) {
    if (dirty()) { e.preventDefault(); e.returnValue = ""; }
  });

  /* Entered from the nav (script.js calls this) or loaded straight on #agent-setup. Reloads on
     every entry so a specialist created on the Agents page is already in the list; the open
     file and any unsaved edits stay, because load() only re-renders the lists. */
  var loading = null;
  function reload() {
    if (!loading) loading = load().then(function () { loading = null; }, function () { loading = null; });
    return loading;
  }
  window.agentSetupEnter = function () { reload(); };

  /* Jump straight to one agent's files, e.g. from a specialist's Setup button. */
  window.agentSetupOpen = function (profile) {
    if (window.showView) window.showView("agent-setup");   // also calls agentSetupEnter
    (loading || reload()).then(function () {
      var as = $("as-agent-search");
      if (as && as.value) { as.value = ""; renderAgents(); }
      var known = state.agents.some(function (a) { return a.profile === profile; });
      if (known && profile !== state.agent) selectAgent(profile);
      var btn = document.querySelector('[data-as-agent="' + String(profile).replace(/["\\]/g, "") + '"]');
      if (btn && btn.scrollIntoView) btn.scrollIntoView({ block: "nearest" });
    });
  };
  var view = document.querySelector('[data-view="agent-setup"]');
  if (view && !view.hidden) load();
})();
