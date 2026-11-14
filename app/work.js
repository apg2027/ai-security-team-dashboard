/* Work: shared Hermes Kanban & Work board with full parity to Alfred.
   Includes:
   - Multi-board management (switching, creation, editing, archiving)
   - 5 canonical lanes + List table view + Swimlanes (grouped by agent)
   - HTML5 Drag and drop across lanes
   - Task DAG dependencies (parents/children linking and unlinking)
   - File attachments (upload, download, removal)
   - Worker execution log viewer
   - Multi-task checkbox selection & bulk updates (status, assign)
   - Dynamic agent roster discovery
   - Sorting (priority, newest, oldest) & priority filters
   - Swarm missions with multi-agent stages
   - Embedded development workspace controls (PR, CI, preview, staging, terminal)
   - Keyboard shortcuts (C for new work, / for search, Esc to clear/close)
*/
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const board = $('work-columns');
  const message = $('work-message');
  const summary = $('work-summary');
  const chips = $('work-agents');
  const search = $('work-search');
  const sheet = $('work-sheet');
  const sheetBody = $('work-sheet-body');
  const composer = $('work-new-dialog');
  const dispatchBtn = $('work-dispatch');
  const boardSelect = $('work-board');
  const syncStatus = $('work-sync');
  const selectionBar = $('work-selection');
  const prioritySelect = $('work-priority');
  const sortSelect = $('work-sort');
  const fileInput = $('work-file-input');
  const optArchived = $('work-opt-archived');
  const optLanes = $('work-opt-lanes');
  const optCompact = $('work-opt-compact');
  const boardDialog = $('work-board-dialog');
  const boardForm = $('work-board-form');
  const confirmDialog = $('work-confirm-dialog');
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  /* The live crew decides who can be given work. Scylax always exists, so it is the only agent known before the
     crew loads. PROFILES is who can be offered; AGENTS also keeps former agents so their old cards still show a name. */
  const ATLAS = { name: 'Atlas', role: 'Chief of staff', color: '#D5B37B' };
  const AGENT_COLORS = ['#72D7FF', '#9BE8B0', '#C9A6FF', '#FFA6A6', '#FFD172', '#72FFAF', '#D172FF'];
  const FORMER_COLOR = 'var(--hud-dim)';
  let AGENTS = { default: { ...ATLAS } };
  let PROFILES = Object.keys(AGENTS);
  let crewSeen = '';
  const noPortrait = new Set();   // agents with no picture, so a missing one is only requested once
  const portrait = p => window.__CUSTOM_PORTRAITS__?.[p] || `/avatar-${p}-sm.webp`;
  /* Agents show their portrait as a small rounded square cropped to the head, the same face as on
     Home (.face-crop in home.css does the crop from the full-size picture). One with no picture
     falls back to a monogram. `alt` becomes a tooltip where the name is not shown. */
  function avatar(p, imgClass = 'wk-avatar', alt = '') {
    const ring = `style="--agent:${esc(AGENTS[p]?.color || FORMER_COLOR)}"`;
    if (!noPortrait.has(p) || window.__CUSTOM_PORTRAITS__?.[p]) {
      return `<span class="${imgClass || 'wk-avatar'} face-crop" ${ring}${alt ? ` title="${esc(alt)}"` : ''} data-face="${esc(p)}"><img src="${esc(portrait(p))}" alt="${esc(alt)}" loading="lazy" data-agent-avatar="${esc(p)}"></span>`;
    }
    return `<span class="wk-avatar wk-mono" ${ring}${alt ? ` title="${esc(alt)}"` : ' aria-hidden="true"'}>${esc(initialsOf(p))}</span>`;
  }
  function initialsOf(p) {
    return AGENTS[p]?.initials || String(AGENTS[p]?.name || p || '?').slice(0, 2).toUpperCase();
  }
  /* A specialist without a picture gets its initials rather than a broken image. */
  document.addEventListener('error', event => {
    const key = event.target?.dataset?.agentAvatar;
    if (!key) return;
    noPortrait.add(key);
    const fallback = document.createElement('span');
    fallback.className = 'wk-avatar';
    fallback.setAttribute('aria-hidden', 'true');
    const holder = event.target.closest('.face-crop') || event.target;   // the picture sits in its crop frame
    fallback.style.cssText = holder.style.cssText;
    fallback.textContent = initialsOf(key);
    holder.replaceWith(fallback);
  }, true);

  /* Hermes statuses mapped to board sections mirroring Alfred's canonical columns. */
  const ALL_LANES = [
    { key: 'triage',    title: 'Triage',      statuses: ['triage'],    empty: 'Ideas to shape.',              canCreate: true  },
    { key: 'todo',      title: 'To do',       statuses: ['todo'],      empty: 'Waiting on dependencies.',     canCreate: false },
    { key: 'ready',     title: 'Ready',       statuses: ['ready'],     empty: 'Queued for an agent.',         canCreate: true  },
    { key: 'running',   title: 'In progress', statuses: ['running'],   empty: 'Agents are working.',          canCreate: false },
    { key: 'review',    title: 'In review',   statuses: ['review'],    empty: 'Ready for a second look.',     canCreate: false },
    { key: 'blocked',   title: 'Blocked',     statuses: ['blocked'],   empty: 'Needs attention.',             canCreate: false },
    { key: 'scheduled', title: 'Scheduled',   statuses: ['scheduled'], empty: 'Waiting to resume.',           canCreate: false, dynamic: true },
    { key: 'done',      title: 'Done',        statuses: ['done'],      empty: 'Work delivered.',              canCreate: false },
    { key: 'archived',  title: 'Archived',    statuses: ['archived'],  empty: 'Kept for reference.',          canCreate: false, dynamic: true },
  ];
  function activeLanes() {
    return ALL_LANES.filter(l => {
      if (l.key === 'scheduled') return tasks.some(t => t.status === 'scheduled');
      if (l.key === 'archived') return showArchived;
      return true;
    });
  }
  const STATUS_LABEL = {
    blocked: 'Blocked', review: 'In review', triage: 'Triage', todo: 'To do', scheduled: 'Scheduled',
    ready: 'Ready', running: 'Running', done: 'Done', archived: 'Archived'
  };
  const PRIORITY_LABEL = { 3: 'Urgent', 2: 'High', 1: 'Normal', 0: 'Low' };
  const laneOf = status => (ALL_LANES.find(l => l.statuses.includes(status)) || ALL_LANES[1]).key;

  // State
  let currentBoard = localStorage.getItem('jarvis-work-board') || 'default';
  let boards = [];
  let tasks = [];
  let missions = [];
  let filter = 'all';
  let query = '';
  let priorityFilter = '';
  let sortOrder = localStorage.getItem('jarvis-work-sort') || 'priority';
  let viewMode = localStorage.getItem('jarvis-work-view') || 'board';
  let showArchived = localStorage.getItem('jarvis-work-archived') === 'true';
  let swimlanes = localStorage.getItem('jarvis-work-lanes') === 'true';
  let compact = localStorage.getItem('jarvis-work-compact') === 'true';
  let selected = new Set();
  let dragId = null;
  let loaded = false;
  let loading = null;
  const notes = new Map();     // id -> latest agent note, fetched lazily for "Needs you" cards
  let openId = null;          // task shown in the side sheet
  let openMission = null;     // or: mission shown in the side sheet
  let editBaseline = null;
  let serverConflict = false;

  /* ------------------------------------------------------------------ missions */
  const STAGES = [['work', 'Work'], ['check', 'Check'], ['summary', 'Summary']];
  const STAGE_NOTE = { work: 'Lead agents do the work, side by side', check: 'Atlas checks the work holds up', summary: 'Atlas writes the final answer' };
  const MISSION_STATE = { needs: ['blocked', 'Needs you'], review: ['review', 'Needs your review'], running: ['running', 'In progress'],
                          ready: ['ready', 'Ready'], done: ['done', 'Done'], waiting: ['todo', 'Waiting'] };
  /* A step an agent finished and handed to you for review is not blocked: it waits in In review. Only a step
     that is actually stuck puts the mission in Blocked. */
  function stateOf(steps) {
    if (!steps.length) return 'waiting';
    if (steps.every(s => s.status === 'done')) return 'done';
    if (steps.some(s => s.status === 'blocked')) return 'needs';
    if (steps.some(s => s.status === 'review')) return 'review';
    if (steps.some(s => s.status === 'running')) return 'running';
    if (steps.some(s => s.status === 'ready')) return 'ready';
    return steps.some(s => s.status === 'done') ? 'running' : 'waiting';
  }
  const missionLane = m => ({ needs: 'blocked', review: 'review', running: 'running', ready: 'ready', done: 'done', waiting: 'todo' })[stateOf(m.steps)];
  const stepsOf = (m, role) => m.steps.filter(s => s.role === role);
  const missionOf = id => missions.find(m => m.id === id);
  const missionAgents = m => [...new Set(stepsOf(m, 'work').map(s => s.assignee).filter(Boolean))];
  const goalLine = m => String(m.goal || '').split('\n')[0] || 'Mission';

  function units() {
    return [...missions.filter(m => m.steps.length).map(m => ({ kind: 'mission', m })),
            ...tasks.filter(t => !t.mission_id).map(t => ({ kind: 'task', t }))];
  }
  const unitLane = u => u.kind === 'task' ? laneOf(u.t.status) : missionLane(u.m);
  const unitAgents = u => u.kind === 'task' ? [u.t.assignee || null] : [...new Set(u.m.steps.map(s => s.assignee))];
  const unitText = u => u.kind === 'task' ? [u.t.title, u.t.body, u.t.id] : [u.m.goal, u.m.id, ...u.m.steps.flatMap(s => [s.title, s.id])];
  const unitTime = u => u.kind === 'task' ? (u.t.created_at || 0) : (u.m.created_at || 0);

  /* ------------------------------------------------------------------ helpers */
  function ago(sec) {
    if (!sec) return '';
    const d = Math.max(0, Date.now() / 1000 - sec);
    if (d < 60) return 'just now';
    if (d < 3600) return Math.round(d / 60) + 'm ago';
    if (d < 86400) return Math.round(d / 3600) + 'h ago';
    if (d < 86400 * 7) return Math.round(d / 86400) + 'd ago';
    return new Date(sec * 1000).toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  function when(sec) {
    return sec ? new Date(sec * 1000).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  }
  function agentBadge(p, size = 'sm') {
    const a = AGENTS[p];
    if (!a) return `<span class="wk-agent wk-agent-${size} is-none"><span class="wk-avatar" aria-hidden="true">?</span><span>Unassigned</span></span>`;
    return `<span class="wk-agent wk-agent-${size}" style="--agent:${a.color}" title="${esc(a.name)}">${avatar(p)}<span>${esc(a.name)}</span></span>`;
  }
  function say(text, tone = '') {
    if (!message) return;
    message.textContent = text || '';
    message.dataset.tone = tone;
    clearTimeout(say.t);
    if (text && tone !== 'error') say.t = setTimeout(() => { message.textContent = ''; }, 6000);
  }
  async function send(data) {
    const payload = { board: currentBoard, ...data };
    const response = await fetch('/api/work', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(result.error || 'Hermes rejected the request');
    return result;
  }
  async function busy(button, fn) {
    if (button) button.disabled = true;
    try { return await fn(); }
    catch (error) { say(error.message, 'error'); }
    finally { if (button) button.disabled = false; }
  }

  /* A stable colour per agent, so archiving one agent does not repaint the others. */
  function colorFor(key) {
    if (key === 'default') return ATLAS.color;
    return AGENT_COLORS[[...String(key)].reduce((sum, c) => sum + c.charCodeAt(0), 0) % AGENT_COLORS.length];
  }

  /* Replaces the roster with the live crew. Returns true only when the team actually changed. */
  function updateDynamicAgents(agentList) {
    if (!Array.isArray(agentList) || !agentList.length) return false;
    const live = {};
    agentList.forEach(a => {
      const key = a.profile || a.key;
      if (!key) return;
      live[key] = {
        name: a.name || a.short || key,
        role: a.role || a.tagline || '',
        initials: a.initials || '',
        color: a.color || colorFor(key),
      };
    });
    if (!Object.keys(live).length) return false;
    const seen = JSON.stringify(live);
    if (seen === crewSeen) return false;
    crewSeen = seen;
    const crew = live.default ? live : { default: { ...ATLAS }, ...live };
    const former = Object.fromEntries(Object.entries(AGENTS).filter(([key]) => !crew[key])
      .map(([key, a]) => [key, { ...a, color: FORMER_COLOR, former: true }]));
    AGENTS = { ...crew, ...former };
    PROFILES = Object.keys(crew);
    return true;
  }

  /* Cards can outlive the agent they were given to. Keep a name for those, but never offer them for new work. */
  function rememberFormerAgents() {
    const assignees = [...tasks.map(t => t.assignee), ...missions.flatMap(m => m.steps.map(s => s.assignee))];
    assignees.filter(Boolean).forEach(key => {
      if (AGENTS[key]) return;
      const name = String(key).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      AGENTS[key] = { name, role: '', color: FORMER_COLOR, former: true };
    });
  }

  /* ------------------------------------------------------------------ filtering & sorting */
  function visible() {
    const q = query.trim().toLowerCase();
    const items = units().filter(u => {
      // Archived filter
      if (!showArchived && u.kind === 'task' && u.t.status === 'archived') return false;

      // Agent filter
      const who = unitAgents(u);
      if (filter === 'none' ? !who.includes(null) : (filter !== 'all' && !who.includes(filter))) return false;

      // Priority filter
      if (priorityFilter !== '' && u.kind === 'task') {
        const p = Number(u.t.priority || 0);
        if (p !== Number(priorityFilter)) return false;
      }

      // Text search
      return !q || unitText(u).some(v => String(v || '').toLowerCase().includes(q));
    });

    // Sorting
    return items.sort((a, b) => {
      if (sortOrder === 'newest') return unitTime(b) - unitTime(a);
      if (sortOrder === 'oldest') return unitTime(a) - unitTime(b);
      // Priority first (default)
      const pa = (a.t?.priority || 0), pb = (b.t?.priority || 0);
      return pb - pa || unitTime(b) - unitTime(a);
    });
  }

  /* ------------------------------------------------------------------ cards & rows */
  function missionCard(m) {
    const state = stateOf(m.steps), [chip, label] = MISSION_STATE[state];
    const waiting = m.steps.find(s => s.status === 'blocked' || s.status === 'review');
    const note = waiting ? (notes.get(waiting.id) || tasks.find(x => x.id === waiting.id)?.latest_summary || '') : '';
    const leads = missionAgents(m);
    const doneStages = STAGES.filter(([r]) => stateOf(stepsOf(m, r)) === 'done').length;
    const stamp = Math.max(...m.steps.map(s => { const t = tasks.find(x => x.id === s.id) || {}; return t.completed_at || t.started_at || t.created_at || 0; }));
    const lead = AGENTS[leads[0]]?.color || 'var(--hud-amber)';
    return `<button type="button" class="wk-card wk-mission" data-mission-id="${esc(m.id)}" style="--agent:${lead}">
      <span class="wk-card-top"><span class="wk-kind">Multi-agent</span><span class="wk-status" data-status="${chip}">${label}</span><span class="wk-time">${esc(ago(stamp))}</span></span>
      <strong class="wk-card-title">${esc(goalLine(m))}</strong>
      ${waiting ? (() => {
        // Several steps can wait on you at once; naming only the first hid the rest inside the mission.
        const reviews = m.steps.filter(s => s.status === 'review'), blocked = m.steps.filter(s => s.status === 'blocked');
        if (!blocked.length && reviews.length > 1) {
          const who = reviews.map(s => AGENTS[s.assignee]?.name || s.assignee).join(', ');
          return `<span class="wk-card-blurb is-note"><b>${reviews.length} steps want your review</b><span>${esc(who)}. Open the mission to approve them.</span></span>`;
        }
        const card = tasks.find(x => x.id === waiting.id) || {}, by = notesBy.get(waiting.id) || card.latest_by;
        const agent = AGENTS[waiting.assignee]?.name || 'Agent';
        const head = waiting.status === 'review' ? agent + ' wants a review' : by && by !== waiting.assignee ? `${authorName(by)} parked ${agent}'s step` : agent + ' asks';
        return `<span class="wk-card-blurb is-note"><b>${esc(head)}</b><span>${esc(String(note || 'Open the mission to see what is needed.').slice(0, 220))}</span></span>`;
      })() : ''}
      <ol class="wk-steps" aria-label="Progress: ${doneStages} of 3 steps done">${STAGES.map(([r, l]) => `<li data-state="${stateOf(stepsOf(m, r))}">${l}</li>`).join('')}</ol>
      <span class="wk-card-foot"><span class="wk-avatars">${leads.map(p => avatar(p, 'wk-avatar', AGENTS[p]?.name || p)).join('')}<span>${esc(leads.map(p => AGENTS[p]?.name || p).join(' + '))}</span></span>${waiting ? '<span class="wk-cta">Reply →</span>' : `<span class="wk-time">${doneStages}/3</span>`}</span>
    </button>`;
  }

  /* The reference people use for a card: an incident, vulnerability or change ID in its title
     (INC-2026-094, MOCK-VULN-2026-0074, DET-1044). Internal ids like t_d8797356 are not shown. */
  const REF = /\b(?:[A-Z][A-Z0-9]{1,9}-)+\d{2,6}(?:-\d{2,6})?\b/;
  function refOf(t) {
    // Title only: a description often mentions other tickets, which would mislabel the card.
    const m = String(t.title || '').match(REF);
    return m ? m[0] : '';
  }
  /* Priority as a glyph: one to three bars, or a red square for urgent. The label stays in the tooltip. */
  function priorityGlyph(p) {
    const label = PRIORITY_LABEL[p] || (p >= 3 ? 'Urgent' : 'Priority ' + p);
    if (p >= 3) return `<span class="wk-prio is-urgent" title="Priority: ${esc(label)} (P${p})" aria-label="Priority: ${esc(label)}">!</span>`;
    const level = p >= 2 ? 3 : p >= 1 ? 2 : 1;
    return `<span class="wk-prio" data-level="${level}" title="Priority: ${esc(label)}" aria-label="Priority: ${esc(label)}"><i></i><i></i><i></i></span>`;
  }
  /* One line that says why a card is stuck, or nothing. It replaces the old preview text. */
  function whyLine(t, note) {
    if (t.status === 'review') return `<span class="wk-why is-review"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><span>Waiting on your review</span></span>`;
    if (t.status === 'blocked') {
      const head = noteHead(t, notesBy.get(t.id) || t.latest_by, false);
      const text = String(note || 'Open the card to see what is needed.').replace(/\s+/g, ' ').slice(0, 160);
      return `<span class="wk-why is-blocked" title="${esc(text)}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg><span><b>${esc(head)}:</b> ${esc(text)}</span></span>`;
    }
    const parents = Array.isArray(t.parents) ? t.parents : [];
    if (t.status === 'todo' && parents.length) {
      const first = tasks.find(x => x.id === parents[0]);
      const name = first ? (refOf(first) || first.title || first.id) : parents.length + ' tasks';
      return `<span class="wk-why is-waiting"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg><span>Waits on ${esc(name)}${parents.length > 1 ? ` +${parents.length - 1}` : ''}</span></span>`;
    }
    return '';
  }

  function card(t) {
    // Blocked and in-review cards are waiting on the owner; fetchNotes() loads their latest agent note.
    const needsYou = t.status === 'blocked' || t.status === 'review';
    const note = needsYou ? (notes.get(t.id) || t.latest_summary || '') : '';
    const stamp = t.completed_at || t.started_at || t.created_at;
    const isSelected = selected.has(t.id);
    const p = Number(t.priority || 0);
    const parentsCount = Array.isArray(t.parents) ? t.parents.length : (t.link_counts?.parents || 0);

    /* Anatomy: reference and age, title, why it is stuck, then priority, tags and owner.
       The column already says the status, so the card does not repeat it. */
    const ref = refOf(t);
    return `<div class="wk-card${isSelected ? ' is-selected' : ''}" draggable="true" data-task-id="${esc(t.id)}" data-status="${esc(t.status)}" style="--agent:${AGENTS[t.assignee]?.color || 'var(--hud-dim)'}">
      <span class="wk-card-top">
        <label class="wk-card-check" onclick="event.stopPropagation()"><input type="checkbox" data-select-id="${esc(t.id)}" ${isSelected ? 'checked' : ''} aria-label="Select ${esc(t.title || t.id)}"></label>
        ${ref ? `<span class="wk-ref">${esc(ref)}</span>` : ''}
        <span class="wk-time" title="${esc(when(stamp))}">${esc(String(ago(stamp)).replace(/ ago$/, ''))}</span>
      </span>
      <strong class="wk-card-title">${esc(t.title || t.id)}</strong>
      ${whyLine(t, note)}
      <span class="wk-card-foot">
        ${priorityGlyph(p)}
        ${parentsCount > 0 && t.status !== 'todo' ? `<span class="wk-tag" title="Dependencies">${parentsCount} dep</span>` : ''}
        ${t.workspace_kind && t.workspace_kind !== 'scratch' ? `<span class="wk-tag">${esc(t.workspace_kind)}</span>` : ''}
        ${agentBadge(t.assignee)}
      </span>
    </div>`;
  }

  function renderList(shown) {
    if (!shown.length) return `<div class="wk-empty">${!loaded ? 'Loading…' : 'No matching tasks.'}</div>`;
    return `<div class="wk-table-wrap"><table class="wk-table">
      <thead><tr>
        <th style="width:36px"><span class="sr-only">Select</span></th>
        <th>ID</th>
        <th>Task</th>
        <th>Status</th>
        <th>Priority</th>
        <th>Agent</th>
        <th>Created</th>
      </tr></thead>
      <tbody>${shown.map(u => {
        if (u.kind === 'mission') {
          const m = u.m, state = stateOf(m.steps), leads = missionAgents(m);
          return `<tr>
            <td></td>
            <td><span class="wk-ref">Multi-agent</span></td>
            <td><button type="button" class="wk-table-title" data-mission-id="${esc(m.id)}"><strong>${esc(goalLine(m))}</strong></button></td>
            <td><span class="wk-status" data-status="${state}">${esc(MISSION_STATE[state][1])}</span></td>
            <td>—</td>
            <td>${leads.map(p => esc(AGENTS[p]?.name || p)).join(', ') || 'Unassigned'}</td>
            <td><span class="wk-time">${esc(ago(m.created_at))}</span></td>
          </tr>`;
        }
        const t = u.t, isSelected = selected.has(t.id), p = Number(t.priority || 0);
        return `<tr>
          <td><input type="checkbox" data-select-id="${esc(t.id)}" ${isSelected ? 'checked' : ''} aria-label="Select ${esc(t.title || t.id)}"></td>
          <td><span class="wk-ref">${esc(refOf(t) || '—')}</span></td>
          <td><button type="button" class="wk-table-title" data-task-id="${esc(t.id)}">${esc(t.title || t.id)}</button></td>
          <td><span class="wk-status" data-status="${esc(t.status)}">${esc(STATUS_LABEL[t.status] || t.status)}</span></td>
          <td><span class="wk-prio-cell">${priorityGlyph(p)}${esc(PRIORITY_LABEL[p] || (p >= 3 ? 'Urgent' : 'Low'))}</span></td>
          <td>${agentBadge(t.assignee)}</td>
          <td><span class="wk-time" title="${esc(when(t.created_at))}">${esc(ago(t.created_at))}</span></td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function renderSwimlanes(shown) {
    const people = [...new Set(shown.map(u => u.kind === 'task' ? (u.t.assignee || 'none') : (missionAgents(u.m)[0] || 'none')))];
    return `<div class="wk-swimlanes">${people.map(p => {
      const pItems = shown.filter(u => (u.kind === 'task' ? (u.t.assignee || 'none') : (missionAgents(u.m)[0] || 'none')) === p);
      return `<section class="wk-swimlane">
        <header class="wk-swimlane-head">${p === 'none' ? '<span>Unassigned</span>' : agentBadge(p, 'md')}<span class="wk-count">${pItems.length}</span></header>
        <div class="wk-board">${activeLanes().map(lane => {
          const lItems = pItems.filter(u => unitLane(u) === lane.key);
          return `<div class="wk-lane" data-lane="${lane.key}" aria-label="${lane.title}">
            <div class="wk-lane-body">${lItems.map(u => u.kind === 'task' ? card(u.t) : missionCard(u.m)).join('') || `<p class="wk-empty">${lane.title}</p>`}</div>
          </div>`;
        }).join('')}</div>
      </section>`;
    }).join('')}</div>`;
  }

  function renderSelection() {
    if (!selectionBar) return;
    if (!selected.size) { selectionBar.hidden = true; selectionBar.innerHTML = ''; return; }
    selectionBar.hidden = false;
    selectionBar.innerHTML = `
      <strong>${selected.size} selected</strong>
      <select id="work-bulk-agent" class="wk-select" aria-label="Assign selected">
        <option value="__choose">Assign agent…</option>
        <option value="">Unassigned</option>
        ${PROFILES.map(p => `<option value="${esc(p)}">${esc(AGENTS[p].name)}</option>`).join('')}
      </select>
      <select id="work-bulk-status" class="wk-select" aria-label="Move selected">
        <option value="">Move status…</option>
        <option value="triage">Triage</option>
        <option value="todo">To do</option>
        <option value="ready">Ready</option>
        <option value="review">In review</option>
        <option value="blocked">Blocked</option>
        <option value="done">Done</option>
        <option value="archived">Archive</option>
      </select>
      <button type="button" class="wk-btn wk-small" id="work-bulk-clear">Clear</button>
    `;
  }

  function render() {
    rememberFormerAgents();
    const shown = visible(), all = units();
    const LANES = activeLanes();
    const count = key => all.filter(u => unitLane(u) === key).length;
    const blocked = count('blocked'), inReview = count('review'), running = count('running');
    const active = all.filter(u => u.kind === 'task' ? !['done', 'archived'].includes(u.t.status) : stateOf(u.m.steps) !== 'done').length;
    const doneCount = count('done');

    if (summary) {
      summary.innerHTML = !loaded ? 'Loading the board…'
        : !all.length ? 'The board is empty. Start with <b>New work</b>.'
        : [`<b>${active}</b> open`,
           blocked ? `<b class="is-need">${blocked} blocked</b>` : null,
           inReview ? `<b>${inReview} in review</b>` : null,
           `${running} in progress`, `${count('ready')} ready`, `${doneCount} done`].filter(Boolean).join('<i aria-hidden="true">·</i>');
    }

    if (dispatchBtn) {
      const readyCount = tasks.filter(t => t.status === 'ready').length;
      dispatchBtn.disabled = !readyCount;
      dispatchBtn.textContent = readyCount ? `Start next now (${readyCount})` : 'Start next now';
    }

    // Agent chips
    const counts = { all: all.length, none: all.filter(u => unitAgents(u).includes(null)).length };
    // A former agent keeps a chip only while cards are still assigned to it.
    Object.keys(AGENTS).forEach(p => { counts[p] = all.filter(u => unitAgents(u).includes(p)).length; });
    if (chips) {
      chips.innerHTML = [['all', 'Everyone'], ...Object.keys(AGENTS).map(p => [p, AGENTS[p].name]), ['none', 'Unassigned']]
        .filter(([k]) => k === 'all' || counts[k] || filter === k)
        .map(([k, label]) => `<button type="button" class="wk-chip" data-filter="${esc(k)}" aria-pressed="${filter === k}" style="--agent:${AGENTS[k]?.color || 'var(--hud)'}">
          ${AGENTS[k] ? avatar(k, '') : ''}${esc(label)}<small>${counts[k] || 0}</small></button>`).join('');
    }

    // Board Selector
    if (boardSelect && boards.length) {
      const currentOpts = boards.map(b => `<option value="${esc(b.slug)}"${b.slug === currentBoard ? ' selected' : ''}>${esc(b.name || b.slug)}</option>`).join('');
      if (boardSelect.innerHTML !== currentOpts) boardSelect.innerHTML = currentOpts;
    }

    // Parent task picker in Composer
    const parentPicker = $('work-task-parent');
    if (parentPicker) {
      const cur = parentPicker.value;
      parentPicker.innerHTML = `<option value="">No dependency</option>` +
        tasks.filter(t => t.status !== 'archived').map(t => `<option value="${esc(t.id)}"${t.id === cur ? ' selected' : ''}>${esc(t.title || t.id)}</option>`).join('');
    }

    renderSelection();

    // Toggle compact mode
    board.classList.toggle('wk-compact', compact);

    // Layout
    if (viewMode === 'list') {
      board.innerHTML = renderList(shown);
    } else if (swimlanes && shown.length) {
      board.innerHTML = renderSwimlanes(shown);
    } else {
      board.innerHTML = LANES.map(lane => {
        const items = shown.filter(u => unitLane(u) === lane.key);
        return `<section class="wk-lane${loaded && !items.length ? ' is-empty' : ''}" data-lane="${lane.key}" aria-label="${lane.title}, ${items.length}">
          <header class="wk-lane-head"><h2>${lane.title}</h2><span class="wk-count">${items.length}</span>${lane.canCreate ? `<button type="button" class="wk-lane-add" data-create-in="${lane.key}" aria-label="Add task to ${lane.title}">＋</button>` : ''}</header>
          <div class="wk-lane-body">${items.map(u => u.kind === 'task' ? card(u.t) : missionCard(u.m)).join('') || `<p class="wk-empty">${!loaded ? 'Loading…' : (query || filter !== 'all') ? 'No matching cards.' : lane.empty}</p>`}</div>
        </section>`;
      }).join('');
    }

    highlight();
    board.setAttribute('aria-busy', String(!loaded));
  }

  // fresh: skip the server's board cache (the Refresh button). Ordinary loads reuse it while
  // the board is unchanged, which is what keeps opening the board fast.
  async function refresh(fresh = false) {
    if (loading) return loading;
    loading = (async () => {
      try {
        const response = await fetch('/api/work?board=' + encodeURIComponent(currentBoard) + (fresh ? '&fresh=1' : ''), { cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw Error(data.error || 'Could not read the Hermes board');
        tasks = data.tasks || [];
        missions = data.missions || [];
        boards = data.boards || [{ slug: 'default', name: 'Default board' }];
        currentBoard = data.selected_board || currentBoard;
        if (data.agents && updateDynamicAgents(data.agents)) syncPickers();
        loaded = true;
        if (syncStatus) { syncStatus.textContent = 'Synced just now'; syncStatus.dataset.state = 'ok'; }
        if (message && message.dataset.tone === 'error') say('');
      } catch (error) {
        if (syncStatus) { syncStatus.textContent = 'Connection lost'; syncStatus.dataset.state = 'error'; }
        say(error.message + ' Showing the last good copy.', 'error');
      } finally {
        loading = null;
        render();
        fetchNotes();
      }
    })();
    return loading;
  }

  async function fetchNotes() {
    // The board data already carries each waiting card's note (latest_summary); only an older server needs asking.
    let seeded = false;
    for (const t of tasks) if (t.latest_summary !== undefined && (t.status === 'blocked' || t.status === 'review') && notes.get(t.id) !== t.latest_summary) { notes.set(t.id, t.latest_summary); seeded = true; }
    if (seeded) render();
    const want = tasks.filter(t => (t.status === 'blocked' || t.status === 'review') && !notes.has(t.id)).slice(0, 8);
    if (!want.length) return;
    await Promise.all(want.map(async t => {
      try {
        const r = await fetch(`/api/work/task?id=${encodeURIComponent(t.id)}&board=${encodeURIComponent(currentBoard)}`, { cache: 'no-store' });
        const d = await r.json();
        notes.set(t.id, r.ok ? (d.latest_summary || '') : '');
      } catch (_) { notes.set(t.id, ''); }
    }));
    render();
  }

  /* ------------------------------------------------------------------ detail sheet */
  const EVENT_LABEL = { created: 'Created', claimed: 'Picked up', spawned: 'Agent started', blocked: 'Blocked', unblocked: 'Resumed',
    completed: 'Completed', assigned: 'Assigned', reassigned: 'Reassigned', commented: 'Note added', archived: 'Archived',
    review_requested: 'Sent for review', changes_requested: 'Changes requested', promoted: 'Moved to ready', reclaimed: 'Released', failed: 'Failed' };

  // Notes carry the board's author: an agent's profile key ("default" is Atlas), "owner" for what you did here, or
  // "claude" for what the coding assistant did on your behalf.
  const OWNER_AUTHORS = new Set(['owner', 'user', 'operator']);
  // The heading over a waiting card's note: the agent asks, or someone else (You, Claude) left the note.
  function noteHead(t, by, review) {
    if (review) return 'Wants a review';
    return by && by !== t.assignee ? 'Note from ' + authorName(by) : 'Agent asks';
  }
  const notesBy = new Map();   // card id -> who wrote its waiting note, from the card's detail
  function authorName(key) {
    if (!key) return '';
    if (OWNER_AUTHORS.has(key)) return 'You';
    if (key === 'claude') return 'Claude';
    if (key === 'auto-decomposer') return 'Hermes (split the card)';
    return AGENTS[key]?.name || key;
  }

  function timeline(d) {
    const items = [
      ...(d.comments || []).map(c => ({ at: c.created_at, kind: 'comment', who: authorName(c.author || c.created_by || ''), text: c.body || '' })),
      ...(d.events || []).filter(e => !['heartbeat', 'tip_scratch_workspace', 'commented'].includes(e.kind))
        .map(e => ({ at: e.created_at, kind: e.kind, text: e.payload?.reason || e.payload?.summary || e.payload?.result || '' })),
    ].sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 40);
    if (!items.length) return '<p class="wk-empty">No activity yet.</p>';
    return `<ol class="wk-timeline">${items.map(i => `<li data-kind="${esc(i.kind)}">
      <span class="wk-tl-head"><b>${i.kind === 'comment' ? 'Note' + (i.who ? ' · ' + esc(i.who) : '') : esc(EVENT_LABEL[i.kind] || i.kind.replace(/_/g, ' '))}</b><time>${esc(when(i.at))}</time></span>
      ${i.text ? `<span class="wk-tl-text">${esc(String(i.text).slice(0, 600))}</span>` : ''}</li>`).join('')}</ol>`;
  }

  function actionsFor(t, note) {
    const s = t.status;
    if (s === 'blocked') return `
      <section class="wk-panel wk-reply">
        <h3>Reply to ${esc(AGENTS[t.assignee]?.name || 'the agent')}</h3>
        <textarea id="wk-reply-text" rows="4" placeholder="Answer the question or add the missing detail…"></textarea>
        <div class="wk-row"><button type="button" class="wk-btn wk-primary" data-act="unblock">Send reply &amp; resume</button>
        <button type="button" class="wk-btn" data-act="unblock-plain">Resume without reply</button></div>
      </section>`;
    if (s === 'review') return `
      <section class="wk-panel wk-reply">
        <h3>Review</h3>
        <textarea id="wk-reply-text" rows="3" placeholder="What should change? (optional when approving)"></textarea>
        <div class="wk-row"><button type="button" class="wk-btn wk-primary" data-act="complete">Approve &amp; mark done</button>
        <button type="button" class="wk-btn" data-act="changes">Request changes</button></div>
      </section>`;
    return '';
  }

  function developmentPanel(t, d) {
    const w = d?.development;
    const link = (url, label) => url ? `<a class="wk-btn" href="${esc(url)}" target="_blank" rel="noopener">${label}</a>` : '';
    if (!w) return `<section class="wk-panel"><h3>Development - Local only</h3><button type="button" class="wk-btn" data-dev="open">Open development workspace</button></section>`;
    const run = w.run || {}, preview = w.preview || {};
    return `<section class="wk-panel"><h3>Development - Local only</h3>
      <dl class="wk-meta"><div><dt>Assignee</dt><dd>${esc(w.assignee)}</dd></div>
      <div><dt>Branch</dt><dd><code>${esc(w.branch)}</code></dd></div>
      <div><dt>Checkout</dt><dd><code>${esc(w.path)}</code></dd></div>
      <div><dt>Worker</dt><dd>${esc(run.state || 'Not started')}${run.id ? ` · ${esc(run.id.slice(0, 8))}` : ''}</dd></div>
      <div><dt>Preview</dt><dd>${esc(preview.state || 'Stopped')}</dd></div>
      <div><dt>Reviewed commit</dt><dd>${esc(w.review?.commit?.slice(0, 12) || '—')}${w.review?.stale ? ' · Stale' : ''} ${esc(w.review?.state || '')}</dd></div>
      ${w.staging_failure ? `<div><dt>Staging failure</dt><dd>${esc(w.staging_failure.error)}</dd></div>` : ''}
      <div><dt>Local rehearsal</dt><dd>${esc(w.staging?.current?.commit?.slice(0, 12) || '—')} ${esc(w.staging?.current?.smoke || '')}</dd></div>
      <div><dt>Latest event</dt><dd>${esc(w.latest_event?.message || '—')}</dd></div></dl>
      <div class="wk-row"><button type="button" class="wk-btn" data-dev="start">Start Dev</button>
      ${run.state === 'running' ? '<button type="button" class="wk-btn" data-dev="cancel">Cancel Dev</button>' : ''}
      <button type="button" class="wk-btn" data-dev="preview_start">Start preview</button>
      ${preview.state === 'running' ? link(preview.url, 'Open preview') + '<button type="button" class="wk-btn" data-dev="preview_stop">Stop preview</button>' : ''}
      <button type="button" class="wk-btn" data-dev="run_log">Worker logs</button>
      <button type="button" class="wk-btn" data-dev="preview_log">Preview logs</button>
      <button type="button" class="wk-btn" data-dev="review_log">Review logs</button>
      <button type="button" class="wk-btn" data-dev="staging_deploy">Rehearse staging locally</button>
      <button type="button" class="wk-btn" data-dev="staging_rollback">Roll back local rehearsal</button>
      <button type="button" class="wk-btn" data-dev="terminal">Open terminal</button>
      <button type="button" class="wk-btn" data-dev="close">Close workspace</button></div>
      <pre id="wk-dev-log" style="white-space:pre-wrap;max-height:20rem;overflow:auto"></pre></section>`;
  }

  function sheetHTML(t, d) {
    const note = d?.latest_summary || notes.get(t.id) || '';
    const s = t.status;
    const mission = t.mission_id && missionOf(t.mission_id);
    const back = mission ? `<button type="button" class="wk-back" data-act="back-mission">← ${esc(goalLine(mission).slice(0, 60))}</button>
      <p class="wk-step-of">${esc(({ work: 'Work step', check: 'Check step', summary: 'Summary step' })[t.mission_role] || 'Step')} of a mission</p>` : '';
    const assign = `<select data-assign="${esc(t.id)}" aria-label="Assigned agent"><option value="">Unassigned</option>${PROFILES.map(p => `<option value="${esc(p)}" ${t.assignee === p ? 'selected' : ''}>${esc(AGENTS[p].name)}</option>`).join('')}${t.assignee && !PROFILES.includes(t.assignee) ? `<option value="${esc(t.assignee)}" selected>${esc(AGENTS[t.assignee]?.name || t.assignee)} (archived)</option>` : ''}</select>`;
    const pVal = Number(t.priority || 0);

    const parents = d?.links?.parents || [];
    const children = d?.links?.children || [];
    const linkTasks = d?.link_tasks || [];
    const attachments = d?.attachments || [];

    const more = [
      s !== 'done' && s !== 'review' ? '<button type="button" class="wk-btn" data-act="complete">Mark done</button>' : '',
      !['blocked', 'done', 'running'].includes(s) ? '<button type="button" class="wk-btn" data-act="block">Park: needs my input</button>' : '',
      s !== 'running' && !mission ? '<button type="button" class="wk-btn wk-danger" data-act="archive">Archive</button>' : '',
      '<button type="button" class="wk-btn wk-danger" data-act="delete-task">Delete</button>',
    ].join('');

    return `
      <header class="wk-sheet-head">
        <span class="wk-status" data-status="${esc(s)}">${esc(STATUS_LABEL[s] || s)}</span>
        <code class="wk-id">${esc(t.id)}</code>
        <button type="button" class="wk-close" data-close aria-label="Close">×</button>
      </header>
      ${serverConflict ? `<div class="wk-conflict-notice"><span>An agent updated this task while you were viewing it.</span><button type="button" class="wk-btn wk-small" data-act="reload-detail">Reload</button></div>` : ''}
      ${back}
      <h2 id="work-sheet-title" class="wk-sheet-title">${esc(t.title || t.id)}</h2>
      <dl class="wk-meta">
        <div><dt>Agent</dt><dd><span class="wk-agent wk-agent-md" style="--agent:${AGENTS[t.assignee]?.color || 'var(--hud-dim)'}">${t.assignee in AGENTS ? avatar(t.assignee) : '<span class="wk-avatar" aria-hidden="true">?</span>'}</span>${assign}</dd></div>
        <div><dt>Priority</dt><dd>
          <select data-set-priority="${esc(t.id)}" class="wk-select">
            <option value="0" ${pVal === 0 ? 'selected' : ''}>Low</option>
            <option value="1" ${pVal === 1 ? 'selected' : ''}>Normal</option>
            <option value="2" ${pVal === 2 ? 'selected' : ''}>High</option>
            <option value="3" ${pVal === 3 ? 'selected' : ''}>Urgent</option>
          </select>
        </dd></div>
        <div><dt>Created</dt><dd>${esc(when(t.created_at)) || '—'}</dd></div>
        ${t.started_at ? `<div><dt>Started</dt><dd>${esc(when(t.started_at))}</dd></div>` : ''}
        ${t.completed_at ? `<div><dt>Finished</dt><dd>${esc(when(t.completed_at))}</dd></div>` : ''}
        ${t.workspace_path ? `<div><dt>Workspace</dt><dd><code>${esc(t.workspace_path)}</code></dd></div>` : ''}
      </dl>
      ${note ? `<section class="wk-callout" style="--agent:${AGENTS[t.assignee]?.color || 'var(--hud-amber)'}"><h3>${(() => { const by = d?.latest_by || notesBy.get(t.id) || t.latest_by; return by && by !== t.assignee && s === 'blocked' ? 'Note from ' + esc(authorName(by)) : 'Latest from ' + esc(AGENTS[t.assignee]?.name || 'the agent'); })()}</h3><p>${esc(note)}</p></section>` : ''}
      ${developmentPanel(t, d)}
      ${actionsFor(t, note)}

      <section class="wk-panel">
        <header class="wk-panel-head"><h3>Brief</h3><button type="button" class="wk-link" data-act="edit-brief">Edit</button></header>
        <div id="wk-brief">${t.body ? `<p class="wk-prose">${esc(t.body)}</p>` : '<p class="wk-empty">No brief yet. A clear brief helps the agent finish without asking.</p>'}</div>
      </section>

      <section class="wk-panel">
        <header class="wk-panel-head"><h3>Dependencies ↳</h3></header>
        <p class="wk-hint" style="margin-top:0">Blocked by (must finish before this task):</p>
        <div id="wk-parents-list">${parents.map(pid => {
          const pt = linkTasks.find(x => x.id === pid) || tasks.find(x => x.id === pid) || { id: pid, title: pid };
          return `<div class="wk-link-row">
            <button type="button" data-open-task="${esc(pt.id)}">${esc(pt.title || pt.id)} <small>(${esc(pt.status || 'unknown')})</small></button>
            <button type="button" class="wk-icon-btn" data-act="unlink" data-parent="${esc(pt.id)}" data-child="${esc(t.id)}" title="Remove dependency">×</button>
          </div>`;
        }).join('') || '<p class="wk-empty" style="padding:.5rem">No upstream dependencies.</p>'}</div>

        <p class="wk-hint" style="margin-top:.75rem">Unlocks (downstream work):</p>
        <div id="wk-children-list">${children.map(cid => {
          const ct = linkTasks.find(x => x.id === cid) || tasks.find(x => x.id === cid) || { id: cid, title: cid };
          return `<div class="wk-link-row">
            <button type="button" data-open-task="${esc(ct.id)}">${esc(ct.title || ct.id)} <small>(${esc(ct.status || 'unknown')})</small></button>
            <button type="button" class="wk-icon-btn" data-act="unlink" data-parent="${esc(t.id)}" data-child="${esc(ct.id)}" title="Remove dependency">×</button>
          </div>`;
        }).join('') || '<p class="wk-empty" style="padding:.5rem">No downstream dependencies.</p>'}</div>

        <select id="wk-add-parent" class="wk-select wk-dep-add">
          <option value="">＋ Add upstream dependency…</option>
          ${tasks.filter(x => x.id !== t.id && !parents.includes(x.id) && x.status !== 'archived').map(x => `<option value="${esc(x.id)}">${esc(x.title || x.id)}</option>`).join('')}
        </select>
      </section>

      <section class="wk-panel">
        <header class="wk-panel-head"><h3>Attachments ↗</h3><button type="button" class="wk-btn wk-small" data-act="attach-file">＋ Attach file</button></header>
        <div id="wk-attachments-list">${attachments.map(a => `
          <div class="wk-attachment-row">
            <a href="/api/work/attachment?id=${esc(a.id)}&board=${encodeURIComponent(currentBoard)}" download="${esc(a.filename || 'attachment')}">
              <span>📎</span> <span>${esc(a.filename || 'File')}</span>
            </a>
            <small>${Math.max(1, Math.round((a.size || 0) / 1024))} KB</small>
            <button type="button" class="wk-icon-btn" data-act="remove-attachment" data-att-id="${esc(a.id)}" title="Delete attachment">×</button>
          </div>
        `).join('') || '<p class="wk-empty" style="padding:.5rem">No attachments yet. Files up to 8 MB can be attached for agent context.</p>'}</div>
      </section>

      <section class="wk-panel">
        <header class="wk-panel-head"><h3>Execution worker log</h3><button type="button" class="wk-btn wk-small" data-act="worker-log">View worker log ↗</button></header>
        <pre id="wk-worker-log" class="wk-log" hidden></pre>
      </section>

      ${t.result ? `<section class="wk-panel"><h3>Result</h3><p class="wk-prose">${esc(t.result)}</p></section>` : ''}
      <section class="wk-panel">
        <h3>Add a note</h3>
        <textarea id="wk-note-text" rows="2" placeholder="Handoff note, context or instructions…"></textarea>
        <div class="wk-row"><button type="button" class="wk-btn" data-act="comment">Add note</button></div>
      </section>
      <section class="wk-panel">
        <h3>Activity</h3>
        <div id="wk-activity">${d ? timeline(d) : '<p class="wk-empty">Loading activity…</p>'}</div>
      </section>
      ${more ? `<footer class="wk-sheet-foot">${more}</footer>` : ''}`;
  }

  async function openSheet(id) {
    const t = tasks.find(x => String(x.id) === String(id));
    if (!t) { say('This card is no longer on the board.', 'error'); return; }
    openId = t.id; openMission = null; serverConflict = false;
    editBaseline = { title: t.title || '', body: t.body || '', assignee: t.assignee || '' };
    sheetBody.innerHTML = sheetHTML(t, null);
    if (!sheet.open) sheet.showModal();
    sheet.scrollTop = 0;
    highlight();
    try {
      const r = await fetch(`/api/work/task?id=${encodeURIComponent(t.id)}&board=${encodeURIComponent(currentBoard)}`, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Could not load card details');
      if (openId !== t.id) return;
      if (d.latest_summary !== undefined) notes.set(t.id, d.latest_summary || '');
      if (d.latest_by !== undefined) { if (d.latest_by) notesBy.set(t.id, d.latest_by); else notesBy.delete(t.id); }
      try {
        const wr = await fetch('/api/development?id=' + encodeURIComponent(t.id), { cache: 'no-store' });
        if (wr.ok) d.development = await wr.json();
      } catch (_) { /* development optional */ }
      const fresh = { ...t, ...(d.task || {}) };

      // Detect background conflict
      if (editBaseline && (fresh.title !== editBaseline.title || fresh.body !== editBaseline.body || fresh.assignee !== editBaseline.assignee)) {
        serverConflict = true;
      }

      const draft = { reply: $('wk-reply-text')?.value, note: $('wk-note-text')?.value };
      sheetBody.innerHTML = sheetHTML(fresh, d);
      if (draft.reply && $('wk-reply-text')) $('wk-reply-text').value = draft.reply;
      if (draft.note) $('wk-note-text').value = draft.note;
      if (fresh.status === 'blocked' && document.activeElement === document.body) $('wk-reply-text')?.focus();
    } catch (error) {
      const a = $('wk-activity'); if (a) a.innerHTML = `<p class="wk-empty">${esc(error.message)}</p>`;
    }
  }

  function highlight() {
    board.querySelectorAll('.wk-card.is-open').forEach(c => c.classList.remove('is-open'));
    const t = openId && tasks.find(x => x.id === openId);
    const mid = openMission || t?.mission_id;
    const el = mid ? board.querySelector(`[data-mission-id="${CSS.escape(mid)}"]`)
                   : openId && board.querySelector(`[data-task-id="${CSS.escape(openId)}"]`);
    el?.classList.add('is-open');
  }

  /* The mission's answer: the summary card's stored result, or else what Atlas handed on with it, which the
     activity line carries (mission_activity.py). Atlas usually leaves the result empty, so the box stayed blank. */
  function finalHTML(m) {
    const stored = stepsOf(m, 'summary').map(s => tasks.find(t => t.id === s.id)).find(t => t?.result);
    const fin = stored ? { text: stored.result, status: 'done' } : missionLineCache.get(m.id)?.mission?.final;
    if (!fin || !fin.text) return '';
    const waiting = fin.status === 'review' ? ' · waiting for your review' : '';
    return `<section class="wk-callout" style="--agent:var(--wk-ok)"><h3>Final answer${waiting}</h3><p class="wk-final-text">${esc(fin.text)}</p></section>`;
  }

  function missionHTML(m) {
    const state = stateOf(m.steps), [chip, label] = MISSION_STATE[state];
    const anyRunning = m.steps.some(s => s.status === 'running');
    const row = s => {
      const t = tasks.find(x => x.id === s.id) || s;
      const note = (s.status === 'blocked' || s.status === 'review') ? (notes.get(s.id) || t.latest_summary || '') : '';
      const text = note || t.result || '';
      const open = `<button type="button" class="wk-step${s.status === 'review' ? ' wk-step-main' : ''}" data-step-id="${esc(s.id)}" style="--agent:${AGENTS[s.assignee]?.color || 'var(--hud-dim)'}">
        <span class="wk-step-top">${agentBadge(s.assignee)}<span class="wk-status" data-status="${esc(s.status)}">${esc(STATUS_LABEL[s.status] || s.status)}</span></span>
        ${text ? `<span class="wk-step-text${note ? ' is-note' : ''}">${esc(String(text).slice(0, 260))}</span>` : ''}
        <span class="wk-step-open">${s.status === 'review' ? 'Read it all' : note ? 'Reply' : 'Open'} →</span></button>`;
      // A step handed to you for review can be approved here; sending it back needs a note, so that opens the card.
      if (s.status !== 'review') return open;
      return `<div class="wk-step-review" style="--agent:${AGENTS[s.assignee]?.color || 'var(--hud-dim)'}">${open}
        <div class="wk-step-actions"><button type="button" class="wk-btn wk-primary" data-act="approve-step" data-id="${esc(s.id)}">Approve</button>
        <button type="button" class="wk-btn" data-act="changes-step" data-id="${esc(s.id)}">Send back…</button></div></div>`;
    };
    return `
      <header class="wk-sheet-head">
        <span class="wk-kind">Multi-agent task</span><span class="wk-status" data-status="${chip}">${label}</span>
        <button type="button" class="wk-close" data-close aria-label="Close">×</button>
      </header>
      <h2 id="work-sheet-title" class="wk-sheet-title">${esc(goalLine(m))}</h2>
      <p class="wk-mission-meta" id="wk-mission-meta">${esc(missionMeta(m))}</p>
      ${String(m.goal || '').includes('\n') ? `<p class="wk-prose">${esc(m.goal)}</p>` : ''}
      <div id="wk-mission-final">${finalHTML(m)}</div>
      <span class="wk-eyebrow">Team</span>
      <div class="wk-team">${[...new Set(m.steps.map(s => s.assignee).filter(Boolean))].map(p =>
        `<span class="wk-team-chip" style="--agent:${esc(AGENTS[p]?.color || FORMER_COLOR)}">${avatar(p)}<span>${esc(AGENTS[p]?.name || p)}</span>${AGENTS[p]?.role ? `<small>${esc(AGENTS[p].role)}</small>` : ''}</span>`).join('')}</div>
      <span class="wk-eyebrow">Steps</span>
      <ol class="wk-stages">${STAGES.map(([role, name], i) => {
        const steps = stepsOf(m, role);
        return `<li class="wk-stage" data-state="${stateOf(steps)}">
          <div class="wk-stage-head"><span class="wk-stage-num">${stateOf(steps) === 'done' ? '✓' : i + 1}</span><div><b>${name}</b><small>${STAGE_NOTE[role]}</small></div>${(() => {
            const waiting = steps.filter(s => s.status === 'review');
            return waiting.length > 1 ? `<button type="button" class="wk-btn wk-primary wk-approve-all" data-act="approve-steps" data-ids="${esc(waiting.map(s => s.id).join(','))}">Approve all ${waiting.length}</button>` : '';
          })()}</div>
          <div class="wk-stage-steps">${steps.map(row).join('') || '<p class="wk-empty">No card for this step.</p>'}</div></li>`;
      }).join('')}</ol>
      <span class="wk-eyebrow">What happened, in order</span>
      <div id="wk-mission-line" aria-live="polite"><p class="wk-empty">Loading the task's activity…</p></div>
      <footer class="wk-sheet-foot"><code class="wk-id">${esc(m.id)}</code>
        ${anyRunning ? '<span class="wk-hint">An agent is working on this mission right now.</span>' : '<button type="button" class="wk-btn wk-danger" data-act="archive-mission">Archive mission</button>'}</footer>`;
  }

  function openMissionSheet(id) {
    const m = missionOf(id);
    if (!m) { say('This task is no longer on the board.', 'error'); return; }
    const same = openMission === id && sheet.open;
    openMission = id; openId = null;
    sheetBody.innerHTML = missionHTML(m);
    if (!sheet.open) sheet.showModal();
    if (!same) sheet.scrollTop = 0;
    highlight();
    paintMissionLine(id);
  }

  /* The activity line (mission-activity.js) is read from the board's own record of every move, and redrawn
     every few seconds while the sheet is open on a mission that is still going. */
  let missionLineTimer = null;
  const missionLineCache = new Map();   // mission id -> last activity, so a redraw never flashes "Loading"
  function missionMeta(m) {
    const cached = missionLineCache.get(m.id);
    if (cached && window.MissionActivity) return window.MissionActivity.meta(cached, ago);
    const n = new Set(m.steps.map(s => s.assignee).filter(Boolean)).size;
    const done = m.steps.filter(s => s.status === 'done').length;
    return `${n} agent${n === 1 ? '' : 's'} · ${m.steps.length ? Math.round(100 * done / m.steps.length) : 0}% done · Launched ${ago(m.created_at)}`;
  }
  async function paintMissionLine(id) {
    clearTimeout(missionLineTimer);
    const host = $('wk-mission-line');
    if (!host || !window.MissionActivity) return;
    const agent = p => AGENTS[p];
    if (missionLineCache.has(id)) window.MissionActivity.paint(host, missionLineCache.get(id), agent);
    try {
      const r = await fetch(`/api/work/mission?id=${encodeURIComponent(id)}&board=${encodeURIComponent(currentBoard)}`, { cache: 'no-store' });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Could not read the task activity');
      const shape = x => JSON.stringify((x?.entries || []).map(e => [e.kind, e.card, e.state]));
      const before = missionLineCache.get(id);
      missionLineCache.set(id, d);
      if (openMission !== id) return;
      /* Something moved on the board: reload it, then redraw the whole sheet so its status chip and the step
         list agree with the line below them. The scroll position is kept. */
      if (before && shape(before) !== shape(d)) {
        await refresh();
        const fresh = missionOf(id);
        if (openMission !== id || !sheet.open || !fresh) return;
        const top = sheet.scrollTop;
        sheetBody.innerHTML = missionHTML(fresh);
        sheet.scrollTop = top;
      }
      window.MissionActivity.paint($('wk-mission-line'), d, agent);
      const meta = $('wk-mission-meta');
      if (meta) meta.textContent = window.MissionActivity.meta(d, ago);
      const finalBox = $('wk-mission-final'), current = missionOf(id);
      if (finalBox && current) {
        const html = finalHTML(current);
        if (finalBox.dataset.shown !== html) { finalBox.innerHTML = html; finalBox.dataset.shown = html; }
      }
      if (d.mission && d.mission.done < d.mission.steps) {
        // While the page is hidden the line waits rather than stopping, so it catches up when you come back.
        const tick = () => {
          if (openMission !== id || !sheet.open) return;
          if (document.hidden) { missionLineTimer = setTimeout(tick, 5000); return; }
          paintMissionLine(id);
        };
        missionLineTimer = setTimeout(tick, 5000);
      }
    } catch (error) {
      if (openMission === id && !missionLineCache.has(id)) host.innerHTML = `<p class="wk-empty">${esc(error.message)}</p>`;
    }
  }

  function closeSheet() { if (sheet.open) sheet.close(); }
  sheet.addEventListener('close', () => { openId = null; openMission = null; clearTimeout(missionLineTimer); highlight(); });
  sheet.addEventListener('click', e => { if (e.target === sheet) closeSheet(); });

  async function after(text) {
    say(text, 'ok'); notes.delete(openId);
    await refresh();
    if (openId) openSheet(openId); else if (openMission) openMissionSheet(openMission);
  }

  /* Sheet Action Handlers */
  sheet.addEventListener('click', async e => {
    if (e.target.closest('[data-close]')) return closeSheet();
    const devButton = e.target.closest('[data-dev]');
    if (devButton && openId) {
      const action = devButton.dataset.dev, id = openId;
      return busy(devButton, async () => {
        if (action.endsWith('_log')) {
          const kind = action.slice(0, -4);
          const r = await fetch('/api/development?id=' + encodeURIComponent(id) + '&log=' + encodeURIComponent(kind));
          const data = await r.json();
          if (!r.ok) throw Error(data.error || 'Could not load logs');
          $('wk-dev-log').textContent = data.log || 'No output yet.';
          return;
        }
        if (action === 'terminal') {
          sessionStorage.setItem('jarvis-development-terminal', id);
          window.dispatchEvent(new CustomEvent('jarvis:development-terminal'));
          document.querySelector('[data-nav="terminal"]')?.click();
          return;
        }
        const r = await fetch('/api/development', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action }) });
        const data = await r.json();
        if (!r.ok) throw Error(data.error || 'Development action failed');
        await openSheet(id);
      });
    }

    const step = e.target.closest('[data-step-id]');
    if (step) return openSheet(step.dataset.stepId);

    const openLink = e.target.closest('[data-open-task]');
    if (openLink) return openSheet(openLink.dataset.openTask);

    const button = e.target.closest('[data-act]');
    if (button?.dataset.act === 'back-mission') { const t = tasks.find(x => x.id === openId); return t?.mission_id && openMissionSheet(t.mission_id); }
    if (button?.dataset.act === 'archive-mission' && openMission) {
      const m = missionOf(openMission);
      if (!m || !confirmTwice(button, `Click again to archive all ${m.steps.length + 1} cards`)) return;
      const ids = [...(tasks.some(t => t.id === m.id) ? [m.id] : []), ...m.steps.map(s => s.id)];
      return busy(button, async () => { await send({ action: 'archive', ids }); closeSheet(); say('Mission archived.', 'ok'); await refresh(); });
    }

    if (openMission && ['approve-step', 'approve-steps', 'changes-step'].includes(button?.dataset.act)) {
      const mission = openMission;
      if (button.dataset.act === 'changes-step') return openSheet(button.dataset.id);
      const ids = button.dataset.act === 'approve-steps' ? button.dataset.ids.split(',').filter(Boolean) : [button.dataset.id];
      if (ids.length > 1 && !confirmTwice(button, `Click again to approve all ${ids.length}`)) return;
      return busy(button, async () => {
        // No result: the card keeps the agent's own, and an owner note is never mistaken for the answer.
        if (ids.length === 1) await send({ action: 'complete', id: ids[0] });
        else {
          const r = await send({ action: 'bulk', ids, status: 'done', result: '' });
          const failed = (r?.results || []).filter(x => !x.ok);
          if (failed.length) throw Error(`${failed.length} of ${ids.length} could not be approved. Open them to check.`);
        }
        say(ids.length === 1 ? 'Step approved.' : `${ids.length} steps approved.`, 'ok');
        await refresh(); openMissionSheet(mission);
      });
    }

    if (!button || !openId) return;
    const id = openId, act = button.dataset.act;
    const reply = ($('wk-reply-text')?.value || '').trim();

    if (act === 'edit-brief') {
      const t = tasks.find(x => x.id === id) || {};
      $('wk-brief').innerHTML = `<textarea id="wk-brief-text" rows="6" maxlength="16000">${esc(t.body || '')}</textarea>
        <div class="wk-row"><button type="button" class="wk-btn wk-primary" data-act="save-brief">Save brief</button><button type="button" class="wk-btn" data-act="cancel-brief">Cancel</button></div>`;
      $('wk-brief-text').focus();
      return;
    }
    if (act === 'cancel-brief') return openSheet(id);
    if (act === 'reload-detail') return openSheet(id);

    if (act === 'worker-log') {
      const logPre = $('wk-worker-log');
      if (!logPre) return;
      if (!logPre.hidden) { logPre.hidden = true; return; }
      logPre.hidden = false; logPre.textContent = 'Fetching worker logs…';
      try {
        const r = await fetch(`/api/work/log?id=${encodeURIComponent(id)}&board=${encodeURIComponent(currentBoard)}`, { cache: 'no-store' });
        const res = await r.json();
        logPre.textContent = res.content || 'No worker logs recorded yet.';
      } catch (err) { logPre.textContent = 'Could not load worker log: ' + err.message; }
      return;
    }

    if (act === 'attach-file') {
      fileInput.click();
      return;
    }

    if (act === 'remove-attachment') {
      const attId = button.dataset.attId;
      if (!attId) return;
      if (!confirmTwice(button, 'Click again to remove')) return;
      return busy(button, async () => {
        await send({ action: 'remove_attachment', id: attId });
        await openSheet(id);
        say('Attachment removed.', 'ok');
      });
    }

    if (act === 'unlink') {
      const pId = button.dataset.parent, cId = button.dataset.child;
      return busy(button, async () => {
        await send({ action: 'unlink', parent_id: pId, child_id: cId });
        await openSheet(id);
        say('Dependency removed.', 'ok');
      });
    }

    if (act === 'delete-task') {
      if (!confirmTwice(button, 'Click again to permanently delete')) return;
      return busy(button, async () => {
        await send({ action: 'delete', id });
        closeSheet();
        say('Task deleted.', 'ok');
        await refresh();
      });
    }

    await busy(button, async () => {
      if (act === 'save-brief') { await send({ action: 'edit', id, body: $('wk-brief-text').value }); return after('Brief saved.'); }
      if (act === 'comment') {
        const body = ($('wk-note-text')?.value || '').trim();
        if (!body) { $('wk-note-text').focus(); return; }
        await send({ action: 'comment', id, body }); return after('Note added.');
      }
      if (act === 'unblock') {
        if (!reply) { $('wk-reply-text').focus(); say('Write a reply first, or use Resume without reply.'); return; }
        await send({ action: 'unblock', id, reason: reply }); return after('Reply sent. The card is back in Ready.');
      }
      if (act === 'changes') {
        if (!reply) { $('wk-reply-text').focus(); say('Say what needs changing first.'); return; }
        await send({ action: 'changes', id, reason: reply }); return after('Sent back with your changes.');
      }
      if (act === 'unblock-plain') { await send({ action: 'unblock', id }); return after('Card resumed and back in Ready.'); }
      if (act === 'complete') { await send({ action: 'complete', id, ...(reply ? { result: reply } : {}) }); return after('Marked done.'); }
      if (act === 'block') {
        const reason = window.prompt('What input is needed? (shown on the card)');
        if (!reason || !reason.trim()) return;
        await send({ action: 'block', id, reason: reason.trim() }); return after('Card parked in Needs you.');
      }
      if (act === 'archive') {
        if (!confirmTwice(button, 'Click again to archive')) return;
        await send({ action: 'archive', id }); closeSheet(); say('Card archived.', 'ok'); return refresh();
      }
    });
  });

  sheet.addEventListener('change', async e => {
    // Assignee dropdown
    const assignId = e.target.getAttribute('data-assign');
    if (assignId) {
      return busy(e.target, async () => {
        await send({ action: 'assign', id: assignId, assignee: e.target.value || 'none' });
        await after(e.target.value ? `Assigned to ${AGENTS[e.target.value]?.name || e.target.value}.` : 'Unassigned.');
      });
    }

    // Priority dropdown
    const prioId = e.target.getAttribute('data-set-priority');
    if (prioId) {
      return busy(e.target, async () => {
        await send({ action: 'edit', id: prioId, priority: Number(e.target.value) });
        await after('Priority updated.');
      });
    }

    // Add parent dependency
    if (e.target.id === 'wk-add-parent' && e.target.value) {
      const parentId = e.target.value;
      return busy(e.target, async () => {
        await send({ action: 'link', parent_id: parentId, child_id: openId });
        await openSheet(openId);
        say('Dependency added.', 'ok');
      });
    }
  });

  // Attachment upload file input listener
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file || !openId) return;
    if (file.size > 8 * 1024 * 1024) { say('Attachment must be 8 MB or smaller.', 'error'); fileInput.value = ''; return; }
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        const b64 = String(reader.result).split(',')[1];
        try {
          await send({ action: 'attach', id: openId, name: file.name, content: b64, mime_type: file.type });
          say('File attached.', 'ok');
          await openSheet(openId);
        } catch (err) { say(err.message, 'error'); }
        finally { fileInput.value = ''; }
      };
      reader.readAsDataURL(file);
    } catch (err) { say('Could not read file: ' + err.message, 'error'); fileInput.value = ''; }
  });

  /* ------------------------------------------------------------------ drag and drop */
  board.addEventListener('dragstart', e => {
    const cardEl = e.target.closest('[data-task-id]');
    if (!cardEl) return;
    dragId = cardEl.dataset.taskId;
    e.dataTransfer.setData('text/plain', dragId);
    e.dataTransfer.effectAllowed = 'move';
    cardEl.classList.add('is-dragging');
  });

  board.addEventListener('dragover', e => {
    const laneEl = e.target.closest('.wk-lane');
    if (laneEl && dragId) {
      e.preventDefault();
      laneEl.dataset.over = 'true';
      e.dataTransfer.dropEffect = 'move';
    }
  });

  board.addEventListener('dragleave', e => {
    const laneEl = e.target.closest('.wk-lane');
    if (laneEl && !laneEl.contains(e.relatedTarget)) {
      delete laneEl.dataset.over;
    }
  });

  board.addEventListener('dragend', () => {
    dragId = null;
    board.querySelectorAll('.is-dragging').forEach(c => c.classList.remove('is-dragging'));
    board.querySelectorAll('[data-over]').forEach(l => delete l.dataset.over);
  });

  board.addEventListener('drop', async e => {
    const laneEl = e.target.closest('.wk-lane');
    const id = dragId;
    dragId = null;
    board.querySelectorAll('.is-dragging').forEach(c => c.classList.remove('is-dragging'));
    board.querySelectorAll('[data-over]').forEach(l => delete l.dataset.over);
    if (!laneEl || !id) return;
    e.preventDefault();

    const targetLane = laneEl.dataset.lane;
    const task = tasks.find(t => t.id === id);
    if (!task || laneOf(task.status) === targetLane) return;

    try {
      if (targetLane === 'blocked') {
        const reason = window.prompt('Explain what is blocking this task:');
        if (!reason || !reason.trim()) return;
        await send({ action: 'block', id, reason: reason.trim() });
      } else if (targetLane === 'review') {
        const reason = window.prompt('Explain what needs review or changes (optional):');
        await send({ action: 'changes', id, reason: reason || 'Ready for review' });
      } else if (targetLane === 'done') {
        const result = window.prompt('Handoff result or completion summary:');
        await send({ action: 'complete', id, result: result || 'Marked done' });
      } else if (targetLane === 'ready' || targetLane === 'triage' || targetLane === 'todo') {
        await send({ action: 'unblock', id });
      } else if (targetLane === 'running') {
        say('Hermes moves cards to In Progress automatically when an agent claims them.', 'error');
        return;
      } else if (targetLane === 'scheduled') {
        say('Hermes manages scheduled cards automatically. Change the schedule from the task detail sheet.', 'error');
        return;
      } else if (targetLane === 'archived') {
        await send({ action: 'archive', id });
      }
      say('Card moved.', 'ok');
      await refresh();
    } catch (err) { say(err.message, 'error'); }
  });

  /* ------------------------------------------------------------------ selection & bulk */
  board.addEventListener('change', e => {
    const chk = e.target.closest('[data-select-id]');
    if (!chk) return;
    const id = chk.dataset.selectId;
    if (chk.checked) selected.add(id); else selected.delete(id);
    renderSelection();
  });

  selectionBar?.addEventListener('click', e => {
    if (e.target.id === 'work-bulk-clear') { selected.clear(); render(); }
  });

  /* The bulk endpoint answers ok even when some cards fail, so report per-card failures
     and keep only the failed cards selected for another try. The message is shown after
     refresh(), because a successful refresh clears any error message. */
  async function runBulk(data, okMessage) {
    const result = await send({ action: 'bulk', ...data });
    const failed = (result.results || []).filter(r => !r.ok);
    selected.clear();
    failed.forEach(r => selected.add(r.id));
    await refresh();
    if (!failed.length) return say(okMessage, 'ok');
    const total = (result.results || []).length;
    say(`${failed.length} of ${total} not changed: ${failed[0].error || 'Hermes refused'}`, 'error');
  }

  selectionBar?.addEventListener('change', async e => {
    if (!selected.size) return;
    const ids = [...selected];
    if (e.target.id === 'work-bulk-agent') {
      const val = e.target.value;
      if (val === '__choose') return;
      await busy(e.target, () => runBulk({ ids, assignee: val || 'none' }, 'Assignments updated.'));
    } else if (e.target.id === 'work-bulk-status') {
      const val = e.target.value;
      if (!val) return;
      await busy(e.target, () => runBulk({ ids, status: val }, 'Statuses updated.'));
    }
  });

  /* A second click within 4s confirms. */
  function confirmTwice(button, text) {
    if (button.dataset.armed) { delete button.dataset.armed; return true; }
    const label = button.innerHTML;
    button.dataset.armed = '1'; button.textContent = text;
    setTimeout(() => { if (button.dataset.armed) { delete button.dataset.armed; button.innerHTML = label; } }, 4000);
    return false;
  }

  /* ------------------------------------------------------------------ composer */
  function picker(el, name, selectedVal, allowNone, multi = false) {
    const opts = [...(allowNone ? [['', 'Unassigned', '']] : []), ...PROFILES.map(p => [p, AGENTS[p].name, AGENTS[p].role])];
    const on = [].concat(selectedVal);
    el.innerHTML = opts.map(([v, label, role]) => `<label class="wk-pick-item${multi ? ' is-multi' : ''}" style="--agent:${AGENTS[v]?.color || 'var(--hud-dim)'}">
      <input type="${multi ? 'checkbox' : 'radio'}" name="${name}" value="${esc(v)}" ${on.includes(v) ? 'checked' : ''}>
      ${v ? avatar(v, '') : '<span class="wk-avatar" aria-hidden="true">?</span>'}<span><b>${esc(label)}</b>${role ? `<small>${esc(role)}</small>` : ''}</span></label>`).join('');
  }
  const missionForm = $('work-mission-form');
  const isLive = key => PROFILES.includes(key);
  /* Matches the backend's own default lead for a mission. */
  const defaultLead = () => isLive(filter) ? filter : isLive('research') ? 'research' : 'default';
  function resetPickers() {
    picker(composer.querySelector('[data-pick="assignee"]'), 'assignee', isLive(filter) ? filter : '', true);
    picker(composer.querySelector('[data-pick="workers"]'), 'workers', [defaultLead()], false, true);
    missionHint();
  }
  /* The team can arrive while the dialog is open: redraw the choices and keep what was already ticked. */
  function syncPickers() {
    if (!composer.open) return;
    const ticked = name => [...composer.querySelectorAll(`[name="${name}"]:checked`)].map(i => i.value).filter(isLive);
    const leads = ticked('workers');
    picker(composer.querySelector('[data-pick="assignee"]'), 'assignee', ticked('assignee')[0] || '', true);
    picker(composer.querySelector('[data-pick="workers"]'), 'workers', leads.length ? leads : [defaultLead()], false, true);
    missionHint();
  }
  function missionHint() {
    const picked = [...missionForm.querySelectorAll('[name="workers"]:checked')].map(i => AGENTS[i.value]?.name || i.value);
    const who = picked.length > 1 ? picked.slice(0, -1).join(', ') + ' and ' + picked.at(-1) + ' work side by side' : picked.length ? picked[0] + ' does the work' : 'Pick at least one lead agent';
    missionForm.querySelector('.wk-hint').textContent = picked.length
      ? `${who}, then Atlas checks it and writes the final answer. Hermes starts it within about a minute.` : who + '.';
  }
  missionForm.addEventListener('change', missionHint);
  /* /api/state is fast and already streaming; /api/work can take half a minute, so it must not be what fills the team. */
  updateDynamicAgents(window.ScylaxState?.crew);
  window.addEventListener('scylax:state', event => {
    if (updateDynamicAgents(event.detail?.crew)) { syncPickers(); render(); }
  });
  resetPickers();

  function setKind(kind) {
    composer.querySelectorAll('.wk-tab').forEach(t => t.setAttribute('aria-selected', String(t.dataset.kind === kind)));
    composer.querySelectorAll('[data-pane]').forEach(f => { f.hidden = f.dataset.pane !== kind; });
  }
  function openComposer(kind = 'task', opts = {}) {
    setKind(kind);
    const triageInput = $('work-task-triage');
    if (triageInput) triageInput.value = opts.triage ? 'true' : '';
    if (!composer.open) { composer.querySelectorAll('.wk-form-msg').forEach(m => { m.textContent = ''; }); resetPickers(); composer.showModal(); }
    composer.querySelector(`[data-pane="${kind}"] input:not([type="hidden"]), [data-pane="${kind}"] textarea`)?.focus();
  }
  window.openWorkComposer = openComposer;
  composer.addEventListener('click', e => {
    if (e.target === composer || e.target.closest('[data-close]')) composer.close();
    const tab = e.target.closest('.wk-tab'); if (tab) openComposer(tab.dataset.kind);
  });

  /* Forms: task, mission, automation */
  for (const [id, action, done] of [['work-mission-form', 'mission', 'Mission created. Hermes starts the lead agents within about a minute.'],
                                    ['work-task-form', 'task', 'Task added.'],
                                    ['work-automation-form', 'automation', 'Automation created.']]) {
    const form = $(id); if (!form) continue;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const button = form.querySelector('button:not([type="button"])');
      const fd = new FormData(form);
      const data = Object.fromEntries(fd);
      const inDialog = !!form.closest('dialog');
      const target = inDialog ? form.querySelector('.wk-form-msg') : action === 'automation' ? form.parentElement.querySelector('[role="status"]') : null;
      if (action === 'mission') {
        delete data.workers; data.workers = fd.getAll('workers');
        if (!data.workers.length) { target.textContent = 'Pick at least one lead agent.'; return; }
      }
      button.disabled = true;
      if (target) target.textContent = '';
      try {
        await send({ action, ...data });
        form.reset();
        if (inDialog) composer.close();
        say(done, 'ok'); if (target && !inDialog) target.textContent = done;
        await refresh();
      } catch (error) { if (target) target.textContent = error.message; else say(error.message, 'error'); }
      finally { button.disabled = false; }
    });
  }

  /* ------------------------------------------------------------------ board management */
  function openBoardDialog(mode = 'create') {
    const isNew = mode === 'create';
    $('work-board-dialog-title').textContent = isNew ? 'Create a board' : 'Board settings';
    $('work-board-slug-field').hidden = !isNew;
    $('work-board-slug').required = isNew;
    const archiveBtn = $('work-board-archive-btn');
    archiveBtn.hidden = isNew || currentBoard === 'default';

    if (isNew) {
      boardForm.reset();
    } else {
      const cur = boards.find(b => b.slug === currentBoard) || { slug: currentBoard, name: currentBoard };
      $('work-board-name').value = cur.name || cur.slug;
      $('work-board-slug').value = cur.slug;
      $('work-board-desc').value = cur.description || '';
      $('work-board-workdir').value = cur.default_workdir || '';
    }
    boardForm.dataset.mode = mode;
    boardDialog.showModal();
    $('work-board-name').focus();
  }

  $('work-new-board')?.addEventListener('click', () => openBoardDialog('create'));
  $('work-board-settings')?.addEventListener('click', () => openBoardDialog('edit'));

  boardDialog?.addEventListener('click', e => {
    if (e.target === boardDialog || e.target.closest('[data-close]')) boardDialog.close();
  });

  boardForm?.addEventListener('submit', async e => {
    e.preventDefault();
    const mode = boardForm.dataset.mode;
    const isNew = mode === 'create';
    const name = $('work-board-name').value.trim();
    const slug = isNew ? $('work-board-slug').value.trim().toLowerCase() : currentBoard;
    const description = $('work-board-desc').value.trim();
    const default_workdir = $('work-board-workdir').value.trim();

    try {
      await send({
        action: isNew ? 'create_board' : 'edit_board',
        slug, name, description, default_workdir
      });
      boardDialog.close();
      if (isNew) {
        currentBoard = slug;
        localStorage.setItem('jarvis-work-board', slug);
      }
      say(isNew ? 'Board created.' : 'Board settings saved.', 'ok');
      await refresh();
    } catch (err) { say(err.message, 'error'); }
  });

  $('work-board-archive-btn')?.addEventListener('click', async e => {
    if (currentBoard === 'default') return;
    if (!confirmTwice(e.currentTarget, 'Click again to archive this board')) return;
    try {
      await send({ action: 'archive_board', slug: currentBoard });
      boardDialog.close();
      currentBoard = 'default';
      localStorage.setItem('jarvis-work-board', 'default');
      say('Board archived. Returned to default board.', 'ok');
      await refresh();
    } catch (err) { say(err.message, 'error'); }
  });

  boardSelect?.addEventListener('change', async e => {
    currentBoard = e.target.value;
    localStorage.setItem('jarvis-work-board', currentBoard);
    selected.clear();
    closeSheet();
    await refresh();
  });

  /* ------------------------------------------------------------------ view switches & toolbar */
  document.querySelectorAll('[data-work-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      viewMode = btn.dataset.workView;
      localStorage.setItem('jarvis-work-view', viewMode);
      document.querySelectorAll('[data-work-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.workView === viewMode)));
      render();
    });
  });

  prioritySelect?.addEventListener('change', e => { priorityFilter = e.target.value; render(); });
  sortSelect?.addEventListener('change', e => { sortOrder = e.target.value; localStorage.setItem('jarvis-work-sort', sortOrder); render(); });
  optArchived?.addEventListener('change', e => { showArchived = e.target.checked; localStorage.setItem('jarvis-work-archived', String(showArchived)); render(); });
  optLanes?.addEventListener('change', e => { swimlanes = e.target.checked; localStorage.setItem('jarvis-work-lanes', String(swimlanes)); render(); });
  optCompact?.addEventListener('change', e => { compact = e.target.checked; localStorage.setItem('jarvis-work-compact', String(compact)); render(); });

  // Init control values
  if (sortSelect) sortSelect.value = sortOrder;
  if (optArchived) optArchived.checked = showArchived;
  if (optLanes) optLanes.checked = swimlanes;
  if (optCompact) optCompact.checked = compact;
  document.querySelectorAll('[data-work-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.workView === viewMode)));

  /* ------------------------------------------------------------------ page wiring */
  $('work-new').addEventListener('click', () => openComposer('task'));
  $('work-refresh').addEventListener('click', e => busy(e.currentTarget, async () => { notes.clear(); await refresh(true); say('Board refreshed.', 'ok'); }));
  chips.addEventListener('click', e => { const c = e.target.closest('[data-filter]'); if (c) { filter = c.dataset.filter; render(); } });
  search.addEventListener('input', () => { query = search.value; render(); });
  board.addEventListener('click', e => {
    if (e.target.closest('[data-select-id]')) return;
    const addBtn = e.target.closest('[data-create-in]');
    if (addBtn) {
      openComposer('task', { triage: addBtn.dataset.createIn === 'triage' });
      return;
    }
    const m = e.target.closest('[data-mission-id]'); if (m) return openMissionSheet(m.dataset.missionId);
    const c = e.target.closest('[data-task-id]'); if (c) openSheet(c.dataset.taskId);
  });

  dispatchBtn.addEventListener('click', () => busy(dispatchBtn, async () => {
    await send({ action: 'dispatch' });
    say('Started the next ready card now.', 'ok');
    await refresh();
  }));

  /* Polling */
  let timer = null;
  const onWork = () => !document.querySelector('[data-view="work"]')?.hidden;
  function poll() { clearInterval(timer); timer = setInterval(() => { if (onWork() && !document.hidden && !dragId) refresh(); else clearInterval(timer); }, 15000); }
  document.addEventListener('scylax:view', event => { if (event.detail === 'work') { refresh(); poll(); } else { closeSheet(); composer.open && composer.close(); boardDialog.open && boardDialog.close(); } });

  /* Keyboard Shortcuts */
  document.addEventListener('keydown', e => {
    if (!onWork() || sheet.open || composer.open || boardDialog.open || /input|textarea|select/i.test(document.activeElement?.tagName || '')) return;
    if ((e.key === 'c' || e.key === 'C') && !e.metaKey && !e.ctrlKey) { e.preventDefault(); openComposer('task'); }
    if (e.key === '/') { e.preventDefault(); search.focus(); }
    if (e.key === 'Escape') { selected.clear(); renderSelection(); }
  });

  window.openWorkTask = async id => {
    window.showView('work');
    await refresh();
    if (tasks.some(t => String(t.id) === String(id))) openSheet(id);
    else say('This task is no longer on the board.', 'error');
  };

  render();
  if (location.hash === '#work') { refresh(); poll(); }
})();
