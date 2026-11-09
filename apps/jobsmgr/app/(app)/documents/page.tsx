'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { Button } from '@/components/ui/Button';
import { useRequireAuth } from '@/lib/useRequireAuth';
import {
  getAllMaterials,
  updateMaterial,
  getMaterials,
  getJobs,
  getApplications,
  createApplication,
  updateApplication,
  draftAnswers,
  getAppQuestions,
  saveAppQuestions,
  updateAppQuestion,
} from '@/lib/api';
import type { Material, JobListing, Application, CommDocType } from '@/lib/types';
import type { AppQuestion } from '@/lib/api';
import { timeAgo } from '@/lib/utils';
import { GenerateDocModal } from '@/components/GenerateDocModal';
import { ManualApplicationModal } from '@/components/ManualApplicationModal';
import { ResumeStudioPanel } from '@/components/documents/ResumeStudioPanel';
import { ResumePreview } from '@/components/documents/ResumePreview';

function getTypeLabel(type: string): string {
  switch (type) {
    case 'tailored_cv':
      return 'Tailored CV';
    case 'cv':
      return 'CV';
    case 'tailored_cover_letter':
      return 'Tailored Cover Letter';
    case 'cover_letter':
      return 'Cover Letter';
    case 'outreach':
      return 'Outreach';
    case 'follow_up':
      return 'Follow-up';
    case 'thank_you':
      return 'Thank You';
    default:
      return type;
  }
}

function getTypeColor(type: string): string {
  switch (type) {
    case 'tailored_cv':
      return 'bg-primary/10 text-primary border-primary/20';
    case 'cv':
      return 'bg-surface-raised text-text-secondary border-border';
    case 'tailored_cover_letter':
      return 'bg-teal-500/20 text-teal-300 border-teal-500/30';
    case 'cover_letter':
      return 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30';
    case 'outreach':
      return 'bg-orange-500/20 text-orange-300 border-orange-500/30';
    case 'follow_up':
      return 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30';
    case 'thank_you':
      return 'bg-green-500/20 text-green-300 border-green-500/30';
    default:
      return 'bg-gray-500/20 text-gray-300 border-gray-500/30';
  }
}

function getMaterialStatusColor(status?: string): string {
  switch ((status ?? 'draft').toLowerCase()) {
    case 'draft':
      return 'bg-gray-500/20 text-gray-300 border-gray-500/30';
    case 'review':
      return 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30';
    case 'approved':
      return 'bg-green-500/20 text-green-300 border-green-500/30';
    default:
      return 'bg-surface-raised text-text-secondary border-border';
  }
}

