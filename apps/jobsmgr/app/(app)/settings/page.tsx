'use client';

import { useEffect, useState, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { getProfile, updateProfile, triggerScan, previewAlfredLink, linkAlfred, getAlfredLinkStatus, unlinkAlfred, type AlfredLinkPreview, type AlfredLinkStatus, type TriggerScanResult } from '@/lib/api';
import type { UserProfile } from '@/lib/types';
import { AccountTabs } from '@/components/layout/AccountTabs';
import { NotificationStrategyCard, type PushMode } from '@/components/pwa/NotificationStrategyCard';
import { NotificationsCard } from '@/components/pwa/NotificationsCard';
import { TokenUsageGauge } from '@/components/settings/TokenUsageGauge';
import { JobBoardsCard } from '@/components/settings/JobBoardsCard';
import { ScoringSignalsCard } from '@/components/settings/ScoringSignalsCard';
import { EmailDigestCard } from '@/components/settings/EmailDigestCard';
import { AutoScanSchedulerCard } from '@/components/settings/AutoScanSchedulerCard';
import { ScanDebugCard } from '@/components/settings/ScanDebugCard';
import { clearScanActivity, setScanActivity } from '@/lib/scan-activity';

function AlfredConnectionPanel() {
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<AlfredLinkPreview | null>(null);
  const [previewCode, setPreviewCode] = useState('');
  const [connection, setConnection] = useState<AlfredLinkStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'link' | 'unlink' | null>(null);
  const [message, setMessage] = useState<{ kind: 'error' | 'success' | 'info'; text: string } | null>(null);

  const normalizedCode = code.trim().toLowerCase();
  const validCode = /^[a-f0-9]{64}$/.test(normalizedCode);

  useEffect(() => {
    let active = true;
    getAlfredLinkStatus()
      .then((status) => {
        if (active) setConnection(status);
      })
      .catch(() => {
        if (active) setStatusError(true);
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => { active = false; };
  }, []);

  function handleCodeChange(value: string) {
    setCode(value.replace(/[^a-fA-F0-9]/g, '').slice(0, 64));
    setPreview(null);
    setPreviewCode('');
    setMessage(null);
  }

  async function handlePreview() {
    setBusy('preview');
    setPreview(null);
    setPreviewCode('');
    setMessage(null);
    try {
      const result = await previewAlfredLink(normalizedCode);
      setPreview(result);
      setPreviewCode(normalizedCode);
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error
        ? (error as { status?: number }).status
        : undefined;
      setMessage(status === 404
        ? { kind: 'info', text: 'Alfred code preview is not available yet. Please try again after the Alfred connection service is updated.' }
        : error instanceof TypeError
          ? { kind: 'error', text: 'Network error. Please try again.' }
          : { kind: 'error', text: 'Could not verify this Alfred code. Check that it is current and try again.' });
    } finally {
      setBusy(null);
    }
  }

  async function handleLink() {
    if (!preview || previewCode !== normalizedCode) return;
    setBusy('link');
    setMessage(null);
    try {
      const result = await linkAlfred(normalizedCode);
      if (!result.linked) {
        setMessage({ kind: 'error', text: 'Alfred did not confirm the connection. Please try again.' });
        return;
      }
      setPreview(null);
      setPreviewCode('');
      setCode('');
      setConnection({ linked: true, alfred_user_id: result.alfred_user_id, alfred_display_name: preview.alfred_display_name, alfred_org_id: result.alfred_org_id });
      setMessage({ kind: 'success', text: 'Your Job Scout profile is now connected to Alfred.' });
    } catch (error) {
      const status = error && typeof error === 'object' && 'status' in error
        ? (error as { status?: number }).status
        : undefined;
      setMessage(status === 409
        ? { kind: 'error', text: 'This Job Scout profile is already linked to a different Alfred identity, or this Alfred identity is linked elsewhere. No changes were made.' }
        : error instanceof TypeError
          ? { kind: 'error', text: 'Network error. Please try again.' }
          : { kind: 'error', text: 'Could not connect Alfred. The code may have expired or already been used.' });
    } finally {
      setBusy(null);
    }
  }

  async function handleUnlink() {
    if (!connection?.linked) return;
    setBusy('unlink');
    setMessage(null);
    try {
      await unlinkAlfred();
      setConnection({ linked: false, alfred_user_id: null, alfred_display_name: null, alfred_org_id: null });
      setConfirmUnlink(false);
      setMessage({ kind: 'success', text: 'Alfred has been unlinked from this Job Scout profile.' });
    } catch (error) {
      setMessage({
        kind: 'error',
        text: error instanceof TypeError ? 'Network error. Please try again.' : 'Could not unlink Alfred. Please try again.',
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card padding="lg">
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-text-primary">Connect Alfred</h2>
          <p className="mt-1 text-sm text-text-secondary">
            Enter the one-time pairing code provided in Alfred. Your Job Scout sign-in remains in effect.
          </p>
        </div>

        <div className="rounded-md border border-border bg-background/50 p-4">
          {statusLoading ? (
            <p className="text-sm text-text-secondary">Checking Alfred connection…</p>
          ) : statusError ? (
            <p className="text-sm text-danger">Could not load Alfred connection status.</p>
          ) : connection?.linked ? (
            <div className="space-y-3">
              <div>
                <p className="text-sm font-semibold text-text-primary">This Job Scout profile is linked to Alfred.</p>
                <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-text-tertiary">Alfred user</dt>
                    <dd className="break-all text-text-primary">{connection.alfred_display_name ?? connection.alfred_user_id ?? 'Identifier withheld'}</dd>
                  </div>
                  <div>
                    <dt className="text-text-tertiary">Alfred organization</dt>
                    <dd className="break-all font-mono text-text-primary">{connection.alfred_org_id ?? 'Not provided'}</dd>
                  </div>
                </dl>
              </div>
              {!confirmUnlink ? (
                <Button type="button" variant="secondary" size="sm" disabled={busy !== null} onClick={() => setConfirmUnlink(true)}>
                  Unlink Alfred
                </Button>
              ) : (
                <div className="space-y-3" role="group" aria-label="Confirm Alfred unlink">
                  <p className="text-sm text-text-secondary">Unlink Alfred from this Job Scout profile?</p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="danger" size="sm" loading={busy === 'unlink'} disabled={busy !== null} onClick={handleUnlink}>
                      Confirm unlink
                    </Button>
                    <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => setConfirmUnlink(false)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-text-secondary">This Job Scout profile is not linked to Alfred.</p>
          )}
        </div>

        <label className="block space-y-2">
          <span className="text-sm font-medium text-text-primary">Alfred pairing code</span>
          <input
            type="text"
            inputMode="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            value={code}
            onChange={(event) => handleCodeChange(event.target.value)}
            placeholder="Paste pairing code"
            aria-label="Alfred pairing code"
            className="w-full rounded-md border border-border bg-background px-3 py-2 font-mono text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
        </label>

        <Button type="button" variant="secondary" size="sm" loading={busy === 'preview'} disabled={!validCode || busy !== null} onClick={handlePreview}>
          Preview Alfred connection
        </Button>

        {message && (
          <p role="status" className={`text-sm ${message.kind === 'success' ? 'text-success' : message.kind === 'info' ? 'text-text-secondary' : 'text-danger'}`}>
            {message.text}
            {message.kind === 'success' && (
              <> <a href="https://app.jobsmgr.pro" className="font-semibold underline underline-offset-2">Open Job Scout</a></>
            )}
          </p>
        )}

        {preview && previewCode === normalizedCode && (
          <div className="space-y-4 rounded-md border border-border bg-background/50 p-4">
            <div>
              <h3 className="text-sm font-semibold text-text-primary">Confirm Alfred identity</h3>
              <p className="mt-1 text-sm text-text-secondary">Review this identity before linking your accounts.</p>
            </div>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-text-tertiary">Alfred user</dt>
                <dd className="break-all text-text-primary">{preview.alfred_display_name ?? 'Verified Alfred user'}</dd>
                <dd className="break-all font-mono text-xs text-text-secondary">{preview.alfred_user_id ?? 'Identifier withheld'}</dd>
              </div>
              <div>
                <dt className="text-text-tertiary">Alfred organization</dt>
                <dd className="break-all font-mono text-text-primary">{preview.alfred_org_id ?? 'Organization not provided'}</dd>
              </div>
            </dl>
            <p className="text-sm text-text-secondary">Confirm to link this Alfred identity to the Job Scout account you are currently signed into.</p>
            <Button type="button" variant="primary" size="sm" loading={busy === 'link'} disabled={busy !== null} onClick={handleLink}>
              Confirm and link Alfred account
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

export default function SettingsPage() {
  const { isLoading: authLoading } = useRequireAuth();
  const { toast: addToast } = useToast();
  const t = useTranslations('profile');

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanStep, setScanStep] = useState('');
  const [scanMessage, setScanMessage] = useState('');
  const [scanResult, setScanResult] = useState<TriggerScanResult | null>(null);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    async function load() {
      try {
        const p = await getProfile();
        if (!cancelled) setProfile(p);
      } catch (err) {
        if (cancelled) return;
        const msg = err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Failed to load settings.';
        addToast(msg, 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [addToast, authLoading]);

  // Merge-aware save for the single `preferences` object so Scoring Signals and
  // Notification Strategy auto-saves don't clobber each other.
  const savePreferences = useCallback(
    async (partial: { disabled_signals?: string[]; notification_strategy?: { push_mode: PushMode }; auto_scan_frequency?: string }) => {
      if (!profile) return;
      const current = (profile.preferences as Record<string, unknown>) ?? {};
      const merged = { ...current, ...partial };
      try {
        const updated = await updateProfile({ preferences: merged });
        setProfile(updated);
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Failed to save settings.';
        addToast(msg, 'error');
      }
    },
    [profile, addToast],
  );

  const pushMode: PushMode = (() => {
    const strategy = (profile?.preferences as Record<string, unknown>)?.notification_strategy as Record<string, unknown> | undefined;
    const mode = strategy?.push_mode;
    return mode === 'high_signal' || mode === 'digest_only' || mode === 'off' ? mode : 'high_signal';
  })();

  async function handleRunScan() {
    setScanning(true);
    setScanMessage('');
    setScanResult(null);
    setScanActivity('running');
    try {
      const result = await triggerScan((step, status) => {
        if (status === 'running') setScanStep(step);
      });
      setScanResult(result);
      setScanMessage(result.jobs_found === 0
        ? 'Scan completed, but 0 jobs were found.'
        : `${result.message || 'Scan complete'} (${result.jobs_found} jobs found)`);
      setScanStep('');
      addToast(t('scanComplete'), 'success');
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to run scan.';
      setScanMessage(msg);
      addToast(msg, 'error');
    } finally {
      clearScanActivity();
      setScanning(false);
    }
  }

  if (authLoading || loading) {
    return (
      <div className="p-6 max-w-dashboard mx-auto space-y-6">
        <Skeleton className="h-7 w-40 mb-2" />
        <Skeleton className="h-10 w-64" />
        {[0, 1, 2].map((i) => (
          <Card key={i} padding="lg">
            <Skeleton className="h-5 w-40 mb-4" />
            <Skeleton className="h-24 w-full" />
          </Card>
        ))}
      </div>
    );
  }

  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_top_left,var(--accent-muted),transparent_30%),radial-gradient(circle_at_top_right,rgba(240,194,101,0.07),transparent_28%),linear-gradient(to_bottom,rgba(255,255,255,0.025),transparent_22%)]" />
      <div className="p-6 max-w-dashboard mx-auto space-y-6 animate-fade-in">
      <Card padding="none" className="relative overflow-hidden border-border/70 bg-surface/80 backdrop-blur-xl shadow-card">
        <div className="absolute inset-0 bg-[linear-gradient(135deg,var(--accent-muted),transparent_40%,rgba(240,194,101,0.06))]" />
        <div className="relative grid gap-6 p-6 md:grid-cols-[1fr_auto] md:items-end">
          <div className="space-y-3">
            <div className="inline-flex items-center gap-2 rounded-full border border-border bg-background/60 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-text-tertiary">
              <span className="h-2 w-2 rounded-full bg-success" />
              Control Panel
            </div>
            <div>
              <h1 className="text-3xl font-semibold tracking-tight text-text-primary md:text-4xl">Settings</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-text-secondary md:text-base">
                Tune the discovery engine, scoring model, notifications, and connected tools from one operational surface.
              </p>
            </div>
          </div>
          <Button type="button" variant="primary" size="sm" loading={scanning} onClick={handleRunScan}>
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
              <path d="M14 8A6 6 0 114.8 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
              <path d="M4.8 1v3h3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {scanning ? (scanStep || t('scanning')) : 'Run scan'}
          </Button>
        </div>
      </Card>

      <AccountTabs />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <div className="space-y-6">
          <ScanDebugCard scanResult={scanResult} scanStep={scanStep} scanMessage={scanMessage} scanning={scanning} />
          <TokenUsageGauge />
          <JobBoardsCard profile={profile} onSaved={setProfile} />
        </div>

        <div className="space-y-6">
          <AutoScanSchedulerCard profile={profile} savePreferences={savePreferences} />
          <ScoringSignalsCard profile={profile} savePreferences={savePreferences} />
          <NotificationStrategyCard
            value={pushMode}
            onChange={(mode) => savePreferences({ notification_strategy: { push_mode: mode } })}
          />
          <EmailDigestCard profile={profile} onSaved={setProfile} />
          <NotificationsCard />
          <AlfredConnectionPanel />
        </div>
      </div>
      </div>
    </div>
  );
}
