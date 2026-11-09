'use client';

import React, { useEffect, useState, useCallback, useRef, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRouter, useSearchParams } from 'next/navigation';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { JobCardSkeleton } from '@/components/ui/Skeleton';
import { JobCard, SOURCE_CONFIG } from '@/components/jobs/JobCard';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import {
  getJobs,
  getJob,
  getJobLocations,
  getJobConnections,
  generateComm,
  saveComm,
  logConnectionTouchpoint,
  updateJobStatus,
  createApplication,
  getMaterials,
  getReferralStats,
  getProfile,
  getJobResumeAnalysis,
  createResumeVersion,
  createMockInterview,
  getMockInterviewHistory,
  getScanHistory,
  triggerScan,
  type TriggerScanResult,
  type ScanBoardResult,
} from '@/lib/api';
import type {
  JobListing,
  JobFilters,
  Material,
  CommDocType,
  JobContact,
  ResumeAnalysisResult,
  MockInterviewQuestion,
  MockInterviewSession,
  UserProfile,
  ScanLog,
} from '@/lib/types';
import { cn, formatScore, formatSalary, timeAgo } from '@/lib/utils';
import { useToast } from '@/components/ui/Toast';
import { GenerateDocModal } from '@/components/GenerateDocModal';
import { ApplyAssistant } from '@/components/ApplyAssistant';
import { ReferralNudgeModal } from '@/components/ReferralNudgeModal';
import { FeedbackWidget } from '@/components/FeedbackWidget';

// ─── Filter Select ───────────────────────────────────────────────────────────

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex items-center gap-2">
      <label className="text-xs font-bold uppercase tracking-wider text-text-tertiary whitespace-nowrap">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="bg-surface border border-border rounded-full text-xs font-medium text-text-primary px-3 h-8 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all cursor-pointer shadow-sm"
        aria-label={label}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

// ─── Score Signal Bar ─────────────────────────────────────────────────────────

function SignalBar({
  label,
  value,
  displayValue,
  placeholder,
}: {
  label: string;
  value: number;
  displayValue?: string | number;
  placeholder?: boolean;
}) {
  const color =
    placeholder ? 'bg-border' : value >= 70 ? 'bg-success' : value >= 40 ? 'bg-warning' : 'bg-danger';
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs font-medium text-text-secondary w-32 flex-shrink-0 capitalize">
        {label.replace(/_/g, ' ')}
      </span>
      <div className="flex-1 bg-surface-raised rounded-full h-2 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-700 ease-out-expo ${color}`}
          style={{ width: placeholder ? '0%' : `${value}%` }}
        />
      </div>
      <span className={`text-xs font-bold w-10 text-right ${placeholder ? 'text-text-tertiary/70' : 'text-text-tertiary'}`}>
        {displayValue ?? value}
      </span>
    </div>
  );
}

function getScoreSignalMeta(
  key: string,
  value: number,
  job: JobListing,
  profile: UserProfile | null,
): { displayValue?: string | number; placeholder?: boolean } {
  const backendMeta = job.score_breakdown_meta?.[key as keyof NonNullable<JobListing['score_breakdown_meta']>];
  if (backendMeta?.placeholder) {
    return { displayValue: backendMeta.display_value ?? 'N/A', placeholder: true };
  }
  if (
    key === 'salary_fit' &&
    (job.salary_min == null && job.salary_max == null ||
      profile?.salary_min == null && profile?.salary_max == null)
  ) {
    return { displayValue: 'N/A', placeholder: true };
  }
  if (key === 'recency' && !job.posted_at) {
    return { displayValue: 'N/A', placeholder: true };
  }
  if (key === 'location_match' && !job.is_remote && !job.location) {
    return { displayValue: 'N/A', placeholder: true };
  }
  if (key === 'company_rating' && !job.company?.glassdoor_rating) {
    return { displayValue: 'N/A', placeholder: true };
  }
  if (key === 'seniority_match' && !job.seniority_level) {
    return { displayValue: 'N/A', placeholder: true };
  }
  return { displayValue: value };
}

