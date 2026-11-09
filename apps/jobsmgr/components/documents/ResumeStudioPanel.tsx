'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { DiffViewer } from '@/components/tailor/DiffViewer';
import { ResumePreview } from './ResumePreview';
import { FileText, History } from 'lucide-react';
import {
  createResumeVersion,
  getAllMaterials,
  getJobResumeAnalysis,
  getJobs,
  getMaterials,
  getProfile,
  updateProfile,
  updateMaterial,
} from '@/lib/api';
import type { JobListing, Material, ResumeAnalysisResult } from '@/lib/types';
import { timeAgo } from '@/lib/utils';
import { Edit2 } from 'lucide-react';

type MaterialWithJob = Material & {
  job_title?: string;
  company_name?: string;
};

type NoticeTone = 'success' | 'error' | 'neutral';

interface ResumeStudioPanelProps {
  initialJobId?: string | null;
}

function ToneNotice({ tone, children }: { tone: NoticeTone; children: ReactNode }) {
  const toneClass = {
    success: 'border-success/20 bg-success/10 text-success',
    error: 'border-danger/20 bg-danger-muted text-danger',
    neutral: 'border-border bg-surface-raised text-text-secondary',
  }[tone];

  return (
    <div className={`rounded-lg border px-3 py-2 text-sm ${toneClass}`}>
      {children}
    </div>
  );
}

