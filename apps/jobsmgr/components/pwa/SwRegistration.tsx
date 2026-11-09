'use client';

import { useEffect } from 'react';
import { withBasePath } from '@/lib/paths';

export function SwRegistration() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;

    const swUrl = withBasePath('/sw.js');
    const scope = withBasePath('/');

    navigator.serviceWorker
      .register(swUrl, { scope })
      .catch((err) => {
        console.error('[PWA] Service worker registration failed:', err);
      });
  }, []);

  return null;
}
