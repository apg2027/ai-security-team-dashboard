'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { UserProfile } from '@/lib/types';

const DISMISSED_KEY = 'profile_boost_dismissed';

export function ProfileBoostNudge({ profile }: { profile: UserProfile }) {
  const t = useTranslations('profileBoost');
  // Start hidden to avoid SSR flash before localStorage is read
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    setDismissed(localStorage.getItem(DISMISSED_KEY) === 'true');
  }, []);

  const shouldShow =
    profile.onboarding_completed &&
    !profile.linkedin_url &&
    !dismissed;

  if (!shouldShow) return null;

  function handleDismiss() {
    localStorage.setItem(DISMISSED_KEY, 'true');
    setDismissed(true);
  }

  return (
    <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-primary-muted border border-primary/20">
      {/* Rocket icon */}
      <svg
        className="w-5 h-5 text-primary flex-shrink-0 mt-0.5"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M10 2c-2.5 0-5 1.5-6.5 4S2 10 2 10c0 3.5 2.5 6 6 7l2 1 2-1c3.5-1 6-3.5 6-7 0 0-.5-2.5-1.5-4S12.5 2 10 2z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <circle cx="10" cy="10" r="1.5" fill="currentColor" />
      </svg>

      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-text-primary">{t('title')}</p>
        <p className="text-xs text-text-secondary mt-0.5 mb-2">{t('subtitle')}</p>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/profile"
            aria-label={t('addLinkedinUrl')}
            className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-primary text-primary-foreground hover:bg-primary-hover transition-colors font-medium"
          >
            <svg className="w-3 h-3" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
              <rect x="1" y="1" width="3" height="10" rx="0.5" />
              <rect x="5" y="4" width="6" height="7" rx="0.5" />
              <circle cx="2.5" cy="2.5" r="1" fill="white" />
            </svg>
            {t('addLinkedinUrl')}
          </Link>
          <Link
            href="/profile"
            aria-label={t('uploadConnections')}
            className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-card border border-card-border text-text-secondary hover:text-text-primary hover:border-primary/40 transition-colors font-medium"
          >
            {t('uploadConnections')}
          </Link>
        </div>
      </div>

      <button
        onClick={handleDismiss}
        aria-label={t('dismiss')}
        className="text-text-tertiary hover:text-text-secondary transition-colors flex-shrink-0 mt-0.5"
      >
        <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
