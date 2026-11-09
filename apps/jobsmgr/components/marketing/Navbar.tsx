'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Menu, X, ArrowRight, Sparkles } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { buttonClasses } from './buttonClasses';

const NAV_ITEMS = [
  { href: '/#features', label: 'Features' },
  { href: '/#how-it-works', label: 'How it works' },
  { href: '/pricing', label: 'Pricing' },
];

export function Navbar() {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  const primaryHref = useMemo(() => (isAuthenticated ? '/jobs' : '/login'), [isAuthenticated]);
  const primaryLabel = isAuthenticated ? 'Open app' : 'Get started free';

  return (
    <header
      className={cn(
        'sticky top-0 z-50 border-b border-border/70 backdrop-blur-xl transition-colors duration-200',
        scrolled ? 'bg-background/92 shadow-[0_12px_40px_rgba(15,23,42,0.08)]' : 'bg-background/72',
      )}
    >
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-3">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[linear-gradient(135deg,var(--gradient-from),var(--gradient-to))] text-[color:var(--text-on-accent)]">
            <Sparkles className="h-4 w-4" />
          </span>
          <span className="text-xl font-semibold tracking-tight text-text-primary">
            Jobs<span className="font-bold">Mgr</span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="hidden items-center gap-8 md:flex">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="text-sm font-medium text-text-secondary transition-colors hover:text-text-primary"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="hidden items-center gap-2 md:flex">
          <ThemeToggle />
          {!isLoading ? (
            <>
              {!isAuthenticated ? (
                <Link href="/login" className="rounded-full px-3 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary">
                  Log in
                </Link>
              ) : null}
              <Link href={primaryHref} className={buttonClasses('primary', 'md')}>
                {primaryLabel}
                <ArrowRight className="h-4 w-4" />
              </Link>
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-2 md:hidden">
          <ThemeToggle />
          <button
            type="button"
            className="marketing-focus-ring inline-flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileOpen}
            aria-controls="mobile-menu"
            onClick={() => setMobileOpen((value) => !value)}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {mobileOpen ? (
        <div id="mobile-menu" className="border-t border-border bg-background/96 px-6 py-4 md:hidden">
          <nav className="space-y-1" aria-label="Mobile navigation">
            {NAV_ITEMS.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="block rounded-xl px-3 py-3 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
                onClick={() => setMobileOpen(false)}
              >
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
            {!isLoading && !isAuthenticated ? (
              <Link
                href="/login"
                className="rounded-full px-3 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
                onClick={() => setMobileOpen(false)}
              >
                Log in
              </Link>
            ) : null}
            {!isLoading ? (
              <Link href={primaryHref} className={buttonClasses('primary', 'lg')} onClick={() => setMobileOpen(false)}>
                {primaryLabel}
                <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </header>
  );
}
