/* Scylax Mission Control service worker.
   It deliberately caches NOTHING the app reads. The server marks markup, script and style
   no-store so an edit shows on the next reload, and every /api/ answer is live; a worker that
   cached either would quietly serve yesterday's dashboard. Its only jobs are to make the app
   installable and, when the server cannot be reached at all, to show a clear offline screen
   instead of the browser's error page. */
const VERSION = 'scylax-sw-1';
const ICON = '/icons/icon-192.png';

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.add(ICON)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== VERSION) await caches.delete(key);
    await self.clients.claim();
  })());
});

const offlinePage = () => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#090C14"><title>Scylax · Offline</title>
<style>
  :root{color-scheme:dark}
  body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#090C14;color:#E8EDF5;
       font:400 15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;
       padding:max(24px,env(safe-area-inset-top)) 24px max(24px,env(safe-area-inset-bottom));box-sizing:border-box}
  main{max-width:340px;text-align:center}
  img{width:72px;height:72px;border-radius:18px;margin-bottom:18px}
  h1{font-size:22px;font-weight:500;margin:0 0 8px;letter-spacing:-.02em}
  p{margin:0 0 22px;color:#8FA0B5}
  button{min-height:46px;padding:0 22px;border-radius:12px;border:1px solid rgba(213,179,123,.5);
         background:rgba(213,179,123,.12);color:#E8EDF5;font:500 14px inherit;cursor:pointer}
</style></head><body><main>
<img src="${ICON}" alt="">
<h1>Mission Control is out of reach</h1>
<p>This device can't reach your Scylax server right now. Check your connection, then try again.</p>
<button onclick="location.reload()">Try again</button>
</main></body></html>`, {status: 503, headers: {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(offlinePage));
    return;
  }
  if (url.pathname === ICON) {
    event.respondWith(fetch(req).catch(async () => (await caches.match(ICON)) || Response.error()));
  }
  // Everything else - /api/, the event stream, scripts, styles - goes straight to the network.
});
