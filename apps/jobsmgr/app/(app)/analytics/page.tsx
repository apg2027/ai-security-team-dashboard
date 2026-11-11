'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { getAnalyticsSummary, getScanHistory, type AnalyticsSummary } from '@/lib/api';
import type { ScanLog } from '@/lib/types';
import { timeAgo } from '@/lib/utils';

// ─── Jobs over time chart ─────────────────────────────────────────────────────

const CHART_PRIMARY = '#0F766E';
const CHART_SURFACE = '#FFFFFF';
const CHART_TEXT = '#111111';
const CHART_TERTIARY = '#9B9589';

const PADDING = { top: 16, right: 12, bottom: 36, left: 40 } as const;

function formatChartDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function formatScanQueryPlan(searchQuery?: Record<string, unknown>): string {
  if (!searchQuery) return '';

  const queryPlan = searchQuery.query_plan && typeof searchQuery.query_plan === 'object'
    ? searchQuery.query_plan as Record<string, unknown>
    : null;

  const roles = asStringArray(queryPlan?.roles ?? searchQuery.roles);
  const roleVariants = asStringArray(queryPlan?.role_variants ?? searchQuery.role_variants);
  const locations = asStringArray(queryPlan?.locations ?? searchQuery.locations);
  const locationVariants = asStringArray(queryPlan?.location_variants ?? searchQuery.location_variants);
  const freshness = queryPlan?.freshness_days && typeof queryPlan.freshness_days === 'object'
    ? queryPlan.freshness_days as Record<string, unknown>
    : null;

  const parts: string[] = [];
  const queryCount = typeof queryPlan?.query_count === 'number'
    ? queryPlan.query_count
    : typeof searchQuery.query_count === 'number'
      ? searchQuery.query_count
      : null;
  if (queryCount != null && queryCount > 0) {
    parts.push(`${queryCount} search${queryCount === 1 ? '' : 'es'}`);
  } else if (roleVariants.length > 0 && locationVariants.length > 0) {
    const estimate = roleVariants.length * locationVariants.length;
    parts.push(`${estimate} search${estimate === 1 ? '' : 'es'}`);
  }

  if (roleVariants.length > 0) {
    parts.push(`${roleVariants.length} role variant${roleVariants.length === 1 ? '' : 's'}`);
  } else if (roles.length > 0) {
    parts.push(`${roles.length} role${roles.length === 1 ? '' : 's'}`);
  }

  if (locationVariants.length > 0) {
    parts.push(`${locationVariants.length} location variant${locationVariants.length === 1 ? '' : 's'}`);
  } else if (locations.length > 0) {
    parts.push(`${locations.length} location${locations.length === 1 ? '' : 's'}`);
  }

  const freshnessParts: string[] = [];
  const publicDays = freshness && typeof freshness.public_search_days === 'number' ? freshness.public_search_days : null;
  const theirstackDays = freshness && typeof freshness.theirstack_days === 'number' ? freshness.theirstack_days : null;
  if (publicDays != null) freshnessParts.push(`LinkedIn ${publicDays}d`);
  if (theirstackDays != null) freshnessParts.push(`TheirStack ${theirstackDays}d`);
  if (freshnessParts.length > 0) {
    parts.push(`freshness ${freshnessParts.join(' / ')}`);
  }

  const strategy = typeof queryPlan?.strategy === 'string' ? queryPlan.strategy : '';
  if (strategy === 'theirstack_primary_plus_linkedin_public') {
    parts.push('TheirStack primary, LinkedIn fallback');
  } else if (strategy) {
    parts.push(strategy.replace(/[_-]/g, ' '));
  }

  return parts.join(' · ');
}

function getScanSeenBefore(scan: Pick<ScanLog, 'jobs_found' | 'jobs_new'>): number {
  return Math.max((scan.jobs_found ?? 0) - (scan.jobs_new ?? 0), 0);
}

function getScanSourceRows(scan: ScanLog): Array<{
  board: string;
  found: number;
  newCount: number;
  seenBefore: number;
  status?: string;
}> {
  return Object.entries(scan.source_breakdown ?? {}).map(([board, result]) => {
    const found = result.raw ?? 0;
    const newCount = result.new ?? 0;

    return {
      board,
      found,
      newCount,
      seenBefore: result.seen_before ?? Math.max(found - newCount, 0),
      status: result.status,
    };
  });
}

interface TooltipState {
  x: number;
  y: number;
  date: string;
  count: number;
}

