'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  adminListUsers, adminGetUser, adminPatchRole,
  adminPatchStatus, adminDeleteUser, adminResetWizard,
} from '@/lib/api';
import type { AdminUserRecord, AdminUserDetail } from '@/lib/types';

interface UseUsersState {
  users: AdminUserRecord[];
  loading: boolean;
  error: string | null;
  total: number;
}

export function useUsers(params: {
  search?: string;
  is_active?: boolean;
  role?: string;
  page?: number;
  pageSize?: number;
}) {
  const { search, is_active, role, page = 0, pageSize = 50 } = params;
  const [state, setState] = useState<UseUsersState>({
    users: [], loading: true, error: null, total: 0,
  });

  const load = useCallback(async () => {
    setState(s => ({ ...s, loading: true, error: null }));
    try {
      const res = await adminListUsers({
        search, is_active, role,
        limit: pageSize, offset: page * pageSize,
      });
      setState({ users: res.data, loading: false, error: null, total: res.total });
    } catch (e: unknown) {
      setState(s => ({ ...s, loading: false, error: 'Failed to load users' }));
    }
  }, [search, is_active, role, page, pageSize]);

  useEffect(() => { load(); }, [load]);

  const suspend = useCallback(async (userId: string) => {
    await adminPatchStatus(userId, false);
    load();
  }, [load]);

  const reactivate = useCallback(async (userId: string) => {
    await adminPatchStatus(userId, true);
    load();
  }, [load]);

  const promoteToAdmin = useCallback(async (userId: string) => {
    await adminPatchRole(userId, 'admin');
    load();
  }, [load]);

  const deleteUser = useCallback(async (userId: string) => {
    await adminDeleteUser(userId);
    load();
  }, [load]);

  const resetWizard = useCallback(async (
    userId: string,
    options?: { clear_imported_fields?: boolean; clear_scan_data?: boolean },
  ) => {
    await adminResetWizard(userId, options);
    load();
  }, [load]);

  return { ...state, reload: load, suspend, reactivate, promoteToAdmin, deleteUser, resetWizard };
}

export function useUserDetail(userId: string | null) {
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  useEffect(() => {
    if (!userId) { setDetail(null); return; }
    setLoading(true);
    adminGetUser(userId)
      .then(d => { setDetail(d); setLoading(false); })
      .catch(() => setLoading(false));
  }, [userId, refreshToken]);

  const reload = useCallback(() => {
    setRefreshToken((v) => v + 1);
  }, []);

  return { detail, loading, reload };
}
