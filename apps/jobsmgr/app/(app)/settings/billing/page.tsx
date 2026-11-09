'use client';

import { useEffect, useState } from 'react';

import { useAuth } from '@/lib/auth';
import { apiFetch } from '@/lib/api';
import {
  createBoostPackCheckout,
  createBillingPortalSession,
  fetchBillingStatus,
  type BillingStatus,
} from '@/lib/billing';
import { CreditMeter } from '@/components/billing/CreditMeter';
import { CancellationModal } from '@/components/billing/CancellationModal';

const STATUS_LABELS: Record<string, string> = {
  trial: 'Free Trial',
  trial_expired: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  pro_unlimited: 'Max',
  paused: 'Paused',
  cancelled: 'Cancelled',
};

export default function BillingPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [showCancel, setShowCancel] = useState(false);

  useEffect(() => {
    if (isLoading || !isAuthenticated) return;

    fetchBillingStatus().then(setStatus).catch(console.error);
  }, [isAuthenticated, isLoading]);

  const handleManageBilling = async () => {
    const url = await createBillingPortalSession(window.location.href);
    window.location.href = url;
  };

  const handlePause = async () => {
    try {
      await apiFetch('/billing/pause', { method: 'POST' });
      fetchBillingStatus().then(setStatus).catch(console.error);
      setShowCancel(false);
    } catch (err) {
      console.error('Failed to pause subscription:', err);
    }
  };

  const handleBoostPack = async () => {
    const url = await createBoostPackCheckout(`${window.location.origin}/settings/billing?boosted=1`, window.location.href);
    window.location.href = url;
  };

  if (!status) return <div className="p-8 text-text-secondary">Loading...</div>;
  if (status.is_system_account) return <div className="p-8 text-text-secondary">System account - billing managed separately.</div>;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-6 py-10">
      {showCancel ? (
        <CancellationModal
          onPause={handlePause}
          onCancel={handleManageBilling}
          onClose={() => setShowCancel(false)}
        />
      ) : null}

      <div>
        <h1 className="text-2xl font-bold text-text-primary">Billing</h1>
      </div>

      <div className="space-y-4 rounded-2xl border border-border bg-surface p-6 shadow-card">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm text-text-secondary">Current plan</p>
            <p className="text-xl font-semibold text-text-primary">
              {STATUS_LABELS[status.subscription_status] ?? status.subscription_status}
            </p>
          </div>

          {['starter', 'pro', 'pro_unlimited', 'paused'].includes(status.subscription_status) ? (
            <button
              type="button"
              onClick={handleManageBilling}
              className="text-sm font-medium text-primary underline transition-colors hover:text-primary-hover"
            >
              Manage billing
            </button>
          ) : null}
        </div>

        {status.cycle_reset_date ? (
          <p className="text-sm text-text-tertiary">Credits reset on {new Date(status.cycle_reset_date).toLocaleDateString()}</p>
        ) : null}

        <CreditMeter
          used={status.credits_used}
          limit={status.credits_limit}
          boost={status.boost_credits}
          onBuyBoost={handleBoostPack}
        />
      </div>

      {['starter', 'pro'].includes(status.subscription_status) ? (
        <div className="space-y-3 rounded-2xl border border-border bg-surface p-6 shadow-card">
          <h2 className="font-semibold text-text-primary">Need more credits?</h2>
          <p className="text-sm text-text-secondary">Buy Boost Pack $10 - adds 50 credits instantly.</p>
          <button
            type="button"
            onClick={handleBoostPack}
            className="rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
          >
            Buy Boost Pack - $10
          </button>
        </div>
      ) : null}

      {status.subscription_status === 'trial_expired' ? (
        <div className="space-y-3 rounded-2xl border border-primary/20 bg-primary-muted p-6 shadow-card">
          <h2 className="font-semibold text-text-primary">You&apos;re on Free plan</h2>
          <p className="text-sm text-text-secondary">
            Free includes LinkedIn + RemoteOK discovery and 5 AI credits/month. Upgrade for more boards, more credits, and
            the full application pipeline.
          </p>
          <a
            href="/pricing"
            className="inline-flex items-center justify-center rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
          >
            See plans
          </a>
        </div>
      ) : null}

      {status.subscription_status === 'cancelled' ? (
        <div className="space-y-3 rounded-2xl border border-primary/20 bg-primary-muted p-6 shadow-card">
          <h2 className="font-semibold text-text-primary">Resume your job hunt</h2>
          <p className="text-sm text-text-secondary">Unlock AI-powered CV tailoring, cover letters, and automated job discovery.</p>
          <a
            href="/pricing"
            className="inline-flex items-center justify-center rounded-md bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-hover"
          >
            See plans
          </a>
        </div>
      ) : null}

      {['starter', 'pro', 'pro_unlimited'].includes(status.subscription_status) ? (
        <button
          type="button"
          onClick={() => setShowCancel(true)}
          className="text-sm text-text-tertiary underline transition-colors hover:text-text-secondary"
        >
          Cancel subscription
        </button>
      ) : null}
    </div>
  );
}
