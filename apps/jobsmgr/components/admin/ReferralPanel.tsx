'use client';

import { useState, useEffect } from 'react';
import { adminReferralStats } from '@/lib/api';
import type { ReferralAdminStats, ReferralReferrer } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';

type SortKey = keyof Pick<ReferralReferrer, 'total_referrals' | 'rewarded' | 'pending' | 'reward_rate' | 'last_referral_at'>;
type SortDir = 'asc' | 'desc';

function StatCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-2xl border border-card-border bg-background/70 p-4 space-y-1.5">
      <p className="text-[11px] uppercase tracking-[0.2em] text-text-tertiary">{label}</p>
      <p className="text-2xl font-semibold text-text-primary tabular-nums">{value}</p>
      {sub && <p className="text-xs text-text-tertiary">{sub}</p>}
    </div>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: SortDir }) {
  if (!active) return <span className="text-text-tertiary opacity-40">↕</span>;
  return <span className="text-primary">{dir === 'asc' ? '↑' : '↓'}</span>;
}

export function ReferralPanel() {
  const [data, setData] = useState<ReferralAdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>('total_referrals');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  useEffect(() => {
    adminReferralStats()
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  function handleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(d => d === 'desc' ? 'asc' : 'desc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  }

  const sorted = data
    ? [...data.referrers].sort((a, b) => {
        const av = a[sortKey] ?? '';
        const bv = b[sortKey] ?? '';
        if (av < bv) return sortDir === 'asc' ? -1 : 1;
        if (av > bv) return sortDir === 'asc' ? 1 : -1;
        return 0;
      })
    : [];

  const s = data?.summary;

  const cols: { key: SortKey; label: string }[] = [
    { key: 'total_referrals', label: 'Signups' },
    { key: 'rewarded', label: 'Rewarded' },
    { key: 'pending', label: 'Pending' },
    { key: 'reward_rate', label: 'Reward rate' },
    { key: 'last_referral_at', label: 'Last active' },
  ];

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-5 border-card-border/80 bg-card/95">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Growth</p>
            <h2 className="text-sm font-semibold tracking-tight text-text-primary">Referrals</h2>
            <p className="text-xs text-text-secondary">Performance by referrer and reward conversion.</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge className="bg-primary/10 text-primary">Performance</Badge>
            <Badge className="bg-background/80 text-text-secondary">{sorted.length} referrers</Badge>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {loading ? (
            [1,2,3,4].map(i => <div key={i} className="h-24 animate-pulse rounded-2xl bg-card-hover" />)
          ) : (<>
            <StatCard label="Total referrals" value={(s?.total_referrals ?? 0).toLocaleString()} />
            <StatCard label="Pending rewards" value={(s?.pending ?? 0).toLocaleString()} sub="signed up, not yet rewarded" />
            <StatCard label="Reward rate" value={`${s?.reward_rate ?? 0}%`} sub="rewarded / signed up" />
            <StatCard label="From referrals" value={`${s?.pct_from_referral ?? 0}%`} sub="of all beta users" />
          </>)}
        </div>
      </Card>

      <Card padding="lg" className="space-y-4 border-card-border/80 bg-card/95">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h3 className="text-sm font-semibold tracking-tight text-text-primary">Referrers</h3>
            <p className="mt-0.5 text-xs text-text-tertiary">Sorted by reward performance.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {cols.map(c => (
              <Button
                key={c.key}
                variant={sortKey === c.key ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => handleSort(c.key)}
                className="rounded-full"
              >
                {c.label}
                <SortIcon active={sortKey === c.key} dir={sortDir} />
              </Button>
            ))}
          </div>
        </div>
        {loading ? (
          <div className="p-5 space-y-2">
            {[1,2,3,4,5].map(i => <div key={i} className="h-11 animate-pulse rounded-2xl bg-card-hover" />)}
          </div>
        ) : sorted.length === 0 ? (
          <div className="px-5 py-10 text-sm text-text-tertiary">No referrals yet.</div>
        ) : (
          <div className="space-y-2">
            {sorted.map((r, i) => {
              const total = sorted[0]?.total_referrals || 1;
              const width = `${Math.max(10, Math.round((r.total_referrals / total) * 100))}%`;
              return (
                <div key={r.profile_id ?? i} className="rounded-2xl border border-card-border bg-background/70 p-4 transition-all hover:border-border-default hover:bg-card-hover/70">
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-card-hover text-xs text-text-tertiary">
                          {i + 1}
                        </span>
                        <p className="truncate text-sm font-medium text-text-primary">
                          {r.email ?? <span className="italic text-text-tertiary">deleted</span>}
                        </p>
                        <span className="rounded-full border border-card-border bg-card px-2 py-0.5 font-mono text-[11px] text-text-tertiary">
                          {r.referral_code ?? '—'}
                        </span>
                      </div>
                      <div className="mt-3 h-2 overflow-hidden rounded-full bg-card-hover">
                        <div className="h-full rounded-full bg-gradient-to-r from-primary to-cyan-400" style={{ width }} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-right text-sm lg:grid-cols-5 lg:min-w-[460px]">
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">Signups</p>
                        <p className="mt-1 tabular-nums text-text-primary">{r.total_referrals}</p>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">Rewarded</p>
                        <p className="mt-1 tabular-nums text-success">{r.rewarded}</p>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">Pending</p>
                        <p className="mt-1 tabular-nums text-warning">{r.pending}</p>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">Rate</p>
                        <p className={`mt-1 tabular-nums ${r.reward_rate >= 50 ? 'text-success' : r.reward_rate >= 20 ? 'text-warning' : 'text-danger'}`}>
                          {r.reward_rate}%
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.18em] text-text-tertiary">Last active</p>
                        <p className="mt-1 whitespace-nowrap text-xs text-text-tertiary">
                          {r.last_referral_at
                            ? new Date(r.last_referral_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
                            : '—'}
                        </p>
                      </div>
                    </div>
                  </div>
                  {r.profile_id && (
                    <div className="mt-3 flex justify-end">
                      <a
                        href={`/app/admin?tab=users&user=${r.profile_id}`}
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        View profile →
                      </a>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
