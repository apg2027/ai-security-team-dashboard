'use client';

import { useState, useEffect } from 'react';
import { subscribeToPush, unsubscribeFromPush } from '../lib/push';

interface UsePushSubscriptionReturn {
  isSupported: boolean;
  isSubscribed: boolean;
  isLoading: boolean;
  subscribe: () => Promise<void>;
  unsubscribe: () => Promise<void>;
}

export function usePushSubscription(): UsePushSubscriptionReturn {
  // Initialise to false on server; set to actual capability after hydration.
  const [isSupported, setIsSupported] = useState(false);
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    const supported =
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window;
    setIsSupported(supported);
    if (!supported) return;

    navigator.serviceWorker.ready
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        setIsSubscribed(subscription !== null && Notification.permission === 'granted');
      })
      .catch(() => {
        // Silently ignore — subscription status stays false
      });
  }, []);

  const subscribe = async (): Promise<void> => {
    setIsLoading(true);
    try {
      const sub = await subscribeToPush();
      setIsSubscribed(sub !== null);
    } catch (err) {
      console.error('[usePushSubscription] subscribe failed:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const unsubscribe = async (): Promise<void> => {
    setIsLoading(true);
    try {
      if (!isSupported) return;
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await unsubscribeFromPush(subscription);
        setIsSubscribed(false);
      }
    } catch (err) {
      console.error('[usePushSubscription] unsubscribe failed:', err);
    } finally {
      setIsLoading(false);
    }
  };

  return { isSupported, isSubscribed, isLoading, subscribe, unsubscribe };
}