function JobsOverTimeChart({ data }: { data: { date: string; count: number }[] }) {
  const t = useTranslations('analytics');
  const svgRef = useRef<SVGSVGElement>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [dims, setDims] = useState({ width: 600, height: 180 });

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setDims({ width: rect.width, height: rect.height });
    });
    ro.observe(svg.parentElement!);
    // Seed with actual size
    setDims({
      width: svg.parentElement!.clientWidth,
      height: svg.parentElement!.clientHeight,
    });
    return () => ro.disconnect();
  }, []);

  if (!data || data.length === 0) {
    return (
      <p className="text-sm text-text-secondary">
        {t('jobsTrendEmpty')}
      </p>
    );
  }

  const innerW = dims.width - PADDING.left - PADDING.right;
  const innerH = dims.height - PADDING.top - PADDING.bottom;

  const maxCount = Math.max(...data.map((d) => d.count), 1);

  // Map data points to SVG coordinates
  const points = data.map((d, i) => ({
    x: PADDING.left + (i / Math.max(data.length - 1, 1)) * innerW,
    y: PADDING.top + (1 - d.count / maxCount) * innerH,
    date: d.date,
    count: d.count,
  }));

  const polylineCoords = points.map((p) => `${p.x},${p.y}`).join(' ');

  // Area path: line + close at bottom
  const areaPath = [
    `M ${points[0].x},${points[0].y}`,
    ...points.slice(1).map((p) => `L ${p.x},${p.y}`),
    `L ${points[points.length - 1].x},${PADDING.top + innerH}`,
    `L ${points[0].x},${PADDING.top + innerH}`,
    'Z',
  ].join(' ');

  // X-axis labels: every ~5 data points
  const labelStep = Math.max(1, Math.floor(data.length / 6));
  const xLabels = points.filter((_, i) => i % labelStep === 0 || i === data.length - 1);

  // Y-axis labels: 0, half, max
  const yTicks = [0, Math.round(maxCount / 2), maxCount];

  const gradientId = 'jot-area-gradient';

  function handleMouseMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = svgRef.current!.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    // Find closest point
    let closest = points[0];
    let minDist = Infinity;
    for (const p of points) {
      const d = Math.abs(p.x - mouseX);
      if (d < minDist) { minDist = d; closest = p; }
    }
    if (minDist < 40) {
      setTooltip({ x: closest.x, y: closest.y, date: closest.date, count: closest.count });
    } else {
      setTooltip(null);
    }
  }

  return (
    <div className="relative w-full" style={{ height: 200 }}>
      <svg
        ref={svgRef}
        width="100%"
        height="100%"
        aria-label="Jobs discovered over time"
        role="img"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setTooltip(null)}
        style={{ overflow: 'visible' }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={CHART_PRIMARY} stopOpacity="0.35" />
            <stop offset="100%" stopColor={CHART_PRIMARY} stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Y grid lines + labels */}
        {yTicks.map((tick) => {
          const cy = PADDING.top + (1 - tick / maxCount) * innerH;
          return (
            <g key={tick}>
              <line
                x1={PADDING.left}
                y1={cy}
                x2={PADDING.left + innerW}
                y2={cy}
                stroke={CHART_TERTIARY}
                strokeOpacity="0.2"
                strokeDasharray="3 4"
              />
              <text
                x={PADDING.left - 6}
                y={cy}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize="10"
                fill={CHART_TERTIARY}
              >
                {tick}
              </text>
            </g>
          );
        })}

        {/* Area fill */}
        <path d={areaPath} fill={`url(#${gradientId})`} />

        {/* Line */}
        <polyline
          points={polylineCoords}
          fill="none"
          stroke={CHART_PRIMARY}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {/* X-axis labels */}
        {xLabels.map((p) => (
          <text
            key={p.date}
            x={p.x}
            y={PADDING.top + innerH + 20}
            textAnchor="middle"
            fontSize="10"
            fill={CHART_TERTIARY}
          >
            {formatChartDate(p.date)}
          </text>
        ))}

        {/* Tooltip vertical line + dot */}
        {tooltip && (
          <>
            <line
              x1={tooltip.x}
              y1={PADDING.top}
              x2={tooltip.x}
              y2={PADDING.top + innerH}
              stroke={CHART_PRIMARY}
              strokeOpacity="0.5"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <circle
              cx={tooltip.x}
              cy={tooltip.y}
              r="4"
              fill={CHART_PRIMARY}
              stroke={CHART_SURFACE}
              strokeWidth="2"
            />
          </>
        )}
      </svg>

      {/* Floating tooltip box */}
      {tooltip && (
        <div
          className="pointer-events-none absolute z-10 rounded-md border border-card-border bg-surface px-2.5 py-1.5 text-xs shadow-lg"
          style={{
            left: tooltip.x + 10,
            top: tooltip.y - 36,
            transform: tooltip.x > dims.width - 120 ? 'translateX(calc(-100% - 20px))' : undefined,
          }}
        >
          <p className="font-medium" style={{ color: CHART_TEXT }}>{formatChartDate(tooltip.date)}</p>
          <p style={{ color: CHART_PRIMARY }}>{tooltip.count} job{tooltip.count !== 1 ? 's' : ''}</p>
        </div>
      )}
    </div>
  );
}

