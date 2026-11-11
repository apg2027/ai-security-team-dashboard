/**
 * Normalizes a candidate base path:
 * - Empty, null, undefined, whitespace, or "/" -> ""
 * - Ensures single leading slash
 * - Strips trailing slashes
 *
 * @param {string | null | undefined} raw
 * @returns {string}
 */
function normalizeBasePath(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const cleaned = trimmed.replace(/^\/+|\/+$/g, '');
  if (!cleaned) return '';

  return `/${cleaned}`;
}

/**
 * Resolves the active base path from environment variables.
 * Prioritizes NEXT_PUBLIC_BASE_PATH, then BASE_PATH.
 *
 * @returns {string}
 */
function getBasePath() {
  const envVar =
    (typeof process !== 'undefined' &&
      process.env &&
      (process.env.NEXT_PUBLIC_BASE_PATH || process.env.BASE_PATH)) ||
    '';
  return normalizeBasePath(envVar);
}

module.exports = {
  normalizeBasePath,
  getBasePath,
};
