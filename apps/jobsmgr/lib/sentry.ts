/**
 * Sentry client-side error monitoring.
 * No-op when NEXT_PUBLIC_SENTRY_DSN is not set (e.g. development, CI).
 *
 * Sentry.init() is NOT called at module load — it must only be called after
 * the user has given cookie consent (GDPR / ePrivacy Directive).
 * Call initSentry() on consent acceptance and shutdownSentry() on decline.
 */

import * as Sentry from '@sentry/react';

const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

export function initSentry(): void {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV,
    // 1% of sessions sampled for performance to stay within free tier
    tracesSampleRate: 0.01,
    // Never send PII
    sendDefaultPii: false,
    // Ignore noisy browser errors that aren't actionable
    ignoreErrors: [
      'ResizeObserver loop limit exceeded',
      'ResizeObserver loop completed with undelivered notifications',
      'Non-Error promise rejection captured',
    ],
  });
}

export async function shutdownSentry(): Promise<void> {
  await Sentry.close();
}

export { Sentry };
