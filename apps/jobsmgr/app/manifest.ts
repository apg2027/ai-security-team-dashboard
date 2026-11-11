import type { MetadataRoute } from 'next';
import { withBasePath } from '@/lib/paths';

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'LinkedIn Job Scout',
    short_name: 'Job Scout',
    description: 'AI-powered job discovery, scoring & application management',
    start_url: withBasePath('/dashboard'),
    display: 'standalone',
    background_color: '#0A0A0B',
    theme_color: '#7C3AED',
    orientation: 'portrait-primary',
    icons: [
      {
        src: withBasePath('/icon-192x192.png'),
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: withBasePath('/icon-512x512.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
    ],
  };
}
