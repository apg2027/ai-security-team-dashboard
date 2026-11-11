/* agent-watch.js — ported from Alfred (server/ui/agent-watch.js). Backs the office's
   "▸ Watch" button (office.js) via window.__scylaxAgentWatch; feed is /api/agents/activity. */
/* Read-only profile activity from every runtime session, independent of tasks and missions.
   The server strips credentials and terminal controls. Poll only while visible;
   message-ID cursors avoid replaying activity, including simultaneous sessions. */
(function () {
  'use strict';
  var POLL_MS = 2000, MAX = 4;
  var wins = new Map();
  var stack = 96;

  function getJSON(url) {
    return fetch(url, { cache: 'no-store', credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) { var e = new Error(url + ' → ' + r.status); e.status = r.status; throw e; }
      return r.json();
    });
  }
  function seatFor(code) {
    var NX = window.NX;
    try { return (NX && NX.byCode && NX.byCode(code)) || null; } catch (e) { return null; }
  }
  function ago(ts) {
    var s = Math.max(0, Math.round(Date.now() / 1000 - (ts || 0)));
    return s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + 'm' : Math.round(s / 3600) + 'h';
  }

  function makeTerm(w) {
    // Activity is text, never an executable terminal stream or HTML.
    w.pre = document.createElement('pre');
    w.pre.className = 'agent-watch-pre';
    w.body.appendChild(w.pre);
  }

  function clear(w) {
    w.shown = '';
    w.pre.textContent = '';
  }

  function feed(w, text) {
    if (text === w.shown) return;
    var pinned = w.pre.scrollHeight - w.pre.scrollTop - w.pre.clientHeight < 24;
    w.pre.textContent = text;
    if (pinned) w.pre.scrollTop = w.pre.scrollHeight;
    w.shown = text;
  }

  function sourceLabel(source) {
    return ({ api_server: 'Chat', cron: 'Scheduled job', kanban: 'Kanban', cli: 'Terminal' })[source]
      || String(source || 'Runtime').replace(/[_-]/g, ' ');
  }

  function apply(w, data) {
    if (data.reset) { w.events.clear(); clear(w); }
    w.available = data.available;
    w.notice = data.notice || '';
    if (!data.available) return;
    w.located = true;
    w.cursor = data.cursor;
    (data.events || []).forEach(function (event) { w.events.set(event.id, event); });
    while (w.events.size > 400) w.events.delete(w.events.keys().next().value);
    var events = Array.from(w.events.values()).sort(function (a, b) { return a.at - b.at; });
    var labels = { 'tool.started': 'Tool requested', 'tool.finished': 'Tool returned', 'tool.failed': 'Tool failed', 'runtime.activity': 'Activity' };
    feed(w, events.map(function (event) {
      var stamp = new Date(event.at * 1000).toLocaleTimeString();
      var label = labels[event.kind] || (event.role === 'user' ? 'Request' : 'Agent');
      return '[' + stamp + ' · ' + sourceLabel(event.source) + '] ' + label + (event.tool ? ' · ' + event.tool : '')
        + '\r\n' + (event.text || '') + '\r\n\r\n';
    }).join(''));
    var latest = events[events.length - 1];
    w.lastAt = latest && latest.at;
    w.stepEl.textContent = latest ? sourceLabel(latest.source) + (latest.session_title ? ' · ' + latest.session_title : '') : 'All agent activity';
    w.stepEl.title = w.stepEl.textContent;
  }

  function status(w) {
    var state, text;
    if (w.err) { state = 'error'; text = 'Activity connection lost — retrying'; }
    else if (w.available === false) { state = 'error'; text = w.notice || 'Runtime activity is unavailable — retrying'; }
    else if (!w.located) { state = 'wait'; text = 'Connecting to ' + w.short + '’s activity…'; }
    else if (!w.events.size) { state = 'empty'; text = 'No recorded activity yet. Watching for messages and actions from this agent.'; }
    else { state = 'live'; text = 'Watching all sessions · last recorded activity ' + ago(w.lastAt) + ' ago'; }
    w.el.dataset.state = state;
    if (w.foot.textContent !== text) w.foot.textContent = text;
  }

  function schedule(w, more) {
    if (w.alive) w.timer = setTimeout(function () { tick(w); }, more ? 0 : POLL_MS);
  }

  function tick(w) {
    if (!w.alive) return;
    if (document.hidden) return schedule(w);
    var more = false;
    var url = '/api/agents/activity?agent=' + encodeURIComponent(w.code);
    if (w.cursor != null) url += '&after=' + encodeURIComponent(w.cursor);
    getJSON(url).then(function (data) {
      if (!w.alive) return;
      apply(w, data);
      more = data.more;
      w.err = 0;
    }, function () { w.err++; }).then(function () {
      if (w.alive) { status(w); schedule(w, more); }
    });
  }

  function front(w) { w.el.style.zIndex = String(++stack); }

  function expandedOffice() {
    return document.querySelector('.city3d-shell:is(:fullscreen, .office-expanded)');
  }

  function drag(w) {
    var head = w.el.querySelector('.agent-watch-head'), from = null;
    head.addEventListener('pointerdown', function (e) {
      front(w);
      if (e.target.closest('button') || matchMedia('(max-width:640px)').matches) return;
      var r = w.el.getBoundingClientRect();
      from = { x: e.clientX - r.left, y: e.clientY - r.top };
      head.setPointerCapture(e.pointerId);
      w.el.classList.add('is-dragging');
    });
    head.addEventListener('pointermove', function (e) {
      if (!from) return;
      var maxX = window.innerWidth - 80, maxY = window.innerHeight - 48;
      w.el.style.left = Math.max(-w.el.offsetWidth + 80, Math.min(maxX, e.clientX - from.x)) + 'px';
      w.el.style.top = Math.max(0, Math.min(maxY, e.clientY - from.y)) + 'px';
    });
    var end = function () { from = null; w.el.classList.remove('is-dragging'); };
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
  }

  function close(key) {
    var w = wins.get(key);
    if (!w) return;
    w.alive = false;
    clearTimeout(w.timer);
    var hadFocus = w.el.contains(document.activeElement);
    w.el.remove();
    wins.delete(key);
    /* hand focus to the window now on top, so Esc keeps closing them one by one */
    var next = null;
    wins.forEach(function (v) { if (!next || +v.el.style.zIndex > +next.el.style.zIndex) next = v; });
    if (next && (hadFocus || document.activeElement === document.body)) next.el.focus({ preventScroll: true });
  }

  function open(code) {
    var seat = seatFor(code);
    var key = String(seat ? seat.code : code || '').toUpperCase();
    if (!key) return null;
    var have = wins.get(key);
    if (have) { front(have); have.el.focus(); return have.el; }
    if (wins.size >= MAX) close(wins.keys().next().value);

    var el = document.createElement('section');
    el.className = 'agent-watch';
    el.tabIndex = -1;
    el.setAttribute('role', 'dialog');
    el.innerHTML = '<header class="agent-watch-head">'
      + '<span class="agent-watch-dot" aria-hidden="true"></span>'
      + '<div class="agent-watch-who"><small></small><h3></h3></div>'
      + '<button type="button" class="agent-watch-chat">Chat</button>'
      + '<button type="button" class="agent-watch-close" aria-label="Close" title="Close">×</button>'
      + '</header><p class="agent-watch-step"></p><div class="agent-watch-body"></div>'
      + '<footer class="agent-watch-foot" role="status" aria-live="polite"></footer>';
    var name = seat ? seat.name : key;
    var w = { key: key, code: key, short: seat ? (seat.short || seat.name) : key, el: el, alive: true,
              err: 0, shown: '', cursor: null, events: new Map(), located: false, available: null,
              body: el.querySelector('.agent-watch-body'), stepEl: el.querySelector('.agent-watch-step'),
              foot: el.querySelector('.agent-watch-foot') };
    el.setAttribute('aria-label', 'What ' + name + ' is doing');
    el.querySelector('small').textContent = 'Watching · ' + key;
    el.querySelector('h3').textContent = name;
    el.querySelector('.agent-watch-close').addEventListener('click', function () { close(key); });
    el.querySelector('.agent-watch-chat').addEventListener('click', function () { window.__scylaxAgentChat?.open(key); });
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close(key);
    });

    var i = wins.size;
    el.style.left = Math.max(12, Math.min(window.innerWidth - 580, 96 + i * 28)) + 'px';
    el.style.top = (88 + i * 28) + 'px';
    (expandedOffice() || document.body).appendChild(el);
    wins.set(key, w);
    front(w);
    makeTerm(w);
    drag(w);
    status(w);
    tick(w);
    el.focus({ preventScroll: true });
    return el;
  }

  window.__scylaxAgentWatch = {
    open: open, close: close,
    list: function () {
      return Array.from(wins.values()).map(function (w) {
        return { code: w.code, cursor: w.cursor, state: w.el.dataset.state, shown: w.shown };
      });
    }
  };

  // The desk and Watch share the same chat entry point.
  if (!window.__scylaxAgentChat) {
    window.__scylaxAgentChat = {
      open: function (code) {
        var key = String(code || '').toLowerCase();
        if (key && expandedOffice() && window.openScylaxConversation) {
          window.openScylaxConversation(key);
          return;
        }
        if (!key || typeof window.showView !== 'function') return;
        window.showView('chat');
        if (typeof window.loadChat === 'function') window.loadChat(key);
        var input = document.getElementById('chat-text');
        if (input) input.focus();
      }
    };
  }
})();
