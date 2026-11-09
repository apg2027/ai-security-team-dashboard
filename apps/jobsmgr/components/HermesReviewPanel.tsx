'use client';

import { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import {
  approveHermesRecommendation,
  applyHermesRecommendation,
  dismissHermesRecommendation,
  getHermesRecommendations,
} from '@/lib/api';
import type { HermesRecommendation, HermesRecommendationApplication } from '@/lib/types';

type LoadState = 'loading' | 'ready' | 'error';

interface RecommendationGroup {
  key: string;
  application: HermesRecommendationApplication;
  currentStatus: string | null;
  items: HermesRecommendation[];
}

function formatConfidence(value: number | null): string {
  if (value == null || Number.isNaN(value)) return '-';
  return `${Math.round(value * 100)}%`;
}

function sourceLabel(source: string | null | undefined): string {
  const labels: Record<string, string> = {
    application_readiness_agent: 'Application readiness',
    inbox_email: 'Email inbox',
    interview_brief_agent: 'Interview brief',
    linkedin_notification: 'LinkedIn inbox',
    materials_qa_agent: 'Materials QA',
    referral_mapper: 'Referral mapper',
  };

  return source ? labels[source] ?? source : 'JobsMgr';
}

function hasEmailEvent(item: HermesRecommendation): boolean {
  return Boolean(item.email_event?.id || item.email_event?.subject || item.email_event?.sender);
}

function eventLabel(item: HermesRecommendation): string {
  const subject = item.email_event.subject || 'No subject';
  const sender = item.email_event.sender || 'Unknown sender';
  return `${subject} - ${sender}`;
}

function groupRecommendations(items: HermesRecommendation[]): RecommendationGroup[] {
  const groups = new Map<string, RecommendationGroup>();

  for (const item of items) {
    const key = item.application_id || item.id;
    const existing = groups.get(key);

    if (existing) {
      existing.items.push(item);
      continue;
    }

    groups.set(key, {
      key,
      application: item.application,
      currentStatus: item.current_status ?? item.application.status ?? null,
      items: [item],
    });
  }

  return Array.from(groups.values());
}

function pendingSummary(groupCount: number, itemCount: number): string {
  if (groupCount === 0) return '0 pending';
  const appLabel = groupCount === 1 ? 'app' : 'apps';
  const checkLabel = itemCount === 1 ? 'check' : 'checks';
  return `${groupCount} ${appLabel} / ${itemCount} ${checkLabel}`;
}

function errorMessage(error: unknown, fallback: string): string {
  return error && typeof error === 'object' && 'message' in error
    ? String((error as { message: unknown }).message)
    : fallback;
}

export function HermesReviewPanel() {
  const { toast } = useToast();
  const [items, setItems] = useState<HermesRecommendation[]>([]);
  const [state, setState] = useState<LoadState>('loading');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const groups = groupRecommendations(items);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const data = await getHermesRecommendations();
        if (!cancelled) {
          setItems(data);
          setState('ready');
        }
      } catch (err) {
        if (cancelled) return;
        setError(errorMessage(err, 'Failed to load JobsMgr recommendations.'));
        setState('error');
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleApprove(id: string) {
    setBusyId(id);
    try {
      await approveHermesRecommendation(id);
      setItems((prev) => prev.map((item) => (item.id === id ? { ...item, status: 'approved' } : item)));
      toast('Recommendation approved', 'success');
    } catch (err) {
      toast(errorMessage(err, 'Failed to approve recommendation.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleDismiss(id: string) {
    setBusyId(id);
    try {
      await dismissHermesRecommendation(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
      toast('Recommendation dismissed', 'info');
    } catch (err) {
      toast(errorMessage(err, 'Failed to dismiss recommendation.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleApply(id: string) {
    setBusyId(id);
    try {
      await applyHermesRecommendation(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
      toast('Stage transition applied', 'success');
    } catch (err) {
      toast(errorMessage(err, 'Failed to apply recommendation.'), 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card padding="lg" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">JobsMgr Review</p>
          <h2 className="text-lg font-semibold tracking-tight text-text-primary">JobsMgr Review Queue</h2>
          <p className="text-sm text-text-secondary">
            Review agent checks and email-driven stage suggestions before anything mutates the pipeline.
          </p>
        </div>
        <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border">
          {state === 'ready' ? pendingSummary(groups.length, items.length) : '... pending'}
        </Badge>
      </div>

      {state === 'loading' && (
        <div className="space-y-3" aria-label="Loading JobsMgr recommendations">
          {Array.from({ length: 2 }).map((_, index) => (
            <Skeleton key={index} className="h-36 w-full" />
          ))}
        </div>
      )}

      {state === 'error' && (
        <div role="alert" className="rounded-xl border border-danger/20 bg-danger-muted px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      {state === 'ready' && items.length === 0 && (
        <div className="rounded-xl border border-dashed border-border bg-background/40 px-4 py-6 text-sm text-text-tertiary">
          No pending recommendations right now.
        </div>
      )}

      {groups.length > 0 && (
        <div className="grid gap-3">
          {groups.map((group) => (
            <section key={group.key} className="rounded-2xl border border-border/70 bg-background/50 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-text-primary">
                      {group.application.title ?? 'Unknown role'}
                    </h3>
                    <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border">
                      {group.application.company_name ?? 'Unknown company'}
                    </Badge>
                    <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border">
                      {group.items.length} {group.items.length === 1 ? 'check' : 'checks'}
                    </Badge>
                  </div>
                </div>
                <p className="text-xs text-text-tertiary">Current: {group.currentStatus ?? 'unknown'}</p>
              </div>

              <div className="mt-4 space-y-3">
                {group.items.map((item) => {
                  const isBusy = busyId === item.id;
                  const isApproved = item.status === 'approved';

                  return (
                    <div key={item.id} className="rounded-xl border border-border/60 bg-surface/70 p-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge colorClass="text-primary" bgClass="bg-primary/10" borderClass="border-primary/20">
                              {item.suggested_status ?? 'review'}
                            </Badge>
                            <Badge
                              colorClass="text-text-secondary"
                              bgClass="bg-surface-raised"
                              borderClass="border-border"
                            >
                              {sourceLabel(item.source)}
                            </Badge>
                            <Badge
                              colorClass="text-text-secondary"
                              bgClass="bg-surface-raised"
                              borderClass="border-border"
                            >
                              {item.status}
                            </Badge>
                          </div>
                          <p className="text-sm text-text-secondary">{item.reason ?? 'No reason provided.'}</p>
                          <div className="grid gap-1 text-xs text-text-tertiary sm:grid-cols-2">
                            {hasEmailEvent(item) && <p>Event: {eventLabel(item)}</p>}
                            <p>Confidence: {formatConfidence(item.confidence)}</p>
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          loading={isBusy}
                          onClick={() => void handleDismiss(item.id)}
                        >
                          Dismiss
                        </Button>
                        {!isApproved && (
                          <Button type="button" size="sm" loading={isBusy} onClick={() => void handleApprove(item.id)}>
                            Approve
                          </Button>
                        )}
                        {isApproved && (
                          <Button type="button" size="sm" loading={isBusy} onClick={() => void handleApply(item.id)}>
                            Apply approved stage transition
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
