'use client';

import React, { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react';
import { useAuth } from '@/lib/auth';
import { fetchBillingStatus, type BillingStatus } from '@/lib/billing';
import { getCachedBillingStatus } from '@/lib/billing-state';

interface BillingContextValue {
  status: BillingStatus | null;
  isLoading: boolean;
  setStatus: React.Dispatch<React.SetStateAction<BillingStatus | null>>;
  refreshStatus: () => Promise<void>;
}

const BillingContext = createContext<BillingContextValue | undefined>(undefined);

export function BillingProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const [status, setStatus] = useState<BillingStatus | null>(() => {
    // Try to initialize with cached status if available to avoid flicker
    if (typeof window !== 'undefined') {
      return getCachedBillingStatus();
    }
    return null;
  });
  const [isLoading, setIsLoading] = useState(true);

  const refreshStatus = useCallback(async () => {
    if (!isAuthenticated) return;
    setIsLoading(true);
    try {
      const newStatus = await fetchBillingStatus();
      setStatus(newStatus);
    } catch (error) {
      console.error('Failed to fetch billing status:', error);
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthLoading) return;

    if (isAuthenticated) {
      void refreshStatus();
    } else {
      setStatus(null);
      setIsLoading(false);
    }
  }, [isAuthenticated, isAuthLoading, refreshStatus]);

  return (
    <BillingContext.Provider value={{ status, isLoading, setStatus, refreshStatus }}>
      {children}
    </BillingContext.Provider>
  );
}

export function useBilling() {
  const context = useContext(BillingContext);
  if (context === undefined) {
    throw new Error('useBilling must be used within a BillingProvider');
  }
  return context;
}
