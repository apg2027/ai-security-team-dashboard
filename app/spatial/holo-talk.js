/* scripts/holo-talk.js */
/* SCYLAX Holo, the line to the crew: what the Chat card opens.

   Every specialist as a card, with what it is doing and what is waiting unread. Pick one and its
   conversation opens on the right, the same dock thread the Chat page uses, so a message written
   here is the same message written there. Typing and sending work; nothing here is a copy of the
   conversation, it is the conversation.

   window.__olvTalk = { mount, unmount, open, close, isOpen, state } */
(function () {
  'use strict';

  var S = null;

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function roster() { return window.NX ? NX.roster() : []; }

  function face(node, a) {
    var pic = window.NX && NX.avatar(a);
    node.textContent = pic ? '' : (a ? a.code : '?');
    node.style.backgroundImage = pic ? 'url("' + pic.thumb + '")' : '';
    node.classList.toggle('is-photo', !!pic);
  }

  function build(host) {
    var wrap = el('div', 'olv-tk'); wrap.hidden = true;

    var head = el('header', 'olv-tk-head');
    var title = el('div', 'olv-tk-title');
    title.innerHTML = '<span class="olv-eyebrow">A line to every specialist</span>'
      + '<h2>Chat</h2><p data-tk-sub></p>';
    head.appendChild(title);
    var go = el('button', 'olv-tk-go', 'Open the Chat tab'); go.type = 'button';
    head.appendChild(go);
    var back = el('button', 'olv-tk-back', '‹ Back to the ring'); back.type = 'button';
    head.appendChild(back);
    wrap.appendChild(head);

    var body = el('div', 'olv-tk-body');
    var list = el('div', 'olv-tk-crew'); list.setAttribute('data-tk-crew', '');
    body.appendChild(list);

    var thread = el('section', 'olv-tk-thread');
    thread.innerHTML = '<div class="olv-tk-thread-head"><i class="olv-tk-face" data-tk-face></i>'
      + '<div><b data-tk-who>Pick a specialist</b><small data-tk-role>Every one of them keeps its own thread</small></div></div>'
      + '<div class="olv-tk-log" data-tk-log></div>'
      + '<form class="olv-tk-say" data-tk-say>'
      + '<input type="text" data-tk-input placeholder="Pick someone first" aria-label="Write a message" autocomplete="off" disabled>'
      + '<button type="submit" class="olv-tk-send" data-tk-send disabled>Send</button></form>';
    body.appendChild(thread);
    wrap.appendChild(body);

    host.appendChild(wrap);
    return { wrap: wrap, head: head, back: back, go: go, list: list, thread: thread,
      sub: $('[data-tk-sub]', wrap), log: $('[data-tk-log]', wrap), input: $('[data-tk-input]', wrap),
      send: $('[data-tk-send]', wrap), form: $('[data-tk-say]', wrap),
      who: $('[data-tk-who]', wrap), role: $('[data-tk-role]', wrap), faceEl: $('[data-tk-face]', wrap) };
  }

  function unreadOf(code) {
    var dock = window.__nexoraAgentChat;
    if (!dock || !dock.list) return 0;
    var one = dock.list().filter(function (c) { return c.code === code; })[0];
    return (one && one.unread) || 0;
  }

  function paintCrew() {
    if (!S) return;
    var all = roster();
    S.ui.sub.textContent = all.length
      ? all.length + ' specialists · ' + all.filter(function (a) { return a.status === 'working' || a.status === 'busy'; }).length + ' working now'
      : 'the crew is out of reach';
    S.ui.list.textContent = '';
    if (!all.length) {
      S.ui.list.innerHTML = '<p class="olv-tk-empty">No crew to talk to yet.</p>';
      return;
    }
    all.forEach(function (a) {
      var card = el('button', 'olv-tk-person' + (S.picked === a.code ? ' is-on' : '')); card.type = 'button';
      card.dataset.code = a.code;
      var f = el('i', 'olv-tk-face'); face(f, a);
      card.appendChild(f);
      var copy = el('span', 'olv-tk-person-copy');
      copy.innerHTML = '<b></b><small></small>';
      $('b', copy).textContent = a.short || a.name;
      $('small', copy).textContent = a.status_label || a.role || '';
      card.appendChild(copy);
      var n = unreadOf(a.code);
      if (n) card.appendChild(el('span', 'olv-tk-unread', String(n)));
      if (a.status === 'working' || a.status === 'busy') card.appendChild(el('span', 'olv-tk-live'));
      S.ui.list.appendChild(card);
    });
  }

  function bubble(role, text, at) {
    var row = el('div', 'olv-tk-msg is-' + role);
    row.appendChild(el('p', null, text));
    if (at) {
      /* when it was said, as on the Chat page, in the workspace's zone when one is set */
      var when = new Date(at * 1000);
      var same = when.toDateString() === new Date().toDateString();
      row.appendChild(el('small', 'olv-tk-at', when.toLocaleString(undefined, same
        ? { hour: '2-digit', minute: '2-digit', timeZone: window.__nxZone || undefined }
        : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: window.__nxZone || undefined })));
    }
    return row;
  }

  function paintThread() {
    if (!S) return;
    var code = S.picked;
    var a = roster().filter(function (x) { return x.code === code; })[0];
    S.ui.who.textContent = a ? (a.name || a.short) : 'Pick a specialist';
    S.ui.role.textContent = a ? (a.role || a.status_label || '') : 'Every one of them keeps its own thread';
    if (a) face(S.ui.faceEl, a); else { S.ui.faceEl.textContent = ''; S.ui.faceEl.style.backgroundImage = ''; }
    S.ui.input.disabled = !a;
    S.ui.send.disabled = !a;
    S.ui.input.placeholder = a ? ('Message ' + (a.short || a.name) + '…') : 'Pick someone first';
    S.ui.log.textContent = '';
    if (!a) {
      S.ui.log.innerHTML = '<p class="olv-tk-empty">Pick a specialist on the left and its thread opens here.</p>';
      return;
    }
    S.ui.log.innerHTML = '<p class="olv-tk-empty">Reading the thread…</p>';
    var mine = code;
    SPX.get('/api/chat/history?agent=' + encodeURIComponent(code) + '&limit=40').then(function (d) {
      if (!S || S.picked !== mine) return;
      var turns = (d && d.turns) || (d && d.messages) || [];
      S.ui.log.textContent = '';
      if (!turns.length) {
        S.ui.log.innerHTML = '<p class="olv-tk-empty">Nothing said yet. Write the first line.</p>';
        return;
      }
      turns.forEach(function (t) {
        /* the record says "you" for the owner; this read only "user" and "operator", so every line,
           yours included, was drawn as the agent's, on the left */
        var who = t.role === 'you' || t.role === 'user' || t.role === 'operator' ? 'you' : 'them';
        var text = (t.content || t.text || t.prompt || '').trim();
        if (text) S.ui.log.appendChild(bubble(who, text, t.ts || t.at));
        if (t.reply) S.ui.log.appendChild(bubble('them', String(t.reply).trim()));
      });
      S.ui.log.scrollTop = S.ui.log.scrollHeight;
    }).catch(function () {
      if (!S || S.picked !== mine) return;
      S.ui.log.innerHTML = '<p class="olv-tk-empty">That thread is out of reach.</p>';
    });
  }

  function pick(code) {
    if (!S) return;
    S.picked = code;
    paintCrew();
    paintThread();
  }

  function send(text) {
    if (!S || !S.picked || !text.trim()) return;
    var code = S.picked, said = text.trim();
    S.ui.log.appendChild(bubble('you', said));
    var waiting = bubble('them', 'Thinking…');
    waiting.classList.add('is-waiting');
    S.ui.log.appendChild(waiting);
    S.ui.log.scrollTop = S.ui.log.scrollHeight;
    S.ui.input.value = '';
    S.ui.input.disabled = true; S.ui.send.disabled = true;
    SPX.post('/api/chat', { agent: code, text: said, channel: 'holo' }).then(function (r) {
      if (!S || S.picked !== code) return;
      waiting.classList.remove('is-waiting');
      $('p', waiting).textContent = (r && r.ok && r.reply) ? r.reply
        : (r && r.busy) ? 'That one is still answering an earlier message.'
        : ((r && r.error) || 'No answer came back.');
      S.ui.log.scrollTop = S.ui.log.scrollHeight;
    }).catch(function () {
      if (!S || S.picked !== code) return;
      waiting.classList.remove('is-waiting');
      $('p', waiting).textContent = 'SCYLAX did not answer.';
    }).then(function () {
      if (!S || S.picked !== code) return;
      S.ui.input.disabled = false; S.ui.send.disabled = false; S.ui.input.focus();
    });
  }

  function open() {
    if (!S) return;
    S.ui.wrap.hidden = false;
    if (S.host) S.host.classList.add('is-fb');
    if (window.__olvRing) __olvRing.hide();
    paintCrew();
    paintThread();
    S.timer = setInterval(paintCrew, 8000);
  }
  function close() {
    if (!S) return;
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
    S.ui.wrap.hidden = true;
    if (S.host) S.host.classList.remove('is-fb');
    if (window.__olvRing) __olvRing.show();
  }

  function mount(host) {
    if (S) return;
    S = { host: host, ui: build(host), picked: null, timer: null };
    S.ui.back.addEventListener('click', close);
    S.ui.go.addEventListener('click', function () { location.hash = '#chat'; });
    S.ui.list.addEventListener('click', function (e) {
      var b = e.target.closest('.olv-tk-person');
      if (b) pick(b.dataset.code);
    });
    S.ui.form.addEventListener('submit', function (e) { e.preventDefault(); send(S.ui.input.value); });
    S.onKey = function (e) {
      if (S.ui.wrap.hidden || e.key !== 'Escape') return;
      if (document.activeElement === S.ui.input) { S.ui.input.blur(); return; }
      close();
    };
    document.addEventListener('keydown', S.onKey);
  }
  function unmount() {
    if (!S) return;
    close();
    document.removeEventListener('keydown', S.onKey);
    S.ui.wrap.remove();
    S = null;
  }

  window.__olvTalk = {
    mount: mount, unmount: unmount, open: open, close: close,
    isOpen: function () { return !!(S && !S.ui.wrap.hidden); },
    state: function () { return S ? { open: !S.ui.wrap.hidden, picked: S.picked, crew: roster().length, messages: S.ui.log.querySelectorAll('.olv-tk-msg').length } : null; }
  };
})();
