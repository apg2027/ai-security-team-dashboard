import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function timeAgo(date: Date | string | number): string {
  const d = typeof date === 'object' ? date : new Date(date);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffSeconds = Math.floor(diffMs / 1000);
  if (diffSeconds < 60) return 'just now';
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks < 4) return `${diffWeeks}w ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths < 12) return `${diffMonths}mo ago`;
  const diffYears = Math.floor(diffDays / 365);
  return `${diffYears}y ago`;
}

export function truncate(text: string, length: number): string {
  if (text.length <= length) return text;
  return text.slice(0, length).trimEnd() + '\u2026';
}

export function formatScore(score: number): {
  value: number;
  colorClass: string;
  bgClass: string;
  borderClass: string;
  label: string;
} {
  if (score >= 70) {
    return { value: score, colorClass: 'text-success', bgClass: 'bg-success-muted', borderClass: 'border-success/30', label: 'Strong Match' };
  }
  if (score >= 40) {
    return { value: score, colorClass: 'text-warning', bgClass: 'bg-warning-muted', borderClass: 'border-warning/30', label: 'Partial Match' };
  }
  return { value: score, colorClass: 'text-coral', bgClass: 'bg-coral-muted', borderClass: 'border-coral/30', label: 'Weak Match' };
}

export function formatSalary(min?: number | null, max?: number | null, currency: string = 'GBP'): string {
  const sym = currency === 'GBP' ? '\u00a3' : currency === 'USD' ? '$' : currency === 'EUR' ? '\u20ac' : currency;
  if (min && max) return `${sym}${(min / 1000).toFixed(0)}k \u2013 ${sym}${(max / 1000).toFixed(0)}k`;
  if (min) return `${sym}${(min / 1000).toFixed(0)}k+`;
  if (max) return `Up to ${sym}${(max / 1000).toFixed(0)}k`;
  return 'Not specified';
}

export function formatPipelineStatus(status: string): {
  label: string;
  colorClass: string;
  bgClass: string;
  dotClass: string;
} {
  const map: Record<string, { label: string; colorClass: string; bgClass: string; dotClass: string }> = {
    discovered: { label: 'Discovered', colorClass: 'text-text-secondary', bgClass: 'bg-card-hover', dotClass: 'bg-text-secondary' },
    interested: { label: 'Interested', colorClass: 'text-primary', bgClass: 'bg-primary-muted', dotClass: 'bg-primary' },
    preparing: { label: 'Preparing', colorClass: 'text-warning', bgClass: 'bg-warning-muted', dotClass: 'bg-warning' },
    applied: { label: 'Applied', colorClass: 'text-teal', bgClass: 'bg-teal-muted', dotClass: 'bg-teal' },
    screening: { label: 'Screening', colorClass: 'text-primary', bgClass: 'bg-primary-muted', dotClass: 'bg-primary' },
    phone_screen: { label: 'Phone Screen', colorClass: 'text-primary', bgClass: 'bg-primary-muted', dotClass: 'bg-primary' },
    technical: { label: 'Technical', colorClass: 'text-coral', bgClass: 'bg-coral-muted', dotClass: 'bg-coral' },
    onsite: { label: 'On-site', colorClass: 'text-coral', bgClass: 'bg-coral-muted', dotClass: 'bg-coral' },
    interviewing: { label: 'Interviewing', colorClass: 'text-coral', bgClass: 'bg-coral-muted', dotClass: 'bg-coral' },
    negotiation: { label: 'Negotiation', colorClass: 'text-success', bgClass: 'bg-success-muted', dotClass: 'bg-success' },
    offer: { label: 'Offer', colorClass: 'text-success', bgClass: 'bg-success-muted', dotClass: 'bg-success' },
    offer_accepted: { label: 'Offer Accepted', colorClass: 'text-success', bgClass: 'bg-success-muted', dotClass: 'bg-success' },
    accepted: { label: 'Accepted', colorClass: 'text-success', bgClass: 'bg-success-muted', dotClass: 'bg-success' },
    rejected: { label: 'Rejected', colorClass: 'text-danger', bgClass: 'bg-danger-muted', dotClass: 'bg-danger' },
    withdrawn: { label: 'Withdrawn', colorClass: 'text-text-tertiary', bgClass: 'bg-card-hover', dotClass: 'bg-text-tertiary' },
    ghosted: { label: 'Ghosted', colorClass: 'text-text-tertiary', bgClass: 'bg-card-hover', dotClass: 'bg-text-tertiary' },
  };
  return map[status] || { label: status, colorClass: 'text-text-secondary', bgClass: 'bg-card-hover', dotClass: 'bg-text-secondary' };
}
