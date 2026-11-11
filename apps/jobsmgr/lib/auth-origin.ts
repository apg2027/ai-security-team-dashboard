export function getAuthRedirectOrigin(locationOrigin?: string) {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');

  if (!locationOrigin) return '';
  const origin = locationOrigin.replace(/\/$/, '');
  if (origin.includes('.pages.dev')) return 'https://app.jobsmgr.pro';
  return origin;
}
