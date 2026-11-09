'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { getBackendOrigin } from '@/lib/api';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

type InviteState = 'loading' | 'valid' | 'invalid';

function InvitePageInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const [state, setState] = useState<InviteState>('loading');
  const [email, setEmail] = useState('');

  useEffect(() => {
    let cancelled = false;

    if (!token) {
      setState('invalid');
      return;
    }

    const apiBase = getBackendOrigin();
    const controller = new AbortController();

    fetch(`${apiBase}/api/jobsmgr/v1/invite/validate?token=${encodeURIComponent(token)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return { valid: false };
        return response.json();
      })
      .then((data: { valid: boolean; email?: string }) => {
        if (cancelled) return;
        if (data.valid) {
          setEmail(data.email ?? '');
          sessionStorage.setItem('invite_token', token);
          setState('valid');
        } else {
          setState('invalid');
        }
      })
      .catch(() => {
        if (!cancelled) setState('invalid');
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [token]);

  if (state === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="text-sm text-text-secondary">Loading invite…</p>
      </div>
    );
  }

  if (state === 'invalid') {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-10">
        <Card variant="raised" padding="lg" className="w-full max-w-md space-y-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-danger-muted text-danger">
            <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M10 6v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              <path d="M10 14.25h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              <path d="M8.73 3.98a1.5 1.5 0 012.54 0l6.28 10.47A1.5 1.5 0 0116.28 16.5H3.72a1.5 1.5 0 01-1.27-2.05L8.73 3.98z" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">Invalid or expired invite</h1>
            <p className="text-sm leading-6 text-text-secondary">
              This invite link is no longer valid. If you were expecting access, request a fresh invite from your workspace owner.
            </p>
          </div>

          <Link href="/" className="inline-flex text-sm font-medium text-primary hover:text-primary-hover">
            Back to home
          </Link>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <Card variant="raised" padding="lg" className="w-full max-w-lg overflow-hidden">
        <div className="mb-6 h-1 rounded-full bg-gradient-to-r from-cyan-400 via-primary to-fuchsia-500" />

        <div className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full border border-primary/15 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            Invite accepted
          </div>

          <div className="space-y-2">
            <h1 className="text-3xl font-semibold tracking-tight text-text-primary">You’re in</h1>
            <p className="text-sm leading-6 text-text-secondary">
              Join the product and start using the career assistant, job tracker, and application tools.
            </p>
          </div>

          {email && (
            <div className="rounded-2xl border border-border bg-surface-raised px-4 py-3 text-sm">
              <p className="text-[11px] uppercase tracking-[0.2em] text-text-tertiary">Invite for</p>
              <p className="mt-1 font-medium text-text-primary">{email}</p>
            </div>
          )}

          <div className="rounded-2xl border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
            Full pro access during beta. No credit card needed.
          </div>

          <div className="flex flex-col gap-3 sm:flex-row">
            <Link
              href="/login"
              className={cn(
                'inline-flex items-center justify-center rounded-md px-5 py-2.5 text-sm font-semibold transition-colors',
                'bg-primary text-primary-foreground hover:bg-primary-hover',
              )}
            >
              Sign in and claim invite
            </Link>
            <Button variant="secondary" onClick={() => window.location.assign('/')} className="sm:flex-1">
              Explore home
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

export default function InvitePage() {
  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center"><p className="text-sm text-text-secondary">Loading invite…</p></div>}>
      <InvitePageInner />
    </Suspense>
  );
}
