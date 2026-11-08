/* Spatial mode loader. Jarvis loads only this file up front (about 3 KB). The stage, the hand
   tracker and the 45 MB MediaPipe bundle are fetched the first time Spatial mode is opened, or at
   startup when the hand cursor was left on. Nothing here runs on a page that never uses them. */
(function () {
  'use strict';
  var HOST = null, loading = null, handsOnly = null, mounted = false, VIEW = 'spatial';
  var CSS = ['/spatial/hands.css', '/spatial/holo.css'];
  var API = ['/spatial/spatial-api.js'];
  var HANDS = ['/spatial/hands.js'];
  var STAGE = ['/spatial/holo-ring.js', '/spatial/holo-voice.js', '/spatial/holo-orbit.js', '/spatial/holo-missions.js',
    '/spatial/holo-docs.js', '/spatial/holo-archive.js', '/spatial/holo-vitals.js', '/spatial/holo-arcade.js', '/spatial/holo-pop.js',
    '/spatial/holo-breathe.js', '/spatial/holo-talk.js', '/spatial/holo.js'];

  var seen = {};
  function css(href) {
    if (seen[href]) return seen[href];
    return seen[href] = new Promise(function (ok) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href;
      l.onload = l.onerror = function () { ok(); };
      document.head.appendChild(l);
    });
  }
  /* in order, one after another: each script reads the globals the one before it defined */
  function scripts(list) {
    return list.reduce(function (p, src) {
      return p.then(function () {
        if (seen[src]) return seen[src];
        return seen[src] = new Promise(function (ok, bad) {
          var s = document.createElement('script'); s.src = src; s.async = false;
          s.onload = ok; s.onerror = function () { bad(new Error('could not load ' + src)); };
          document.head.appendChild(s);
        });
      });
    }, Promise.resolve());
  }
  function loadHands() {
    return handsOnly || (handsOnly = css(CSS[0]).then(function () { return scripts(API.concat(HANDS)); }));
  }
  function loadStage() {
    return loading || (loading = Promise.all(CSS.map(css)).then(function () { return scripts(API.concat(HANDS, STAGE)); })
      .catch(function (err) { loading = null; throw err; }));
  }

  function note(text) {
    if (!HOST) return;
    HOST.innerHTML = '<div class="olv-page"><section class="olv-stage"><div class="olv-gate"><div class="olv-gate-card"><span class="olv-eyebrow">Spatial mode</span><h2></h2></div></div></section></div>';
    HOST.querySelector('h2').textContent = text;
  }

  function mount() {
    HOST = HOST || document.querySelector('[data-view="' + VIEW + '"] .spx-host');
    if (!HOST || mounted) return;
    mounted = true;
    note('Opening spatial mode…');
    Promise.all([loadStage(), fetch('/spatial/holo.template.html', { cache: 'no-store', credentials: 'same-origin' }).then(function (r) { return r.text(); })])
      .then(function (r) {
        if (!mounted) return;                           /* the visitor already left */
        HOST.innerHTML = r[1];
        if (window.__olvBind) window.__olvBind();
      })
      .catch(function (err) { mounted = false; note('Spatial mode could not load (' + (err && err.message || 'network') + '). Try again.'); });
  }
  function unmount() {
    if (!mounted) return;
    mounted = false;
    try { if (window.__olvUnbind) window.__olvUnbind(); } catch (e) { /* leaving must always succeed */ }
    if (HOST) HOST.textContent = '';
  }

  document.addEventListener('scylax:view', function (e) {
    if (e.detail === VIEW) mount(); else unmount();
  });
  if (location.hash === '#' + VIEW) mount();

  /* The hand cursor works on every page once it has been switched on, and is remembered. Inside the
     Dashboard card's frame it is always loaded, because the parent hands it the finger. */
  var embedded = window !== window.top && /[?&]holo=1/.test(location.search);
  var remembered = false;
  try { remembered = localStorage.getItem('nexora-hands') === 'on'; } catch (e) { /* private window */ }
  if (embedded || remembered) loadHands().catch(function () {});
  window.addEventListener('beforeunload', function () { mounted = false; });
})();
