'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/profile', labelKey: 'profile' as const },
  { href: '/settings', labelKey: 'settings' as const },
];

export function AccountTabs() {
  const pathname = usePathname();
  const t = useTranslations('nav');

  return (
    <div className="border-b border-card-border">
      <nav className="flex gap-1 -mb-px" aria-label="Account sections">
        {TABS.map((tab) => {
          const active = pathname === tab.href;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'px-4 py-2.5 text-sm font-medium border-b-2 transition-colors',
                active
                  ? 'border-primary text-text-primary'
                  : 'border-transparent text-text-secondary hover:text-text-primary hover:border-card-border'
              )}
            >
              {t(tab.labelKey)}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
