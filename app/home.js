/* Home reads existing sources. Suggestions prepare a message; they never send it. */
(function () {
  const root = document.querySelector('[data-view="home"]');
  if (!root) return;
  const $ = id => document.getElementById(id);
  const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let snapshot = typeof STATE !== 'undefined' ? STATE : null;
  let tasks = [], documents = [], workError = '', docsError = '', loaded = false, refreshing = false;
  let notes = [], notesError = '';
  let selectedTask = null, selectedEvent = null, refreshNotice = '';
  let attentionFilter = 'all';   // Needs your attention: all | blocked | review | alert (calm layout)
  const empty = text => `<p class="home-empty">${escape(text)}</p>`;
  function html(id, content) { if ($(id).innerHTML !== content) $(id).innerHTML = content; }
  function timestamp(value) {
    if (!value) return 0;
    const ms = typeof value === 'number' ? value * (value < 1e12 ? 1000 : 1) : Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }
  const due = task => timestamp(task.due_at || task.due_date || task.deadline);
  const changed = item => timestamp(item.modified || item.completed_at || item.updated_at || item.created_at);
  function owner(key) { if (key === 'you') return 'You'; return (typeof CREW !== 'undefined' && CREW.find(a => a.key === key)?.name) || key || 'Unassigned'; }
  function taskMeta(task, withStatus = true) {
    const date = due(task);
    return [owner(task.assignee), withStatus ? task.status || 'todo' : '', date ? 'Due ' + new Date(date).toLocaleDateString([], {month:'short',day:'numeric'}) : ''].filter(Boolean).join(' · ');
  }
  /* The owner's portrait (calm layout): an agent's face, or an initial for you / nobody. */
  function face(key) {
    const agent = typeof CREW !== 'undefined' && CREW.find(a => a.key === key);
    if (agent && typeof FACE === 'function') return FACE(key, 'home-item-face');
    return `<span class="home-item-face" aria-hidden="true">${escape(owner(key).charAt(0).toUpperCase())}</span>`;
  }
  function taskRow(task, n, badge = '') {
    const cta = badge === 'Needs unblocking' ? 'Unblock' : badge ? 'Review' : '';
    return `<button type="button" class="home-item" data-home-task="${escape(task.id)}">${n ? `<span class="home-number">0${n}</span>` : ''}${face(task.assignee)}<span class="home-item-main">${badge ? `<span class="home-badge"${badge === 'Needs unblocking' ? ' data-tone="bad"' : ''}>${escape(badge)}</span>` : ''}<span class="home-item-title">${escape(task.title || task.id)}</span><span class="home-item-meta">${escape(taskMeta(task, !badge))}</span></span>${cta ? `<span class="home-item-cta" aria-hidden="true">${cta}</span>` : ''}<span class="home-item-arrow" aria-hidden="true">↗</span></button>`;
  }
  function ageText(minutes) {
    if (typeof minutes !== 'number') return '';
    return minutes < 1 ? 'just now' : `${Math.round(minutes)} min old`;
  }
  function relativeTime(value) {
    const at = timestamp(value);
    if (!at) return '';
    const minutes = Math.max(0, Math.round((Date.now() - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`;
    return `${Math.round(minutes / 1440)}d ago`;
  }
  function deploymentHtml(dep) {
    const live = dep?.verified === true && dep.health === 'Healthy' && !dep.stale;
    const deploying = dep?.state === 'running' && !dep.stale;
    const failed = dep?.state === 'failed';
    const tone = live ? 'live' : deploying ? 'running' : failed ? 'failed' : 'unknown';
    const label = live ? 'LIVE' : deploying ? 'DEPLOYING' : failed ? 'FAILED' : 'UNVERIFIED';
    const shortSha = deploying
      ? (dep?.candidate_short_sha || dep?.short_sha)
      : (live ? dep?.short_sha : dep?.last_known_short_sha);
    const title = live
      ? `Azure staging · ${shortSha || 'revision serving'}`
      : deploying
        ? `Deploying ${shortSha || 'new revision'}`
        : failed
          ? `Latest Azure deployment failed${shortSha ? ` · ${shortSha}` : ''}`
          : `Azure revision not verified${shortSha ? ` · last recorded ${shortSha}` : ''}`;
    const meta = [];
    if (deploying && dep?.short_sha) meta.push(`Serving ${dep.short_sha} until the new revision is ready`);
    else if (live && dep?.revision) meta.push(dep.revision);
    const deployed = relativeTime(dep?.deployed_at);
    if (deployed) meta.push(`deployed ${deployed}`);
    const checked = relativeTime(dep?.checked_at || dep?.updated_at);
    if (checked) meta.push(`${dep?.stale ? 'last recorded' : 'checked'} ${checked}`);
    if (dep?.stale) meta.push('status may be stale');
    if (!live && !deploying && dep?.reason) meta.push(dep.reason);
    const content = `<span class="home-deploy-state">${label}</span><span class="home-deploy-copy"><span class="home-deploy-title">${escape(title)}</span><span class="home-deploy-meta">${escape(meta.join(' · ') || 'Azure live status is not available')}</span></span><span class="home-deploy-activity-label">Activity <span aria-hidden="true">↗</span></span>`;
    const url = String(dep?.app_url || '');
    return url
      ? `<div class="home-deploy-row" data-deploy-state="${tone}"><button class="home-deploy-trigger" type="button" data-home-deploy-activity aria-label="${escape('View Azure deployment activity: ' + label + ' ' + title)}">${content}</button><a class="home-deploy-site" href="${escape(url)}" target="_blank" rel="noopener noreferrer" aria-label="Open the live Azure staging site in a new tab" title="Open live Azure site">↗</a></div>`
      : `<div class="home-deploy-row" data-deploy-state="${tone}"><button class="home-deploy-trigger" type="button" data-home-deploy-activity aria-label="${escape('View Azure deployment activity: ' + label + ' ' + title)}">${content}</button></div>`;
  }

  function updateStatus() {
    const refreshState = snapshot?.comms_refresh || {}, caps = snapshot?.capabilities || {};
    if (refreshing) { $('home-updated').textContent = 'Updating your overview…'; return; }
    if (workError || docsError) { $('home-updated').textContent = 'Some sources unavailable'; return; }
    if (refreshState.state === 'running') { $('home-updated').textContent = 'Refreshing mail & calendar…'; return; }
    if (refreshNotice) { $('home-updated').textContent = refreshNotice; return; }
    const failed = ['mail','calendar'].filter(name => ['error','partial'].includes(caps[name]?.refresh_state));
    if (failed.length) {
      const ages = failed.map(name => ageText(caps[name]?.age_min)).filter(Boolean);
      $('home-updated').textContent = `${failed.join(' & ')} ${failed.some(name => caps[name]?.refresh_state === 'partial') ? 'partially available' : 'retry needed'}${ages.length ? ` · ${ages.join(', ')}` : ''}`;
      return;
    }
    $('home-updated').textContent = loaded ? 'Updated ' + new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : 'Loading your overview…';
  }
  function agendaHtml(calendar) {
    const events = window.ScylaxCalendar?.active(calendar) || [];
    if (!snapshot) return empty('Waiting for your calendar…');
    if (!calendar.connected) return empty(calendar.reason || 'Connect your calendar to see your day here.') + '<button type="button" class="home-text-button" data-home-view="settings">Connect calendar ↗</button>';
    const visibleEvents = events.filter(event => !isHomeDismissed(eventDismissKey(event)));
    if (!visibleEvents.length) {
      if (events.length) return empty('Calendar rows are dismissed locally from this view.');
      if (calendar.superseded || calendar.refresh_state === 'pending') return empty('Calendar selection changed. Waiting for a fresh reading…');
      if (typeof calendar.count !== 'number') return empty('Calendar connected. Waiting for its first reading.');
      return empty(calendar.count > 0 && !(calendar.items || []).length ? 'Meeting details are not available yet. Open Meetings for calendar status.' : 'No more meetings on your calendar in the next 7 days.');
    }
    const visible = visibleEvents.slice(0, 3);
    let previousDay = '';
    const rows = visible.map(event => {
      const heading = event.group_ymd !== previousDay
        ? `<h3 class="home-day-heading">${escape(window.ScylaxCalendar.dayLabel(event.group_ymd, event.timezone))}</h3>` : '';
      previousDay = event.group_ymd;
      const row = `<button type="button" class="home-item home-event" data-home-event="${escape(event.uid)}"><span class="home-time">${escape(window.ScylaxCalendar.timeLabel(event))}</span><span class="home-item-main">${event.state === 'in_progress' ? '<span class="home-badge">In progress</span>' : ''}<span class="home-item-title">${escape(event.summary || 'Untitled event')}</span><span class="home-item-meta">${escape(event.calendar_name || calendar.timezone || 'Your calendar')}${event.location ? ` · ${escape(event.location)}` : ''}</span></span><span class="home-item-arrow" aria-hidden="true">↗</span></button>`;
      return `${heading}${homeDismissRow(row, eventDismissKey(event), event.summary || 'calendar event')}`;
    }).join('');
    const retained = calendar.refresh_state === 'error'
      ? empty(`Showing the last calendar reading${ageText(calendar.age_min) ? ` (${ageText(calendar.age_min)})` : ''}. Retry available.`)
      : calendar.stale ? empty(`Showing the last calendar reading${ageText(calendar.age_min) ? ` (${ageText(calendar.age_min)})` : ''}.`) : '';
    const affected = (calendar.coverage || []).filter(item => item.state !== 'ok' || item.partial)
      .map(item => `${item.name}${item.age_min == null ? '' : ` (${ageText(item.age_min)})`}`);
    const coverage = calendar.partial ? empty(`${affected.length ? affected.join(', ') + ': ' : ''}Some selected calendars or pages are unavailable; the event count may be incomplete.`) : '';
    const more = visibleEvents.length > visible.length
      ? `<button type="button" class="home-text-button home-agenda-more" data-home-action="calendar">View all ${visibleEvents.length} events ↗</button>` : '';
    return retained + coverage + rows + more;
  }
  /* Dismissals are browser-only. PR identity is shared across the section; run/notification
     identities change with new activity so dismissing today's item cannot hide tomorrow's. */
  const GH_DISMISSED_KEY = 'jarvis.home.github.dismissed.v1';
  const ghDismissed = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(GH_DISMISSED_KEY) || '[]');
    if (Array.isArray(saved)) saved.filter(key => typeof key === 'string').forEach(key => ghDismissed.add(key));
  } catch (_) { /* Browser storage may be unavailable; dismissals still work for this page. */ }
  const HOME_DISMISSED_KEY = 'jarvis.home.dismissed.v1';
  const homeDismissed = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(HOME_DISMISSED_KEY) || '[]');
    if (Array.isArray(saved)) saved.filter(key => typeof key === 'string').forEach(key => homeDismissed.add(key));
  } catch (_) { /* Keep this page usable when browser storage is unavailable. */ }
  function ghPrIdentity(item) {
    const match = String(item.url || '').match(/^https:\/\/(?:api\.)?github\.com\/(?:repos\/)?([^/]+\/[^/]+)\/pulls?\/(\d+)(?:[/?#]|$)/i);
    const repo = String(item.repo || match?.[1] || '').toLowerCase();
    const number = item.number || match?.[2];
    return repo && number ? [repo, String(number)] : null;
  }
  const ghPrKey = item => 'pr:' + JSON.stringify(ghPrIdentity(item) || [item.repo, item.url || item.title]);
  function ghActionKey(repo) {
    const runs = (repo.runs || []).map(run => {
      const id = run.id || run.run_id || String(run.url || '').match(/\/actions\/runs\/(\d+)/)?.[1];
      return JSON.stringify([run.workflow, id ? String(id) : [run.url, run.at]]);
    }).sort();
    return 'action:' + JSON.stringify([String(repo.repo || '').toLowerCase(), repo.branch,
      runs.length ? runs : [repo.link || repo.url, repo.at]]);
  }
  function ghNotificationKey(item) {
    if (ghPrIdentity(item)) return ghPrKey(item);
    return 'notification:' + JSON.stringify([String(item.repo || '').toLowerCase(),
      item.id || item.thread_id || item.url, item.at || item.updated_at, item.kind, item.title]);
  }
  const homeKey = (kind, identity) => identity == null ? null : `${kind}:${JSON.stringify(identity)}`;
  const taskDismissKey = task => {
    const id = task?.id ?? task?.task_id;
    return id == null || id === '' ? null : homeKey('task', [String(id), String(task?.status || '')]);
  };
  const eventDismissKey = event => event?.uid == null ? null : homeKey('event', [String(event.uid), String(event.start || '')]);
  function alertDismissKey(alert) {
    const id = alert?.id ?? alert?.alert_id ?? alert?.key;
    if (id != null && id !== '') return homeKey('alert', [String(id), alert?.level || alert?.type || '',
      alert?.code || '', alert?.text || alert?.title || '', alert?.at || alert?.created_at || alert?.updated_at || '']);
    const identity = [alert?.source || alert?.service || '', alert?.level || alert?.type || '',
      alert?.code || '', alert?.text || alert?.title || '',
      alert?.at || alert?.created_at || alert?.updated_at || ''];
    return identity.some(Boolean) ? homeKey('alert', identity) : null;
  }
  function resultDismissKey(item) {
    if (item.kind === 'task') return taskDismissKey(item);
    const file = item.path || item.file;
    return file ? homeKey('result', [String(item.agent || ''), String(file), String(changed(item))]) : null;
  }
  const noteDismissKey = note => note?.path ? homeKey('note', [String(note.path), String(note.mtime ?? '')]) : null;
  const isHomeDismissed = key => Boolean(key && homeDismissed.has(key));
  function homeDismissRow(content, key, title, card = false) {
    if (!key || isHomeDismissed(key)) return key ? '' : content;
    const label = `Dismiss ${title || 'item'} locally from this view`;
    return `<div class="home-dismiss-row${card ? ' home-dismiss-card' : ''}">${content}<button type="button" class="home-row-dismiss" data-home-dismiss="${escape(key)}" aria-label="${escape(label)}" title="${escape(label)}. The source is unchanged."><span aria-hidden="true">×</span></button></div>`;
  }
  function ago(iso) {
    const ms = Date.parse(iso || '');
    if (!Number.isFinite(ms)) return '';
    const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
    return min < 1 ? 'just now' : min < 60 ? `${min}m ago` : min < 2880 ? `${Math.round(min / 60)}h ago` : `${Math.round(min / 1440)}d ago`;
  }
  const STATE_ICON = {failing:'✗', running:'●', passing:'✓', cancelled:'–'};
  function ghRow({key, state, title, meta, href, agent, tag}) {
    if (ghDismissed.has(key)) return '';
    const dismissLabel = `Dismiss ${title} locally from this view`;
    return `<div class="home-gh-row" data-gh-key="${escape(key)}"${state ? ` data-gh-state="${escape(state)}"` : ''}>` +
      `<a class="home-item home-gh-link" href="${escape(href)}" target="_blank" rel="noopener noreferrer">` +
      `<span class="home-gh-state" aria-hidden="true">${state ? STATE_ICON[state] || '·' : '·'}</span>` +
      `<span class="home-item-main">${agent ? `<span class="home-gh-agent" data-agent="${escape(agent.toLowerCase())}">by ${escape(agent)}</span>` : ''}${tag ? `<span class="home-gh-tag">${escape(tag)}</span>` : ''}` +
      `<span class="home-item-title">${escape(title)}</span><span class="home-item-meta">${escape(meta)}</span></span><span class="home-item-arrow" aria-hidden="true">↗</span></a>` +
      `<button type="button" class="home-gh-dismiss" data-home-gh-dismiss="${escape(key)}" aria-label="${escape(dismissLabel)}" title="${escape(dismissLabel)}. GitHub is unchanged."><span aria-hidden="true">×</span></button></div>`;
  }
  const short = repo => String(repo || '').split('/').pop();
  function githubHtml(gh) {
    const deployment = deploymentHtml(snapshot?.deployment);
    if (!snapshot) return deployment + empty('Waiting for GitHub…');
    if (!gh.configured) return deployment + empty(gh.reason || 'Connect GitHub to see reviews, pull requests and builds here.') + '<button type="button" class="home-text-button" data-home-view="settings">Connect GitHub ↗</button>';
    if (!gh.connected) return deployment + empty(gh.error ? `GitHub is unavailable right now: ${gh.error}` : 'GitHub connected. Waiting for its first reading.');
    const parts = [deployment];
    const pill = (n, label, cls = '') => n ? `<span class="home-gh-pill ${cls}">${n} ${label}${n === 1 ? '' : 's'}</span>` : '';
    const failing = gh.failures || 0;
    parts.push(`<div class="home-gh-summary" aria-label="Live GitHub counts, including locally dismissed rows">${pill(failing, 'failing build', 'bad') || '<span class="home-gh-pill good">All builds passing</span>'}${pill(gh.review_count, 'review')}${pill((gh.prs || []).length, 'open PR')}${pill(gh.notification_count, 'notification')}</div><p class="home-gh-note">Live GitHub counts · Dismissals only affect this view.</p>`);
    if ((gh.missing || []).length) {
      parts.push(`<p class="home-gh-warn">${escape(gh.missing.join(', '))} ${gh.missing.length === 1 ? 'isn’t' : 'aren’t'} visible to the GitHub connection. If the organisation restricts third-party apps, approve Composio for it in <a href="https://github.com/settings/applications" target="_blank" rel="noopener noreferrer">GitHub settings ↗</a>.</p>`);
    }
    if (gh.stale || gh.error) parts.push(empty(`Showing the last GitHub reading${typeof gh.age_min === 'number' ? ` (${ageText(gh.age_min)})` : ''}${gh.error ? '. Retry available.' : '.'}`));

    const groups = [];
    const group = (heading, rows, limit = 3) => {
      const visible = rows.filter(Boolean).slice(0, limit);
      return visible.length ? `<h3 class="home-day-heading">${escape(heading)}</h3>${visible.join('')}` : '';
    };
    // 1. Waiting on your review.
    groups.push(group('Needs your review', (gh.reviews || []).map(p => ghRow({
      key: ghPrKey(p), title: p.title, href: p.url, agent: p.agent,
      meta: [`${short(p.repo)} #${p.number}`, p.author && `@${p.author}`, ago(p.created_at)].filter(Boolean).join(' · ')}))));
    // 2. Your PRs and the team's, blocked ones first.
    groups.push(group('Pull requests', (gh.prs || []).map(p => ghRow({
      key: ghPrKey(p), state: p.conflicts ? 'failing' : p.checks, title: p.title, href: p.url, agent: p.agent,
      tag: p.draft ? 'Draft' : '',
      meta: [`${short(p.repo)} #${p.number}`,
        p.checks === 'failing' ? 'checks failing' : p.checks === 'running' ? 'checks running' : p.checks === 'passing' ? 'checks passing' : '',
        p.review, p.conflicts ? 'merge conflicts' : '', ago(p.updated_at)].filter(Boolean).join(' · ')})), 4));
    // 3. Latest main-branch build per tracked repo, failures first.
    const builds = (gh.repos || []).filter(r => r.state).sort((a, b) => (a.state === 'failing' ? -1 : 0) - (b.state === 'failing' ? -1 : 0));
    groups.push(group('Actions', builds.map(r => {
      const failed = (r.runs || []).filter(x => x.status === 'failing').map(x => x.workflow);
      return ghRow({key: ghActionKey(r), state: r.state, title: r.repo, href: r.link || r.url,
        meta: [failed.length ? `${failed.join(', ')} failed` : (r.runs || []).map(x => x.workflow).slice(0, 2).join(', ') || 'checks',
          r.branch, ago(r.at)].filter(Boolean).join(' · ')});
    }), 4));
    // 4. Unread notifications, build failures first.
    groups.push(group('Notifications', (gh.notifications || []).map(n => ghRow({
      key: ghNotificationKey(n), state: n.failed ? 'failing' : '', title: n.title, href: n.url,
      tag: n.failed ? 'Build failed' : n.reason === 'review_requested' ? 'Review requested' : n.reason === 'mention' ? 'Mention' : '',
      meta: [short(n.repo), ago(n.at)].filter(Boolean).join(' · ')}))));
    parts.push(...groups);
    if (gh.issue_count) parts.push(`<a class="home-text-button home-gh-issues" href="https://github.com/issues/assigned" target="_blank" rel="noopener noreferrer">${gh.issue_count} issue${gh.issue_count === 1 ? '' : 's'} assigned to you ↗</a>`);
    const quiet = !(gh.reviews || []).length && !(gh.prs || []).length && !builds.length && !(gh.notifications || []).length;
    if (quiet) parts.push(empty((gh.repos || []).length
      ? `Nothing waiting on you. Watching ${gh.repos.length} repo${gh.repos.length === 1 ? '' : 's'}; none has Actions runs yet.`
      : 'Nothing waiting on you on GitHub.'));
    else if (!groups.some(Boolean)) parts.push(empty('Current GitHub rows are dismissed locally. Live counts are unchanged.'));
    return parts.join('');
  }

  function render() {
    const now = new Date();
    $('home-date').textContent = now.toLocaleDateString([], {weekday:'long',month:'long',day:'numeric'}).toUpperCase();
    $('home-greeting').textContent = `Good ${now.getHours() < 12 ? 'morning' : now.getHours() < 18 ? 'afternoon' : 'evening'}, Mubarak.`;
    // A small wave by time of day; drawn by CSS so the heading text itself stays plain.
    $('home-greeting').dataset.emoji = now.getHours() < 12 ? '☀️' : now.getHours() < 18 ? '👋' : '🌙';
    const caps = snapshot?.capabilities || {}, calendar = caps.calendar || {}, mail = caps.mail || {};
    const reviews = tasks.filter(t => ['review','blocked'].includes(t.status));
    const active = tasks.filter(t => !['done','cancelled','canceled','archived'].includes(t.status));
    const summary = [];
    if (loaded && !workError) summary.push(active.length ? `${active.length} open task${active.length === 1 ? '' : 's'} across your team` : 'Your team’s task board is clear');
    const perAccount = cap => (cap.accounts || []).length > 1 ? cap.accounts.map(a => `${a.count}${a.partial ? '+' : ''} ${a.label}`).join(', ') : '';
    if (perAccount(calendar)) summary.push(`Meetings in the next 7 days: ${perAccount(calendar)}`);
    else if (calendar.connected && typeof calendar.count === 'number') summary.push(`${calendar.count}${calendar.partial ? '+' : ''} upcoming meeting${calendar.count === 1 ? '' : 's'} in the next 7 days${calendar.stale ? ' (last calendar reading)' : ''}`);
    if (perAccount(mail)) summary.push(`Unread email: ${perAccount(mail)}`);
    else if (mail.connected && typeof mail.count === 'number') summary.push(`${mail.count}${mail.partial ? '+' : ''} unread email${mail.count === 1 ? '' : 's'}${mail.stale ? ' (last inbox reading)' : ''}`);
    const gh = snapshot?.github || {};
    if (gh.connected && gh.failures) summary.push(`${gh.failures} failing build${gh.failures === 1 ? '' : 's'} on GitHub`);
    $('home-brief').textContent = summary.length ? summary.join(' · ') + '.' : 'Your day and your team, together in one place.';
    const badge = (id, value, label) => {
      const el = $(id); if (!el) return;
      el.hidden = !(typeof value === 'number' && value > 0);
      el.textContent = el.hidden ? '' : (value > 99 ? '99+' : String(value));
      el.title = el.hidden ? '' : `${value} ${label}`;
      el.parentElement.setAttribute('aria-label', el.parentElement.querySelector('.home-launch-name').textContent + (el.hidden ? '' : `, ${value} ${label}`));
    };
    // With several accounts the badge follows the main one, since one total would hide it.
    const mainMail = (mail.accounts || []).length > 1 ? mail.accounts[0] : null;
    badge('home-launch-mail', mail.connected ? (mainMail ? mainMail.count : mail.count) : null, mainMail ? `${mainMail.label} unread` : 'unread');
    const inboxLink = root.querySelector('[data-launch="gmail"]');
    if (inboxLink?.tagName === 'A' && window.ScylaxLinks?.homeUrl) inboxLink.href = window.ScylaxLinks.homeUrl('mail', mail);
    badge('home-launch-kanban', loaded && !workError ? active.length : null, 'open');

    const rank = {urgent:0,high:1,normal:2,medium:2,low:3};
    const ordered = active.filter(t => !['blocked','review'].includes(t.status)).sort((a,b) =>
      (due(a) || Infinity) - (due(b) || Infinity) || (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2) ||
      (a.status === 'running' ? -1 : 0) - (b.status === 'running' ? -1 : 0));
    const visiblePriorities = ordered.filter(t => !isHomeDismissed(taskDismissKey(t))).slice(0, 3);
    html('home-priorities', workError ? empty(workError) : !loaded ? empty('Loading your task board…') :
      visiblePriorities.length ? visiblePriorities.map((t,i) => homeDismissRow(taskRow(t,i+1), taskDismissKey(t), t.title || t.id)).join('') :
        empty(ordered.length ? 'Priority rows are dismissed locally from this view.' : active.length ? 'Your open work is waiting for review or input. See Needs your attention.' : 'No open priorities. Capture a task when something comes to mind.'));
    $('home-priorities').setAttribute('aria-busy', String(!loaded));

    html('home-agenda', agendaHtml(calendar));
    html('home-github', githubHtml(snapshot?.github || {}));
    const failing = snapshot?.github?.connected ? Number(snapshot.github.failures) || 0 : 0;
    $('home-more-count').hidden = !failing; $('home-more-count').textContent = failing ? `${failing} failing` : '';

    const alerts = (snapshot?.alerts || []).filter(a => !['info','debug'].includes(a.level));
    $('home-attention-count').textContent = !snapshot || !loaded || workError ? '—' : String(reviews.length + alerts.length);
    // Blocked first: an agent that is stuck costs more than a review that is waiting.
    const visibleReviews = reviews.filter(task => !isHomeDismissed(taskDismissKey(task)))
      .sort((x, y) => (x.status === 'blocked' ? 0 : 1) - (y.status === 'blocked' ? 0 : 1));
    const visibleAlerts = alerts.filter(alert => !isHomeDismissed(alertDismissKey(alert)));
    const attentionEmpty = !loaded || !snapshot ? 'Checking reviews and alerts…' : workError ? 'Task reviews could not be checked.' :
      !reviews.length && !alerts.length ? 'Nothing waiting on you. We’ll surface reviews, blockers and alerts here.' :
        'Attention rows are dismissed locally from this view.';
    // The filter only appears when there is more than one kind of thing to sort through.
    const calm = !document.documentElement.classList.contains('immersive');
    const kinds = [['all', 'All', visibleReviews.length + visibleAlerts.length],
      ['blocked', 'Blocked', visibleReviews.filter(t => t.status === 'blocked').length],
      ['review', 'Reviews', visibleReviews.filter(t => t.status !== 'blocked').length],
      ['alert', 'Alerts', visibleAlerts.length]];
    const mixed = calm && kinds.slice(1).filter(kind => kind[2]).length > 1;
    if (!mixed || !kinds.some(kind => kind[0] === attentionFilter && kind[2])) attentionFilter = 'all';
    $('home-attention-filter').hidden = !mixed;
    html('home-attention-filter', mixed ? kinds.filter(kind => kind[2]).map(([key, label, count]) =>
      `<button type="button" data-home-filter="${key}" aria-pressed="${attentionFilter === key}">${label}<span>${count}</span></button>`).join('') : '');
    const wanted = t => attentionFilter === 'all' || (attentionFilter === 'blocked' ? t.status === 'blocked' : attentionFilter === 'review' && t.status !== 'blocked');
    const matching = visibleReviews.filter(wanted), shownReviews = matching.slice(0, 8);
    const shownAlerts = (attentionFilter === 'all' || attentionFilter === 'alert' ? visibleAlerts : []).slice(0, 3);
    const hiddenReviews = matching.length - shownReviews.length;
    html('home-attention', (workError ? empty(workError) : '') + shownReviews.map(t =>
      homeDismissRow(taskRow(t, null, t.status === 'blocked' ? 'Needs unblocking' : 'Ready for review'), taskDismissKey(t), t.title || t.id)).join('') +
      shownAlerts.map(a => {
        const row = `<button type="button" class="home-item" data-home-action="alerts"><span class="home-item-face" data-kind="alert" aria-hidden="true">!</span><span class="home-item-main"><span class="home-badge" data-tone="info">System alert</span><span class="home-item-title">${escape(a.text || a.title || 'System alert')}</span><span class="home-item-meta">Open alerts ↗</span></span><span class="home-item-cta" aria-hidden="true">Open</span></button>`;
        return homeDismissRow(row, alertDismissKey(a), a.text || a.title || 'system alert');
      }).join('') +
      (hiddenReviews > 0 ? `<button type="button" class="home-text-button home-attention-more" data-home-view="work">${hiddenReviews} more on the Work board ↗</button>` : '') +
      (!visibleReviews.length && !visibleAlerts.length ? empty(attentionEmpty) : ''));

    /* ---- Calm layout: one sentence of focus, a context line on every tile, the day at a glance ---- */
    const blocked = reviews.filter(t => t.status === 'blocked').length, need = reviews.length + alerts.length;
    const events = (window.ScylaxCalendar?.active(calendar) || []).filter(event => !isHomeDismissed(eventDismissKey(event)));
    const nextEvent = events.find(event => !event.all_day) || events[0];
    const focus = [];
    if (snapshot && loaded && !workError) {
      focus.push(need ? `<strong>${need}</strong> thing${need === 1 ? ' needs' : 's need'} you.` : 'Nothing is waiting on you.');
      if (blocked) focus.push(`<strong>${blocked}</strong> ${blocked === 1 ? 'is' : 'are'} blocked and can’t move without you.`);
      if (nextEvent) focus.push(`Next up: ${escape(nextEvent.summary || 'a meeting')}, ${escape(window.ScylaxCalendar.dayLabel(nextEvent.group_ymd, nextEvent.timezone).toLowerCase())} ${escape(window.ScylaxCalendar.timeLabel(nextEvent))}.`);
    }
    html('home-focus', focus.join(' '));
    const count = status => active.filter(t => t.status === status).length;
    const kpi = (name, text) => { const el = root.querySelector(`[data-kpi-sub="${name}"]`); if (el && el.textContent !== text) el.textContent = text; };
    $('home-kpi-work').textContent = loaded && !workError ? String(active.length) : '—';
    kpi('work', !loaded ? 'loading the board' : workError ? 'board unavailable' :
      [[count('running'), 'running'], [count('review'), 'in review'], [blocked, 'blocked']].filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join(' · ') ||
        (active.length ? 'queued, none running' : 'board is clear'));
    // An old reading says how old it is, so a figure is never silently out of date.
    const stale = cap => !cap.stale ? '' : typeof cap.age_min !== 'number' ? ' · old reading' : cap.age_min < 90 ? ` · ${Math.round(cap.age_min)} min old` : ` · ${Math.round(cap.age_min / 60)}h old`;
    const others = (mail.accounts || []).length > 1 ? mail.accounts.slice(1).map(acc => `${acc.count}${acc.partial ? '+' : ''} ${acc.label}`).join(', ') + ' ' : '';
    kpi('mail', !mail.connected ? 'not connected' : typeof mail.count !== 'number' ? 'waiting for the first reading' : `${others}unread${stale(mail)}`);
    // The tile counts every alert; only the ones above "info" are asking for anything.
    kpi('alerts', !snapshot ? '' : alerts.length ? `${alerts.length} need${alerts.length === 1 ? 's' : ''} a look` : (snapshot.alerts || []).length ? 'for information only' : 'all quiet');
    root.querySelector('[data-kpi-sub="alerts"]')?.closest('.chip')?.setAttribute('data-tone', alerts.length ? 'warn' : '');
    const nextAt = calendar.next?.at ? new Date(calendar.next.at) : null;
    kpi('calendar', !calendar.connected ? 'not connected' : typeof calendar.count !== 'number' ? 'waiting for the first reading' :
      (nextAt && !Number.isNaN(nextAt.getTime()) ? `next ${nextAt.toLocaleString([], calendar.next.all_day ? {weekday:'short'} : {weekday:'short',hour:'2-digit',minute:'2-digit'})}` : 'next 7 days') + stale(calendar));
    const dep = snapshot?.deployment || {};
    kpi('github', dep.state === 'running' && !dep.stale ? `deploying${dep.step ? ` · step ${dep.step}/${dep.total_steps}` : ''}` :
      !gh.configured ? 'not connected' : !(gh.connected && typeof gh.failures === 'number') ? 'waiting for the first reading' :
        gh.failures ? `failing build${gh.failures === 1 ? '' : 's'}${stale(gh)}` : `all passing${stale(gh)}`);
    const glanceEvent = nextEvent
      ? `<button type="button" class="home-item home-event" data-home-event="${escape(nextEvent.uid)}"><span class="home-time">${escape(window.ScylaxCalendar.timeLabel(nextEvent))}</span><span class="home-item-main"><span class="home-item-title">${escape(nextEvent.summary || 'Untitled event')}</span><span class="home-item-meta">${escape([window.ScylaxCalendar.dayLabel(nextEvent.group_ymd, nextEvent.timezone), nextEvent.calendar_name].filter(Boolean).join(' · '))}</span></span><span class="home-item-arrow" aria-hidden="true">↗</span></button>`
      : `<p class="home-glance-none">${escape(!snapshot ? 'Waiting for your calendar…' : !calendar.connected ? 'Calendar is not connected.' : 'Nothing on your calendar in the next 7 days.')}</p>`;
    const glanceWork = visiblePriorities.length ? visiblePriorities.map((t, i) => taskRow(t, i + 1)).join('')
      : `<p class="home-glance-none">${escape(!loaded ? 'Loading your task board…' : workError ? workError : active.length ? 'Open work is waiting on reviews, not on a next step.' : 'No open priorities.')}</p>`;
    html('home-glance', `<div><p class="home-glance-label">Top priorities</p>${glanceWork}</div><div><p class="home-glance-label">Next meeting</p>${glanceEvent}</div>`);

    const allResults = [...documents.map(d => ({...d,kind:'doc'})), ...tasks.filter(t => t.status === 'done').map(t => ({...t,kind:'task'}))]
      .sort((a,b) => changed(b) - changed(a));
    const results = allResults.filter(item => !isHomeDismissed(resultDismissKey(item))).slice(0,3);
    html('home-results', (docsError ? empty(docsError) : '') + (results.length ? results.map(item => {
      const row = `<button type="button" class="home-result" ${item.kind === 'doc' ? `data-home-doc="${escape(item.file)}" data-home-agent="${escape(item.agent)}"` : `data-home-task="${escape(item.id)}"`}><span class="home-eyebrow">${item.kind === 'doc' ? 'DOCUMENT' : 'COMPLETED TASK'} · ${escape(owner(item.agent || item.assignee))}</span><span class="home-item-title">${escape(item.title || item.file || item.id)}</span><span class="home-item-meta">${escape(item.status || 'Saved')}${changed(item) ? ' · ' + escape(new Date(changed(item)).toLocaleDateString([], {month:'short',day:'numeric'})) : ''} <span aria-hidden="true">↗</span></span></button>`;
      return homeDismissRow(row, resultDismissKey(item), item.title || item.file || item.id, true);
    }).join('') : empty(allResults.length ? 'Recent results are dismissed locally from this view.' : !loaded ? 'Looking for recent results…' : workError || docsError ? 'Some results are unavailable. Try refreshing.' : 'Finished tasks and saved documents will land here.')));
    // Newest vault notes, so agent write-ups (wiki, requests, outputs) are one click away.
    const folderName = f => f ? f.charAt(0).toUpperCase() + f.slice(1).replace(/[-_]/g, ' ') : 'Vault root';
    const visibleNotes = notes.filter(note => !isHomeDismissed(noteDismissKey(note)));
    html('home-knowledge', notesError ? empty(notesError) : !loaded ? empty('Reading the vault…') :
      visibleNotes.length ? visibleNotes.map(n => {
        const row = `<button type="button" class="home-item" data-home-note="${escape(n.path)}"><span class="home-item-main"><span class="home-item-title">${escape(n.title || n.path)}</span><span class="home-item-meta">${escape(folderName(n.folder))} · ${escape(ago(new Date(n.mtime * 1000).toISOString()))}</span></span><span class="home-item-arrow" aria-hidden="true">↗</span></button>`;
        return homeDismissRow(row, noteDismissKey(n), n.title || n.path);
      }).join('') : empty(notes.length ? 'Knowledge rows are dismissed locally from this view.' : 'Notes your team writes to the vault will show up here.'));
    updateStatus();
  }

  async function read(path) {
    const response = await fetch(path, {cache:'no-store',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('Could not load overview source');
    return response.json();
  }
  async function refresh(includeComms = false) {
    if (refreshing) return;
    refreshing = true;
    $('home-refresh').disabled = true;
    refreshNotice = '';
    updateStatus();
    const comms = includeComms
      ? fetch('/api/comms/refresh', {method:'POST',cache:'no-store',signal:AbortSignal.timeout(15000)})
        .then(async response => ({ok:response.ok, ...await response.json()}))
      : Promise.resolve(null);
    const [work, content, commsResult, vault] = await Promise.allSettled([read('/api/work'),read('/api/content'),comms,
      fetch('/api/knowledge/recent?limit=4', {cache:'no-store',signal:AbortSignal.timeout(15000)})
        .then(async r => ({ok:r.ok, ...await r.json()}))]);
    const vaultValue = vault.status === 'fulfilled' ? vault.value : null;
    notesError = vaultValue?.ok && Array.isArray(vaultValue.notes) ? '' : vaultValue?.error || 'The vault is unavailable. Try refreshing.';
    if (!notesError) notes = vaultValue.notes;
    workError = work.status === 'fulfilled' && Array.isArray(work.value?.tasks) ? '' : 'Task board unavailable. Try refreshing.';
    docsError = content.status === 'fulfilled' && Array.isArray(content.value?.shelves) ? '' : 'Library unavailable. Try refreshing.';
    if (!workError) {
      tasks = work.value.tasks;
      window.__jarvisHomeWorkSnapshot = work.value;
      document.dispatchEvent(new CustomEvent('scylax:home-work', {detail:work.value}));
    }
    if (!docsError) documents = (content.value.shelves || []).flatMap(s => (s.docs || []).map(d => ({...d,agent:s.agent})));
    loaded = true; refreshing = false;
    $('home-refresh').disabled = false;
    if (includeComms) {
      const value = commsResult.status === 'fulfilled' ? commsResult.value : null;
      refreshNotice = !value?.ok ? 'Mail & calendar refresh unavailable' :
        value.state === 'cooldown' ? `Mail & calendar retry in ${value.retry_after_seconds || 60}s` :
        value.state === 'running' ? 'Refreshing mail & calendar…' : 'Mail & calendar are current';
    }
    render();
  }
  function go(view) { window.showView(view); }
  function suggest(prompt, agent = 'default') {
    go('chat');
    const input = $('chat-text');
    // Keep an existing draft and its recipient together.
    if (input.value.trim()) { input.focus(); toast('Your unsent draft is still here.'); return; }
    loadChat(agent); input.value = prompt; input.focus();
  }
  function chip(kind) {
    window.ScylaxSubnav?.pick('home', 'overview');   // the tiles live on the Overview sub-page
    const target = root.querySelector(`[data-cap="${kind}"], [data-live="${kind}"]`);
    if (CHIP_OPEN !== kind) target?.closest('.chip')?.click();
    root.querySelector('.chips')?.scrollIntoView({block:'center',behavior:'smooth'});
  }
  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.homeDeployActivity !== undefined) {
      event.preventDefault();
      document.querySelector('.chip.hud-panel.builds')?.click();
      return;
    }
    if (button.dataset.homeDismiss) {
      event.preventDefault();
      event.stopPropagation();
      const key = button.dataset.homeDismiss;
      const scope = button.closest('#home-priorities, #home-agenda, #home-attention, #home-results, #home-knowledge') || root;
      const before = [...scope.querySelectorAll('button[data-home-dismiss]')];
      const index = before.indexOf(button);
      homeDismissed.add(key);
      try { localStorage.setItem(HOME_DISMISSED_KEY, JSON.stringify([...homeDismissed])); } catch (_) { /* Keep the page dismissal. */ }
      render();
      const remaining = [...scope.querySelectorAll('button[data-home-dismiss]')];
      const target = remaining[Math.min(index, remaining.length - 1)];
      if (target) target.focus();
      else { scope.setAttribute('tabindex', '-1'); scope.focus(); }
      return;
    }
    if (button.dataset.homeGhDismiss) {
      event.preventDefault();
      event.stopPropagation();
      const index = [...root.querySelectorAll('.home-gh-dismiss')].indexOf(button);
      ghDismissed.add(button.dataset.homeGhDismiss);
      try { localStorage.setItem(GH_DISMISSED_KEY, JSON.stringify([...ghDismissed])); } catch (_) { /* Keep the page dismissal. */ }
      html('home-github', githubHtml(snapshot?.github || {}));
      const remaining = root.querySelectorAll('.home-gh-dismiss');
      (remaining[Math.min(index, remaining.length - 1)] || $('home-github-link'))?.focus();
      return;
    }
    if (button.dataset.homeFilter) {
      attentionFilter = button.dataset.homeFilter;
      render();
      $('home-attention-filter').querySelector(`[data-home-filter="${attentionFilter}"]`)?.focus();
      return;
    }
    if (button.dataset.homeSide) {
      const side = button.dataset.homeSide;
      if (side === 'left' || side === 'right') {
        const next = !homeSides[side];
        setHomeSides({ ...homeSides, [side]: next });
        const focusTarget = root.querySelector(
          `${next ? '.home-side-rail' : '.home-side-toggle'}[data-home-side="${side}"]`
        );
        focusTarget?.focus();
      }
      return;
    }
    if (button.dataset.homeSidesToggle !== undefined) {
      const bothCollapsed = homeSides.left && homeSides.right;
      setHomeSides({ left: !bothCollapsed, right: !bothCollapsed });
      return;
    }
    if (button.dataset.homeSub) { window.ScylaxSubnav?.pick('home', button.dataset.homeSub); return; }
    if (button.dataset.homeView) return go(button.dataset.homeView);
    if (button.dataset.homeEvent) {
      selectedEvent = (window.ScylaxCalendar?.active(snapshot?.capabilities?.calendar) || [])
        .find(item => item.uid === button.dataset.homeEvent);
      if (!selectedEvent) return;
      $('home-event-title').textContent = selectedEvent.summary || 'Untitled event';
      $('home-event-when').textContent = `${window.ScylaxCalendar.dayLabel(selectedEvent.group_ymd, selectedEvent.timezone)} · ${window.ScylaxCalendar.timeLabel(selectedEvent)} · ${selectedEvent.timezone}`;
      $('home-event-calendar').textContent = selectedEvent.calendar_name || 'Your calendar';
      $('home-event-location').textContent = selectedEvent.location || '';
      $('home-event-description').textContent = selectedEvent.description || '';
      $('home-event-link').hidden = !/^https?:\/\//i.test(selectedEvent.event_url || '');
      if (!$('home-event-link').hidden) $('home-event-link').href = selectedEvent.event_url;
      $('home-event-join').hidden = !/^https?:\/\//i.test(selectedEvent.join_url || '');
      if (!$('home-event-join').hidden) $('home-event-join').href = selectedEvent.join_url;
      $('home-event-dialog').showModal(); return;
    }
    if (button.dataset.homeTask) {
      selectedTask = tasks.find(t => String(t.id) === button.dataset.homeTask);
      if (!selectedTask) return;
      $('home-task-title').textContent = selectedTask.title || selectedTask.id;
      $('home-task-meta').textContent = taskMeta(selectedTask);
      $('home-task-body').textContent = selectedTask.body || selectedTask.latest_summary || 'No additional brief on this task.';
      $('home-task-dialog').showModal(); return;
    }
    if (button.dataset.homeNote) {
      if (window.openKnowledgeNote) window.openKnowledgeNote(button.dataset.homeNote); else go('knowledge');
      return;
    }
    if (button.dataset.homeDoc) {
      LIB.filter = 'all'; LIB.status = null; LIB.q = '';
      go('library'); openDoc(button.dataset.homeAgent,button.dataset.homeDoc); return;
    }
    const action = button.dataset.homeAction;
    if (action === 'calendar' || action === 'alerts') return chip(action);
    if (action === 'capture') {
      go('work'); window.openWorkComposer?.('task');
    }
    if (action === 'brief') suggest('Brief me on today: upcoming commitments, open work, and anything needing my decision. Check your connected sources and keep it concise.');
    if (action === 'prepare') {
      const next = (window.ScylaxCalendar?.active(snapshot?.capabilities?.calendar) || []).find(e => !e.all_day && e.state === 'upcoming');
      suggest(next ? `Help me prepare for ${next.summary || 'my next meeting'} at ${next.start}. Check the relevant context and suggest a concise agenda.` : 'Help me prepare for my next meeting. Check my calendar first.', 'assistant');
    }
  });
  $('home-task-dialog').querySelector('.home-dialog-close').addEventListener('click', () => $('home-task-dialog').close());
  $('home-event-dialog').querySelector('.home-dialog-close').addEventListener('click', () => $('home-event-dialog').close());
  // <dialog> returns focus to its opener, but Home re-renders on every state push, so the
  // opener may have been replaced while the dialog was open. Refocus the matching row.
  [['home-event-dialog', 'homeEvent', 'data-home-event'], ['home-task-dialog', 'homeTask', 'data-home-task']]
    .forEach(([id, key, attr]) => {
      let opener = null;
      root.addEventListener('click', event => {
        const button = event.target.closest(`[${attr}]`);
        if (button) opener = button.dataset[key];
      }, true);
      $(id).addEventListener('close', () => setTimeout(() => {
        if (opener === null || (document.activeElement && document.activeElement !== document.body)) return;
        const match = [...root.querySelectorAll(`[${attr}]`)].find(el => el.dataset[key] === opener);
        if (match && !root.hidden) match.focus();
      }));
    });
  $('home-event-prepare').addEventListener('click', () => {
    if (!selectedEvent) return;
    $('home-event-dialog').close();
    suggest(`Help me prepare for ${selectedEvent.summary || 'this meeting'} at ${selectedEvent.start}. Check the relevant context and suggest a concise agenda.`, 'assistant');
  });
  $('home-task-open').addEventListener('click', () => {
    $('home-task-dialog').close(); window.openWorkTask(selectedTask.id);
  });
  $('home-task-discuss').addEventListener('click', () => {
    $('home-task-dialog').close(); suggest(`Let’s discuss task ${selectedTask.id}: ${selectedTask.title}. What is its current status and next step?`, selectedTask.assignee || 'default');
  });
  $('home-refresh').addEventListener('click', () => refresh(true));
  window.addEventListener('scylax:work-updated', () => refresh());
  window.addEventListener('scylax:state', event => {
    snapshot = event.detail;
    if (refreshNotice === 'Refreshing mail & calendar…' && snapshot?.comms_refresh?.state !== 'running') refreshNotice = '';
    render();
  });
  document.addEventListener('scylax:view', event => { if (event.detail === 'home') refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !root.hidden) refresh(); });
  setInterval(() => { if (!document.hidden && !root.hidden) refresh(); },30000);
  render();
  if (!root.hidden) refresh();

  // The deck sits below the fold inside .stage, whose scrollbar macOS hides. Until any of it is
  // on screen, a pinned cue says it is there and takes you to it.
  const more = $('home-more'), deck = $('home-deck');
  if (more && deck && 'IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => { more.hidden = entry.isIntersecting; },
      {rootMargin: '0px 0px -60px 0px'}).observe(deck);
    more.addEventListener('click', () => deck.scrollIntoView({behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start'}));
  }

  // Quick-launch dropdowns (Security Tools, Comms Channels). One open at a time; Escape, a click
  // elsewhere, or choosing a link closes it. Arrow keys move through the items.
  const launchGroups = [...root.querySelectorAll('.home-launch-group')];
  const setLaunchMenu = (group, open, restoreFocus = false) => {
    const trigger = group.querySelector('.home-launch-trigger'), menu = group.querySelector('.home-launch-menu');
    group.classList.toggle('open', open);
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (!open && restoreFocus) trigger.focus();
  };
  const closeLaunchMenus = () => launchGroups.forEach(group => setLaunchMenu(group, false));
  launchGroups.forEach(group => {
    const trigger = group.querySelector('.home-launch-trigger'), menu = group.querySelector('.home-launch-menu');
    const items = () => [...menu.querySelectorAll('[role="menuitem"]')];
    trigger.addEventListener('click', event => {
      const open = menu.hidden;
      launchGroups.forEach(other => setLaunchMenu(other, other === group && open));
      if (open && event.detail === 0) items()[0]?.focus();   // keyboard-initiated: land on the first item
    });
    menu.addEventListener('click', event => { if (event.target.closest('a')) setLaunchMenu(group, false); });
    group.addEventListener('keydown', event => {
      const list = items(), at = list.indexOf(document.activeElement);
      if (event.key === 'Escape' && !menu.hidden) { event.preventDefault(); setLaunchMenu(group, false, true); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (menu.hidden) { launchGroups.forEach(other => setLaunchMenu(other, other === group)); list[0]?.focus(); return; }
        const next = event.key === 'ArrowDown' ? (at + 1) % list.length : (at <= 0 ? list.length - 1 : at - 1);
        list[next]?.focus();
      } else if (event.key === 'Tab' && !menu.hidden) {
        // Leaving the list by Tab closes it rather than leaving a menu hanging open.
        setTimeout(() => { if (!group.contains(document.activeElement)) setLaunchMenu(group, false); }, 0);
      }
    });
  });
  document.addEventListener('click', event => { if (!event.target.closest('.home-launch-group')) closeLaunchMenus(); });
  document.addEventListener('scylax:view', closeLaunchMenus);

  // Card spotlight: home.css paints a soft glow at --mx / --my on the card under the pointer.
  // Mouse only - a finger has no hover, and one write per frame keeps it off the layout path.
  let spotlightFrame = 0;
  root.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' || spotlightFrame) return;
    const card = event.target.closest?.('.home-section');
    if (!card) return;
    spotlightFrame = requestAnimationFrame(() => {
      spotlightFrame = 0;
      const box = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${event.clientX - box.left}px`);
      card.style.setProperty('--my', `${event.clientY - box.top}px`);
    });
  }, {passive: true});

  // Immersive Home: collapsible Today (left) and Act (right) side panels to give the
  // central Global Orchestration Layer more room. Persisted per browser.
  const HOME_SIDES_KEY = 'scylax-home-sides-v2';
  let homeSides = { left: true, right: true };
  try {
    const saved = JSON.parse(localStorage.getItem(HOME_SIDES_KEY) || 'null');
    if (saved && typeof saved.left === 'boolean' && typeof saved.right === 'boolean') {
      homeSides = { left: Boolean(saved.left), right: Boolean(saved.right) };
    }
  } catch (_) { /* Keep in-memory state if storage is unavailable. */ }
  function applyHomeSides() {
    const grid = root.querySelector('.home-grid');
    if (!grid) return;
    grid.classList.toggle('is-left-collapsed', homeSides.left);
    grid.classList.toggle('is-right-collapsed', homeSides.right);
    ['left', 'right'].forEach(side => {
      const collapsed = homeSides[side];
      root.querySelectorAll(`[data-home-side="${side}"]`).forEach(btn => {
        btn.setAttribute('aria-expanded', String(!collapsed));
      });
    });
    const expandBtn = $('home-stage-expand');
    if (expandBtn) {
      const focused = homeSides.left && homeSides.right;
      expandBtn.setAttribute('aria-pressed', String(focused));
      expandBtn.setAttribute(
        'aria-label',
        focused
          ? 'Expand Today and Act side panels'
          : 'Collapse side panels to expand Global Orchestration Layer'
      );
      expandBtn.title = focused ? 'Show side panels' : 'Collapse side panels';
      const label = expandBtn.querySelector('[data-expand-label]');
      if (label) label.textContent = focused ? 'Show sides' : 'Focus';
    }
  }
  function setHomeSides(next) {
    homeSides = { left: Boolean(next.left), right: Boolean(next.right) };
    try { localStorage.setItem(HOME_SIDES_KEY, JSON.stringify(homeSides)); } catch (_) {}
    applyHomeSides();
    if (homeSides.left && homeSides.right) {
      root.querySelector('.home-grid')?.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    fitHomeFocus();
  }
  applyHomeSides();

  // Reserve the actual header, statistics and avatar clearance before sizing the orbit.
  // Observe layout changes as well as window resizing (sidebar, theme and font size).
  let focusFrame;
  function fitHomeFocus() {
    cancelAnimationFrame(focusFrame);
    focusFrame = requestAnimationFrame(() => {
      const mid = root.querySelector('.col-mid');
      const wrap = mid?.querySelector('.globe-wrap');
      if (!wrap || !mid.getBoundingClientRect().width) return;
      // Focus uses a compact header. If content above it grows, bring the stage
      // into view rather than sacrificing the orbit's readable size.
      if (homeSides.left && homeSides.right &&
          document.documentElement.classList.contains('immersive') &&
          !document.body.classList.contains('convo-open') &&
          innerWidth > 900 && mid.getBoundingClientRect().top > 48) {
        mid.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
      const style = getComputedStyle(mid);
      let reserved = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + 64;
      for (const child of mid.children) {
        if (child === wrap || getComputedStyle(child).display === 'none') continue;
        const cs = getComputedStyle(child);
        if (cs.position === 'absolute' || cs.position === 'fixed') continue;
        reserved += child.getBoundingClientRect().height + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0);
      }
      const size = Math.max(0, Math.floor(innerHeight - Math.max(0, mid.getBoundingClientRect().top) - reserved));
      const value = `${size}px`;
      if (mid.style.getPropertyValue('--focus-orbit-size') !== value) mid.style.setProperty('--focus-orbit-size', value);
    });
  }
  const focusObserver = new ResizeObserver(fitHomeFocus);
  [root.querySelector('.home-page'), root.querySelector('.col-mid')].filter(Boolean).forEach(el => focusObserver.observe(el));
  window.addEventListener('resize', fitHomeFocus);

  /* Where things sit depends on the layout, so a few elements move (their handlers come along).
     Calm: the stat tiles are the KPI strip above the grid; today at a glance sits under the
     attention list; the places to start and the app links join the team in the right-hand rail.
     Immersive: the tiles stay under the assistant, the app links are the bar above the grid and
     the places to start sit under the attention list. */
  function placeTiles() {
    const pick = selector => root.querySelector(selector);
    const tiles = pick('.chips'), page = pick('.home-page'), grid = pick('.home-grid'), mid = pick('.col-mid'), rail = pick('.home-rail');
    const launch = pick('.home-launch'), attention = pick('.home-attention'), start = pick('.home-shortcuts'), glance = pick('.home-glance');
    if (![tiles, page, grid, mid, rail, launch, attention, start, glance].every(Boolean)) return;
    const calm = !document.documentElement.classList.contains('immersive');
    const put = (el, parent, before = null) => { if (el.parentElement !== parent) parent.insertBefore(el, before); };
    if (calm) { put(tiles, page, grid); put(glance, attention); put(start, rail); put(launch, rail); }
    else { put(tiles, mid, pick('.home-agents')); put(glance, grid); put(start, attention); put(launch, page, grid); }
    tiles.classList.toggle('home-kpis', calm);
    render();   // the attention filter belongs to the calm layout
  }
  placeTiles();
  document.addEventListener('scylax:theme', placeTiles);
})();
