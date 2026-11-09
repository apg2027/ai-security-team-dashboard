import Link from 'next/link';
import { ArrowRight, Sparkles } from 'lucide-react';
import { buttonClasses } from './buttonClasses';

export function Footer() {
  return (
    <footer className="border-t border-border bg-surface">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid gap-10 md:grid-cols-[1.2fr_0.8fr_0.8fr]">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[linear-gradient(135deg,var(--gradient-from),var(--gradient-to))] text-[color:var(--text-on-accent)]">
                <Sparkles className="h-4 w-4" />
              </span>
              <span className="text-xl font-semibold tracking-tight text-text-primary">
                Jobs<span className="font-bold">Mgr</span>
              </span>
            </div>
            <p className="mt-4 max-w-md text-sm leading-7 text-text-secondary">
              Automated job discovery, scoring, and tailored CV generation for serious job seekers.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/login" className={buttonClasses('primary', 'sm')}>
                Get started
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/pricing" className={buttonClasses('secondary', 'sm')}>
                Pricing
              </Link>
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-text-tertiary">Product</p>
            <ul className="mt-4 space-y-3">
              <li>
                <Link href="/#features" className="text-sm text-text-secondary hover:text-text-primary">
                  Features
                </Link>
              </li>
              <li>
                <Link href="/#how-it-works" className="text-sm text-text-secondary hover:text-text-primary">
                  How it works
                </Link>
              </li>
              <li>
                <Link href="/pricing" className="text-sm text-text-secondary hover:text-text-primary">
                  Pricing
                </Link>
              </li>
              <li>
                <Link href="/jobs" className="text-sm text-text-secondary hover:text-text-primary">
                  Open app
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-text-tertiary">Legal</p>
            <ul className="mt-4 space-y-3">
              <li>
                <Link href="/privacy" className="text-sm text-text-secondary hover:text-text-primary">
                  Privacy
                </Link>
              </li>
              <li>
                <Link href="/terms" className="text-sm text-text-secondary hover:text-text-primary">
                  Terms
                </Link>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </footer>
  );
}
