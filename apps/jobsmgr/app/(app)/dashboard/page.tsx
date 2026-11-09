'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { StatTile } from '@/components/ui/StatTile';
import { SectionHeading } from '@/components/ui/SectionHeading';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { getAnalyticsSummary, getJobs, getApplications, getReminders, triggerScan, getProfile, getScanHistory, getReferralStats, provisionFromInvite, claimReferral, resetOnboarding, getConnectionInsights, trackAnalyticsEvent, type AnalyticsSummary, type ReferralStats } from '@/lib/api';
import type { JobListing, Application, Reminder, UserProfile, ScanLog, ConnectionInsights } from '@/lib/types';
import { formatScore, timeAgo } from '@/lib/utils';
import { useToast } from '@/components/ui/Toast';
import { OnboardingFlow } from '@/components/OnboardingFlow';
import { ProfileBoostNudge } from '@/components/ProfileBoostNudge';
import { OperationsBriefing } from '@/components/dashboard/OperationsBriefing';
import { DiscoveryFunnel } from '@/components/dashboard/DiscoveryFunnel';
import { ScanRadar } from '@/components/dashboard/ScanRadar';
import { AgentFleetStatus } from '@/components/dashboard/AgentFleetStatus';
import { readScanActivity, SCAN_ACTIVITY_KEY } from '@/lib/scan-activity';
import { usePostLoginCheckout } from '@/hooks/usePostLoginCheckout';
import { buildDashboardActionItems, type DashboardActionItem } from './action-center';
import { HermesReviewPanel } from '@/components/HermesReviewPanel';

// ─── Referral Card ────────────────────────────────────────────────────────────

function ReferralCard({ stats }: { stats: ReferralStats | null }) {
  const [copied, setCopied] = useState(false);

  if (!stats?.code) return null;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(stats.url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShare = () => {
    if (navigator.share) {
      navigator.share({
        title: 'JobsMgr — AI-powered job hunting',
        text: 'Try JobsMgr — it finds and scores job matches for you. Get 20% off your first month:',
        url: stats.url,
      }).catch(() => {});
    } else {
      handleCopy();
    }
  };

  const totalFriends = stats.signed_up + stats.rewarded;

  return (
    <Card padding="md">
      <p className="text-xs text-text-tertiary uppercase tracking-wider font-medium mb-3">
        Invite a friend
      </p>
      <div className="flex items-center gap-2 mb-3">
        <code className="flex-1 text-xs bg-surface-raised rounded px-2 py-1.5 text-text-secondary truncate">
          {stats.url}
        </code>
        <button
          onClick={handleCopy}
          className="text-xs px-2 py-1.5 rounded bg-primary-muted text-primary hover:bg-primary hover:text-white transition-colors flex-shrink-0"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
        <button
          onClick={handleShare}
          className="text-xs px-2 py-1.5 rounded bg-surface-raised text-text-secondary hover:text-text-primary transition-colors flex-shrink-0"
        >
          Share
        </button>
      </div>
      <p className="text-xs text-text-secondary">
        {totalFriends > 0 ? (
          <>
            <span className="font-medium text-text-primary">{totalFriends}</span> friend{totalFriends !== 1 ? 's' : ''} joined
          </>
        ) : (
          'Share your link — friends get 20% off their first month'
        )}
        {stats.credits_earned_usd > 0 && (
          <> · <span className="font-medium text-success">${stats.credits_earned_usd} in credits earned</span></>
        )}
      </p>
    </Card>
  );
}

// ─── Mini Job Card ────────────────────────────────────────────────────────────

function MiniJobCard({ job }: { job: JobListing }) {
  const score = formatScore(job.match_score);
  const tj = useTranslations('jobs');
  const isEliteMatch = job.match_score >= 95;
  return (
    <Link href={`/jobs?selected=${job.id}`} className="block">
      <Card
        hover
        padding="md"
        className={`group relative overflow-hidden border-border/80 bg-surface/90 ${isEliteMatch ? 'border-primary/30 shadow-[0_0_0_1px_var(--accent-muted),0_0_28px_var(--accent-muted)]' : ''}`}
      >
        {isEliteMatch && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top_right,var(--accent-muted),transparent_34%)]"
          />
        )}
        <div className="flex items-start gap-3">
          <Badge colorClass={score.colorClass} bgClass={score.bgClass} borderClass={score.borderClass} className="relative z-10 mt-0.5">
            {job.match_score}
          </Badge>
          <div className="relative z-10 min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary truncate group-hover:text-primary transition-colors">{job.title}</p>
                <p className="mt-1 text-xs text-text-secondary truncate">
                  {job.company_name ?? 'Unknown'}{job.location ? ` · ${job.location}` : ''}
                </p>
              </div>
              <svg className="mt-0.5 h-4 w-4 text-text-tertiary group-hover:text-primary transition-colors" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <div className="mt-3 flex items-center gap-2 text-xs text-text-tertiary">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-raised px-2 py-1">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                {job.posted_at
                  ? `${tj('posted')} ${timeAgo(job.posted_at)}`
                  : `${tj('discovered')} ${timeAgo(job.discovered_at)}`}
              </span>
            </div>
          </div>
        </div>
      </Card>
    </Link>
  );
}