function formatScanBoardName(board: string) {
  if (board === 'theirstack') return 'TheirStack';
  return board
    .replace(/[_-]/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function formatScanBoardStatus(status?: string) {
  if (!status) return 'unknown';
  if (status === 'quota_exceeded') return 'credits exhausted';
  return status;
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
    parts.push(formatScanBoardName(strategy));
  }

  return parts.join(' · ');
}

type BoardResultDiagnostics = {
  found?: number;
  bd_requests?: number;
  error?: string;
  query_count?: number;
  freshness_days?: number;
  strategy?: string;
  raw?: number;
  new?: number;
  seen_before?: number;
  status?: string;
};

function formatBoardResultDiagnostics(result: BoardResultDiagnostics) {
  const bits: string[] = [];
  if (typeof result.query_count === 'number' && result.query_count > 0) {
    bits.push(`${result.query_count} searches`);
  }
  if (typeof result.freshness_days === 'number' && result.freshness_days > 0) {
    bits.push(`${result.freshness_days}d freshness`);
  }
  if (result.strategy) {
    bits.push(result.strategy === 'theirstack_primary_plus_linkedin_public'
      ? 'TheirStack primary'
      : formatScanBoardName(result.strategy));
  }
  return bits.join(', ');
}

function ScanSummaryCard({
  scanResult,
  scanMessage,
  running,
  profile,
  lastScan,
}: {
  scanResult: TriggerScanResult | null;
  scanMessage: string;
  running: boolean;
  profile: UserProfile | null;
  lastScan: ScanLog | null;
}) {
  if (!scanResult && !scanMessage && !running && !lastScan) return null;

  const boardEntries = Object.entries(scanResult?.board_results ?? lastScan?.source_breakdown ?? {});
  return (
    <Card padding="lg" className="border-primary/20 bg-primary/5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-text-primary">Latest scan debug</h2>
          <p className="text-xs text-text-secondary mt-1">
            This shows the exact scan totals returned by the backend for the current profile.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Badge colorClass="text-primary" bgClass="bg-primary-muted" borderClass="border-primary/20">
            {scanResult?.jobs_found ?? lastScan?.jobs_found ?? 0} found
          </Badge>
          <Badge colorClass="text-success" bgClass="bg-success-muted" borderClass="border-success/20">
            {scanResult?.jobs_new ?? lastScan?.jobs_new ?? 0} new
          </Badge>
          <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
            {scanResult?.jobs_seen_before ?? Math.max((lastScan?.jobs_found ?? 0) - (lastScan?.jobs_new ?? 0), 0)} seen before
          </Badge>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
        <div className="rounded-lg border border-border bg-surface p-3">
          <p className="text-[11px] uppercase tracking-wide text-text-tertiary mb-1">Account</p>
          <p className="text-sm text-text-primary">{profile?.email ?? 'Unknown user'}</p>
          <p className="text-xs text-text-secondary mt-1">
            Boards: {(profile?.enabled_boards ?? ['theirstack']).join(', ')}
          </p>
          {lastScan?.search_query && (
            <p className="text-xs text-text-tertiary mt-1">
              Query plan: {formatScanQueryPlan(lastScan.search_query)}
            </p>
          )}
        </div>
        <div className="rounded-lg border border-border bg-surface p-3">
          <p className="text-[11px] uppercase tracking-wide text-text-tertiary mb-1">Target roles</p>
          <p className="text-sm text-text-secondary leading-6">
            {(profile?.target_roles ?? []).length > 0 ? profile?.target_roles.join(', ') : 'No roles set'}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-surface p-3">
          <p className="text-[11px] uppercase tracking-wide text-text-tertiary mb-1">Target locations</p>
          <p className="text-sm text-text-secondary leading-6">
            {(profile?.target_locations ?? []).length > 0 ? profile?.target_locations.join(', ') : 'No locations set'}
          </p>
        </div>
      </div>

      {running && (
        <div className="mt-4 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-secondary">
          Running: {scanMessage || 'Starting scan...'}
        </div>
      )}

      {!running && scanMessage && (
        <div className="mt-4 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-secondary">
          {scanMessage}
        </div>
      )}

      {boardEntries.length > 0 && (
        <div className="mt-4 space-y-2">
          <p className="text-xs uppercase tracking-wide text-text-tertiary">Board results</p>
          <div className="space-y-2">
            {boardEntries.map(([board, result]) => {
                const typed = result as BoardResultDiagnostics;
              return (
                <div key={board} className="rounded-lg border border-border bg-surface px-3 py-2">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-text-primary">{formatScanBoardName(board)}</span>
                      <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                        {formatScanBoardStatus(typed.status)}
                      </Badge>
                    </div>
                    <span className="text-xs text-text-tertiary">
                      {typed.bd_requests ?? 0} discovery requests
                    </span>
                  </div>
                  <div className="mt-2 flex gap-3 text-xs text-text-secondary flex-wrap">
                    <span>{typed.found ?? 0} found</span>
                    <span>{typed.new ?? 0} new</span>
                    <span>{typed.seen_before ?? Math.max((typed.found ?? typed.raw ?? 0) - (typed.new ?? 0), 0)} seen before</span>
                    {typed.error && typed.status !== 'quota_exceeded' && (
                      <span className="text-danger">{typed.error}</span>
                    )}
                    {typed.status === 'quota_exceeded' && (
                      <span className="text-text-tertiary">TheirStack credits exhausted; board skipped.</span>
                    )}
                  </div>
                  {lastScan?.source_breakdown?.[board] && (
                    <div className="mt-2 text-[11px] text-text-tertiary">
                      {formatBoardResultDiagnostics(lastScan.source_breakdown[board])}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}

// ─── Job Detail Panel ─────────────────────────────────────────────────────────

function JobDetailPanel({
  job,
  profile,
  onClose,
  onStatusChange,
  onToast,
  onApply,
}: {
  job: JobListing;
  profile: UserProfile | null;
  onClose: () => void;
  onStatusChange: (id: string, status: string) => void;
  onToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  onApply: () => void;
}) {
  const t = useTranslations('jobs');
  const score = formatScore(job.match_score);
const { isLocked, loading: billingLoading, lockReason } = useBillingStatus();
  const router = useRouter();
  const aiLocked = isLocked || billingLoading;
  const [actionLoading, setActionLoading] = useState('');
  const [materials, setMaterials] = useState<Material[]>([]);
  const [materialsLoading, setMaterialsLoading] = useState(false);
  const [resumeAnalysis, setResumeAnalysis] = useState<ResumeAnalysisResult | null>(null);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeVersionLabel, setResumeVersionLabel] = useState('');
  const [resumeSaving, setResumeSaving] = useState(false);
  const [profileCv, setProfileCv] = useState('');
  const [contacts, setContacts] = useState<JobContact[]>([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'details' | 'materials' | 'contacts' | 'interview'>('details');
  const [commModal, setCommModal] = useState<{ docType: CommDocType; recipientName?: string; recipientRole?: string; discussionTopic?: string } | null>(null);
  const [referralLoadingId, setReferralLoadingId] = useState('');
  const [interviewHistory, setInterviewHistory] = useState<MockInterviewSession[]>([]);
  const [interviewSession, setInterviewSession] = useState<MockInterviewSession | null>(null);
  const [interviewResponses, setInterviewResponses] = useState<Record<string, string>>({});
  const [interviewLoading, setInterviewLoading] = useState(false);
  const [interviewSaving, setInterviewSaving] = useState(false);
  const [interviewError, setInterviewError] = useState<string | null>(null);

  // Close on Escape key + lock body scroll
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', handleKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handleKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);

  useEffect(() => {
    if (activeTab !== 'materials') return;
    let cancelled = false;
    setMaterialsLoading(true);
    setResumeLoading(true);
    setResumeError(null);
    Promise.all([getMaterials(job.id), getJobResumeAnalysis(job.id)])
      .then(([mats, analysis]) => {
        if (cancelled) return;
        setMaterials(mats);
        setResumeAnalysis(analysis);
        setResumeVersionLabel((prev) => prev || `Version ${analysis.versions.length + 1}`);
      })
      .catch((err) => {
        if (cancelled) return;
        setResumeError(err instanceof Error ? err.message : 'Failed to load resume analysis.');
      })
      .finally(() => {
        if (cancelled) return;
        setMaterialsLoading(false);
        setResumeLoading(false);
      });
    getProfile()
      .then((profile) => {
        if (!cancelled) setProfileCv(profile.base_cv_markdown ?? '');
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [activeTab, job.id]);

  useEffect(() => {
    if (activeTab !== 'materials' || !materials.some((material) => material.status === 'processing')) return;

    const timer = window.setInterval(() => {
      getMaterials(job.id)
        .then(setMaterials)
        .catch(() => {});
    }, 5000);

    return () => window.clearInterval(timer);
  }, [activeTab, job.id, materials]);

  useEffect(() => {
    if (activeTab !== 'contacts') return;
    let cancelled = false;
    setContactsLoading(true);
    getJobConnections(job.id)
      .then((res) => { if (!cancelled) setContacts(res.contacts ?? []); })
      .catch(() => { if (!cancelled) setContacts([]); })
      .finally(() => { if (!cancelled) setContactsLoading(false); });
    return () => { cancelled = true; };
  }, [activeTab, job.id]);

  useEffect(() => {
    if (activeTab !== 'interview') return;
    let cancelled = false;
    setInterviewLoading(true);
    setInterviewError(null);
    getMockInterviewHistory(job.id)
      .then((history) => {
        if (cancelled) return;
        setInterviewHistory(history);
        setInterviewSession((current) => {
          if (current || !history[0]) return current;
          setInterviewResponses(history[0].responses ?? {});
          return history[0];
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setInterviewError(err instanceof Error ? err.message : 'Failed to load interview history.');
      })
      .finally(() => {
        if (!cancelled) setInterviewLoading(false);
      });
    return () => { cancelled = true; };
  }, [activeTab, job.id]);

  async function handleStatusChange(status: string) {
    setActionLoading(status);
    try {
      await updateJobStatus(job.id, status);
      onStatusChange(job.id, status);
      onToast(`Job marked as ${status}`, 'success');
    } catch {
      onToast('Failed to update status', 'error');
    } finally {
      setActionLoading('');
    }
  }

  async function handleApply() {
    setActionLoading('apply');
    try {
      await createApplication(job.id);
      onStatusChange(job.id, 'applied');
      onToast('Application created', 'success');
      router.push('/documents?view=applications');
    } catch {
      onToast('Failed to create application', 'error');
    } finally {
      setActionLoading('');
    }
  }

  async function handleSaveResumeVersion() {
    if (!resumeAnalysis) return;
    const sourceMaterial = materials.find((m) => m.type === 'tailored_cv' && (m.body ?? '').trim()) ?? null;
    const resumeText = sourceMaterial?.body?.trim() || profileCv.trim();
    if (!resumeText) {
      onToast('Add a base CV to your profile first.', 'error');
      return;
    }

    setResumeSaving(true);
    try {
      await createResumeVersion({
        job_listing_id: job.id,
        version_label: resumeVersionLabel.trim() || undefined,
        resume_text: sourceMaterial ? undefined : resumeText,
        material_id: sourceMaterial?.id,
      });
      onToast('Resume version saved', 'success');
      const [analysis, profile, freshMaterials] = await Promise.all([
        getJobResumeAnalysis(job.id),
        getProfile(),
        getMaterials(job.id),
      ]);
      setResumeAnalysis(analysis);
      setResumeVersionLabel(`Version ${analysis.versions.length + 1}`);
      setProfileCv(profile.base_cv_markdown ?? '');
      setMaterials(freshMaterials);
    } catch {
      onToast('Failed to save resume version', 'error');
    } finally {
      setResumeSaving(false);
    }
  }

  async function handleAskForReferral(contact: JobContact) {
    const recipientName = [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() || undefined;
    const recipientRole = contact.title || undefined;
    const discussionTopic = `Referral request for ${job.title} at ${job.company_name ?? contact.company}`;
    setReferralLoadingId(contact.id);
    try {
      const generated = await generateComm({
        job_listing_id: job.id,
        document_type: 'outreach',
        channel: 'email',
        inputs: {
          recipient_name: recipientName,
          recipient_role: recipientRole,
          tone: 'casual',
          discussion_topic: discussionTopic,
        },
      });
      const variation = generated.variations[0];
      if (!variation) {
        throw new Error('No referral draft was generated.');
      }

      await saveComm({
        job_listing_id: job.id,
        document_type: 'outreach',
        channel: 'email',
        variation,
      });

      const logged = await logConnectionTouchpoint(contact.id, {
        channel: 'email',
        direction: 'outbound',
        status: 'draft',
        subject: variation.subject || `Referral request drafted for ${job.title}`,
        body: variation.body,
      });

      setContacts((prev) => prev.map((item) => (item.id === contact.id ? logged.connection : item)));
      onToast('Referral request drafted and logged', 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Failed to draft referral request',
        'error',
      );
    } finally {
      setReferralLoadingId('');
    }
  }

  async function handleStartInterviewPractice() {
    setActiveTab('interview');
    setInterviewLoading(true);
    setInterviewError(null);
    try {
      const result = await createMockInterview({ job_listing_id: job.id });
      setInterviewSession(result.session);
      setInterviewHistory(result.history ?? []);
      setInterviewResponses(result.session.responses ?? {});
      onToast('Mock interview ready', 'success');
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to start mock interview.';
      setInterviewError(msg);
      onToast('Failed to start mock interview', 'error');
    } finally {
      setInterviewLoading(false);
    }
  }

  async function handleSaveInterviewResponses() {
    if (!interviewSession) return;
    setInterviewSaving(true);
    try {
      const result = await createMockInterview({
        job_listing_id: job.id,
        session_id: interviewSession.id,
        responses: interviewResponses,
      });
      setInterviewSession(result.session);
      setInterviewHistory(result.history ?? []);
      onToast('Interview notes saved', 'success');
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to save interview notes.';
      setInterviewError(msg);
      onToast('Failed to save interview notes', 'error');
    } finally {
      setInterviewSaving(false);
    }
  }

  const latestVersion = resumeAnalysis?.versions?.[0] ?? null;
  const foundKeywords = resumeAnalysis?.keywords_found ?? [];
  const missingKeywords = resumeAnalysis?.keywords_missing ?? [];
  const currentScore = resumeAnalysis?.score ?? 0;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] animate-fade-in"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Panel */}
      <div
        className={cn(
          'fixed top-0 right-0 h-full w-full max-w-xl z-50',
          'bg-surface/92 backdrop-blur-xl border-l border-border/70',
          'shadow-[0_0_0_1px_rgba(0,0,0,0.1),-24px_0_60px_rgba(0,0,0,0.18)]',
          'flex flex-col',
          'animate-slide-in-right'
        )}
        role="dialog"
        aria-label={`Job details: ${job.title}`}
      >
        {/* Header */}
        <div className="relative overflow-hidden border-b border-border/70 p-5">
          <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(135deg,var(--accent-muted),transparent_45%,rgba(240,194,101,0.05))]" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex items-center gap-2">
                <Badge colorClass={score.colorClass} bgClass={score.bgClass} borderClass={score.borderClass}>
                  {job.match_score}
                </Badge>
                <span className={`text-xs font-semibold uppercase tracking-widest ${score.colorClass}`}>{score.label}</span>
              </div>
              <div className="space-y-1">
                <h2 className="text-xl font-semibold tracking-tight text-text-primary">{job.title}</h2>
                <p className="text-sm text-text-secondary">
                  {job.company_name ?? t('unknownCompany')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border/70 bg-background/60 p-2 text-text-tertiary transition-colors hover:border-primary/40 hover:text-text-primary"
              aria-label={t('closePanel')}
            >
              <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none">
                <path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-border/70 bg-background/30 px-4">
          {([
            { key: 'details', label: t('details') },
            { key: 'materials', label: t('materials') },
            { key: 'interview', label: 'interview' },
            { key: 'contacts', label: 'contacts' },
          ] as const).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={cn(
                'px-3 py-3 text-[11px] font-semibold uppercase tracking-[0.18em] transition-colors border-b-2 -mb-px',
                activeTab === tab.key
                  ? 'text-primary border-primary'
                  : 'text-text-tertiary border-transparent hover:text-text-secondary'
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Scrollable content */}
        <div className="flex-1 overflow-y-auto bg-surface/60 p-5 space-y-5">

        {activeTab === 'details' && (<>
          {/* Meta grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-border/70 bg-background/55 p-3 shadow-sm">
              <p className="text-xs text-text-tertiary uppercase tracking-wider mb-1">{t('location')}</p>
              <p className="text-sm text-text-primary">
                {job.is_remote ? t('remote') : job.location || t('notSpecified')}
              </p>
            </div>
            <div className="rounded-lg border border-border/70 bg-background/55 p-3 shadow-sm">
              <p className="text-xs text-text-tertiary uppercase tracking-wider mb-1">{t('salary')}</p>
              <p className="text-sm text-text-primary">
                {formatSalary(job.salary_min, job.salary_max, job.salary_currency ?? 'GBP')}
              </p>
            </div>
            <div className="rounded-lg border border-border/70 bg-background/55 p-3 shadow-sm">
              <p className="text-xs text-text-tertiary uppercase tracking-wider mb-1">{t('type')}</p>
              <p className="text-sm text-text-primary capitalize">
                {job.employment_type?.replace(/_/g, ' ') || t('notSpecified')}
              </p>
            </div>
            <div className="rounded-lg border border-border/70 bg-background/55 p-3 shadow-sm">
              <p className="text-xs text-text-tertiary uppercase tracking-wider mb-1">{t('level')}</p>
              <p className="text-sm text-text-primary capitalize">
                {job.seniority_level?.replace(/_/g, ' ') || t('notSpecified')}
              </p>
            </div>
            {job.ats_system && job.ats_system.toLowerCase() !== job.source?.toLowerCase() && (
              <div className="rounded-lg border border-border/70 bg-background/55 p-3 shadow-sm col-span-2">
                <p className="text-xs text-text-tertiary uppercase tracking-wider mb-1">{t('applyMethod')}</p>
                <div className="flex items-center gap-3">
                  <p className={`text-sm font-medium ${job.ats_system === 'Easy Apply' ? 'text-success' : 'text-teal'}`}>
                    {job.ats_system === 'Easy Apply' ? '⚡ LinkedIn Easy Apply' : job.ats_system}
                  </p>
                  {job.apply_friction && (
                    <span className={`text-xs px-2 py-0.5 rounded-full border font-medium ${
                      job.apply_friction.level === 0 ? 'bg-success-muted text-success border-success/20' :
                      job.apply_friction.level === 1 ? 'bg-teal-muted text-teal border-teal/20' :
                      job.apply_friction.level === 2 ? 'bg-warning/10 text-warning border-warning/20' :
                      'bg-warning-muted text-warning border-warning/20'
                    }`}>
                      {job.apply_friction.label}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Score breakdown */}
          {job.score_breakdown && (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold tracking-tight text-text-primary">{t('scoreBreakdown')}</h3>
                <span className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Signal mix</span>
              </div>
              <div className="space-y-2">
                {Object.entries(job.score_breakdown).map(([key, val]) => (
                  <SignalBar
                    key={key}
                    label={key}
                    value={val}
                    {...getScoreSignalMeta(key, val, job, profile)}
                  />
                ))}
              </div>
              <div className="mt-3">
                <FeedbackWidget context="job_score" entityId={job.id} />
              </div>
            </div>
          )}

          {/* Company info */}
          {job.company && (
            <div>
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold tracking-tight text-text-primary">{t('companyInfo')}</h3>
                <span className="text-xs font-semibold uppercase tracking-[0.18em] text-text-tertiary">Source context</span>
              </div>
              <div className="rounded-xl border border-border/70 bg-background/60 p-4 space-y-3 shadow-sm">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-text-primary">{job.company.name}</p>
                  {job.company.glassdoor_rating && job.company.glassdoor_rating > 0 && (
                    <div className="flex items-center gap-1">
                      <svg className="w-3.5 h-3.5 text-warning" viewBox="0 0 16 16" fill="currentColor">
                        <path d="M8 1.5l2.1 4.3 4.7.7-3.4 3.3.8 4.7L8 12.2 3.8 14.5l.8-4.7L1.2 6.5l4.7-.7L8 1.5z" />
                      </svg>
                      <span className="text-xs font-medium text-warning">{job.company.glassdoor_rating.toFixed(1)}</span>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {job.company.industry && (
                    <div>
                      <span className="text-text-tertiary">{t('industry')}</span>
                      <p className="text-text-secondary mt-0.5">{job.company.industry}</p>
                    </div>
                  )}
                  {job.company.size && (
                    <div>
                      <span className="text-text-tertiary">{t('size')}</span>
                      <p className="text-text-secondary mt-0.5">{job.company.size} employees</p>
                    </div>
                  )}
                  {job.company.headquarters && (
                    <div>
                      <span className="text-text-tertiary">{t('hq')}</span>
                      <p className="text-text-secondary mt-0.5">{job.company.headquarters}</p>
                    </div>
                  )}
                  {job.company.website && (
                    <div>
                      <span className="text-text-tertiary">{t('website')}</span>
                      <p className="text-text-secondary mt-0.5 truncate">
                        <a href={job.company.website} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                          {job.company.website.replace(/^https?:\/\/(www\.)?/, '')}
                        </a>
                      </p>
                    </div>
                  )}
                </div>
                {job.company.description && (
                  <p className="text-xs text-text-secondary leading-relaxed line-clamp-3">{job.company.description}</p>
                )}
                {job.company.linkedin_url && (
                  <a
                    href={job.company.linkedin_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
                  >
                    <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M0 1.146C0 .513.526 0 1.175 0h13.65C15.474 0 16 .513 16 1.146v13.708c0 .633-.526 1.146-1.175 1.146H1.175C.526 16 0 15.487 0 14.854V1.146zm4.943 12.248V6.169H2.542v7.225h2.401zm-1.2-8.212c.837 0 1.358-.554 1.358-1.248-.015-.709-.52-1.248-1.342-1.248-.822 0-1.359.54-1.359 1.248 0 .694.521 1.248 1.327 1.248h.016zm4.908 8.212V9.359c0-.216.016-.432.08-.586.173-.431.568-.878 1.232-.878.869 0 1.216.662 1.216 1.634v3.865h2.401V9.25c0-2.22-1.184-3.252-2.764-3.252-1.274 0-1.845.7-2.165 1.193v.025h-.016l.016-.025V6.169h-2.4c.03.678 0 7.225 0 7.225h2.4z"/>
                    </svg>
                    {t('viewOnLinkedIn')}
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Description */}
          {job.description && (
            <div>
              <h3 className="text-sm font-medium text-text-primary mb-2">{t('description')}</h3>
              <div className="text-sm text-text-secondary leading-relaxed whitespace-pre-line">
                {job.description}
              </div>
            </div>
          )}

          {/* Requirements */}
          {job.requirements && (
            <div>
              <h3 className="text-sm font-medium text-text-primary mb-2">{t('requirements')}</h3>
              <div className="text-sm text-text-secondary leading-relaxed whitespace-pre-line">
                {job.requirements}
              </div>
            </div>
          )}

          {/* Meta footer */}
          <div className="text-xs text-text-tertiary space-y-1 pt-2 border-t border-border">
            <p>{t('sourceLabel')}: <span className="text-text-secondary capitalize">
              {job.source}
              {job.alt_sources && job.alt_sources.length > 0 && (
                <>, {job.alt_sources.map((a) => a.source).join(', ')}</>
              )}
            </span></p>
            <p>{t('discovered')}: <span className="text-text-secondary">{timeAgo(job.discovered_at)}</span></p>
            {job.posted_at && (
              <p>{t('posted')}: <span className="text-text-secondary">{timeAgo(job.posted_at)}</span></p>
            )}
          </div>
        </>)}

        {activeTab === 'materials' && (
          <div className="space-y-4">
            {aiLocked && lockReason === 'no_credits' && (
              <div className="rounded-lg border border-amber-500/30 bg-warning-muted0/10 px-3 py-2 text-sm text-amber-200">
                You’re out of AI credits. Upgrade or add credits to generate materials.
              </div>
            )}

            <div className="rounded-xl border border-border bg-surface p-4 space-y-3">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h3 className="text-sm font-semibold text-text-primary">Resume Studio</h3>
                  <p className="text-xs text-text-secondary mt-0.5">
                    Score your current CV, track versions, and save a snapshot for this job.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/documents?view=resume${job.id ? `&job_id=${job.id}` : ''}`}
                    className="inline-flex items-center justify-center rounded-md border border-border bg-surface px-3 py-1.5 text-sm font-medium text-text-primary transition-colors hover:bg-surface-raised"
                  >
                    Open full studio
                  </Link>
                  <Button variant="ghost" size="sm" onClick={handleSaveResumeVersion} loading={resumeSaving} disabled={!resumeAnalysis}>
                    Save version
                  </Button>
                </div>
              </div>

              {resumeLoading ? (
                <p className="text-sm text-text-secondary">Loading resume analysis...</p>
              ) : resumeError ? (
                <p className="text-sm text-danger">{resumeError}</p>
              ) : resumeAnalysis ? (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <label className="space-y-1">
                      <span className="text-xs text-text-tertiary">Version label</span>
                      <input
                        value={resumeVersionLabel}
                        onChange={(e) => setResumeVersionLabel(e.target.value)}
                        className="w-full rounded-md bg-background border border-border text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50"
                        placeholder="Version 2"
                      />
                    </label>
                    <div className="rounded-md bg-background border border-border px-3 py-2">
                      <p className="text-xs text-text-tertiary uppercase tracking-wide">Current score</p>
                      <p className={`text-lg font-semibold mt-1 ${currentScore >= 70 ? 'text-success' : currentScore >= 40 ? 'text-warning' : 'text-danger'}`}>
                        {currentScore}/100
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-text-secondary">{resumeAnalysis.feedback.summary}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary mb-2">Strengths</p>
                      <div className="flex flex-wrap gap-2">
                        {foundKeywords.length > 0 ? foundKeywords.map((item) => (
                          <Badge key={item.keyword} colorClass="text-success" bgClass="bg-success/10" borderClass="border-success/20">
                            {item.keyword}
                          </Badge>
                        )) : <p className="text-xs text-text-tertiary">No strong matches yet.</p>}
                      </div>
                    </div>
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary mb-2">Missing keywords</p>
                      <div className="flex flex-wrap gap-2">
                        {missingKeywords.length > 0 ? missingKeywords.slice(0, 8).map((item) => (
                          <Badge key={item.keyword} colorClass="text-warning" bgClass="bg-warning/10" borderClass="border-warning/20">
                            {item.keyword}
                          </Badge>
                        )) : <p className="text-xs text-text-tertiary">No obvious gaps.</p>}
                      </div>
                    </div>
                  </div>

                  {resumeAnalysis.feedback.recommendations.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary mb-2">Recommendations</p>
                      <ul className="space-y-1 text-sm text-text-secondary list-disc pl-5">
                        {resumeAnalysis.feedback.recommendations.map((rec) => (
                          <li key={rec}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                      {resumeAnalysis.candidate_count} keywords
                    </Badge>
                    <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                      {resumeAnalysis.source.source === 'material' ? 'Latest tailored CV' : 'Profile CV'}
                    </Badge>
                    {latestVersion?.version_label && (
                      <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                        {latestVersion.version_label}
                      </Badge>
                    )}
                  </div>

                  {resumeAnalysis.versions.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Saved versions</p>
                      {resumeAnalysis.versions.map((version) => (
                        <div key={version.id} className="rounded-lg border border-border bg-surface-raised px-3 py-2">
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-text-primary truncate">{version.version_label || 'Resume Snapshot'}</p>
                              <p className="text-xs text-text-tertiary">
                                Resume Snapshot · {timeAgo(version.created_at)}
                              </p>
                            </div>
                            <Badge colorClass="text-text-secondary" bgClass="bg-background" borderClass="border-border">
                              {version.ats_score ?? 0}
                            </Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-text-secondary">Open a job with a base CV or saved resume version to see ATS analysis.</p>
              )}
            </div>

            {/* Generate buttons */}
            <div className="flex flex-wrap gap-2">
            {(['outreach', 'follow_up', 'thank_you'] as CommDocType[]).map((dt) => (
              <Button
                key={dt}
                variant="secondary"
                size="sm"
                onClick={() => setCommModal({ docType: dt, discussionTopic: `${job.title} at ${job.company_name ?? 'the company'}` })}
              >
                {dt === 'outreach' ? 'Outreach' : dt === 'follow_up' ? 'Follow-up' : 'Thank You'}
              </Button>
            ))}
            <Button variant="primary" size="sm" onClick={handleStartInterviewPractice}>
              Practice interview
            </Button>
            </div>
            <div className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-secondary">
              Generate tailored CVs and cover letters from the Apply Assistant drawer so they use your base CV and the `/tailor` pipeline.
            </div>

            {/* Materials list */}
            {materialsLoading ? (
              <div className="space-y-3">
                {[...Array(2)].map((_, i) => (
                  <div key={i} className="p-4 rounded-lg bg-surface-raised animate-pulse">
                    <div className="h-4 w-48 bg-border rounded mb-2" />
                    <div className="h-3 w-full bg-border rounded mb-1" />
                    <div className="h-3 w-3/4 bg-border rounded" />
                  </div>
                ))}
              </div>
            ) : materials.length === 0 ? (
              <div className="text-center py-8">
                <p className="text-sm text-text-secondary">{t('noMaterials')}</p>
                <p className="text-xs text-text-tertiary mt-1">
                  {t('generateTailored')}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {materials.map((m) => (
                  <div key={m.id} className="p-4 rounded-lg bg-surface border border-border">
                    <div className="flex items-center justify-between mb-2">
                      <h4 className="text-sm font-medium text-text-primary capitalize">
                        {m.version_label ? `${m.type.replace(/_/g, ' ')} · ${m.version_label}` : m.type.replace(/_/g, ' ')}
                      </h4>
                      <span className="text-xs text-text-tertiary">
                        {m.ats_score != null ? `${m.ats_score}/100 · ` : ''}{m.tokens_used} tokens
                      </span>
                    </div>
                    <div className="text-sm text-text-secondary whitespace-pre-line leading-relaxed max-h-64 overflow-y-auto">
                      {m.body}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'contacts' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-secondary">
              People at this company. Use these for referrals, recruiter outreach, or follow-up context.
            </div>

            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-text-tertiary">
                Draft an intro or follow-up, or open the network CRM for the full contact history.
              </p>
              <Link href="/network" className="text-xs font-medium text-primary hover:underline">
                Open network CRM
              </Link>
            </div>

            {contactsLoading ? (
              <div className="space-y-3">
                {[...Array(3)].map((_, i) => (
                  <div key={i} className="p-4 rounded-lg bg-surface-raised animate-pulse">
                    <div className="h-4 w-40 bg-border rounded mb-2" />
                    <div className="h-3 w-3/4 bg-border rounded mb-1" />
                    <div className="h-3 w-1/2 bg-border rounded" />
                  </div>
                ))}
              </div>
            ) : contacts.length === 0 ? (
              <div className="text-center py-8">
                <p className="text-sm text-text-secondary">No matching contacts found for this company yet.</p>
                <p className="text-xs text-text-tertiary mt-1">
                  Upload your LinkedIn connections export to surface referrals and warm intros here.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {contacts.map((contact) => {
                  const fullName = [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() || 'Unnamed contact';
                  return (
                    <div key={contact.id} className="p-4 rounded-lg bg-surface border border-border space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-medium text-text-primary">{fullName}</h4>
                          <p className="text-xs text-text-secondary mt-0.5">
                            {contact.title || 'No title'} {contact.company ? `• ${contact.company}` : ''}
                          </p>
                        </div>
                        {contact.relationship && (
                          <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                            {contact.relationship}
                          </Badge>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <span className="text-text-tertiary">Connected</span>
                          <p className="text-text-secondary mt-0.5">{contact.connected_on || 'Not recorded'}</p>
                        </div>
                        <div>
                          <span className="text-text-tertiary">Last touch</span>
                          <p className="text-text-secondary mt-0.5">{contact.last_contacted_at || 'Not contacted'}</p>
                        </div>
                      </div>

                      {contact.notes && (
                        <p className="text-xs text-text-secondary leading-relaxed whitespace-pre-line">
                          {contact.notes}
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          loading={referralLoadingId === contact.id}
                          onClick={() => void handleAskForReferral(contact)}
                        >
                          Ask for referral
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setCommModal({
                            docType: 'outreach',
                            recipientName: [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() || undefined,
                            recipientRole: contact.title || undefined,
                            discussionTopic: `${job.title} at ${job.company_name ?? contact.company}`,
                          })}
                        >
                          Draft intro
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setCommModal({
                            docType: 'follow_up',
                            recipientName: [contact.first_name, contact.last_name].filter(Boolean).join(' ').trim() || undefined,
                            recipientRole: contact.title || undefined,
                            discussionTopic: `${job.title} at ${job.company_name ?? contact.company}`,
                          })}
                        >
                          Draft follow-up
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'interview' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-secondary">
              Run a deterministic mock interview for this job, save your answers, and come back to the latest session later.
            </div>

            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-text-tertiary">
                The questions are seeded from the job description and your profile.
              </p>
              <Button variant="secondary" size="sm" onClick={handleStartInterviewPractice} loading={interviewLoading}>
                New practice run
              </Button>
            </div>

            {interviewError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                {interviewError}
              </div>
            )}

            {interviewSession ? (
              <div className="rounded-xl border border-border bg-surface p-4 space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h3 className="text-sm font-semibold text-text-primary">{interviewSession.title}</h3>
                    <p className="text-xs text-text-secondary mt-0.5">
                      Readiness score: {interviewSession.score}/100
                    </p>
                  </div>
                  <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                    {interviewSession.question_set.length} questions
                  </Badge>
                </div>

                <div className="space-y-3">
                  {interviewSession.question_set.map((question: MockInterviewQuestion, index) => (
                    <div key={question.id} className="rounded-lg border border-border bg-background p-3 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-xs uppercase tracking-wide text-text-tertiary">
                          {index + 1}. {question.kind.replace(/-/g, ' ')}
                        </p>
                        <span className="text-xs text-text-tertiary">{question.focus}</span>
                      </div>
                      <p className="text-sm text-text-primary">{question.prompt}</p>
                      <ul className="text-xs text-text-secondary list-disc pl-5 space-y-1">
                        {question.suggested_points.map((point) => (
                          <li key={point}>{point}</li>
                        ))}
                      </ul>
                      <textarea
                        value={interviewResponses[question.id] ?? ''}
                        onChange={(e) => setInterviewResponses((prev) => ({ ...prev, [question.id]: e.target.value }))}
                        className="w-full min-h-24 rounded-md bg-surface border border-border text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50"
                        placeholder="Write your answer here..."
                      />
                    </div>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <Button variant="primary" size="sm" onClick={handleSaveInterviewResponses} loading={interviewSaving}>
                    Save answers
                  </Button>
                  <span className="text-xs text-text-tertiary">
                    Answers are stored with this job so you can revisit them later.
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-center py-8 rounded-xl border border-dashed border-border bg-surface/40">
                <p className="text-sm text-text-secondary">No practice session yet.</p>
                <p className="text-xs text-text-tertiary mt-1">Start one to generate a question set for this job.</p>
              </div>
            )}

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-sm font-semibold text-text-primary">Recent sessions</h4>
                <span className="text-xs text-text-tertiary">{interviewHistory.length} saved</span>
              </div>
              {interviewHistory.length === 0 ? (
                <p className="text-sm text-text-secondary">No saved interview sessions yet.</p>
              ) : (
                <div className="space-y-2">
                  {interviewHistory.map((session) => (
                    <button
                      key={session.id}
                      type="button"
                      onClick={() => {
                        setInterviewSession(session);
                        setInterviewResponses(session.responses ?? {});
                      }}
                      className="w-full text-left rounded-lg border border-border bg-surface-raised px-3 py-2 hover:border-primary/40 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium text-text-primary">{session.title}</p>
                          <p className="text-xs text-text-tertiary">{timeAgo(session.updated_at)}</p>
                        </div>
                        <Badge colorClass="text-text-secondary" bgClass="bg-background" borderClass="border-border">
                          {session.score}
                        </Badge>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        </div>

        {/* Actions footer */}
        <div className="p-4 border-t border-border flex items-center gap-2">
          {job.status !== 'interested' && job.status !== 'applied' && (
            <Button
              variant="primary"
              size="sm"
              loading={actionLoading === 'interested'}
              onClick={() => handleStatusChange('interested')}
            >
              {t('markInterested')}
            </Button>
          )}
          {job.status === 'interested' && (
            <Button
              variant="primary"
              size="sm"
              loading={actionLoading === 'apply'}
              onClick={handleApply}
            >
              {t('startApplication')}
            </Button>
          )}
          {job.status !== 'dismissed' && (
            <Button
              variant="secondary"
              size="sm"
              loading={actionLoading === 'dismissed'}
              onClick={() => handleStatusChange('dismissed')}
            >
              {t('dismiss')}
            </Button>
          )}
          <div className="ml-auto flex items-center gap-3">
            <button
              onClick={onApply}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-success/10 text-success border border-success/20 hover:bg-success/20 transition-colors"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none">
                <path d="M2 10L10 2M5 2h5v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {t('apply')}
            </button>
            {job.alt_sources?.map((alt) => (
              alt.source_url && (
                <a
                  key={alt.source}
                  href={alt.source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-primary hover:text-primary-hover transition-colors flex items-center gap-1"
                >
                  View on {alt.source}
                  <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
                    <path d="M2 10L10 2M5 2h5v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </a>
              )
            ))}
          </div>
        </div>
      </div>

      {/* Comms generation modal */}
      {commModal && (
        <GenerateDocModal
          jobId={job.id}
          jobTitle={job.title}
          companyName={job.company_name ?? 'Unknown'}
          docType={commModal.docType}
          recipientName={commModal.recipientName}
          recipientRole={commModal.recipientRole}
          discussionTopic={commModal.discussionTopic}
          onClose={() => setCommModal(null)}
          onSaved={() => {
            setCommModal(null);
            onToast('Document saved', 'success');
          }}
        />
      )}
    </>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

const PAGE_SIZE = 20;

function JobsPageInner() {
  const { isLoading: authLoading } = useRequireAuth();
  const { toast } = useToast();
  const t = useTranslations('jobs');
  const searchParams = useSearchParams();
  const selectedIdFromUrl = searchParams.get('selected');

  const [jobs, setJobs] = useState<JobListing[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [selectedJob, setSelectedJob] = useState<JobListing | null>(null);
  const [applyAssistantJob, setApplyAssistantJob] = useState<JobListing | null>(null);
  const [showReferralNudge, setShowReferralNudge] = useState(false);
  const [referralNudgeUrl, setReferralNudgeUrl] = useState('');
  const [scanLoading, setScanLoading] = useState(false);
  const [scanMessage, setScanMessage] = useState('');
  const [scanResult, setScanResult] = useState<TriggerScanResult | null>(null);
  const [scanProfile, setScanProfile] = useState<UserProfile | null>(null);
  const [lastScan, setLastScan] = useState<ScanLog | null>(null);

  // Filters
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [source, setSource] = useState('');
  const [location, setLocation] = useState('');
  const [sortBy, setSortBy] = useState<JobFilters['sort_by']>('match_score');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [minScore, setMinScore] = useState('0');
  const [sourceFilter, setSourceFilter] = useState<string>('all');

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchRef = useRef(0);

  const fetchJobs = useCallback(
    async (
      currentPage: number,
      reset: boolean,
      overrides?: Partial<{
        search: string;
        status: string;
        source: string;
        location: string;
        sortBy: JobFilters['sort_by'];
        sortOrder: 'asc' | 'desc';
        minScore: string;
      }>,
    ) => {
      if (authLoading) return;
      const thisCall = ++fetchRef.current;
      if (reset) setLoading(true);
      setError('');

      try {
        const effectiveSearch = overrides?.search ?? search;
        const effectiveStatus = overrides?.status ?? status;
        const effectiveSource = overrides?.source ?? source;
        const effectiveLocation = overrides?.location ?? location;
        const effectiveSortBy = overrides?.sortBy ?? sortBy;
        const effectiveSortOrder = overrides?.sortOrder ?? sortOrder;
        const effectiveMinScore = overrides?.minScore ?? minScore;
        const filters: JobFilters = {
          search: effectiveSearch || undefined,
          status: effectiveStatus !== 'all' ? effectiveStatus : undefined,
          source: effectiveSource || undefined,
          location: effectiveLocation || undefined,
          sort_by: effectiveSortBy,
          sort_order: effectiveSortOrder,
          min_score: Number(effectiveMinScore) > 0 ? Number(effectiveMinScore) : undefined,
          page: currentPage,
          page_size: PAGE_SIZE,
        };
        const res = await getJobs(filters);
        if (thisCall !== fetchRef.current) return;
        setJobs((prev) => (reset ? res.data : [...prev, ...res.data]));
        setTotal(res.total);
        setHasMore(res.has_more);
      } catch (err) {
        if (thisCall !== fetchRef.current) return;
        const msg = err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Failed to load jobs.';
        setError(msg);
      } finally {
        if (thisCall === fetchRef.current) setLoading(false);
      }
    },
    [authLoading, search, status, source, location, sortBy, sortOrder, minScore]
  );

  // Reset to page 1 whenever filters change
  useEffect(() => {
    setPage(1);
    fetchJobs(1, true);
  }, [fetchJobs]);

  useEffect(() => {
    let cancelled = false;
    getProfile()
      .then((profile) => {
        if (!cancelled) setScanProfile(profile);
      })
      .catch(() => {});
    getScanHistory()
      .then((rows) => {
        if (!cancelled && rows.length > 0) setLastScan(rows[0]);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Show referral nudge after first scored jobs load (once per browser session)
  useEffect(() => {
    if (jobs.length === 0) return;
    if (localStorage.getItem('ljs_referral_nudge_shown')) return;
    getReferralStats()
      .then((stats) => {
        if (stats.url) {
          setReferralNudgeUrl(stats.url);
          setShowReferralNudge(true);
          localStorage.setItem('ljs_referral_nudge_shown', '1');
        }
      })
      .catch(() => {});
  }, [jobs.length]);

  // Auto-select job from URL query param (e.g. from dashboard click)
  const selectedFetchedRef = useRef(false);
  useEffect(() => {
    if (!selectedIdFromUrl || selectedJob || selectedFetchedRef.current) return;

    // First try to find in already-loaded jobs
    const match = jobs.find((j) => j.id === selectedIdFromUrl);
    if (match) {
      setSelectedJob(match);
      selectedFetchedRef.current = true;
      return;
    }

    // If jobs have loaded but the selected job isn't in the current page, fetch it directly
    if (jobs.length > 0) {
      selectedFetchedRef.current = true;
      getJob(selectedIdFromUrl)
        .then((job) => setSelectedJob(job))
        .catch(() => {});
    }
  }, [selectedIdFromUrl, jobs, selectedJob]);

  async function handleLoadMore() {
    const next = page + 1;
    setPage(next);
    setLoadingMore(true);
    await fetchJobs(next, false);
    setLoadingMore(false);
  }

  async function handleScanNow() {
    setScanLoading(true);
    setScanMessage('');
    setScanResult(null);
    try {
      const res = await triggerScan((step, status) => {
        if (status === 'running') setScanMessage(step);
      });
      setScanResult(res);
      setScanMessage(
        res.jobs_found === 0
          ? 'Scan completed, but 0 jobs were found.'
          : `${res.message || 'Scan complete'} (${res.jobs_found} jobs found)`
      );
      toast('Scan complete', 'success');
      setSource('');
      setSourceFilter('all');
      setPage(1);
      await fetchJobs(1, true, { source: '' });
      getScanHistory().then((rows) => { if (rows.length > 0) setLastScan(rows[0]); }).catch(() => {});
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to scan jobs.';
      setScanMessage(msg);
      toast(msg, 'error');
    } finally {
      setScanLoading(false);
    }
  }

  const statusOptions = [
    { value: 'all', label: t('allStatuses') },
    { value: 'new', label: t('new') },
    { value: 'viewed', label: t('viewed') },
    { value: 'interested', label: t('interested') },
    { value: 'dismissed', label: t('dismissed') },
  ];

  const sortByOptions: { value: JobFilters['sort_by'] & string; label: string }[] = [
    { value: 'match_score', label: t('matchScore') },
    { value: 'discovered_at', label: t('dateFound') },
    { value: 'company_name', label: t('company') },
  ];

  // Fetch distinct locations from API
  const [locationOptions, setLocationOptions] = useState([{ value: '', label: t('allLocations') }]);
  useEffect(() => {
    getJobLocations().then((cities) => {
      setLocationOptions([
        { value: '', label: t('allLocations') },
        ...cities.map((c) => ({ value: c, label: c })),
      ]);
    }).catch(() => {});
  }, [t]);

  const scoreOptions = [
    { value: '0', label: t('anyScore') },
    { value: '40', label: t('score40Plus') },
    { value: '70', label: t('score70Plus') },
  ];

  const availableSources = useMemo(() => {
    const sources = new Set<string>();
    jobs.forEach((job) => {
      if (job.source) sources.add(job.source);
      job.alt_sources?.forEach((alt) => {
        if (alt.source) sources.add(alt.source);
      });
    });
    return sources.size > 0 ? ['all', ...Array.from(sources)] : [];
  }, [jobs]);

  const activeFilterChips = useMemo(() => {
    const chips: { key: string; label: string; onClear: () => void }[] = [];
    const trimmedSearch = search.trim();
    if (trimmedSearch) {
      chips.push({
        key: 'search',
        label: `Search "${trimmedSearch}"`,
        onClear: () => {
          setSearchInput('');
          setSearch('');
        },
      });
    }
    if (status !== 'all') chips.push({ key: 'status', label: `Status ${status}`, onClear: () => setStatus('all') });
    if (source) chips.push({ key: 'source', label: `Source ${SOURCE_CONFIG[source]?.label ?? formatScanBoardName(source)}`, onClear: () => setSource('') });
    if (location) chips.push({ key: 'location', label: `Location ${location}`, onClear: () => setLocation('') });
    if (Number(minScore) > 0) chips.push({ key: 'minScore', label: `Score ${Number(minScore)}+`, onClear: () => setMinScore('0') });
    if (sourceFilter !== 'all') chips.push({ key: 'sourceFilter', label: `Visible ${SOURCE_CONFIG[sourceFilter]?.label ?? formatScanBoardName(sourceFilter)}`, onClear: () => setSourceFilter('all') });
    if (sortBy !== 'match_score' || sortOrder !== 'desc') {
      const sortLabelMap: Record<NonNullable<JobFilters['sort_by']>, string> = {
        match_score: 'match score',
        discovered_at: 'date found',
        company_name: 'company',
      };
      const sortLabel = sortBy ? sortLabelMap[sortBy] : 'match score';
      chips.push({
        key: 'sort',
        label: `Sorted by ${sortLabel} (${sortOrder})`,
        onClear: () => {
          setSortBy('match_score');
          setSortOrder('desc');
        },
      });
    }
    return chips;
  }, [location, minScore, sortBy, sortOrder, source, sourceFilter, status, search]);

  const displayedJobs = useMemo(
    () => {
      if (sourceFilter === 'all') return jobs;
      return jobs.filter((job) =>
        job.source === sourceFilter ||
        job.alt_sources?.some((alt) => alt.source === sourceFilter),
      );
    },
    [jobs, sourceFilter],
  );

  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_top_left,var(--accent-muted),transparent_28%),radial-gradient(circle_at_top_right,rgba(240,194,101,0.08),transparent_26%),linear-gradient(to_bottom,rgba(255,255,255,0.025),transparent_24%)]" />
      <div className="p-6 max-w-dashboard mx-auto space-y-5 animate-fade-in">
      {/* Header */}
      <Card padding="none" className="relative overflow-hidden border-border/70 bg-surface/80 backdrop-blur-xl shadow-card">
        <div className="absolute inset-0 bg-[linear-gradient(135deg,var(--accent-muted),transparent_38%,rgba(240,194,101,0.06))]" />
        <div className="relative grid gap-6 p-6 md:grid-cols-[1fr_auto] md:items-end">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-background/60 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">
              <span className="h-2 w-2 rounded-full bg-primary" />
              Opportunity Radar
            </div>
            <div>
              <h1 className="text-3xl font-semibold tracking-tight text-text-primary md:text-4xl">{t('title')}</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-text-secondary md:text-base">
                {t('subtitle')}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-right sm:min-w-[300px]">
            <div className="rounded-lg border border-border/70 bg-background/45 p-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-text-tertiary">Total</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-text-primary">{loading ? '-' : total.toLocaleString()}</p>
            </div>
            <div className="rounded-lg border border-border/70 bg-background/45 p-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-text-tertiary">Showing</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-primary">{loading ? '-' : displayedJobs.length}</p>
            </div>
            <div className="rounded-lg border border-border/70 bg-background/45 p-3">
              <p className="text-xs font-semibold uppercase tracking-widest text-text-tertiary">Filters</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-warning">{activeFilterChips.length}</p>
            </div>
          </div>
        </div>
      </Card>

      {/* Search + Filter bar */}
      <Card padding="sm" className="border-border/70 bg-surface/85 backdrop-blur-xl shadow-card">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[220px] sm:max-w-xs">
            <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-text-tertiary pointer-events-none" viewBox="0 0 14 14" fill="none">
              <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.2" />
              <path d="M9.5 9.5L12.5 12.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
            <input
              type="text"
              placeholder={t('searchJobs')}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="h-9 w-full rounded-lg border border-border bg-background/60 pl-8 pr-3 text-sm text-text-primary transition-colors placeholder:text-text-tertiary focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30"
              aria-label={t('searchJobs')}
            />
          </div>
          <span className="text-xs text-text-tertiary uppercase tracking-wider font-medium">{t('filters')}</span>
          <FilterSelect label={t('status')} value={status} onChange={setStatus} options={statusOptions} />
          <FilterSelect
            label={t('source')}
            value={source}
            onChange={setSource}
            options={[
              { value: '', label: t('allSources') },
              { value: 'linkedin', label: 'LinkedIn' },
              { value: 'indeed', label: 'Indeed' },
              { value: 'glassdoor', label: 'Glassdoor' },
              { value: 'adzuna', label: 'Adzuna' },
              { value: 'jooble', label: 'Jooble' },
              { value: 'remote_ok', label: 'RemoteOK' },
            ]}
          />
          <FilterSelect
            label={t('location')}
            value={location}
            onChange={setLocation}
            options={locationOptions}
          />
          <FilterSelect label={t('sortBy')} value={sortBy ?? 'match_score'} onChange={(v) => setSortBy(v as JobFilters['sort_by'])} options={sortByOptions} />
          <FilterSelect
            label={t('order')}
            value={sortOrder}
            onChange={(v) => setSortOrder(v as 'asc' | 'desc')}
            options={[{ value: 'desc', label: t('desc') }, { value: 'asc', label: t('asc') }]}
          />
          <FilterSelect label={t('minScore')} value={minScore} onChange={setMinScore} options={scoreOptions} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          {activeFilterChips.length > 0 ? (
            <>
              <span className="text-text-tertiary">Active filters:</span>
              {activeFilterChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.onClear}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-text-secondary transition-colors hover:border-primary/40 hover:text-text-primary"
                  title="Click to clear this filter"
                >
                  <span>{chip.label}</span>
                  <span className="text-text-tertiary">×</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearch('');
                  setStatus('all');
                  setSource('');
                  setLocation('');
                  setMinScore('0');
                  setSourceFilter('all');
                  setSortBy('match_score');
                  setSortOrder('desc');
                }}
                className="inline-flex items-center rounded-full border border-dashed border-border px-3 py-1.5 text-text-tertiary transition-colors hover:border-primary/40 hover:text-text-primary"
              >
                Clear all
              </button>
            </>
          ) : (
            <span className="text-text-tertiary">No filters applied</span>
          )}
        </div>
      </Card>

      <ScanSummaryCard
        scanResult={scanResult}
        scanMessage={scanMessage}
        running={scanLoading}
        profile={scanProfile}
        lastScan={lastScan}
      />

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-danger-muted border border-danger/20" role="alert">
          <svg className="w-4 h-4 text-danger flex-shrink-0" viewBox="0 0 16 16" fill="none">
            <circle cx="8" cy="8" r="6.25" fill="currentColor" opacity="0.15" />
            <path d="M6 6l4 4M10 6l-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <p className="text-sm text-danger">{error}</p>
        </div>
      )}

      {/* Job list */}
      {loading ? (
        <div className="space-y-3">
          {[...Array(6)].map((_, i) => <JobCardSkeleton key={i} />)}
        </div>
      ) : jobs.length === 0 ? (
        <Card padding="lg" className="relative overflow-hidden border-border/70 bg-surface/85 backdrop-blur-xl">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,var(--accent-muted),transparent_42%)]" />
          <div className="relative text-center py-12 space-y-4">
            <div className="w-12 h-12 rounded-lg bg-primary-muted flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-primary" viewBox="0 0 20 20" fill="none">
                <rect x="3" y="6" width="14" height="11" rx="2" stroke="currentColor" strokeWidth="1.5" />
                <path d="M7 6V4.5C7 3.67 7.67 3 8.5 3h3c.83 0 1.5.67 1.5 1.5V6" stroke="currentColor" strokeWidth="1.5" />
                <path d="M3 10h14" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </div>
            <h3 className="text-base font-medium text-text-primary mb-1">{t('noJobsFound')}</h3>
            <p className="text-sm text-text-secondary max-w-sm mx-auto">
              {status !== 'all' || Number(minScore) > 0
                ? t('adjustFilters')
                : t('setupAndScan')}
            </p>
            <div className="flex items-center justify-center gap-2 flex-wrap">
              <Button variant="primary" size="sm" onClick={handleScanNow} loading={scanLoading}>
                Scan jobs now
              </Button>
              <Link href="/profile" className="inline-flex items-center px-3 py-1.5 rounded text-sm font-medium bg-surface hover:bg-surface-raised text-text-primary border border-border hover:border-text-tertiary transition-colors">
                Check profile setup
              </Link>
            </div>
            {scanMessage && (
              <p className="text-xs text-text-tertiary max-w-md mx-auto">
                {scanMessage}
              </p>
            )}
          </div>
        </Card>
      ) : (
        <>
          {availableSources.length > 1 && (
          <div className="flex gap-2 flex-wrap mb-3">
            {availableSources.map((s) => (
              <button
                key={s}
                onClick={() => setSourceFilter(s)}
                aria-pressed={sourceFilter === s}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                  sourceFilter === s
                    ? 'bg-primary text-primary-foreground border-primary shadow-[0_0_18px_var(--accent-muted)]'
                    : 'bg-surface/80 text-text-secondary border-border hover:border-primary/50 hover:text-text-primary'
                }`}
              >
                {s === 'all' ? 'All' : SOURCE_CONFIG[s]?.label ?? s}
                </button>
              ))}
            </div>
          )}
          <div className="space-y-3">
            {displayedJobs.map((job) => (
              <JobCard key={job.id} job={job} onClick={() => setSelectedJob(job)} onApply={() => setApplyAssistantJob(job)} />
            ))}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <Button variant="secondary" onClick={handleLoadMore} loading={loadingMore}>
                {t('loadMore')}
              </Button>
            </div>
          )}
        </>
      )}

      {/* Apply Assistant drawer */}
      {applyAssistantJob && (
        <ApplyAssistant
          jobId={applyAssistantJob.id}
          matchScore={applyAssistantJob.match_score}
          onClose={() => setApplyAssistantJob(null)}
          onStatusChange={(id, newStatus) => {
            setJobs((prev) =>
              prev.map((j) => (j.id === id ? { ...j, status: newStatus } : j))
            );
          }}
        />
      )}

      {/* Detail panel */}
      {selectedJob && (
        <JobDetailPanel
          job={selectedJob}
          profile={scanProfile}
          onClose={() => setSelectedJob(null)}
          onToast={toast}
          onApply={() => { setApplyAssistantJob(selectedJob); setSelectedJob(null); }}
          onStatusChange={(id, newStatus) => {
            setJobs((prev) =>
              prev.map((j) => (j.id === id ? { ...j, status: newStatus } : j))
            );
            setSelectedJob((prev) =>
              prev && prev.id === id ? { ...prev, status: newStatus } : prev
            );
          }}
        />
      )}

      {/* Referral nudge modal — shown once after first scored jobs load */}
      {showReferralNudge && referralNudgeUrl && (
        <ReferralNudgeModal
          referralUrl={referralNudgeUrl}
          onClose={() => setShowReferralNudge(false)}
        />
      )}
      </div>
    </div>
  );
}

export default function JobsPage() {
  return (
    <Suspense>
      <JobsPageInner />
    </Suspense>
  );
}
