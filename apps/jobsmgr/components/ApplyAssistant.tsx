'use client';

import { useEffect, useState, type MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { useModalA11y } from '@/hooks/useModalA11y';
import { useToast } from '@/components/ui/Toast';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card } from '@/components/ui/Card';
import {
  createApplication,
  generatePitch,
  getApplyAssistantData,
  getProfile,
  tailorAnalyze,
  tailorCoverLetter,
  tailorExecute,
  tailorExport,
} from '@/lib/api';
import type { ApplyAssistantData } from '@/lib/types';
import { cn, formatScore } from '@/lib/utils';

function CopyBlock({
  label,
  content,
  placeholder,
}: {
  label: string;
  content: string;
  placeholder?: string;
}) {
  const [copied, setCopied] = useState(false);

  if (!content && !placeholder) return null;

  const handleCopy = async (e: MouseEvent) => {
    e.stopPropagation();
    if (!content) return;

    await navigator.clipboard.writeText(content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Card padding="md" className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-semibold uppercase tracking-[0.2em] text-text-tertiary">{label}</span>
        {content && (
          <button
            type="button"
            onClick={handleCopy}
            className={cn(
              'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors',
              copied
                ? 'bg-success/10 text-success'
                : 'text-text-tertiary hover:bg-surface-raised hover:text-text-primary',
            )}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </div>
      <p className="whitespace-pre-wrap text-sm leading-6 text-text-primary line-clamp-6">
        {content || <span className="italic text-text-tertiary">{placeholder}</span>}
      </p>
    </Card>
  );
}

interface ApplyAssistantProps {
  jobId: string;
  matchScore: number;
  onClose: () => void;
  onStatusChange: (jobId: string, status: string) => void;
}

function getMessage(err: unknown, fallback: string) {
  return err && typeof err === 'object' && 'message' in err
    ? String((err as { message: unknown }).message)
    : fallback;
}

export function ApplyAssistant({ jobId, matchScore, onClose, onStatusChange }: ApplyAssistantProps) {
  const dialogRef = useModalA11y(onClose);
  const [data, setData] = useState<ApplyAssistantData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pitch, setPitch] = useState<string | null>(null);
  const [pitchLoading, setPitchLoading] = useState(false);
  const [generatingCv, setGeneratingCv] = useState(false);
  const [generatingCl, setGeneratingCl] = useState(false);
  const [markingApplied, setMarkingApplied] = useState(false);
  const { toast } = useToast();
  const { isLocked, loading: billingLoading, lockReason } = useBillingStatus();
  const router = useRouter();
  const aiLocked = isLocked || billingLoading;
  const score = formatScore(matchScore);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const result = await getApplyAssistantData(jobId);
        if (cancelled) return;
        setData(result);
        setPitch(result.pitch);
      } catch (err) {
        if (!cancelled) {
          setError(getMessage(err, 'Failed to load apply assistant'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const refreshData = async () => {
    const refreshed = await getApplyAssistantData(jobId);
    setData(refreshed);
    setPitch(refreshed.pitch);
    return refreshed;
  };

  const buildTailoredCvBody = async () => {
    const profile = await getProfile();
    const cvText = profile.base_cv_markdown?.trim() ?? '';
    if (!cvText) {
      throw new Error('Add your base CV in Profile before generating a tailored CV.');
    }

    const analyze = await tailorAnalyze(cvText, jobId);
    return tailorExecute(analyze.material_id, {});
  };

  const handleGeneratePitch = async () => {
    if (aiLocked) {
      const message = 'Upgrade your plan to generate AI content.';
      setError(message);
      toast(message, 'error');
      return;
    }

    setPitchLoading(true);
    try {
      const resp = await generatePitch(jobId);
      setPitch(resp.pitch);
    } catch (err) {
      const message = getMessage(err, 'Failed to generate pitch. Please try again.');
      setError(message);
      toast(message, 'error');
    } finally {
      setPitchLoading(false);
    }
  };

  const handleGenerateCv = async () => {
    if (aiLocked) {
      const message = 'Upgrade your plan to generate AI content.';
      setError(message);
      toast(message, 'error');
      return;
    }

    setGeneratingCv(true);
    try {
      await buildTailoredCvBody();
      await refreshData();
    } catch (err) {
      const message = getMessage(err, 'Failed to generate tailored CV');
      setError(message);
      toast(message, 'error');
    } finally {
      setGeneratingCv(false);
    }
  };

  const handleGenerateCl = async () => {
    if (aiLocked) {
      const message = 'Upgrade your plan to generate AI content.';
      setError(message);
      toast(message, 'error');
      return;
    }

    setGeneratingCl(true);
    try {
      const current = data?.materials.tailored_cv ? data : await refreshData();
      let tailoredCvText = current?.materials.tailored_cv?.content?.trim() ?? '';

      if (!tailoredCvText) {
        const execute = await buildTailoredCvBody();
        tailoredCvText = execute.section_edits
          .map((edit) => `## ${edit.section_name}\n${edit.rewritten_text}`)
          .join('\n\n')
          .trim();
      }

      if (!tailoredCvText) {
        throw new Error('Generate a tailored CV before generating a cover letter.');
      }

      await tailorCoverLetter(jobId, tailoredCvText);
      await refreshData();
    } catch (err) {
      const message = getMessage(err, 'Failed to generate tailored cover letter');
      setError(message);
      toast(message, 'error');
    } finally {
      setGeneratingCl(false);
    }
  };

  const handleDownload = async (materialId: string, filename: string) => {
    try {
      const blob = await tailorExport(materialId, 'pdf');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      const message = getMessage(err, 'Export failed. Please try again.');
      setError(message);
      toast(message, 'error');
    }
  };

  const getEffectiveApplyTarget = () => {
    const applyUrl = data?.job.apply_url?.trim();
    const sourceUrl = data?.job.source_url?.trim();
    const isLinkedInPost = Boolean(
      sourceUrl && (sourceUrl.includes('linkedin.com') || data?.job.source === 'linkedin'),
    );

    if (applyUrl) {
      return { url: applyUrl, label: 'Open application' };
    }

    if (sourceUrl) {
      if (isLinkedInPost) {
        let finalUrl = sourceUrl;
        if (data?.job.ats_system !== 'Easy Apply') {
          if (data?.job.source_id) {
            finalUrl = `https://www.linkedin.com/jobs/view/${data.job.source_id}/?apply=yes`;
          } else {
            try {
              const u = new URL(finalUrl);
              u.searchParams.set('apply', 'yes');
              finalUrl = u.toString();
            } catch (e) {}
          }
        }
        return {
          url: finalUrl,
          label: data?.job.ats_system === 'Easy Apply' ? 'Open LinkedIn application' : 'Open application',
        };
      }

      return { url: sourceUrl, label: 'Open job post' };
    }

    return { url: undefined, label: 'No application link' };
  };

  const handleLaunchAts = () => {
    const { url } = getEffectiveApplyTarget();
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleMarkApplied = async () => {
    setMarkingApplied(true);
    try {
      await createApplication(jobId);
      onStatusChange(jobId, 'applied');
      router.push('/documents?view=applications');
      onClose();
    } catch (err) {
      const message = getMessage(err, 'Failed to mark as applied');
      setError(message);
      toast(message, 'error');
    } finally {
      setMarkingApplied(false);
    }
  };

  const applyTarget = getEffectiveApplyTarget();
  const effectivePitch = pitch ?? data?.pitch ?? null;

  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] animate-fade-in" onClick={onClose} aria-hidden="true" />

      <div
        ref={dialogRef}
        className={cn(
          'fixed right-0 top-0 z-50 flex h-full w-full max-w-xl flex-col',
          'border-l border-border bg-surface shadow-floating animate-slide-in-right',
        )}
        role="dialog"
        aria-modal="true"
        aria-label="Apply Assistant"
        tabIndex={-1}
      >
        <div className="border-b border-border bg-surface px-5 py-5">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Badge colorClass={score.colorClass} bgClass={score.bgClass} borderClass={score.borderClass}>
                  {matchScore}
                </Badge>
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-text-tertiary">Apply Assistant</span>
              </div>
              <h2 className="mt-3 truncate text-xl font-semibold tracking-tight text-text-primary">
                {data?.job.title || 'Loading job'}
              </h2>
              <p className="mt-1 text-sm text-text-secondary">{data?.job.company_name}</p>
              {data && (
                <p className="mt-1 text-xs font-mono text-text-tertiary">
                  DEBUG: source={data.job.source} | ats={data.job.ats_system} | url={applyTarget.url}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-2 text-text-tertiary transition-colors hover:bg-surface-raised hover:text-text-primary"
              aria-label="Close"
            >
              <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto bg-background p-5">
          {aiLocked && lockReason === 'no_credits' && (
            <div className="rounded-2xl border border-warning/20 bg-warning/10 px-4 py-3 text-sm text-warning">
              You’re out of AI credits. Upgrade or add credits to generate CVs, cover letters, and pitches.
            </div>
          )}

          {loading && (
            <div className="flex items-center justify-center py-8">
              <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </div>
          )}

          {error && (
            <Card padding="md" className="border-danger/20 bg-danger-muted text-sm text-danger">
              {error}
            </Card>
          )}

          {data && (
            <>
              <div className="grid gap-4">
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant={data.materials.tailored_cv ? 'primary' : 'secondary'}
                    className="flex-1"
                    loading={generatingCv}
                    disabled={aiLocked && !data.materials.tailored_cv}
                    onClick={data.materials.tailored_cv ? () => handleDownload(data.materials.tailored_cv!.id, 'tailored-cv.pdf') : handleGenerateCv}
                  >
                    {generatingCv ? 'Generating…' : data.materials.tailored_cv ? 'Download Tailored CV' : 'Generate Tailored CV'}
                  </Button>

                  <Button
                    size="sm"
                    variant={data.materials.cover_letter ? 'primary' : 'secondary'}
                    className="flex-1"
                    loading={generatingCl}
                    disabled={aiLocked && !data.materials.cover_letter}
                    onClick={data.materials.cover_letter ? () => handleDownload(data.materials.cover_letter!.id, 'tailored-cover-letter.pdf') : handleGenerateCl}
                  >
                    {generatingCl ? 'Generating…' : data.materials.cover_letter ? 'Download Cover Letter' : 'Generate Cover Letter'}
                  </Button>
                </div>

                <Card padding="md" className="space-y-3 bg-surface-raised">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-text-tertiary">Pitch</p>
                      <p className="mt-1 text-sm text-text-secondary">A short answer you can use when the app asks “why this role?”</p>
                    </div>
                    <Button size="sm" variant="secondary" loading={pitchLoading} onClick={handleGeneratePitch}>
                      {effectivePitch ? 'Regenerate' : 'Generate pitch'}
                    </Button>
                  </div>
                  <CopyBlock
                    label="Why this role?"
                    content={effectivePitch ?? ''}
                    placeholder="Generate a pitch tailored to this job."
                  />
                </Card>
              </div>

              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-text-tertiary">Copy to ATS form</h3>
                <div className="space-y-3">
                  <CopyBlock
                    label="Professional summary"
                    content={data.profile.summary}
                    placeholder="Add a summary in Profile settings."
                  />
                  <CopyBlock label="Key skills" content={data.profile.skills.join(', ')} />
                  {data.profile.linkedin_url && <CopyBlock label="LinkedIn" content={data.profile.linkedin_url} />}
                  {data.profile.portfolio_url && <CopyBlock label="Portfolio" content={data.profile.portfolio_url} />}
                  {data.materials.cover_letter && <CopyBlock label="Cover letter text" content={data.materials.cover_letter.content} />}
                </div>
              </div>

              {!data.materials.tailored_cv && (
                <div className="rounded-2xl border border-border bg-surface-raised px-4 py-3 text-sm text-text-secondary">
                  Generate a tailored CV first to unlock the strongest cover letter output.
                </div>
              )}
            </>
          )}
        </div>

        <div className="border-t border-border bg-surface px-5 py-4">
          <div className="flex items-center gap-2">
            <Button variant="primary" className="flex-1" onClick={handleLaunchAts} disabled={!applyTarget.url}>
              {applyTarget.label}
            </Button>
            <Button variant="secondary" size="sm" loading={markingApplied} onClick={handleMarkApplied}>
              Mark applied
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
