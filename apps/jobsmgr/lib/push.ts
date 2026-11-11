import { apiFetch } from './api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  return Uint8Array.from(Array.from(rawData).map((c) => c.charCodeAt(0)));
}

/**
 * Subscribe the current device to push notifications.
 * Returns the PushSubscription object on success, null if denied/unavailable.
 */
export async function subscribeToPush(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return null;
  }

  const registration = await navigator.serviceWorker.ready;

  const existingSubscription = await registration.pushManager.getSubscription();
  if (existingSubscription && Notification.permission === 'granted') {
    return existingSubscription;
  }

  if (Notification.permission !== 'granted') {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return null;
    }
  }

  const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';
  if (!vapidKey) {
    console.error('[push] NEXT_PUBLIC_VAPID_PUBLIC_KEY is not set');
    return null;
  }
  const sub = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidKey) as Uint8Array<ArrayBuffer>,
  });

  const p256dhKey = sub.getKey('p256dh');
  const authKey = sub.getKey('auth');
  if (!p256dhKey || !authKey) {
    await sub.unsubscribe();
    return null;
  }
  const p256dh = btoa(String.fromCharCode(...Array.from(new Uint8Array(p256dhKey))));
  const auth = btoa(String.fromCharCode(...Array.from(new Uint8Array(authKey))));

  await apiFetch('/api/v1/push/subscribe', {
    method: 'POST',
    body: JSON.stringify({ endpoint: sub.endpoint, p256dh, auth }),
  });

  return sub;
}

/**
 * Unsubscribe the current device from push notifications.
 * Also calls the backend DELETE endpoint to remove the subscription.
 */
export async function unsubscribeFromPush(subscription: PushSubscription): Promise<void> {
  // DELETE backend record first — if it fails, browser subscription stays intact and can be retried.
  await apiFetch('/api/v1/push/subscribe', {
    method: 'DELETE',
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  await subscription.unsubscribe();
}
