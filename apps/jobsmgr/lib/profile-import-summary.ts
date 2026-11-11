export type ProfileImportSummary = {
  imported: string[];
  missing: string[];
};

export type ProfileImportSummaryInput = {
  full_name?: string | null;
  linkedin_url?: string | null;
  location?: string | null;
  current_title?: string | null;
  current_company?: string | null;
  portfolio_url?: string | null;
  skills?: string[] | null;
  experience_years?: number | null;
};

const FIELD_LABELS: Array<{
  label: string;
  isFilled: (value: ProfileImportSummaryInput) => boolean;
}> = [
  { label: 'full name', isFilled: (value) => typeof value.full_name === 'string' && value.full_name.trim().length > 0 },
  { label: 'LinkedIn URL', isFilled: (value) => typeof value.linkedin_url === 'string' && value.linkedin_url.trim().length > 0 },
  { label: 'location', isFilled: (value) => typeof value.location === 'string' && value.location.trim().length > 0 },
  { label: 'current title', isFilled: (value) => typeof value.current_title === 'string' && value.current_title.trim().length > 0 },
  { label: 'current company', isFilled: (value) => typeof value.current_company === 'string' && value.current_company.trim().length > 0 },
  { label: 'portfolio URL', isFilled: (value) => typeof value.portfolio_url === 'string' && value.portfolio_url.trim().length > 0 },
  { label: 'skills', isFilled: (value) => Array.isArray(value.skills) && value.skills.length > 0 },
  { label: 'years of experience', isFilled: (value) => typeof value.experience_years === 'number' && value.experience_years > 0 },
];

export function summarizeProfileImport(profile: ProfileImportSummaryInput): ProfileImportSummary {
  const imported: string[] = [];
  const missing: string[] = [];

  for (const field of FIELD_LABELS) {
    (field.isFilled(profile) ? imported : missing).push(field.label);
  }

  return { imported, missing };
}
