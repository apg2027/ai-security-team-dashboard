'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { MarkdownEditor } from '@/components/ui/MarkdownEditor';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { getProfile, updateProfile, uploadConnections, getConnections, deleteConnections, getLinkedInAudit, recomputeLinkedInAudit } from '@/lib/api';
import { getLocationSuggestions, normalizeLocationText } from '@/lib/location';
import type { UserProfile, LinkedInAuditResult } from '@/lib/types';
import { AccountTabs } from '@/components/layout/AccountTabs';
import { summarizeProfileImport } from '@/lib/profile-import-summary';

// ─── Field input ──────────────────────────────────────────────────────────────

function Field({
  label,
  id,
  value,
  onChange,
  type = 'text',
  placeholder,
}: {
  label: string;
  id: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-primary">
        {label}
      </label>
      <input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? `Enter ${label.toLowerCase()}`}
        className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary placeholder:text-text-tertiary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors"
      />
    </div>
  );
}

// ─── Tag input ────────────────────────────────────────────────────────────────

function TagInput({
  label,
  tags,
  onChange,
  placeholder,
}: {
  label: string;
  tags: string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
}) {
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);
  const suggestions = label.toLowerCase().includes('location')
    ? getLocationSuggestions(input).filter((suggestion) => !tags.some((tag) => tag.toLowerCase() === suggestion.toLowerCase()))
    : [];

  function addTag(raw = input) {
    const normalized = label.toLowerCase().includes('location') ? normalizeLocationText(raw) : raw.trim();
    if (normalized && !tags.some((tag) => tag.toLowerCase() === normalized.toLowerCase())) {
      onChange([...tags, normalized]);
    }
    setInput('');
    setOpen(false);
  }

  function removeTag(tag: string) {
    onChange(tags.filter((t) => t !== tag));
  }

  function handleKey(e: React.KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag();
    }
    if (e.key === 'Backspace' && !input && tags.length > 0) {
      onChange(tags.slice(0, -1));
    }
    if (e.key === 'Escape') {
      setOpen(false);
    }
  }

  return (
    <div className="space-y-2" data-tag-input-root>
      <label className="text-sm font-medium text-text-primary">{label}</label>
      <div className="flex flex-wrap gap-2 p-2 bg-card border border-card-border rounded-md min-h-[40px] focus-within:border-primary focus-within:ring-1 focus-within:ring-primary/30 transition-colors">
        {tags.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded-full bg-primary-muted border border-primary/20 text-text-primary"
          >
            {tag}
            <button
              type="button"
              onClick={() => removeTag(tag)}
              className="ml-0.5 text-text-tertiary hover:text-danger transition-colors focus:outline-none"
              aria-label={`Remove ${tag}`}
            >
              <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
                <path d="M3 3l6 6M9 3l-6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </span>
        ))}
        <input
          type="text"
          value={input}
          onChange={(e) => { setInput(e.target.value); if (label.toLowerCase().includes('location')) setOpen(true); }}
          onFocus={() => { if (label.toLowerCase().includes('location')) setOpen(true); }}
          onKeyDown={handleKey}
          onBlur={() => { if (input.trim()) addTag(); }}
          placeholder={tags.length === 0 ? (placeholder ?? 'Type and press Enter') : ''}
          className="flex-1 min-w-[120px] bg-transparent text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none"
        />
      </div>
      {label.toLowerCase().includes('location') && open && suggestions.length > 0 && (
        <div className="relative">
          <div className="absolute z-50 top-0 mt-1 w-full bg-surface border border-border rounded-xl shadow-lg py-1 max-h-48 overflow-y-auto">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); addTag(suggestion); }}
                className="w-full text-left px-3 py-1.5 text-sm text-text-secondary hover:text-text-primary hover:bg-card-hover transition-colors"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="text-xs text-text-tertiary">Press Enter or comma to add</p>
    </div>
  );
}

