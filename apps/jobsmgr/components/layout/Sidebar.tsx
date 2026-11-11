'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useHostAvatar } from '@/components/HostThemeSync';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/auth';
import { getProfile } from '@/lib/api';
import { fetchBillingStatus } from '@/lib/billing';
import type { BillingStatus } from '@/lib/billing';
import type { UserProfile } from '@/lib/types';
import { LocaleSwitcher } from '@/components/ui/LocaleSwitcher';

function IconDashboard({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="2" y="2" width="7" height="7" rx="1.5" fill="currentColor" opacity="0.9" />
      <rect x="11" y="2" width="7" height="7" rx="1.5" fill="currentColor" opacity="0.5" />
      <rect x="2" y="11" width="7" height="7" rx="1.5" fill="currentColor" opacity="0.5" />
      <rect x="11" y="11" width="7" height="7" rx="1.5" fill="currentColor" opacity="0.5" />
    </svg>
  );
}

function IconJobs({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="3" y="6" width="14" height="11" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 6V4.5C7 3.67 7.67 3 8.5 3h3c.83 0 1.5.67 1.5 1.5V6" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3 10h14" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function IconNetwork({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="5" cy="6" r="2" fill="currentColor" opacity="0.85" />
      <circle cx="15" cy="6" r="2" fill="currentColor" opacity="0.55" />
      <circle cx="10" cy="14" r="2" fill="currentColor" opacity="0.95" />
      <path d="M6.6 7.3L8.8 12M13.4 7.3L11.2 12M7 6h6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function IconPipeline({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="2" y="3" width="4" height="14" rx="1" fill="currentColor" opacity="0.5" />
      <rect x="8" y="6" width="4" height="11" rx="1" fill="currentColor" opacity="0.7" />
      <rect x="14" y="9" width="4" height="8" rx="1" fill="currentColor" opacity="0.9" />
    </svg>
  );
}


function IconMaterials({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M4 3h8l4 4v10a1 1 0 01-1 1H4a1 1 0 01-1-1V4a1 1 0 011-1z" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 3v4h4" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M6 10h8M6 13h5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}



function IconBilling({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="2" y="5" width="16" height="11" rx="2" stroke="currentColor" strokeWidth="1.5" />
      <path d="M2 9h16" stroke="currentColor" strokeWidth="1.5" />
      <rect x="5" y="12" width="3" height="1.5" rx="0.75" fill="currentColor" opacity="0.7" />
    </svg>
  );
}

function IconUpgrade({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M10 3l2.5 4.5h4l-3.25 3 1.25 4.5L10 12.5 5.5 15l1.25-4.5L3.5 7.5h4L10 3z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

function IconSettings({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="2" y="4" width="2.5" height="4" rx="1" fill="currentColor" opacity="0.8" />
      <path d="M3.25 9v7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="8.75" y="7" width="2.5" height="4" rx="1" fill="currentColor" opacity="0.9" />
      <path d="M10 12v4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="15.5" y="5" width="2.5" height="4" rx="1" fill="currentColor" opacity="0.7" />
      <path d="M16.75 10v6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function IconAdmin({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 6v4l2.5 2.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconCoach({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path
        d="M3.5 6c0-1.105.895-2 2-2h9c1.105 0 2 .895 2 2v4c0 1.105-.895 2-2 2h-3l-2.5 2.5v-2.5h-3.5c-1.105 0-2-.895-2-2V6z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M6 8.5h6M6 10.5h4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

const NAV_ITEMS = [
  { labelKey: 'dashboard' as const, href: '/dashboard', icon: IconDashboard, exact: true },
  { labelKey: 'jobs' as const, href: '/jobs', icon: IconJobs, exact: false },
  { labelKey: 'network' as const, href: '/network', icon: IconNetwork, exact: false },
  { labelKey: 'pipeline' as const, href: '/pipeline', icon: IconPipeline, exact: false },
  { labelKey: 'applications' as const, href: '/documents', icon: IconMaterials, exact: false },
  { labelKey: 'coach' as const, href: '/coach', icon: IconCoach, exact: true },
  { labelKey: 'settings' as const, href: '/settings', icon: IconSettings, exact: true },
  { labelKey: 'billing' as const, href: '/settings/billing', icon: IconBilling, exact: false },
];

function SidebarUserBlock({
  profile,
}: {
  profile: UserProfile | null;
}) {
  const { user, isLoading } = useAuth();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const hostAvatar = useHostAvatar();
  const avatarSrc = hostAvatar ?? profile?.picture ?? user?.picture ?? null;

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarSrc]);

  if (isLoading) return <div className="w-8 h-8 rounded-full bg-card-hover animate-pulse" />;
  if (!user) return null;

  const displayName = profile?.full_name ?? user.name ?? user.email ?? 'Profile';
  const initials = displayName
    .split(/[\s@]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s: string) => s[0].toUpperCase())
    .join('');
  const profileLabel = profile?.headline?.trim() || '';
  const hasAvatar = Boolean(avatarSrc) && !avatarFailed;

  return (
    <div className="flex flex-col items-center gap-1.5 w-full">
      <Link
        href="/profile"
        className="w-8 h-8 rounded-full overflow-hidden bg-primary/20 flex items-center justify-center border border-border hover:border-text-tertiary transition-colors"
        title={displayName}
      >
          {hasAvatar ? (
            <Image
              src={avatarSrc as string}
              alt=""
              width={32}
              height={32}
            className="w-full h-full object-cover"
            onError={() => {
              setAvatarFailed(true);
            }}
          />
        ) : (
          <span className="text-xs font-semibold text-primary">{initials}</span>
        )}
      </Link>
      <span className="max-w-[84px] truncate text-[10px] font-medium text-text-secondary" title={displayName}>
        {displayName}
      </span>
      {profileLabel && (
        <div className="flex flex-col items-center leading-none">
          <span className="text-[9px] font-bold uppercase tracking-wider text-text-tertiary">Profile</span>
          <span
            className="max-w-[84px] truncate text-[9px] font-bold uppercase tracking-wider text-text-primary"
            title={profileLabel}
          >
            {profileLabel}
          </span>
        </div>
      )}
    </div>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const { isAuthenticated } = useAuth();
  const t = useTranslations('nav');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState<BillingStatus['subscription_status'] | null>(null);
  const [isSystemAccount, setIsSystemAccount] = useState(false);
  // Close mobile nav on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  function isActive(item: (typeof NAV_ITEMS)[0]) {
    if (item.exact) return pathname === item.href;
    return pathname.startsWith(item.href);
  }

  useEffect(() => {
    if (!isAuthenticated) {
      setIsAdmin(false);
      setProfile(null);
      return;
    }
    getProfile()
      .then((p) => {
        setProfile(p);
        setIsAdmin(p.role === 'admin');
      })
      .catch(() => {
        setProfile(null);
        setIsAdmin(false);
      });
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setSubscriptionStatus(null);
      setIsSystemAccount(false);
      return;
    }
    fetchBillingStatus()
      .then((b) => {
        setSubscriptionStatus(b.subscription_status);
        setIsSystemAccount(!!b.is_system_account);
      })
      .catch(() => {
        setSubscriptionStatus(null);
        setIsSystemAccount(false);
    });
  }, [isAuthenticated]);

  useEffect(() => {
    if (!mobileOpen || typeof document === 'undefined') return;
    const { body } = document;
    const prevOverflow = body.style.overflow;
    body.style.overflow = 'hidden';
    return () => {
      body.style.overflow = prevOverflow;
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  const sidebarContent = (
    <>
      {/* Wordmark */}
      <div className="flex items-center justify-center px-4 py-8">
        <Link href="/dashboard" className="font-serif text-base tracking-tighter" style={{ letterSpacing: '-0.04em' }}>
          <span className="text-text-secondary">Jobs</span>
          <span className="text-text-primary">Mgr</span>
        </Link>
      </div>

      {/* Nav */}
      <nav className="flex-1 flex flex-col items-center px-3 py-4 gap-3 overflow-y-auto" role="navigation">
        {NAV_ITEMS.map((item) => {
          if (isSystemAccount && item.href === '/settings/billing') return null;
          const Icon = item.icon;
          const active = isActive(item);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'w-full flex flex-col items-center gap-2 px-1 py-3.5 rounded-lg',
                'text-[9px] font-semibold uppercase tracking-[0.13em]',
                'transition-all duration-200 ease-out-expo',
                'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                active
                  ? 'text-primary bg-primary-muted shadow-sm scale-[1.01]'
                  : 'text-text-secondary hover:text-text-primary hover:bg-surface-raised'
              )}
            >
              <Icon className={cn('w-6 h-6 flex-shrink-0 transition-transform duration-200', active ? 'text-primary scale-110' : 'text-text-secondary')} />
              <span className={cn('transition-colors duration-200', active ? 'text-text-primary' : 'text-text-secondary')}>
                {t(item.labelKey)}
              </span>
            </Link>
          );
        })}
        {isAdmin && (
          <Link
            href="/admin"
            aria-current={pathname.startsWith('/admin') ? 'page' : undefined}
            className={cn(
              'w-full flex flex-col items-center gap-2 px-1 py-3.5 rounded-lg',
              'text-[9px] font-semibold uppercase tracking-[0.13em] transition-all duration-200 ease-out-expo',
              pathname.startsWith('/admin')
                ? 'text-primary bg-primary-muted shadow-sm scale-[1.01]'
                : 'text-text-secondary hover:text-text-primary hover:bg-surface-raised'
            )}
          >
            <IconAdmin className={cn('w-6 h-6', pathname.startsWith('/admin') ? 'text-primary scale-110' : 'text-text-secondary')} />
            <span className={cn('transition-colors duration-200', pathname.startsWith('/admin') ? 'text-text-primary' : 'text-text-secondary')}>
              {t('admin')}
            </span>
          </Link>
        )}
        {!isSystemAccount && subscriptionStatus && ['trial', 'trial_expired', 'cancelled'].includes(subscriptionStatus) && (
          <Link
            href="/pricing"
            className="w-full mt-auto flex flex-col items-center gap-1.5 px-1 py-3 rounded-lg text-[10px] font-semibold uppercase tracking-widest text-primary-foreground bg-primary shadow-sm hover:bg-primary-hover transition-all hover:scale-105 active:scale-95"
          >
            <IconUpgrade className="w-6 h-6" />
            Upgrade
          </Link>
        )}
      </nav>

      {/* Footer */}
      <div className="flex flex-col items-center px-2 py-7 gap-6">
        <LocaleSwitcher />
        {isAuthenticated && (
          <SidebarUserBlock profile={profile} />
        )}
      </div>
    </>
  );

  return (
    <>
      {/* Mobile header */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-40 bg-surface border-b border-border flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="p-1.5 rounded-md hover:bg-surface-raised text-text-secondary"
          aria-label={t('openMenu')}
        >
          <svg className="w-5 h-5" viewBox="0 0 20 20" fill="none">
            <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        <Link href="/dashboard" className="text-[13px] tracking-tight" style={{ letterSpacing: '-0.02em' }}>
          <span className="font-light text-text-primary">Jobs</span>
          <span className="font-bold text-text-primary">Mgr</span>
        </Link>
      </div>

      {/* Mobile overlay */}
      {mobileOpen && (
        <>
          <div
            className="md:hidden fixed inset-0 bg-black/50 z-40"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="md:hidden fixed inset-y-0 left-0 z-50 flex w-72 max-w-[90vw] flex-col overflow-y-auto border-r border-border bg-surface/80 backdrop-blur-xl pt-14 animate-slide-in-left"
            aria-label="Main navigation"
            aria-modal="true"
            role="dialog"
          >
            {/* Close button */}
            <div className="absolute top-4 right-3">
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="p-1 rounded-md hover:bg-card-hover text-text-tertiary hover:text-text-primary"
                aria-label={t('closeMenu')}
              >
                <svg className="w-5 h-5" viewBox="0 0 20 20" fill="none">
                  <path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            {sidebarContent}
          </aside>
        </>
      )}

      {/* Desktop sidebar */}
      <aside
        className={cn(
          'w-[112px] flex-shrink-0',
          'h-screen flex flex-col',
          'bg-surface/80 backdrop-blur-xl shadow-card border-r border-border',
          'sticky top-0',
          'hidden md:flex',
          'z-50'
        )}
        aria-label="Main navigation"
      >
        {sidebarContent}
      </aside>
    </>
  );
}
