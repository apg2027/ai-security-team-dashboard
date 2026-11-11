'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { getProfile } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AdminTabs } from './AdminTabs';

function AdminGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading: authLoading, user } = useAuth();
  const router = useRouter();
  const [role, setRole] = useState<string | null>(null);
  const [roleFetched, setRoleFetched] = useState(false);

  useEffect(() => {
    let cancelled = false;

    if (authLoading) return;
    if (!isAuthenticated) {
      router.replace('/dashboard');
      return;
    }

    getProfile()
      .then((profile) => {
        if (!cancelled) setRole(profile.role ?? null);
      })
      .catch(() => {
        if (!cancelled) setRole(null);
      })
      .finally(() => {
        if (!cancelled) setRoleFetched(true);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, authLoading, router]);

  const isLoading = authLoading || (isAuthenticated && !roleFetched);

  if (isLoading) {
    return <div className="p-8 text-sm text-text-tertiary">Checking admin access…</div>;
  }

  if (role !== 'admin') {
    return (
      <div className="min-h-screen bg-background px-4 py-10">
        <Card variant="raised" padding="lg" className="mx-auto max-w-2xl space-y-6">
          <div className="space-y-2">
            <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Admin access</p>
            <h1 className="text-2xl font-semibold tracking-tight text-text-primary">Access restricted</h1>
            <p className="max-w-xl text-sm leading-6 text-text-secondary">
              This account is signed in, but it does not have admin access for the dashboard.
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-surface-raised px-4 py-3 text-sm">
            <p className="text-xs uppercase tracking-[0.2em] text-text-tertiary">Current account</p>
            <p className="mt-1 font-medium text-text-primary">{user?.email ?? 'Unknown account'}</p>
            <p className="mt-1 text-xs text-text-tertiary">Contact a workspace owner if this should be an admin account.</p>
          </div>

          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={() => router.replace('/dashboard')}>
              Go to dashboard
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}

export default function AdminPage() {
  return (
    <AdminGuard>
      <Suspense fallback={<div className="p-8 text-sm text-text-tertiary">Loading…</div>}>
        <AdminTabs />
      </Suspense>
    </AdminGuard>
  );
}
