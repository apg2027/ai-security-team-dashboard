/*
 * Scylax analytics: Google Analytics 4 and PostHog (US cloud), gated on cookie consent.
 *
 * - Before a choice: PostHog counts anonymous page views with in-memory storage only
 *   (no cookies). Google Analytics is not loaded.
 * - Accept: both tools may set cookies. Decline: neither runs.
 * - The choice is stored in a first-party `scylax_consent` cookie on .scylax.ai, so it
 *   applies across scylax.ai and its subdomains. Any element with
 *   [data-cookie-settings] reopens the banner.
 * - Off scylax.ai (localhost, preview deployments) nothing loads. Add ?consent-debug to
 *   the URL to exercise the banner there; trackers are then logged instead of loaded.
 *
 * This file is shared by scylax-marketing-website and mainwebsiteall. Keep both copies
 * identical.
 */
(() => {
  const GA_ID = 'G-T56JZ706M3';
  const POSTHOG_KEY = 'phc_mDfowP3o77FahhcozrhL8G8si2FMay6AvkNoenJ7CzUn'; // PostHog project API key (phc_…). PostHog stays off while empty.
  const POSTHOG_HOST = 'https://us.i.posthog.com';
  const COOKIE = 'scylax_consent';
  const MAX_AGE = 60 * 60 * 24 * 180; // ask again after six months

  const live = /(^|\.)scylax\.ai$/.test(location.hostname);
  const debug = new URLSearchParams(location.search).has('consent-debug');
  if (!live && !debug) return;

  const readConsent = () => {
    const match = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=(granted|denied)`));
    return match ? match[1] : null;
  };

  const writeConsent = (value) => {
    const domain = live ? '; Domain=.scylax.ai' : '';
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${COOKIE}=${value}; Max-Age=${MAX_AGE}; Path=/; SameSite=Lax${domain}${secure}`;
  };

  const loadScript = (src) => {
    if (debug) return console.info(`[analytics] would load ${src}`);
    const script = document.createElement('script');
    script.async = true;
    script.src = src;
    document.head.appendChild(script);
  };

  let gaStarted = false;
  const startGoogleAnalytics = () => {
    if (gaStarted || !GA_ID) return;
    gaStarted = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA_ID);
    loadScript(`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`);
  };

  const posthogOptions = (consent) => ({
    persistence: consent === 'granted' ? 'localStorage+cookie' : 'memory',
    disable_session_recording: consent !== 'granted',
  });

  let posthogStarted = false;
  const startPostHog = (consent) => {
    if (posthogStarted || !POSTHOG_KEY || consent === 'denied') return;
    posthogStarted = true;
    if (debug) return console.info(`[analytics] would start PostHog with ${posthogOptions(consent).persistence} persistence`);
    // Minimal stub: PostHog's array.js picks up queued init calls from window.posthog._i.
    window.posthog = Object.assign([], {
      __SV: 1,
      _i: [[POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        person_profiles: 'identified_only',
        cross_subdomain_cookie: true,
        ...posthogOptions(consent),
        // Apply a choice made while the library was still loading.
        loaded: (posthog) => applyPostHogConsent(posthog, readConsent()),
      }]],
    });
    loadScript(POSTHOG_HOST.replace('.i.posthog.com', '-assets.i.posthog.com') + '/static/array.js');
  };

  const applyPostHogConsent = (posthog, consent) => {
    if (!posthog || !posthog.__loaded || !consent) return;
    if (consent === 'granted') {
      posthog.set_config(posthogOptions('granted'));
      posthog.startSessionRecording?.();
    } else {
      posthog.opt_out_capturing();
    }
  };

  const clearAnalyticsCookies = () => {
    const domains = live ? ['', '; Domain=.scylax.ai', `; Domain=${location.hostname}`] : [''];
    for (const pair of document.cookie.split('; ')) {
      const name = pair.split('=')[0];
      if (!/^(_ga|_gid|ph_)/.test(name)) continue;
      for (const domain of domains) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
    }
    for (const key of Object.keys(localStorage)) if (key.startsWith('ph_')) localStorage.removeItem(key);
  };

  const choose = (value) => {
    const previous = readConsent();
    writeConsent(value);
    hideBanner();
    if (value === 'granted') {
      startGoogleAnalytics();
      startPostHog('granted');
      applyPostHogConsent(window.posthog, 'granted');
      return;
    }
    applyPostHogConsent(window.posthog, 'denied');
    clearAnalyticsCookies();
    // Google Analytics cannot be unloaded from a running page.
    if (previous === 'granted' && !debug) location.reload();
  };

  let banner;
  const hideBanner = () => { if (banner) banner.hidden = true; };
  const showBanner = () => {
    if (!banner) {
      const style = document.createElement('style');
      style.textContent = `
.scylax-consent{position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483000;max-width:560px;margin:0 auto;padding:18px 20px;border:1px solid rgba(255,255,255,.16);border-radius:14px;background:rgba(17,17,16,.97);color:#f5f2ea;font:400 14px/1.55 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 18px 48px rgba(0,0,0,.45)}
.scylax-consent p{margin:0 0 14px}
.scylax-consent a{color:var(--accent,#efba7c)}
.scylax-consent div{display:flex;gap:10px;flex-wrap:wrap}
.scylax-consent button{flex:1 1 140px;min-height:40px;padding:8px 16px;border-radius:9px;border:1px solid rgba(255,255,255,.28);background:transparent;color:inherit;font:inherit;font-weight:600;line-height:1;cursor:pointer}
.scylax-consent button[data-choice=granted]{background:#f5f2ea;border-color:#f5f2ea;color:#111110}
.scylax-consent button:focus-visible{outline:2px solid var(--accent,#efba7c);outline-offset:2px}`;
      document.head.appendChild(style);
      banner = document.createElement('section');
      banner.className = 'scylax-consent';
      banner.setAttribute('aria-label', 'Cookie preferences');
      banner.innerHTML = '<p>We\'d like to use analytics cookies to understand how people use this site. Until you choose, we count page views anonymously, without cookies. <a href="/privacy.html">Privacy policy</a></p>'
        + '<div><button type="button" data-choice="denied">Decline</button><button type="button" data-choice="granted">Accept</button></div>';
      banner.addEventListener('click', (event) => {
        const choice = event.target.closest('button')?.dataset.choice;
        if (choice) choose(choice);
      });
      document.body.appendChild(banner);
    }
    banner.hidden = false;
  };

  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-cookie-settings]')) return;
    event.preventDefault();
    showBanner();
    banner.querySelector('button')?.focus();
  });

  const consent = readConsent();
  startPostHog(consent);
  if (consent === 'granted') startGoogleAnalytics();
  if (!consent) {
    if (document.body) showBanner();
    else document.addEventListener('DOMContentLoaded', showBanner, { once: true });
  }
})();