// ─── Stat card ────────────────────────────────────────────────────────────────

function StatCard({ label, value, loading }: { label: string; value: string; loading: boolean }) {
  return (
    <Card padding="md">
      <p className="text-xs text-text-tertiary uppercase tracking-wider font-medium">{label}</p>
      {loading ? (
        <Skeleton className="h-8 w-24 mt-2" />
      ) : (
        <p className="text-2xl font-semibold text-text-primary mt-1">{value}</p>
      )}
    </Card>
  );
}

function MetricGauge({
  label,
  value,
  max,
  caption,
  toneClass,
}: {
  label: string;
  value: number;
  max: number;
  caption: string;
  toneClass: string;
}) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;

  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-text-primary">{label}</span>
        <span className="text-sm text-text-secondary">{caption}</span>
      </div>
      <div className="h-2 rounded-full bg-card-hover overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${toneClass}`}
          style={{ width: `${Math.min(pct, 100)}%` }}
          role="progressbar"
          aria-valuenow={value}
          aria-valuemin={0}
          aria-valuemax={max}
        />
      </div>
    </div>
  );
}

function LoopMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-card-border bg-card-hover/40 p-3">
      <p className="text-xs uppercase tracking-wider text-text-tertiary">{label}</p>
      <p className="mt-1 text-xl font-semibold text-text-primary tabular-nums">{value.toLocaleString()}</p>
    </div>
  );
}

// ─── Score bar ────────────────────────────────────────────────────────────────

function ScoreBar({ range, count, max }: { range: string; count: number; max: number }) {
  const pct = max > 0 ? Math.round((count / max) * 100) : 0;
  const colorClass =
    range.startsWith('70') || range.startsWith('80') || range.startsWith('90') || range === '100'
      ? 'bg-success'
      : range.startsWith('40') || range.startsWith('50') || range.startsWith('60')
      ? 'bg-warning'
      : 'bg-warning';

  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-text-secondary w-14 text-right flex-shrink-0">{range}</span>
      <div className="flex-1 bg-card-hover rounded-full h-2 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${colorClass}`}
          style={{ width: `${pct}%` }}
          role="progressbar"
          aria-valuenow={count}
          aria-valuemin={0}
          aria-valuemax={max}
        />
      </div>
      <span className="text-xs text-text-tertiary w-8 flex-shrink-0">{count}</span>
    </div>
  );
}

// ─── Funnel bar ───────────────────────────────────────────────────────────────

const FUNNEL_STAGES = ['preparing', 'applied', 'screening', 'interviewing', 'negotiation', 'offer_accepted'];
const FUNNEL_COLORS: Record<string, string> = {
  preparing: 'bg-warning',
  applied: 'bg-teal',
  screening: 'bg-primary',
  interviewing: 'bg-warning',
  negotiation: 'bg-success',
  offer_accepted: 'bg-success',
};

function FunnelBar({
  stage,
  count,
  max,
}: {
  stage: string;
  count: number;
  max: number;
}) {
  const pct = max > 0 ? Math.round((count / max) * 100) : 0;
  const color = FUNNEL_COLORS[stage] ?? 'bg-text-tertiary';
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-text-secondary w-24 capitalize flex-shrink-0">{stage}</span>
      <div className="flex-1 bg-card-hover rounded-full h-3 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${color}`}
          style={{ width: `${pct}%` }}
          role="progressbar"
          aria-valuenow={count}
          aria-valuemin={0}
          aria-valuemax={max}
        />
      </div>
      <span className="text-xs text-text-tertiary w-8 flex-shrink-0">{count}</span>
    </div>
  );
}

// ─── Jobs by source donut ─────────────────────────────────────────────────────

const SOURCE_COLORS: Record<string, string> = {
  linkedin: '#0A66C2',
  indeed: '#2164F3',
  glassdoor: '#0CAA41',
  direct: '#0D655E',
};

