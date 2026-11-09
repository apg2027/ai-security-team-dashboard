'use client';

import { useEffect, useRef, useState } from 'react';
import { useAuth } from './auth';

/**
 * Redirects to Auth0 login if there is no authenticated session.
 * Returns `{ isLoading }` so callers can render a skeleton while we hydrate.
 */
export function useRequireAuth(): { isLoading: boolean } {
  const { isAuthenticated, isLoading, login } = useAuth();
  const hasRedirected = useRef(false);
  const [waitingForCallback, setWaitingForCallback] = useState(() => {
    // Check if we just came back from Auth0 (code exchange in progress)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.has('code') && params.has('state')) return true;
      // Also check if Auth0 error params are present
      if (params.has('error')) return false;
    }
    return false;
  });

  useEffect(() => {
    // Once authenticated, clear the waiting state
    if (isAuthenticated) {
      setWaitingForCallback(false);
      return;
    }

    // If Auth0 is still loading, wait
    if (isLoading) return;

    // If we were waiting for callback but auth failed, stop waiting
    if (waitingForCallback) {
      // Give Auth0 SDK a moment to process the code exchange
      const timer = setTimeout(() => {
        setWaitingForCallback(false);
      }, 3000);
      return () => clearTimeout(timer);
    }

    // Only redirect once to avoid rapid redirect loops
    if (!hasRedirected.current) {
      hasRedirected.current = true;
      login();
    }
  }, [isLoading, isAuthenticated, login, waitingForCallback]);

  return { isLoading: isLoading || !isAuthenticated };
}
