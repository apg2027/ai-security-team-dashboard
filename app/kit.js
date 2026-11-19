/* Scylax starter UI kit (/kit): shell behaviour, no framework. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const app = $("#app");

  // The crew. Portraits are always head crops (.k-face).
  const CREW = [
    { name: "Scylax", role: "Lead", img: "/avatar-default-sm.webp", status: "online", emoji: "🛡️", doing: "Watching 3 alerts" },
    { name: "Assistant", role: "Comms", img: "/avatar-assistant-sm.webp", status: "online", emoji: "📬", doing: "Sorting your inbox" },
    { name: "Dev", role: "Engineering", img: "/avatar-dev-sm.webp", status: "busy", emoji: "🛠️", doing: "Fixing a build" },
    { name: "Research", role: "Analysis", img: "/avatar-research-sm.webp", status: "away", emoji: "🔍", doing: "Back at 9:00" },
  ];
  const face = (a, size) =>
    `<span class="k-face" data-status="${a.status}"${size ? ` style="width:${size}px;height:${size}px"` : ""}><img src="${a.img}" alt=""></span>`;

  $("#team").innerHTML = CREW.map(a =>
    `<div class="k-member">${face(a)}<div><b>${a.name} <span aria-hidden="true">${a.emoji}</span></b><small>${a.doing}</small></div></div>`).join("");

  $("#agent-cards").innerHTML = CREW.map(a => `
    <div class="k-card" style="padding:22px;gap:14px;min-height:0">
      <div style="display:flex;align-items:center;gap:14px">${face(a, 64)}<div><b style="font-size:18px">${a.name}</b><br><small style="color:var(--k-text-3)">${a.role}</small></div></div>
      <div style="color:var(--k-text-2)">${a.emoji} ${a.doing}</div>
      <div style="display:flex;gap:8px;margin-top:auto"><button class="k-btn k-btn-secondary k-btn-sm" data-drawer-toggle>Message</button><button class="k-btn k-btn-outline k-btn-sm">Profile</button></div>
    </div>`).join("");

  $("#hero-art").innerHTML = [
    face(CREW[0]), `<span class="swatch" style="background:#ffe1f3">🛡️</span>`, face(CREW[1]),
    `<span class="swatch" style="background:#dff6ff">⚡</span>`, face(CREW[2]), face(CREW[3]),
  ].join("");

  const TOKENS = ["--k-bg", "--k-surface", "--k-surface-2", "--k-text", "--k-text-2", "--k-primary", "--k-nav-active", "--k-success", "--k-warn", "--k-danger"];
  function paintSwatches() {
    const cs = getComputedStyle(document.documentElement);
    $("#swatches").innerHTML = TOKENS.map(t => {
      const v = cs.getPropertyValue(t).trim();
      return `<div class="k-swatch"><i style="background:${v}"></i><span>${t.replace("--k-", "")}<code>${v}</code></span></div>`;
    }).join("");
  }
  paintSwatches();

  // Section panel contents per rail section
  const PANELS = {
    home: { title: "Home", nav: [["i-home", "Overview"], ["i-clock", "Activity"]], recents: true },
    agents: { title: "Agents", nav: [["i-agents", "Crew"], ["i-book", "Profiles"], ["i-sliders", "Setup"]], list: CREW.map(a => a.name) },
    build: { title: "Kit", nav: [["i-build", "Tokens", "tokens"], ["i-book", "Type", "type"], ["i-plus", "Buttons", "buttons"], ["i-list", "Tabs & toggles", "tabs"], ["i-sliders", "Forms", "forms"], ["i-work", "Cards", "cards"], ["i-panel", "Overlays", "overlays"]] },
    apps: { title: "Apps", nav: [["i-home", "Library"], ["i-plug", "Integrations"]], recents: true },
    work: { title: "Projects", nav: [["i-work", "All projects"], ["i-clock", "Missions"], ["i-alert", "Approvals"]] },
  };
  const RECENTS = [["Rotate Azure keys", "2h ago · Gate", false], ["Phishing sweep", "Yesterday · Watch", false], ["Nightly backup check", "Failed", true]];

  function renderPanel(key) {
    const p = PANELS[key];
    $("#panel-title").textContent = p.title;
    let html = `<nav class="k-nav" data-seg>` + p.nav.map(([ic, label, anchor], i) =>
      `<a href="#${anchor || ""}" ${i === 0 ? 'aria-current="true"' : ""} ${anchor ? `data-anchor="${anchor}"` : ""}><svg><use href="#${ic}"/></svg>${label}</a>`).join("") + `</nav>`;
    if (p.recents) {
      html += `<div class="k-panel-sep"></div><div class="k-recents-head">Recents <a href="#">See all ›</a></div>` +
        RECENTS.map(([t, m, bad]) => `<a class="k-recent" href="#"><b>${t}</b><small>${bad ? `<span class="bad">${m}</span>` : m}</small></a>`).join("");
    }
    if (p.list) html += `<div class="k-panel-sep"></div>` + p.list.map(n => `<a class="k-recent" href="#"><b>${n}</b></a>`).join("");
    $("#panel-body").innerHTML = html;
  }

  function go(key) {
    if (!PANELS[key]) return;
    $$(".k-rail-item").forEach(b => b.dataset.go === key ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
    $$(".k-page").forEach(s => s.classList.toggle("is-active", s.dataset.page === key));
    renderPanel(key);
    $("#main").scrollTop = 0;
    try { localStorage.setItem("k-page", key); } catch {}
  }

  // One delegated click handler for the whole kit
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-go],[data-open],[data-close],[data-drawer-toggle],[data-toast],[data-switch],[data-seg] > *,[data-seg] a,[data-anchor]");
    if (!t) return;
    if (t.dataset.go) { e.preventDefault(); go(t.dataset.go); document.getElementById("account-menu").hidePopover?.(); }
    if (t.dataset.open) { document.getElementById("account-menu").hidePopover?.(); $$("dialog[open]").forEach(d => d.close()); document.getElementById(t.dataset.open).showModal(); }
    if (t.hasAttribute("data-close")) t.closest("dialog").close();
    if (t.hasAttribute("data-drawer-toggle")) {
      const open = app.dataset.drawer !== "open";
      app.dataset.drawer = open ? "open" : "closed";
      if (open) setTimeout(() => $("#ask").focus(), 250);
    }
    if (t.dataset.toast) toast(t.dataset.toast);
    if (t.hasAttribute("data-switch")) {
      const on = t.getAttribute("aria-checked") !== "true";
      t.setAttribute("aria-checked", on);
      if (t.closest("#settings")) $("#tfa").textContent = on ? "On" : "Off";
      if (t.hasAttribute("data-annual")) $$("[data-price]").forEach(p => { p.firstChild.textContent = "£" + (on ? Math.round(p.dataset.price * 10 / 12) : p.dataset.price); });
    }
    const group = t.parentElement?.closest("[data-seg]");
    if (group && t.parentElement === group) {
      e.preventDefault();
      [...group.children].forEach(c => {
        const on = c === t;
        if (c.getAttribute("role") === "tab") c.setAttribute("aria-selected", on);
        else on ? c.setAttribute("aria-current", "true") : c.removeAttribute("aria-current");
      });
      if (t.dataset.anchor) document.getElementById(t.dataset.anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

  // Click outside a modal closes it
  $$("dialog").forEach(d => d.addEventListener("click", e => { if (e.target === d) d.close(); }));

  $("#collapse").addEventListener("click", () => { app.dataset.panel = app.dataset.panel === "closed" ? "open" : "closed"; });

  $("#theme").addEventListener("click", () => {
    const light = document.documentElement.dataset.theme !== "light";
    document.documentElement.dataset.theme = light ? "light" : "dark";
    try { localStorage.setItem("k-theme", light ? "light" : "dark"); } catch {}
    paintSwatches();
  });

  let toastTimer;
  function toast(text) {
    $("#toast-text").textContent = text;
    $("#toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 2600);
  }

  // Composer: send button lights up when there is text; a canned reply shows the typing state
  const ask = $("#ask"), send = $("#send"), chat = $("#chat");
  ask.addEventListener("input", () => send.classList.toggle("ready", ask.value.trim() !== ""));
  $("#composer").addEventListener("submit", e => {
    e.preventDefault();
    const text = ask.value.trim();
    if (!text) return;
    const me = document.createElement("div");
    me.className = "k-msg me"; me.textContent = text;
    const typing = document.createElement("div");
    typing.className = "k-typing"; typing.innerHTML = "<span></span><span></span><span></span>";
    chat.append(me, typing);
    ask.value = ""; send.classList.remove("ready");
    chat.scrollTop = chat.scrollHeight;
    setTimeout(() => {
      typing.remove();
      const reply = document.createElement("div");
      reply.className = "k-msg"; reply.textContent = "On it. I'll post updates in Projects as the crew works. 🚀";
      chat.append(reply); chat.scrollTop = chat.scrollHeight;
    }, 900);
  });

  // Restore per-viewer conveniences
  try {
    const th = localStorage.getItem("k-theme");
    if (th) { document.documentElement.dataset.theme = th; paintSwatches(); }
    go(localStorage.getItem("k-page") || "home");
  } catch { go("home"); }
})();
