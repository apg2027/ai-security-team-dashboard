/* "Meet your AI security team" - the one-minute introduction on the Agents page.
 *
 * Any element with data-team-intro opens the player (add data-team-intro-at="<seconds>" to
 * start at an agent). The banner shrinks to a single line once the video has been played or
 * hidden, and that choice is remembered per browser. The agent list mirrors the film's
 * storyboard (chibi_bots_1min_video/improved/storyboard_elevenlabs.json); if the film is
 * re-cut, update the start times here.
 */
(function () {
  "use strict";

  var AGENTS = [
    { name: "Signal",  role: "Threat intelligence",       at: 0,      colour: "#F6BE58" },
    { name: "Scout",   role: "Cloud security",            at: 7.625,  colour: "#62D6CE" },
    { name: "Gate",    role: "Identity security",         at: 13.625, colour: "#8CB8F4" },
    { name: "Watch",   role: "Detection engineering",     at: 19.625, colour: "#BC9AF2" },
    { name: "Relay",   role: "Incident response",         at: 25.625, colour: "#F08D87" },
    { name: "Trace",   role: "AI product security",       at: 31.625, colour: "#75D7ED" },
    { name: "Patch",   role: "Code & pipeline security",  at: 37.625, colour: "#93D293" },
    { name: "Proof",   role: "Security verification",     at: 43.625, colour: "#9CBCE9" },
    { name: "Ledger",  role: "Compliance & audit",        at: 49.625, colour: "#E6D49F" },
    { name: "Steward", role: "Risk management",           at: 60.167, colour: "#DEAA81" }
  ];
  var STORE_KEY = "scylax.teamIntro.compact";

  var banner = document.getElementById("ti-banner");
  var toggle = document.getElementById("ti-toggle");
  var chips = document.getElementById("ti-chips");
  var dialog = document.getElementById("ti-dialog");
  var video = document.getElementById("ti-video");
  var list = document.getElementById("ti-chapters");
  var closeButton = document.getElementById("ti-close");
  if (!dialog || !video || !list) return;

  function stamp(seconds) {
    var s = Math.floor(seconds);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  function remember(value) {
    try {
      if (value) localStorage.setItem(STORE_KEY, "1");
      else localStorage.removeItem(STORE_KEY);
    } catch (_) { /* Storage blocked: the banner just stays as it is for this visit. */ }
  }

  function setCompact(compact, save) {
    if (!banner) return;
    banner.classList.toggle("is-compact", compact);
    if (toggle) {
      toggle.textContent = compact ? "Show" : "Hide";
      toggle.setAttribute("aria-expanded", String(!compact));
      toggle.setAttribute("aria-label", compact ? "Show the introduction banner" : "Shrink the introduction banner");
    }
    if (save) remember(compact);
  }

  // Agent chips on the banner and the chapter list in the player.
  AGENTS.forEach(function (agent) {
    if (chips) {
      var li = document.createElement("li");
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "ti-chip";
      chip.setAttribute("data-team-intro", "");
      chip.setAttribute("data-team-intro-at", String(agent.at));
      chip.style.setProperty("--agent", agent.colour);
      chip.title = agent.role;
      chip.setAttribute("aria-label", "Play " + agent.name + ", " + agent.role);
      chip.textContent = agent.name;
      li.appendChild(chip);
      chips.appendChild(li);
    }
    var item = document.createElement("li");
    var jump = document.createElement("button");
    jump.type = "button";
    jump.className = "ti-chapter";
    jump.style.setProperty("--agent", agent.colour);
    jump.dataset.at = String(agent.at);
    jump.innerHTML = '<span class="ti-dot" aria-hidden="true"></span>' +
      '<span class="ti-chapter-text"><b></b><small></small></span><span class="ti-time"></span>';
    jump.querySelector("b").textContent = agent.name;
    jump.querySelector("small").textContent = agent.role;
    jump.querySelector(".ti-time").textContent = stamp(agent.at);
    item.appendChild(jump);
    list.appendChild(item);
  });
  var chapterButtons = Array.prototype.slice.call(list.querySelectorAll(".ti-chapter"));

  function seek(at) {
    var go = function () {
      try { video.currentTime = at; } catch (_) { /* Not seekable yet. */ }
      var playing = video.play();
      if (playing && playing.catch) playing.catch(function () { /* Autoplay refused: the controls are there. */ });
    };
    if (video.readyState >= 1) go();
    else {
      video.addEventListener("loadedmetadata", go, { once: true });
      video.preload = "auto";
      video.load();
    }
  }

  function open(at) {
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    seek(at || 0);
    setCompact(true, true);
  }

  function markCurrent() {
    var t = video.currentTime || 0;
    var current = 0;
    AGENTS.forEach(function (agent, i) { if (t + 0.05 >= agent.at) current = i; });
    chapterButtons.forEach(function (button, i) {
      if (i === current) button.setAttribute("aria-current", "true");
      else button.removeAttribute("aria-current");
    });
  }

  document.addEventListener("click", function (event) {
    var trigger = event.target.closest("[data-team-intro]");
    if (!trigger) return;
    event.preventDefault();
    open(parseFloat(trigger.getAttribute("data-team-intro-at")) || 0);
  });

  list.addEventListener("click", function (event) {
    var jump = event.target.closest(".ti-chapter");
    if (jump) seek(parseFloat(jump.dataset.at) || 0);
  });

  if (toggle) toggle.addEventListener("click", function () {
    setCompact(!banner.classList.contains("is-compact"), true);
  });
  if (closeButton) closeButton.addEventListener("click", function () { dialog.close(); });
  // A click on the backdrop (the dialog element itself, outside its content) closes it.
  dialog.addEventListener("click", function (event) { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", function () { video.pause(); });
  video.addEventListener("timeupdate", markCurrent);
  video.addEventListener("seeked", markCurrent);

  var compact = false;
  try { compact = localStorage.getItem(STORE_KEY) === "1"; } catch (_) { /* Default: full banner. */ }
  setCompact(compact, false);
  markCurrent();
})();