function JobsBySourceChart({ data }: { data: { source: string; count: number }[] }) {
  const total = data.reduce((sum, d) => sum + d.count, 0);
  if (total === 0) {
    return <p className="text-sm text-text-secondary">No jobs discovered yet.</p>;
  }

  const size = 140;
  const cx = size / 2;
  const cy = size / 2;
  const r = 52;
  const strokeWidth = 18;

  let cumulative = 0;
  const segments = data.map((d) => {
    const start = cumulative;
    cumulative += d.count;
    const startAngle = (start / total) * 2 * Math.PI - Math.PI / 2;
    const endAngle = (cumulative / total) * 2 * Math.PI - Math.PI / 2;
    return { ...d, startAngle, endAngle };
  });

  function arcPath(startAngle: number, endAngle: number) {
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
    const x1 = cx + r * Math.cos(startAngle);
    const y1 = cy + r * Math.sin(startAngle);
    const x2 = cx + r * Math.cos(endAngle);
    const y2 = cy + r * Math.sin(endAngle);
    return `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
  }

  return (
    <div className="flex items-center gap-6">
      <svg width={size} height={size} aria-label="Jobs by source" role="img">
        {segments.map((seg) => (
          <path
            key={seg.source}
            d={arcPath(seg.startAngle, seg.endAngle - 0.02)}
            fill="none"
            stroke={SOURCE_COLORS[seg.source] ?? '#6B7280'}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        ))}
        <text x={cx} y={cy - 4} textAnchor="middle" fontSize="18" fontWeight="600" fill="#FAFAFA">{total}</text>
        <text x={cx} y={cy + 12} textAnchor="middle" fontSize="10" fill="#71717A">jobs</text>
      </svg>
      <div className="space-y-2">
        {data.map((d) => (
          <div key={d.source} className="flex items-center gap-2">
            <span
              className="w-3 h-3 rounded-sm flex-shrink-0"
              style={{ backgroundColor: SOURCE_COLORS[d.source] ?? '#6B7280' }}
            />
            <span className="text-sm text-text-primary capitalize">{d.source}</span>
            <span className="text-xs text-text-tertiary ml-auto">{d.count} ({Math.round((d.count / total) * 100)}%)</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── Response rate by company size ────────────────────────────────────────────

function ResponseBySizeBar({ size, total, responded }: { size: string; total: number; responded: number }) {
  const rate = total > 0 ? Math.round((responded / total) * 100) : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-text-secondary w-24 flex-shrink-0">{size || 'Unknown'}</span>
      <div className="flex-1 bg-card-hover rounded-full h-2.5 overflow-hidden">
        <div
          className="h-full rounded-full bg-teal transition-all duration-500"
          style={{ width: `${rate}%` }}
        />
      </div>
      <span className="text-xs text-text-tertiary w-16 flex-shrink-0 text-right">{rate}% ({responded}/{total})</span>
    </div>
  );
}

// ─── Activity timeline ────────────────────────────────────────────────────────

const EVENT_ICONS: Record<string, { color: string; label: string }> = {
  applied: { color: 'bg-teal', label: 'Applied' },
  screening: { color: 'bg-primary', label: 'Screening' },
  interviewing: { color: 'bg-warning', label: 'Interviewing' },
  negotiation: { color: 'bg-success', label: 'Negotiation' },
  offer_accepted: { color: 'bg-success', label: 'Offer Accepted' },
  rejected: { color: 'bg-danger', label: 'Rejected' },
  withdrawn: { color: 'bg-text-tertiary', label: 'Withdrawn' },
  preparing: { color: 'bg-warning', label: 'Preparing' },
};

// ─── Page ────────────────────────────────────────────────────────────────────

export default function AnalyticsPage() {
  const { isLoading: authLoading } = useRequireAuth();
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [scans, setScans] = useState<ScanLog[]>([]);
  const [loading, setLoading] = useState(true);
  const t = useTranslations('analytics');

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;

    async function load() {
      try {
        const [s, h] = await Promise.all([
          getAnalyticsSummary(),
          getScanHistory(),
        ]);
        if (cancelled) return;
        setSummary(s);
        setScans(h);
      } catch {
        // Non-fatal
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [authLoading]);

  const pageLoading = authLoading || loading;
  const responseRate = summary?.response_rate != null
    ? `${Math.round(summary.response_rate * 100)}%`
    : '\u2013';

  const avgScore = summary?.avg_score != null
    ? summary.avg_score.toFixed(1)
    : '\u2013';
  const retention = summary?.retention;
  const retentionLastActive = retention?.last_event_at ?? null;
  const retentionFreshness = retentionLastActive ? timeAgo(retentionLastActive) : 'No activity yet';
  const retentionSevenDayPct = retention ? Math.round((retention.active_days_7d / 7) * 100) : 0;
  const retentionThirtyDayPct = retention ? Math.round((retention.active_days_30d / 30) * 100) : 0;
  const appliedCount = summary?.applications_by_status?.applied ?? 0;
  const interviewPipelineCount = (
    (summary?.applications_by_status?.screening ?? 0)
    + (summary?.applications_by_status?.interviewing ?? 0)
    + (summary?.applications_by_status?.negotiation ?? 0)
    + (summary?.applications_by_status?.offer_accepted ?? 0)
  );
  const offerCount = summary?.applications_by_status?.offer_accepted ?? 0;
  const jobsToApplyPct = summary?.total_jobs ? Math.round((summary.total_applications / summary.total_jobs) * 100) : 0;
  const applyToInterviewPct = summary?.total_applications ? Math.round((interviewPipelineCount / summary.total_applications) * 100) : 0;
  const applyToOfferPct = summary?.total_applications ? Math.round((offerCount / summary.total_applications) * 100) : 0;

  const funnelMax = Math.max(
    ...FUNNEL_STAGES.map((s) => summary?.applications_by_status?.[s] ?? 0),
    1
  );

  const scoreMax = Math.max(
    ...(summary?.score_distribution?.map((d) => d.count) ?? [1]),
    1
  );

  return (
    <div className="p-6 max-w-dashboard mx-auto space-y-6 animate-fade-in">
      <div>
        <h1 className="text-2xl font-semibold text-text-primary">{t('title')}</h1>
        <p className="text-sm text-text-secondary mt-1">{t('subtitle')}</p>
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label={t('totalApplied')} value={String(summary?.total_applications ?? 0)} loading={pageLoading} />
        <StatCard label={t('responseRate')} value={responseRate} loading={pageLoading} />
        <StatCard label={t('avgMatchScore')} value={avgScore} loading={pageLoading} />
        <StatCard label={t('jobsDiscovered')} value={String(summary?.total_jobs ?? 0)} loading={pageLoading} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">Retention pulse</h2>
          {pageLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-2.5 w-full" />
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-2.5 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : retention ? (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-card-border bg-card-hover/40 p-3">
                  <p className="text-xs uppercase tracking-wider text-text-tertiary">Active days, 7d</p>
                  <p className="mt-1 text-2xl font-semibold text-text-primary">
                    {retention.active_days_7d}
                    <span className="text-sm font-medium text-text-tertiary">/7</span>
                  </p>
                </div>
                <div className="rounded-xl border border-card-border bg-card-hover/40 p-3">
                  <p className="text-xs uppercase tracking-wider text-text-tertiary">Active days, 30d</p>
                  <p className="mt-1 text-2xl font-semibold text-text-primary">
                    {retention.active_days_30d}
                    <span className="text-sm font-medium text-text-tertiary">/30</span>
                  </p>
                </div>
              </div>

              <MetricGauge
                label="7-day habit rate"
                value={retention.active_days_7d}
                max={7}
                caption={`${retentionSevenDayPct}%`}
                toneClass="bg-teal"
              />
              <MetricGauge
                label="30-day habit rate"
                value={retention.active_days_30d}
                max={30}
                caption={`${retentionThirtyDayPct}%`}
                toneClass="bg-primary"
              />

              <div className="flex flex-wrap gap-3 text-sm text-text-secondary">
                <span className="rounded-full border border-card-border px-3 py-1.5">Events in 30d: {retention.events_30d}</span>
                <span className="rounded-full border border-card-border px-3 py-1.5">Last active: {retentionFreshness}</span>
              </div>
            </div>
          ) : (
            <p className="text-sm text-text-secondary">No retention data yet.</p>
          )}
        </Card>

        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">Funnel snapshot</h2>
          {pageLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-2.5 w-full" />
              <Skeleton className="h-4 w-48" />
              <Skeleton className="h-2.5 w-full" />
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-2.5 w-full" />
            </div>
          ) : (
            <div className="space-y-4">
              <MetricGauge
                label="Jobs discovered → applications"
                value={summary?.total_applications ?? 0}
                max={Math.max(summary?.total_jobs ?? 0, 1)}
                caption={`${jobsToApplyPct}%`}
                toneClass="bg-teal"
              />
              <MetricGauge
                label="Applications → interview stage"
                value={interviewPipelineCount}
                max={Math.max(summary?.total_applications ?? 0, 1)}
                caption={`${applyToInterviewPct}%`}
                toneClass="bg-warning"
              />
              <MetricGauge
                label="Applications → offers"
                value={offerCount}
                max={Math.max(summary?.total_applications ?? 0, 1)}
                caption={`${applyToOfferPct}%`}
                toneClass="bg-success"
              />

              <div className="grid grid-cols-3 gap-3 text-sm">
                <div className="rounded-xl border border-card-border bg-card-hover/40 p-3">
                  <p className="text-xs uppercase tracking-wider text-text-tertiary">Applied</p>
                  <p className="mt-1 text-xl font-semibold text-text-primary">{appliedCount}</p>
                </div>
                <div className="rounded-xl border border-card-border bg-card-hover/40 p-3">
                  <p className="text-xs uppercase tracking-wider text-text-tertiary">Interview stage</p>
                  <p className="mt-1 text-xl font-semibold text-text-primary">{interviewPipelineCount}</p>
                </div>
                <div className="rounded-xl border border-card-border bg-card-hover/40 p-3">
                  <p className="text-xs uppercase tracking-wider text-text-tertiary">Offers</p>
                  <p className="mt-1 text-xl font-semibold text-text-primary">{offerCount}</p>
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary mb-4">Engagement loop</h2>
        {pageLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-4 w-52" />
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
              {[...Array(7)].map((_, i) => (
                <Skeleton key={i} className="h-16 rounded-xl" />
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-3 text-sm text-text-secondary">
              <span className="rounded-full border border-card-border px-3 py-1.5">
                Last event: {summary?.gamification?.last_event_at ? timeAgo(summary.gamification.last_event_at) : 'No activity yet'}
              </span>
              <span className="rounded-full border border-card-border px-3 py-1.5">
                7d active days: {summary?.retention?.active_days_7d ?? 0}/7
              </span>
              <span className="rounded-full border border-card-border px-3 py-1.5">
                30d active days: {summary?.retention?.active_days_30d ?? 0}/30
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-8">
              <LoopMetric label="App opens" value={summary?.gamification.app_open_count ?? 0} />
              <LoopMetric label="Briefings" value={summary?.gamification.briefing_view_count ?? 0} />
              <LoopMetric label="Next actions" value={summary?.gamification.next_best_action_click_count ?? 0} />
              <LoopMetric label="Scans" value={summary?.gamification.scan_completed_count ?? 0} />
              <LoopMetric label="Goal completes" value={summary?.gamification.daily_goal_complete_count ?? 0} />
              <LoopMetric label="Streak milestones" value={summary?.gamification.streak_milestone_count ?? 0} />
              <LoopMetric label="Level ups" value={summary?.gamification.level_up_count ?? 0} />
              <LoopMetric label="XP awards" value={summary?.gamification.xp_award_count ?? 0} />
            </div>
          </div>
        )}
      </Card>

      {/* Jobs over time */}
      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary mb-4">{t('jobsOverTime')}</h2>
        {pageLoading ? (
          <Skeleton className="h-48 w-full rounded-lg" />
        ) : (
          <JobsOverTimeChart data={summary?.jobs_over_time ?? []} />
        )}
      </Card>

      {/* Application funnel */}
      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary mb-4">{t('applicationFunnel')}</h2>
        {pageLoading ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 flex-1" />
                <Skeleton className="h-3 w-8" />
              </div>
            ))}
          </div>
        ) : !summary || !summary.applications_by_status || Object.keys(summary.applications_by_status).length === 0 ? (
          <p className="text-sm text-text-secondary">
            {t('funnelEmpty')}
          </p>
        ) : (
          <div className="space-y-3">
            {FUNNEL_STAGES.map((stage) => (
              <FunnelBar
                key={stage}
                stage={stage}
                count={summary.applications_by_status[stage] ?? 0}
                max={funnelMax}
              />
            ))}
          </div>
        )}
      </Card>

      {/* Score distribution */}
      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary mb-4">{t('scoreDistribution')}</h2>
        {pageLoading ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-2 flex-1" />
                <Skeleton className="h-3 w-8" />
              </div>
            ))}
          </div>
        ) : !summary?.score_distribution?.length ? (
          <p className="text-sm text-text-secondary">
            {t('scoreEmpty')}
          </p>
        ) : (
          <div className="space-y-2.5">
            {summary.score_distribution.map((d) => (
              <ScoreBar key={d.range} range={d.range} count={d.count} max={scoreMax} />
            ))}
          </div>
        )}
      </Card>

      {/* Application Velocity + Time-to-Response — side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">{t('weeklyVelocity')}</h2>
          {pageLoading ? (
            <Skeleton className="h-36 w-full rounded-lg" />
          ) : !summary?.application_velocity?.length ? (
            <p className="text-sm text-text-secondary">
              {t('velocityEmpty')}
            </p>
          ) : (() => {
            const vel = summary.application_velocity;
            const maxV = Math.max(...vel.map((v) => v.count), 1);
            const barW = Math.max(Math.floor(100 / vel.length) - 2, 4);
            return (
              <div>
                <div className="flex items-end gap-1 h-28">
                  {vel.map((v) => {
                    const pct = (v.count / maxV) * 100;
                    return (
                      <div key={v.week} className="flex-1 flex flex-col items-center justify-end h-full">
                        <span className="text-xs text-text-tertiary mb-1">{v.count}</span>
                        <div
                          className="w-full rounded-t bg-primary transition-all duration-500"
                          style={{ height: `${Math.max(pct, 4)}%`, maxWidth: `${barW}px`, minWidth: '8px' }}
                        />
                      </div>
                    );
                  })}
                </div>
                <div className="flex gap-1 mt-1.5">
                  {vel.map((v) => (
                    <div key={v.week} className="flex-1 text-center">
                      <span className="text-xs text-text-tertiary">
                        {new Date(v.week).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </Card>

        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">{t('timeToResponse')}</h2>
          {pageLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-8 w-48" />
            </div>
          ) : !summary?.time_to_response?.avg_days ? (
            <p className="text-sm text-text-secondary">
              {t('responseEmpty')}
            </p>
          ) : (
            <div className="space-y-5">
              <div className="text-center">
                <p className="text-4xl font-semibold text-primary">{summary.time_to_response.avg_days}</p>
                <p className="text-sm text-text-tertiary mt-1">{t('avgDaysResponse')}</p>
              </div>
              <div className="flex justify-center gap-8">
                <div className="text-center">
                  <p className="text-lg font-medium text-success">{summary.time_to_response.min_days != null ? Math.round(summary.time_to_response.min_days * 10) / 10 : '–'}</p>
                  <p className="text-xs text-text-tertiary">{t('fastest')}</p>
                </div>
                <div className="text-center">
                  <p className="text-lg font-medium text-warning">{summary.time_to_response.max_days != null ? Math.round(summary.time_to_response.max_days * 10) / 10 : '–'}</p>
                  <p className="text-xs text-text-tertiary">{t('slowest')}</p>
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>

      {/* Jobs by Source + Response by Size — side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">{t('jobsByPlatform')}</h2>
          {pageLoading ? (
            <Skeleton className="h-36 w-full rounded-lg" />
          ) : (
            <JobsBySourceChart data={summary?.jobs_by_source ?? []} />
          )}
        </Card>

        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">{t('responseBySizeTitle')}</h2>
          {pageLoading ? (
            <div className="space-y-3">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="flex items-center gap-3">
                  <Skeleton className="h-3 w-24" />
                  <Skeleton className="h-2.5 flex-1" />
                  <Skeleton className="h-3 w-16" />
                </div>
              ))}
            </div>
          ) : !summary?.response_by_size?.length ? (
            <p className="text-sm text-text-secondary">
              {t('responseBySizeEmpty')}
            </p>
          ) : (
            <div className="space-y-3">
              {summary.response_by_size.map((d) => (
                <ResponseBySizeBar key={d.size ?? 'unknown'} size={d.size ?? 'Unknown'} total={d.total} responded={d.responded} />
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Application Platforms (ATS) */}
      {!pageLoading && (summary?.jobs_by_ats?.length ?? 0) > 0 && (
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">{t('jobsByAts')}</h2>
          <JobsBySourceChart data={(summary?.jobs_by_ats ?? []).map(d => ({ source: d.ats_system, count: d.count }))} />
        </Card>
      )}

      {/* Recent Activity Timeline */}
      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary mb-4">{t('recentActivity')}</h2>
        {pageLoading ? (
          <div className="space-y-4">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="flex items-start gap-3">
                <Skeleton className="w-2 h-2 rounded-full mt-1.5" />
                <div className="flex-1 space-y-1">
                  <Skeleton className="h-4 w-48" />
                  <Skeleton className="h-3 w-32" />
                </div>
              </div>
            ))}
          </div>
        ) : !summary?.recent_events?.length ? (
          <p className="text-sm text-text-secondary">
            {t('activityEmpty')}
          </p>
        ) : (
          <div className="relative">
            {/* Timeline line */}
            <div className="absolute left-[5px] top-2 bottom-2 w-px bg-card-border" />
            <div className="space-y-4">
              {summary.recent_events.slice(0, 15).map((event, i) => {
                const info = EVENT_ICONS[event.to_status] ?? { color: 'bg-text-tertiary', label: event.to_status };
                return (
                  <div key={i} className="flex items-start gap-3 relative">
                    <span className={`w-2.5 h-2.5 rounded-full mt-1.5 flex-shrink-0 ${info.color}`} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-text-primary">
                        <span className="font-medium">{event.title}</span>
                        <span className="text-text-tertiary"> at </span>
                        <span className="text-text-secondary">{event.company_name}</span>
                      </p>
                      <p className="text-xs text-text-tertiary mt-0.5">
                        Moved to <span className="capitalize font-medium" style={{ color: info.color === 'bg-text-tertiary' ? '#52525B' : undefined }}>{info.label}</span>
                        {event.event_date && <> · {timeAgo(event.event_date)}</>}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {/* Scan history */}
      <Card padding="lg">
        <h2 className="text-lg font-semibold text-text-primary mb-4">{t('recentScans')}</h2>
        {pageLoading ? (
          <div className="space-y-3">
            {[...Array(3)].map((_, i) => (
              <div key={i} className="flex items-center gap-3 py-2 border-b border-card-border">
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-4 w-12 ml-auto" />
              </div>
            ))}
          </div>
        ) : scans.length === 0 ? (
          <p className="text-sm text-text-secondary">{t('noScans')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" aria-label="Scan history">
              <thead>
                <tr className="text-left border-b border-card-border">
                  <th className="pb-2 text-xs text-text-tertiary font-medium uppercase tracking-wider">{t('time')}</th>
                  <th className="pb-2 text-xs text-text-tertiary font-medium uppercase tracking-wider">{t('source')}</th>
                  <th className="pb-2 text-xs text-text-tertiary font-medium uppercase tracking-wider">{t('found')}</th>
                  <th className="pb-2 text-xs text-text-tertiary font-medium uppercase tracking-wider">{t('newLabel')}</th>
                  <th className="pb-2 text-xs text-text-tertiary font-medium uppercase tracking-wider">Seen before</th>
                  <th className="pb-2 text-xs text-text-tertiary font-medium uppercase tracking-wider">{t('duration')}</th>
                  <th className="pb-2 text-xs text-text-tertiary font-medium uppercase tracking-wider">{t('status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-card-border">
                {scans.slice(0, 20).map((scan) => {
                  const sourceRows = getScanSourceRows(scan);

                  return (
                    <tr key={scan.id} className="hover:bg-card-hover transition-colors">
                      <td className="py-2 text-xs text-text-secondary">{timeAgo(scan.scanned_at)}</td>
                      <td className="py-2 text-xs text-text-secondary">
                        <div className="capitalize">{scan.source ?? 'all'}</div>
                        {scan.search_query && (
                          <div className="mt-1 max-w-[24rem] text-[11px] leading-4 text-text-tertiary">
                            {formatScanQueryPlan(scan.search_query)}
                          </div>
                        )}
                        {sourceRows.length > 0 && (
                          <div className="mt-2 flex max-w-[28rem] flex-wrap gap-1.5">
                            {sourceRows.map((source) => (
                              <span
                                key={source.board}
                                className="rounded-full border border-card-border bg-card-hover px-2 py-0.5 text-xs leading-4 text-text-tertiary"
                                title={`${source.found} found, ${source.newCount} new, ${source.seenBefore} seen before`}
                              >
                                <span className="capitalize">{source.board.replace(/[_-]/g, ' ')}</span>: {source.found}/
                                +{source.newCount}/{source.seenBefore}
                                {source.status ? ` ${source.status}` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2 text-xs text-text-primary font-medium">{scan.jobs_found}</td>
                      <td className="py-2 text-xs text-success font-medium">+{scan.jobs_new}</td>
                      <td className="py-2 text-xs text-text-secondary font-medium">{getScanSeenBefore(scan)}</td>
                      <td className="py-2 text-xs text-text-secondary">
                        {scan.duration_seconds != null ? `${scan.duration_seconds}s` : '\u2013'}
                      </td>
                      <td className="py-2">
                        <span
                          className={`text-xs font-medium px-1.5 py-0.5 rounded capitalize ${
                            scan.status === 'success'
                              ? 'text-success bg-success-muted'
                              : scan.status === 'failed'
                              ? 'text-danger bg-danger-muted'
                              : 'text-text-secondary bg-card-hover'
                          }`}
                        >
                          {scan.status ?? 'unknown'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