const APP_STATUS_OPTIONS = [
  { value: 'preparing', label: 'Preparing' },
  { value: 'applied', label: 'Applied' },
  { value: 'screening', label: 'Screening' },
  { value: 'interviewing', label: 'Interviewing' },
  { value: 'negotiation', label: 'Negotiation' },
  { value: 'offer_accepted', label: 'Offer Accepted' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
] as const;

function getAppStatusColor(status: string): string {
  switch (status) {
    case 'preparing':
      return 'bg-warning/15 text-warning border-warning/30';
    case 'applied':
      return 'bg-primary/10 text-primary border-primary/20';
    case 'screening':
      return 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30';
    case 'interviewing':
      return 'bg-yellow-500/20 text-yellow-300 border-yellow-500/30';
    case 'negotiation':
      return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
    case 'offer_accepted':
      return 'bg-green-500/20 text-green-300 border-green-500/30';
    case 'rejected':
      return 'bg-red-500/20 text-red-300 border-red-500/30';
    case 'withdrawn':
      return 'bg-gray-500/20 text-gray-300 border-gray-500/30';
    default:
      return 'bg-gray-500/20 text-gray-300 border-gray-500/30';
  }
}

function formatAppStatusLabel(status: string): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

type ViewMode = 'applications' | 'materials' | 'resume';
const VIEW_TABS = [
  { label: 'By Application', value: 'applications' as ViewMode },
  { label: 'All Materials', value: 'materials' as ViewMode },
  { label: 'Resume Studio', value: 'resume' as ViewMode },
] as const;

const FILTER_TABS = [
  { label: 'All', value: 'all' },
  { label: 'Tailored CVs', value: 'tailored_cv' },
  { label: 'Legacy CVs', value: 'cv' },
  { label: 'Tailored Cover Letters', value: 'tailored_cover_letter' },
  { label: 'Legacy Cover Letters', value: 'cover_letter' },
  { label: 'Outreach', value: 'outreach' },
  { label: 'Follow-ups', value: 'follow_up' },
  { label: 'Thank You', value: 'thank_you' },
] as const;

type FilterValue = (typeof FILTER_TABS)[number]['value'];

function hasProcessingMaterials(materials: Material[]): boolean {
  return materials.some((material) => material.status === 'processing');
}

function matchesFilter(material: Material, filter: FilterValue): boolean {
  if (filter === 'all') return true;
  return (material.type?.toLowerCase() ?? '') === filter;
}

function getMaterialDisplayTitle(material: Material): string {
  if (material.type === 'tailored_cv') {
    return material.version_label || 'Resume Draft';
  }
  return material.title ?? getTypeLabel(material.type);
}

function MaterialCardSkeleton() {
  return (
    <Card padding="md" className="space-y-3">
      <div className="flex items-center gap-3">
        <Skeleton className="h-5 w-24 rounded-full" />
        <Skeleton className="h-5 w-16 rounded-full" />
      </div>
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-4 w-1/3" />
    </Card>
  );
}

type MaterialWithJob = Material & {
  job_title?: string;
  company_name?: string;
};

function MaterialCard({
  material,
  onSave,
  compact,
}: {
  material: MaterialWithJob;
  onSave: (id: string, body: string) => Promise<void>;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editBody, setEditBody] = useState(material.body ?? '');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const handleExpand = () => {
    setExpanded((prev) => !prev);
    if (!expanded) {
      setEditBody(material.body ?? '');
      setDirty(false);
      setIsEditing(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(material.id, editBody);
      setDirty(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={compact ? 'rounded-lg bg-background border border-border overflow-hidden' : ''}>
      {compact ? (
        <button
          className="w-full text-left px-4 py-3 flex items-center gap-2 hover:bg-surface-raised transition-colors focus:outline-none"
          onClick={handleExpand}
          aria-expanded={expanded}
        >
          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${getTypeColor(material.type)}`}>
            {getTypeLabel(material.type)}
          </span>
          <span className="text-sm text-text-primary truncate flex-1">{getMaterialDisplayTitle(material)}</span>
          <span className="text-xs text-text-tertiary flex-shrink-0">{material.updated_at ? timeAgo(material.updated_at) : ''}</span>
        </button>
      ) : (
        <Card hover padding="none" className="transition-all duration-200" role="article" aria-label={getMaterialDisplayTitle(material)}>
          <button
            className="w-full text-left px-5 py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 rounded-xl"
            onClick={handleExpand}
            aria-expanded={expanded}
          >
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border ${getTypeColor(material.type)}`}>
                {getTypeLabel(material.type)}
              </span>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border capitalize ${getMaterialStatusColor(material.status)}`}>
                {material.status ?? 'draft'}
              </span>
            </div>
            <p className="text-text-primary font-semibold text-base leading-snug mb-1 truncate">{getMaterialDisplayTitle(material)}</p>
            {(material.job_title || material.company_name) && (
              <p className="text-text-secondary text-sm truncate">{[material.job_title, material.company_name].filter(Boolean).join(' at ')}</p>
            )}
            <p className="text-text-tertiary text-xs mt-2">Updated {material.updated_at ? timeAgo(material.updated_at) : 'unknown'}</p>
          </button>
        </Card>
      )}

      {expanded && (
        <div className={`${compact ? 'px-4 pb-4' : 'px-5 pb-5'} border-t border-border pt-3 space-y-4 bg-surface-raised rounded-b-xl`}>
          {!isEditing ? (
            <div className="space-y-4">
              <ResumePreview content={material.body ?? ''} title={getMaterialDisplayTitle(material)} />
              <div className="flex justify-end pt-2 border-t border-border-subtle">
                <Button size="sm" variant="secondary" onClick={() => setIsEditing(true)}>
                  Edit Content
                </Button>
              </div>
            </div>
          ) : (
            <>
              <textarea
                value={editBody}
                onChange={(e) => {
                  setEditBody(e.target.value);
                  setDirty(e.target.value !== (material.body ?? ''));
                }}
                rows={compact ? 12 : 20}
                className="w-full rounded-lg bg-background border border-border text-text-primary text-sm px-4 py-3 resize-y focus:outline-none focus:ring-2 focus:ring-primary/50 placeholder:text-text-tertiary font-mono leading-relaxed"
                placeholder="No content yet."
              />
              <div className="flex items-center gap-3 justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setEditBody(material.body ?? '');
                    setDirty(false);
                    setIsEditing(false);
                  }}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button size="sm" onClick={handleSave} disabled={!dirty || saving} loading={saving}>
                  Save Changes
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

interface QuestionItem {
  id?: string;
  text: string;
  type: string;
  answer: string;
  isRequired: boolean;
  maxLength?: number;
  options?: { value: string; text: string }[];
  dirty?: boolean;
}

function ApplicationSection({
  app,
  onStatusChange,
}: {
  app: Application;
  onStatusChange?: (applicationId: string, status: string) => void;
}) {
  const t = useTranslations('documents');
  const job = app.job;
  const jobId = app.job_listing_id;
  const title = job?.title ?? 'Unknown Role';
  const company = job?.company_name ?? 'Unknown Company';
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'questions' | 'materials'>('questions');
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [questionsLoaded, setQuestionsLoaded] = useState(false);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [materialsLoaded, setMaterialsLoaded] = useState(false);
  const [materialsLoading, setMaterialsLoading] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftingIdx, setDraftingIdx] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [genDocType, setGenDocType] = useState<CommDocType | null>(null);

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && jobId && !questionsLoaded) loadQuestions();
    if (next && jobId && !materialsLoaded) loadMaterials();
  };

  const loadQuestions = () => {
    if (!jobId) return;
    setQuestionsLoading(true);
    getAppQuestions(jobId)
      .then((saved) => {
        setQuestions(
          saved.map((q) => ({
            id: q.id,
            text: q.question_text,
            type: q.question_type,
            answer: q.drafted_answer,
            isRequired: q.is_required,
            maxLength: q.max_length ?? undefined,
            options: q.options ?? undefined,
          }))
        );
        setQuestionsLoaded(true);
      })
      .catch(() => setQuestions([]))
      .finally(() => setQuestionsLoading(false));
  };

  const loadMaterials = () => {
    if (!jobId) return;
    setMaterialsLoading(true);
    getMaterials(jobId)
      .then((data) => {
        setMaterials(data);
        setMaterialsLoaded(true);
      })
      .catch(() => setMaterials([]))
      .finally(() => setMaterialsLoading(false));
  };

  const updateQuestion = (idx: number, field: string, value: string | boolean) => {
    setQuestions((prev) => prev.map((q, i) => (i === idx ? { ...q, [field]: value, dirty: true } : q)));
  };

  const addQuestion = () => {
    setQuestions((prev) => [...prev, { text: '', type: 'text', answer: '', isRequired: false, dirty: true }]);
  };

  const removeQuestion = (idx: number) => {
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveQuestions = async () => {
    if (!jobId) return;
    setSaving(true);
    try {
      const toSave = questions.filter((q) => q.text.trim()).map((q) => ({
        question_text: q.text,
        question_type: q.type,
        is_required: q.isRequired,
        max_length: q.maxLength,
        options: q.options,
        drafted_answer: q.answer,
      }));
      await saveAppQuestions(jobId, toSave);
      const saved = await getAppQuestions(jobId);
      setQuestions(
        saved.map((q) => ({
          id: q.id,
          text: q.question_text,
          type: q.question_type,
          answer: q.drafted_answer,
          isRequired: q.is_required,
          maxLength: q.max_length ?? undefined,
          options: q.options ?? undefined,
        }))
      );
    } catch {}
    setSaving(false);
  };

  const handleDraftAll = async () => {
    if (!jobId || questions.length === 0) return;
    setDrafting(true);
    try {
      const apiQ: AppQuestion[] = questions.map((q) => ({
        text: q.text,
        type: q.type as AppQuestion['type'],
        maxLength: q.maxLength,
        isRequired: q.isRequired,
        options: q.options,
      }));
      const result = await draftAnswers(jobId, apiQ);
      const updated = questions.map((q, i) => ({
        ...q,
        answer: result.answers[i]?.answer ?? q.answer,
        dirty: true,
      }));
      setQuestions(updated);
      const toSave = updated.filter((q) => q.text.trim()).map((q) => ({
        question_text: q.text,
        question_type: q.type,
        is_required: q.isRequired,
        drafted_answer: q.answer,
      }));
      await saveAppQuestions(jobId, toSave);
    } catch {}
    setDrafting(false);
  };

  const handleDraftOne = async (idx: number) => {
    if (!jobId) return;
    setDraftingIdx(idx);
    try {
      const q = questions[idx];
      const result = await draftAnswers(jobId, [
        {
          text: q.text,
          type: q.type as AppQuestion['type'],
          maxLength: q.maxLength,
          isRequired: q.isRequired,
          options: q.options,
        },
      ]);
      if (result.answers[0]) {
        const newAnswer = result.answers[0].answer;
        setQuestions((prev) => prev.map((qq, i) => (i === idx ? { ...qq, answer: newAnswer, dirty: true } : qq)));
        if (q.id) await updateAppQuestion(jobId, q.id, newAnswer);
      }
    } catch {}
    setDraftingIdx(null);
  };

  const handleCopy = (idx: number) => {
    navigator.clipboard.writeText(questions[idx].answer);
    setCopied(idx);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleCopyAll = () => {
    navigator.clipboard.writeText(questions.map((q, i) => `Q${i + 1}: ${q.text}\nA: ${q.answer}`).join('\n\n'));
  };

  const handleStatusChange = async (newStatus: string) => {
    try {
      await updateApplication(app.id, { status: newStatus });
      onStatusChange?.(app.id, newStatus);
    } catch {}
  };

  const handleMaterialSave = async (id: string, body: string) => {
    await updateMaterial(id, { body });
    setMaterials((prev) => prev.map((m) => (m.id === id ? { ...m, body, updated_at: new Date().toISOString() } : m)));
  };

  const answeredCount = questions.filter((q) => q.answer?.trim()).length;

  return (
    <>
      <Card padding="none" className="overflow-hidden">
        <button
          onClick={toggle}
          className="w-full text-left px-5 py-4 flex items-center gap-3 hover:bg-surface-raised transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          aria-expanded={expanded}
        >
          <svg
            className={`w-4 h-4 text-text-tertiary transition-transform duration-200 flex-shrink-0 ${expanded ? 'rotate-90' : ''}`}
            viewBox="0 0 16 16"
            fill="none"
          >
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-text-primary truncate">{title}</p>
            <p className="text-xs text-text-secondary truncate">{company}</p>
          </div>
          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border capitalize ${getAppStatusColor(app.status)}`}>
            {formatAppStatusLabel(app.status)}
          </span>
          {questionsLoaded && questions.length > 0 && (
            <span className="text-xs text-text-tertiary flex-shrink-0">
              {answeredCount}/{questions.length} questions
            </span>
          )}
          {materialsLoaded && materials.length > 0 && (
            <span className="text-xs text-text-tertiary flex-shrink-0">
              {materials.length} doc{materials.length !== 1 ? 's' : ''}
            </span>
          )}
        </button>

        {expanded && (
          <div className="border-t border-border">
            <div className="px-5 py-3 flex flex-wrap items-center gap-2 border-b border-border bg-surface-raised">
              <select
                value={app.status}
                onChange={(e) => handleStatusChange(e.target.value)}
                className="rounded-md bg-background border border-border text-text-primary text-xs px-2 py-1 focus:outline-none focus:ring-2 focus:ring-primary/50"
                onClick={(e) => e.stopPropagation()}
              >
                {APP_STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
              <div className="flex-1" />
              <Button variant="ghost" size="sm" onClick={() => setGenDocType('outreach')}>
                {t('generateOutreach')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setGenDocType('follow_up')}>
                {t('generateFollowUp')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setGenDocType('thank_you')}>
                {t('generateThankYou')}
              </Button>
            </div>

            <div className="px-5 pt-3">
              <div className="flex gap-1 rounded-lg bg-surface border border-border p-0.5 w-fit">
                {(['questions', 'materials'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                      activeTab === tab ? 'bg-primary text-primary-foreground shadow' : 'text-text-tertiary hover:text-text-primary hover:bg-surface-raised'
                    }`}
                  >
                    {tab === 'questions'
                      ? `Questions${questionsLoaded ? ` (${questions.length})` : ''}`
                      : `Materials${materialsLoaded ? ` (${materials.length})` : ''}`}
                  </button>
                ))}
              </div>
            </div>

            {activeTab === 'questions' && (
              <div className="px-5 pb-5 pt-3 space-y-3">
                <div className="flex items-center justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={handleSaveQuestions} disabled={!questions.some((q) => q.dirty) || saving} loading={saving}>
                    Save
                  </Button>
                  <Button variant="ghost" size="sm" onClick={handleCopyAll} disabled={questions.every((q) => !q.answer)}>
                    {t('copyAll')}
                  </Button>
                  <Button size="sm" onClick={addQuestion}>
                    {t('addQuestion')}
                  </Button>
                </div>

                {questionsLoading && <p className="text-sm text-text-secondary text-center py-4">{t('loadingQuestions')}</p>}

                {!questionsLoading && questions.length === 0 && (
                  <div className="text-center py-6">
                    <p className="text-sm text-text-secondary mb-3">{t('noQuestionsYet')}</p>
                    <Button size="sm" onClick={addQuestion}>
                      {t('addQuestion')}
                    </Button>
                  </div>
                )}

                {questions.map((q, idx) => (
                  <div key={idx} className="rounded-lg border border-border bg-background p-3 space-y-2">
                    <div className="grid gap-2 md:grid-cols-[1fr_120px]">
                      <input
                        value={q.text}
                        onChange={(e) => updateQuestion(idx, 'text', e.target.value)}
                        placeholder="Application question"
                        className="w-full rounded-md bg-surface border border-border text-sm px-2 py-1.5 text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50"
                      />
                      <select
                        value={q.type}
                        onChange={(e) => updateQuestion(idx, 'type', e.target.value)}
                        className="w-full rounded-md bg-surface border border-border text-sm px-2 py-1.5 text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50"
                      >
                        <option value="text">Text</option>
                        <option value="textarea">Textarea</option>
                        <option value="select">Select</option>
                        <option value="radio">Radio</option>
                      </select>
                    </div>
                    <textarea
                      value={q.answer}
                      onChange={(e) => updateQuestion(idx, 'answer', e.target.value)}
                      rows={3}
                      placeholder="Draft answer"
                      className="w-full rounded-md bg-surface border border-border text-sm px-2 py-1.5 text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/50"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <label className="text-xs text-text-secondary">
                          <input
                            type="checkbox"
                            checked={q.isRequired}
                            onChange={(e) => updateQuestion(idx, 'isRequired', e.target.checked)}
                            className="mr-1"
                          />
                          Required
                        </label>
                        <button type="button" onClick={() => removeQuestion(idx)} className="text-xs text-danger hover:underline">
                          Remove
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button variant="ghost" size="sm" onClick={() => handleDraftOne(idx)} disabled={draftingIdx === idx || !q.text.trim()} loading={draftingIdx === idx}>
                          {t('aiDraft')}
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => handleCopy(idx)} disabled={!q.answer.trim()}>
                          Copy
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}

                <div className="flex items-center justify-end">
                  <Button size="sm" onClick={handleDraftAll} disabled={questions.every((q) => !q.text) || drafting} loading={drafting}>
                    {t('aiDraftAll')}
                  </Button>
                </div>
              </div>
            )}

            {activeTab === 'materials' && (
              <div className="px-5 pb-5 pt-3 space-y-3">
                {materialsLoading && <p className="text-sm text-text-secondary text-center py-4">{t('loadingMaterials')}</p>}
                {!materialsLoading && materials.map((m) => <MaterialCard key={m.id} material={m} onSave={handleMaterialSave} compact />)}
                {!materialsLoading && materials.length === 0 && (
                  <div className="text-center py-6">
                    <p className="text-sm text-text-secondary mb-3">{t('noMaterialsForApp')}</p>
                    <div className="flex items-center gap-2 justify-center">
                      <Button size="sm" onClick={() => setGenDocType('outreach')}>
                        {t('generateOutreach')}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      {genDocType && (
        <GenerateDocModal
          jobId={jobId}
          jobTitle={title}
          companyName={company}
          docType={genDocType}
          onClose={() => setGenDocType(null)}
          onSaved={() => {
            setGenDocType(null);
            loadMaterials();
          }}
        />
      )}
    </>
  );
}

function NewApplicationModal({ onClose, onCreated }: { onClose: () => void; onCreated?: () => void }) {
  const t = useTranslations('documents');
  const [jobs, setJobs] = useState<JobListing[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    getJobs({ page_size: 100, sort_by: 'discovered_at', sort_order: 'desc' })
      .then((r) => setJobs(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    if (!search.trim()) return jobs;
    const q = search.toLowerCase();
    return jobs.filter(
      (j) => j.title.toLowerCase().includes(q) || (j.company_name ?? '').toLowerCase().includes(q)
    );
  }, [jobs, search]);

  const handlePick = async (job: JobListing) => {
    setCreating(true);
    try {
      await createApplication(job.id);
      onCreated?.();
      onClose();
    } catch {}
    setCreating(false);
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-40" onClick={onClose} aria-hidden="true" />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <Card padding="none" className="w-full max-w-md max-h-[70vh] overflow-y-auto bg-surface border border-border shadow-xl">
          <div className="px-5 py-4 border-b border-border flex items-center justify-between">
            <h2 className="text-base font-semibold text-text-primary">{t('newApplication')}</h2>
            <button onClick={onClose} className="p-1 rounded-md hover:bg-surface-raised text-text-tertiary hover:text-text-primary" aria-label="Close">
              <svg className="w-5 h-5" viewBox="0 0 20 20" fill="none">
                <path d="M6 6l8 8M14 6l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="px-5 py-3 space-y-2">
            <input
              type="search"
              placeholder={t('searchSavedJobs')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-lg bg-background border border-border text-text-primary text-sm px-3 py-2 mb-2 focus:outline-none focus:ring-2 focus:ring-primary/50 placeholder:text-text-tertiary"
            />
            {loading ? (
              <p className="text-sm text-text-secondary py-4 text-center">{t('loadingJobs')}</p>
            ) : filtered.length === 0 ? (
              <p className="text-sm text-text-secondary py-4 text-center">
                {jobs.length === 0 ? t('noSavedJobs') : t('noMatch')}
              </p>
            ) : (
              filtered.map((j) => (
                <button
                  key={j.id}
                  onClick={() => handlePick(j)}
                  disabled={creating || j.status === 'applying' || j.status === 'applied'}
                  className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-surface-raised transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-text-primary truncate">{j.title}</p>
                    <p className="text-xs text-text-secondary">{j.company_name}</p>
                  </div>
                  {(j.status === 'applying' || j.status === 'applied') && (
                    <span className="text-xs text-text-tertiary capitalize">{j.status}</span>
                  )}
                </button>
              ))
            )}
          </div>
        </Card>
      </div>
    </>
  );
}

export default function ApplicationsPage() {
  useRequireAuth();
  const t = useTranslations('documents');
  const searchParams = useSearchParams();
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const view = searchParams.get('view');
    return view === 'resume' || view === 'materials' || view === 'applications' ? view : 'applications';
  });
  const [applications, setApplications] = useState<Application[]>([]);
  const [appLoading, setAppLoading] = useState(true);
  const [showNewApp, setShowNewApp] = useState(false);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [materials, setMaterials] = useState<MaterialWithJob[]>([]);
  const [matLoading, setMatLoading] = useState(false);
  const [matLoaded, setMatLoaded] = useState(false);
  const [matError, setMatError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<FilterValue>('all');

  const refreshApplications = useCallback(async () => {
    try {
      const data = await getApplications();
      setApplications(data);
    } catch {}
  }, []);

  useEffect(() => {
    let cancelled = false;
    getApplications()
      .then((data) => {
        if (!cancelled) setApplications(data);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setAppLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (viewMode !== 'materials' || matLoaded) return;
    let cancelled = false;
    setMatLoading(true);
    getAllMaterials()
      .then((data) => {
        if (!cancelled) {
          setMaterials(data as MaterialWithJob[]);
          setMatLoaded(true);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setMatError(err instanceof Error ? err.message : 'Failed load materials.');
        }
      })
      .finally(() => {
        if (!cancelled) setMatLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewMode, matLoaded]);

  const handleStatusChange = async (applicationId: string, status: string) => {
    setApplications((prev) => prev.map((app) => (app.id === applicationId ? { ...app, status } : app)));
    try {
      await updateApplication(applicationId, { status });
    } catch {
      void refreshApplications();
    }
  };

  const handleMaterialSave = useCallback(async (id: string, body: string) => {
    await updateMaterial(id, { body });
    setMaterials((prev) => prev.map((m) => (m.id === id ? { ...m, body, updated_at: new Date().toISOString() } : m)));
  }, []);

  useEffect(() => {
    if (viewMode !== 'materials' || !hasProcessingMaterials(materials)) return;

    const timer = window.setInterval(() => {
      getAllMaterials(activeFilter === 'all' ? undefined : activeFilter)
        .then((data) => setMaterials(data as MaterialWithJob[]))
        .catch(() => {});
    }, 5000);

    return () => window.clearInterval(timer);
  }, [activeFilter, materials, viewMode]);

  const filtered = materials.filter((m) => matchesFilter(m, activeFilter));
  const selectedResumeJobId = searchParams.get('job_id');
  const activeApplications = applications.filter((app) => !['rejected', 'withdrawn'].includes(app.status));

  return (
    <div className="p-6 max-w-dashboard mx-auto space-y-6 animate-fade-in">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold text-text-primary">
            {viewMode === 'resume' ? 'Resume Studio' : t('title')}
          </h1>
          <p className="text-sm text-text-secondary mt-1">
            {viewMode === 'resume'
              ? 'Inspect ATS scores, save snapshots, and jump back into tailoring from one place.'
              : t('subtitle')}
          </p>
        </div>

        {viewMode === 'applications' && (
          <div className="flex items-center gap-2">
            <Button onClick={() => setShowNewApp(true)} variant="secondary" size="sm">
              {t('newApplication')}
            </Button>
            <Button onClick={() => setIsManualModalOpen(true)} size="sm">
              Add Manual
            </Button>
          </div>
        )}
      </div>

      <nav className="flex gap-1 rounded-lg bg-surface border border-border p-1 w-fit">
        {VIEW_TABS.map((tab) => {
          const isActive = viewMode === tab.value;
          return (
            <button
              key={tab.value}
              onClick={() => setViewMode(tab.value)}
              className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                isActive ? 'bg-primary text-primary-foreground shadow' : 'text-text-tertiary hover:text-text-primary hover:bg-surface-raised'
              }`}
            >
              {tab.value === 'applications' ? t('viewByApplication') : tab.value === 'materials' ? t('viewAllMaterials') : 'Resume Studio'}
            </button>
          );
        })}
      </nav>

      {viewMode === 'applications' && (
        <>
          {appLoading && (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Card key={i} padding="md">
                  <Skeleton className="h-12 w-full" />
                </Card>
              ))}
            </div>
          )}

          {!appLoading && activeApplications.length === 0 && (
            <Card padding="lg">
              <div className="text-center py-12">
                <div className="w-12 h-12 rounded-full bg-primary-muted flex items-center justify-center mx-auto mb-4">
                  <svg className="w-6 h-6 text-primary" viewBox="0 0 20 20" fill="none">
                    <rect x="3" y="6" width="14" height="11" rx="2" stroke="currentColor" strokeWidth="1.5" />
                    <path d="M7 6V4.5C7 3.67 7.67 3 8.5 3h3c.83 0 1.5.67 1.5 1.5V6" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </div>
                <h3 className="text-base font-medium text-text-primary mb-1">{t('noApplications')}</h3>
                <p className="text-sm text-text-secondary max-w-sm mx-auto mb-4">{t('noApplicationsDesc')}</p>
                <div className="flex items-center justify-center gap-3">
                  <Button size="sm" variant="secondary" onClick={() => setShowNewApp(true)}>
                    {t('newApplication')}
                  </Button>
                  <Button size="sm" onClick={() => setIsManualModalOpen(true)}>
                    Add Manual
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {!appLoading && activeApplications.length > 0 && (
            <div className="space-y-3">
              {activeApplications.map((app) => (
                <ApplicationSection key={app.id} app={app} onStatusChange={handleStatusChange} />
              ))}
            </div>
          )}
        </>
      )}

      {viewMode === 'materials' && (
        <>
          <nav aria-label="Material type filters" className="flex flex-wrap gap-1 rounded-lg bg-surface border border-border p-1">
            {FILTER_TABS.map((tab) => {
              const isActive = activeFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  onClick={() => setActiveFilter(tab.value)}
                  aria-pressed={isActive}
                  className={`px-4 py-1.5 rounded-md text-sm font-medium transition-all duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 ${
                    isActive ? 'bg-primary text-primary-foreground shadow' : 'text-text-tertiary hover:text-text-primary hover:bg-surface-raised'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {matError && (
            <div role="alert" className="flex items-center gap-2 px-4 py-3 rounded-lg bg-danger-muted border border-danger/20">
              <p className="text-sm text-danger">{matError}</p>
            </div>
          )}

          {matLoading && (
            <div className="space-y-4" aria-busy="true">
              {Array.from({ length: 5 }).map((_, i) => (
                <MaterialCardSkeleton key={i} />
              ))}
            </div>
          )}

          {!matLoading && !matError && filtered.length === 0 && (
            <Card padding="lg">
              <div className="text-center py-12">
                <h3 className="text-base font-medium text-text-primary mb-1">{t('noMaterials')}</h3>
                <p className="text-sm text-text-secondary max-w-sm mx-auto">
                  {activeFilter === 'all'
                    ? t('generateMaterials')
                    : `No ${FILTER_TABS.find((tab) => tab.value === activeFilter)?.label.toLowerCase()} yet.`}
                </p>
              </div>
            </Card>
          )}

          {!matLoading && !matError && filtered.length > 0 && (
            <div className="space-y-4" role="list" aria-label="Documents list">
              {filtered.map((material) => (
                <div key={material.id} role="listitem">
                  <MaterialCard material={material} onSave={handleMaterialSave} />
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {viewMode === 'resume' && <ResumeStudioPanel initialJobId={selectedResumeJobId} />}

      {showNewApp && <NewApplicationModal onClose={() => setShowNewApp(false)} onCreated={refreshApplications} />}

      {isManualModalOpen && (
        <ManualApplicationModal
          onClose={() => setIsManualModalOpen(false)}
          onSaved={() => {
            void refreshApplications();
          }}
        />
      )}
    </div>
  );
}
