'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { useRequireAuth } from '@/lib/useRequireAuth';
import { getReminders, getApplications, createReminder, updateReminder } from '@/lib/api';
import type { Reminder, Application } from '@/lib/types';
import { useToast } from '@/components/ui/Toast';

const REMINDER_TYPES = [
  { value: 'follow_up', label: 'Follow-up' },
  { value: 'interview_prep', label: 'Interview Prep' },
  { value: 'thank_you', label: 'Thank You' },
  { value: 'custom', label: 'Custom' },
];

function formatTypeLabel(type: string): string {
  return REMINDER_TYPES.find((t) => t.value === type)?.label ?? type;
}

function daysUntil(dateStr: string): number {
  const due = new Date(dateStr);
  const now = new Date();
  due.setHours(0, 0, 0, 0);
  now.setHours(0, 0, 0, 0);
  return Math.ceil((due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

function dueDateLabel(dateStr: string): { text: string; className: string } {
  const days = daysUntil(dateStr);
  if (days < 0) return { text: `${Math.abs(days)}d overdue`, className: 'text-danger' };
  if (days === 0) return { text: 'Today', className: 'text-warning' };
  if (days === 1) return { text: 'Tomorrow', className: 'text-warning' };
  if (days <= 7) return { text: `In ${days} days`, className: 'text-teal' };
  return { text: new Date(dateStr).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), className: 'text-text-secondary' };
}

export default function RemindersPage() {
  const { isLoading: authLoading } = useRequireAuth();
  const { toast } = useToast();
  const t = useTranslations('reminders');
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [applications, setApplications] = useState<Application[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCompleted, setShowCompleted] = useState(false);
  const [showForm, setShowForm] = useState(false);

  // Form state
  const [formAppId, setFormAppId] = useState('');
  const [formType, setFormType] = useState('follow_up');
  const [formTitle, setFormTitle] = useState('');
  const [formDueDate, setFormDueDate] = useState('');
  const [formSaving, setFormSaving] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;

    async function load() {
      try {
        const [rems, apps] = await Promise.all([
          getReminders(showCompleted),
          getApplications(),
        ]);
        if (!cancelled) {
          setReminders(rems);
          setApplications((current) => (current.length === 0 ? apps : current));
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : 'Failed to load reminders.';
        setError(msg);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [authLoading, showCompleted]);

  async function handleComplete(id: string) {
    setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, completed: true } : r)));
    try {
      await updateReminder(id, { completed: true });
      toast(t('reminderCompleted'), 'success');
      if (!showCompleted) {
        setReminders((prev) => prev.filter((r) => r.id !== id));
      }
    } catch {
      toast('Failed to update reminder', 'error');
      const fresh = await getReminders(showCompleted);
      setReminders(fresh);
    }
  }

  async function handleUncomplete(id: string) {
    setReminders((prev) => prev.map((r) => (r.id === id ? { ...r, completed: false } : r)));
    try {
      await updateReminder(id, { completed: false });
      toast(t('reminderReopened'), 'info');
    } catch {
      toast('Failed to update reminder', 'error');
      const fresh = await getReminders(showCompleted);
      setReminders(fresh);
    }
  }

  async function handleCreate() {
    if (!formAppId || !formTitle.trim() || !formDueDate) return;
    setFormSaving(true);
    try {
      await createReminder({
        application_id: formAppId,
        type: formType,
        title: formTitle.trim(),
        due_date: formDueDate,
      });
      toast('Reminder created', 'success');
      setFormTitle('');
      setFormDueDate('');
      setShowForm(false);
      const fresh = await getReminders(showCompleted);
      setReminders(fresh);
    } catch {
      toast('Failed to create reminder', 'error');
    } finally {
      setFormSaving(false);
    }
  }

  // Separate overdue, upcoming, later
  const overdue = reminders.filter((r) => !r.completed && daysUntil(r.due_date) < 0);
  const today = reminders.filter((r) => !r.completed && daysUntil(r.due_date) === 0);
  const upcoming = reminders.filter((r) => !r.completed && daysUntil(r.due_date) > 0 && daysUntil(r.due_date) <= 7);
  const later = reminders.filter((r) => !r.completed && daysUntil(r.due_date) > 7);
  const completed = reminders.filter((r) => r.completed);

  function ReminderCard({ reminder }: { reminder: Reminder }) {
    const due = dueDateLabel(reminder.due_date);
    const isComplete = reminder.completed;

    return (
      <Card padding="sm" className={`flex items-start gap-3 ${isComplete ? 'opacity-50' : ''}`}>
        {/* Checkbox */}
        <button
          type="button"
          onClick={() => isComplete ? handleUncomplete(reminder.id) : handleComplete(reminder.id)}
          className={`flex-shrink-0 mt-0.5 w-4.5 h-4.5 rounded border-2 transition-colors flex items-center justify-center ${
            isComplete
              ? 'bg-success border-success'
              : 'border-border-subtle hover:border-primary'
          }`}
          aria-label={isComplete ? 'Mark as incomplete' : 'Mark as complete'}
          style={{ width: 18, height: 18 }}
        >
          {isComplete && (
            <svg className="w-2.5 h-2.5 text-white" viewBox="0 0 10 10" fill="none">
              <path d="M2 5l2.5 2.5L8 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </button>

        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <p className={`text-sm font-medium leading-tight ${isComplete ? 'line-through text-text-tertiary' : 'text-text-primary'}`}>
              {reminder.title}
            </p>
            <Badge
              colorClass="text-text-tertiary"
              bgClass="bg-card-hover"
              borderClass="border-border-subtle"
            >
              {formatTypeLabel(reminder.type)}
            </Badge>
          </div>

          <div className="flex items-center gap-3 mt-1 flex-wrap">
            {reminder.job_title && (
              <span className="text-xs text-text-secondary truncate max-w-[200px]">
                {reminder.job_title}
                {reminder.company_name && ` · ${reminder.company_name}`}
              </span>
            )}
            <span className={`text-xs font-medium ${due.className}`}>{due.text}</span>
          </div>
        </div>
      </Card>
    );
  }

  function ReminderSection({ title, items, dotClass }: { title: string; items: Reminder[]; dotClass: string }) {
    if (items.length === 0) return null;
    return (
      <div>
        <div className="flex items-center gap-2 mb-2">
          <span className={`w-2 h-2 rounded-full ${dotClass}`} aria-hidden="true" />
          <h2 className="text-sm font-medium text-text-secondary">{title}</h2>
          <span className="text-xs text-text-tertiary font-mono">{items.length}</span>
        </div>
        <div className="space-y-2">
          {items.map((r) => <ReminderCard key={r.id} reminder={r} />)}
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold text-text-primary">{t('title')}</h1>
          <p className="text-sm text-text-secondary mt-1">
            {t('subtitle')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCompleted(!showCompleted)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors border ${
              showCompleted
                ? 'bg-primary-muted border-primary/20 text-primary'
                : 'bg-card-hover border-border-subtle text-text-secondary hover:text-text-primary'
            }`}
          >
            {showCompleted ? t('hideCompleted') : t('showCompleted')}
          </button>
          <button
            type="button"
            onClick={() => setShowForm(!showForm)}
            className="px-3 py-1.5 rounded-md text-xs font-medium bg-primary hover:bg-primary/90 text-white transition-colors"
          >
            {t('newReminder')}
          </button>
        </div>
      </div>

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

      {/* Create form */}
      {showForm && (
        <Card padding="md" className="space-y-3">
          <h3 className="text-sm font-medium text-text-primary">{t('createReminder')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-1">{t('application')}</label>
              <select
                value={formAppId}
                onChange={(e) => setFormAppId(e.target.value)}
                className="w-full bg-background border border-border-subtle rounded px-2 py-1.5 text-xs text-text-primary focus:outline-none focus:border-primary"
              >
                <option value="">{t('selectApplication')}</option>
                {applications.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.job?.title ?? 'Unknown'} — {app.job?.company_name ?? 'Unknown'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-1">{t('reminderType')}</label>
              <select
                value={formType}
                onChange={(e) => setFormType(e.target.value)}
                className="w-full bg-background border border-border-subtle rounded px-2 py-1.5 text-xs text-text-primary focus:outline-none focus:border-primary"
              >
                {REMINDER_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-1">{t('reminderTitle')}</label>
              <input
                type="text"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="e.g. Follow up with recruiter about next steps"
                className="w-full bg-background border border-border-subtle rounded px-2 py-1.5 text-xs text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-primary"
              />
            </div>
            <div>
              <label className="block text-xs uppercase tracking-wide text-text-tertiary mb-1">{t('dueDate')}</label>
              <input
                type="date"
                value={formDueDate}
                onChange={(e) => setFormDueDate(e.target.value)}
                className="w-full bg-background border border-border-subtle rounded px-2 py-1.5 text-xs text-text-primary focus:outline-none focus:border-primary"
              />
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={handleCreate}
              disabled={formSaving || !formAppId || !formTitle.trim() || !formDueDate}
              className="px-4 py-1.5 rounded text-xs font-medium bg-primary hover:bg-primary/90 text-white transition-colors disabled:opacity-50"
            >
              {formSaving ? t('creating') : t('create')}
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-1.5 rounded text-xs font-medium bg-card-hover text-text-secondary hover:text-text-primary transition-colors"
            >
              {t('cancel')}
            </button>
          </div>
        </Card>
      )}

      {/* Loading */}
      {loading && (
        <div className="space-y-3">
          {[...Array(4)].map((_, i) => (
            <div key={i} className="bg-card border border-card-border rounded-lg p-3 flex items-start gap-3">
              <Skeleton className="w-[18px] h-[18px] rounded" />
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Reminder lists */}
      {!loading && (
        <div className="space-y-5">
          <ReminderSection title={t('overdue')} items={overdue} dotClass="bg-danger" />
          <ReminderSection title={t('today')} items={today} dotClass="bg-warning" />
          <ReminderSection title={t('thisWeek')} items={upcoming} dotClass="bg-teal" />
          <ReminderSection title={t('later')} items={later} dotClass="bg-text-tertiary" />
          {showCompleted && <ReminderSection title={t('completed')} items={completed} dotClass="bg-success" />}
        </div>
      )}

      {/* Empty state */}
      {!loading && reminders.length === 0 && !error && (
        <Card padding="lg">
          <div className="text-center py-8">
            <div className="w-12 h-12 rounded-full bg-primary-muted flex items-center justify-center mx-auto mb-4">
              <svg className="w-6 h-6 text-primary" viewBox="0 0 20 20" fill="none">
                <circle cx="10" cy="9" r="6" stroke="currentColor" strokeWidth="1.5" />
                <path d="M10 5.5v3.75l2.25 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <h3 className="text-base font-medium text-text-primary mb-1">{t('noReminders')}</h3>
            <p className="text-sm text-text-secondary max-w-sm mx-auto">
              {t('noRemindersDesc')}
            </p>
          </div>
        </Card>
      )}
    </div>
  );
}
