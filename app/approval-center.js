/* Owner decisions share one dashboard surface; each source keeps its own server route. */
(() => {
  const dialog = document.getElementById('approval-center');
  const launcher = document.getElementById('home-review-button');
  if (!dialog || !launcher) return;
  const count = document.getElementById('home-review-count');
  const items = dialog.querySelector('[data-approval-items]');
  const status = dialog.querySelector('[data-approval-status]');
  const E = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  // Not inside Spatial mode's Dashboard card: a modal in the frame would make the card inert.
  const homeVisible = () => !document.documentElement.classList.contains('holo-embed') && !document.querySelector('[data-view="home"]')?.hidden;
  const DISMISSED_KEY = 'jarvis.approval.dismissed.v1';
  const loadDismissed = () => {
    try { return new Set(JSON.parse(sessionStorage.getItem(DISMISSED_KEY) || '[]')); }
    catch { return new Set(); }
  };
  const saveDismissed = () => {
    try { sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissed].slice(-200))); } catch {}
  };
  let actions = [], work = new Map(), voice = [], dismissed = loadDismissed(), deciding = new Set(), actionRequest = null;
  let workGeneration = 0, returnFocus = null;

  function pendingKeys() {
    return [
      ...actions.filter(row => row.status === 'pending').map(row => 'action:' + row.id),
      ...[...work].flatMap(([board, rows]) => rows.filter(row => row.status === 'review').map(row => 'work:' + board + ':' + row.id)),
      ...voice.map(row => 'voice:' + row.id),
    ];
  }
  function setStatus(message, error = false) {
    status.textContent = message || '';
    status.classList.toggle('is-error', error);
  }
  function show() {
    if (dialog.open) return;
    // A modal dialog sits above everything, the splash included, so wait for the splash to finish.
    if (document.getElementById('boot')) { setTimeout(show, 400); return; }
    returnFocus = document.activeElement;
    dialog.showModal();
    dialog.querySelector('[data-approval-close]').focus();
  }
  function close(dismiss = true) {
    if (dismiss) {
      pendingKeys().forEach(key => dismissed.add(key));
      saveDismissed();
    }
    if (dialog.open) dialog.close();
  }
  // Reviews wait behind the Reviews button and its count; the dialog opens by itself only when
  // a voice turn needs a permission answer, because that conversation cannot continue without one.
  function autoShow() {
    if (voice.length && homeVisible()) show();
  }
  function actionCard(row) {
    const fields = Object.entries(row.arguments || {}).map(([key, value]) =>
      `<dt>${E(key.replaceAll('_', ' '))}</dt><dd>${E(value === null ? 'Not set' : typeof value === 'object' ? JSON.stringify(value, null, 2) : value)}</dd>`).join('');
    return `<article class="approval-card" data-approval-card="${E(row.id)}"><h4>${E(row.summary)}</h4>` +
      `<small class="approval-card-meta">${E(row.provider)} · ${E(row.profile === 'operator' ? 'You' : row.profile === 'default' ? 'Atlas' : row.profile.toUpperCase())} · ${E(new Date(row.created * 1000).toLocaleString())}</small>` +
      `<dl>${fields}</dl><details><summary>Request details</summary><pre>${E(JSON.stringify(row.arguments || {}, null, 2))}</pre></details>` +
      `<div class="approval-card-actions"><button type="button" data-action-approve="${E(row.id)}" ${deciding.has('action:' + row.id) ? 'disabled' : ''}>Approve &amp; run</button><button type="button" class="approval-deny" data-action-reject="${E(row.id)}" ${deciding.has('action:' + row.id) ? 'disabled' : ''}>Reject</button></div></article>`;
  }
  function workCard(board, row) {
    return `<article class="approval-card" data-work-card="${E(board)}:${E(row.id)}"><h4>${E(row.title || row.id)}</h4>` +
      `<small class="approval-card-meta">${row.mission_id ? 'Mission step' : 'Work'} · ${E(board)} · ${E(row.assignee || 'Unassigned')}</small>` +
      // What you are approving is the agent's answer; the brief it was given is there if you need it.
      (row.latest_summary ? `<p class="approval-answer"><b>Answer</b>${E(String(row.latest_summary).slice(0, 2000))}</p>` : '<p class="approval-answer approval-empty-answer">No answer recorded. Open the card on the Work page to check before approving.</p>') +
      (row.description || row.body ? `<details><summary>Brief</summary><p>${E(String(row.description || row.body).slice(0, 1000))}</p></details>` : '') +
      `<textarea aria-label="Review note for ${E(row.title || row.id)}" placeholder="Note for changes requested (required if sending back)"></textarea>` +
      `<div class="approval-card-actions"><button type="button" data-work-approve="${E(row.id)}" data-board="${E(board)}" ${deciding.has('work:' + board + ':' + row.id) ? 'disabled' : ''}>Approve &amp; mark done</button><button type="button" class="approval-deny" data-work-changes="${E(row.id)}" data-board="${E(board)}" ${deciding.has('work:' + board + ':' + row.id) ? 'disabled' : ''}>Request changes</button></div></article>`;
  }
  function voiceCard(row) {
    const value = row.value;
    return `<article class="approval-card" data-voice-card="${E(row.id)}"><h4>${E(value.message || 'Agent requests permission to use a tool')}</h4>` +
      `<small class="approval-card-meta">Live agent tool approval · ${E(value.tool || 'Tool')}</small>` +
      (value.command ? `<details><summary>Command</summary><pre>${E(value.command)}</pre></details>` : '') +
      `<div class="approval-card-actions">${(value.choices || []).includes('once') ? `<button type="button" data-voice-once="${E(row.id)}">Allow once</button>` : ''}<button type="button" class="approval-deny" data-voice-deny="${E(row.id)}">Deny</button></div></article>`;
  }
  function render() {
    const keys = pendingKeys();
    count.hidden = !keys.length;
    count.textContent = String(keys.length);
    launcher.setAttribute('aria-label', keys.length ? `${keys.length} action review${keys.length === 1 ? '' : 's'} waiting` : 'Open action reviews');
    const workRows = [...work].flatMap(([board, rows]) => rows.filter(row => row.status === 'review').map(row => [board, row]));
    const pendingActions = actions.filter(row => row.status === 'pending');
    const recent = actions.filter(row => row.status !== 'pending').slice(0, 5);
    const clearable = recent.filter(row => CLEARABLE.has(row.status));
    const scroll = items.scrollTop;
    const expanded = new Set([...items.querySelectorAll('details[open]')].map(node => node.closest('[data-approval-card]')?.dataset.approvalCard).filter(Boolean));
    const drafts = new Map([...items.querySelectorAll('[data-work-card]')].map(card => [card.dataset.workCard, card.querySelector('textarea')?.value || '']));
    items.innerHTML = [
      voice.length ? `<section class="approval-center-group"><h3>Agent permission</h3>${voice.map(voiceCard).join('')}</section>` : '',
      pendingActions.length ? `<section class="approval-center-group"><h3>Connected services</h3>${pendingActions.map(actionCard).join('')}</section>` : '',
      workRows.length ? `<section class="approval-center-group"><h3>Work ready for review</h3>${workRows.map(([board, row]) => workCard(board, row)).join('')}</section>` : '',
      !keys.length ? '<p class="approval-empty">No approvals waiting.</p>' : '',
      recent.length ? `<section class="approval-center-group"><h3 class="approval-center-heading">Recently handled actions${clearable.length ? `<button type="button" class="approval-clear" data-action-clear-all>Clear all</button>` : ''}</h3>${recent.map(row => `<article class="approval-card"><h4>${E(row.summary)}</h4><small class="approval-card-meta">${E(row.provider)} · ${E(row.status)}</small>${row.result ? `<details><summary>Result</summary><pre>${E(row.result)}</pre></details>` : ''}${CLEARABLE.has(row.status) ? `<div class="approval-card-actions"><button type="button" class="approval-clear" data-action-clear="${E(row.id)}" aria-label="Clear ${E(row.summary)} from this list">Clear</button></div>` : ''}</article>`).join('')}</section>` : '',
    ].join('');
    items.querySelectorAll('[data-approval-card]').forEach(card => {
      if (expanded.has(card.dataset.approvalCard)) card.querySelector('details').open = true;
    });
    items.querySelectorAll('[data-work-card]').forEach(card => { card.querySelector('textarea').value = drafts.get(card.dataset.workCard) || ''; });
    items.scrollTop = scroll;
  }
  // Handled requests can be cleared from this list; one still running cannot (connection_actions.dismiss).
  const CLEARABLE = new Set(['succeeded', 'failed', 'rejected', 'expired', 'uncertain']);
  async function clear(button) {
    const body = button.dataset.actionClearAll !== undefined ? {all:true} : {ids:[button.dataset.actionClear]};
    button.disabled = true;
    try {
      const result = await json('/api/connections/actions/dismiss', body);
      const gone = body.all ? null : new Set(body.ids);
      actions = actions.filter(row => row.status === 'pending' || !CLEARABLE.has(row.status) || (gone && !gone.has(row.id)));
      render();
      setStatus(result.cleared === 1 ? 'Cleared from the list.' : `Cleared ${result.cleared} from the list.`);
    } catch (error) { button.disabled = false; setStatus(error.message, true); }
  }
  async function json(url, body) {
    const response = await fetch(url, body === undefined ? {cache:'no-store'} : {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || 'The request could not be completed. Refresh before trying again.');
    return data;
  }
  async function refresh(openOnHome = false, force = false) {
    if (actionRequest) {
      await actionRequest;
      if (!openOnHome && !force) return;
    }
    actionRequest = (async () => {
      const data = await json('/api/connections/actions');
      actions = Array.isArray(data.actions) ? data.actions : [];
      render();
      if (openOnHome) { if (window.showView) window.showView('home'); show(); }
      else autoShow();
    })();
    try { return await actionRequest; }
    finally { actionRequest = null; }
  }
  function setWork(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.tasks)) return;
    const generation = ++workGeneration;
    const board = snapshot.selected_board || 'default';
    const names = new Set((snapshot.boards || []).map(row => row.slug).filter(Boolean));
    names.add(board);
    for (const key of work.keys()) if (!names.has(key)) work.delete(key);
    work.set(board, snapshot.tasks);
    render(); autoShow();
    for (const other of names) {
      if (other === board) continue;
      json('/api/work?board=' + encodeURIComponent(other)).then(data => {
        if (generation !== workGeneration || !Array.isArray(data.tasks)) return;
        work.set(other, data.tasks);
        render(); autoShow();
      }).catch(() => {});
    }
  }
  function requestVoice(value, signal) {
    return new Promise((resolve, reject) => {
      const row = {id:String(value.token || crypto.randomUUID()), value, finish:null};
      const abort = () => { remove(row); reject(new DOMException('Voice turn ended', 'AbortError')); };
      row.finish = choice => { signal?.removeEventListener('abort', abort); remove(row); resolve(choice); };
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, {once:true});
      voice.push(row); render(); show();
    });
  }
  function remove(row) {
    voice = voice.filter(item => item !== row);
    render();
    if (!voice.length && !actions.some(item => item.status === 'pending') && ![...work.values()].some(rows => rows.some(item => item.status === 'review'))) close(false);
  }
  async function decide(button) {
    const card = button.closest('.approval-card');
    const actionId = button.dataset.actionApprove || button.dataset.actionReject;
    const workId = button.dataset.workApprove || button.dataset.workChanges;
    const board = button.dataset.board;
    const key = actionId ? 'action:' + actionId : 'work:' + board + ':' + workId;
    if (deciding.has(key)) return;
    const note = card.querySelector('textarea')?.value.trim() || '';
    deciding.add(key);
    const buttons = [...card.querySelectorAll('button')];
    buttons.forEach(item => item.disabled = true);
    setStatus('Sending your decision…');
    let mutationStarted = false, completed = false;
    try {
      if (actionId) {
        const approve = !!button.dataset.actionApprove;
        mutationStarted = true;
        const result = await json('/api/connections/actions/' + (approve ? 'approve' : 'reject'), {id:actionId});
        completed = true;
        actions = actions.map(row => row.id === actionId ? {...row, status:result.status, result:result.result || row.result} : row);
        render();
        setStatus('Request ' + result.status + '.');
        await refresh(false, true).catch(() => setStatus('Decision recorded. Refresh the list to see the latest status.', true));
      } else if (workId) {
        const approve = !!button.dataset.workApprove;
        if (!approve && !note) throw Error('Add a note explaining what should change.');
        const current = await json('/api/work?board=' + encodeURIComponent(board));
        work.set(board, current.tasks || []);
        if (!current.tasks?.some(row => row.id === workId && row.status === 'review')) throw Error('This task is no longer waiting for review. The list has been refreshed.');
        mutationStarted = true;
        await json('/api/work', {board, action:approve ? 'complete' : 'changes', id:workId, ...(note ? {[approve ? 'result' : 'reason']:note} : {})});
        completed = true;
        work.set(board, (work.get(board) || []).map(row => row.id === workId ? {...row, status:approve ? 'done' : 'running'} : row));
        render();
        setStatus(approve ? 'Task approved and marked done.' : 'Changes requested.');
        const updated = await json('/api/work?board=' + encodeURIComponent(board)).catch(() => null);
        if (updated) { work.set(board, updated.tasks || []); render(); }
        window.dispatchEvent(new Event('scylax:work-updated'));
      }
    } catch (error) {
      setStatus(mutationStarted ? error.message + ' Check the current status before trying again.' : error.message, true);
      if (!mutationStarted) { deciding.delete(key); render(); }
    } finally {
      if (completed) { deciding.delete(key); render(); }
    }
  }
  launcher.addEventListener('click', () => { show(); refresh().catch(error => setStatus(error.message, true)); });
  dialog.querySelector('[data-approval-close]').addEventListener('click', () => close());
  dialog.querySelector('[data-approval-refresh]').addEventListener('click', () => refresh().catch(error => setStatus(error.message, true)));
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const unanswered = [...voice];
    unanswered.forEach(row => row.finish('deny'));
    if (returnFocus?.isConnected) returnFocus.focus();
  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) { close(); return; }
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.voiceOnce || button.dataset.voiceDeny) {
      const id = button.dataset.voiceOnce || button.dataset.voiceDeny;
      voice.find(row => row.id === id)?.finish(button.dataset.voiceOnce ? 'once' : 'deny');
    } else if (button.matches('[data-action-clear],[data-action-clear-all]')) clear(button);
    else if (button.matches('[data-action-approve],[data-action-reject],[data-work-approve],[data-work-changes]')) decide(button);
  });
  document.addEventListener('scylax:home-work', event => setWork(event.detail));
  document.addEventListener('scylax:view', event => {
    if (event.detail === 'home') refresh().catch(error => setStatus(error.message, true));
    else if (dialog.open && !voice.length) close(false);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh().catch(() => {}); });
  setInterval(() => { if (!document.hidden) refresh().catch(() => {}); }, 30000);
  window.JarvisApprovalCenter = {refresh, requestVoice};
  if (window.__jarvisHomeWorkSnapshot) setWork(window.__jarvisHomeWorkSnapshot);
  render();
  refresh().catch(error => setStatus(error.message, true));
})();
