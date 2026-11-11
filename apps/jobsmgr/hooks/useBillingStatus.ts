"use client";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { fetchBillingStatus, type BillingStatus } from "@/lib/billing";
import { getBillingLockReason, getCachedBillingStatus } from "@/lib/billing-state";

export function useBillingStatus() {
  const { isAuthenticated } = useAuth();
  const [status, setStatus] = useState<BillingStatus | null>(() => getCachedBillingStatus());
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    fetchBillingStatus()
      .then(setStatus)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [isAuthenticated]);

  const lockReason = getBillingLockReason(status);
  const isLocked = lockReason !== null;

  return { status, loading, isLocked, lockReason };
}
