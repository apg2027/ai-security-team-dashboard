'use client';

import React, { useEffect, useState } from 'react';
import { JourneyFlow } from '@/components/JourneyFlow';
import { HermesReviewPanel } from '@/components/HermesReviewPanel';
import { Button } from '@/components/ui/Button';
import { getProfile, updateProfile } from '@/lib/api';
import type { UserProfile } from '@/lib/types';

type InboxSyncStepProps = {
  profile: UserProfile;
  onBack: () => void;
  onNext: () => void;
  onProfileUpdated: (profile: UserProfile) => void;
};

export function InboxSyncStep({ profile, onBack, onNext, onProfileUpdated }: InboxSyncStepProps) {
  const forwardingAddress = profile.inbound_parse_token ? `parse+${profile.inbound_parse_token}@inbound.jobsmgr.pro` : '';
  const [copied, setCopied] = useState(false);
  const [consentAccepted, setConsentAccepted] = useState(Boolean(profile.inbox_sync_consent_at));
  const [savingConsent, setSavingConsent] = useState(false);
  const [syncError, setSyncError] = useState('');

  useEffect(() => {
    setConsentAccepted(Boolean(profile.inbox_sync_consent_at));
  }, [profile.inbox_sync_consent_at]);

  useEffect(() => {
    if (!profile.inbox_sync_consent_at || profile.inbox_sync_status === 'active') return;

    let cancelled = false;
    const refreshProfile = async () => {
      try {
        const latestProfile = await getProfile();
        if (!cancelled) onProfileUpdated(latestProfile);
      } catch {
        // Keep the current onboarding state; the extension will retry heartbeat separately.
      }
    };

    const interval = window.setInterval(refreshProfile, 5000);
    refreshProfile();

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [onProfileUpdated, profile.inbox_sync_consent_at, profile.inbox_sync_status]);

  async function copyAddress() {
    if (!forwardingAddress || typeof navigator === 'undefined') return;
    await navigator.clipboard?.writeText(forwardingAddress);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  async function enableSync() {
    if (!consentAccepted || savingConsent || profile.inbox_sync_consent_at) return;
    setSavingConsent(true);
    setSyncError('');
    try {
      const next = await updateProfile({
        inbox_sync_consent_at: new Date().toISOString(),
      });
      onProfileUpdated(next);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unable to save inbox sync consent.');
    } finally {
      setSavingConsent(false);
    }
  }

  const syncStatus = profile.inbox_sync_status ?? (profile.inbox_sync_consent_at ? 'pending' : 'disabled');
  const statusLabel =
    syncStatus === 'active'
      ? 'Active'
      : syncStatus === 'pending'
        ? 'Waiting for extension'
        : syncStatus === 'error'
          ? 'Needs attention'
          : 'Not enabled';

  const statusCopy =
    syncStatus === 'active'
      ? 'Extension connected and submitting inbox observations.'
      : syncStatus === 'pending'
        ? 'Consent recorded. Waiting for the extension to report an active connection.'
        : syncStatus === 'error'
          ? 'Extension reported an error. Refresh the extension session and try again.'
          : 'Inbox sync is off.';

  const lastSeen = profile.inbox_sync_last_seen_at
    ? new Date(profile.inbox_sync_last_seen_at).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : null;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/[0.08] shadow-[0_0_20px_rgba(139,92,246,0.15)]">
          <svg className="h-6 w-6 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h2 className="text-2xl font-extrabold tracking-tight text-text-primary sm:text-3xl">Connect LinkedIn inbox sync</h2>
        <p className="max-w-2xl text-base leading-relaxed text-text-secondary">
          Give explicit consent, keep the extension authenticated in its own session, and let it submit inbox observations directly to JobsMgr. Manual forwarding stays available as a fallback.
        </p>
      </div>

      <div className="rounded-2xl border border-border/70 bg-surface/65 p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-text-tertiary">Sync status</p>
            <h3 className="text-lg font-bold text-text-primary">{statusLabel}</h3>
            <p className="max-w-2xl text-sm leading-relaxed text-text-secondary">{statusCopy}</p>
          </div>
          <div
            className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${
              syncStatus === 'active'
                ? 'bg-success/10 text-success'
                : syncStatus === 'pending'
                  ? 'bg-primary/10 text-primary'
                  : syncStatus === 'error'
                    ? 'bg-danger/10 text-danger'
                    : 'bg-surface/80 text-text-tertiary'
            }`}
          >
            {syncStatus}
          </div>
        </div>
        {lastSeen && <p className="mt-3 text-xs text-text-tertiary">Last sync seen {lastSeen}</p>}
        {syncError && <p className="mt-3 text-sm text-danger">{syncError}</p>}
      </div>

      <div className="rounded-2xl border border-primary/30 bg-gradient-to-br from-surface/90 via-surface/60 to-primary/[0.08] p-6 shadow-[0_8px_32px_rgba(139,92,246,0.18)]">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <span className={`flex h-2.5 w-2.5 rounded-full ${consentAccepted ? 'bg-success' : 'bg-primary'}`} />
              <p className="text-xs font-bold uppercase tracking-wider text-text-tertiary">Explicit consent required</p>
            </div>
            <h3 className="text-lg font-bold text-text-primary">Enable background inbox sync</h3>
            <p className="max-w-2xl text-sm leading-relaxed text-text-secondary">
              The extension reads LinkedIn message snippets only after you consent. It keeps the secret token inside the extension session and submits observations through the backend.
            </p>
            <label className="flex items-start gap-3 rounded-xl border border-border/70 bg-background/40 p-4 text-sm text-text-primary">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                checked={consentAccepted}
                onChange={(event) => setConsentAccepted(event.target.checked)}
                disabled={Boolean(profile.inbox_sync_consent_at) || savingConsent}
              />
              <span>I consent to JobsMgr receiving inbox observations from the browser extension for review queue processing.</span>
            </label>
          </div>
          <Button
            type="button"
            size="lg"
            variant={profile.inbox_sync_consent_at ? 'secondary' : 'primary'}
            onClick={enableSync}
            disabled={!consentAccepted || savingConsent || Boolean(profile.inbox_sync_consent_at)}
            className="shrink-0 font-semibold shadow-lg shadow-primary/20"
          >
            {profile.inbox_sync_consent_at ? 'Consent recorded' : savingConsent ? 'Saving…' : 'Enable sync'}
          </Button>
        </div>
      </div>

      <details className="group overflow-hidden rounded-2xl border border-border/70 bg-surface/40 backdrop-blur-sm transition-all hover:border-primary/40 hover:bg-surface/60 shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between p-5 text-sm font-semibold text-text-primary hover:text-primary">
          <span className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/20 bg-primary/10">
              <svg className="w-4 h-4 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 16v-4M12 8h.01" strokeLinecap="round" />
              </svg>
            </div>
            How it works
          </span>
          <svg className="w-5 h-5 text-text-tertiary transition-transform duration-300 group-open:rotate-180" viewBox="0 0 16 16" fill="none">
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="border-t border-border/50 bg-background/30 px-5 pb-5 pt-2">
          <JourneyFlow
            compact
            currentStep={2}
            title="What happens after consent?"
            subtitle="The extension observes LinkedIn messages, sends them through the backend, and the review queue updates from the stored event."
          />
        </div>
      </details>

      <details className="group overflow-hidden rounded-2xl border border-border/60 bg-surface/30 backdrop-blur-sm transition-all hover:border-border/80 shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between p-5 text-sm font-semibold text-text-secondary hover:text-text-primary">
          <span className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface/80">
              <svg className="w-4 h-4 text-text-tertiary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            Manual fallback
          </span>
          <svg className="w-5 h-5 text-text-tertiary transition-transform duration-300 group-open:rotate-180" viewBox="0 0 16 16" fill="none">
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="space-y-6 border-t border-border/50 bg-background/30 p-5">
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-text-tertiary">Your unique forwarding address</p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 break-all rounded-xl border border-border/80 bg-background px-4 py-3 font-mono text-sm font-semibold text-primary shadow-inner">
                {forwardingAddress || 'Forwarding address unavailable'}
              </code>
              <Button type="button" size="md" variant="secondary" onClick={copyAddress} disabled={!forwardingAddress}>
                {copied ? 'Copied' : 'Copy address'}
              </Button>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <h4 className="text-base font-bold tracking-tight text-text-primary">Manual instructions</h4>
              <p className="text-sm text-text-secondary">Use this only if the browser extension is not available.</p>
            </div>
            <div className="grid gap-4">
              {[
                {
                  step: '1',
                  title: 'Open LinkedIn messages',
                  body: 'Open the LinkedIn inbox thread you want JobsMgr to analyze.',
                  href: 'https://www.linkedin.com/messaging/',
                  action: 'Open LinkedIn messages',
                },
                {
                  step: '2',
                  title: 'Share the message',
                  body: 'Forward or copy the message into your email client.',
                  href: 'https://mail.google.com/mail/u/0/#inbox?compose=new',
                  action: 'Open email client',
                },
                {
                  step: '3',
                  title: 'Check the pipeline',
                  body: 'Paste the JobsMgr address and confirm the review item appears.',
                  href: '/pipeline',
                  action: 'Open pipeline',
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="relative flex flex-col gap-4 rounded-xl border border-border/70 bg-surface/40 p-4 backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex items-start gap-4">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-sm font-bold text-primary shadow-sm">
                      {item.step}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-text-primary">{item.title}</p>
                      <p className="mt-0.5 text-xs leading-normal text-text-secondary">{item.body}</p>
                    </div>
                  </div>
                  <a
                    href={item.href}
                    target={item.href.startsWith('http') ? '_blank' : undefined}
                    rel={item.href.startsWith('http') ? 'noreferrer' : undefined}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3.5 py-2 text-xs font-semibold text-text-primary shadow-sm transition-all duration-200 hover:border-primary/50 hover:bg-primary/10 hover:text-primary"
                  >
                    {item.action}
                  </a>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4 pt-2">
            <div>
              <h3 className="text-lg font-bold tracking-tight text-text-primary">JobsMgr Review Queue</h3>
              <p className="text-sm text-text-secondary">
                LinkedIn inbox observations become review items here after the backend dedupes them.
              </p>
            </div>
            <HermesReviewPanel />
          </div>

          <div className="flex items-center gap-4 rounded-2xl border border-warning/30 bg-warning/[0.08] px-5 py-4 text-sm text-warning/90 backdrop-blur-sm shadow-sm">
            <svg className="h-6 w-6 shrink-0 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.33 16c-.77 1.333.192 3 1.732 3z" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <p className="leading-relaxed">
              The extension still needs a logged-in session. Consent alone does not activate sync until the extension reports an active backend connection.
            </p>
          </div>

          <div className="flex items-center justify-between border-t border-border/40 pt-4">
            <Button variant="ghost" onClick={onBack} size="md" className="gap-2">
              <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Back
            </Button>
            <Button onClick={onNext} size="lg" className="gap-2 shadow-lg shadow-primary/20">
              Continue
              <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Button>
          </div>
        </div>
      </details>
    </div>
  );
}
