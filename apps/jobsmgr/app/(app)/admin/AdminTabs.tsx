'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { getHealth } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import type { HealthStatus } from '@/lib/types';
import { OverviewPanel } from '@/components/admin/OverviewPanel';
import { UserTable } from '@/components/admin/UserTable';
import { UserDetailDrawer } from '@/components/admin/UserDetailDrawer';
import { AuditLogTable } from '@/components/admin/AuditLogTable';
import { ReferralPanel } from '@/components/admin/ReferralPanel';
import { InvitePanel } from '@/components/admin/InvitePanel';
import { ToolsPanel } from '@/components/admin/ToolsPanel';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';

type Tab = 'overview' | 'users' | 'audit-log' | 'referrals' | 'invites' | 'tools';

const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'audit-log', label: 'Audit Log' },
  { id: 'referrals', label: 'Referrals' },
  { id: 'invites', label: 'Invites' },
  { id: 'tools', label: 'Tools' },
];

function formatLastScan(value?: string) {
  if (!value) return 'No scan yet';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'No scan yet';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getHealthTone(status: HealthStatus['status']) {
  switch (status) {
    case 'healthy':
      return 'border-success/20 bg-success/10 text-success';
    case 'degraded':
      return 'border-warning/20 bg-warning/10 text-warning';
    case 'down':
      return 'border-danger/20 bg-danger-muted text-danger';
  }
}

export function AdminTabs() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const activeTab = (searchParams.get('tab') as Tab) || 'overview';
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    setHealthLoading(true);
    getHealth()
      .then((status) => {
        if (!cancelled) setHealth(status);
      })
      .catch(() => {
        if (!cancelled) setHealth(null);
      })
      .finally(() => {
        if (!cancelled) setHealthLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const setTab = (tab: Tab) => {
    if (tab === activeTab) return;

    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', tab);
    router.replace(`${pathname}?${params.toString()}`);
  };

  const displayName = user?.name ?? user?.email ?? 'Admin account';
  const healthTone = health ? getHealthTone(health.status) : 'border-border bg-surface-raised text-text-secondary';

  return (
    <div className="min-h-screen bg-background px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_320px]">
          <Card variant="raised" padding="lg" className="relative overflow-hidden">
            <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-primary/40 via-primary to-cyan-400/60" />
            <div className="flex flex-col gap-6">
              <div className="space-y-4">
                <div className="inline-flex items-center gap-2 rounded-full border border-primary/15 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
                  Admin workspace
                </div>
                <div className="space-y-2">
                  <h1 className="text-3xl font-semibold tracking-tight text-text-primary sm:text-4xl">
                    Manage the platform from one focused workspace
                  </h1>
                  <p className="max-w-2xl text-sm leading-6 text-text-secondary sm:text-base">
                    Review users, audit activity, invites, and system health without bouncing between tools.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {TABS.map((tab) => (
                  <Button
                    key={tab.id}
                    variant={activeTab === tab.id ? 'primary' : 'secondary'}
                    size="sm"
                    onClick={() => setTab(tab.id)}
                  >
                    {tab.label}
                  </Button>
                ))}
              </div>
            </div>
          </Card>

          <div className="space-y-4">
            <Card padding="md" className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Admin account</p>
                  <p className="mt-1 truncate text-sm font-semibold text-text-primary">{displayName}</p>
                  {user?.email && user.email !== displayName && (
                    <p className="mt-0.5 truncate text-xs text-text-secondary">{user.email}</p>
                  )}
                </div>
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <path d="M10 10a3 3 0 100-6 3 3 0 000 6z" stroke="currentColor" strokeWidth="1.5" />
                    <path d="M4 17a6 6 0 1112 0" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </div>
              </div>

              <div className="rounded-2xl border border-border bg-surface-raised px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-[0.2em] text-text-tertiary">System health</p>
                    <p className="mt-1 text-sm font-medium text-text-primary">
                      {healthLoading ? 'Checking status…' : health?.status ? health.status : 'Unavailable'}
                    </p>
                  </div>
                  <Badge className={cn('capitalize', healthTone)}>
                    {healthLoading ? 'Loading' : health?.status ?? 'unknown'}
                  </Badge>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                  <div className="rounded-xl border border-border bg-surface px-3 py-2">
                    <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">Jobs</p>
                    <p className="mt-1 font-semibold text-text-primary">{health?.jobs_count ?? '—'}</p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface px-3 py-2">
                    <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">Applications</p>
                    <p className="mt-1 font-semibold text-text-primary">{health?.applications_count ?? '—'}</p>
                  </div>
                </div>
                <p className="mt-3 text-xs text-text-tertiary">Last scan: {formatLastScan(health?.last_scan_at)}</p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => router.replace('/dashboard')}>
                  Go to dashboard
                </Button>
              </div>
            </Card>
          </div>
        </div>

        <div className="space-y-6">
          {activeTab === 'overview' && <OverviewPanel />}

          {activeTab === 'users' && (
            <>
              <UserTable onSelectUser={setSelectedUserId} />
              <UserDetailDrawer userId={selectedUserId} onClose={() => setSelectedUserId(null)} />
            </>
          )}

          {activeTab === 'audit-log' && <AuditLogTable />}
          {activeTab === 'referrals' && <ReferralPanel />}
          {activeTab === 'invites' && <InvitePanel />}
          {activeTab === 'tools' && <ToolsPanel />}
        </div>
      </div>
    </div>
  );
}
