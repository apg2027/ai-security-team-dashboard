import { normalizeBasePath, getBasePath } from './base-path';

export { normalizeBasePath, getBasePath };

const EXTERNAL_URL_REGEX = /^(?:[a-z+]+:|\/\/)/i;

/**
 * Returns true if running in embedded mode under a sub-path.
 */
export function isEmbedded(): boolean {
  return getBasePath() !== '';
}

/**
 * Prepends the active basePath to a path or asset URL.
 * Standalone hosting is unchanged when basePath is unset.
 *
 * - Returns external URLs (https://, //, mailto:, etc.) unchanged.
 * - Prevents duplicating basePath if path is already prefixed.
 * - Preserves trailing slashes when present (e.g. '/' -> '/jobsmgr/').
 */
export function withBasePath(path: string): string {
  if (!path) {
    const base = getBasePath();
    return base || '';
  }

  if (EXTERNAL_URL_REGEX.test(path)) {
    return path;
  }

  const base = getBasePath();
  if (!base) {
    return path;
  }

  // Already prefixed
  if (path === base || path.startsWith(`${base}/`)) {
    return path;
  }

  const hasTrailingSlash = path.endsWith('/');
  const trimmed = path.replace(/^\/+|\/+$/g, '');

  if (!trimmed) {
    return hasTrailingSlash ? `${base}/` : base;
  }

  return `${base}/${trimmed}${hasTrailingSlash ? '/' : ''}`;
}

/**
 * Specialized helper for static assets (images, icons, etc.)
 */
export function getAssetPath(path: string): string {
  return withBasePath(path);
}
