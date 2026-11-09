'use client';

import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { getApplications, updateApplication, getCommunications, createCommunication, sendEmail, createReminder, getProfile, trackAnalyticsEvent, getReferralStats } from '@/lib/api';
import type { Communication } from '@/lib/api';
import type { Application, CommDocType, UserProfile } from '@/lib/types';
import { formatScore, formatSalary, timeAgo, formatPipelineStatus } from '@/lib/utils';
import { useToast } from '@/components/ui/Toast';
import { GenerateDocModal } from '@/components/GenerateDocModal';
import { ManualApplicationModal } from '@/components/ManualApplicationModal';
import { ReferralNudgeModal } from '@/components/ReferralNudgeModal';
import { getLevelFromXp, getRankFromXp } from '@/lib/gamification';

// ─── Stage configuration ─────────────────────────────────────────────────────

const ACTIVE_STAGES: { key: string; label: string; dotClass: string }[] = [
  { key: 'preparing', label: 'Preparing', dotClass: 'bg-warning' },
  { key: 'applied', label: 'Applied', dotClass: 'bg-teal' },
  { key: 'screening', label: 'Screening', dotClass: 'bg-primary' },
  { key: 'interviewing', label: 'Interviewing', dotClass: 'bg-warning' },
  { key: 'negotiation', label: 'Negotiation', dotClass: 'bg-success' },
];

const OUTCOME_STAGES: { key: string; label: string; dotClass: string; textClass: string }[] = [
  { key: 'offer_accepted', label: 'Offer Accepted', dotClass: 'bg-success', textClass: 'text-success' },
];

const ARCHIVE_STAGES: { key: string; label: string; dotClass: string; textClass: string }[] = [
  { key: 'rejected', label: 'Rejected', dotClass: 'bg-danger', textClass: 'text-danger' },
  { key: 'withdrawn', label: 'Withdrawn', dotClass: 'bg-text-tertiary', textClass: 'text-text-tertiary' },
];


// Map legacy status values to new ones
const STATUS_ALIASES: Record<string, string> = { offer: 'negotiation' };
function normalizeStatus(status: string): string {
  return STATUS_ALIASES[status] ?? status;
}

// Combined for "Move to" dropdown
const ALL_STAGES = [...ACTIVE_STAGES, ...OUTCOME_STAGES, ...ARCHIVE_STAGES];

// ─── Application Card ─────────────────────────────────────────────────────────