// ─── Skeleton loading ─────────────────────────────────────────────────────────

function ProfileSkeleton() {
  return (
    <div className="space-y-6">
      {[0, 1, 2].map((i) => (
        <Card key={i} padding="lg">
          <Skeleton className="h-5 w-40 mb-4" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[0, 1, 2, 3].map((j) => (
              <div key={j} className="space-y-1.5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-9 w-full" />
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

// ─── Network Connections ─────────────────────────────────────────────────────

function ConnectionsSection() {
  const { toast: showToast } = useToast();
  const [count, setCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    getConnections().then(r => setCount(r.total)).catch(() => setCount(0));
  }, []);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLoading(true);
    try {
      const result = await uploadConnections(file);
      setCount(result.imported);
      showToast(`${result.imported} connections imported`, 'success');
    } catch {
      showToast('Upload failed. Make sure this is a LinkedIn connections CSV.', 'error');
    } finally {
      setLoading(false);
      e.target.value = '';
    }
  }

  async function handleDelete() {
    setLoading(true);
    try {
      await deleteConnections();
      setCount(0);
      showToast('Connections removed', 'success');
    } catch {
      showToast('Failed to remove connections', 'error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card padding="lg">
      <div>
        <h2 className="text-lg font-semibold text-text-primary">Network Connections</h2>
        <p className="text-sm text-text-secondary mt-1">
          Upload your LinkedIn connections export to boost job scores when you have a
          contact at the company.
          {count !== null && count > 0 && (
            <span className="ml-1 text-primary font-medium">{count} connections loaded.</span>
          )}
        </p>
      </div>
      <div className="mt-3">
        <Link href="/network" className="text-xs font-medium text-primary hover:underline">
          Open the network CRM
        </Link>
      </div>
      <div className="flex items-center gap-3 mt-4">
        <label className="cursor-pointer">
          <input
            type="file"
            accept=".csv,.zip"
            className="sr-only"
            onChange={handleUpload}
            disabled={loading}
          />
          <Button variant="secondary" size="sm" disabled={loading} type="button" tabIndex={-1}>
            {loading ? 'Uploading…' : 'Upload LinkedIn CSV'}
          </Button>
        </label>
        {count !== null && count > 0 && (
          <Button variant="ghost" size="sm" onClick={handleDelete} disabled={loading}>
            Remove all
          </Button>
        )}
      </div>
    </Card>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function ProfilePage() {
  const { isLoading: authLoading } = useRequireAuth();
  const { toast: addToast } = useToast();
  const t = useTranslations('profile');

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Form state derived from profile
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [headline, setHeadline] = useState('');
  const [profileSummary, setProfileSummary] = useState('');
  const [openToWork, setOpenToWork] = useState(false);
  const [summary, setSummary] = useState('');

  const [targetRoles, setTargetRoles] = useState<string[]>([]);
  const [targetLocations, setTargetLocations] = useState<string[]>([]);
  const [skills, setSkills] = useState<string[]>([]);

  const [salaryMin, setSalaryMin] = useState('');
  const [salaryMax, setSalaryMax] = useState('');
  const [salaryCurrency, setSalaryCurrency] = useState('GBP');
  const [experienceYears, setExperienceYears] = useState('');

  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [zipCode, setZipCode] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [currentTitle, setCurrentTitle] = useState('');
  const [currentCompany, setCurrentCompany] = useState('');
  const [visaStatus, setVisaStatus] = useState('');
  const [noticePeriod, setNoticePeriod] = useState('');
  const [startDate, setStartDate] = useState('');
  const [gender, setGender] = useState('');
  const [ethnicity, setEthnicity] = useState('');
  const [veteranStatus, setVeteranStatus] = useState('');
  const [disabilityStatus, setDisabilityStatus] = useState('');

  const [baseCv, setBaseCv] = useState('');
  const [baseCoverLetter, setBaseCoverLetter] = useState('');
  const [linkedinAudit, setLinkedinAudit] = useState<LinkedInAuditResult | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditSaving, setAuditSaving] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const importSummary = useMemo(
    () =>
      summarizeProfileImport({
        full_name: fullName,
        linkedin_url: linkedinUrl,
        location,
        current_title: currentTitle,
        current_company: currentCompany,
        portfolio_url: portfolioUrl,
        skills,
        experience_years: experienceYears ? Number(experienceYears) : undefined,
      }),
    [fullName, linkedinUrl, location, currentTitle, currentCompany, portfolioUrl, skills, experienceYears],
  );

  const populate = useCallback((p: UserProfile) => {
    setProfile(p);
    setFullName(p.full_name ?? '');
    setEmail(p.email ?? '');
    setPhone(p.phone ?? '');
    setLocation(p.location ?? '');
    setLinkedinUrl(p.linkedin_url ?? '');
    setPortfolioUrl(p.portfolio_url ?? '');
    setHeadline(p.headline ?? '');
    setProfileSummary(p.profile_summary ?? p.summary ?? '');
    setOpenToWork(Boolean(p.open_to_work));
    setCountry(p.country ?? '');
    setCity(p.city ?? '');
    setState(p.state ?? '');
    setZipCode(p.zip_code ?? '');
    setAddressLine(p.address_line ?? '');
    setCurrentTitle(p.current_title ?? '');
    setCurrentCompany(p.current_company ?? '');
    setVisaStatus(p.visa_status ?? '');
    setNoticePeriod(p.notice_period ?? '');
    setStartDate(p.start_date ?? '');
    setGender(p.gender ?? '');
    setEthnicity(p.ethnicity ?? '');
    setVeteranStatus(p.veteran_status ?? '');
    setDisabilityStatus(p.disability_status ?? '');
    setSummary(p.summary ?? '');
    setTargetRoles(p.target_roles ?? []);
    setTargetLocations((p.target_locations ?? []).map((loc) => normalizeLocationText(loc)));
    setSkills(p.skills ?? []);
    setSalaryMin(p.salary_min != null ? String(p.salary_min) : '');
    setSalaryMax(p.salary_max != null ? String(p.salary_max) : '');
    setSalaryCurrency(p.salary_currency ?? 'GBP');
    setExperienceYears(p.experience_years != null ? String(p.experience_years) : '');
    setBaseCv(p.base_cv_markdown ?? '');
    setBaseCoverLetter(p.base_cover_letter_markdown ?? '');
  }, []);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;

    async function load() {
      setAuditLoading(true);
      try {
        const [p, audit] = await Promise.all([
          getProfile(),
          getLinkedInAudit().catch(() => null),
        ]);
        if (!cancelled) {
          populate(p);
          if (audit) {
            setLinkedinAudit(audit);
            setAuditError(null);
          }
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Failed to load profile.';
        addToast(msg, 'error');
      } finally {
        if (!cancelled) setAuditLoading(false);
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [addToast, authLoading, populate]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await updateProfile({
        full_name: fullName || undefined,
        email: email || undefined,
        phone: phone || undefined,
        location: location || undefined,
        linkedin_url: linkedinUrl || undefined,
        portfolio_url: portfolioUrl || undefined,
        headline: headline || undefined,
        profile_summary: profileSummary || undefined,
        open_to_work: openToWork,
        country: country || undefined,
        city: city || undefined,
        state: state || undefined,
        zip_code: zipCode || undefined,
        address_line: addressLine || undefined,
        current_title: currentTitle || undefined,
        current_company: currentCompany || undefined,
        visa_status: visaStatus || undefined,
        notice_period: noticePeriod || undefined,
        start_date: startDate || undefined,
        gender: gender || undefined,
        ethnicity: ethnicity || undefined,
        veteran_status: veteranStatus || undefined,
        disability_status: disabilityStatus || undefined,
        summary: summary || undefined,
        target_roles: targetRoles,
        target_locations: targetLocations.map((loc) => normalizeLocationText(loc)),
        skills,
        salary_min: salaryMin ? Number(salaryMin) : undefined,
        salary_max: salaryMax ? Number(salaryMax) : undefined,
        salary_currency: salaryCurrency,
        experience_years: experienceYears ? Number(experienceYears) : undefined,
        base_cv_markdown: baseCv || undefined,
        base_cover_letter_markdown: baseCoverLetter || undefined,
      });
      populate(updated);
      addToast(t('profileSaved'), 'success');
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to save profile.';
      addToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecomputeLinkedInAudit() {
    setAuditSaving(true);
    setAuditError(null);
    try {
      const result = await recomputeLinkedInAudit({
        headline: headline || undefined,
        profile_summary: profileSummary || undefined,
        open_to_work: openToWork,
      });
      populate(result.profile);
      setLinkedinAudit(result);
      addToast('LinkedIn audit updated', 'success');
    } catch (err) {
      const msg = err && typeof err === 'object' && 'message' in err
        ? (err as { message: string }).message
        : 'Failed to recompute LinkedIn audit.';
      setAuditError(msg);
      addToast(msg, 'error');
    } finally {
      setAuditSaving(false);
    }
  }

  if (authLoading || loading) {
    return (
      <div className="p-6 max-w-dashboard mx-auto space-y-6">
        <div>
          <Skeleton className="h-7 w-40 mb-2" />
          <Skeleton className="h-4 w-64" />
        </div>
        <ProfileSkeleton />
      </div>
    );
  }

  return (
    <>
      <form onSubmit={handleSave} className="p-6 max-w-dashboard mx-auto space-y-6 animate-fade-in">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold text-text-primary">{t('title')}</h1>
            <p className="text-sm text-text-secondary mt-1">
              {t('subtitle')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" loading={saving} size="sm">
              <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                <path d="M13 3H5.5L3 5.5V13h10V3z" stroke="currentColor" strokeWidth="1.2" />
                <rect x="5.5" y="9.5" width="5" height="3.5" rx="0.5" stroke="currentColor" strokeWidth="1.2" />
                <rect x="6" y="3" width="4" height="3" rx="0.5" stroke="currentColor" strokeWidth="1.2" />
              </svg>
              {t('saveProfile')}
            </Button>
          </div>
        </div>

        <AccountTabs />

        <Card padding="lg" className="border-primary/20 bg-primary/5">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-lg font-semibold text-text-primary">Profile import summary</h2>
              <p className="text-sm text-text-secondary mt-1">
                LinkedIn/CV import is partial. We keep what was found and you can fill the rest in manually.
              </p>
              {importSummary.missing.length > 0 && (
                <p className="text-sm text-warning mt-2">
                  Import can misread source text, so some fields may be incomplete or incorrect. Please review and update the missing or questionable fields.
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <Badge colorClass="text-success" bgClass="bg-success-muted" borderClass="border-success/20">
                {importSummary.imported.length} imported
              </Badge>
              <Badge colorClass="text-warning" bgClass="bg-warning-muted" borderClass="border-warning/20">
                {importSummary.missing.length} still needed
              </Badge>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <div className="rounded-lg border border-success/20 bg-success-muted/30 p-4">
              <p className="text-[11px] uppercase tracking-wide text-text-tertiary mb-2">Imported</p>
              {importSummary.imported.length > 0 ? (
                <p className="text-sm text-text-secondary leading-6">{importSummary.imported.join(', ')}</p>
              ) : (
                <p className="text-sm text-text-secondary">No fields have been imported yet.</p>
              )}
            </div>
            <div className="rounded-lg border border-warning/20 bg-warning/5 p-4">
              <p className="text-[11px] uppercase tracking-wide text-text-tertiary mb-2">Still needed</p>
              {importSummary.missing.length > 0 ? (
                <p className="text-sm text-text-secondary leading-6">{importSummary.missing.join(', ')}</p>
              ) : (
                <p className="text-sm text-text-secondary">Nothing missing right now.</p>
              )}
            </div>
          </div>
        </Card>

        {/* Basic Info */}
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">{t('basicInfo')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label={t('fullName')} id="fullName" value={fullName} onChange={setFullName} placeholder="Jane Smith" />
            <Field label={t('email')} id="email" value={email} onChange={setEmail} type="email" placeholder="jane@example.com" />
            <Field label={t('phone')} id="phone" value={phone} onChange={setPhone} type="tel" placeholder="+44 7700 900000" />
            <div className="space-y-1.5">
              <Field label={t('linkedinUrl')} id="linkedin" value={linkedinUrl} onChange={setLinkedinUrl} type="url" placeholder="https://linkedin.com/in/..." />
              {!linkedinUrl && (
                <p className="text-xs text-text-tertiary">
                  Find yours at{' '}
                  <a href="https://www.linkedin.com/in/" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                    linkedin.com/in/your-name
                  </a>
                </p>
              )}
            </div>
            <Field label={t('portfolioUrl')} id="portfolio" value={portfolioUrl} onChange={setPortfolioUrl} type="url" placeholder="https://yoursite.com" />
          </div>

          <h3 className="text-sm font-semibold text-text-secondary mt-6 mb-3 uppercase tracking-wide">{t('address')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label={t('addressLine')} id="addressLine" value={addressLine} onChange={setAddressLine} placeholder="123 Main Street" />
            <Field label={t('city')} id="city" value={city} onChange={setCity} placeholder="London" />
            <Field label={t('stateRegion')} id="state" value={state} onChange={setState} placeholder="England" />
            <Field label={t('zipCode')} id="zipCode" value={zipCode} onChange={setZipCode} placeholder="SW1A 1AA" />
            <Field label={t('country')} id="country" value={country} onChange={setCountry} placeholder="United Kingdom" />
            <Field label={t('locationGeneral')} id="location" value={location} onChange={setLocation} placeholder="London, UK" />
          </div>

          <div className="mt-6 space-y-1.5">
            <label htmlFor="summary" className="text-sm font-medium text-text-primary">{t('professionalSummary')}</label>
            <textarea
              id="summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={3}
              placeholder="A brief professional summary used in generated materials..."
              className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary placeholder:text-text-tertiary px-3 py-2 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors resize-none"
            />
          </div>
        </Card>

        <Card padding="lg" className="border-primary/20 bg-primary/5">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-lg font-semibold text-text-primary">LinkedIn Optimizer</h2>
              <p className="text-sm text-text-secondary mt-1">
                Tighten your headline, summary, and visibility signals. Recompute after saving to see the improvement loop.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Badge colorClass="text-text-secondary" bgClass="bg-card-hover" borderClass="border-border-subtle">
                {linkedinAudit?.audit.score ?? profile?.linkedin_audit_score ?? 0}/100
              </Badge>
              <Button type="button" variant="secondary" size="sm" onClick={handleRecomputeLinkedInAudit} loading={auditSaving}>
                Recompute score
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <Field
              label="LinkedIn Headline"
              id="headline"
              value={headline}
              onChange={setHeadline}
              placeholder="Senior Software Engineer | Data + Platforms"
            />
            <label className="space-y-1.5">
              <span className="text-sm font-medium text-text-primary">Open to work</span>
              <div className="flex items-center gap-3 rounded-md bg-card border border-card-border px-3 h-9">
                <input
                  type="checkbox"
                  checked={openToWork}
                  onChange={(e) => setOpenToWork(e.target.checked)}
                  className="w-4 h-4 accent-primary"
                />
                <span className="text-sm text-text-secondary">Make recruiter discovery easier</span>
              </div>
            </label>
          </div>

          <div className="mt-4 space-y-1.5">
            <label htmlFor="profileSummary" className="text-sm font-medium text-text-primary">LinkedIn Summary</label>
            <textarea
              id="profileSummary"
              value={profileSummary}
              onChange={(e) => setProfileSummary(e.target.value)}
              rows={4}
              placeholder="A concise profile summary focused on your role, impact, and target jobs..."
              className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary placeholder:text-text-tertiary px-3 py-2 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors resize-none"
            />
          </div>

          {auditError && (
            <div className="mt-4 rounded-lg border border-danger/20 bg-danger-muted px-4 py-3 text-sm text-danger">
              {auditError}
            </div>
          )}

          <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="rounded-lg border border-card-border bg-card p-4 lg:col-span-2 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Checklist</p>
                  <p className="text-sm text-text-secondary mt-1">What is helping or hurting your profile right now.</p>
                </div>
                {auditLoading && <span className="text-xs text-text-tertiary">Loading...</span>}
              </div>

              {linkedinAudit?.audit.findings?.length ? (
                <div className="space-y-3">
                  {linkedinAudit.audit.findings.map((item) => (
                    <div key={`${item.field}-${item.title}`} className="rounded-lg border border-card-border bg-background p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium text-text-primary">{item.title}</p>
                          <p className="text-xs text-text-secondary mt-0.5">{item.detail}</p>
                        </div>
                        <Badge
                          colorClass={
                            item.status === 'good'
                              ? 'text-success'
                              : item.status === 'warning'
                                ? 'text-warning'
                                : 'text-danger'
                          }
                          bgClass={
                            item.status === 'good'
                              ? 'bg-success/10'
                              : item.status === 'warning'
                                ? 'bg-warning/10'
                                : 'bg-danger-muted'
                          }
                          borderClass="border-card-border"
                        >
                          {item.status}
                        </Badge>
                      </div>
                      <p className="text-xs text-text-tertiary mt-2">{item.action}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-text-secondary">Run the audit to see a checklist of improvements.</p>
              )}
            </div>

            <div className="rounded-lg border border-card-border bg-card p-4 space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Recommendations</p>
                <ul className="mt-2 space-y-2 text-sm text-text-secondary list-disc pl-5">
                  {(linkedinAudit?.audit.recommendations ?? []).length > 0 ? (
                    linkedinAudit!.audit.recommendations.map((rec) => <li key={rec}>{rec}</li>)
                  ) : (
                    <li>Recompute to generate concrete suggestions.</li>
                  )}
                </ul>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">History</p>
                <div className="mt-2 space-y-2">
                  {(linkedinAudit?.history ?? []).slice(0, 4).map((item) => (
                    <div key={item.id} className="rounded-md border border-card-border bg-background px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium text-text-primary">{item.score}/100</span>
                        <span className="text-xs text-text-tertiary">{new Date(item.created_at).toLocaleDateString()}</span>
                      </div>
                      <p className="text-xs text-text-secondary mt-1">{item.recommendations[0] ?? 'Saved audit'}</p>
                    </div>
                  ))}
                  {(linkedinAudit?.history ?? []).length === 0 && (
                    <p className="text-sm text-text-secondary">No saved audits yet.</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* Target Roles */}
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-1">{t('targetRoles')}</h2>
          <p className="text-sm text-text-secondary mb-4">
            {t('targetRolesDesc')}
          </p>
          <TagInput
            label={t('targetRoles')}
            tags={targetRoles}
            onChange={setTargetRoles}
            placeholder="e.g. Senior Software Engineer"
          />

          <div className="mt-4">
            <TagInput
              label={t('targetLocations')}
              tags={targetLocations}
              onChange={setTargetLocations}
              placeholder="e.g. London, Remote"
            />
          </div>
        </Card>

        {/* Skills */}
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-1">{t('skills')}</h2>
          <p className="text-sm text-text-secondary mb-4">
            {t('skillsDesc')}
          </p>
          <TagInput
            label={t('skills')}
            tags={skills}
            onChange={setSkills}
            placeholder="e.g. TypeScript, React, AWS"
          />
          {skills.length > 0 && (
            <p className="text-xs text-text-tertiary mt-2">{skills.length} skill{skills.length !== 1 ? 's' : ''} added</p>
          )}
        </Card>

        {/* Salary + Experience */}
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">{t('salaryExperience')}</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <Field
              label={t('minSalary')}
              id="salaryMin"
              value={salaryMin}
              onChange={setSalaryMin}
              type="number"
              placeholder="e.g. 80000"
            />
            <Field
              label={t('maxSalary')}
              id="salaryMax"
              value={salaryMax}
              onChange={setSalaryMax}
              type="number"
              placeholder="e.g. 120000"
            />
            <div className="space-y-1.5">
              <label htmlFor="currency" className="text-sm font-medium text-text-primary">{t('currency')}</label>
              <select
                id="currency"
                value={salaryCurrency}
                onChange={(e) => setSalaryCurrency(e.target.value)}
                className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors cursor-pointer"
              >
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="AUD">AUD</option>
                <option value="CAD">CAD</option>
                <option value="JPY">JPY</option>
                <option value="THB">THB</option>
              </select>
            </div>
            <Field
              label={t('yearsExperience')}
              id="experience"
              value={experienceYears}
              onChange={setExperienceYears}
              type="number"
              placeholder="e.g. 5"
            />
          </div>
        </Card>

        {/* Employment & Availability */}
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-4">Employment &amp; Availability</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Current Title" id="currentTitle" value={currentTitle} onChange={setCurrentTitle} placeholder="Senior Software Engineer" />
            <Field label="Current Company" id="currentCompany" value={currentCompany} onChange={setCurrentCompany} placeholder="Acme Corp" />
            <div className="space-y-1.5">
              <label htmlFor="visaStatus" className="text-sm font-medium text-text-primary">Work Authorization</label>
              <select
                id="visaStatus"
                value={visaStatus}
                onChange={(e) => setVisaStatus(e.target.value)}
                className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors cursor-pointer"
              >
                <option value="">— Select —</option>
                <option value="Authorized to work">Authorized to work</option>
                <option value="Require sponsorship">Require sponsorship</option>
                <option value="Citizen">Citizen</option>
                <option value="Permanent resident">Permanent resident</option>
                <option value="Work permit">Work permit</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="noticePeriod" className="text-sm font-medium text-text-primary">Notice Period</label>
              <select
                id="noticePeriod"
                value={noticePeriod}
                onChange={(e) => setNoticePeriod(e.target.value)}
                className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors cursor-pointer"
              >
                <option value="">— Select —</option>
                <option value="Immediately available">Immediately available</option>
                <option value="1 week">1 week</option>
                <option value="2 weeks">2 weeks</option>
                <option value="1 month">1 month</option>
                <option value="2 months">2 months</option>
                <option value="3 months">3 months</option>
              </select>
            </div>
            <Field label="Earliest Start Date" id="startDate" value={startDate} onChange={setStartDate} type="date" />
          </div>
        </Card>

        {/* EEO Self-Identification (Optional) */}
        <Card padding="lg">
          <h2 className="text-lg font-semibold text-text-primary mb-1">EEO Self-Identification</h2>
          <p className="text-sm text-text-secondary mb-4">
            Optional. Used to auto-fill equal opportunity questions on application forms.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="gender" className="text-sm font-medium text-text-primary">Gender</label>
              <select
                id="gender"
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors cursor-pointer"
              >
                <option value="">— Prefer not to say —</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Non-binary">Non-binary</option>
                <option value="Prefer to self-describe">Prefer to self-describe</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="ethnicity" className="text-sm font-medium text-text-primary">Ethnicity</label>
              <select
                id="ethnicity"
                value={ethnicity}
                onChange={(e) => setEthnicity(e.target.value)}
                className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors cursor-pointer"
              >
                <option value="">— Prefer not to say —</option>
                <option value="Hispanic or Latino">Hispanic or Latino</option>
                <option value="White">White</option>
                <option value="Black or African American">Black or African American</option>
                <option value="Asian">Asian</option>
                <option value="Native Hawaiian or Pacific Islander">Native Hawaiian or Pacific Islander</option>
                <option value="American Indian or Alaska Native">American Indian or Alaska Native</option>
                <option value="Two or more races">Two or more races</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="veteranStatus" className="text-sm font-medium text-text-primary">Veteran Status</label>
              <select
                id="veteranStatus"
                value={veteranStatus}
                onChange={(e) => setVeteranStatus(e.target.value)}
                className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors cursor-pointer"
              >
                <option value="">— Prefer not to say —</option>
                <option value="I am not a protected veteran">I am not a protected veteran</option>
                <option value="I identify as a protected veteran">I identify as a protected veteran</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="disabilityStatus" className="text-sm font-medium text-text-primary">Disability Status</label>
              <select
                id="disabilityStatus"
                value={disabilityStatus}
                onChange={(e) => setDisabilityStatus(e.target.value)}
                className="w-full bg-card border border-card-border rounded-md text-sm text-text-primary px-3 h-9 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-colors cursor-pointer"
              >
                <option value="">— Prefer not to say —</option>
                <option value="Yes, I have a disability">Yes, I have a disability</option>
                <option value="No, I do not have a disability">No, I do not have a disability</option>
              </select>
            </div>
          </div>
        </Card>

        {/* Base CV */}
        <Card padding="lg">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-lg font-semibold text-text-primary">{t('baseCv')}</h2>
            {baseCv && (
              <Badge colorClass="text-success" bgClass="bg-success-muted" borderClass="border-success/20">
                {baseCv.split('\n').length} lines
              </Badge>
            )}
          </div>
          <p className="text-sm text-text-secondary mb-3">
            {t('baseCvDesc')}
          </p>
          <MarkdownEditor
            value={baseCv}
            onChange={setBaseCv}
            rows={18}
            placeholder={`# Jane Smith\n\nSenior Software Engineer with 8 years of experience...\n\n## Experience\n\n### Company Name | Senior Engineer\n*Jan 2020 – Present*\n\n- Led migration to microservices architecture\n- Reduced API latency by 40%\n\n## Education\n\n### University of London\nBSc Computer Science, First Class Honours`}
          />
        </Card>

        {/* Base Covering Letter */}
        <Card padding="lg">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-lg font-semibold text-text-primary">{t('baseCoverLetter')}</h2>
            {baseCoverLetter && (
              <Badge colorClass="text-success" bgClass="bg-success-muted" borderClass="border-success/20">
                {baseCoverLetter.split('\n').length} lines
              </Badge>
            )}
          </div>
          <p className="text-sm text-text-secondary mb-3">
            {t('baseCoverLetterDesc')}
          </p>
          <MarkdownEditor
            value={baseCoverLetter}
            onChange={setBaseCoverLetter}
            rows={14}
            placeholder={`Dear Hiring Manager,\n\nI am writing to express my interest in the **[Role]** position at **[Company]**.\n\nWith [X] years of experience in software engineering, I bring strong expertise in...\n\n## Why I'm a Great Fit\n\n- Deep experience with [relevant tech stack]\n- Track record of delivering high-impact projects\n- Passionate about [domain/industry]\n\nI would welcome the opportunity to discuss how my background aligns with your needs.\n\nBest regards,\nJane Smith`}
          />
        </Card>

        {/* Save button (bottom) */}
        <div className="flex justify-end pb-6">
          <Button type="submit" loading={saving}>
            {t('saveProfile')}
          </Button>
        </div>
      </form>

      {/* Network Connections — outside form, no save needed */}
      <div className="px-6 pb-6 max-w-dashboard mx-auto">
        <ConnectionsSection />
      </div>
    </>
  );
}
