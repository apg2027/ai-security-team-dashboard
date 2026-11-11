'use client';

import { useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { generateComm, saveComm } from '@/lib/api';
import type { CommChannel, CommDocType, CommVariation, CommGenerateResponse } from '@/lib/types';
import { cn } from '@/lib/utils';
import { UpgradeGate } from '@/components/billing/UpgradeGate';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import { useModalA11y } from '@/hooks/useModalA11y';

// ── Channel config ──────────────────────────────────────────────────────────

const CHANNEL_CHAR_LIMITS: Record<CommChannel, number | null> = {
  email: null,
  linkedin_inmail: 1900,
  connection_request: 300,
};

const CHANNEL_LABELS: Record<CommChannel, string> = {
  email: 'Email',
  linkedin_inmail: 'LinkedIn InMail',
  connection_request: 'Connection Request',
};

const DOC_TYPE_LABELS: Record<CommDocType, string> = {
  outreach: 'Outreach',
  follow_up: 'Follow-up',
  thank_you: 'Thank You',
};

const DOC_TYPE_CHANNELS: Record<CommDocType, CommChannel[]> = {
  outreach: ['email', 'linkedin_inmail', 'connection_request'],
  follow_up: ['email', 'linkedin_inmail'],
  thank_you: ['email', 'linkedin_inmail'],
};

const TONE_LABELS: Record<string, string> = {
  direct_and_brief: 'Direct',
  value_focused: 'Value-focused',
  warm_and_personal: 'Warm',
};

// ── Placeholder highlighter ─────────────────────────────────────────────────

function HighlightedText({ text }: { text: string }) {
  const parts = text.split(/(\[[^\]]+\])/g);
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith('[') && part.endsWith(']') ? (
          <span key={i} className="bg-yellow-500/30 text-yellow-200 rounded px-0.5">
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

// ── Character counter ───────────────────────────────────────────────────────

function CharCounter({ text, limit }: { text: string; limit: number | null }) {
  if (!limit) return null;
  const count = text.length;
  const over = count > limit;
  return (
    <span className={cn('text-xs', over ? 'text-danger font-medium' : 'text-text-tertiary')}>
      {count}/{limit}
    </span>
  );
}

// ── Variation view ──────────────────────────────────────────────────────────

function VariationView({
  variation,
  channel,
  onCopy,
}: {
  variation: CommVariation;
  channel: CommChannel;
  onCopy: (text: string) => void;
}) {
  const limit = CHANNEL_CHAR_LIMITS[channel];

  const fullText = [
    variation.subject ? `Subject: ${variation.subject}` : null,
    variation.greeting,
    variation.body,
    variation.sign_off,
  ]
    .filter(Boolean)
    .join('\n\n');

  return (
    <div className="space-y-3">
      {variation.subject && (
        <div>
          <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1">
            Subject
          </label>
          <p className="text-sm text-text-primary bg-background rounded-lg px-3 py-2 border border-card-border">
            <HighlightedText text={variation.subject} />
          </p>
        </div>
      )}

      {variation.greeting && (
        <div>
          <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1">
            Greeting
          </label>
          <p className="text-sm text-text-primary bg-background rounded-lg px-3 py-2 border border-card-border">
            <HighlightedText text={variation.greeting} />
          </p>
        </div>
      )}

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide">
            Body
          </label>
          <CharCounter text={variation.body} limit={limit} />
        </div>
        <p className="text-sm text-text-primary bg-background rounded-lg px-3 py-2 border border-card-border whitespace-pre-wrap">
          <HighlightedText text={variation.body} />
        </p>
      </div>

      {variation.sign_off && (
        <div>
          <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1">
            Sign-off
          </label>
          <p className="text-sm text-text-primary bg-background rounded-lg px-3 py-2 border border-card-border">
            <HighlightedText text={variation.sign_off} />
          </p>
        </div>
      )}

      <div className="flex justify-end">
        <Button size="sm" variant="secondary" onClick={() => onCopy(fullText)}>
          Copy All
        </Button>
      </div>
    </div>
  );
}

// ── Main Modal ──────────────────────────────────────────────────────────────

interface GenerateDocModalProps {
  jobId: string;
  jobTitle: string;
  companyName: string;
  docType: CommDocType;
  recipientName?: string;
  recipientRole?: string;
  discussionTopic?: string;
  appliedDate?: string;
  onClose: () => void;
  onSaved?: () => void;
}

export function GenerateDocModal({
  jobId,
  jobTitle,
  companyName,
  docType,
  recipientName: initialRecipientName,
  recipientRole: initialRecipientRole,
  discussionTopic: initialDiscussionTopic,
  appliedDate,
  onClose,
  onSaved,
}: GenerateDocModalProps) {
  const dialogRef = useModalA11y(onClose);
  const { isLocked, loading: billingLoading, lockReason } = useBillingStatus();
  const availableChannels = DOC_TYPE_CHANNELS[docType];
  const [channel, setChannel] = useState<CommChannel>(availableChannels[0]);
  const [recipientName, setRecipientName] = useState(initialRecipientName ?? '');
  const [recipientRole, setRecipientRole] = useState(initialRecipientRole ?? '');
  const [discussionTopic, setDiscussionTopic] = useState(initialDiscussionTopic ?? '');
  const [tone, setTone] = useState<'formal' | 'casual'>('formal');

  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CommGenerateResponse | null>(null);
  const [activeVariation, setActiveVariation] = useState(0);
  const [copied, setCopied] = useState(false);
  const aiLocked = isLocked || billingLoading;

  const handleGenerate = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await generateComm({
        job_listing_id: jobId,
        document_type: docType,
        channel,
        inputs: {
          recipient_name: recipientName || undefined,
          recipient_role: recipientRole || undefined,
          tone,
          discussion_topic: discussionTopic || undefined,
          applied_date: appliedDate || undefined,
        },
      });
      setResult(resp);
      setActiveVariation(0);
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Generation failed';
      setError(message);
      toast(message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (!result) return;
    const chosenVariation = result.variations[activeVariation];
    if (!chosenVariation) return;
    setSaving(true);
    try {
      await saveComm({
        job_listing_id: jobId,
        document_type: docType,
        channel,
        variation: chosenVariation,
      });
      onSaved?.();
      onClose();
    } catch (err) {
      setError(
        err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Save failed'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/60 z-40"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <Card
          ref={dialogRef}
          padding="none"
          className="w-full max-w-lg max-h-[85vh] overflow-y-auto bg-surface border border-card-border shadow-xl"
          role="dialog"
          aria-modal="true"
          aria-label={`Generate ${DOC_TYPE_LABELS[docType]}`}
          tabIndex={-1}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-5 py-4 border-b border-card-border">
            <div>
              <h2 className="text-base font-semibold text-text-primary">
                Generate {DOC_TYPE_LABELS[docType]}
              </h2>
              <p className="text-xs text-text-secondary mt-0.5">
                {jobTitle} at {companyName}
              </p>
            </div>
            <button
              onClick={onClose}
              className="p-1 rounded-md hover:bg-card-hover text-text-tertiary hover:text-text-primary"
              aria-label="Close"
            >
              <svg className="w-5 h-5" viewBox="0 0 20 20" fill="none">
                <path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {/* Body */}
          <div className="px-5 py-4 space-y-4">
            {!result ? (
              <>
                {/* Channel selector */}
                <div>
                  <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1.5">
                    Channel
                  </label>
                  <div className="flex flex-wrap gap-1 rounded-lg bg-card border border-card-border p-1">
                    {availableChannels.map((ch) => (
                      <button
                        key={ch}
                        onClick={() => setChannel(ch)}
                        className={cn(
                          'flex-1 px-3 py-1.5 rounded-md text-xs font-medium transition-all min-w-0',
                          channel === ch
                            ? 'bg-primary text-primary-foreground shadow'
                            : 'text-text-tertiary hover:text-text-primary hover:bg-card-hover'
                        )}
                      >
                        {CHANNEL_LABELS[ch]}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Recipient */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1">
                      Recipient name
                    </label>
                    <input
                      type="text"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder="Optional"
                      className="w-full rounded-lg bg-background border border-card-border text-text-primary text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50 placeholder:text-text-tertiary"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1">
                      Their role
                    </label>
                    <input
                      type="text"
                      value={recipientRole}
                      onChange={(e) => setRecipientRole(e.target.value)}
                      placeholder="e.g. Hiring Manager"
                      className="w-full rounded-lg bg-background border border-card-border text-text-primary text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50 placeholder:text-text-tertiary"
                    />
                  </div>
                </div>

                {/* Discussion topic (thank_you) */}
                {docType === 'thank_you' && (
                  <div>
                    <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1">
                      Something you discussed
                    </label>
                    <input
                      type="text"
                      value={discussionTopic}
                      onChange={(e) => setDiscussionTopic(e.target.value)}
                      placeholder="e.g. The Kubernetes migration project"
                      className="w-full rounded-lg bg-background border border-card-border text-text-primary text-sm px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/50 placeholder:text-text-tertiary"
                    />
                  </div>
                )}

                {/* Tone */}
                <div>
                  <label className="block text-xs font-medium text-text-tertiary uppercase tracking-wide mb-1.5">
                    Tone
                  </label>
                  <div className="flex gap-2">
                    {(['formal', 'casual'] as const).map((t) => (
                      <button
                        key={t}
                        onClick={() => setTone(t)}
                        className={cn(
                          'px-4 py-1.5 rounded-md text-xs font-medium border transition-all',
                          tone === t
                            ? 'bg-primary-muted border-primary/30 text-primary'
                            : 'border-card-border text-text-tertiary hover:text-text-primary hover:bg-card-hover'
                        )}
                      >
                        {t.charAt(0).toUpperCase() + t.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Error */}
                {error && (
                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-danger-muted border border-danger/20">
                    <p className="text-xs text-danger">{error}</p>
                  </div>
                )}
                {aiLocked && lockReason === 'no_credits' && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
                    You’re out of AI credits. Upgrade or add credits to generate this document.
                  </div>
                )}

                {/* Generate button */}
                <UpgradeGate isLocked={isLocked} isLoading={billingLoading} featureName="AI document generation">
                  <Button
                    className="w-full"
                    onClick={handleGenerate}
                    loading={loading}
                    disabled={loading}
                  >
                    {loading ? 'Generating 3 variations...' : 'Generate'}
                  </Button>
                </UpgradeGate>
              </>
            ) : (
              <>
                {/* Variation tabs — flex-wrap for mobile */}
                <div className="flex flex-wrap gap-1 rounded-lg bg-card border border-card-border p-1">
                  {result.variations.map((v, i) => (
                    <button
                      key={i}
                      onClick={() => setActiveVariation(i)}
                      className={cn(
                        'flex-1 px-3 py-1.5 rounded-md text-xs font-medium transition-all min-w-[80px]',
                        activeVariation === i
                          ? 'bg-primary text-primary-foreground shadow'
                          : 'text-text-tertiary hover:text-text-primary hover:bg-card-hover'
                      )}
                    >
                      {TONE_LABELS[v.tone] ?? v.tone}
                    </button>
                  ))}
                </div>

                {/* Active variation */}
                {result.variations[activeVariation] && (
                  <VariationView
                    variation={result.variations[activeVariation]}
                    channel={channel}
                    onCopy={handleCopy}
                  />
                )}

                {copied && (
                  <p className="text-xs text-success text-center">Copied to clipboard</p>
                )}

                {/* Footer actions */}
                <div className="flex items-center justify-between pt-2 border-t border-card-border">
                  <Button variant="ghost" size="sm" onClick={() => setResult(null)}>
                    Regenerate
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={onClose}>
                      Close
                    </Button>
                    <Button size="sm" onClick={handleSave} loading={saving} disabled={saving}>
                      Save to Documents
                    </Button>
                  </div>
                </div>
              </>
            )}
          </div>
        </Card>
      </div>
    </>
  );
}
