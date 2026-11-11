'use client';

import { useEffect, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';

function ReferralRedirect() {
  const params = useSearchParams();
  const router = useRouter();
  const code = params.get('code') ?? '';

  useEffect(() => {
    if (code) {
      localStorage.setItem('referral_code', code);
    }
    const timer = setTimeout(() => router.push('/login'), 1500);
    return () => clearTimeout(timer);
  }, [code, router]);

  return (
    <div className="flex items-center justify-center min-h-screen bg-background">
      <div className="text-center max-w-sm px-6">
        <div className="w-12 h-12 rounded-full bg-primary-muted flex items-center justify-center mx-auto mb-4">
          <svg className="w-6 h-6 text-primary" viewBox="0 0 20 20" fill="currentColor">
            <circle cx="10" cy="10" r="9" fill="#7C3AED" />
            <path
              d="M6.5 8.5h1.5v5H6.5v-5zm.75-2.5a.875.875 0 110 1.75.875.875 0 010-1.75zM9.5 8.5h1.4v.7c.2-.35.7-.8 1.5-.8 1.6 0 1.9 1.05 1.9 2.4v2.7h-1.5v-2.4c0-.6-.01-1.35-.85-1.35-.85 0-.95.65-.95 1.3v2.45H9.5v-5z"
              fill="white"
            />
          </svg>
        </div>
        <h1 className="text-xl font-semibold text-text-primary mb-2">
          You&apos;ve been invited to JobsMgr
        </h1>
        <p className="text-text-secondary text-sm mb-1">
          Get <span className="text-primary font-medium">20% off your first month</span> when you sign up.
        </p>
        <p className="text-text-tertiary text-xs mt-4">Taking you to sign in…</p>
      </div>
    </div>
  );
}

export default function ReferralLandingPage() {
  return (
    <Suspense>
      <ReferralRedirect />
    </Suspense>
  );
}
