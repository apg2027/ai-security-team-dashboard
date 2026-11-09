export interface BillingStatus {
  subscription_status: "trial" | "trial_expired" | "starter" | "pro" | "pro_unlimited" | "paused" | "cancelled";
  trial_started_at: string | null;
  is_system_account?: boolean;
  credits_limit: number;
  credits_used: number;
  boost_credits: number;
  credits_remaining: number;
  cycle_reset_date: string;
  chat_messages_limit?: number | null;
  chat_messages_used?: number;
  chat_messages_remaining?: number | null;
}

export type BillingLockReason = 'loading' | 'no_credits' | 'subscription' | null;

const CACHE_KEY = 'billing_status_cache';

export function cacheBillingStatus(status: BillingStatus): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ status, fetchedAt: Date.now() }));
  } catch {
    // localStorage unavailable
  }
}

export function getCachedBillingStatus(): BillingStatus | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { status?: BillingStatus } | null;
    return parsed?.status ?? null;
  } catch {
    return null;
  }
}

export function getBillingLockReason(status: BillingStatus | null): BillingLockReason {
  if (!status) return 'loading';
  if (status.is_system_account) return null;
  if (status.credits_remaining <= 0) return 'no_credits';
  // `trial_expired` is the perpetual FREE tier — not a hard wall. Free users keep
  // AI access while they have credits remaining (the no_credits check above gates
  // them once exhausted). Only churned/frozen plans are fully walled.
  if (["cancelled", "paused"].includes(status.subscription_status)) return 'subscription';
  return null;
}

export function isBillingLocked(status: BillingStatus | null): boolean {
  return getBillingLockReason(status) !== null;
}
