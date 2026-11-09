'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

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

function IconTailor({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="3" y="3" width="9" height="2" rx="1" fill="currentColor" opacity="0.9" />
      <rect x="3" y="7" width="7" height="2" rx="1" fill="currentColor" opacity="0.7" />
      <rect x="3" y="11" width="5" height="2" rx="1" fill="currentColor" opacity="0.5" />
      <path d="M13 10l2.5 2.5L18 10M15.5 12.5V7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconProfile({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="10" cy="7" r="3.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3.5 17c0-3.59 2.91-6.5 6.5-6.5s6.5 2.91 6.5 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

const BOTTOM_NAV_ITEMS = [
  { href: '/dashboard', label: 'Home', icon: IconDashboard, exact: true },
  { href: '/jobs', label: 'Jobs', icon: IconJobs, exact: false },
  { href: '/network', label: 'Network', icon: IconNetwork, exact: false },
  { href: '/pipeline', label: 'Pipeline', icon: IconPipeline, exact: false },
  { href: '/tailor', label: 'Tailor', icon: IconTailor, exact: false },
  { href: '/profile', label: 'Profile', icon: IconProfile, exact: false },
];

export function BottomNav() {
  const pathname = usePathname();

  function isActive(item: { href: string; exact: boolean }) {
    if (item.exact) return pathname === item.href;
    return pathname.startsWith(item.href);
  }

  return (
    <nav
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-surface border-t border-border shadow-[0_-1px_3px_rgba(0,0,0,0.05)]"
      aria-label="Bottom navigation"
    >
      <div className="flex items-center justify-around h-[52px] px-1 pb-safe">
        {BOTTOM_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
              className={cn(
                'flex flex-col items-center gap-0.5 px-2 py-1 rounded-lg min-w-[44px] justify-center transition-all',
                active ? 'text-primary scale-105' : 'text-text-tertiary'
              )}
            >
              <Icon className="w-[18px] h-[18px]" />
              <span className={cn(
                'text-[9px] font-bold uppercase tracking-tight leading-none',
                active ? 'text-primary' : 'text-text-secondary'
              )}>
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
