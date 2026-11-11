// frontend/public/sw.js
// Minimal PWA service worker — push events and notification clicks only.
// No fetch/cache handling. Cloudflare edge handles caching.

self.addEventListener('push', function (event) {
  if (!event.data) return;

  let payload;
  try {
    payload = event.data.json();
  } catch {
    payload = { title: 'New job match', body: event.data.text(), url: '/jobs' };
  }

  const options = {
    body: payload.body || '',
    icon: '/icon-192x192.png',
    badge: '/icon-192x192.png',
    data: { url: payload.url || '/jobs' },
    requireInteraction: false,
  };

  event.waitUntil(
    // Check if app is already focused — skip system notification if so
    clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (windowClients) {
        const isFocused = windowClients.some(function (c) {
          return c.focused;
        });
        if (isFocused) return; // App is open — don't show OS notification
        return self.registration.showNotification(payload.title || 'Job Scout', options);
      })
  );
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/jobs';

  event.waitUntil(
    clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(function (windowClients) {
        // Focus existing window if open
        for (let i = 0; i < windowClients.length; i++) {
          const client = windowClients[i];
          if ('focus' in client) {
            client.navigate(url);
            return client.focus();
          }
        }
        // Open new window
        if (clients.openWindow) {
          return clients.openWindow(url);
        }
      })
  );
});
