/* Settings > Jev routing (ported from Alfred's dashboard Jev panel).

   Three steps, in order, each its own action:
     1. Classifier key   - an OpenRouter or TypeSafe key, checked by the server and kept there (never echoed back).
     2. Routing models   - one light and one strong model, both already assigned to active agents on one provider.
                           Automatic mode takes OpenRouter's benchmark/price suggestion; manual picks by hand.
                           Saving the setup keeps routing OFF.
     3. Routing execution - enabling routing is a separate, explicit action.
   While routing is on, the key and the pair are locked; turn routing off to edit them. */
(function () {
  "use strict";

  var jevInfo = null, jevLoading = false, jevDraft = null, jevKeyDraft = "", jevSaving = "", jevError = "", jevSaid = "";
  var modelsInfo = null, modelsLoading = false, modelsTimer = null;

  function $(id) { return document.getElementById(id); }
  function root() { return $("set-jev"); }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fetchJSON(path, opts) {
    return fetch(path, Object.assign({ cache: "no-store" }, opts || {})).then(function (r) {
      return r.json().catch(function () { return { ok: false, error: "Unexpected answer (HTTP " + r.status + ")" }; })
        .then(function (d) { if (!r.ok && d && d.ok !== false) d.ok = false; return d; });
    });
  }
  function post(path, body) {
    return fetchJSON(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  }

  function loadJev() {
    if (jevLoading) return;
    jevLoading = true;
    fetchJSON("/api/jev").then(function (d) {
      jevLoading = false;
      jevInfo = d && d.ok !== false ? d : { error: (d && d.error) || "Jev status is unavailable" };
      render();
    }).catch(function () { jevLoading = false; jevInfo = { error: "Jev status is unavailable" }; render(); });
  }
  function loadModels(fresh) {
    if (modelsLoading) return;
    modelsLoading = true;
    loadJev();
    fetchJSON("/api/models" + (fresh ? "?refresh=1" : "")).then(function (d) {
      modelsLoading = false;
      modelsInfo = d && d.agents ? d : { error: (d && d.error) || "Scylax did not answer" };
      // The provider list is probed in the background; the agents' own models are already in the answer.
      clearTimeout(modelsTimer);
      if (d && d.loading) modelsTimer = setTimeout(function () { loadModels(false); }, 2000);
      render();
    }).catch(function () { modelsLoading = false; modelsInfo = { error: "Scylax did not answer" }; render(); });
  }

  /* provider -> Set(models) actually assigned to active agents */
  function jevChoices() {
    var choices = new Map();
    ((modelsInfo && modelsInfo.agents) || []).forEach(function (agent) {
      if (!agent.provider || !agent.model) return;
      if (!choices.has(agent.provider)) choices.set(agent.provider, new Set());
      choices.get(agent.provider).add(agent.model);
    });
    return choices;
  }
  function modelKey(m) { return JSON.stringify([(m && m.provider) || "", (m && m.name) || ""]); }
  function jevConfig() {
    var info = jevInfo || {};
    return { auto: info.auto !== false, provider: (info.light || {}).provider || "", light: info.light || {}, strong: info.strong || {} };
  }
  function jevCandidate() {
    var draft = jevDraft || jevConfig();
    var pair = draft.auto ? ((jevInfo && jevInfo.discovery && jevInfo.discovery.suggested) || {}) : draft;
    return { auto: draft.auto, light: pair.light || {}, strong: pair.strong || {} };
  }
  function jevPairProblem(pair) {
    var light = pair.light || {}, strong = pair.strong || {};
    if (!light.name || !strong.name || !light.provider || !strong.provider) return "Choose an execution provider and two assigned models.";
    if (light.provider !== strong.provider) return "Both models must use the same execution provider.";
    if (light.name === strong.name) return "Choose two different models.";
    var assigned = jevChoices().get(light.provider);
    if (!assigned || !assigned.has(light.name) || !assigned.has(strong.name)) return "Both models must already be assigned to active agents.";
    return "";
  }
  function jevChanged() {
    var candidate = jevCandidate(), saved = jevConfig();
    return candidate.auto !== saved.auto || ["light", "strong"].some(function (t) { return modelKey(candidate[t]) !== modelKey(saved[t]); });
  }
  function providerLabel(id) {
    var p = ((modelsInfo && modelsInfo.providers) || []).filter(function (row) { return row.slug === id; })[0];
    return (p && p.name) || id;
  }

  function statusLine() {
    var info = jevInfo || {};
    if (!jevInfo || info.error) return info.error || "Reading Jev status…";
    var c = jevConfig(), problem = jevPairProblem(c);
    if (info.enabled) return (problem || !info.keySet) ? "Routing enabled; setup needs attention." : "Routing enabled.";
    return "Routing off.";
  }

  /* The one-line summary inside Settings > Agent models. */
  function renderModelsRow() {
    var el = $("jev-models-status");
    if (!el) return;
    var info = jevInfo || {};
    el.textContent = !jevInfo ? "Reading Jev status…" : info.error ? info.error
      : info.enabled ? ("On · light " + ((info.light || {}).name || "—") + " · strong " + ((info.strong || {}).name || "—"))
      : "Off";
  }

  function render() {
    renderModelsRow();
    var el = root();
    if (!el) return;
    var info = jevInfo || {}, loaded = !!jevInfo && !info.error;
    var draft = jevDraft || jevConfig(), candidate = jevCandidate(), choices = jevChoices();
    var busy = !!jevSaving || jevLoading, locked = busy || !loaded || !!info.enabled;
    var pairLocked = locked || modelsLoading && !modelsInfo;
    var problem = jevPairProblem(candidate), savedProblem = jevPairProblem(jevConfig());
    var changed = jevChanged(), canEnable = loaded && !(modelsLoading && !modelsInfo) && info.keySet && !savedProblem && !changed;
    var provider = draft.auto ? (candidate.light.provider || "") : (draft.provider || "");
    var providerIds = Array.from(new Set(Array.from(choices.keys()).concat(provider ? [provider] : [])));
    var month = info.month || {}, count = month.decisions || 0, unavailable = month.unavailable || 0;

    function modelSelect(tier, title) {
      var value = candidate[tier].name || "";
      var have = choices.get(provider) || new Set();
      var ids = Array.from(new Set([value].concat(Array.from(have)).filter(Boolean)));
      return '<label class="jev-field"><span class="set-eyebrow">' + title + '</span>' +
        '<select class="model-select" data-jev-model="' + tier + '" aria-label="Jev ' + tier + ' model"' +
        (pairLocked || draft.auto || !provider ? " disabled" : "") + '>' +
        '<option value="">Choose an assigned model</option>' +
        ids.map(function (id) {
          return '<option value="' + esc(id) + '"' + (id === value ? " selected" : "") + (!have.has(id) ? " disabled" : "") + ">" + esc(id) + "</option>";
        }).join("") + "</select></label>";
    }

    var feedback = jevError || (jevSaving === "refresh" ? "Refreshing Jev status…" : jevSaving ? "Saving Jev settings…" : jevSaid);
    var suggestion = draft.auto
      ? '<p class="jev-note">' + (candidate.light.name && !problem
          ? "Suggested light: " + esc(candidate.light.name) + " · strong: " + esc(candidate.strong.name) + ". Based on OpenRouter benchmark and price metadata."
          : esc((info.discovery && (info.discovery.error || info.discovery.reason)) || "Automatic suggestions need two suitable assigned OpenRouter models. Other providers are not classified by this discovery mode.")) + "</p>"
      : '<p class="jev-note">Choose the execution provider first, then the light and strong models. A provider needs two distinct assigned models to be selectable. Manual choices do not use benchmark scores.</p>';

    el.innerHTML =
      '<p class="jev-status" role="status" tabindex="-1" data-jev-status>' + esc(statusLine()) + "</p>" +
      '<div class="jev-feedback' + (jevError ? " is-error" : "") + '" role="status" aria-live="polite" tabindex="-1" data-jev-feedback' + (feedback ? "" : " hidden") + ">" + esc(feedback) + "</div>" +

      '<section class="jev-group" aria-labelledby="jev-key-heading">' +
        '<h3 id="jev-key-heading">1. Classifier key</h3>' +
        '<p class="jev-note">Use an OpenRouter or TypeSafe API key for Jev. Model-provider sign-ins are separate.</p>' +
        '<p data-jev-key-status>' + (info.keySet ? "A Jev key is saved." : loaded ? "No Jev key saved." : "Checking key status…") +
          (info.provider ? " Service: " + esc(info.provider) + "." : "") + "</p>" +
        '<label class="jev-field"><span class="set-eyebrow">Jev API key</span>' +
          '<input class="intg-in" type="password" autocomplete="off" spellcheck="false" data-jev-key aria-label="Jev API key"' +
          ' placeholder="' + (info.keySet ? "Paste a new key to replace the saved one" : "OpenRouter or TypeSafe key") + '"' + (locked ? " disabled" : "") + "></label>" +
        '<div class="jev-actions"><button type="button" class="model-refresh" data-jev-key-save' +
          (locked || !jevKeyDraft.trim() ? " disabled" : "") + ">" + (jevSaving === "key" ? "Checking key…" : info.keySet ? "Replace key" : "Save key") + "</button></div>" +
        '<p class="jev-note">Saving a key does not turn routing on. The key stays on this server and is never shown again.</p>' +
      "</section>" +

      '<section class="jev-group" aria-labelledby="jev-pair-heading">' +
        '<h3 id="jev-pair-heading">2. Routing models</h3>' +
        '<p class="jev-note">One light and one strong model. Both must already be assigned to active agents.</p>' +
        (info.enabled ? '<p class="jev-note">Turn routing off before editing the key or the model pair.</p>' : "") +
        (modelsInfo && modelsInfo.error ? '<p role="alert" class="jev-feedback is-error">' + esc(modelsInfo.error) + "</p>" : "") +
        '<label class="jev-field"><span class="set-eyebrow">Selection mode</span><select class="model-select" data-jev-mode aria-label="Jev selection mode"' + (pairLocked ? " disabled" : "") + ">" +
          '<option value="auto"' + (draft.auto ? " selected" : "") + ">Automatic OpenRouter suggestions</option>" +
          '<option value="manual"' + (!draft.auto ? " selected" : "") + ">Manual assigned models</option></select></label>" +
        suggestion +
        '<label class="jev-field"><span class="set-eyebrow">Execution provider</span><select class="model-select" data-jev-provider aria-label="Jev execution provider"' + (pairLocked || draft.auto ? " disabled" : "") + ">" +
          '<option value="">Choose an execution provider</option>' +
          providerIds.map(function (id) {
            var n = (choices.get(id) || new Set()).size;
            return '<option value="' + esc(id) + '"' + (id === provider ? " selected" : "") + (n < 2 ? " disabled" : "") + ">" +
              esc(providerLabel(id)) + " · " + n + " model" + (n === 1 ? "" : "s") + "</option>";
          }).join("") + "</select></label>" +
        '<div class="jev-models">' + modelSelect("light", "Light model") + modelSelect("strong", "Strong model") + "</div>" +
        (problem ? '<p class="jev-note" data-jev-pair-problem>' + esc(problem) + "</p>" : "") +
        '<div class="jev-actions"><button type="button" class="model-refresh" data-jev-config-save' +
          (pairLocked || !!problem || !changed ? " disabled" : "") + ">" + (jevSaving === "config" ? "Saving…" : "Save setup") + "</button>" +
          '<button type="button" class="model-refresh" data-open-models>Manage models</button>' +
          '<button type="button" class="model-refresh" data-jev-reload' + (busy || modelsLoading ? " disabled" : "") + ">Refresh status</button></div>" +
      "</section>" +

      '<section class="jev-group" aria-labelledby="jev-enable-heading"><h3 id="jev-enable-heading">3. Routing execution</h3>' +
        '<div class="jev-actions"><button type="button" class="model-refresh" data-jev-toggle' +
          (busy || (!info.enabled && !canEnable) ? " disabled" : "") + ">" +
          (jevSaving === "toggle" ? "Saving…" : info.enabled ? "Turn routing off" : "Enable routing") + "</button></div>" +
        (!info.enabled ? '<p class="jev-note">' + (!info.keySet ? "Save a Jev key first. " : "") + (savedProblem ? "Save a valid model pair before enabling. " : "") +
          (changed ? "Save your setup changes first. " : "") + "Enabled routing applies to dashboard chats with agents on the pair's provider.</p>" : "") +
        '<p class="jev-note">Past 30 days: ' + Number(count) + " successful decisions · " + Number(unavailable) + " unavailable." +
          (month.avg_latency_ms != null ? " Average decision time " + esc(month.avg_latency_ms) + " ms." : "") + "</p>" +
        (!count && !unavailable ? '<p class="jev-note">No routing decisions recorded in this period. Configuration alone does not prove execution.</p>' : "") +
      "</section>";

    var input = el.querySelector("[data-jev-key]");
    if (input && jevKeyDraft) input.value = jevKeyDraft;
  }

  function refreshJevStatus() {
    if (jevSaving || jevLoading || modelsLoading) return;
    jevSaving = "refresh"; jevError = ""; jevSaid = ""; render();
    post("/api/jev/discover", {}).catch(function () { return { ok: false, error: "Jev status could not be refreshed." }; }).then(function (result) {
      jevSaving = "";
      if (result && result.ok) loadModels(true);
      else jevError = (result && result.error) || "Jev status could not be refreshed.";
      render();
    });
  }

  function saveJev(kind) {
    if (jevSaving || !jevInfo || jevInfo.error) return;
    var path = "/api/jev/settings", body;
    if (kind === "key") {
      if (jevInfo.enabled || !jevKeyDraft.trim()) return;
      path = "/api/jev/key"; body = { key: jevKeyDraft.trim() };
    } else if (kind === "config") {
      if (jevInfo.enabled || (modelsLoading && !modelsInfo) || jevPairProblem(jevCandidate()) || !jevChanged()) return;
      body = Object.assign({}, jevCandidate(), { enabled: false });
    } else {
      if (!jevInfo.enabled && ((modelsLoading && !modelsInfo) || !jevInfo.keySet || jevPairProblem(jevConfig()) || jevChanged())) return;
      var saved = jevConfig();
      body = { enabled: !jevInfo.enabled, auto: saved.auto, light: saved.light, strong: saved.strong };
    }
    jevSaving = kind; jevError = ""; jevSaid = ""; render();
    post(path, body).catch(function () { return { ok: false, error: "Jev settings could not be saved." }; }).then(function (result) {
      jevSaving = "";
      if (result && result.ok) {
        jevInfo = result;
        if (kind === "key") jevKeyDraft = "";
        jevDraft = null;
        jevSaid = kind === "key" ? "Jev key saved." : kind === "config" ? "Jev setup saved. Routing is off." : result.enabled ? "Jev routing enabled." : "Jev routing is off.";
      } else jevError = (result && result.error) || "Jev settings could not be saved.";
      render();
      var el = root();
      var target = el && el.querySelector(jevError ? "[data-jev-feedback]" : "[data-jev-status]");
      if (target) target.focus({ preventScroll: true });
    });
  }

  function openSection(name) {
    var item = document.querySelector('.set-rail-item[data-set="' + name + '"]');
    if (item) item.click();
  }

  document.addEventListener("click", function (event) {
    var t = event.target;
    if (!t.closest) return;
    if (t.closest('.set-rail-item[data-set="jev"]')) { jevSaid = ""; jevError = ""; loadModels(false); return; }
    if (t.closest('.set-rail-item[data-set]')) { jevKeyDraft = ""; jevError = ""; return; }
    if (t.closest("[data-open-jev]")) { openSection("jev"); return; }
    if (t.closest("[data-open-models]")) { openSection("models"); return; }
    if (t.closest("[data-jev-key-save]")) { saveJev("key"); return; }
    if (t.closest("[data-jev-config-save]")) { saveJev("config"); return; }
    if (t.closest("[data-jev-toggle]")) { saveJev("toggle"); return; }
    if (t.closest("[data-jev-reload]")) { refreshJevStatus(); return; }
  });

  document.addEventListener("input", function (event) {
    var key = event.target.closest && event.target.closest("[data-jev-key]");
    if (!key) return;
    jevKeyDraft = key.value;
    var button = root() && root().querySelector("[data-jev-key-save]");
    if (button) button.disabled = !!jevSaving || jevLoading || !jevInfo || !!jevInfo.error || !!jevInfo.enabled || !jevKeyDraft.trim();
  });

  document.addEventListener("change", function (event) {
    var field = event.target.closest && event.target.closest("[data-jev-mode],[data-jev-provider],[data-jev-model]");
    if (!field) return;
    if (jevSaving || !jevInfo || jevInfo.enabled) return;
    var current = jevDraft || jevConfig();
    jevDraft = Object.assign({}, current, { light: Object.assign({}, current.light), strong: Object.assign({}, current.strong) });
    if (field.hasAttribute("data-jev-mode")) jevDraft.auto = field.value === "auto";
    else if (field.hasAttribute("data-jev-provider")) { jevDraft.provider = field.value; jevDraft.light = {}; jevDraft.strong = {}; }
    else jevDraft[field.dataset.jevModel] = { name: field.value, provider: jevDraft.provider };
    jevError = ""; jevSaid = "";
    var selector = field.hasAttribute("data-jev-mode") ? "[data-jev-mode]" : field.hasAttribute("data-jev-provider") ? "[data-jev-provider]" : '[data-jev-model="' + field.dataset.jevModel + '"]';
    render();
    var again = root() && root().querySelector(selector);
    if (again) again.focus({ preventScroll: true });
  });

  /* An agent model change elsewhere can change which pairs are valid. */
  document.addEventListener("scylax:models-changed", function () { loadModels(false); });

  window.ScylaxJev = { reload: function () { loadModels(false); }, state: function () { return jevInfo; } };
  loadModels(false);
})();