function AppCard({
  app,
  onStatusChange,
  onUpdate,
  isDragging,
  onDragStart,
  onDragEnd,
}: {
  app: Application;
  onStatusChange: (id: string, status: string) => void;
  onUpdate: (id: string, data: Partial<Application>) => void;
  isDragging: boolean;
  onDragStart: (e: React.DragEvent<HTMLDivElement>, id: string) => void;
  onDragEnd: () => void;
}) {
  const { toast } = useToast();
  const job = app.job;
  const score = job ? formatScore(job.match_score) : null;
  const [expanded, setExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'edit' | 'comms' | 'remind'>('edit');
  const [nextAction, setNextAction] = useState(app.next_action ?? '');
  const [nextDate, setNextDate] = useState(app.next_action_date ? app.next_action_date.slice(0, 10) : '');
  const [notes, setNotes] = useState(app.notes ?? '');
  const [applicationUrl, setApplicationUrl] = useState(app.application_url ?? '');
  const [appliedVia, setAppliedVia] = useState(app.applied_via ?? '');
  const [referralContact, setReferralContact] = useState(app.referral_contact ?? '');
  const [saving, setSaving] = useState(false);

  // Comms state
  const [comms, setComms] = useState<Communication[]>([]);
  const [commsLoading, setCommsLoading] = useState(false);
  const [commsLoaded, setCommsLoaded] = useState(false);
  const [commDirection, setCommDirection] = useState<'inbound' | 'outbound'>('outbound');
  const [commChannel, setCommChannel] = useState<'email' | 'phone' | 'linkedin' | 'other'>('email');
  const [commSubject, setCommSubject] = useState('');
  const [commBody, setCommBody] = useState('');
  const [commSaving, setCommSaving] = useState(false);
  const [commSendEmail, setCommSendEmail] = useState(false);
  const [commRecipient, setCommRecipient] = useState('');
  const [commModal, setCommModal] = useState<CommDocType | null>(null);

  // Reminder state
  const [remType, setRemType] = useState<'follow_up' | 'interview_prep' | 'thank_you' | 'custom'>('follow_up');
  const [remTitle, setRemTitle] = useState('');
  const [remDueDate, setRemDueDate] = useState('');
  const [remSaving, setRemSaving] = useState(false);

  const loadComms = async () => {
    setCommsLoading(true);
    try {
      const data = await getCommunications(app.id);
      setComms(data);
      setCommsLoaded(true);
    } catch {
      // silently fail — list stays empty
    } finally {
      setCommsLoading(false);
    }
  };

  const handleSaveReminder = async () => {
    if (!remTitle.trim() || !remDueDate) return;
    setRemSaving(true);
    try {
      await createReminder({
        application_id: app.id,
        type: remType,
        title: remTitle.trim(),
        due_date: remDueDate,
      });
      toast('Reminder set', 'success');
      setRemTitle('');
      setRemDueDate('');
      setExpanded(false);
    } catch {
      toast('Failed to set reminder', 'error');
    } finally {
      setRemSaving(false);
    }
  };

  const handleTabChange = (tab: 'edit' | 'comms' | 'remind') => {
    setActiveTab(tab);
    if (tab === 'comms' && !commsLoaded) {
      loadComms();
    }
  };

  const handleSaveComm = async () => {
    if (!commSubject.trim()) return;
    if (commSendEmail && !commRecipient.trim()) return;
    setCommSaving(true);
    try {
      if (commSendEmail && commChannel === 'email' && commDirection === 'outbound') {
        await sendEmail({
          to: commRecipient.trim(),
          subject: commSubject,
          body: commBody || '',
          application_id: app.id,
          contact_name: app.referral_contact ?? '',
        });
        toast('Email sent', 'success');
      } else {
        await createCommunication({
          application_id: app.id,
          direction: commDirection,
          channel: commChannel,
          subject: commSubject,
          body: commBody || undefined,
        });
      }
      setCommSubject('');
      setCommBody('');
      setCommRecipient('');
      await loadComms();
    } catch (err: unknown) {
      const msg = err && typeof err === 'object' && 'message' in err ? (err as { message: string }).message : 'Failed to send';
      toast(msg, 'error');
    } finally {
      setCommSaving(false);
    }
  };

  const nextStages = ALL_STAGES.filter((s) => s.key !== app.status);

  const isOverdue = app.next_action_date && new Date(app.next_action_date) < new Date();

  const handleSaveFollowUp = async () => {
    setSaving(true);
    try {
      await onUpdate(app.id, {
        next_action: nextAction || undefined,
        next_action_date: nextDate || undefined,
        notes: notes || undefined,
        application_url: applicationUrl || undefined,
        applied_via: appliedVia || undefined,
        referral_contact: referralContact || undefined,
      });
      setExpanded(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      draggable={!expanded}
      onDragStart={(e) => onDragStart(e, app.id)}
      onDragEnd={onDragEnd}
      className={`transition-opacity duration-150 ${expanded ? '' : 'cursor-grab active:cursor-grabbing'} ${isDragging ? 'opacity-40' : 'opacity-100'}`}
      aria-grabbed={isDragging}
    >
    <Card padding="sm" className="space-y-3 rounded-lg border-border/70 bg-surface/90 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40">
        <div className="h-0.5 w-full rounded-full bg-gradient-to-r from-transparent via-primary/40 to-transparent" />
      {/* Title & score */}
      <div className="flex items-start gap-2">
        {score && (
          <Badge
            colorClass={score.colorClass}
            bgClass={score.bgClass}
            borderClass={score.borderClass}
            className="flex-shrink-0 mt-0.5"
          >
            {job!.match_score}
          </Badge>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold tracking-tight text-text-primary leading-tight truncate">
            {job?.title ?? 'Unknown Role'}
          </p>
          <p className="text-xs text-text-secondary truncate">
            {job?.company_name ?? 'Unknown Company'}
          </p>
        </div>
        {/* Expand/edit button */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}
          className="flex-shrink-0 rounded-md border border-border/70 bg-background/60 p-1.5 text-text-tertiary transition-colors hover:border-primary/40 hover:text-text-secondary"
          aria-label={expanded ? 'Collapse details' : 'Edit follow-up'}
          title={expanded ? 'Collapse' : 'Edit follow-up & notes'}
        >
          <svg className={`w-3.5 h-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} viewBox="0 0 12 12" fill="none">
            <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      {/* Meta */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border/60 bg-background/50 px-2 py-1">
        {job?.location && (
          <span className="text-xs text-text-tertiary">{job.is_remote ? 'Remote' : job.location}</span>
        )}
        {(job?.salary_min || job?.salary_max) && (
          <span className="text-xs text-text-tertiary">
            {formatSalary(job.salary_min, job.salary_max, job.salary_currency ?? 'GBP')}
          </span>
        )}
      </div>

      {/* Applied date + ATS badge */}
      <div className="flex items-center gap-2 flex-wrap">
        {app.applied_at && (
          <span className="text-xs text-text-tertiary">
            Applied {timeAgo(app.applied_at)}
          </span>
        )}
        {app.applied_via && (
          <Badge colorClass="text-teal" bgClass="bg-teal-muted" borderClass="border-teal/20">
            {app.applied_via}
          </Badge>
        )}
        {job?.ats_system === 'Easy Apply' && (
          <Badge colorClass="text-blue-600" bgClass="bg-blue-500/10" borderClass="border-blue-500/20">
            Easy Apply
          </Badge>
        )}
      </div>

      {/* Application URL (collapsed view) */}
      {!expanded && app.application_url && (
        <a
          href={app.application_url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-xs text-primary hover:text-primary-hover transition-colors flex items-center gap-1 truncate"
        >
          <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 12 12" fill="none">
            <path d="M2 10L10 2M5 2h5v5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Application link
        </a>
      )}

      {/* Contact (collapsed view) */}
      {!expanded && app.referral_contact && (
        <p className="text-xs text-text-tertiary flex items-center gap-1">
          <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 12 12" fill="none">
            <circle cx="6" cy="4" r="2.5" stroke="currentColor" strokeWidth="1" />
            <path d="M2 11c0-2.2 1.8-4 4-4s4 1.8 4 4" stroke="currentColor" strokeWidth="1" strokeLinecap="round" />
          </svg>
          {app.referral_contact}
        </p>
      )}

      {/* Notes (collapsed view) */}
      {!expanded && app.notes && (
        <p className="text-xs text-text-secondary line-clamp-2">{app.notes}</p>
      )}

      {/* Next action (collapsed view) */}
      {!expanded && app.next_action && (
        <div className={`flex items-center gap-1.5 text-xs ${isOverdue ? 'text-danger' : 'text-warning'}`}>
          <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 12 12" fill="none">
            <circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="1.2" />
            <path d="M6 3.5v2.75l1.5 1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          </svg>
          {app.next_action}
          {app.next_action_date && (
            <span className={isOverdue ? 'text-danger/70' : 'text-text-tertiary'}>
              · {new Date(app.next_action_date).toLocaleDateString()}
              {isOverdue && ' (overdue)'}
            </span>
          )}
        </div>
      )}

      {/* Expanded panel */}
      {expanded && (
        <div className="pt-2 border-t border-border/60 mt-2" onClick={(e) => e.stopPropagation()}>
          {/* Tab bar */}
          <div className="flex gap-0.5 mb-3 rounded-lg border border-border/60 bg-background/60 p-0.5">
            <button
              type="button"
              onClick={() => handleTabChange('edit')}
              className={`flex-1 py-0.5 rounded text-[11px] font-medium transition-colors ${
                activeTab === 'edit'
                  ? 'bg-surface text-text-primary'
                  : 'text-text-tertiary hover:text-text-secondary'
              }`}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('comms')}
              className={`flex-1 py-0.5 rounded text-[11px] font-medium transition-colors flex items-center justify-center gap-1 ${
                activeTab === 'comms'
                  ? 'bg-surface text-text-primary'
                  : 'text-text-tertiary hover:text-text-secondary'
              }`}
            >
              Comms
              {comms.length > 0 && (
                <span className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full bg-primary text-xs font-semibold text-white leading-none">
                  {comms.length > 9 ? '9+' : comms.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => handleTabChange('remind')}
              className={`flex-1 py-0.5 rounded text-[11px] font-medium transition-colors ${
                activeTab === 'remind'
                  ? 'bg-surface text-text-primary'
                  : 'text-text-tertiary hover:text-text-secondary'
              }`}
            >
              Remind
            </button>
          </div>

          {/* Edit tab */}
          {activeTab === 'edit' && (
            <div className="space-y-2">
              <div className="flex gap-1.5">
                <div className="flex-1">
                  <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-0.5">Application URL</label>
                  <input
                    type="url"
                    value={applicationUrl}
                    onChange={(e) => setApplicationUrl(e.target.value)}
                    placeholder="https://boards.greenhouse.io/..."
                    className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-xs text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
                  />
                </div>
                <div className="w-24">
                  <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-0.5">Applied Via</label>
                  <select
                    value={appliedVia}
                    onChange={(e) => setAppliedVia(e.target.value)}
                    className="w-full bg-background border border-border-subtle rounded px-1.5 py-1 text-xs text-text-primary focus:outline-none focus:border-primary"
                  >
                    <option value="">—</option>
                    <option value="linkedin">LinkedIn</option>
                    <option value="greenhouse">Greenhouse</option>
                    <option value="lever">Lever</option>
                    <option value="workday">Workday</option>
                    <option value="email">Email</option>
                    <option value="company_site">Company Site</option>
                    <option value="referral">Referral</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-0.5">Contact (recruiter / referral)</label>
                <input
                  type="text"
                  value={referralContact}
                  onChange={(e) => setReferralContact(e.target.value)}
                  placeholder="e.g. Jane Smith — jane@company.com"
                  className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-xs text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-0.5">Next Follow-up</label>
                <input
                  type="text"
                  value={nextAction}
                  onChange={(e) => setNextAction(e.target.value)}
                  placeholder="e.g. Follow up on application status"
                  className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-xs text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-0.5">Follow-up Date</label>
                <input
                  type="date"
                  value={nextDate}
                  onChange={(e) => setNextDate(e.target.value)}
                  className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-xs text-text-primary focus:outline-none focus:border-primary"
                />
              </div>
              <div>
                <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-0.5">Notes</label>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Add notes about this application..."
                  rows={2}
                  className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-xs text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary resize-none"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleSaveFollowUp}
                  disabled={saving}
                  className="flex-1 py-1 rounded text-xs font-medium bg-primary hover:bg-primary-hover text-white transition-colors disabled:opacity-50"
                >
                  {saving ? 'Saving...' : 'Save'}
                </button>
                {job && (
                  <a
                    href={`/tailor?job_id=${job.id}`}
                    onClick={(e) => e.stopPropagation()}
                    className="px-3 py-1 rounded text-xs font-medium bg-primary-muted text-primary border border-primary/20 hover:bg-primary/20 transition-colors flex items-center gap-1"
                  >
                    <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none">
                      <rect x="2" y="2" width="5" height="1.5" rx="0.5" fill="currentColor" opacity="0.9" />
                      <rect x="2" y="5" width="4" height="1.5" rx="0.5" fill="currentColor" opacity="0.7" />
                      <rect x="2" y="8" width="3" height="1.5" rx="0.5" fill="currentColor" opacity="0.5" />
                    </svg>
                    Tailor CV
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setNextAction(app.next_action ?? '');
                    setNextDate(app.next_action_date ? app.next_action_date.slice(0, 10) : '');
                    setNotes(app.notes ?? '');
                    setApplicationUrl(app.application_url ?? '');
                    setAppliedVia(app.applied_via ?? '');
                    setReferralContact(app.referral_contact ?? '');
                    setExpanded(false);
                  }}
                  className="px-3 py-1 rounded text-xs font-medium bg-surface-raised text-text-secondary hover:text-text-primary transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Remind tab */}
          {activeTab === 'remind' && (
            <div className="space-y-2">
              <div className="flex gap-1.5">
                <select
                  value={remType}
                  onChange={(e) => setRemType(e.target.value as typeof remType)}
                  className="flex-1 bg-background border border-border-subtle rounded px-1.5 py-1 text-[11px] text-text-primary focus:outline-none focus:border-primary"
                >
                  <option value="follow_up">Follow-up</option>
                  <option value="interview_prep">Interview Prep</option>
                  <option value="thank_you">Thank You</option>
                  <option value="custom">Custom</option>
                </select>
                <input
                  type="date"
                  value={remDueDate}
                  onChange={(e) => setRemDueDate(e.target.value)}
                  className="flex-1 bg-background border border-border-subtle rounded px-1.5 py-1 text-[11px] text-text-primary focus:outline-none focus:border-primary"
                />
              </div>
              <input
                type="text"
                value={remTitle}
                onChange={(e) => setRemTitle(e.target.value)}
                placeholder="e.g. Follow up on application status"
                className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-[11px] text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={handleSaveReminder}
                disabled={remSaving || !remTitle.trim() || !remDueDate}
                className="w-full py-1 rounded text-[11px] font-medium bg-primary hover:bg-primary/90 text-white transition-colors disabled:opacity-50"
              >
                {remSaving ? 'Saving...' : 'Set Reminder'}
              </button>
            </div>
          )}

          {/* Comms tab */}
          {activeTab === 'comms' && (
            <div className="space-y-2">
              {/* Past communications list */}
              <div className="space-y-1 max-h-36 overflow-y-auto">
                {commsLoading ? (
                  <div className="py-3 text-center">
                    <span className="text-[11px] text-text-tertiary">Loading...</span>
                  </div>
                ) : comms.length === 0 ? (
                  <div className="py-3 text-center border border-dashed border-border-subtle rounded">
                    <p className="text-[11px] text-text-tertiary">No communications logged yet</p>
                  </div>
                ) : (
                  comms.map((c) => (
                    <div key={c.id} className="flex items-start gap-2 px-2 py-1.5 rounded bg-background border border-border-subtle">
                      {/* Direction icon */}
                      <span
                        className={`flex-shrink-0 mt-0.5 ${c.direction === 'inbound' ? 'text-teal' : 'text-primary'}`}
                        title={c.direction === 'inbound' ? 'Inbound' : 'Outbound'}
                        aria-label={c.direction === 'inbound' ? 'Inbound' : 'Outbound'}
                      >
                        {c.direction === 'inbound' ? (
                          <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                            <path d="M10 2L2 10M2 10h6M2 10V4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        ) : (
                          <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                            <path d="M2 10L10 2M10 2H4M10 2v6" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] text-text-primary leading-tight truncate">
                          {c.subject ?? '(no subject)'}
                        </p>
                        <p className="text-xs text-text-tertiary mt-0.5">
                          {c.channel}
                          {c.contact_name && ` · ${c.contact_name}`}
                          {' · '}
                          {new Date(c.sent_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: '2-digit' })}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* AI Draft buttons */}
              <div className="flex gap-1.5 pt-1 border-t border-border-subtle">
                {(['outreach', 'follow_up', 'thank_you'] as CommDocType[]).map((type) => {
                  const labels: Record<string, string> = { follow_up: 'Follow-up', thank_you: 'Thank You', outreach: 'Outreach' };
                  return (
                    <button
                      key={type}
                      type="button"
                      disabled={!job?.id}
                      onClick={() => setCommModal(type)}
                      className="flex-1 py-1 rounded text-xs font-medium bg-surface-raised hover:bg-border-subtle text-text-secondary hover:text-text-primary border border-border-subtle transition-colors disabled:opacity-40"
                    >
                      ✦ {labels[type]}
                    </button>
                  );
                })}
              </div>

              {/* Log communication form */}
              <div className="space-y-1.5 pt-1.5 border-t border-border-subtle">
                <div className="flex items-center justify-between">
                  <p className="text-xs uppercase tracking-wide text-text-tertiary">
                    {commSendEmail ? 'Send Email' : 'Log Communication'}
                  </p>
                  <label className="flex items-center gap-1 cursor-pointer">
                    <span className="text-xs text-text-tertiary">Send via Resend</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={commSendEmail}
                      onClick={() => {
                        setCommSendEmail(!commSendEmail);
                        if (!commSendEmail) {
                          setCommDirection('outbound');
                          setCommChannel('email');
                        }
                      }}
                      className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                        commSendEmail ? 'bg-primary' : 'bg-border-subtle'
                      }`}
                    >
                      <span
                        className={`inline-block h-3 w-3 rounded-full bg-white transition-transform ${
                          commSendEmail ? 'translate-x-3.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </label>
                </div>
                {commSendEmail ? (
                  <input
                    type="email"
                    value={commRecipient}
                    onChange={(e) => setCommRecipient(e.target.value)}
                    placeholder="Recipient email"
                    className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-[11px] text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
                  />
                ) : (
                  <div className="flex gap-1.5">
                    <select
                      value={commDirection}
                      onChange={(e) => setCommDirection(e.target.value as 'inbound' | 'outbound')}
                      className="flex-1 bg-background border border-border-subtle rounded px-1.5 py-1 text-[11px] text-text-primary focus:outline-none focus:border-primary"
                      aria-label="Direction"
                    >
                      <option value="outbound">Outbound</option>
                      <option value="inbound">Inbound</option>
                    </select>
                    <select
                      value={commChannel}
                      onChange={(e) => setCommChannel(e.target.value as 'email' | 'phone' | 'linkedin' | 'other')}
                      className="flex-1 bg-background border border-border-subtle rounded px-1.5 py-1 text-[11px] text-text-primary focus:outline-none focus:border-primary"
                      aria-label="Channel"
                    >
                      <option value="email">Email</option>
                      <option value="phone">Phone</option>
                      <option value="linkedin">LinkedIn</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                )}
                <input
                  type="text"
                  value={commSubject}
                  onChange={(e) => setCommSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-[11px] text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
                />
                <textarea
                  value={commBody}
                  onChange={(e) => setCommBody(e.target.value)}
                  placeholder={commSendEmail ? 'Email body' : 'Notes or message body (optional)'}
                  rows={commSendEmail ? 4 : 2}
                  className="w-full bg-background border border-border-subtle rounded px-2 py-1 text-[11px] text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary resize-none"
                />
                <button
                  type="button"
                  onClick={handleSaveComm}
                  disabled={commSaving || !commSubject.trim() || (commSendEmail && (!commRecipient.trim() || !commBody.trim()))}
                  className={`w-full py-1 rounded text-[11px] font-medium transition-colors disabled:opacity-50 ${
                    commSendEmail
                      ? 'bg-teal hover:bg-teal/90 text-white'
                      : 'bg-primary hover:bg-primary/90 text-white'
                  }`}
                >
                  {commSaving ? 'Sending...' : commSendEmail ? 'Send Email' : 'Save'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Move to stage */}
      {!expanded && nextStages.length > 0 && (
        <select
          className="w-full bg-surface-raised border border-border-subtle rounded text-xs text-text-tertiary px-2 h-6 focus:outline-none focus:border-primary transition-colors cursor-pointer mt-1"
          defaultValue=""
          onChange={(e) => {
            if (e.target.value) {
              onStatusChange(app.id, e.target.value);
              e.target.value = '';
            }
          }}
          aria-label={`Move ${job?.title ?? 'application'} to another stage`}
        >
          <option value="" disabled>Move to…</option>
          {nextStages.map((s) => (
            <option key={s.key} value={s.key}>{s.label}</option>
          ))}
        </select>
      )}
    </Card>

    {/* Comms generation modal */}
    {commModal && job && (
      <GenerateDocModal
        jobId={job.id}
        jobTitle={job.title}
        companyName={job.company_name ?? 'Unknown'}
        docType={commModal}
        appliedDate={app.applied_at}
        onClose={() => setCommModal(null)}
        onSaved={() => {
          setCommModal(null);
          toast('Document saved', 'success');
        }}
      />
    )}
    </div>
  );
}

// ─── Column skeleton ──────────────────────────────────────────────────────────

function ColumnSkeleton() {
  return (
    <div className="space-y-2">
      {[...Array(2)].map((_, i) => (
        <div key={i} className="bg-surface border border-border rounded-lg p-3 space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="h-3 w-2/3" />
        </div>
      ))}
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function PipelinePage() {
  const { isLoading: authLoading } = useRequireAuth();
  const { toast } = useToast();
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [referralNudgeUrl, setReferralNudgeUrl] = useState<string | null>(null);
  // Track enter/leave nesting depth per column to avoid flicker on child elements
  const dragCounterRef = useRef<Record<string, number>>({});

  const refreshApplications = async () => {
    try {
      const data = await getApplications();
      setApplications(data);
    } catch (err) {
      console.error('Failed to refresh applications', err);
    }
  };

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;

    async function load() {
      try {
        const data = await getApplications();
        if (!cancelled) setApplications(data);
      } catch (err) {
        if (cancelled) return;
        const msg = err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Failed to load applications.';
        setError(msg);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    getProfile()
      .then((data) => {
        if (!cancelled) setProfile(data);
      })
      .catch(() => {});

    load();
    return () => { cancelled = true; };
  }, [authLoading]);

  const STAGE_TIPS: Record<string, string> = {
    applied: 'Set a follow-up reminder for 1-2 weeks if you don\'t hear back.',
    screening: 'Prepare your elevator pitch and review the job description.',
    interviewing: 'Research the company and prepare STAR-format answers.',
    negotiation: 'Know your minimum acceptable offer before the call.',
    offer_accepted: 'Congratulations! Don\'t forget to withdraw other applications.',
    rejected: 'Request feedback — it helps with future applications.',
  };

  async function handleStatusChange(id: string, status: string) {
    const previousLevel = profile ? getLevelFromXp(profile.xp || 0) : null;
    setApplications((prev) =>
      prev.map((a) => (a.id === id ? { ...a, status } : a))
    );
    try {
      await updateApplication(id, { status });
      toast(`Moved to ${formatPipelineStatus(status)}`, 'success');

      if (status === 'interviewing' || status === 'offer_accepted') {
        confetti({
          particleCount: status === 'offer_accepted' ? 150 : 80,
          spread:        status === 'offer_accepted' ? 70  : 50,
          origin: { y: 0.6 },
          colors: ['#6366F1', '#8B5CF6', '#22C55E', '#F59E0B'],
        });
      }

      if (status === 'offer_accepted') {
        getReferralStats().then((stats) => {
          if (stats?.url) {
            setTimeout(() => setReferralNudgeUrl(stats.url), 1500);
          }
        }).catch(() => {});
      }

      try {
        const refreshed = await getProfile();
        setProfile(refreshed);
        const nextLevel = getLevelFromXp(refreshed.xp || 0);
        if (previousLevel !== null && nextLevel > previousLevel) {
          const rank = getRankFromXp(refreshed.xp || 0);
          toast(`Level up! You are now ${rank.name}.`, 'golden');
          void trackAnalyticsEvent({
            event_type: 'gamification.level_up_shown',
            source: 'pipeline',
            metadata: {
              previous_level: previousLevel,
              next_level: nextLevel,
              rank: rank.name,
            },
          });
        }
      } catch {}

      const tip = STAGE_TIPS[status];
      if (tip) setTimeout(() => toast(tip, 'info'), 600);
    } catch {
      toast('Failed to update status', 'error');
      try {
        const fresh = await getApplications();
        setApplications(fresh);
      } catch {}
    }
  }

  async function handleUpdate(id: string, data: Partial<Application>) {
    setApplications((prev) =>
      prev.map((a) => (a.id === id ? { ...a, ...data } : a))
    );
    try {
      await updateApplication(id, data);
      toast('Application updated', 'success');
    } catch {
      toast('Failed to save changes', 'error');
      try {
        const fresh = await getApplications();
        setApplications(fresh);
      } catch {}
    }
  }

  // ─── Drag-and-drop handlers ──────────────────────────────────────────────────

  function handleDragStart(e: React.DragEvent<HTMLDivElement>, id: string) {
    setDraggingId(id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);
  }

  function handleDragEnd() {
    setDraggingId(null);
    setDragOverStage(null);
    dragCounterRef.current = {};
  }

  function handleColumnDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }

  function handleColumnDragEnter(e: React.DragEvent<HTMLDivElement>, stageKey: string) {
    e.preventDefault();
    dragCounterRef.current[stageKey] = (dragCounterRef.current[stageKey] ?? 0) + 1;
    setDragOverStage(stageKey);
  }

  function handleColumnDragLeave(e: React.DragEvent<HTMLDivElement>, stageKey: string) {
    dragCounterRef.current[stageKey] = (dragCounterRef.current[stageKey] ?? 1) - 1;
    if (dragCounterRef.current[stageKey] <= 0) {
      dragCounterRef.current[stageKey] = 0;
      setDragOverStage((prev) => (prev === stageKey ? null : prev));
    }
  }

  function handleColumnDrop(e: React.DragEvent<HTMLDivElement>, stageKey: string) {
    e.preventDefault();
    dragCounterRef.current[stageKey] = 0;
    setDragOverStage(null);
    const id = e.dataTransfer.getData('text/plain');
    if (id) {
      handleStatusChange(id, stageKey);
    }
    setDraggingId(null);
  }

  // Normalize statuses (e.g. legacy 'offer' → 'negotiation')
  const normalizedApps = applications.map((a) => ({
    ...a,
    status: normalizeStatus(a.status),
  }));

  // Group applications by stage
  const byStage: Record<string, Application[]> = {};
  for (const stage of ACTIVE_STAGES) {
    byStage[stage.key] = normalizedApps.filter((a) => a.status === stage.key);
  }
  for (const stage of OUTCOME_STAGES) {
    byStage[stage.key] = normalizedApps.filter((a) => a.status === stage.key);
  }
  for (const stage of ARCHIVE_STAGES) {
    byStage[stage.key] = normalizedApps.filter((a) => a.status === stage.key);
  }

  // Check if any outcomes exist
  const totalOutcomes = OUTCOME_STAGES.reduce((sum, s) => sum + (byStage[s.key]?.length ?? 0), 0);
  const [outcomesCollapsed, setOutcomesCollapsed] = useState(false);

  // Check if any archives exist
  const totalArchived = ARCHIVE_STAGES.reduce((sum, s) => sum + (byStage[s.key]?.length ?? 0), 0);
  const [archiveCollapsed, setArchiveCollapsed] = useState(true);

  // Uncategorized apps (statuses not in active or outcome stages)
  const allKnownKeys = new Set([...ACTIVE_STAGES.map((s) => s.key), ...OUTCOME_STAGES.map((s) => s.key), ...ARCHIVE_STAGES.map((s) => s.key)]);
  const uncategorized = normalizedApps.filter((a) => !allKnownKeys.has(a.status));

  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(circle_at_top_left,var(--accent-muted),transparent_28%),radial-gradient(circle_at_top_right,rgba(240,194,101,0.06),transparent_26%),linear-gradient(to_bottom,rgba(255,255,255,0.025),transparent_22%)]" />
      <div className="p-6 space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold text-text-primary">Application Pipeline</h1>
          <p className="text-sm text-text-secondary mt-1">
            Track your applications through each stage
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsManualModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-primary text-primary-foreground hover:bg-primary-hover transition-all shadow-sm active:scale-95"
          >
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
              <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            Add Application
          </button>
          {!loading && (
            <Badge colorClass="text-text-secondary" bgClass="bg-surface-raised" borderClass="border-border-subtle">
              {applications.length} {applications.length === 1 ? 'application' : 'applications'}
            </Badge>
          )}
        </div>
      </div>

      {/* Drop-box Email UI Callout */}
      {profile?.inbound_parse_token && (
        <Card padding="sm" className="relative overflow-hidden border-border/70 bg-surface/80 backdrop-blur-md shadow-sm">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_bottom_right,var(--accent-muted),transparent_40%)]" />
          <div className="relative flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-teal-muted flex items-center justify-center flex-shrink-0 border border-teal/20">
                <svg className="w-5 h-5 text-teal" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M22 13V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8" />
                  <polyline points="22 7 12 14 2 7" />
                  <polyline points="19 16 22 19 19 22" />
                  <line x1="14" y1="19" x2="22" y2="19" />
                </svg>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-text-primary flex items-center gap-1.5">
                  Inbound Email Drop-box
                  <Badge colorClass="text-teal" bgClass="bg-teal-muted" borderClass="border-teal/20">Active</Badge>
                </h3>
                <p className="text-xs text-text-secondary mt-0.5">
                  Forward job updates, interview invitations, or recruiter emails to this address. Hermes Inbox Intelligence will parse them automatically.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 bg-background/80 border border-border-subtle rounded-lg p-1 pl-3 flex-1 max-w-md justify-between">
              <span className="text-xs font-mono text-text-primary select-all truncate">
                {`parse+${profile.inbound_parse_token}@inbound.jobsmgr.pro`}
              </span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(`parse+${profile.inbound_parse_token}@inbound.jobsmgr.pro`);
                  toast('Drop-box address copied to clipboard!', 'success');
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-surface-raised hover:bg-border-subtle text-text-secondary hover:text-text-primary border border-border-subtle transition-all shadow-sm active:scale-95"
                title="Copy email address"
              >
                <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                Copy
              </button>
            </div>
          </div>
        </Card>
      )}

      {/* Error */}
      {error && (
        <div className="flex items-center gap-2 px-4 py-3 rounded-lg bg-danger-muted border border-danger/20" role="alert">
          <svg className="w-4 h-4 text-danger flex-shrink-0" viewBox="0 0 16 16" fill="none">
            <circle cx="8" cy="8" r="6.25" fill="currentColor" opacity="0.15" />
            <path d="M6 6l4 4M10 6l-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <p className="text-sm text-danger">{error}</p>
        </div>
      )}

      {/* Kanban board */}
      <div className="flex gap-4 overflow-x-auto pb-4" role="list" aria-label="Application pipeline stages">
        {ACTIVE_STAGES.map((stage) => {
          const stageApps = byStage[stage.key] ?? [];
          return (
            <div
              key={stage.key}
              className="flex-shrink-0 w-[18rem]"
              role="listitem"
              aria-label={`${stage.label} column`}
            >
              {/* Column header */}
              <div className="flex items-center gap-2 mb-3 px-1">
                <span className={`w-2 h-2 rounded-full flex-shrink-0 ${stage.dotClass}`} aria-hidden="true" />
                <h3 className="text-sm font-medium text-text-primary">{stage.label}</h3>
                <span className="ml-auto rounded-full border border-border/70 bg-background/60 px-2 py-0.5 font-mono text-xs font-semibold text-text-tertiary">
                  {stageApps.length}
                </span>
              </div>

              {/* Column body — drop zone */}
              <div
                className={[
                  'space-y-2 min-h-[120px] rounded-xl border border-border/70 bg-surface/60 p-2 transition-colors duration-150',
                  dragOverStage === stage.key
                    ? 'border-primary/40 bg-primary/5 shadow-[0_0_0_1px_var(--accent-muted)]'
                    : 'border-border/70',
                ].join(' ')}
                onDragOver={handleColumnDragOver}
                onDragEnter={(e) => handleColumnDragEnter(e, stage.key)}
                onDragLeave={(e) => handleColumnDragLeave(e, stage.key)}
                onDrop={(e) => handleColumnDrop(e, stage.key)}
                aria-dropeffect="move"
              >
                {loading ? (
                  <ColumnSkeleton />
                ) : stageApps.length === 0 ? (
                  <div className={`border border-dashed rounded-xl p-4 text-center transition-colors duration-150 ${dragOverStage === stage.key ? 'border-primary/40 bg-primary/5' : 'border-border-subtle bg-background/40'}`}>
                    <p className="text-xs text-text-tertiary">
                      {dragOverStage === stage.key ? 'Drop here' : 'No applications'}
                    </p>
                  </div>
                ) : (
                  stageApps.map((app) => (
                    <AppCard
                      key={app.id}
                      app={app}
                      onStatusChange={handleStatusChange}
                      onUpdate={handleUpdate}
                      isDragging={draggingId === app.id}
                      onDragStart={handleDragStart}
                      onDragEnd={handleDragEnd}
                    />
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Outcomes section */}
      {!loading && totalOutcomes > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setOutcomesCollapsed(!outcomesCollapsed)}
            className="flex items-center gap-2 mb-3 group"
          >
            <svg
              className={`w-3.5 h-3.5 text-text-tertiary transition-transform ${outcomesCollapsed ? '' : 'rotate-180'}`}
              viewBox="0 0 12 12"
              fill="none"
            >
              <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h2 className="text-sm font-medium text-text-secondary group-hover:text-text-primary transition-colors">
              Outcomes
            </h2>
            <span className="text-xs text-text-tertiary font-mono">{totalOutcomes}</span>
          </button>

          {!outcomesCollapsed && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {OUTCOME_STAGES.map((stage) => {
                const stageApps = byStage[stage.key] ?? [];
                return (
                  <div
                    key={stage.key}
                    onDragOver={handleColumnDragOver}
                    onDragEnter={(e) => handleColumnDragEnter(e, stage.key)}
                    onDragLeave={(e) => handleColumnDragLeave(e, stage.key)}
                    onDrop={(e) => handleColumnDrop(e, stage.key)}
                  >
                    {/* Column header */}
                    <div className="flex items-center gap-2 mb-2 px-1">
                      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${stage.dotClass}`} aria-hidden="true" />
                      <h3 className={`text-sm font-medium ${stage.textClass}`}>{stage.label}</h3>
                      <span className="ml-auto rounded-full border border-border/70 bg-background/60 px-2 py-0.5 font-mono text-xs font-semibold text-text-tertiary">{stageApps.length}</span>
                    </div>
                    {/* Drop zone */}
                    <div
                      className={[
                        'space-y-2 min-h-[60px] rounded-lg transition-colors duration-150',
                        dragOverStage === stage.key
                          ? 'border-2 border-dashed border-primary/40 bg-primary/5 p-1'
                          : 'border-2 border-transparent',
                      ].join(' ')}
                      aria-dropeffect="move"
                    >
                      {stageApps.length === 0 ? (
                        <div className={`border border-dashed rounded-lg p-3 text-center transition-colors duration-150 ${dragOverStage === stage.key ? 'border-primary/40' : 'border-border-subtle'}`}>
                          <p className="text-xs text-text-tertiary">
                            {dragOverStage === stage.key ? 'Drop here' : 'None'}
                          </p>
                        </div>
                      ) : (
                        stageApps.map((app) => (
                          <div key={app.id} className="opacity-60">
                            <AppCard
                              app={app}
                              onStatusChange={handleStatusChange}
                              onUpdate={handleUpdate}
                              isDragging={draggingId === app.id}
                              onDragStart={handleDragStart}
                              onDragEnd={handleDragEnd}
                            />
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Archive / Bin section */}
      {!loading && totalArchived > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setArchiveCollapsed(!archiveCollapsed)}
            className="flex items-center gap-2 mb-3 group"
          >
            <svg
              className={`w-3.5 h-3.5 text-text-tertiary transition-transform ${archiveCollapsed ? '' : 'rotate-180'}`}
              viewBox="0 0 12 12"
              fill="none"
            >
              <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <h2 className="text-sm font-medium text-text-secondary group-hover:text-text-primary transition-colors flex items-center gap-2">
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="21 8 21 21 3 21 3 8"></polyline>
                <rect x="1" y="3" width="22" height="5"></rect>
                <line x1="10" y1="12" x2="14" y2="12"></line>
              </svg>
              Archive
            </h2>
            <span className="text-xs text-text-tertiary font-mono">{totalArchived}</span>
          </button>

          {!archiveCollapsed && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-2xl">
              {ARCHIVE_STAGES.map((stage) => {
                const stageApps = byStage[stage.key] ?? [];
                return (
                  <div
                    key={stage.key}
                    onDragOver={handleColumnDragOver}
                    onDragEnter={(e) => handleColumnDragEnter(e, stage.key)}
                    onDragLeave={(e) => handleColumnDragLeave(e, stage.key)}
                    onDrop={(e) => handleColumnDrop(e, stage.key)}
                  >
                    {/* Column header */}
                    <div className="flex items-center gap-2 mb-2 px-1">
                      <span className={`w-2 h-2 rounded-full flex-shrink-0 ${stage.dotClass}`} aria-hidden="true" />
                      <h3 className={`text-sm font-medium ${stage.textClass}`}>{stage.label}</h3>
                      <span className="ml-auto rounded-full border border-border/70 bg-background/60 px-2 py-0.5 font-mono text-xs font-semibold text-text-tertiary">{stageApps.length}</span>
                    </div>
                    {/* Drop zone */}
                    <div
                      className={[
                        'space-y-2 min-h-[60px] rounded-lg transition-colors duration-150',
                        dragOverStage === stage.key
                          ? 'border-2 border-dashed border-primary/40 bg-primary/5 p-1'
                          : 'border-2 border-transparent',
                      ].join(' ')}
                      aria-dropeffect="move"
                    >
                      {stageApps.length === 0 ? (
                        <div className={`border border-dashed rounded-lg p-3 text-center transition-colors duration-150 ${dragOverStage === stage.key ? 'border-primary/40' : 'border-border-subtle'}`}>
                          <p className="text-xs text-text-tertiary">
                            {dragOverStage === stage.key ? 'Drop here' : 'None'}
                          </p>
                        </div>
                      ) : (
                        stageApps.map((app) => (
                          <div key={app.id} className="opacity-60 grayscale hover:grayscale-0 transition-all duration-300">
                            <AppCard
                              app={app}
                              onStatusChange={handleStatusChange}
                              onUpdate={handleUpdate}
                              isDragging={draggingId === app.id}
                              onDragStart={handleDragStart}
                              onDragEnd={handleDragEnd}
                            />
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Uncategorized (safety net for unknown statuses) */}
      {!loading && uncategorized.length > 0 && (
        <div>
          <h2 className="text-sm font-medium text-text-secondary mb-3 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-text-tertiary" aria-hidden="true" />
            Other
            <span className="text-text-tertiary font-mono">{uncategorized.length}</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            {uncategorized.map((app) => (
              <AppCard
                key={app.id}
                app={app}
                onStatusChange={handleStatusChange}
                onUpdate={handleUpdate}
                isDragging={false}
                onDragStart={() => {}}
                onDragEnd={() => {}}
              />
            ))}
          </div>
        </div>
      )}

      {/* Empty state */}
      {!loading && applications.length === 0 && !error && (
        <Card padding="lg" className="relative overflow-hidden border-border/70 bg-surface/85 backdrop-blur-xl">
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,var(--accent-muted),transparent_42%)]" />
          <div className="relative text-center py-10">
            <div className="w-12 h-12 rounded-lg bg-teal-muted flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-teal" viewBox="0 0 20 20" fill="none">
                <rect x="2" y="3" width="4" height="14" rx="1" fill="currentColor" opacity="0.5" />
                <rect x="8" y="6" width="4" height="11" rx="1" fill="currentColor" opacity="0.7" />
                <rect x="14" y="9" width="4" height="8" rx="1" fill="currentColor" opacity="0.9" />
              </svg>
            </div>
            <h3 className="text-base font-medium text-text-primary mb-1">No applications yet</h3>
            <p className="text-sm text-text-secondary max-w-sm mx-auto">
              Browse jobs and start applying. Your applications will appear here in a Kanban view.
            </p>
          </div>
        </Card>
      )}

      {isManualModalOpen && (
        <ManualApplicationModal
          onClose={() => setIsManualModalOpen(false)}
          onSaved={() => refreshApplications()}
        />
      )}

      {referralNudgeUrl && (
        <ReferralNudgeModal
          referralUrl={referralNudgeUrl}
          onClose={() => setReferralNudgeUrl(null)}
        />
      )}
    </div>
    </div>
  );
}
