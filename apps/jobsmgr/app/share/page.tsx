'use client';

import { useEffect, useState, Suspense } from 'react';
import { getBackendOrigin, getPublicShare } from '@/lib/api';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';

function SharePageContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  
  const [data, setData] = useState<{ title: string; candidate_name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) {
      setError('No token provided');
      setLoading(false);
      return;
    }

    getPublicShare(token)
      .then(setData)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [token]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background p-6">
        <div className="bg-surface border border-border rounded-2xl p-8 max-w-md w-full text-center shadow-xl">
          <div className="w-12 h-12 bg-red-900/20 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <h1 className="text-xl font-bold text-text-primary mb-2">Link Unavailable</h1>
          <p className="text-text-secondary mb-6">
            This document link has expired, been revoked, or does not exist. Please contact the candidate for a new link.
          </p>
          <Link href="/" className="text-primary hover:text-primary-light font-medium transition-colors">
            Learn about JobsMgr &rarr;
          </Link>
        </div>
      </div>
    );
  }

  const exportUrl = (format: 'pdf' | 'docx') => 
    `${getBackendOrigin()}/api/jobsmgr/v1/public/share/${token}/export?format=${format}`;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background p-6">
      <div className="bg-surface border border-border rounded-2xl p-8 max-w-md w-full shadow-xl text-center">
        <div className="w-16 h-16 bg-primary/10 text-primary rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-inner">
          <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </div>
        
        <h1 className="text-2xl font-bold text-text-primary mb-1">
          {data.candidate_name || 'Candidate Document'}
        </h1>
        <p className="text-sm text-text-secondary mb-8 px-4">
          {data.title}
        </p>

        <div className="flex flex-col gap-3">
          <a
            href={exportUrl('pdf')}
            className="flex items-center justify-center gap-2 w-full py-3 px-4 rounded-xl text-sm font-medium bg-primary hover:bg-primary-hover text-white transition-all focus:outline-none focus:ring-2 focus:ring-primary/50 shadow-md"
          >
            <svg className="w-5 h-5" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M9 1H4a1 1 0 00-1 1v12a1 1 0 001 1h8a1 1 0 001-1V6L9 1z" stroke="currentColor" strokeWidth="1.5" />
              <path d="M9 1v5h5" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            Download PDF
          </a>
          <a
            href={exportUrl('docx')}
            className="flex items-center justify-center gap-2 w-full py-3 px-4 rounded-xl text-sm font-medium bg-surface-alt border border-border hover:bg-border text-text-primary transition-all focus:outline-none focus:ring-2 focus:ring-border shadow-sm"
          >
            <svg className="w-5 h-5" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M9 1H4a1 1 0 00-1 1v12a1 1 0 001 1h8a1 1 0 001-1V6L9 1z" stroke="currentColor" strokeWidth="1.5" />
              <path d="M9 1v5h5" stroke="currentColor" strokeWidth="1.5" />
              <path d="M5 10h6M5 12.5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            Download DOCX
          </a>
        </div>

        <div className="mt-8 pt-6 border-t border-border">
          <p className="text-xs text-text-tertiary">
            Securely shared via <Link href="/" className="hover:text-text-secondary transition-colors">JobsMgr</Link>
          </p>
        </div>
      </div>
    </div>
  );
}

export default function SharePage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
      </div>
    }>
      <SharePageContent />
    </Suspense>
  );
}
