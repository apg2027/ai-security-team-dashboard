'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export function AlfredSessionRedirect() {
  const router = useRouter();
  useEffect(() => { router.replace('/dashboard'); }, [router]);
  return <p role="status">Opening Jobs Manager…</p>;
}
