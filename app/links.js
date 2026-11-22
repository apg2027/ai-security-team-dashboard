/* Open Gmail, Google Calendar, Notion, Telegram and Obsidian links in their apps where possible.

   One document-level click handler covers every link on the page (Home, chips, chat, Library,
   connection results), so features only render ordinary https links and this decides where they
   open. A web page cannot ask whether an app is installed, so an app attempt arms a fallback:
   if the page is still in front after FALLBACK_MS, the web version opens instead.

   Preferences are per device (localStorage): the phone and the Mac have different apps.
     auto    - app when it can show the exact item (or for a launch tile), otherwise browser
     app     - always try the app
     browser - always the web version
*/
window.ScylaxLinks = (() => {
  const KEY = 'scylax.links.v1';
  const SERVICES = {
    gmail: {name: 'Gmail', web: 'https://mail.google.com/mail/u/0/', ios: 'googlegmail://',
            android: 'com.google.android.gm',
            desktopNote: 'No Mac app from Google. Tip: in Chrome, open Gmail and choose Install page as app.'},
    calendar: {name: 'Google Calendar', web: 'https://calendar.google.com/calendar/u/0/r', ios: 'googlecalendar://',
               android: 'com.google.android.calendar',
               desktopNote: 'No Mac app from Google. Tip: in Chrome, open Calendar and choose Install page as app.'},
    notion: {name: 'Notion', web: 'https://www.notion.so/', app: 'notion://www.notion.so/'},
    telegram: {name: 'Telegram', web: 'https://web.telegram.org/a/', app: 'tg://'},
    obsidian: {name: 'Obsidian', web: null, app: 'obsidian://open'},
  };
  const MODES = ['auto', 'app', 'browser'];
  const api = {SERVICES, FALLBACK_MS: 2500};
  api.homeUrl = (kind, capability = {}) => {
    const fallback = kind === 'mail' ? 'https://mail.google.com/mail/u/0/#inbox' : SERVICES.calendar.web;
    try {
      const url = new URL(capability.web_url || fallback);
      const host = kind === 'mail' ? /^(?:mail\.google\.com|outlook\.office\.com|mail\.zoho\.(?:com|eu|in|com\.au|com\.cn|jp|ca|sa|ae|uk|sg))$/
        : /^(?:calendar\.google\.com|outlook\.office\.com|calendar\.zoho\.(?:com|eu|in|com\.au|com\.cn|jp|ca|sa|ae|uk|sg))$/;
      return url.protocol === 'https:' && !url.username && !url.password && host.test(url.hostname) ? url.href : fallback;
    } catch (_) { return fallback; }
  };

  api.platform = () => {
    const ua = navigator.userAgent || '';
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
    if (/Android/.test(ua)) return 'android';
    return 'desktop';
  };

  function prefs() {
    try { const value = JSON.parse(localStorage.getItem(KEY) || '{}'); return value && typeof value === 'object' ? value : {}; }
    catch (_) { return {}; }
  }
  api.mode = service => (MODES.includes(prefs()[service]) ? prefs()[service] : 'auto');
  api.setMode = (service, mode) => {
    if (!SERVICES[service] || !MODES.includes(mode)) return;
    const next = prefs(); next[service] = mode;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch (_) {}
  };

  /* Which service a URL belongs to, or null. Only exact hosts: lookalike domains stay ordinary links. */
  api.classify = href => {
    let url;
    try { url = new URL(href, location.href); } catch (_) { return null; }
    // Only "open a note": other obsidian:// actions can create or change notes.
    if (url.protocol === 'obsidian:') return /^obsidian:\/\/open(\?|$)/i.test(String(href)) ? 'obsidian' : null;
    if (url.protocol !== 'https:') return null;
    const host = url.hostname.toLowerCase();
    if (host === 'mail.google.com') return 'gmail';
    if (host === 'calendar.google.com' || ((host === 'www.google.com' || host === 'google.com') && url.pathname.startsWith('/calendar'))) return 'calendar';
    if (host === 'notion.so' || host === 'www.notion.so') return 'notion';
    if (host === 't.me' || host === 'telegram.me' || host === 'web.telegram.org') return 'telegram';
    return null;
  };

  /* The app URL for a link on this platform, and whether it lands on the exact item. */
  api.appTarget = (service, href, platform = api.platform()) => {
    const spec = SERVICES[service];
    if (!spec) return null;
    if (service === 'obsidian') return {url: href, exact: true};
    if (service === 'notion') return {url: 'notion://' + href.replace(/^https:\/\//i, ''), exact: true};
    if (service === 'telegram') {
      // t.me/<username> or t.me/<username>/<post> opens that chat (or post) in the app.
      const match = /^https:\/\/(?:t|telegram)\.me\/([A-Za-z][A-Za-z0-9_]{3,31})(?:\/(\d+))?\/?(?:[?#].*)?$/.exec(href);
      return match ? {url: `tg://resolve?domain=${match[1]}${match[2] ? `&post=${match[2]}` : ''}`, exact: true} : {url: spec.app, exact: false};
    }
    // Gmail and Calendar: apps exist on phones only, and open at the inbox / today, not the item.
    if (platform === 'ios') return {url: spec.ios, exact: false};
    if (platform === 'android') {
      return {url: `intent://#Intent;package=${spec.android};S.browser_fallback_url=${encodeURIComponent(href)};end`,
              exact: false, selfFallback: true};
    }
    return null;
  };

  /* Decide where a link opens: {kind:'app'|'web', app, web, service}. */
  api.decide = (href, {tile = false, platform = api.platform()} = {}) => {
    const service = api.classify(href);
    if (!service) return null;
    const web = service === 'obsidian' ? null : href;
    const app = api.appTarget(service, href, platform);
    const mode = api.mode(service);
    let kind = 'web';
    if (!web) kind = 'app';
    else if (app && mode === 'app') kind = 'app';
    else if (app && mode === 'auto' && (tile || app.exact)) kind = 'app';
    return {service, kind, web, app: app && app.url, selfFallback: !!(app && app.selfFallback)};
  };

  api.navigate = url => { window.location.href = url; };     // replaced in tests
  api.openWeb = url => { const win = window.open(url, '_blank'); if (win) win.opener = null; return win; };

  let pending = null;
  function cancelPending() { if (pending) { clearTimeout(pending); pending = null; } }
  ['blur', 'pagehide'].forEach(type => window.addEventListener(type, cancelPending));
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelPending(); });

  function notice(service, web) {
    document.querySelector('.link-notice')?.remove();
    const box = document.createElement('div');
    box.className = 'link-notice'; box.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = `${SERVICES[service].name} didn’t open${web ? '.' : '. Is the app installed on this device?'}`;
    box.append(text);
    if (web) {
      const link = document.createElement('a');
      link.href = web; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.dataset.linkNative = '';
      link.textContent = 'Open in browser ↗';
      link.addEventListener('click', () => box.remove());
      box.append(link);
    }
    const close = document.createElement('button');
    close.type = 'button'; close.setAttribute('aria-label', 'Dismiss'); close.textContent = '×';
    close.addEventListener('click', () => box.remove());
    box.append(close);
    document.body.append(box);
    setTimeout(() => box.remove(), 8000);
  }

  api.open = decision => {
    if (!decision) return;
    cancelPending();
    if (decision.kind === 'web') { if (!api.openWeb(decision.web)) notice(decision.service, decision.web); return; }
    api.navigate(decision.app);
    if (decision.selfFallback) return;                        // Android handles its own fallback
    pending = setTimeout(() => {
      pending = null;
      if (document.hidden) return;
      if (!decision.web || !api.openWeb(decision.web)) notice(decision.service, decision.web);
    }, api.FALLBACK_MS);
  };

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest && event.target.closest('a[href]');
    if (!link || link.hasAttribute('data-link-native')) return;
    const decision = api.decide(link.href, {tile: link.hasAttribute('data-link-tile')});
    if (!decision || decision.kind === 'web') return;          // ordinary link behaviour
    event.preventDefault();
    api.open(decision);
  });

  /* Settings > Open links: one row per service, this device only. */
  function renderSettings() {
    const host = document.getElementById('set-links');
    if (!host) return;
    const platform = api.platform();
    host.innerHTML = Object.entries(SERVICES).map(([key, spec]) => {
      const hasApp = !!api.appTarget(key, spec.web || spec.app, platform);
      const mode = api.mode(key);
      const note = !hasApp ? spec.desktopNote :
        key === 'obsidian' ? 'Obsidian has no web version, so its links always open the app.' :
        (key === 'gmail' || key === 'calendar') ? 'Auto opens the app from the Home shortcut, and the exact email or event in the browser.' :
        'Auto opens pages and chats directly in the app.';
      const items = MODES.map(value => {
        const disabled = (value === 'app' && !hasApp) || (value === 'browser' && !spec.web);
        const on = mode === value;
        return `<button type="button" class="set-seg-item${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-link-mode="${value}"${disabled ? ' disabled' : ''}>${value[0].toUpperCase() + value.slice(1)}</button>`;
      }).join('');
      return `<div class="set-field set-link-row" data-link-service="${key}"><div class="meter-label">${spec.name}</div><div class="set-seg" role="radiogroup" aria-label="${spec.name} links open in">${items}</div><p class="set-link-note">${note}</p></div>`;
    }).join('');
  }
  // Redraw whenever the panel opens: another tab on this device may have changed a preference.
  document.addEventListener('click', event => {
    if (event.target.closest && event.target.closest('.set-rail-item[data-set="links"]')) renderSettings();
  });
  window.addEventListener('storage', event => { if (event.key === KEY) renderSettings(); });
  document.addEventListener('click', event => {
    const button = event.target.closest && event.target.closest('#set-links [data-link-mode]');
    if (!button || button.disabled) return;
    const service = button.closest('[data-link-service]').dataset.linkService;
    api.setMode(service, button.dataset.linkMode);
    renderSettings();
    document.querySelector(`#set-links [data-link-service="${service}"] .on`)?.focus();
  });
  api.renderSettings = renderSettings;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', renderSettings);
  else renderSettings();
  return api;
})();
