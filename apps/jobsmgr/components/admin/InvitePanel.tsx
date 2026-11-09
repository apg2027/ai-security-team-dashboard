'use client';

import { useState, useEffect } from 'react';
import { sendBetaInvites, getRecentInvites } from '@/lib/api';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';

interface RecentInvite {
  email: string;
  invited_at: string;
  used_at: string | null;
  expires_at: string | null;
  status: string;
  plan: string;
  credits_limit: number;
}

function EmailBadge({ email, status }: { email: string; status: 'sent' | 'skipped' | 'failed' }) {
  const styles = {
    sent: 'bg-success/10 border-success/30 text-success',
    skipped: 'bg-warning/10 border-warning/30 text-warning',
    failed: 'bg-danger/10 border-danger/30 text-danger',
  };
  const icons = {
    sent: (
      <svg className="w-3 h-3 shrink-0" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
    skipped: (
      <svg className="w-3 h-3 shrink-0" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M6 2v4M6 8.5v.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
    failed: (
      <svg className="w-3 h-3 shrink-0" viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    ),
  };

  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-mono ${styles[status]}`}>
      {icons[status]}
      <span className="truncate max-w-[220px]">{email}</span>
    </span>
  );
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === 'used'
      ? 'bg-success/10 border-success/30 text-success'
      : status === 'pending'
        ? 'bg-primary/10 border-primary/30 text-primary'
        : status === 'expired'
          ? 'bg-text-tertiary/10 border-card-border text-text-tertiary'
          : 'bg-danger/10 border-danger/30 text-danger';
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium ${tone}`}>{status}</span>;
}

interface SendResult {
  sent: string[];
  skipped: string[];
  failed: string[];
  invite_urls: Record<string, string>;
}

export function InvitePanel() {
  const [emailInput, setEmailInput] = useState('');
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<SendResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recentInvites, setRecentInvites] = useState<RecentInvite[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);

  useEffect(() => {
    getRecentInvites()
      .then(setRecentInvites)
      .catch(() => setRecentInvites([]))
      .finally(() => setRecentLoading(false));
  }, []);

  function parseEmails(raw: string): string[] {
    return raw
      .split(/[\n,]+/)
      .map(e => e.trim().toLowerCase())
      .filter(e => e.length > 0 && e.includes('@'));
  }

  async function handleSend() {
    const emails = parseEmails(emailInput);
    if (emails.length === 0) return;

    setSending(true);
    setResult(null);
    setError(null);

    try {
      const res = await sendBetaInvites(emails);
      setResult(res);
      if (res.sent.length > 0) {
        setEmailInput('');
      }
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to send invites';
      setError(msg);
    } finally {
      setSending(false);
    }
  }

  const emailCount = parseEmails(emailInput).length;
  const hasInput = emailCount > 0;

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-5 border-card-border/80 bg-card/95">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Growth</p>
            <h2 className="text-sm font-semibold tracking-tight text-text-primary">Invites</h2>
            <p className="text-xs text-text-secondary">Hand-pick who gets access to the private beta.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge className="bg-primary/10 text-primary">{emailCount} queued</Badge>
            <Badge className="bg-background/80 text-text-secondary">{recentInvites.length} recent</Badge>
          </div>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="invite-emails" className="text-xs font-medium text-text-secondary">
              Email addresses
              {hasInput && (
                <span className="ml-2 text-primary tabular-nums">{emailCount} {emailCount === 1 ? 'address' : 'addresses'} detected</span>
              )}
            </label>
            <Textarea
              id="invite-emails"
              label=""
              value={emailInput}
              onChange={e => {
                setEmailInput(e.target.value);
                setResult(null);
                setError(null);
              }}
              rows={6}
              placeholder="Enter email addresses, one per line or comma-separated"
              className="font-mono"
              disabled={sending}
              aria-describedby={error ? 'invite-error' : undefined}
            />
          </div>

          <div className="flex items-center gap-3">
            <Button
              onClick={handleSend}
              disabled={!hasInput || sending}
              className="rounded-xl"
              aria-busy={sending}
            >
              {sending ? (
                <>
                  <svg className="w-4 h-4 animate-spin" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle className="opacity-25" cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="2" />
                    <path className="opacity-75" d="M14 8a6 6 0 0 0-6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  </svg>
                  Sending…
                </>
              ) : (
                <>
                  <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M2 8l5 5 7-7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M14 2L2 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                  Send Invites
                </>
              )}
            </Button>
            {result && !sending && (
              <p className="text-xs text-text-secondary">
                <span className="text-success font-medium">{result.sent.length} sent</span>
                {result.skipped.length > 0 && (
                  <span className="ml-2 text-warning font-medium">{result.skipped.length} skipped</span>
                )}
                {result.failed.length > 0 && (
                  <span className="ml-2 text-danger font-medium">{result.failed.length} failed</span>
                )}
              </p>
            )}
          </div>

          {error && (
            <p id="invite-error" role="alert" className="rounded-xl border border-danger/20 bg-danger/10 px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
        </div>

        {/* Results breakdown */}
        {result && (result.sent.length > 0 || result.skipped.length > 0 || result.failed.length > 0) && (
          <div className="space-y-4 border-t border-card-border px-5 py-4" aria-live="polite" aria-label="Invite results">
            {result.sent.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-text-tertiary">
                  Sent ({result.sent.length})
                </p>
                <div className="flex flex-col gap-1.5">
                  {result.sent.map(email => (
                    <div key={email} className="flex items-center gap-2">
                      <EmailBadge email={email} status="sent" />
                      {result.invite_urls?.[email] && (
                        <button
                          onClick={() => navigator.clipboard.writeText(result.invite_urls[email])}
                          className="flex-shrink-0 text-xs font-medium text-primary hover:underline"
                          title="Copy invite link"
                        >
                          Copy link
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
            {result.skipped.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-text-tertiary">
                  Skipped — already invited ({result.skipped.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {result.skipped.map(email => (
                    <EmailBadge key={email} email={email} status="skipped" />
                  ))}
                </div>
              </div>
            )}
            {result.failed.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-text-tertiary">
                  Failed ({result.failed.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {result.failed.map(email => (
                    <EmailBadge key={email} email={email} status="failed" />
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card padding="lg" className="space-y-4 border-card-border/80 bg-card/95">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-text-primary">Recent invites</h3>
          <p className="mt-0.5 text-xs text-text-tertiary">Last 10 waitlist entries</p>
        </div>
        {recentLoading ? (
          <div className="p-5 space-y-2">
            {[1, 2, 3, 4].map(i => (
              <div key={i} className="h-11 animate-pulse rounded-2xl bg-card-hover" />
            ))}
          </div>
        ) : recentInvites.length === 0 ? (
          <div className="px-5 py-10 text-sm text-text-tertiary">No recent invites yet.</div>
        ) : (
          <div className="space-y-2">
            {recentInvites.map((invite, i) => (
              <div key={invite.email + i} className="rounded-2xl border border-card-border bg-background/70 p-4 transition-colors hover:bg-card-hover/70">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <p className="truncate font-mono text-sm text-text-primary">{invite.email}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <StatusPill status={invite.status} />
                      <Badge className="bg-background/80 text-text-secondary">{invite.plan}</Badge>
                    </div>
                  </div>
                  <div className="text-xs text-text-tertiary">
                    {invite.status === 'used' && invite.used_at
                      ? `Used ${new Date(invite.used_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
                      : invite.expires_at
                        ? `Expires ${new Date(invite.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`
                        : new Date(invite.invited_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