function ScorePill({ score }: { score: number }) {
  const tone =
    score >= 70 ? 'text-success border-success/20 bg-success/10' :
    score >= 40 ? 'text-warning border-warning/20 bg-warning/10' :
    'text-danger border-danger/20 bg-danger-muted';

  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-sm font-semibold ${tone}`}>
      {score}/100
    </span>
  );
}

function ResumeSourceBadge({ source }: { source: ResumeAnalysisResult['source']['source'] }) {
  const label =
    source === 'material' ? 'Latest tailored CV' :
    source === 'manual' ? 'Manual resume text' :
    source === 'profile' ? 'Profile CV' :
    'No resume source';

  return (
    <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
      {label}
    </Badge>
  );
}

function getResumeMaterialLabel(material: Pick<Material, 'type' | 'title' | 'version_label'>) {
  if (material.type === 'tailored_cv') {
    return material.version_label || 'Resume Draft';
  }
  return material.title ?? 'Untitled version';
}

export function ResumeStudioPanel({ initialJobId }: ResumeStudioPanelProps) {
  const [jobs, setJobs] = useState<JobListing[]>([]);
  const [library, setLibrary] = useState<MaterialWithJob[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(initialJobId ?? null);
  const [analysis, setAnalysis] = useState<ResumeAnalysisResult | null>(null);
  const [jobMaterials, setJobMaterials] = useState<Material[]>([]);
  const [profileCv, setProfileCv] = useState('');
  const [versionLabel, setVersionLabel] = useState('Version 1');
  const [compareVersionId, setCompareVersionId] = useState<string | null>(null);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [loadingAnalysis, setLoadingAnalysis] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [notice, setNotice] = useState<{ tone: NoticeTone; text: string } | null>(null);
  const [viewMode, setViewMode] = useState<'preview' | 'history' | 'edit'>('preview');
  const [editContent, setEditContent] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    if (initialJobId) {
      setSelectedJobId(initialJobId);
    }
  }, [initialJobId]);

  useEffect(() => {
    let cancelled = false;
    setLoadingLibrary(true);

    Promise.all([
      getJobs({ page_size: 30, sort_by: 'discovered_at', sort_order: 'desc' }),
      getAllMaterials('tailored_cv'),
      getProfile(),
    ])
      .then(([jobsResult, materials, profile]) => {
        if (cancelled) return;
        setJobs(jobsResult.data);
        setLibrary(materials as MaterialWithJob[]);
        setProfileCv(profile.base_cv_markdown ?? '');

        setSelectedJobId((current) => {
          if (current) return current;
          const fromLibrary = (materials as MaterialWithJob[]).find((m) => m.job_listing_id)?.job_listing_id ?? null;
          return fromLibrary ?? jobsResult.data[0]?.id ?? null;
        });
      })
      .catch(() => {
        if (cancelled) return;
        setJobs([]);
        setLibrary([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingLibrary(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!selectedJobId) {
      setAnalysis(null);
      setJobMaterials([]);
      return;
    }

    let cancelled = false;
    setLoadingAnalysis(true);
    setNotice(null);

      Promise.all([
        getJobResumeAnalysis(selectedJobId),
        getMaterials(selectedJobId),
      ])
      .then(([resumeAnalysis, materials]) => {
        if (cancelled) return;
        setAnalysis(resumeAnalysis);
        setJobMaterials(materials);
        setVersionLabel(`Version ${resumeAnalysis.versions.length + 1}`);
      })
      .catch((err) => {
        if (cancelled) return;
        setAnalysis(null);
        setJobMaterials([]);
        setNotice({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to load resume analysis.',
        });
      })
      .finally(() => {
        if (!cancelled) setLoadingAnalysis(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedJobId]);

  useEffect(() => {
    if (!selectedJobId || !jobMaterials.some((material) => material.status === 'processing')) return;

    const timer = window.setInterval(() => {
      getMaterials(selectedJobId)
        .then(setJobMaterials)
        .catch(() => {});
    }, 5000);

    return () => window.clearInterval(timer);
  }, [jobMaterials, selectedJobId]);

  const selectedJob = useMemo(() => {
    if (!selectedJobId) return null;
    return jobs.find((job) => job.id === selectedJobId) ?? (analysis ? {
      id: analysis.job.id,
      title: analysis.job.title ?? 'Unknown job',
      company_name: analysis.job.company_name ?? undefined,
      location: analysis.job.location ?? undefined,
      ats_system: analysis.job.ats_system ?? undefined,
    } as JobListing : null);
  }, [analysis, jobs, selectedJobId]);

  const filteredLibrary = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return library;
    return library.filter((material) =>
      [material.title, material.job_title, material.company_name, material.version_label]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q))
    );
  }, [library, search]);

  const latestTailoredMaterial = useMemo(
    () => jobMaterials.find((m) => m.type === 'tailored_cv' && (m.body ?? '').trim()) ?? null,
    [jobMaterials],
  );

  const selectedJobTailoredMaterials = useMemo(
    () => jobMaterials.filter((m) => m.type === 'tailored_cv'),
    [jobMaterials],
  );

  const handleSaveVersion = async () => {
    if (!selectedJobId) return;

    const resumeText = latestTailoredMaterial?.body?.trim() || profileCv.trim();
    if (!resumeText) {
      setNotice({
        tone: 'error',
        text: 'Add a base CV to your profile before saving a resume version.',
      });
      return;
    }

    setSaving(true);
    try {
        const result = await createResumeVersion({
        job_listing_id: selectedJobId,
        version_label: versionLabel.trim() || undefined,
        resume_text: latestTailoredMaterial ? undefined : resumeText,
        material_id: latestTailoredMaterial?.id,
      });

      const [freshAnalysis, freshMaterials] = await Promise.all([
        getJobResumeAnalysis(selectedJobId),
        getMaterials(selectedJobId),
      ]);

      setAnalysis(freshAnalysis);
      setJobMaterials(freshMaterials);
      setVersionLabel(`Version ${freshAnalysis.versions.length + 1}`);
      setNotice({
        tone: 'success',
        text: `Saved ${result.version.version_label || 'Resume Snapshot'}.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to save resume version.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!selectedJobId) return;
    setSavingEdit(true);
    try {
      if (latestTailoredMaterial?.id) {
        await updateMaterial(latestTailoredMaterial.id, { body: editContent });
        setNotice({ tone: 'success', text: 'Resume draft updated successfully.' });
      } else if (!latestVersionBody && !latestTailoredMaterial?.body && profileCv) {
        await updateProfile({ base_cv_markdown: editContent });
        setProfileCv(editContent);
        setNotice({ tone: 'success', text: 'Master Profile CV updated successfully.' });
      } else {
        await createResumeVersion({
          job_listing_id: selectedJobId,
          version_label: 'Edited Snapshot',
          resume_text: editContent,
        });
        setNotice({ tone: 'success', text: 'Saved edited resume as a new snapshot.' });
      }
      
      const [freshAnalysis, freshMaterials] = await Promise.all([
        getJobResumeAnalysis(selectedJobId),
        getMaterials(selectedJobId),
      ]);
      setAnalysis(freshAnalysis);
      setJobMaterials(freshMaterials);
      setViewMode('preview');
    } catch (err) {
      setNotice({ tone: 'error', text: err instanceof Error ? err.message : 'Failed to save edits.' });
    } finally {
      setSavingEdit(false);
    }
  };

  const selectedJobVersions = useMemo(() => analysis?.versions ?? [], [analysis]);
  const foundKeywords = analysis?.keywords_found ?? [];
  const missingKeywords = analysis?.keywords_missing ?? [];
  const currentScore = analysis?.score ?? 0;
  const coverage = analysis ? Math.round(analysis.coverage * 100) : 0;
  const materialBodyById = useMemo(() => {
    const map = new Map<string, string>();
    for (const material of selectedJobTailoredMaterials) {
      if (material.id && (material.body ?? '').trim()) {
        map.set(material.id, material.body ?? '');
      }
    }
    return map;
  }, [selectedJobTailoredMaterials]);

  const latestVersion = selectedJobVersions[0] ?? null;
  const latestVersionBody = latestVersion?.material_id ? materialBodyById.get(latestVersion.material_id) ?? null : null;
  const compareVersion = useMemo(() => {
    if (!selectedJobVersions.length) return null;
    if (compareVersionId) {
      return selectedJobVersions.find((version) => version.material_id === compareVersionId) ?? null;
    }
    return selectedJobVersions[1] ?? selectedJobVersions[0] ?? null;
  }, [compareVersionId, selectedJobVersions]);
  const compareVersionBody = compareVersion?.material_id ? materialBodyById.get(compareVersion.material_id) ?? null : null;

  useEffect(() => {
    if (!selectedJobVersions.length) {
      setCompareVersionId(null);
      return;
    }
    const nextDefault = selectedJobVersions[1]?.material_id ?? selectedJobVersions[0]?.material_id ?? null;
    setCompareVersionId((current) => {
      if (current && selectedJobVersions.some((version) => version.material_id === current)) {
        return current;
      }
      return nextDefault;
    });
  }, [selectedJobVersions]);

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <Card padding="md" className="space-y-3 h-fit lg:sticky lg:top-6">
        <div>
          <h2 className="text-base font-semibold text-text-primary">Resume Library</h2>
          <p className="mt-1 text-xs text-text-secondary">
            Pick a saved CV version or a job to inspect the ATS score and missing keywords.
          </p>
        </div>

        <label className="block">
          <span className="sr-only">Search resume versions</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search jobs or versions"
            className="w-full rounded-lg bg-background border border-border px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:ring-2 focus:ring-primary/50"
          />
        </label>

        <div className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
          {loadingLibrary ? (
            <p className="text-sm text-text-secondary">Loading resume library…</p>
          ) : filteredLibrary.length > 0 ? (
            filteredLibrary.map((material) => {
              const active = material.job_listing_id === selectedJobId;
              return (
                <button
                  key={material.id}
                  type="button"
                  onClick={() => material.job_listing_id && setSelectedJobId(material.job_listing_id)}
                  className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                    active
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-background hover:bg-surface-raised'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">
                        {getResumeMaterialLabel(material)}
                      </p>
                      <p className="truncate text-xs text-text-secondary">
                        {[material.job_title, material.company_name].filter(Boolean).join(' at ') || 'No job linked'}
                      </p>
                    </div>
                    <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                      {material.ats_score ?? 0}
                    </Badge>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-text-tertiary">
                    <span>{material.version_label ?? 'Version'}</span>
                    <span>{timeAgo(material.updated_at)}</span>
                  </div>
                </button>
              );
            })
          ) : (
            <div className="rounded-lg border border-dashed border-border bg-background p-4 text-sm text-text-secondary">
              No saved resume versions yet.
            </div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-surface-raised p-3 text-xs text-text-secondary">
          Resume exports are ATS-validated on the server before PDF download.
        </div>
      </Card>

      <div className="space-y-4">
        <Card padding="md" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-semibold text-text-primary">Resume Studio</h2>
              <p className="mt-1 text-sm text-text-secondary">
                Review the ATS score, track resume versions, and jump back into tailoring for the selected job.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {selectedJobId && (
                <Link
                  href={`/tailor?job_id=${selectedJobId}`}
                  className="inline-flex items-center justify-center rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-raised"
                >
                  Open Tailor
                </Link>
              )}
              {selectedJobId && (
                <Link
                  href={`/jobs?selected=${selectedJobId}`}
                  className="inline-flex items-center justify-center rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-raised"
                >
                  View Job
                </Link>
              )}
              <Button variant="secondary" size="sm" onClick={handleSaveVersion} loading={saving} disabled={!selectedJobId || loadingAnalysis || !analysis}>
                Save snapshot
              </Button>
            </div>
          </div>

          {notice && <ToneNotice tone={notice.tone}>{notice.text}</ToneNotice>}

          {loadingAnalysis ? (
            <p className="text-sm text-text-secondary">Loading resume analysis…</p>
          ) : !selectedJobId ? (
            <p className="text-sm text-text-secondary">Pick a job from the library to start.</p>
          ) : analysis ? (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-lg border border-border bg-background p-4">
                  <p className="text-xs uppercase tracking-wide text-text-tertiary">ATS score</p>
                  <div className="mt-2">
                    <ScorePill score={currentScore} />
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-4">
                  <p className="text-xs uppercase tracking-wide text-text-tertiary">Coverage</p>
                  <p className="mt-2 text-2xl font-semibold text-text-primary">{coverage}%</p>
                </div>
                <div className="rounded-lg border border-border bg-background p-4">
                  <p className="text-xs uppercase tracking-wide text-text-tertiary">Saved versions</p>
                  <p className="mt-2 text-2xl font-semibold text-text-primary">{selectedJobVersions.length}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <ResumeSourceBadge source={analysis.source.source} />
                <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                  {analysis.candidate_count} keywords
                </Badge>
                {selectedJob?.company_name && (
                  <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                    {selectedJob.company_name}
                  </Badge>
                )}
                {analysis.source.version_label && (
                  <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                    {analysis.source.version_label}
                  </Badge>
                )}
              </div>

              <p className="text-sm text-text-secondary">
                {analysis.feedback.summary}
              </p>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Strengths</p>
                  <div className="flex flex-wrap gap-2">
                    {foundKeywords.length > 0 ? foundKeywords.map((item) => (
                      <Badge key={item.keyword} colorClass="text-success" bgClass="bg-success/10" borderClass="border-success/20">
                        {item.keyword}
                      </Badge>
                    )) : (
                      <p className="text-xs text-text-tertiary">No strong matches yet.</p>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Missing keywords</p>
                  <div className="flex flex-wrap gap-2">
                    {missingKeywords.length > 0 ? missingKeywords.slice(0, 8).map((item) => (
                      <Badge key={item.keyword} colorClass="text-warning" bgClass="bg-warning/10" borderClass="border-warning/20">
                        {item.keyword}
                      </Badge>
                    )) : (
                      <p className="text-xs text-text-tertiary">No obvious gaps.</p>
                    )}
                  </div>
                </div>
              </div>

              {analysis.feedback.recommendations.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Recommendations</p>
                  <ul className="list-disc space-y-1 pl-5 text-sm text-text-secondary">
                    {analysis.feedback.recommendations.map((rec) => (
                      <li key={rec}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
                <label className="space-y-1">
                  <span className="text-xs text-text-tertiary">Version label</span>
                  <input
                    value={versionLabel}
                    onChange={(e) => setVersionLabel(e.target.value)}
                    className="w-full rounded-md bg-background border border-border px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50"
                    placeholder="Version 2"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                    {selectedJobTailoredMaterials.length} tailored CV{selectedJobTailoredMaterials.length === 1 ? '' : 's'}
                  </Badge>
                  <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                    {analysis.job.ats_system ?? 'ATS analysis'}
                  </Badge>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-text-secondary">No resume analysis is available yet for this job.</p>
          )}
        </Card>

        {selectedJobId && !loadingAnalysis && (
          <div className="flex gap-2">
            <Button
              variant={viewMode === 'preview' ? 'primary' : 'secondary'}
              onClick={() => setViewMode('preview')}
            >
              <FileText className="w-4 h-4 mr-2" />
              Document Preview
            </Button>
            <Button
              variant={viewMode === 'edit' ? 'primary' : 'secondary'}
              onClick={() => {
                setEditContent(latestVersionBody || latestTailoredMaterial?.body || profileCv || '');
                setViewMode('edit');
              }}
            >
              <Edit2 className="w-4 h-4 mr-2" />
              Quick Edit
            </Button>
            <Button
              variant={viewMode === 'history' ? 'primary' : 'secondary'}
              onClick={() => setViewMode('history')}
            >
              <History className="w-4 h-4 mr-2" />
              Version History
            </Button>
          </div>
        )}

        {selectedJobId && !loadingAnalysis && viewMode === 'preview' && (
          <Card padding="md" className="space-y-3">
            {!latestVersionBody && !latestTailoredMaterial?.body && profileCv && (
              <div className="rounded-lg border border-info/20 bg-info/10 p-3 text-sm text-info flex items-center justify-between">
                <div>
                  <span className="font-medium">Showing Master Profile CV</span>
                  <p className="mt-0.5 text-info/80 text-xs">Since there are no generated resumes for this job, we are previewing your base profile CV.</p>
                </div>
              </div>
            )}
            <ResumePreview 
              content={latestVersionBody || latestTailoredMaterial?.body || profileCv || ''} 
              title={(!latestVersionBody && !latestTailoredMaterial?.body && profileCv) ? 'Master Profile CV' : `${selectedJob?.company_name || 'Resume'} - ${selectedJob?.title || 'Draft'}`} 
            />
          </Card>
        )}

        {selectedJobId && !loadingAnalysis && viewMode === 'edit' && (
          <Card padding="md" className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-text-primary">Edit Resume Markdown</h3>
              <Button size="sm" loading={savingEdit} onClick={handleSaveEdit}>
                Save Changes
              </Button>
            </div>
            <textarea
              className="w-full h-[600px] p-4 text-sm font-mono border border-border rounded-lg bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50"
              value={editContent}
              onChange={(e) => setEditContent(e.target.value)}
              placeholder="Edit your markdown here..."
            />
          </Card>
        )}

        {selectedJobId && viewMode === 'history' && selectedJobVersions.length > 0 && (
          <Card padding="md" className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-text-primary">Version history</h3>
                <p className="text-xs text-text-secondary mt-0.5">
                  Saved snapshots for this job, with a live diff against the latest version.
                </p>
              </div>
              <label className="space-y-1">
                <span className="text-[11px] uppercase tracking-wide text-text-tertiary">Compare latest against</span>
                <select
                  value={compareVersion?.material_id ?? ''}
                  onChange={(e) => setCompareVersionId(e.target.value || null)}
                  className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50"
                >
                  {selectedJobVersions.map((version) => (
                    <option key={version.id} value={version.material_id ?? version.id}>
                      {version.version_label || 'Resume Snapshot'}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="space-y-2">
              {selectedJobVersions.map((version) => (
                <div key={version.id} className="rounded-lg border border-border bg-background px-3 py-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-text-primary">
                        {version.version_label || 'Resume Snapshot'}
                      </p>
                      <p className="text-xs text-text-tertiary">
                        Resume Snapshot · {timeAgo(version.created_at)}
                      </p>
                    </div>
                    <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                      {version.ats_score ?? 0}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>

            {latestVersion && compareVersion && compareVersion.material_id !== latestVersion.material_id && (
              <div className="rounded-lg border border-border bg-background p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs uppercase tracking-wide text-text-tertiary">Version diff</p>
                    <p className="text-sm text-text-secondary">
                      Comparing {compareVersion.version_label || 'Resume Snapshot'} against {latestVersion.version_label || 'Resume Snapshot'}
                    </p>
                  </div>
                  <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
                    {latestVersion.ats_score ?? 0} vs {compareVersion.ats_score ?? 0}
                  </Badge>
                </div>

                {latestVersionBody && compareVersionBody ? (
                  <DiffViewer
                    original={compareVersionBody}
                    modified={latestVersionBody}
                    showDiff
                  />
                ) : (
                  <p className="text-sm text-text-secondary">
                    The selected snapshots do not have body text available for comparison.
                  </p>
                )}
              </div>
            )}
          </Card>
        )}

        {selectedJobId && !loadingAnalysis && viewMode === 'history' && analysis?.versions.length === 0 && (
          <Card padding="md" className="space-y-2">
            <h3 className="text-sm font-semibold text-text-primary">No saved versions yet</h3>
            <p className="text-sm text-text-secondary">
              Save a snapshot after tailoring so you can compare versions for this role later.
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}
