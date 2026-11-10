/* Admin view: switch dashboard sections on and off. dashboard_sections.py stores the choice.

   This file loads straight after the navigation markup, so it can hide switched-off sections
   before the first paint. The view itself is drawn the first time it is opened. */
(function () {
  "use strict";

  var sections = [];
  var busy = false;
  var saveMessageTimer = null;

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function applyToMenus() {
    var off = window.__SECTIONS_OFF__ = window.__SECTIONS_OFF__ || [];
    document.querySelectorAll("#nav-tabs [data-nav]").forEach(function (item) {
      item.hidden = off.indexOf(item.getAttribute("data-nav")) >= 0;
    });
    // A Tools button that opens an empty menu would be a dead end.
    var toolsGroup = document.getElementById("nav-tools-group");
    if (toolsGroup) toolsGroup.hidden = !toolsGroup.querySelector("[data-nav]:not([hidden])");
  }

  function showSaved(text) {
    var el = document.getElementById("admin-saved");
    if (!el) return;
    el.textContent = text;
    el.classList.add("on");
    clearTimeout(saveMessageTimer);
    saveMessageTimer = setTimeout(function () { el.classList.remove("on"); }, 1800);
  }

  function showError(text) {
    var el = document.getElementById("admin-error");
    if (!el) return;
    el.textContent = text || "";
    el.hidden = !text;
  }

  function render() {
    var host = document.getElementById("admin-sections");
    if (!host) return;
    var groups = [];
    sections.forEach(function (section) {
      if (groups.indexOf(section.group) < 0) groups.push(section.group);
    });
    host.innerHTML = groups.map(function (group) {
      return '<section class="set-panel admin-panel"><header class="set-panel-head"><h2>' + escapeHtml(group) +
        '</h2></header><div class="admin-rows">' +
        sections.filter(function (section) { return section.group === group; }).map(function (section) {
          return '<label class="admin-row"><span class="admin-row-name">' + escapeHtml(section.label) +
            '</span><span class="admin-row-state">' + (section.enabled ? "On" : "Off") +
            '</span><input type="checkbox" role="switch" data-admin-section="' + escapeHtml(section.id) + '"' +
            (section.enabled ? " checked" : "") + (busy ? " disabled" : "") +
            '><span class="admin-switch" aria-hidden="true"></span></label>';
        }).join("") + "</div></section>";
    }).join("");
  }

  function readResponse(response) {
    return response.json().then(function (data) {
      if (!response.ok) throw new Error(data.error || "The change could not be saved");
      return data;
    });
  }

  function accept(data) {
    sections = Array.isArray(data.sections) ? data.sections : [];
    window.__SECTIONS_OFF__ = sections
      .filter(function (section) { return !section.enabled; })
      .map(function (section) { return section.id; });
    applyToMenus();
    render();
  }

  function load() {
    showError("");
    fetch("/api/admin/sections", { cache: "no-store" }).then(readResponse).then(accept).catch(function (error) {
      showError(error.message || "Sections could not be loaded");
    });
  }

  function change(id, enabled) {
    busy = true;
    showError("");
    render();
    fetch("/api/admin/sections", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: id, enabled: enabled })
    }).then(readResponse).then(function (data) {
      busy = false;
      accept(data);
      showSaved(enabled ? "Section on" : "Section off");
    }).catch(function (error) {
      // The switch goes back to the state the server still holds.
      busy = false;
      render();
      showError(error.message || "The change could not be saved");
    });
  }

  document.addEventListener("change", function (event) {
    var input = event.target.closest && event.target.closest("[data-admin-section]");
    if (input && !busy) change(input.getAttribute("data-admin-section"), input.checked);
  });
  document.addEventListener("scylax:view", function (event) {
    if (event.detail === "admin") load();
  });

  applyToMenus();
})();
