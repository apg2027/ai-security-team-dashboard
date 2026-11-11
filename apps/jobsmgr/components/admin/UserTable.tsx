'use client';

import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { useUsers } from '@/hooks/admin/useUsers';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Input';

const COPY_TIMEOUT = 1500;

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), COPY_TIMEOUT);
  };
  return (
    <button
      onClick={(e) => { e.stopPropagation(); copy(); }}
      className="ml-1 opacity-0 group-hover:opacity-100 text-text-tertiary hover:text-primary transition-opacity"
      title="Copy"
    >
      {copied ? (
        <svg className="w-3 h-3 text-primary" viewBox="0 0 12 12" fill="none">
          <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
          <rect x="1" y="3" width="7" height="8" rx="1" stroke="currentColor" strokeWidth="1" />
          <path d="M4 3V2a1 1 0 011-1h5a1 1 0 011 1v7a1 1 0 01-1 1h-1" stroke="currentColor" strokeWidth="1" />
        </svg>
      )}
    </button>
  );
}

function SearchIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path d="M14.5 14.5L17 17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

interface Props {
  onSelectUser: (userId: string) => void;
}

export function UserTable({ onSelectUser }: Props) {
  const t = useTranslations('admin');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterActive, setFilterActive] = useState<boolean | undefined>(undefined);
  const [filterRole, setFilterRole] = useState('');

  // Debounce search 300ms
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { users, loading, suspend, reactivate } = useUsers({
    search: debouncedSearch || undefined,
    is_active: filterActive,
    role: filterRole || undefined,
  });

  const activeFilterCount = [
    debouncedSearch,
    filterActive !== undefined ? 'status' : '',
    filterRole,
  ].filter(Boolean).length;

  const resetFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setFilterActive(undefined);
    setFilterRole('');
  };

  return (
    <div className="space-y-4">
      <Card padding="lg" className="space-y-5 border-card-border/80 bg-card/95">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <p className="text-[11px] uppercase tracking-[0.22em] text-text-tertiary">User management</p>
            <h2 className="text-sm font-semibold tracking-tight text-text-primary">Users</h2>
            <p className="text-xs text-text-secondary">Search, filter, and manage account access.</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge className="bg-background/80 text-text-secondary">{loading ? 'Loading…' : `${users.length} shown`}</Badge>
            <Button variant="secondary" size="sm" onClick={resetFilters} disabled={activeFilterCount === 0}>
              Reset filters
            </Button>
          </div>
        </div>

        <div className="grid gap-3 lg:grid-cols-[1.4fr_0.8fr_0.8fr]">
          <Input
            label="Search"
            placeholder={t('users.searchPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
            leftElement={<SearchIcon />}
          />
          <Select
            label="Status"
            value={filterActive === undefined ? '' : String(filterActive)}
            onChange={e => setFilterActive(e.target.value === '' ? undefined : e.target.value === 'true')}
          >
            <option value="">{t('users.allStatus')}</option>
            <option value="true">{t('users.active')}</option>
            <option value="false">{t('users.suspended')}</option>
          </Select>
          <Select
            label="Role"
            value={filterRole}
            onChange={e => setFilterRole(e.target.value)}
          >
            <option value="">{t('users.allRoles')}</option>
            <option value="user">User</option>
            <option value="admin">Admin</option>
          </Select>
        </div>

        <div className="flex flex-wrap gap-2">
          <Badge className="bg-primary/10 text-primary">Admin aware</Badge>
          <Badge className="bg-success/10 text-success">System accounts protected</Badge>
          {activeFilterCount > 0 && (
            <Badge className="bg-background/80 text-text-secondary">{activeFilterCount} filter{activeFilterCount === 1 ? '' : 's'} active</Badge>
          )}
        </div>
      </Card>

      <Card padding="none" className="overflow-hidden border-card-border/80 bg-card/95">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur">
              <tr className="border-b border-card-border">
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-[0.18em] text-text-tertiary">Email</th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-[0.18em] text-text-tertiary">Name</th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-[0.18em] text-text-tertiary">Role</th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-[0.18em] text-text-tertiary">Status</th>
                <th className="px-5 py-3 text-left text-xs font-medium uppercase tracking-[0.18em] text-text-tertiary">Joined</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody>
              {loading && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-sm text-text-tertiary">Loading…</td>
                </tr>
              )}
              {!loading && users.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-sm text-text-tertiary">{t('users.noUsers')}</td>
                </tr>
              )}
              {users.map(user => (
                <tr
                  key={user.id}
                  onClick={() => onSelectUser(user.id)}
                  className="group cursor-pointer border-b border-card-border/70 transition-colors hover:bg-card-hover/80"
                >
                  <td className="px-5 py-4 text-text-primary">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{user.email}</span>
                      <CopyButton value={user.email} />
                    </span>
                  </td>
                  <td className="px-5 py-4 text-text-secondary">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{user.full_name || '—'}</span>
                      <CopyButton value={user.id} />
                    </span>
                  </td>
                  <td className="px-5 py-4">
                    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${
                      user.role === 'admin'
                        ? 'bg-primary/10 text-primary'
                        : 'border border-card-border bg-background text-text-tertiary'
                    }`}>
                      {user.role}
                    </span>
                    {user.is_system_account && (
                      <span className="ml-2 inline-flex items-center rounded-full bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
                        system
                      </span>
                    )}
                  </td>
                  <td className="px-5 py-4">
                    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${
                      user.is_active
                        ? 'bg-success/10 text-success'
                        : 'bg-danger/10 text-danger'
                    }`}>
                      {user.is_active ? t('users.active') : t('users.suspended')}
                    </span>
                  </td>
                  <td className="px-5 py-4 text-xs text-text-tertiary">
                    {user.created_at ? new Date(user.created_at).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-5 py-4 text-right">
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        if (user.is_system_account) return;
                        if (user.is_active) {
                          suspend(user.id);
                        } else {
                          reactivate(user.id);
                        }
                      }}
                      disabled={user.is_system_account}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        user.is_system_account
                          ? 'cursor-not-allowed border-card-border text-text-tertiary'
                          : user.is_active
                          ? 'border-danger/20 bg-danger/10 text-danger hover:bg-danger/15'
                          : 'border-success/20 bg-success/10 text-success hover:bg-success/15'
                      }`}
                    >
                      {user.is_system_account ? 'Protected' : user.is_active ? t('users.suspend') : t('users.reactivate')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
