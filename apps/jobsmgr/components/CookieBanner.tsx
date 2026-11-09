'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { initSentry, shutdownSentry } from '@/lib/sentry';

const CONSENT_KEY = 'cookie_consent';

export function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const consent = localStorage.getItem(CONSENT_KEY);
      if (consent === 'accepted') {
        initSentry();
      } else if (!consent) {
        setVisible(true);
      }
    } catch {
      // localStorage unavailable (SSR or restricted context) — do nothing
    }
  }, []);

  function accept() {
    try {
      localStorage.setItem(CONSENT_KEY, 'accepted');
    } catch {
      // localStorage unavailable — still init Sentry for this session
    }
    initSentry();
    setVisible(false);
  }

  function decline() {
    try {
      localStorage.setItem(CONSENT_KEY, 'declined');
    } catch {
      // localStorage unavailable — no-op
    }
    shutdownSentry();
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-label="Cookie consent"
      className="fixed bottom-0 left-0 right-0 z-50 border-t border-card-border bg-background/95 backdrop-blur-sm px-4 py-4 sm:px-6"
    >
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-start sm:items-center gap-4">
        <p className="text-sm text-text-secondary flex-1">
          We use cookies and analytics (Sentry) to improve reliability and your experience.{' '}
          <Link href="/privacy" className="text-brand underline underline-offset-2 hover:text-brand/80">
            Privacy Policy
          </Link>
        </p>
        <div className="flex gap-3 shrink-0">
          <button
            onClick={decline}
            className="text-sm px-3 py-1.5 rounded-md border border-card-border text-text-secondary hover:text-text-primary transition-colors"
          >
            Decline
          </button>
          <button
            onClick={accept}
            className="text-sm px-4 py-1.5 rounded-md bg-brand text-white hover:bg-brand/90 transition-colors"
          >
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
