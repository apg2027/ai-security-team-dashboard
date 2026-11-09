import type { UserProfile } from './types';

function hasText(value: unknown): boolean {
  return typeof value === 'string' ? value.trim().length > 0 : value != null;
}

function chooseString(existing: string | undefined, incoming: string | undefined): string | undefined {
  return hasText(existing) ? existing : incoming;
}

function chooseNumber(existing: number | undefined, incoming: number | undefined): number | undefined {
  return existing != null ? existing : incoming;
}

function chooseStringArray(existing: string[] | undefined, incoming: string[] | undefined): string[] | undefined {
  return existing && existing.length > 0 ? existing : incoming;
}

function chooseStringForSource(
  existing: string | undefined,
  incoming: string | undefined,
  source: 'file' | 'linkedin' | 'manual' | undefined,
): string | undefined {
  if (source === 'linkedin') return hasText(incoming) ? incoming : existing;
  return chooseString(existing, incoming);
}

function chooseNumberForSource(
  existing: number | undefined,
  incoming: number | undefined,
  source: 'file' | 'linkedin' | 'manual' | undefined,
): number | undefined {
  if (source === 'linkedin') return incoming != null ? incoming : existing;
  return chooseNumber(existing, incoming);
}

function chooseStringArrayForSource(
  existing: string[] | undefined,
  incoming: string[] | undefined,
  source: 'file' | 'linkedin' | 'manual' | undefined,
): string[] | undefined {
  if (source === 'linkedin') return incoming && incoming.length > 0 ? incoming : existing;
  return chooseStringArray(existing, incoming);
}

export function mergeImportedProfile(
  existing: Partial<UserProfile>,
  incoming: Partial<UserProfile>,
  source: 'file' | 'linkedin' | 'manual' = 'manual',
): UserProfile {
  return {
    ...existing,
    ...incoming,
    full_name: chooseStringForSource(existing.full_name, incoming.full_name, source),
    location: chooseStringForSource(existing.location, incoming.location, source),
    picture: chooseStringForSource(existing.picture ?? undefined, incoming.picture ?? undefined, source),
    current_title: chooseStringForSource(existing.current_title, incoming.current_title, source),
    current_company: chooseStringForSource(existing.current_company, incoming.current_company, source),
    linkedin_url: chooseStringForSource(existing.linkedin_url, incoming.linkedin_url, source),
    portfolio_url: chooseStringForSource(existing.portfolio_url, incoming.portfolio_url, source),
    summary: chooseStringForSource(existing.summary, incoming.summary, source),
    base_cv_markdown: chooseStringForSource(existing.base_cv_markdown, incoming.base_cv_markdown, source),
    skills: chooseStringArrayForSource(existing.skills, incoming.skills, source),
    target_roles: chooseStringArrayForSource(existing.target_roles, incoming.target_roles, source),
    target_locations: chooseStringArrayForSource(existing.target_locations, incoming.target_locations, source),
    experience_years: chooseNumberForSource(existing.experience_years, incoming.experience_years, source),
  } as UserProfile;
}
