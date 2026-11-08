/* Spatial mode adapter.

   The Spatial scripts (hands.js, holo*.js) were written against Alfred's dashboard and speak its
   API: /api/missions, /api/docs, /api/chat ... Jarvis stores the same things under different
   names and shapes (the Work board, the Library shelves, /api/chat/send ...). This file is the
   one place that knows both. The ported scripts call SPX.get / SPX.post / SPX.fetch instead of
   fetch(), and everything below turns the Alfred request into a Jarvis one and the Jarvis answer
   back into the shape the script expects.

   Nothing here changes how the rest of Jarvis talks to its server, and no Jarvis page loads this
   file until Spatial mode (or the hand cursor) is actually used. */
(function () {
  'use strict';
  if (window.SPX) return;

  var json = function (r) { return r.json().catch(function () { return {}; }); };
  var text = function (r) { return r.text().catch(function () { return ''; }); };
  var base = { cache: 'no-store', credentials: 'same-origin' };
  var enc = encodeURIComponent;

  /* A document id in Alfred is one string. Jarvis addresses a document as shelf + file name. */
  var docId = function (agent, file) { return agent + '::' + file; };
  var splitDoc = function (id) { var i = String(id || '').indexOf('::'); return i < 0 ? { agent: '', file: String(id || '') } : { agent: id.slice(0, i), file: id.slice(i + 2) }; };

  /* ---- crew ------------------------------------------------------------------------------- */
  function roster() { return window.NX && NX.roster ? NX.roster() : []; }
  var keyOf = function (code) {
    var want = String(code || '').toLowerCase();
    var a = roster().filter(function (x) { return [x.key, x.code, x.name, x.short].some(function (v) { return String(v || '').toLowerCase() === want; }); })[0];
    return a ? (a.key || a.code) : String(code || '');
  };

  /* ---- missions: Jarvis groups Work cards into swarms; Alfred's missions carry a status, a name,
          a team and steps. The status is derived from the cards, the same way the Work board's own
          mission rows read them. ---------------------------------------------------------------- */
  function missionOf(m) {
    var steps = m.steps || [];
    var by = function (st) { return steps.some(function (s) { return s.status === st; }); };
    var status = !steps.length ? 'planning'
      : by('blocked') ? 'blocked'
      : steps.every(function (s) { return s.status === 'done'; }) ? 'delivered'
      : by('review') && !by('running') ? 'review'
      : by('running') || by('done') ? 'running' : 'planning';
    var goal = String(m.goal || '').trim();
    var team = [];
    steps.forEach(function (s) { if (s.assignee && !team.some(function (t) { return t.agent === s.assignee; })) team.push({ agent: s.assignee }); });
    return {
      id: m.id, name: (m.name || goal.split('\n')[0]).slice(0, 90) || m.id, objective: goal, status: status,
      steps: steps, team: team, created_at: m.created_at || 0, started_at: m.started_at || null,
      delivered_at: m.delivered_at || null, result: m.result || null
    };
  }
  /* Hermes kanban states -> the four the Spatial board draws */
  function stepStatus(s) {
    s = String(s || '').toLowerCase();
    return s === 'done' || s === 'completed' ? 'done' : s === 'blocked' ? 'blocked' : s === 'review' ? 'review'
      : s === 'running' || s === 'in_progress' ? 'running' : 'todo';
  }
  /* A Work swarm is a mission. A card that belongs to no swarm is a one-card mission, so the board
     is never empty just because nobody has launched a swarm. Archived cards are not shown. */
  /* /api/work asks the Hermes CLI and takes a couple of seconds, and the ring, the Missions card and
     the Dashboard all want it. One request is shared by everyone who asks within 4 seconds. */
  var work = { at: 0, p: null };
  function board() {
    if (work.p && Date.now() - work.at < 4000) return work.p;
    work.at = Date.now();
    work.p = fetch('/api/work', base).then(json).catch(function () { work.p = null; return {}; });
    return work.p;
  }
  function getMissions() {
    return board().then(function (d) {
      var tasks = d.tasks || [], byId = {};
      tasks.forEach(function (t) { byId[t.id] = t; });
      var out = (d.missions || []).map(function (m) {
        return missionOf(Object.assign({}, m, { steps: (m.steps || []).map(function (s) {
          var t = byId[s.id];
          return Object.assign({}, s, { status: stepStatus(t ? t.status : s.status) });
        }) }));
      });
      tasks.filter(function (t) { return !t.mission_id && t.status !== 'archived'; }).forEach(function (t) {
        out.push(missionOf({
          id: t.id, name: t.title, goal: t.body || t.title, created_at: t.created_at, started_at: t.started_at,
          delivered_at: t.completed_at, result: t.result,
          steps: [{ id: t.id, role: 'work', status: stepStatus(t.status), assignee: t.assignee, title: t.title }]
        }));
      });
      return { missions: out.sort(function (a, b) { return (b.created_at || 0) - (a.created_at || 0); }), tasks: tasks };
    });
  }
  function workPost(body) {
    work.p = null;                                      /* the board is about to change */
    return fetch('/api/work', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return json(r).then(function (d) { return r.ok ? d : Object.assign({ ok: false }, d); }); });
  }
  function missionAction(body) {
    var id = body.id, action = body.action;
    return getMissions().then(function (d) {
      var m = d.missions.filter(function (x) { return x.id === id; })[0];
      if (!m) return { ok: false, error: 'that mission is no longer on the board' };
      var open = m.steps.filter(function (s) { return s.status !== 'done'; });
      var run = function (fn, list) {
        return Promise.all(list.map(fn)).then(function (rs) {
          var bad = rs.filter(function (r) { return !r || r.error || r.ok === false; })[0];
          return bad ? { ok: false, error: bad.error || 'the board refused that' } : { ok: true };
        });
      };
      if (action === 'accept') {
        return run(function (s) { return workPost({ action: 'complete', id: s.id }); }, m.steps.filter(function (s) { return s.status === 'review'; }));
      }
      if (action === 'send_back') {
        return run(function (s) { return workPost({ action: 'changes', id: s.id, reason: body.note || 'Please revise.' }); },
          m.steps.filter(function (s) { return s.status === 'review'; }));
      }
      if (action === 'cancel') return run(function (s) { return workPost({ action: 'archive', id: s.id }); }, open);
      /* Replan: the owner has answered whatever blocked it, so release the blocked cards */
      if (action === 'replan') return run(function (s) { return workPost({ action: 'unblock', id: s.id }); }, m.steps.filter(function (s) { return s.status === 'blocked'; }));
      /* Stop: hold the cards that are still running until someone lifts the block */
      if (action === 'stop') return run(function (s) { return workPost({ action: 'block', id: s.id, reason: 'Stopped from Spatial mode.' }); }, m.steps.filter(function (s) { return s.status === 'running'; }));
      if (action === 'approve') return run(function (s) { return workPost({ action: 'unblock', id: s.id }); }, m.steps.filter(function (s) { return s.status === 'blocked'; }));
      return { ok: false, error: 'unknown action' };
    });
  }

  /* ---- documents: Library shelves ---------------------------------------------------------- */
  function getDocs() {
    return fetch('/api/content', base).then(json).then(function (d) {
      var docs = [];
      (d.shelves || []).forEach(function (sh) {
        (sh.docs || []).forEach(function (x) {
          docs.push({
            id: docId(sh.agent, x.file), agent: sh.agent, title: x.title, file: x.file, excerpt: x.excerpt || '',
            status: x.status || 'Saved', words: x.words || 0, read_min: x.read_min || 0, sections: x.sections || 0,
            modified: x.modified, created: x.created, ts: x.modified ? Date.parse(x.modified) / 1000 : 0
          });
        });
      });
      docs.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
      return { docs: docs, total: docs.length };
    });
  }
  function readDoc(id) {
    var p = splitDoc(id);
    return fetch('/api/content/read?agent=' + enc(p.agent) + '&file=' + enc(p.file), base).then(json).then(function (d) {
      return { ok: !d.error, error: d.error, text: d.text, doc: Object.assign({ id: id }, d) };
    });
  }
  function saveDoc(body) {
    return fetch('/api/content/save', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
      .then(function (r) { return json(r).then(function (d) { return r.ok ? d : Object.assign({ ok: false }, d); }); });
  }
  function downloadUrl(id) { var p = splitDoc(id); return '/api/content/download?agent=' + enc(p.agent) + '&file=' + enc(p.file); }

  /* ---- health: the ported telemetry answers in Alfred's shape already --------------------- */
  function getHealth() { return fetch('/api/health', base).then(json); }

  /* ---- chat -------------------------------------------------------------------------------- */
  function chatSend(body) {
    return fetch('/api/chat/send', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agent: keyOf(body.agent), text: body.text }) })
      .then(function (r) { return text(r).then(function (t) {
        if (!r.ok) return { ok: false, error: String(t).replace(/^\[|\]$/g, '') || ('the agent answered ' + r.status) };
        return { ok: true, reply: t };
      }); });
  }
  function history(url) {
    var q = new URLSearchParams(url.split('?')[1] || '');
    var n = Number(q.get('limit')) || 0;
    return fetch('/api/chat/history?agent=' + enc(keyOf(q.get('agent'))), base).then(function (r) { return r.ok ? json(r) : { messages: [] }; })
      .then(function (d) { var m = d.messages || []; return Object.assign({}, d, { messages: n ? m.slice(-n) : m }); });
  }

  /* ---- voice ------------------------------------------------------------------------------- */
  function voiceConfig() {
    return fetch('/api/voice/config', base).then(json).then(function (c) {
      /* Alfred's scripts read `ok`, an `agent_engines` map by upper-case code, and the list of
         Piper voices that decides whether the engine picker is shown at all */
      var engines = {};
      Object.keys(c.cast || {}).forEach(function (k) { engines[k.toUpperCase()] = c.local_engine || 'kokoro'; });
      return Object.assign({ ok: !c.error }, c, { agent_engines: engines, piper_voices: c.piper_voices || [] });
    });
  }
  function setEngine(body) {
    var engine = body.engine === 'piper' ? 'piper' : 'kokoro';
    return fetch('/api/voice/config', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ local_engine: engine }) })
      .then(function (r) { return json(r).then(function (d) { return Object.assign({ ok: r.ok && !d.error }, d); }); });
  }
  function greetingText(url) {
    var q = new URLSearchParams(url.split('?')[1] || '');
    var key = keyOf(q.get('agent'));
    return fetch('/api/owner', base).then(json).then(function (d) { return { text: (d.greetings || {})[key] || '' }; });
  }

  /* ---- routing: one table, Alfred path -> handler ---------------------------------------- */
  function route(url, init) {
    var path = url.split('?')[0], method = ((init && init.method) || 'GET').toUpperCase();
    var body = function () { try { return JSON.parse((init && init.body) || '{}'); } catch (e) { return {}; } };
    var wrap = function (p) { return p.then(function (d) { return new Response(JSON.stringify(d), { status: 200, headers: { 'Content-Type': 'application/json' } }); }); };
    switch (path) {
      case '/api/missions': return wrap(getMissions());
      case '/api/missions/action': return wrap(missionAction(body()));
      case '/api/docs': return wrap(getDocs());
      case '/api/docs/read': return wrap(readDoc(new URLSearchParams(url.split('?')[1] || '').get('id')));
      case '/api/docs/save': return wrap(saveDoc(body()));
      case '/api/health': return wrap(getHealth());
      case '/api/chat': return wrap(chatSend(body()));
      case '/api/chat/history': return wrap(history(url));
      case '/api/chat/forget': return wrap(Promise.resolve({ ok: true, forgotten: false, note: 'Jarvis keeps one running conversation per agent' }));
      case '/api/chat/approval': return Promise.resolve(new Response(JSON.stringify({ error: 'no approvals in this build' }), { status: 404 }));
      case '/api/voice/config': return method === 'GET' ? wrap(voiceConfig()) : fetch(url, init);
      case '/api/voice/engine': return wrap(setEngine(body()));
      case '/api/greeting/text': return wrap(greetingText(url));
      case '/api/chat/stream':
      case '/api/greeting':
      case '/api/voice':
      case '/api/transcribe': {
        /* the same endpoint in Jarvis; only the agent key needs translating */
        var rewritten = url, opts = Object.assign({ credentials: 'same-origin' }, init || {});
        if (path === '/api/greeting') rewritten = '/api/greeting?agent=' + enc(keyOf(new URLSearchParams(url.split('?')[1] || '').get('agent')));
        if ((path === '/api/chat/stream' || path === '/api/voice') && opts.body) {
          var b = body(); b.agent = keyOf(b.agent); delete b.channel; opts.body = JSON.stringify(b);
        }
        return fetch(rewritten, opts);
      }
      default: return fetch(url, Object.assign({ credentials: 'same-origin' }, init || {}));
    }
  }

  window.SPX = {
    fetch: route,
    get: function (url) {
      return route(url).then(function (r) {
        if (!r.ok) throw new Error(url + ' → ' + r.status);
        return r.json();
      });
    },
    post: function (url, body) {
      return route(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return r.ok ? d : Object.assign({ ok: false, status: r.status, error: (d && d.error) || (url + ' → ' + r.status) }, d); }); });
    },
    /* an anchor that downloads a document without a server round trip until it is clicked */
    wireDownload: function (a, id) { a.href = downloadUrl(id); a.setAttribute('download', ''); },
    keyOf: keyOf,
    /* roster changes: Alfred's NX.on('holo','live', fn) */
    onLive: function (fn) {
      var run = function () { try { fn(); } catch (e) { /* a repaint must not stop the next one */ } };
      window.addEventListener('scylax:state', run);
      SPX._live = SPX._live || []; SPX._live.push(run);
    },
    offLive: function () { (SPX._live || []).forEach(function (f) { window.removeEventListener('scylax:state', f); }); SPX._live = []; }
  };

  /* Alfred's chat layer wraps every request in delivery bookkeeping (a request id, a retry queue
     for a Mac that was asleep). Jarvis has no such queue, so each hook is a pass-through. */
  window.AlfredChatRequests = window.AlfredChatRequests || {
    prepare: function (body) { return Promise.resolve(Object.assign({}, body, { agent: keyOf(body && body.agent) })); },
    observe: function () {}, observeHistory: function () {}, clear: function () {},
    wait: function (body, done) { return Promise.resolve(done || {}); }
  };

  /* Alfred opens a floating chat window from a tap on an agent. Jarvis has its own chat widget
     (conversation-shell.js, the Talk / Chat bar), so a tap on an agent opens THAT one, on that
     agent, the same window the rest of Jarvis uses. Without it, fall back to the Talk card. */
  window.__nexoraAgentChat = window.__nexoraAgentChat || {
    open: function (code) {
      var key = SPX.keyOf(code), root = document.getElementById('conversation-shell');
      var pick = root && root.querySelector('[data-conversation-agent]');
      var toggle = root && root.querySelector('[data-conversation-toggle]');
      if (pick && toggle) {
        if (pick.value !== key && Array.prototype.some.call(pick.options, function (o) { return o.value === key; })) {
          pick.value = key; pick.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (toggle.getAttribute('aria-expanded') !== 'true') toggle.click();
        return;
      }
      if (window.__olvTalk && window.__olvTalk.open) window.__olvTalk.open(key);
      else if (window.showView) window.showView('chat');
    },
    list: function () { return []; }, close: function () {}
  };
})();
