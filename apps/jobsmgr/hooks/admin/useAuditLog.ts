'use client';

import { useState, useEffect, useCallback } from 'react';
import { adminAuditLog } from '@/lib/api';
import type { AuditEvent } from '@/lib/types';

interface AuditFilters {
  event_type?: string;
  is_success?: boolean;
  start_date?: string;
  end_date?: string;
}

export function useAuditLog(filters: AuditFilters, page: number, pageSize = 50) {
  const { event_type, is_success, start_date, end_date } = filters;
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminAuditLog({
        event_type,
        is_success,
        start_date,
        end_date,
        limit: pageSize,
        offset: page * pageSize,
      });
      setEvents(res.data);
      setTotal(res.total);
    } catch {
      setError('Failed to load audit log');
    } finally {
      setLoading(false);
    }
  }, [event_type, is_success, start_date, end_date, page, pageSize]);

  useEffect(() => { load(); }, [load]);

  return { events, total, loading, error, reload: load };
}
