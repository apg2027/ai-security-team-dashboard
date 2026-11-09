'use client';

import { useState, useEffect, useCallback } from 'react';

type Platform = 'ios' | 'android' | 'standalone' | 'desktop';

interface UsePwaInstallReturn {
  platform: Platform;
  canInstall: boolean;       // Android: beforeinstallprompt captured
  isStandalone: boolean;
  triggerInstall: () => Promise<void>;
  dismiss: () => void;
  isDismissed: boolean;
}

const DISMISS_COOKIE = 'install-prompt-dismissed';
const DISMISS_DAYS = 30;

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
  return match ? decodeURIComponent(match[2]) : null;
}

function setCookie(name: string, value: string, days: number) {
  const expires = new Date(Date.now() + days * 864e5).toUTCString();
  document.cookie = `${name}=${encodeURIComponent(value)}; expires=${expires}; path=/; SameSite=Lax`;
}

function detectPlatform(): Platform {
  if (typeof window === 'undefined') return 'desktop';
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true);
  if (isStandalone) return 'standalone';
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua) && !/CriOS/.test(ua)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

export function usePwaInstall(): UsePwaInstallReturn {
  const [platform, setPlatform] = useState<Platform>('desktop');
  const [isDismissed, setIsDismissed] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<Event & { prompt: () => Promise<void> } | null>(null);

  useEffect(() => {
    setPlatform(detectPlatform());
    setIsDismissed(getCookie(DISMISS_COOKIE) === '1');

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as Event & { prompt: () => Promise<void> });
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const triggerInstall = useCallback(async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await (deferredPrompt as unknown as { userChoice: Promise<{ outcome: string }> }).userChoice;
    setDeferredPrompt(null);
    if (outcome === 'dismissed') {
      setCookie(DISMISS_COOKIE, '1', DISMISS_DAYS);
      setIsDismissed(true);
    }
  }, [deferredPrompt]);

  const dismiss = useCallback(() => {
    setCookie(DISMISS_COOKIE, '1', DISMISS_DAYS);
    setIsDismissed(true);
  }, []);

  const isStandalone = platform === 'standalone';
  const canInstall = platform === 'android' && deferredPrompt !== null;

  return { platform, canInstall, isStandalone, triggerInstall, dismiss, isDismissed };
}
