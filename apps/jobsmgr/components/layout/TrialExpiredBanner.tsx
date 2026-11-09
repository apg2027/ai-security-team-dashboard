'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import { fetchBillingStatus } from '@/lib/billing';

const DISMISS_KEY = 'trial_banner_dismissed';

export function TrialExpiredBanner() {
  const { isAuthenticated, isLoading } = useAuth();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;

    // Don't show if already dismissed
    if (typeof window !== 'undefined' && localStorage.getItem(DISMISS_KEY) === '1') return;

    fetchBillingStatus()
      .then((b) => {
        if (b.subscription_status === 'paused' || b.subscription_status === 'cancelled') {
          setShow(true);
        }
      })
      .catch(() => {
        // Silently ignore — don't block the UI for a banner
      });
  }, [isAuthenticated, isLoading]);

  function handleDismiss() {
    if (typeof window !== 'undefined') {
      localStorage.setItem(DISMISS_KEY, '1');
    }
    setShow(false);
  }

  if (!show) return null;

  return (
    <div
      role="alert"
      className="w-full border-b border-warning/30 bg-warning/10 px-4 py-3 flex items-center justify-between gap-4"
    >
      <p className="text-sm text-text-primary flex-1">
        <span className="font-semibold text-warning">Your subscription is inactive.</span>
        {' Reactivate billing to restore AI features and automation.'}
      </p>
      <div className="flex items-center gap-3 flex-shrink-0">
        <Link
          href="/pricing"
          className="text-sm font-semibold bg-warning hover:bg-warning/90 text-background px-4 py-1.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-warning/40"
        >
          Manage billing
        </Link>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss banner"
          className="text-text-secondary hover:text-text-primary transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-warning/40 rounded"
        >
          <svg className="w-4 h-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </div>
  );
}
