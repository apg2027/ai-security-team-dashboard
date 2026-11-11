import type { Metadata, Viewport } from 'next';
import { AuthProvider } from '@/lib/auth';
import { ToastProvider } from '@/components/ui/Toast';
import { LocaleProvider } from '@/lib/locale';
import { SwRegistration } from '@/components/pwa/SwRegistration';
import { SentryInit } from '@/components/SentryInit';
import { CookieBanner } from '@/components/CookieBanner';
import { ThemeProvider } from '@/components/ThemeProvider';
import { HostThemeSync } from '@/components/HostThemeSync';
import { BillingProvider } from '@/components/billing/BillingProvider';
import { withBasePath } from '@/lib/paths';
import './globals.css';
import './marketing.css';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#FCFBFE' },
    { media: '(prefers-color-scheme: dark)', color: '#06080E' },
  ],
};

const SITE_URL = 'https://app.jobsmgr.pro';
const SITE_NAME = 'JobsMgr';
const SITE_DESCRIPTION =
  'AI job discovery, match scoring & tailored CVs. JobsMgr scans the market, scores roles against your profile, and generates tailored materials so you move faster with less guesswork.';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'JobsMgr — AI Job Discovery, Match Scoring & Tailored CVs',
    template: '%s · JobsMgr',
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    'job search',
    'AI job matching',
    'CV generator',
    'cover letter generator',
    'application tracker',
    'job board scanner',
    'resume tailoring',
  ],
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'JobsMgr',
  },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    url: SITE_URL,
    title: 'JobsMgr — AI Job Discovery, Match Scoring & Tailored CVs',
    description: SITE_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'JobsMgr — Your job search, running on momentum.',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'JobsMgr — AI Job Discovery, Match Scoring & Tailored CVs',
    description: SITE_DESCRIPTION,
    images: ['/og-image.png'],
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="apple-touch-icon" href={withBasePath('/apple-touch-icon.png')} />
      </head>
      <body className="font-sans bg-background text-text-primary min-h-screen">
        <ThemeProvider>
          <HostThemeSync />
          <AuthProvider>
            <BillingProvider>
              <LocaleProvider>
                <ToastProvider>


                  {children}

                </ToastProvider>
              </LocaleProvider>
            </BillingProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
