/* The activity line on a mission sheet: what happened, in order, with who sent what to whom.

   Fed by /api/work/mission (mission_activity.py). work.js owns the sheet and calls MissionActivity.paint()
   with a lookup for agent names, roles and colours; this file only draws the line. Everything an agent wrote is
   put in as text, never as HTML.

   The moment that matters now is marked: an agent working on a card pulses, a hand-off waiting for your review
   is called out, and the current row names the agent's role. Rows that arrive while the sheet is open are
   lit for a short while, and briefs you open stay open when the line redraws. */
(function () {
  'use strict';
  const FRESH_MS = 30000;
  const seen = {};      // mission id -> { row key: 1 }
  const lit = {};       // mission id -> { row key: until ms }
  const opened = {};    // mission id -> { row key: true } for <details> left open

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  const keyOf = r => [Math.floor(r.at || 0), r.kind, r.card || '', r.from || ''].join('|');
  const clock = sec => sec ? new Date(sec * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
  const day = sec => sec ? new Date(sec * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' }) : '';

  function nameOf(who, agent) {
    if (who === 'dashboard') return 'Dashboard';
    if (who === 'you') return 'You';
    if (who === 'claude') return 'Claude';
    if (who === 'board') return 'Shared board';
    return agent(who)?.name || String(who || 'Agent');
  }
  function list(names) {
    return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }

  function chip(who, agent, withRole) {
    const a = ['dashboard', 'you', 'board'].includes(who) ? null : agent(who);
    const c = el('span', 'ma-chip' + (a ? ' is-agent' : ' is-' + who));
    if (a?.color) c.style.setProperty('--agent', a.color);
    c.appendChild(el('span', 'ma-chip-name', nameOf(who, agent)));
    if (a?.role) {
      c.title = a.role;
      if (withRole) c.appendChild(el('span', 'ma-chip-role', a.role));
    }
    return c;
  }

  function lineText(r, agent) {
    const who = nameOf(r.from, agent);
    if (r.kind !== 'open') return r.text || '';
    if (r.waiting_on?.length) {
      const steps = r.waiting_steps || [];
      const what = steps.length ? (steps.length === 1 ? 'step ' : 'steps ') + list(steps.map(String)) : 'the steps before it';
      const names = r.waiting_on.map(w => nameOf(w, agent));
      const by = names.length === 1 && r.waiting_on[0] === r.from ? '' : ' (' + list(names) + ')';
      return 'Waiting for ' + what + by + ' to finish before ' + who + ' can start.';
    }
    if (r.state === 'live') {
      if (r.picked_at == null) return who + ' ' + r.text;
      const heard = r.heard_ago == null ? '' : ' · last heard ' + (r.heard_ago < 90 ? r.heard_ago + 's' : Math.round(r.heard_ago / 60) + 'm') + ' ago';
      return who + ' is working on it, picked it up at ' + clock(r.picked_at) + heard + '.';
    }
    if (r.state === 'you') return who + ' ' + r.text;
    return 'On ' + who + "'s desk. Nothing has picked it up yet.";
  }

  function folded(summary, text, mission, key) {
    const d = el('details', 'ma-fold');
    d.appendChild(el('summary', null, summary));
    d.appendChild(el('p', 'ma-fold-text', text));
    const keep = opened[mission] || (opened[mission] = {});
    d.open = !!keep[key];
    d.addEventListener('toggle', () => { keep[key] = d.open; });
    return d;
  }

  const ROLE_WORD = { work: 'Work', check: 'Check', summary: 'Summary' };

  function paint(host, data, agent) {
    if (!host) return;
    const rows = (data && data.entries) || [];
    const mission = data?.mission?.id || 'mission';
    const known = seen[mission], first = !known;
    const mark = seen[mission] || (seen[mission] = {});
    const fresh = lit[mission] || (lit[mission] = {});
    const now = Date.now();
    rows.forEach(r => {
      const k = keyOf(r);
      if (!mark[k]) { mark[k] = 1; if (!first) fresh[k] = now + FRESH_MS; }
    });

    const ol = el('ol', 'ma-line');
    if (!rows.length) {
      ol.appendChild(el('li', 'ma-empty', 'Nothing has happened yet.'));
    }
    let lastDay = '';
    rows.forEach((r, i) => {
      const k = keyOf(r);
      const a = agent(r.from);
      const li = el('li', ['ma-row', 'is-' + r.kind, r.state ? 'is-' + r.state : '', r.current ? 'is-current' : '',
        fresh[k] > now ? 'is-fresh' : ''].filter(Boolean).join(' '));
      if (a?.color) li.style.setProperty('--agent', a.color);

      const rail = el('div', 'ma-rail');
      rail.appendChild(el('span', 'ma-dot'));
      if (i < rows.length - 1) rail.appendChild(el('span', 'ma-stem'));
      li.appendChild(rail);

      const body = el('div', 'ma-body');
      const head = el('div', 'ma-head');
      const d = day(r.at);
      head.appendChild(el('time', 'ma-time', (d !== lastDay ? d + ' · ' : '') + clock(r.at)));
      lastDay = d;
      if (['brief', 'answer', 'trouble', 'note'].includes(r.kind)) {
        head.appendChild(chip(r.from, agent, r.current));
        head.appendChild(el('span', 'ma-arrow', '→'));
        (r.to || []).forEach(t => head.appendChild(chip(t, agent, false)));
      } else if (r.kind === 'open' || r.kind === 'finished') {
        head.appendChild(chip(r.from, agent, r.current));
      }
      if (r.step) head.appendChild(el('span', 'ma-step', 'Step ' + r.step + (ROLE_WORD[r.role] ? ' · ' + ROLE_WORD[r.role] : '')));
      if (r.state === 'live') head.appendChild(el('span', 'ma-tag is-live', 'Working now'));
      if (r.state === 'you') head.appendChild(el('span', 'ma-tag is-you', 'Needs your review'));
      if (r.kind === 'trouble') head.appendChild(el('span', 'ma-tag is-stuck', 'Needs you'));
      body.appendChild(head);

      body.appendChild(el('p', 'ma-text', lineText(r, agent)));
      if (r.detail) {
        body.appendChild(folded(r.kind === 'note' ? 'What it posted' : 'The brief it was sent', r.detail, mission, k));
      }
      li.appendChild(body);
      ol.appendChild(li);
    });
    host.replaceChildren(ol);
  }

  /* "5 agents · 0% done · Launched 25m ago" for the sheet's header. */
  function meta(data, ago) {
    const m = data?.mission;
    if (!m) return '';
    const n = (m.agents || []).length;
    return `${n} agent${n === 1 ? '' : 's'} · ${m.percent || 0}% done · ${m.done}/${m.steps} steps · Launched ${ago(m.created_at)}`;
  }

  window.MissionActivity = { paint, meta };
})();
