import type { Application, ConnectionInsights, JobListing, Reminder, UserProfile } from '@/lib/types';

export type DashboardActionTone = 'primary' | 'success' | 'warning' | 'danger';
export type DashboardActionKind = 'link' | 'scan';

export interface DashboardActionItem {
  title: string;
  detail: string;
  href?: string;
  cta: string;
  tone: DashboardActionTone;
  kind: DashboardActionKind;
}

export interface BuildDashboardActionItemsInput {
  profile: UserProfile | null;
  overdueApplications: Application[];
  reminders: Reminder[];
  topMatches: JobListing[];
  connectionInsights: ConnectionInsights | null;
}

export function daysUntil(date: string) {
  const due = new Date(date);
  due.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.ceil((due.getTime() - today.getTime()) / 86400000);
}

export function buildDashboardActionItems({
  profile,
  overdueApplications,
  reminders,
  topMatches,
  connectionInsights,
}: BuildDashboardActionItemsInput): DashboardActionItem[] {
  const items: DashboardActionItem[] = [];

  if (profile && (!profile.full_name || profile.full_name === 'JobsMgr Admin' || !profile.base_cv_markdown)) {
    items.push({
      title: 'Complete your profile',
      detail: !profile.full_name || profile.full_name === 'JobsMgr Admin'
        ? 'Add your real name so generated materials feel personal and credible.'
        : 'Upload a base CV so tailoring and Resume Studio can generate stronger drafts.',
      href: '/profile',
      cta: 'Open profile',
      tone: 'primary',
      kind: 'link',
    });
  }

  if (overdueApplications.length > 0) {
    items.push({
      title: 'Clear overdue follow-ups',
      detail: `${overdueApplications.length} application${overdueApplications.length !== 1 ? 's' : ''} need attention in the pipeline.`,
      href: '/pipeline',
      cta: 'Open pipeline',
      tone: 'danger',
      kind: 'link',
    });
  }

  const activeReminders = reminders.filter((reminder) => !reminder.completed);
  const urgentReminders = activeReminders.filter((reminder) => daysUntil(reminder.due_date) <= 3);
  if (urgentReminders.length > 0) {
    const overdue = urgentReminders.filter((reminder) => daysUntil(reminder.due_date) < 0).length;
    const dueToday = urgentReminders.filter((reminder) => daysUntil(reminder.due_date) === 0).length;
    items.push({
      title: 'Handle reminders',
      detail: overdue > 0
        ? `${overdue} overdue reminder${overdue !== 1 ? 's' : ''}${dueToday > 0 ? `, ${dueToday} due today` : ''}.`
        : `${dueToday} reminder${dueToday !== 1 ? 's' : ''} due today${urgentReminders.length > dueToday ? `, ${urgentReminders.length - dueToday} due soon` : ''}.`,
      href: '/reminders',
      cta: 'Open reminders',
      tone: overdue > 0 ? 'danger' : 'warning',
      kind: 'link',
    });
  }

  const bestMatch = topMatches.find((job) => job.match_score >= 70);
  if (bestMatch) {
    items.push({
      title: `Tailor ${bestMatch.title}`,
      detail: `${bestMatch.company_name ?? 'Unknown company'} is a ${bestMatch.match_score} match. Tighten the resume and export a fresh version.`,
      href: `/documents?view=resume&job_id=${bestMatch.id}`,
      cta: 'Open Resume Studio',
      tone: 'success',
      kind: 'link',
    });
  }

  const warmFollowups = connectionInsights?.upcoming_followups?.length ?? 0;
  const staleContacts = connectionInsights?.stale_contacts?.length ?? 0;
  if (warmFollowups > 0 || staleContacts > 0) {
    items.push({
      title: warmFollowups > 0 ? 'Work your warm contacts' : 'Re-engage stale contacts',
      detail: warmFollowups > 0
        ? `${warmFollowups} contact${warmFollowups !== 1 ? 's' : ''} already have a follow-up date set.`
        : `${staleContacts} contact${staleContacts !== 1 ? 's' : ''} have gone cold and could unlock a referral.`,
      href: '/network',
      cta: 'Open network',
      tone: 'primary',
      kind: 'link',
    });
  }

  if (items.length === 0) {
    items.push({
      title: 'Scan for new jobs',
      detail: 'Discover new matching roles from LinkedIn, TheirStack, and RemoteOK.',
      cta: 'Scan jobs now',
      tone: 'primary',
      kind: 'scan',
    });
  }

  return items.slice(0, 4);
}
