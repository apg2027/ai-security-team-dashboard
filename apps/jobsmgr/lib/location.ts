const COMMON_LOCATIONS = [
  'Remote',
  'Riyadh',
  'Jeddah',
  'Dubai',
  'Abu Dhabi',
  'Doha',
  'Kuwait City',
  'Muscat',
  'London',
  'Manchester',
  'Edinburgh',
  'Dublin',
  'Paris',
  'Berlin',
  'Amsterdam',
  'Zurich',
  'Geneva',
  'Barcelona',
  'Madrid',
  'Lisbon',
  'Milan',
  'Rome',
  'New York',
  'San Francisco',
  'Los Angeles',
  'Seattle',
  'Austin',
  'Toronto',
  'Vancouver',
  'Montreal',
  'Singapore',
  'Hong Kong',
  'Tokyo',
  'Osaka',
  'Seoul',
  'Sydney',
  'Melbourne',
  'Auckland',
  'Bangkok',
  'Kuala Lumpur',
  'Jakarta',
  'Manila',
  'Bengaluru',
  'Mumbai',
  'Delhi',
  'Cairo',
  'Cape Town',
  'Johannesburg',
] as const;

const LOCATION_ALIASES: Record<string, string> = {
  riyahd: 'Riyadh',
  riyad: 'Riyadh',
};

function normalizeSegment(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  const matrix = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i += 1) matrix[i][0] = i;
  for (let j = 0; j <= b.length; j += 1) matrix[0][j] = j;

  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost,
      );
    }
  }

  return matrix[a.length][b.length];
}

function normalizeCandidate(segment: string): string {
  const trimmed = normalizeSegment(segment);
  if (!trimmed) return '';

  const alias = LOCATION_ALIASES[trimmed.toLowerCase()];
  if (alias) return alias;

  const exact = COMMON_LOCATIONS.find((location) => location.toLowerCase() === trimmed.toLowerCase());
  if (exact) return exact;

  const lower = trimmed.toLowerCase();
  const match = COMMON_LOCATIONS.find((location) => {
    const candidate = location.toLowerCase();
    const limit = Math.max(1, Math.floor(Math.min(candidate.length, lower.length) / 4));
    return levenshtein(candidate, lower) <= limit;
  });
  return match ?? trimmed;
}

export function normalizeLocationText(value: string): string {
  const trimmed = normalizeSegment(value);
  if (!trimmed) return '';

  return trimmed
    .split(',')
    .map((segment, index) => (index === 0 ? normalizeCandidate(segment) : normalizeSegment(segment)))
    .filter(Boolean)
    .join(', ');
}

export function getLocationSuggestions(query: string, limit = 6): string[] {
  const trimmed = normalizeSegment(query);
  const search = trimmed.split(',')[0].toLowerCase();

  return COMMON_LOCATIONS
    .filter((location) => {
      if (!search) return true;
      const candidate = location.toLowerCase();
      return (
        candidate.includes(search) ||
        search.includes(candidate) ||
        levenshtein(candidate, search) <= Math.max(1, Math.floor(Math.min(candidate.length, search.length) / 4))
      );
    })
    .slice(0, limit);
}
