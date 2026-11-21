/* Specialist agents panel on the Agents page, and the Create a specialist dialog.

   The list is every agent after the core four, straight from /api/state (script.js calls
   window.onCrewState after each update). Creating posts to /api/crew/create, which runs Hermes'
   own create_profile; the new agent then arrives in the next state update like any other. */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var CORE = { "default": 1, dev: 1, research: 1, assistant: 1 };
  var crew = [];
  var justMade = null;
  var tg = null;          // /api/crew/telegram: can Create also make a Telegram topic

  function slug(name) {
    return String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
  }

  function stateLine(a) {
    if (a.state === "EXECUTING" || a.state === "ACTIVE") return { text: "Working now", cls: "busy" };
    if (a.reachable === false) return { text: "Not reachable", cls: "off" };
    if (a.last_seen) {
      var t = Date.parse(a.last_seen), days = (Date.now() - t) / 864e5;
      if (!isNaN(t)) return { text: days < 1 ? "Active today" : "Last active " +
        new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" }), cls: days < 1 ? "busy" : "ready" };
    }
    return { text: "Ready", cls: "ready" };
  }

  function render() {
    var list = $("cr-list");
    if (!list) return;
    var q = ($("cr-search").value || "").trim().toLowerCase();
    var spec = crew.filter(function (a) { return !CORE[a.key]; });
    var shown = spec.filter(function (a) {
      return !q || (a.name + " " + a.role + " " + a.key).toLowerCase().indexOf(q) >= 0;
    });
    $("cr-total").textContent = spec.length + (spec.length === 1 ? " specialist" : " specialists");
    if (!spec.length) {
      list.innerHTML = '<li class="cr-empty">No specialists yet. Create one to give the team a new skill.</li>';
      return;
    }
    if (!shown.length) {
      list.innerHTML = '<li class="cr-empty">No specialist matches “' + esc(q) + "”.</li>";
      return;
    }
    list.innerHTML = shown.map(function (a) {
      var st = stateLine(a);
      return '<li class="cr-item' + (a.key === justMade ? " fresh" : "") + '">' +
        '<span class="cr-ava">' + (window.FACE ? window.FACE(a.key) : "") + '<i class="cr-dot ' + st.cls + '"></i></span>' +
        '<span class="cr-text"><span class="cr-name"><b>' + esc(a.name) + "</b>" +
          (a.telegram_topic ? '<i class="cr-tg-tag" title="Has its own Telegram topic">Telegram</i>' : "") +
          (a.telegram_topic_lost ? '<i class="cr-tg-tag lost" title="Its Telegram topic was deleted. Use + Telegram to make a new one.">Topic deleted</i>' : "") +
          "</span><small>" + esc(a.role || "Specialist") + " · " + esc(st.text) + "</small></span>" +
        '<span class="cr-actions-row">' +
          (!a.telegram_topic && tg && tg.available
            ? '<button type="button" class="cr-go" data-cr-tg="' + esc(a.key) + '" title="Make a ' + (a.telegram_topic_lost ? "new " : "") + 'Telegram topic for ' + esc(a.name) + '">+ Telegram</button>' : "") +
          '<button type="button" class="cr-go" data-cr-chat="' + esc(a.key) + '" title="Talk to ' + esc(a.name) + '">Chat</button>' +
          '<button type="button" class="cr-go" data-cr-setup="' + esc(a.key) + '" title="Edit ' + esc(a.name) + '\'s files">Setup ↗</button>' +
        "</span></li>";
    }).join("");
  }

  window.onCrewState = function (c) {
    crew = Array.isArray(c) ? c : [];
    var models = $("runtime-model-list");
    if (models) models.innerHTML = crew.map(function (a) {
      var runtime = a.runtimeModel;
      var state = runtime ? runtime.status : 'unknown';
      var labels = { fallback: 'Fallback', different: 'Different model', matching: 'Matches configuration', unverified: 'Provider unverified', unknown: 'Not yet observed' };
      var observed = runtime && runtime.observedAt ? new Date(runtime.observedAt * 1000).toLocaleString() : '';
      return '<li class="runtime-model-card" data-model-status="' + esc(state) + '">' +
        '<div class="runtime-model-head"><b>' + esc(a.name) + '</b><span class="runtime-model-status">' + esc(labels[state] || labels.unknown) + '</span></div>' +
        '<dl><dt>Last observed</dt><dd>' + esc(runtime ? runtime.model : 'No runtime evidence') +
        (runtime && runtime.provider ? ' · ' + esc(runtime.provider) : '') + '</dd>' +
        '<dt>Configured</dt><dd>' + esc(a.configuredModel || 'Not set') +
        (a.configuredProvider ? ' · ' + esc(a.configuredProvider) : '') + '</dd></dl>' +
        (observed ? '<small>Observed <time datetime="' + esc(new Date(runtime.observedAt * 1000).toISOString()) + '">' + esc(observed) + '</time></small>' : '') + '</li>';
    }).join('');
    if (!tg && !tgAsked) { tgAsked = true; checkTelegram(); }
    render();
  };
  var tgAsked = false;

  function addTopic(key, btn) {
    var a = crew.filter(function (m) { return m.key === key; })[0];
    if (!a || !window.confirm("Make a Telegram topic called “" + a.name + "” in " + ((tg && tg.group_title) || "your Telegram group") +
        " and route it to " + a.name + "?")) return;
    btn.disabled = true; btn.textContent = "Creating…";
    fetch("/api/crew/telegram-topic", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: key }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok && d.ok, d: d }; }); })
      .then(function (res) {
        if (!res.ok) { btn.disabled = false; btn.textContent = "+ Telegram"; note("No Telegram topic for " + a.name + ": " + ((res.d && res.d.error) || "it failed."), "warn"); return; }
        a.telegram_topic = res.d.telegram.thread_id;
        note("Made the Telegram topic “" + res.d.telegram.topic + "” for " + a.name + ". It answers there once the gateway " +
          (res.d.telegram.gateway_running ? "restarts (hermes gateway restart). Restarting ends any conversation in progress." : "is started (hermes gateway start)."), "ok");
        render();
        if (typeof hydrate === "function") hydrate();
      })
      .catch(function () { btn.disabled = false; btn.textContent = "+ Telegram"; note("Could not reach the Scylax server.", "warn"); });
  }

  /* ---------- dialog ---------- */
  var dlg = $("cr-dialog"), keyTouched = false;

  function showError(text) {
    var e = $("cr-error");
    e.textContent = text || "";
    e.hidden = !text;
  }

  function note(text, kind) {
    var box = $("cr-note");
    if (!box) return;
    $("cr-note-text").textContent = text || "";
    box.className = "cr-note" + (kind ? " " + kind : "");
    box.hidden = !text;
  }

  function showTelegram() {
    var row = $("cr-tg-row"), off = $("cr-tg-off");
    if (!row) return;
    if (tg && tg.available) {
      row.hidden = false; off.hidden = true;
      $("cr-tg-sub").textContent = "A topic of its own in " + (tg.group_title || "your Telegram group") + ", routed to this agent.";
    } else {
      row.hidden = true;
      off.hidden = !tg;
      off.textContent = tg ? "No Telegram topic: " + (tg.reason || "Telegram is not set up.") : "";
    }
  }

  function checkTelegram() {
    tg = null; showTelegram();
    fetch("/api/crew/telegram", { cache: "no-store" })
      .then(function (r) { return r.json(); })
      .then(function (d) { tg = d; showTelegram(); render(); })
      .catch(function () { tg = { available: false, reason: "could not ask the server." }; showTelegram(); });
  }

  function open() {
    if (!dlg) return;
    $("cr-form").reset();
    keyTouched = false;
    showError("");
    checkTelegram();
    $("cr-submit").disabled = false;
    $("cr-submit").textContent = "Create specialist";
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
    $("cr-name").focus();
  }
  function close() { if (dlg) { if (dlg.close) dlg.close(); else dlg.removeAttribute("open"); } }

  function submit(e) {
    e.preventDefault();
    var name = $("cr-name").value.trim();
    var key = ($("cr-key").value.trim() || slug(name)).toLowerCase();
    if (!name) { showError("Give the specialist a name."); return; }
    if (!/^[a-z][a-z0-9-]{1,31}$/.test(key)) {
      showError("The profile name must be 2-32 lowercase letters, numbers or dashes, starting with a letter.");
      return;
    }
    if (crew.some(function (a) { return a.key === key; })) { showError("A profile called " + key + " already exists."); return; }
    showError("");
    var btn = $("cr-submit");
    btn.disabled = true;
    btn.textContent = "Creating…";
    fetch("/api/crew/create", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name, key: key, role: $("cr-role").value.trim(), instructions: $("cr-instructions").value,
                             telegram: !!(tg && tg.available && $("cr-telegram").checked) }),
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok && d.ok, d: d }; });
    }).then(function (res) {
      if (!res.ok) {
        btn.disabled = false; btn.textContent = "Create specialist";
        showError((res.d && res.d.error) || "Hermes could not create it.");
        return;
      }
      justMade = res.d.key;
      close();
      var made = "Created " + (res.d.name || name) + ".";
      if (res.d.telegram) {
        note(made + " Its Telegram topic “" + res.d.telegram.topic + "” is in " + (res.d.telegram.group_title || "your group") +
          ". It answers there once the Hermes gateway " +
          (res.d.telegram.gateway_running ? "restarts (hermes gateway restart). Restarting ends any conversation in progress."
                                          : "is started (hermes gateway start). The gateway is not running now."), "ok");
      } else if (res.d.telegram_error) {
        note(made + " No Telegram topic: " + res.d.telegram_error, "warn");
      } else {
        note(made + " It is reachable from the dashboard.", "ok");
      }
      // Pull a fresh snapshot now, through the page's own loader, so every view gets the new
      // agent at once (chat, models, voice), not just this list.
      if (typeof hydrate === "function") hydrate();
      setTimeout(function () { justMade = null; render(); }, 6000);
    }).catch(function () {
      btn.disabled = false; btn.textContent = "Create specialist";
      showError("Could not reach the Scylax server.");
    });
  }

  var bind = function (id, ev, fn) { var el = $(id); if (el) el.addEventListener(ev, fn); };
  bind("cr-create-open", "click", open);
  bind("cr-create-top", "click", open);
  bind("cr-cancel", "click", close);
  bind("cr-form", "submit", submit);
  bind("cr-search", "input", render);
  bind("cr-note-x", "click", function () { note(""); });
  bind("cr-key", "input", function () { keyTouched = true; });
  bind("cr-name", "input", function () { if (!keyTouched) $("cr-key").value = slug($("cr-name").value); });
  if (dlg) dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); });

  document.addEventListener("click", function (e) {
    var t = e.target.closest ? e.target : null;
    if (!t) return;
    var chat = t.closest("[data-cr-chat]");
    if (chat) {
      var k = chat.getAttribute("data-cr-chat");
      if (window.showView) window.showView("chat");
      setTimeout(function () {
        var pick = document.querySelector('.chat-agent[data-chat="' + k.replace(/"/g, "") + '"]');
        if (pick) pick.click();
      }, 0);
      return;
    }
    var add = t.closest("[data-cr-tg]");
    if (add) { addTopic(add.getAttribute("data-cr-tg"), add); return; }
    var setup = t.closest("[data-cr-setup]");
    if (setup && window.agentSetupOpen) window.agentSetupOpen(setup.getAttribute("data-cr-setup"));
  });
})();
