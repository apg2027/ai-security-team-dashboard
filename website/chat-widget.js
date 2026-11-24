// The site's chat assistant: a launcher button and a small panel, the same one as on scylax.ai, whose server
// answers the questions. It stays hidden unless that server says the chat is configured. The conversation lives in this tab only (sessionStorage) and is sent with each question.

const API = 'https://scylax.ai';
const STORE = 'scylax-chat-v1';
const MAX_TURNS = 12;
const GREETING = 'Hi, I’m the Scylax assistant, an AI. Ask me about AgentBox, AI Security Team, Wingman or our security services.';

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

function load() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORE) || '[]');
    return Array.isArray(saved) ? saved.filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string') : [];
  } catch {
    return [];
  }
}

function start() {
  let messages = load();
  let sending = false;

  const launcher = el('button', { type: 'button', className: 'sx-chat-btn' },
    el('span', { className: 'sx-chat-av', ariaHidden: 'true', textContent: 'S' }),
    el('span', { textContent: 'Ask Scylax' }));
  launcher.setAttribute('aria-haspopup', 'dialog');
  launcher.setAttribute('aria-expanded', 'false');

  const log = el('div', { className: 'sx-chat-msgs', tabIndex: 0 });
  log.setAttribute('role', 'log');
  log.setAttribute('aria-label', 'Conversation');
  const status = el('p', { className: 'sx-chat-status' });
  status.setAttribute('role', 'status');

  const input = el('textarea', { id: 'sx-chat-text', rows: 1, maxLength: 600, placeholder: 'Ask about Scylax…', required: true });
  const send = el('button', { type: 'submit', className: 'sx-chat-send', ariaLabel: 'Send message' });
  send.innerHTML = '<svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 10h13M11 5l5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const form = el('form', { className: 'sx-chat-form' },
    el('label', { htmlFor: 'sx-chat-text', className: 'sx-chat-vh', textContent: 'Your question' }), input, send);

  const reset = el('button', { type: 'button', className: 'sx-chat-icon', textContent: 'New chat' });
  const close = el('button', { type: 'button', className: 'sx-chat-icon', ariaLabel: 'Close chat', textContent: '×' });
  const panel = el('dialog', { id: 'sx-chat', className: 'sx-chat' },
    el('header', { className: 'sx-chat-head' },
      el('span', { className: 'sx-chat-av', ariaHidden: 'true', textContent: 'S' }),
      el('div', {}, el('h2', { id: 'sx-chat-title', textContent: 'Scylax assistant' }), el('small', { textContent: 'AI answers about Scylax' })),
      reset, close),
    log, status, form,
    el('p', { className: 'sx-chat-note' }, 'AI answers can be wrong. Don’t share secrets or personal data. ',
      el('a', { href: '/privacy.html', textContent: 'Privacy' })));
  panel.setAttribute('aria-labelledby', 'sx-chat-title');
  // A non-modal panel in the top layer where popovers exist; a plain non-modal dialog elsewhere.
  const popover = Object.hasOwn(HTMLElement.prototype, 'popover');
  if (popover) panel.setAttribute('popover', 'manual');

  const bubble = (role, text) => el('div', { className: `sx-chat-msg${role === 'user' ? ' me' : ''}`, textContent: text });
  const render = () => {
    log.replaceChildren(bubble('assistant', GREETING), ...messages.map((m) => bubble(m.role, m.text)));
    if (sending) log.append(el('div', { className: 'sx-chat-msg typing', ariaLabel: 'Writing a reply' }, el('i'), el('i'), el('i')));
    log.scrollTop = log.scrollHeight;
    send.disabled = sending;
    try { sessionStorage.setItem(STORE, JSON.stringify(messages)); } catch { /* private mode: keep it in memory */ }
  };

  const isOpen = () => (popover ? panel.matches(':popover-open') : panel.open);
  const setOpen = (open) => {
    if (open === isOpen()) return;
    if (popover) panel.togglePopover(open); else if (open) panel.show(); else panel.close();
    launcher.setAttribute('aria-expanded', String(open));
    if (open) { render(); input.focus(); } else launcher.focus();
  };

  launcher.addEventListener('click', () => setOpen(!isOpen()));
  close.addEventListener('click', () => setOpen(false));
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); setOpen(false); }
  });
  reset.addEventListener('click', () => {
    if (sending) return;
    messages = [];
    status.textContent = '';
    render();
    input.focus();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    // Enter that confirms an IME candidate must not send the message (keyCode 229 covers Safari).
    if (event.isComposing || event.keyCode === 229) return;
    form.requestSubmit();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || sending) return;
    const history = [...messages, { role: 'user', text }];
    // Keep the request within the server's limit: drop the oldest question-and-answer pairs.
    while (history.length > MAX_TURNS - 1) history.splice(0, 2);
    messages = history;
    sending = true;
    input.value = '';
    status.textContent = '';
    render();
    try {
      const response = await fetch(`${API}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages }),
      });
      const result = await response.json();
      if (!response.ok || typeof result.reply !== 'string') throw new Error(result.error || 'The chat could not answer just now. Please try again.');
      messages = [...messages, { role: 'assistant', text: result.reply }];
    } catch (error) {
      // The unanswered question goes back into the box so it is not lost.
      messages = messages.slice(0, -1);
      input.value = text;
      status.textContent = error instanceof TypeError ? 'The connection dropped. Check you are online and try again.' : error.message;
    }
    sending = false;
    render();
    if (isOpen()) input.focus();
  });

  document.body.append(launcher, panel);
}

fetch(`${API}/api/chat-config`, { cache: 'no-store' })
  .then((response) => (response.ok ? response.json() : null))
  .then((config) => { if (config?.enabled) start(); })
  .catch(() => { /* no chat without the API */ });