function formatStatusLabel(status: string) {
  return status
    .replace(/[_-]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function PipelineOverview({ summary, loading }: { summary: AnalyticsSummary; loading: boolean }) {
  const statuses = [
    { key: 'applied', label: 'Applied', color: 'from-primary to-primary-hover shadow-primary/20' },
    { key: 'screening', label: 'Screening', color: 'from-cyan-500 to-blue-500 shadow-cyan-500/20' },
    { key: 'interviewing', label: 'Interviewing', color: 'from-warning to-amber-500 shadow-warning/20' },
    { key: 'offered', label: 'Offer', color: 'from-success to-emerald-500 shadow-success/20' },
    { key: 'rejected', label: 'Rejected', color: 'from-danger to-rose-600 shadow-danger/20' },
  ];

  const data = statuses.map((s) => ({
    ...s,
    count: summary.applications_by_status[s.key] || 0,
  }));

  const maxCount = Math.max(...data.map((d) => d.count), 1);

  return (
    <Card padding="lg">
      <SectionHeading
        title="Pipeline Funnel"
        action={<Link href="/pipeline" className="text-sm font-medium text-primary transition-colors hover:text-primary-hover">Manage pipeline</Link>}
      />
      <div className="mt-6 space-y-5">
        {loading ? (
          <div className="space-y-4">
            {[...Array(5)].map((_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : (
          data.map((item) => (
            <div key={item.key} className="group flex items-center gap-4">
              <div className="w-24 shrink-0 text-xs font-bold uppercase tracking-widest text-text-tertiary">
                {item.label}
              </div>
              <div className="relative flex-1 h-8 rounded-xl bg-surface-raised/20 border border-border/30 overflow-hidden">
                <div
                  className={`h-full transition-all duration-1000 ease-out-expo bg-gradient-to-r ${item.color} opacity-85 group-hover:opacity-100 shadow-[0_0_12px_rgba(0,0,0,0.05)]`}
                  style={{ width: `${(item.count / maxCount) * 100}%` }}
                />
                <div className="absolute inset-y-0 right-3 flex items-center">
                  <span className="text-sm font-bold text-text-primary tabular-nums">{item.count}</span>
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </Card>
  );
}

function RecentActivity({ summary, loading }: { summary: AnalyticsSummary; loading: boolean }) {
  const events = summary.recent_events || [];

  return (
    <Card padding="lg" className="h-full">
      <SectionHeading title="Recent Activity" />
      <div className="mt-4 space-y-6">
        {loading ? (
          <div className="space-y-4">
            {[...Array(3)].map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : events.length > 0 ? (
          events.slice(0, 5).map((event, i) => (
            <div key={i} className="relative pl-6 pb-6 last:pb-0">
              {i < events.length - 1 && (
                <div className="absolute left-[3px] top-2 bottom-0 w-[1px] bg-border/50" />
              )}
              <div className="absolute left-0 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" />
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-text-primary truncate">{event.company_name}</p>
                  <span className="text-xs text-text-tertiary whitespace-nowrap">{timeAgo(event.event_date)}</span>
                </div>
                <p className="text-[11px] text-text-secondary line-clamp-1">
                  {event.title} <span className="text-text-tertiary mx-1">→</span> 
                  <span className="font-semibold text-primary">{formatStatusLabel(event.to_status)}</span>
                </p>
              </div>
            </div>
          ))
        ) : (
          <div className="text-center py-6">
            <p className="text-xs text-text-tertiary italic">No recent pipeline updates.</p>
          </div>
        )}
      </div>
    </Card>
  );
}

function formatScanBoardName(board: string) {
  return board
    .replace(/[_-]/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

function formatScanQueryPlan(searchQuery?: Record<string, unknown>): string {
  if (!searchQuery) return '';

  const roles = asStringArray(searchQuery.roles);
  const roleVariants = asStringArray(searchQuery.role_variants);
  const locations = asStringArray(searchQuery.locations);
  const locationVariants = asStringArray(searchQuery.location_variants);
  const freshness = searchQuery.freshness && typeof searchQuery.freshness === 'object'
    ? searchQuery.freshness as Record<string, unknown>
    : null;

  const parts: string[] = [];
  if (typeof searchQuery.query_count === 'number' && searchQuery.query_count > 0) {
    parts.push(`${searchQuery.query_count} search${searchQuery.query_count === 1 ? '' : 'es'}`);
  } else if (roleVariants.length > 0 && locationVariants.length > 0) {
    parts.push(`${roleVariants.length * locationVariants.length} search${roleVariants.length * locationVariants.length === 1 ? '' : 'es'}`);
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

  const strategy = typeof searchQuery.strategy === 'string' ? searchQuery.strategy : '';
  if (strategy === 'theirstack_primary_plus_linkedin_public') {
    parts.push('TheirStack primary, LinkedIn fallback');
  } else if (strategy) {
    parts.push(formatScanBoardName(strategy));
  }

  return parts.join(' · ');
}

function formatScanBreakdown(
  breakdown?: Record<string, { raw?: number; new?: number; status?: string; query_count?: number; freshness_days?: number; strategy?: string }>,
): string {
  if (!breakdown) return '';
  return Object.entries(breakdown)
    .map(([board, result]) => {
      const label = formatScanBoardName(board);
      const raw = result.raw ?? 0;
      const fresh = result.new ?? 0;
      const status = result.status === 'quota_exceeded'
        ? ' (credits exhausted)'
        : result.status
          ? ` (${result.status})`
          : '';
      const diagnostics: string[] = [];
      if (typeof result.query_count === 'number' && result.query_count > 0) {
        diagnostics.push(`${result.query_count} searches`);
      }
      if (typeof result.freshness_days === 'number' && result.freshness_days > 0) {
        diagnostics.push(`${result.freshness_days}d freshness`);
      }
      if (result.strategy) {
        diagnostics.push(result.strategy === 'theirstack_primary_plus_linkedin_public'
          ? 'TheirStack primary'
          : formatScanBoardName(result.strategy));
      }
      const diagnosticText = diagnostics.length > 0 ? ` · ${diagnostics.join(', ')}` : '';
      return `${label}: ${raw} found, ${fresh} new${status}${diagnosticText}`;
    })
    .join(' · ');
}

function ActionCenterCompact({
  items,
  loading,
  onScan,
}: {
  items: DashboardActionItem[];
  loading: boolean;
  onScan: () => void;
}) {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-widest text-text-tertiary">Priority Actions</h3>
      </div>
      <div className="grid gap-3">
        {loading ? (
          [...Array(2)].map((_, i) => (
            <div key={i} className="rounded-xl border border-border/50 bg-background/40 p-3">
              <Skeleton className="h-4 w-32 mb-2" />
              <Skeleton className="h-3 w-48" />
            </div>
          ))
        ) : items.length > 0 ? (
          items.map((item) => (
            <div key={`${item.title}-${item.detail}`} className="rounded-xl border border-border/50 bg-background/50 p-4 transition-all hover:border-primary/30">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-text-primary">{item.title}</p>
                  <p className="mt-1 text-xs text-text-secondary leading-normal">{item.detail}</p>
                  <div className="mt-3">
                    {item.href ? (
                      <Link
                        href={item.href}
                        className={`inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider transition-all ${
                          item.tone === 'primary' ? 'text-primary' : 'text-text-primary'
                        }`}
                      >
                        {item.cta}
                        <svg className="h-3 w-3" viewBox="0 0 16 16" fill="none">
                          <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </Link>
                    ) : (
                      <button
                        onClick={onScan}
                        className="text-xs font-bold uppercase tracking-wider text-primary"
                      >
                        {item.cta}
                      </button>
                    )}
                  </div>
                </div>
                <span
                  className={`mt-1 h-2 w-2 flex-shrink-0 rounded-full ${
                    item.tone === 'primary' ? 'bg-primary' : item.tone === 'success' ? 'bg-success' : 'bg-warning'
                  }`}
                />
              </div>
            </div>
          ))
        ) : (
          <div className="rounded-xl border border-dashed border-border/50 bg-background/30 p-4">
            <p className="text-xs text-text-tertiary">All urgent tasks completed. Maintain your momentum with daily habits.</p>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

// "Recent Discoveries" orders by discovered_at, so without a relevance floor the
// freshest scrape headlines the dashboard regardless of fit — surfacing jobs the
// scorer already flagged as poor matches. Floor on match_score so the card shows
// the newest *relevant* discoveries. Tunable knob: lower if the card runs sparse.
const RECENT_DISCOVERY_MIN_SCORE = 50;

export default function DashboardPage() {
  usePostLoginCheckout();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isLoading: authLoading } = useRequireAuth();
  const { toast } = useToast();
  const t = useTranslations('dashboard');
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [recentJobs, setRecentJobs] = useState<JobListing[]>([]);
  const [topMatches, setTopMatches] = useState<JobListing[]>([]);
  const [overdueApps, setOverdueApps] = useState<Application[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanMsg, setScanMsg] = useState('');
  const [scanStage, setScanStage] = useState<string>('idle');
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [lastScan, setLastScan] = useState<ScanLog | null>(null);
  const [scanHistory, setScanHistory] = useState<ScanLog[]>([]);
  const [boardOverride, setBoardOverride] = useState<string[] | null>(null);
  const [sessionScanActive, setSessionScanActive] = useState(false);
  const [referralStats, setReferralStats] = useState<ReferralStats | null>(null);
  const [connectionInsights, setConnectionInsights] = useState<ConnectionInsights | null>(null);
  const [forceOnboarding, setForceOnboarding] = useState(false);
  const [redirectingToAdmin, setRedirectingToAdmin] = useState(false);
  const [greeting, setGreeting] = useState('Welcome');
  const [dismissedNudge, setDismissedNudge] = useState(false);
  const appOpenTracked = useRef(false);

  useEffect(() => {
    const hr = new Date().getHours();
    if (hr >= 5 && hr < 12) {
      setGreeting('Good morning');
    } else if (hr >= 12 && hr < 17) {
      setGreeting('Good afternoon');
    } else {
      setGreeting('Good evening');
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const forced = localStorage.getItem('ljs_force_onboarding') === '1' || searchParams.get('wizard') === '1';
    setForceOnboarding(forced);
  }, [searchParams]);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    let scanHistoryTimer: ReturnType<typeof setInterval> | null = null;
    let activityTimer: ReturnType<typeof setInterval> | null = null;

    const refreshScanHistory = () => {
      getScanHistory()
        .then((data) => {
          if (cancelled) return;
          setScanHistory(data);
          setLastScan(data[0] ?? null);
        })
        .catch(() => {});
    };

    const refreshScanActivity = () => {
      if (cancelled || typeof window === 'undefined') return;
      setSessionScanActive(readScanActivity()?.status === 'running');
    };

    // Fire all calls independently — render each as it resolves
    getAnalyticsSummary()
      .then((data) => { if (!cancelled) setSummary(data); })
      .catch(() => {});

    getJobs({ sort_by: 'discovered_at', sort_order: 'desc', page: 1, page_size: 5, min_score: RECENT_DISCOVERY_MIN_SCORE })
      .then((data) => { if (!cancelled) { setRecentJobs(data.data); setDataLoading(false); } })
      .catch(() => { if (!cancelled) setDataLoading(false); });

    getJobs({ sort_by: 'match_score', sort_order: 'desc', page: 1, page_size: 3 })
      .then((data) => { if (!cancelled) setTopMatches(data.data); })
      .catch(() => {});

    getApplications()
      .then((data) => {
        if (cancelled) return;
        const now = new Date();
        const overdue = data.filter(
          (a) => a.next_action_date && new Date(a.next_action_date) < now && !['rejected', 'withdrawn', 'offer_accepted'].includes(a.status)
        );
        overdue.sort((a, b) => new Date(a.next_action_date!).getTime() - new Date(b.next_action_date!).getTime());
        setOverdueApps(overdue);
      })
      .catch(() => {});

    getReminders()
      .then((data) => { if (!cancelled) setReminders(data); })
      .catch(() => {});

    getProfile()
      .then((data) => {
        if (cancelled) return;
        setProfile(data);
        if (data.role === 'admin') setRedirectingToAdmin(true);
      })
      .catch(() => {});

    refreshScanHistory();
    scanHistoryTimer = setInterval(refreshScanHistory, 1500);
    refreshScanActivity();
    activityTimer = setInterval(refreshScanActivity, 500);

    getReferralStats()
      .then((data) => { if (!cancelled) setReferralStats(data); })
      .catch(() => {});

    getConnectionInsights()
      .then((data) => { if (!cancelled) setConnectionInsights(data); })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (scanHistoryTimer) clearInterval(scanHistoryTimer);
      if (activityTimer) clearInterval(activityTimer);
    };
  }, [authLoading]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const refresh = () => {
      setSessionScanActive(readScanActivity()?.status === 'running');
    };

    refresh();

    const onStorage = (event: StorageEvent) => {
      if (event.key === SCAN_ACTIVITY_KEY || event.key === null) {
        refresh();
      }
    };

    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useEffect(() => {
    if (authLoading || !profile || appOpenTracked.current) return;
    appOpenTracked.current = true;
    void trackAnalyticsEvent({
      event_type: 'engagement.app_open',
      source: 'dashboard',
      metadata: { path: '/dashboard' },
    });
  }, [authLoading, profile]);

  useEffect(() => {
    if (!redirectingToAdmin) return;
    router.replace('/admin');
  }, [redirectingToAdmin, router]);

  // Redeem invite token if present (first login after invite)
  useEffect(() => {
    if (authLoading) return;
    const token = sessionStorage.getItem('invite_token');
    if (!token) return;
    provisionFromInvite(token)
      .catch(() => {}) // silent — user can still use the app
      .finally(() => sessionStorage.removeItem('invite_token'));
  }, [authLoading]);

  // Claim referral if user followed a referral link (silent fallback for existing/bypassed users)
  useEffect(() => {
    if (authLoading) return;
    const refCode = localStorage.getItem('referral_code');
    if (!refCode) return;
    claimReferral(refCode)
      .then(() => localStorage.removeItem('referral_code'))
      .catch(() => localStorage.removeItem('referral_code')); // remove even on fail so we don't spam
  }, [authLoading]);

  const profileBoards = profile?.enabled_boards ?? ['theirstack'];

  const handleScan = useCallback(async () => {
    setScanLoading(true);
    setScanMsg('');
    setScanStage('processing');
    try {
      const res = await triggerScan((step, status) => {
        if (status === 'running') {
          setScanMsg(step + '...');
          setScanStage(step ? `processing-${step.toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : 'processing');
        }
      }, boardOverride);
      setScanMsg(res.message || t('scanComplete'));
      setScanStage('done');
      setTimeout(() => setScanStage('idle'), 3000);
      toast(t('scanComplete'), 'success');
      void trackAnalyticsEvent({
        event_type: 'engagement.scan_completed',
        source: 'dashboard',
        metadata: {
          path: '/dashboard',
          board_override: boardOverride,
          scan_stage: 'done',
        },
      });
      getScanHistory().then((data) => { setScanHistory(data); setLastScan(data[0] ?? null); }).catch(() => {});
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : t('failedScan');
      setScanMsg(msg);
      toast(msg, 'error');
    } finally {
      setScanLoading(false);
      setBoardOverride(null);
    }
  }, [boardOverride, t, toast]);

  async function handleRestartOnboarding() {
    if (typeof window !== 'undefined') {
      localStorage.setItem('ljs_force_onboarding', '1');
    }
    setForceOnboarding(true);
    router.replace('/dashboard?wizard=1');
    try {
      await resetOnboarding();
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to reset onboarding.';
      toast(msg, 'error');
    }
  }

  const loading = authLoading || dataLoading;

  const isNewUser =
    !loading &&
    profile != null &&
    (forceOnboarding || !profile.onboarding_completed);

  const responseRate = summary?.response_rate != null
    ? `${Math.round(summary.response_rate * 100)}%`
    : '\u2013';

  const effectiveScanStage =
    scanLoading || (scanStage !== 'idle' && scanStage !== 'done')
      ? scanStage
      : sessionScanActive
        ? 'processing-scoring-jobs'
      : lastScan?.status === 'running'
        ? 'processing-scoring-jobs'
        : scanStage;

  // A scan is "live" when we triggered it here (scanLoading) OR when an
  // agent / another session is running one (surfaced via scan-activity storage
  // or a still-running lastScan). The radar animates in all of these cases.
  const scanIsLive =
    scanLoading || sessionScanActive || lastScan?.status === 'running';

  const actionItems = useMemo(
    () => buildDashboardActionItems({
      profile,
      overdueApplications: overdueApps,
      reminders,
      topMatches,
      connectionInsights,
    }),
    [connectionInsights, overdueApps, profile, reminders, topMatches],
  );

  if (isNewUser) {
    return (
      <div className="p-6 max-w-dashboard mx-auto">
        <OnboardingFlow
          profile={profile!}
          onComplete={() => {
            if (typeof window !== 'undefined') {
              localStorage.removeItem('ljs_force_onboarding');
            }
            setForceOnboarding(false);
            router.replace('/dashboard');
            // Refresh dashboard data after onboarding
            setProfile((p) => p ? { ...p, onboarding_completed: true } : p);
            getAnalyticsSummary().then(setSummary).catch(() => {});
            getJobs({ sort_by: 'discovered_at', sort_order: 'desc', page: 1, page_size: 5, min_score: RECENT_DISCOVERY_MIN_SCORE })
              .then((data) => { setRecentJobs(data.data); setDataLoading(false); })
              .catch(() => { setDataLoading(false); });
            getProfile().then(setProfile).catch(() => {});
            getScanHistory().then((data) => { if (data.length > 0) setLastScan(data[0]); }).catch(() => {});
          }}
        />
      </div>
    );
  }

  if (redirectingToAdmin) {
    return (
      <div className="p-6 max-w-dashboard mx-auto">
        <div className="text-sm text-text-tertiary">Redirecting to admin…</div>
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_top_left,var(--accent-muted),transparent_30%),radial-gradient(circle_at_top_right,rgba(6,182,212,0.08),transparent_28%),linear-gradient(to_bottom,rgba(255,255,255,0.03),transparent_20%)]" />
      <div className="p-6 max-w-[1240px] mx-auto space-y-6 animate-fade-in">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Main Habit & Progress Hub (Full Width Top) */}
          <div className="lg:col-span-12">
            <Card padding="none" className="relative overflow-hidden border-border/70 bg-surface/80 shadow-card">
              <div className="absolute inset-0 bg-[linear-gradient(135deg,var(--accent-muted),transparent_35%,rgba(6,182,212,0.06))]" />
              <div className="relative grid gap-8 p-6 md:p-10 lg:grid-cols-[1fr_1.2fr]">
                <div className="flex flex-col justify-between space-y-8">
                  <div className="space-y-6">
                    <div className="space-y-3">
                      <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-text-primary">
                        {greeting}{profile?.full_name && profile.full_name !== 'JobsMgr Admin' ? `, ${profile.full_name.split(' ')[0]}` : ''}.
                      </h1>
                      <p className="max-w-xl text-base leading-relaxed text-text-secondary">
                        {summary?.strong_matches
                          ? <>You have <span className="font-semibold text-text-primary">{summary.strong_matches}</span> strong match{summary.strong_matches === 1 ? '' : 'es'} waiting. Run a scan to surface fresh roles.</>
                          : 'Run a scan to surface fresh roles matched and scored against your profile.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <Button onClick={handleScan} loading={scanLoading} size="lg" className="shadow-sm">
                        {scanLoading ? 'Scanning…' : 'Scan for jobs'}
                      </Button>
                      <Link href="/jobs" className="inline-flex items-center gap-1.5 rounded-md px-4 py-3 text-sm font-semibold text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary">
                        Review matches
                        <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                          <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </Link>
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-sm text-text-secondary w-full">
                      {scanIsLive && (
                        <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-background/40 p-4 shadow-sm">
                          <ScanRadar
                            active
                            stageLabel={
                              scanMsg || (scanLoading ? undefined : 'Agent scanning live sources…')
                            }
                          />
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/45">
                            <div className="h-full w-full rounded-full bg-gradient-to-r from-primary/60 via-primary to-primary-hover/70 animate-pulse" />
                          </div>
                        </div>
                      )}
                      {!scanIsLive && scanMsg && (
                        <span className="rounded-full bg-primary/10 text-primary px-4 py-2 font-medium" role="status" aria-live="polite">
                          {scanMsg}
                        </span>
                      )}
                      {!scanIsLive && !scanMsg && lastScan && (
                        <div className="rounded-2xl bg-surface-raised/50 border border-border p-3">
                          <span className="inline-flex items-center gap-2 font-medium">
                            {lastScan.status === 'completed' ? (
                              <span className="h-2 w-2 rounded-full bg-success" />
                            ) : lastScan.error_log ? (
                              <span className="h-2 w-2 rounded-full bg-danger" />
                            ) : (
                              <span className="h-2 w-2 rounded-full bg-warning" />
                            )}
                            {t('lastScan')}: {timeAgo(lastScan.scanned_at)}
                            {lastScan.jobs_new > 0 && (
                              <Link href="/jobs" className="ml-1 text-primary hover:underline transition-all">
                                · {lastScan.jobs_new} new matches surfaced
                              </Link>
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  
                  {/* Integrated Next Moves in the left column */}
                  <div className="hidden lg:block">
                    <ActionCenterCompact items={actionItems} loading={loading} onScan={handleScan} />
                  </div>
                </div>

                <div className="h-full">
                  <OperationsBriefing profile={profile} onScan={handleScan} />
                </div>

                {/* Mobile Next Moves */}
                <div className="lg:hidden">
                  <ActionCenterCompact items={actionItems} loading={loading} onScan={handleScan} />
                </div>
              </div>
            </Card>
          </div>
        </div>

      <div className="animate-slide-up space-y-4" style={{ animationDelay: '40ms', animationFillMode: 'both' }}>
          {profile && (!profile.full_name || profile.full_name === 'JobsMgr Admin' || !profile.base_cv_markdown) && (
            <Card padding="md" className="border-primary/15 bg-primary/5">
              <Link href="/profile" className="flex items-center gap-4">
                <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <circle cx="10" cy="7" r="3.5" stroke="currentColor" strokeWidth="1.5" />
                    <path d="M3.5 17c0-3.59 2.91-6.5 6.5-6.5s6.5 2.91 6.5 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-text-primary">{t('completeProfile')}</p>
                  <p className="text-xs text-text-secondary">
                    {!profile.full_name || profile.full_name === 'JobsMgr Admin' ? t('addNameSkills') : t('uploadCv')}
                  </p>
                </div>
                <svg className="h-4 w-4 text-text-tertiary" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </Link>
            </Card>
          )}

          {profile && (
            <button
              type="button"
              onClick={handleRestartOnboarding}
              className="text-xs text-text-tertiary transition-colors hover:text-text-secondary"
            >
              Restart onboarding wizard
            </button>
          )}

          {profile && <ProfileBoostNudge profile={profile} />}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile
              label={t('strongMatches')}
              value={summary?.strong_matches ?? 0}
              caption={t('score70Plus')}
              loading={loading}
              variant="accent"
              icon={
                <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="M10 3l2.5 4.5h4l-3.25 3 1.25 4.5L10 12.5 5.5 15l1.25-4.5L3.5 7.5h4L10 3z"
                        stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                </svg>
              }
            />
            <StatTile
              label={t('jobsFound')}
              value={summary?.total_jobs ?? 0}
              caption={summary?.jobs_this_week !== undefined ? t('newThisWeek', { count: summary.jobs_this_week }) : (lastScan ? `${lastScan.jobs_new} new in last scan` : t('totalDiscovered'))}
              loading={loading}
            />
            <StatTile
              label={t('applications')}
              value={summary?.total_applications ?? 0}
              caption={t('activePipeline')}
              loading={loading}
              icon={
                <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <rect x="2" y="5" width="16" height="11" rx="2" stroke="currentColor" strokeWidth="1.5" />
                  <path d="M2 9h16" stroke="currentColor" strokeWidth="1.5" />
                  <rect x="5" y="12" width="3" height="1.5" rx="0.75" fill="currentColor" opacity="0.7" />
                </svg>
              }
            />
            <StatTile
              label={t('responseRate')}
              value={summary?.response_rate != null ? Math.round(summary.response_rate * 100) : 0}
              caption={summary?.response_rate != null ? t('applicationsResponded') : t('noData')}
              loading={loading}
              format={(n) => summary?.response_rate != null ? `${n}%` : '—'}
            />
          </div>
        </div>

        <div className="animate-slide-up space-y-4" style={{ animationDelay: '60ms', animationFillMode: 'both' }}>
          {profile && profile.enabled_boards && profile.enabled_boards.length <= 2 && !dismissedNudge && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 flex items-center justify-between gap-4">
              <div className="text-sm text-text-primary">
                <span className="font-medium">You&apos;re scanning {profile.enabled_boards.length} of 7 platforms.</span> Enable more in Settings to discover 3x more jobs.
              </div>
              <div className="flex items-center gap-3">
                <Link href="/settings" className="text-sm font-bold text-primary hover:underline whitespace-nowrap">
                  Go to Settings
                </Link>
                <button onClick={() => setDismissedNudge(true)} className="text-text-tertiary hover:text-text-secondary">
                  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" />
                  </svg>
                </button>
              </div>
            </div>
          )}
          <AgentFleetStatus scanStage={effectiveScanStage} />
        </div>

        <div className="animate-slide-up grid grid-cols-1 gap-6 lg:grid-cols-3" style={{ animationDelay: '80ms', animationFillMode: 'both' }}>
          {/* Left Column (Pipeline Funnel & Recent Discoveries) */}
          <div className="lg:col-span-2 space-y-6">
            {summary && <PipelineOverview summary={summary} loading={loading} />}
            <HermesReviewPanel />
            
            <Card padding="lg">
              <SectionHeading
                title={t('recentDiscoveries')}
                action={
                  <Link href="/jobs" className="text-sm font-medium text-primary transition-colors hover:text-primary-hover">
                    {t('viewAll')}
                  </Link>
                }
              />
              {loading ? (
                <div className="space-y-3">
                  {[...Array(4)].map((_, i) => (
                    <div key={i} className="rounded-2xl border border-border bg-surface p-4">
                      <div className="flex items-center gap-3">
                        <Skeleton className="h-10 w-16 rounded-full" />
                        <div className="flex-1 space-y-2">
                          <Skeleton className="h-4 w-3/4" />
                          <Skeleton className="h-3 w-1/2" />
                        </div>
                        <Skeleton className="h-4 w-4 rounded-full" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : recentJobs.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-background/40 px-6 py-10 text-center space-y-3">
                  <div className="mx-auto h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary">
                    <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                      <path d="M10 3l2.5 4.5h4l-3.25 3 1.25 4.5L10 12.5 5.5 15l1.25-4.5L3.5 7.5h4L10 3z"
                            stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                    </svg>
                  </div>
                  <p className="text-sm font-semibold text-text-primary">{t('noJobsYet')}</p>
                  <p className="text-xs text-text-secondary max-w-xs mx-auto">
                    Run a scan to discover jobs matched to your profile — typically takes under 30 seconds.
                  </p>
                  <button
                    onClick={handleScan}
                    className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-4 py-1.5 text-xs font-medium text-primary hover:bg-primary/20 transition-colors"
                  >
                    <svg className="h-3.5 w-3.5" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                      <path d="M7 2v5M7 7l-2.5-2.5M7 7l2.5-2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                    Scan now
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {recentJobs.map((job) => (
                    <MiniJobCard key={job.id} job={job} />
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Right Column (AI Discovery Funnel, Recent Activity, Referral Card) */}
          <div className="space-y-6">
            {summary && <DiscoveryFunnel summary={summary} scanHistory={scanHistory} />}
            {summary && <RecentActivity summary={summary} loading={loading} />}
            <ReferralCard stats={referralStats} />
          </div>
        </div>
      </div>
    </div>
  );
}

function LoopMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border bg-background/60 px-3 py-2.5">
      <p className="text-xs font-medium uppercase tracking-[0.18em] text-text-tertiary">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-text-primary">{value.toLocaleString()}</p>
    </div>
  );
}
