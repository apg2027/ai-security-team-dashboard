'use client';

import { useRef, useState, useEffect } from 'react';
import { useMetrics } from '@/hooks/admin/useMetrics';
import type { DailyMetric, SystemCosts, BrightDataReconciliation, BrightDataBalanceSnapshot } from '@/lib/types';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';

const PRIMARY = '#6366F1';
const SECONDARY = '#06b6d4';
const PADDING = { top: 20, right: 16, bottom: 30, left: 42 } as const;

const DAY_OPTIONS = [
  { value: 1, label: '24h' },
  { value: 7, label: '7d' },
  { value: 30, label: '30d' },
] as const;

function MetricsChart({ data }: { data: DailyMetric[] }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [dims, setDims] = useState({ width: 600, height: 180 });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const ro = new ResizeObserver(entries => {
      const r = entries[0]?.contentRect;
      if (r) setDims({ width: r.width, height: 180 });
    });
    ro.observe(svg.parentElement!);
    setDims({ width: svg.parentElement!.clientWidth, height: 180 });
    return () => ro.disconnect();
  }, []);

  if (!data.length) return <p className="text-sm text-text-tertiary py-4">No data yet.</p>;

  const { width, height } = dims;
  const chartW = width - PADDING.left - PADDING.right;
  const chartH = height - PADDING.top - PADDING.bottom;

  const maxSignups = Math.max(...data.map(d => d.new_signups), 1);
  const maxActive = Math.max(...data.map(d => d.active_users), 1);
  const maxY = Math.max(maxSignups, maxActive);

  const xScale = (i: number) => PADDING.left + (i / (data.length - 1 || 1)) * chartW;
  const yScale = (v: number) => PADDING.top + chartH - (v / maxY) * chartH;

  const signupsPath = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xScale(i)} ${yScale(d.new_signups)}`).join(' ');
  const activePath = data.map((d, i) => `${i === 0 ? 'M' : 'L'} ${xScale(i)} ${yScale(d.active_users)}`).join(' ');
  const signupsArea = `${signupsPath} L ${xScale(data.length - 1)} ${PADDING.top + chartH} L ${xScale(0)} ${PADDING.top + chartH} Z`;
  const activeArea = `${activePath} L ${xScale(data.length - 1)} ${PADDING.top + chartH} L ${xScale(0)} ${PADDING.top + chartH} Z`;
  const maxTicks = [0.25, 0.5, 0.75];

  return (
    <div className="relative w-full" style={{ height: 180 }}>
      <svg ref={svgRef} className="w-full h-full overflow-visible" viewBox={`0 0 ${Math.max(width, 320)} ${height}`}>
        <defs>
          <linearGradient id="signupsArea" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={PRIMARY} stopOpacity="0.22" />
            <stop offset="100%" stopColor={PRIMARY} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="activeArea" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={SECONDARY} stopOpacity="0.14" />
            <stop offset="100%" stopColor={SECONDARY} stopOpacity="0" />
          </linearGradient>
        </defs>
        {maxTicks.map(t => {
          const y = PADDING.top + chartH * t;
          return <line key={t} x1={PADDING.left} x2={width - PADDING.right} y1={y} y2={y} stroke="currentColor" className="stroke-border/60" strokeDasharray="4 6" />;
        })}
        <path d={signupsArea} fill="url(#signupsArea)" />
        <path d={activeArea} fill="url(#activeArea)" />
        <path d={signupsPath} fill="none" stroke={PRIMARY} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        <path d={activePath} fill="none" stroke={SECONDARY} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="5 3" />
        {data.map((d, i) => (
          <circle
            key={`${d.date}-${i}`}
            cx={xScale(i)}
            cy={yScale(d.new_signups)}
            r={i === data.length - 1 ? 3.5 : 2.5}
            fill={PRIMARY}
            opacity={i === data.length - 1 ? 1 : 0.55}
          />
        ))}
        <text x={PADDING.left} y={14} textAnchor="start" fontSize={10} fill="currentColor" className="fill-text-tertiary">
          {maxY.toLocaleString()} max
        </text>
        {data.length > 0 && (
          <>
            <text x={xScale(0)} y={height - 6} textAnchor="start" fontSize={10} fill="currentColor" className="fill-text-tertiary">
              {new Date(data[0].date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </text>
            <text x={xScale(data.length - 1)} y={height - 6} textAnchor="end" fontSize={10} fill="currentColor" className="fill-text-tertiary">
              {new Date(data[data.length - 1].date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
            </text>
          </>
        )}
      </svg>
      <div className="flex items-center gap-4 mt-2 text-xs text-text-tertiary">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 rounded-full inline-block" style={{ background: PRIMARY }} />
          New signups
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 inline-block" style={{ borderTop: `2px dashed ${SECONDARY}` }} />
          Active users
        </span>
      </div>
    </div>
  );
}

function SystemCostsCard({ costs, loading }: { costs: SystemCosts | null; loading: boolean }) {
  const t = costs?.totals;
  const stats = [
    { label: 'Scan runs', value: t?.scan_runs ?? 0 },
    { label: 'Discovery requests', value: t?.brightdata_requests ?? 0 },
    { label: 'Jobs found', value: t?.jobs_found ?? 0 },
    { label: 'New jobs', value: t?.jobs_new ?? 0 },
  ];
  return (
    <Card padding="lg" className="space-y-4 border-card-border/80 bg-card/95">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Operations</p>
          <h3 className="mt-1 text-sm font-semibold tracking-tight text-text-primary">System overhead</h3>
        </div>
        <Badge className="bg-background/80 text-text-secondary">Last 30d</Badge>
      </div>
      {loading ? (
        <div className="grid grid-cols-2 gap-2">
          {[1,2,3,4].map(i => <div key={i} className="h-16 animate-pulse rounded-2xl bg-card-hover" />)}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {stats.map(s => (
            <div key={s.label} className="rounded-2xl border border-card-border bg-background/70 px-3 py-3.5">
              <p className="text-xs text-text-tertiary">{s.label}</p>
              <p className="mt-1 text-lg font-semibold text-text-primary tabular-nums">
                {s.value.toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function BrightDataReconciliationCard({
  reconciliation,
  loading,
}: {
  reconciliation: BrightDataReconciliation | null;
  loading: boolean;
}) {
  const totals = reconciliation?.totals;
  const spend = totals?.billing_total ?? 0;
  const currency = totals?.currency ?? 'USD';
  const sampleDay = reconciliation?.daily?.[0];

  return (
    <Card padding="lg" className="space-y-4 border-card-border/80 bg-card/95">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Billing</p>
          <h3 className="mt-1 text-sm font-semibold tracking-tight text-text-primary">Discovery reconciliation</h3>
        </div>
        <Badge className="bg-background/80 text-text-secondary">Imported daily</Badge>
      </div>
      {loading ? (
        <div className="grid grid-cols-2 gap-2">
          {[1,2,3,4].map(i => <div key={i} className="h-16 animate-pulse rounded-2xl bg-card-hover" />)}
        </div>
      ) : totals ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-card-border bg-background/70 px-4 py-4">
            <p className="text-xs text-text-tertiary">Imported spend</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight text-text-primary">
              {new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(spend)}
            </p>
            <p className="mt-1 text-xs text-text-tertiary">
              {totals.scan_runs.toLocaleString()} scans, {totals.brightdata_requests.toLocaleString()} discovery requests
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {[
              { label: 'Jobs found', value: totals.jobs_found },
              { label: 'Jobs new', value: totals.jobs_new },
            ].map(item => (
              <div key={item.label} className="rounded-2xl border border-card-border bg-background/70 px-3 py-3.5">
                <p className="text-xs text-text-tertiary">{item.label}</p>
                <p className="mt-1 text-lg font-semibold text-text-primary tabular-nums">
                  {item.value.toLocaleString()}
                </p>
              </div>
            ))}
          </div>
          <div className="rounded-2xl border border-dashed border-card-border bg-background/50 px-3 py-3 text-xs text-text-secondary">
            {sampleDay
              ? `${sampleDay.date}: ${Object.keys(sampleDay.billing).length} services imported`
              : 'No billing rows imported yet.'}
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-card-border bg-background/50 px-4 py-8 text-sm text-text-tertiary">
          No Bright Data billing data yet.
        </div>
      )}
    </Card>
  );
}

function BrightDataBalanceCard({
  snapshot,
  reconciliation,
  loading,
}: {
  snapshot: BrightDataBalanceSnapshot | null;
  reconciliation: BrightDataReconciliation | null;
  loading: boolean;
}) {
  const latest = snapshot?.latest;
  const consumed = reconciliation?.totals.billing_total ?? 0;
  const currency = latest?.currency ?? reconciliation?.totals.currency ?? 'USD';
  const balanceLeft = latest?.balance ?? null;
  const pending = latest?.pending_balance ?? null;
  return (
    <Card padding="lg" className="space-y-4 border-card-border/80 bg-card/95">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Billing</p>
          <h3 className="mt-1 text-sm font-semibold tracking-tight text-text-primary">Bright Data balance</h3>
        </div>
        <Badge className="bg-background/80 text-text-secondary">Daily snapshot</Badge>
      </div>
      {loading ? (
        <div className="h-28 animate-pulse rounded-2xl bg-card-hover" />
      ) : latest ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl border border-card-border bg-background/70 px-3 py-3.5">
              <p className="text-xs text-text-tertiary">Consumed</p>
              <p className="mt-1 text-lg font-semibold text-text-primary tabular-nums">
                {new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(consumed)}
              </p>
              <p className="mt-1 text-xs text-text-tertiary">Imported Bright Data spend</p>
            </div>
            <div className="rounded-2xl border border-card-border bg-background/70 px-3 py-3.5">
              <p className="text-xs text-text-tertiary">Balance left</p>
              <p className="mt-1 text-lg font-semibold text-text-primary tabular-nums">
                {balanceLeft === null
                  ? 'Unavailable'
                  : new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(balanceLeft)}
              </p>
              <p className="mt-1 text-xs text-text-tertiary">Snapshot {latest.balance_date}</p>
            </div>
          </div>
          <div className="rounded-2xl border border-card-border bg-background/70 px-4 py-4">
            <p className="text-xs text-text-tertiary">Pending billed amount</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight text-text-primary">
              {pending === null
                ? 'Unavailable'
                : new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(pending)}
            </p>
            <p className="mt-1 text-xs text-text-tertiary">
              Imported from {latest.source_name} at {new Date(latest.imported_at).toLocaleString()}
            </p>
          </div>
          <div className="text-xs text-text-tertiary">
            Spend total: {new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(consumed)}
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl border border-card-border bg-background/70 px-3 py-3.5">
              <p className="text-xs text-text-tertiary">Consumed</p>
              <p className="mt-1 text-lg font-semibold text-text-primary tabular-nums">
                {new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(consumed)}
              </p>
              <p className="mt-1 text-xs text-text-tertiary">Imported Bright Data spend</p>
            </div>
            <div className="rounded-2xl border border-card-border bg-background/70 px-3 py-3.5">
              <p className="text-xs text-text-tertiary">Balance left</p>
              <p className="mt-1 text-lg font-semibold text-text-primary tabular-nums">Unavailable</p>
              <p className="mt-1 text-xs text-text-tertiary">No balance snapshot yet</p>
            </div>
          </div>
          <div className="rounded-2xl border border-dashed border-card-border bg-background/50 px-4 py-4 text-sm text-text-tertiary">
            No Bright Data balance snapshot yet.
          </div>
        </div>
      )}
    </Card>
  );
}

function DaysToggle({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return (
    <div className="inline-flex rounded-full border border-card-border bg-background/80 p-1 shadow-sm">
      {DAY_OPTIONS.map(option => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              active
                ? 'bg-card text-text-primary shadow-sm'
                : 'text-text-tertiary hover:text-text-primary hover:bg-card-hover'
            }`}
            aria-pressed={active}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function OverviewPanel() {
  const { daily, consumers, systemCosts, brightDataReconciliation, brightDataBalance, loading, days, setDays } = useMetrics();

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Metrics chart */}
      <Card padding="lg" className="space-y-4 border-card-border/80 bg-card/95">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Growth</p>
            <h3 className="mt-1 text-sm font-semibold tracking-tight text-text-primary">30-day trend</h3>
          </div>
          <Badge className="bg-primary/10 text-primary">Live</Badge>
        </div>
        {loading ? (
          <div className="h-48 animate-pulse rounded-2xl bg-card-hover" />
        ) : (
          <MetricsChart data={daily} />
        )}
      </Card>

      {/* System costs */}
      <SystemCostsCard costs={systemCosts} loading={loading} />

      {/* Bright Data reconciliation */}
      <BrightDataReconciliationCard reconciliation={brightDataReconciliation} loading={loading} />

      {/* Bright Data balance */}
      <BrightDataBalanceCard snapshot={brightDataBalance} reconciliation={brightDataReconciliation} loading={loading} />

      {/* Top consumers */}
      <Card padding="lg" className="space-y-4 border-card-border/80 bg-card/95">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Activity</p>
            <h3 className="text-sm font-semibold tracking-tight text-text-primary">Top consumers</h3>
            <p className="text-xs text-text-secondary">Accounts with the highest job scan volume.</p>
          </div>
          <DaysToggle value={days} onChange={setDays} />
        </div>
        {loading ? (
          <div className="space-y-2">
            {[1,2,3].map(i => <div key={i} className="h-11 animate-pulse rounded-2xl bg-card-hover" />)}
          </div>
        ) : consumers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-card-border bg-background/50 px-4 py-8 text-sm text-text-tertiary">
            No usage data yet.
          </div>
        ) : (
          <div className="space-y-2">
            {consumers.map((c, i) => (
              <div key={c.profile_id} className="flex items-center justify-between rounded-2xl border border-card-border bg-background/60 px-4 py-3 text-sm">
                <div className="flex items-center gap-2">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-card-hover text-xs text-text-tertiary">{i + 1}</span>
                  <span className="max-w-44 truncate text-text-secondary">{c.email}</span>
                </div>
                <span className="text-text-primary font-medium tabular-nums">{c.total_quantity.toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
