'use client';

import { useState, useEffect } from 'react';
import { adminMetricsDaily, adminTopConsumers, adminSystemCosts, adminBrightDataReconciliation, adminBrightDataBalance } from '@/lib/api';
import type { DailyMetric, TopConsumer, SystemCosts, BrightDataReconciliation, BrightDataBalanceSnapshot } from '@/lib/types';

export function useMetrics() {
  const [daily, setDaily] = useState<DailyMetric[]>([]);
  const [consumers, setConsumers] = useState<TopConsumer[]>([]);
  const [systemCosts, setSystemCosts] = useState<SystemCosts | null>(null);
  const [brightDataReconciliation, setBrightDataReconciliation] = useState<BrightDataReconciliation | null>(null);
  const [brightDataBalance, setBrightDataBalance] = useState<BrightDataBalanceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(7);

  useEffect(() => {
    setLoading(true);
    Promise.all([adminMetricsDaily(), adminTopConsumers(days), adminSystemCosts(30), adminBrightDataReconciliation(30)])
      .then(async ([m, c, s, b]) => {
        const balance = await adminBrightDataBalance(30);
        setDaily(m.data);
        setConsumers(c.data);
        setSystemCosts(s);
        setBrightDataReconciliation(b);
        setBrightDataBalance(balance);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [days]);

  return { daily, consumers, systemCosts, brightDataReconciliation, brightDataBalance, loading, days, setDays };
}
