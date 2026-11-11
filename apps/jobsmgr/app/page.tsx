'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';

export default function HomePage() {
  const router = useRouter();
  const { isAuthenticated, isLoading } = useAuth();

  useEffect(() => {
    if (isLoading) return;
    router.replace(isAuthenticated ? '/dashboard' : '/login');
  }, [isAuthenticated, isLoading, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-text-secondary">
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-surface/80 px-5 py-4 shadow-lg">
        <div className="h-3.5 w-3.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
        <p className="text-sm font-medium">Opening JobsMgr…</p>
      </div>
    </div>
  );
}
