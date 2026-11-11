/* The conversation belongs to the app shell, so view changes only change its presentation. */
(() => {
  const root = document.getElementById('conversation-shell');
  if (!root || document.documentElement.classList.contains('holo-embed')) return;
  const panel = root.querySelector('[data-conversation-panel]');
  const launcher = root.querySelector('[data-conversation-toggle]');
  const agent = root.querySelector('[data-conversation-agent]');
  const log = root.querySelector('[data-conversation-log]');
  const input = root.querySelector('textarea');
  const send = root.querySelector('[data-conversation-send]');
  const voice = root.querySelector('[data-conversation-voice]');
  const end = root.querySelector('[data-conversation-end]');
  const status = root.querySelector('[data-conversation-status]');
  let open = false;
  let openedBefore = false;
  let dismissed = false;
  let currentView = document.querySelector('.view:not([hidden])')?.dataset.view || 'home';
  const activeVoice = () => ptt.convo || ptt.listening || ptt.busy || ptt.speaking;
  const activeChat = () => !!CHAT_BUSY[CHAT_AGENT];
  const name = key => (CREW.find(item => item.key === key) || {}).name || key;

  function render() {
    const active = activeVoice();
    if (!active && !activeChat()) dismissed = false;
    if ((active || activeChat()) && currentView !== 'home' && currentView !== 'chat' && !open && !dismissed) {
      open = true;
      if (!openedBefore && active) CHAT_AGENT = HOME_AGENT;
      openedBefore = true;
      queueMicrotask(() => loadChat(CHAT_AGENT));
    }
    root.dataset.voice = ptt.listening ? 'listening' : ptt.speaking ? 'speaking' : ptt.busy ? 'thinking' : 'idle';
    root.classList.toggle('has-voice', active);
    panel.hidden = !open;
    launcher.setAttribute('aria-expanded', String(open));
    launcher.textContent = open ? 'Hide chat' : 'Chat';
    status.textContent = active ? name(HOME_AGENT) + ' · ' +
      (ptt.listening ? 'Listening' : ptt.speaking ? 'Speaking' : ptt.busy ? 'Thinking' : 'Voice ready') : '';
    status.hidden = !active;
    end.hidden = !active;
    voice.textContent = ptt.listening ? 'Send voice' : ptt.speaking ? 'Interrupt' : ptt.busy ? 'Thinking…' : 'Talk';
    voice.disabled = ptt.busy && !ptt.speaking || ptt.listening && !ptt.said;
    voice.setAttribute('aria-label', ptt.listening ? 'Send what you have said' : voice.textContent);
    const selected = CHAT_AGENT;
    const options = CREW.map(item => `<option value="${esc(item.key)}">${esc(item.name)}</option>`).join('');
    if (agent.dataset.options !== options) { agent.innerHTML = options; agent.dataset.options = options; }
    agent.value = selected;
    const busy = !!CHAT_BUSY[selected] || ptt.busy && HOME_AGENT === selected;
    send.disabled = busy;
    input.placeholder = busy ? name(selected) + ' is answering…' : 'Message ' + name(selected);
    if (!open) return;
    const messages = CHAT_LOG[selected] || [];
    const html = messages.slice(-70).map(message =>
      `<div class="conversation-message ${message.role === 'user' ? 'is-user' : 'is-agent'}${message.live || message.pending ? ' is-pending' : ''}"><span>${message.role === 'user' ? 'You' : esc(name(selected))}</span><div>${esc(message.text || '')}</div></div>`
    ).join('') || '<p class="conversation-empty">Start a conversation with your team.</p>';
    if (log.dataset.content !== html) {
      const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
      log.innerHTML = html;
      log.dataset.content = html;
      if (atBottom) log.scrollTop = log.scrollHeight;
    }
  }
  window.renderConversationShell = render;
  function toggle(next, key) {
    open = next;
    dismissed = !next && (activeVoice() || activeChat());
    if (open) {
      if (!key && !openedBefore && activeVoice()) CHAT_AGENT = HOME_AGENT;
      openedBefore = true;
      loadChat(key || CHAT_AGENT);
      render();
      input.focus();
      log.scrollTop = log.scrollHeight;
    } else { render(); launcher.focus(); }
  }
  window.openScylaxConversation = key => toggle(true, key);
  launcher.addEventListener('click', () => toggle(!open));
  root.querySelector('[data-conversation-close]').addEventListener('click', () => toggle(false));
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopImmediatePropagation(); toggle(false); }
  }, true);
  agent.addEventListener('change', () => { log.dataset.content = ''; loadChat(agent.value); });
  root.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || send.disabled) return;
    input.value = '';
    sendChatOrCallAgent(text);
    input.focus();
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault(); root.querySelector('form').requestSubmit();
    }
  });
  voice.addEventListener('click', () => {
    if (ptt.listening) pttStop();
    else if (ptt.speaking) pttInterrupt();
    else if (!ptt.busy) {
      if (!ptt.convo) setHomeAgent(CHAT_AGENT);
      if (!ptt.convo || !VOICE_CFG.auto_greet) { pttStart(true); ptt.latched = true; }
      else if (!GREET_AUDIO || GREET_AUDIO.paused) { pttStart(true); ptt.latched = true; }
    }
    render();
  });
  end.addEventListener('click', () => { convoEnd('conversation ended'); render(); });
  const sessionStart = Date.now();
  document.addEventListener('scylax:view', event => {
    const previous = currentView;
    currentView = event.detail;
    // Hand the chat to the popup only if something was said since this page loaded. Loaded history
    // is older than that, so an old conversation no longer opens the popup every time you leave Chat.
    const chatted = (CHAT_LOG[CHAT_AGENT] || []).some(message => (message.at || 0) >= sessionStart);
    if (previous === 'chat' && currentView !== 'chat' && chatted && !dismissed) {
      open = true;
      openedBefore = true;
      queueMicrotask(() => loadChat(CHAT_AGENT));
    }
    render();
  });
  window.addEventListener('scylax:state', render);
  render();
})();
