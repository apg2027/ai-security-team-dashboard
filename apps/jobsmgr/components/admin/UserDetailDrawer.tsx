'use client';

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useUserDetail } from '@/hooks/admin/useUsers';
import { adminDeleteUser, adminResetWizard, apiFetch } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';

interface Props {
  userId: string | null;
  onClose: () => void;
}

export function UserDetailDrawer({ userId, onClose }: Props) {
  const { detail, loading, reload } = useUserDetail(userId);
  const [busyAction, setBusyAction] = useState<'reset' | 'delete' | 'upgrade' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const handleUpgrade = async () => {
    if (!detail?.profile?.id) return;
    if (!confirm(`Upgrade ${detail.profile.email} to Pro plan with unlimited quota?`)) return;
    
    setBusyAction('upgrade');
    setMessage(null);
    try {
      await apiFetch(`/admin/users/${detail.profile.id}/quota`, {
        method: 'PATCH',
        body: JSON.stringify({ plan: 'pro' }),
      });
      setMessage('User upgraded to Pro successfully. Please refresh the page to see changes.');
    } catch (err) {
      setMessage(`Upgrade failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  useEffect(() => {
    setBusyAction(null);
    setMessage(null);
  }, [userId]);

  return (
    <AnimatePresence>
      {userId && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/40 z-40"
            onClick={onClose}
          />
          <motion.aside
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 300 }}
            className="fixed top-0 right-0 bottom-0 z-50 flex w-[420px] flex-col border-l border-card-border bg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-card-border px-5 py-4">
              <div>
                <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Account deep dive</p>
                <h2 className="mt-1 text-sm font-semibold tracking-tight text-text-primary">User detail</h2>
              </div>
              <button onClick={onClose} className="text-text-tertiary hover:text-text-primary transition-colors">
                <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                  <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {loading && (
                <p className="text-sm text-text-tertiary">Loading…</p>
              )}
              {detail && !loading && (
                <>
                  {/* Profile */}
                  <Card padding="md" className="space-y-3 border-card-border/80 bg-card/95">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Profile</p>
                        <p className="mt-1 text-sm font-medium text-text-primary">{detail.profile.full_name || 'Unnamed user'}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge className={detail.profile.is_active ? 'bg-success/10 text-success' : 'bg-danger/10 text-danger'}>
                          {detail.profile.is_active ? 'Active' : 'Suspended'}
                        </Badge>
                        {detail.profile.is_system_account && <Badge className="bg-primary/10 text-primary">System</Badge>}
                      </div>
                    </div>
                    <div className="grid gap-3 text-sm">
                      {[
                        ['Email', detail.profile.email],
                        ['Role', detail.profile.role],
                        ['Joined', detail.profile.created_at ? new Date(detail.profile.created_at).toLocaleDateString() : '—'],
                      ].map(([label, value]) => (
                        <div key={label} className="flex items-center justify-between rounded-xl border border-card-border bg-background/70 px-3 py-2.5">
                          <span className="text-text-tertiary">{label}</span>
                          <span className={`text-right ${label === 'Email' ? 'font-mono text-xs text-text-primary' : 'text-text-primary'}`}>{value}</span>
                        </div>
                      ))}
                    </div>
                  </Card>

                  {/* Usage */}
                  {detail.usage.length > 0 && (
                    <Card padding="md" className="space-y-3 border-card-border/80 bg-card/95">
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Usage</p>
                        <h3 className="mt-1 text-sm font-semibold tracking-tight text-text-primary">30-day activity</h3>
                      </div>
                      <div className="divide-y divide-card-border overflow-hidden rounded-2xl border border-card-border bg-background/70">
                        {detail.usage.map(u => (
                          <div key={u.resource_type} className="flex justify-between px-3 py-3 text-sm">
                            <span className="text-text-secondary">{u.resource_type}</span>
                            <span className="text-text-primary font-medium">{u.total}</span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  {/* Recent audit */}
                  {detail.recent_audit.length > 0 && (
                    <Card padding="md" className="space-y-3 border-card-border/80 bg-card/95">
                      <div>
                        <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">Recent activity</p>
                        <h3 className="mt-1 text-sm font-semibold tracking-tight text-text-primary">Audit trail</h3>
                      </div>
                      <div className="space-y-1">
                        {detail.recent_audit.map((e, i) => (
                          <div key={i} className="flex items-start justify-between rounded-xl border border-card-border bg-background/70 px-3 py-2 text-xs">
                            <div className="flex items-center gap-1.5">
                              <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${e.is_success ? 'bg-success' : 'bg-danger'}`} />
                              <span className="text-text-secondary font-mono">{e.event_type}</span>
                            </div>
                            <span className="text-text-tertiary">
                              {new Date(e.created_at).toLocaleDateString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}

                  {/* Danger zone */}
                  <Card padding="md" className="space-y-3 border-danger/15 bg-danger/5">
                    <div>
                      <p className="text-[11px] uppercase tracking-[0.22em] text-danger">Danger zone</p>
                      <p className="mt-1 text-xs text-text-secondary">Resetting clears onboarding and scan data. Deletion is permanent.</p>
                    </div>
                    {message && (
                      <p className="text-xs text-success">{message}</p>
                    )}
                    <Button
                      variant="primary"
                      className="w-full"
                      disabled={detail.profile.is_system_account || busyAction !== null}
                      loading={busyAction === 'upgrade'}
                      onClick={handleUpgrade}
                    >
                      {detail.profile.is_system_account ? 'Protected system account' : 'Upgrade to Pro'}
                    </Button>
                    <Button
                      variant="secondary"
                      className="w-full"
                      disabled={detail.profile.is_system_account || busyAction !== null}
                      loading={busyAction === 'reset'}
                      onClick={async () => {
                        if (detail.profile.is_system_account) return;
                        if (!confirm(`Reset onboarding and scan data for ${detail.profile.email}? This will reopen the wizard and remove job discovery results.`)) return;
                        setBusyAction('reset');
                        setMessage(null);
                        try {
                          await adminResetWizard(detail.profile.id, {
                            clear_imported_fields: true,
                            clear_scan_data: true,
                          });
                          setMessage('Account reset completed.');
                          reload();
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                    >
                      {detail.profile.is_system_account ? 'Protected system account' : 'Reset onboarding + scans'}
                    </Button>
                    <Button
                      variant="danger"
                      className="w-full"
                      disabled={detail.profile.is_system_account || busyAction !== null}
                      loading={busyAction === 'delete'}
                      onClick={async () => {
                        if (detail.profile.is_system_account) return;
                        if (!confirm(`Permanently delete ${detail.profile.email}? This cannot be undone.`)) return;
                        setBusyAction('delete');
                        try {
                          await adminDeleteUser(detail.profile.id);
                          onClose();
                        } finally {
                          setBusyAction(null);
                        }
                      }}
                    >
                      {detail.profile.is_system_account ? 'Protected system account' : 'Delete account (GDPR)'}
                    </Button>
                  </Card>
                </>
              )}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
