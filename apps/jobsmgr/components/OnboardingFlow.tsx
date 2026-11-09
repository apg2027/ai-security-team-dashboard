'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { motion, AnimatePresence, useAnimationControls } from 'framer-motion';
import { UploadStep } from '@/components/onboarding/UploadStep';
import { QualificationStep } from '@/components/onboarding/QualificationStep';
import { InboxSyncStep } from '@/components/onboarding/InboxSyncStep';
import { JourneyFlow } from '@/components/JourneyFlow';
import { HermesReviewPanel } from '@/components/HermesReviewPanel';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { apiFetch, getProfile, updateProfile, triggerScan } from '@/lib/api';
import { getLocationSuggestions, normalizeLocationText } from '@/lib/location';
import { mergeImportedProfile } from '@/lib/profile-merge';
import type { UserProfile } from '@/lib/types';

const chipClass =
  'inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary-muted px-2.5 py-1 text-xs font-semibold text-primary shadow-sm';

const sectionCardClass =
  'rounded-2xl border border-card-border/70 bg-surface/75 p-4 shadow-card';

const stepShellClass = 'space-y-5';

// ─── Intro visuals ────────────────────────────────────────────────────────────

const DOT_GRID: React.CSSProperties = {
  backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.045) 1px, transparent 1px)',
  backgroundSize: '18px 18px',
};

function DiscoverVisual() {
  const jobs = [
    { initial: 'G', role: 'Senior Engineer',  type: 'Remote · Full-time',     score: 94, color: '#4285F4' },
    { initial: 'S', role: 'Backend Engineer', type: 'Hybrid · Contract',       score: 88, color: '#635BFF' },
    { initial: 'N', role: 'Staff Engineer',   type: 'Remote · Full-time',      score: 81, color: '#e40f0f' },
  ];
  return (
    <div className="relative flex h-full w-full flex-col justify-center gap-2 overflow-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-primary/20 p-4">
      <div className="pointer-events-none absolute inset-0" style={DOT_GRID} />
      {jobs.map((j, i) => (
        <motion.div
          key={j.initial + i}
          initial={{ opacity: 0, x: -16 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.15 + i * 0.22, duration: 0.38 }}
          className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2.5 backdrop-blur-sm"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-bold text-white" style={{ backgroundColor: j.color }}>
            {j.initial}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold text-white/90">{j.role}</p>
            <p className="text-[11px] text-white/40">{j.type}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <div className="h-1 w-10 overflow-hidden rounded-full bg-white/10">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${j.score}%` }}
                transition={{ delay: 0.55 + i * 0.22, duration: 0.45 }}
                className="h-full rounded-full bg-emerald-400"
              />
            </div>
            <span className="min-w-[22px] text-right text-[11px] font-bold tabular-nums text-emerald-400">{j.score}</span>
          </div>
        </motion.div>
      ))}
      <motion.div
        animate={{ opacity: [0.4, 0.85, 0.4] }}
        transition={{ repeat: Infinity, duration: 2.4, ease: 'easeInOut' }}
        className="absolute bottom-3 left-4 flex items-center gap-1.5"
      >
        <div className="h-1.5 w-1.5 rounded-full bg-primary" />
        <span className="text-xs font-medium tracking-wide text-white/40">Scanning LinkedIn, Indeed…</span>
      </motion.div>
    </div>
  );
}

function TrackVisual() {
  const columns = [
    { label: 'Applied',   accent: false, cards: [{ w: 75, w2: 45 }, { w: 60, w2: 38 }, { w: 80, w2: 50 }] },
    { label: 'Interview', accent: true,  cards: [{ w: 70, w2: 55 }] },
    { label: 'Offer',     accent: false, cards: [{ w: 65, w2: 40 }] },
  ];
  return (
    <div className="relative flex h-full w-full gap-2.5 overflow-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-violet-950/50 p-4">
      <div className="pointer-events-none absolute inset-0" style={DOT_GRID} />
      {columns.map((col, ci) => (
        <motion.div
          key={col.label}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.08 + ci * 0.14, duration: 0.38 }}
          className="flex flex-1 flex-col gap-1.5"
        >
          <div className="mb-1 flex items-center gap-1.5">
            <span className={`text-[11px] font-semibold ${col.accent ? 'text-primary' : 'text-white/55'}`}>{col.label}</span>
            <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-xs font-bold text-white/45">{col.cards.length}</span>
          </div>
          {col.cards.map((card, ri) => (
            <div
              key={ri}
              className={`rounded-lg border px-2.5 py-2.5 ${col.accent && ri === 0
                ? 'border-primary/35 bg-primary/[0.12] shadow-[0_0_16px_rgba(139,92,246,0.22)]'
                : 'border-white/10 bg-white/[0.05]'}`}
            >
              <div className={`mb-1.5 h-1.5 rounded-full ${col.accent && ri === 0 ? 'bg-primary/50' : 'bg-white/15'}`} style={{ width: `${card.w}%` }} />
              <div className="h-1 rounded-full bg-white/10" style={{ width: `${card.w2}%` }} />
            </div>
          ))}
        </motion.div>
      ))}
    </div>
  );
}

function TailorVisual() {
  const lines = [82, 67, 90, 54, 74];
  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-primary/20 p-5">
      <div className="pointer-events-none absolute inset-0" style={DOT_GRID} />
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="h-40 w-40 rounded-full bg-primary/10 blur-3xl" />
      </div>
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.4 }}
        className="relative w-full max-w-[210px] rounded-xl border border-white/10 bg-white/[0.07] p-4 shadow-[0_0_48px_rgba(139,92,246,0.18)] backdrop-blur-sm"
      >
        {/* Doc header */}
        <div className="mb-3 flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/80">
            <svg className="h-3.5 w-3.5 text-white" viewBox="0 0 16 16" fill="none">
              <path d="M3 8h10M3 11h6M3 5h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
          <div className="h-2 w-24 rounded-full bg-white/25" />
        </div>
        {/* Animated text lines */}
        {lines.map((w, i) => (
          <motion.div
            key={i}
            initial={{ scaleX: 0, opacity: 0 }}
            animate={{ scaleX: 1, opacity: 1 }}
            transition={{ delay: 0.25 + i * 0.11, duration: 0.32, ease: 'easeOut' }}
            className="mb-2 h-1.5 origin-left rounded-full bg-white/[0.14]"
            style={{ width: `${w}%` }}
          />
        ))}
        {/* Cursor blink */}
        <motion.div
          animate={{ opacity: [1, 0, 1] }}
          transition={{ repeat: Infinity, duration: 1, ease: [0, 0, 1, 1] }}
          className="inline-block h-3 w-0.5 rounded-full bg-primary"
        />
        {/* AI badge */}
        <motion.div
          animate={{ y: [-2, 2, -2] }}
          transition={{ repeat: Infinity, duration: 2.6, ease: 'easeInOut' }}
          className="absolute -right-3 -top-3 flex items-center gap-1 rounded-full border border-primary/40 bg-slate-900/90 px-2 py-1 shadow-sm backdrop-blur-sm"
        >
          <svg className="h-3 w-3 text-primary" viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 1l1.5 4.5L14 7l-4.5 1.5L8 13l-1.5-4.5L2 7l4.5-1.5L8 1z" />
          </svg>
          <span className="text-xs font-bold text-primary">AI</span>
        </motion.div>
      </motion.div>
    </div>
  );
}

// ─── Step 0: Intro Slides ─────────────────────────────────────────────────────

function IntroSlides({ onComplete }: { onComplete: () => void }) {
  const t = useTranslations('onboarding.intro');
  const [current, setCurrent] = useState(0);
  const controls = useAnimationControls();

  const slides = [
    { id: 'discover', title: t('slide1Title'), desc: t('slide1Desc'), visual: <DiscoverVisual /> },
    { id: 'track',    title: t('slide2Title'), desc: t('slide2Desc'), visual: <TrackVisual /> },
    { id: 'tailor',   title: t('slide3Title'), desc: t('slide3Desc'), visual: <TailorVisual /> },
  ];

  const startProgress = useCallback(() => {
    controls.set({ scaleX: 0 });
    controls.start({ scaleX: 1, transition: { duration: 4.5, ease: 'linear' } });
  }, [controls]);

  useEffect(() => {
    startProgress();
    const timer = setTimeout(() => {
      setCurrent((prev) => {
        if (prev < slides.length - 1) return prev + 1;
        return prev;
      });
    }, 4500);
    return () => clearTimeout(timer);
  }, [current, startProgress, slides.length]);

  function goTo(i: number) {
    setCurrent(i);
  }

  return (
    <div className="space-y-6">
      {/* Progress bar */}
      <div
        className="h-1 overflow-hidden rounded-full bg-card-hover"
        onMouseEnter={() => controls.stop()}
        onFocus={() => controls.stop()}
        onMouseLeave={() => startProgress()}
        onBlur={() => startProgress()}
      >
        <motion.div
          className="h-full origin-left rounded-full bg-gradient-to-r from-primary via-primary-hover to-success"
          animate={controls}
          style={{ scaleX: 0 }}
        />
      </div>

      {/* Visual */}
      <div className="relative h-64 w-full overflow-hidden rounded-[1.75rem] border border-white/40 bg-card-hover shadow-[0_24px_70px_rgba(15,23,42,0.14)] dark:border-white/10">
        <AnimatePresence mode="wait">
          <motion.div
            key={slides[current].id}
            className="absolute inset-0"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.4 }}
          >
            {slides[current].visual}
          </motion.div>
        </AnimatePresence>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-background/80 to-transparent" />
        <div className="absolute left-4 top-4 rounded-full border border-white/50 bg-white/75 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-primary shadow-sm backdrop-blur dark:border-white/15 dark:bg-black/25">
          {t('guidedSetup')}
        </div>
      </div>

      {/* Text */}
      <div className="mx-auto min-h-[92px] max-w-lg text-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={current}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3 }}
          >
            <h2 className="text-2xl font-bold tracking-tight text-text-primary">
              {slides[current].title}
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-text-secondary">
              {slides[current].desc}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Controls */}
      <div className="flex flex-col gap-4 pt-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          {slides.map((_, i) => (
            <button
              key={i}
              onClick={() => goTo(i)}
              aria-label={`Go to intro slide ${i + 1}`}
              className={`h-2 rounded-full transition-all duration-300 ${current === i ? 'w-9 bg-primary shadow-[0_0_0_4px_var(--accent-muted)]' : 'w-2.5 bg-card-border hover:bg-text-tertiary'}`}
            />
          ))}
        </div>
        <div className="flex items-center justify-end gap-3">
          <button onClick={onComplete} className="rounded-full px-3 py-2 text-xs font-medium text-text-tertiary transition-colors hover:bg-card-hover hover:text-text-secondary">
            {t('skip')}
          </button>
          <Button onClick={current === slides.length - 1 ? onComplete : () => goTo(current + 1)} size="lg" className="rounded-full px-5 shadow-card">
            {current === slides.length - 1 ? t('getStarted') : t('next')}
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
              <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Job role categories ──────────────────────────────────────────────────────

const JOB_CATEGORIES = [
  // Engineering
  'Software Engineer', 'Frontend Engineer', 'Backend Engineer', 'Full Stack Engineer',
  'DevOps Engineer', 'Platform Engineer', 'Site Reliability Engineer', 'Cloud Engineer',
  'Security Engineer', 'Data Engineer', 'ML Engineer', 'AI Engineer', 'Embedded Engineer',
  'QA Engineer', 'Mobile Developer (iOS)', 'Mobile Developer (Android)', 'Engineering Manager',
  'Staff Engineer', 'Principal Engineer', 'Solutions Architect', 'Technical Lead',
  // Product & Design
  'Product Manager', 'Senior Product Manager', 'Product Owner', 'Product Designer',
  'UX Designer', 'UI Designer', 'UX Researcher', 'Graphic Designer', 'Motion Designer',
  'Brand Designer', 'Design Manager',
  // Data & Analytics
  'Data Scientist', 'Data Analyst', 'Analytics Engineer', 'Business Intelligence Analyst',
  'Quantitative Analyst', 'Research Scientist',
  // Business & Strategy
  'Business Analyst', 'Strategy Consultant', 'Management Consultant', 'Program Manager',
  'Project Manager', 'Scrum Master', 'Chief of Staff',
  // Marketing
  'Marketing Manager', 'Content Marketer', 'SEO Specialist', 'Growth Manager',
  'Performance Marketing Manager', 'Brand Manager', 'Digital Marketing Manager',
  'Social Media Manager', 'Email Marketing Manager', 'Marketing Director',
  // Sales & BD
  'Account Executive', 'Sales Development Representative', 'Business Development Manager',
  'Account Manager', 'Sales Manager', 'Director of Sales', 'VP Sales', 'Revenue Operations',
  // Finance
  'Financial Analyst', 'Accountant', 'Finance Manager', 'FP&A Analyst',
  'Investment Analyst', 'Controller', 'CFO',
  // Operations
  'Operations Manager', 'Operations Analyst', 'Supply Chain Manager', 'Logistics Manager',
  // HR & People
  'HR Manager', 'Recruiter', 'Technical Recruiter', 'Talent Acquisition Manager',
  'People Operations Manager', 'HR Business Partner',
  // Customer Success
  'Customer Success Manager', 'Technical Account Manager', 'Customer Support Specialist',
  'Customer Experience Manager',
  // Leadership
  'VP Engineering', 'VP Product', 'Director of Engineering', 'Director of Product',
  'CTO', 'CPO', 'COO', 'CEO / Founder',
];

// ─── Role Selector (combobox + tags) ──────────────────────────────────────────

function RoleSelector({
  label,
  hint,
  roles,
  onChange,
}: {
  label: string;
  hint?: string;
  roles: string[];
  onChange: (roles: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  const filtered = query.trim()
    ? JOB_CATEGORIES.filter(
        (r) => r.toLowerCase().includes(query.toLowerCase()) && !roles.includes(r)
      ).slice(0, 8)
    : JOB_CATEGORIES.filter((r) => !roles.includes(r)).slice(0, 10);

  function addRole(role: string) {
    const trimmed = role.trim();
    if (trimmed && !roles.includes(trimmed)) onChange([...roles, trimmed]);
    setQuery('');
    setOpen(false);
  }

  function removeRole(role: string) {
    onChange(roles.filter((r) => r !== role));
  }

  function handleKey(e: React.KeyboardEvent) {
    if ((e.key === 'Enter' || e.key === ',') && query.trim()) {
      e.preventDefault();
      addRole(query);
    }
    if (e.key === 'Escape') setOpen(false);
  }

  // Close on outside click
  useEffect(() => {
    function handler(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div className="space-y-2" ref={containerRef}>
      <label className="text-sm font-semibold text-text-primary">{label}</label>
      {hint && <p className="text-xs leading-relaxed text-text-tertiary">{hint}</p>}

      {/* Selected roles */}
      {roles.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-2">
          {roles.map((role) => (
            <span key={role} className={chipClass}>
              {role}
              <button type="button" onClick={() => removeRole(role)} className="hover:text-primary/60 leading-none ml-0.5">×</button>
            </span>
          ))}
        </div>
      )}

      {/* Input + dropdown */}
      <div className="relative">
        <input
          className="w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
          placeholder="Search or type a role…"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKey}
        />
        {open && filtered.length > 0 && (
          <div className="absolute top-full z-50 mt-2 max-h-56 w-full overflow-y-auto rounded-2xl border border-border bg-surface/95 p-1.5 shadow-[0_18px_50px_rgba(15,23,42,0.14)] backdrop-blur">
            {filtered.map((role) => (
              <button
                key={role}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); addRole(role); }}
                className="w-full rounded-xl px-3 py-2 text-left text-sm text-text-secondary transition-colors hover:bg-card-hover hover:text-text-primary"
              >
                {role}
              </button>
            ))}
            {query.trim() && !JOB_CATEGORIES.some(r => r.toLowerCase() === query.toLowerCase()) && (
              <button
                type="button"
                onMouseDown={(e) => { e.preventDefault(); addRole(query); }}
                className="mt-1 w-full border-t border-border px-3 py-2 text-left text-sm font-medium text-primary transition-colors hover:bg-primary/5"
              >
                Add &ldquo;{query.trim()}&rdquo;
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Inline TagInput ──────────────────────────────────────────────────────────

function TagInput({
  label,
  hint,
  tags,
  onChange,
  placeholder,
  mode = 'generic',
}: {
  label: string;
  hint?: string;
  tags: string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
  mode?: 'generic' | 'location';
}) {
  const t = useTranslations('common');
  const [input, setInput] = useState('');
  const [open, setOpen] = useState(false);
  const suggestions = mode === 'location'
    ? getLocationSuggestions(input).filter((suggestion) => !tags.some((tag) => tag.toLowerCase() === suggestion.toLowerCase()))
    : [];

  function addTag(raw = input) {
    const normalized = mode === 'location' ? normalizeLocationText(raw) : raw.trim();
    if (normalized && !tags.some((tag) => tag.toLowerCase() === normalized.toLowerCase())) {
      onChange([...tags, normalized]);
    }
    setInput('');
    setOpen(false);
  }

  function removeTag(tag: string) {
    onChange(tags.filter((x) => x !== tag));
  }

  function handleKey(e: React.KeyboardEvent) {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(); }
    if (e.key === 'Backspace' && !input && tags.length > 0) onChange(tags.slice(0, -1));
    if (e.key === 'Escape') setOpen(false);
  }

  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if ((e.target as HTMLElement | null)?.closest('[data-tag-input-root]') == null) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  return (
    <div className="space-y-2" data-tag-input-root>
      <label className="text-sm font-semibold text-text-primary">{label}</label>
      {hint && <p className="text-xs leading-relaxed text-text-tertiary">{hint}</p>}
      <div className="flex min-h-[48px] flex-wrap gap-2 rounded-xl border border-card-border/80 bg-surface/80 p-2.5 shadow-sm transition-all focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10">
        {tags.map((tag) => (
          <span
            key={tag}
            className={chipClass}
          >
            {tag}
            <button type="button" onClick={() => removeTag(tag)} className="hover:text-primary/60 leading-none ml-0.5">×</button>
          </span>
        ))}
        <input
          className="flex-1 min-w-[120px] bg-transparent py-0.5 text-sm text-text-primary outline-none placeholder:text-text-tertiary"
          value={input}
          onChange={(e) => { setInput(e.target.value); if (mode === 'location') setOpen(true); }}
          onFocus={() => { if (mode === 'location') setOpen(true); }}
          onKeyDown={handleKey}
          onBlur={() => { if (input.trim()) addTag(); }}
          placeholder={tags.length === 0 ? placeholder : t('addMore')}
        />
      </div>
      {mode === 'location' && open && suggestions.length > 0 && (
        <div className="relative">
          <div className="absolute top-0 z-50 mt-2 max-h-52 w-full overflow-y-auto rounded-2xl border border-border bg-surface/95 p-1.5 shadow-[0_18px_50px_rgba(15,23,42,0.14)] backdrop-blur">
            {suggestions.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); addTag(suggestion); }}
                className="w-full rounded-xl px-3 py-2 text-left text-sm text-text-secondary transition-colors hover:bg-card-hover hover:text-text-primary"
              >
                {suggestion}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Step indicator ────────────────────────────────────────────────────────────

function Steps({ current }: { current: number }) {
 const t = useTranslations('onboarding.steps');
 const labels = [t('profile'), t('preferences'), t('inbox'), t('firstScan')];
  return (
    <div className="mb-10 flex w-full flex-col items-center gap-3 sm:flex-row sm:gap-4">
      {labels.map((label, i) => {
        const num = i + 1;
        const done = num < current;
        const active = num === current;
        return (
          <React.Fragment key={num}>
            <div className={`flex flex-col items-center sm:items-start transition-all duration-300 ${active ? 'scale-105' : done ? 'opacity-90' : 'opacity-50 grayscale'}`}>
              <div className="flex items-center gap-2.5">
                <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all shadow-sm ${
                  done ? 'bg-success text-white' : active ? 'bg-primary text-primary-foreground shadow-primary/30 ring-4 ring-primary/10' : 'bg-surface text-text-tertiary border border-border'
                }`}>
                  {done ? (
                    <svg className="w-3.5 h-3.5" viewBox="0 0 12 12" fill="none">
                      <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  ) : num}
                </div>
                <div className="hidden sm:block">
                  <div className={`mb-0.5 text-xs font-bold uppercase tracking-wider ${done ? 'text-success' : active ? 'text-primary' : 'text-text-tertiary'}`}>{t('stepNumber', { num })}</div>
                  <span className={`text-sm font-semibold ${active ? 'text-text-primary' : 'text-text-secondary'}`}>{label}</span>
                </div>
              </div>
            </div>
            {i < labels.length - 1 && (
              <div className="flex-1 hidden sm:flex px-2">
                <div className={`h-1 w-full rounded-full transition-colors duration-500 ${done ? 'bg-success' : 'bg-border'}`} />
              </div>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

// ─── Step 1: Profile ──────────────────────────────────────────────────────────

function Step1({
  profile,
  onNext,
  onBack,
  uploadConfidence,
  uploadMessage,
  uploadFields,
}: {
  profile: UserProfile;
  onNext: (data: Partial<UserProfile>) => void;
  onBack: () => void;
  uploadConfidence?: 'high' | 'low' | 'failed' | null;
  uploadMessage?: string;
  uploadFields?: { imported: string[]; missing: string[] } | null;
}) {
  const t = useTranslations('onboarding.step1');
  const tUpload = useTranslations('onboarding.upload');
  const tProfile = useTranslations('profile');
  const [fullName, setFullName] = useState(
    !profile.full_name || profile.full_name === 'JobsMgr Admin' ? '' : profile.full_name
  );
  const [location, setLocation] = useState(profile.location ?? '');
  const [currentTitle, setCurrentTitle] = useState(profile.current_title ?? '');
  const [currentCompany, setCurrentCompany] = useState(profile.current_company ?? '');
  const [portfolioUrl, setPortfolioUrl] = useState(profile.portfolio_url ?? '');
  const [skills, setSkills] = useState<string[]>(profile.skills ?? []);
  const [expYears, setExpYears] = useState(profile.experience_years?.toString() ?? '');
  const [linkedinUrl, setLinkedinUrl] = useState(profile.linkedin_url ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [referralInput, setReferralInput] = useState('');

  const LINKEDIN_RE = /^https?:\/\/(www\.)?linkedin\.com\/in\/.+/i;

  async function handleNext() {
    if (!fullName.trim()) { setError(t('fullNameError')); return; }
    const trimmedUrl = linkedinUrl.trim();
    if (trimmedUrl && !LINKEDIN_RE.test(trimmedUrl)) { setError(t('linkedinUrlError')); return; }
    setSaving(true);
    setError('');
    try {
      const payload = {
        full_name: fullName.trim(),
      location: normalizeLocationText(location) || undefined,
      picture: profile.picture || undefined,
      current_title: currentTitle.trim() || undefined,
        current_company: currentCompany.trim() || undefined,
        portfolio_url: portfolioUrl.trim() || undefined,
        skills,
        experience_years: parseInt(expYears) || 0,
        linkedin_url: trimmedUrl || undefined,
        base_cv_markdown: profile.base_cv_markdown || undefined,
      };
      await updateProfile(payload);
      onNext(payload);
    } catch {
      setError(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={stepShellClass}>
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-text-primary">{t('title')}</h2>
        <p className="text-base text-text-secondary mt-1.5">{t('subtitle')}</p>
      </div>

      {uploadConfidence === 'low' && (
        <div className={`${sectionCardClass} border-warning/20 bg-warning/10`}>
          <p className="text-xs text-warning">{tUpload('confidenceLow')}</p>
        </div>
      )}
      {uploadConfidence === 'failed' && (
        <div className={`${sectionCardClass} border-danger/20 bg-danger/10`}>
          <p className="text-xs text-danger">
            {uploadMessage || "We couldn't import your LinkedIn profile. Please review and fill in manually below."}
          </p>
        </div>
      )}
      {uploadFields && uploadFields.imported.length > 0 && (
        <div className={`${sectionCardClass} space-y-3 border-primary/20 bg-primary/5`}>
          <div>
            <p className="text-sm font-medium text-text-primary">Imported profile summary</p>
            <p className="text-xs text-text-tertiary mt-1">
              We filled what was supported automatically. Please complete the missing fields below.
            </p>
            {uploadFields.missing.length > 0 && (
              <p className="text-xs text-warning mt-2">
                Import can misread profile text, so some fields may be incomplete or incorrect. Please review and update anything that looks wrong or missing.
              </p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="text-[11px] uppercase tracking-wide text-text-tertiary mb-1">Imported</p>
              <p className="text-sm text-text-secondary">{uploadFields.imported.join(', ')}</p>
            </div>
            {uploadFields.missing.length > 0 && (
              <div>
                <p className="text-[11px] uppercase tracking-wide text-text-tertiary mb-1">Still needed</p>
                <p className="text-sm text-text-secondary">{uploadFields.missing.join(', ')}</p>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <label className="text-sm font-semibold text-text-primary">{t('fullName')}</label>
        <input
          value={fullName}
          onChange={(e) => { setFullName(e.target.value); setError(''); }}
          placeholder={t('fullNamePlaceholder')}
          className="w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
        />
      </div>

      <TagInput
        label={t('skills')}
        hint={t('skillsHint')}
        tags={skills}
        onChange={setSkills}
        placeholder={t('skillsPlaceholder')}
      />

      <div className="space-y-2">
        <label className="text-sm font-semibold text-text-primary">{t('experience')}</label>
        <input
          type="number"
          min="0"
          max="50"
          value={expYears}
          onChange={(e) => setExpYears(e.target.value)}
          placeholder={t('experiencePlaceholder')}
          className="w-32 px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
        />
      </div>

      <div className="space-y-2">
        <label className="text-sm font-semibold text-text-primary">{t('linkedinUrl')}</label>
        <p className="text-xs text-text-tertiary">{t('linkedinUrlHint')}</p>
        <input
          type="url"
          value={linkedinUrl}
          onChange={(e) => setLinkedinUrl(e.target.value)}
          placeholder="https://linkedin.com/in/your-profile"
          className="w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <label className="text-sm font-semibold text-text-primary">{tProfile('locationGeneral')}</label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Bangkok, Thailand"
            className="w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
          />
        </div>
        <div className="space-y-2">
          <label className="text-sm font-semibold text-text-primary">Current title</label>
          <input
            type="text"
            value={currentTitle}
            onChange={(e) => setCurrentTitle(e.target.value)}
            placeholder="Senior Software Engineer"
            className="w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
          />
        </div>
        <div className="space-y-2">
          <label className="text-sm font-semibold text-text-primary">Current company</label>
          <input
            type="text"
            value={currentCompany}
            onChange={(e) => setCurrentCompany(e.target.value)}
            placeholder="Acme Corp"
            className="w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
          />
        </div>
        <div className="space-y-2">
          <label className="text-sm font-semibold text-text-primary">{tProfile('portfolioUrl')}</label>
          <input
            type="url"
            value={portfolioUrl}
            onChange={(e) => setPortfolioUrl(e.target.value)}
            placeholder="https://your-site.com"
            className="w-full px-3.5 py-2.5 rounded-lg bg-surface border border-border text-sm text-text-primary placeholder-text-tertiary focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-sm transition-all"
          />
        </div>
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      {/* Cross-device referral code fallback */}
      <details className="group">
        <summary className="text-xs text-text-tertiary cursor-pointer hover:text-text-secondary select-none list-none flex items-center gap-1">
          <svg className="w-3 h-3 transition-transform group-open:rotate-90" viewBox="0 0 12 12" fill="none">
            <path d="M4 2l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Have a referral code?
        </summary>
        <div className="mt-3 flex gap-2">
          <input
            type="text"
            placeholder="Enter code"
            value={referralInput}
            onChange={(e) => setReferralInput(e.target.value)}
            className="flex-1 rounded-lg border border-card-border px-2.5 py-2 text-xs text-text-primary shadow-sm outline-none transition-all placeholder:text-text-tertiary focus:border-primary focus:ring-2 focus:ring-primary/15"
          />
          <button
            type="button"
            onClick={() => {
              const code = referralInput.trim();
              if (code && typeof window !== 'undefined') {
                localStorage.setItem('referral_code', code);
                setReferralInput('');
              }
            }}
            className="rounded-lg bg-primary px-3 py-1.5 text-xs text-white transition-colors hover:bg-primary-hover"
          >
            Apply
          </button>
        </div>
      </details>

      <div className="flex items-center justify-between pt-2">
        <Button variant="ghost" onClick={onBack} size="md">
          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
            <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t('back')}
        </Button>
        <Button onClick={handleNext} loading={saving} size="lg">
          {t('continue')}
          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Button>
      </div>
    </div>
  );
}

// ─── Step 2: Preferences ──────────────────────────────────────────────────────

function Step2({
  profile,
  onNext,
  onBack,
}: {
  profile: UserProfile;
  onNext: (data: Partial<UserProfile>) => void;
  onBack: () => void;
}) {
  const t = useTranslations('onboarding.step2');
  const [roles, setRoles] = useState<string[]>(profile.target_roles ?? []);
  const [locations, setLocations] = useState<string[]>(
    (profile.target_locations ?? []).map((loc) => normalizeLocationText(loc))
  );
  const [salaryMin, setSalaryMin] = useState(profile.salary_min?.toString() ?? '');
  const [salaryMax, setSalaryMax] = useState(profile.salary_max?.toString() ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleNext() {
    setSaving(true);
    setError('');
    try {
      await updateProfile({
        target_roles: roles,
        target_locations: locations.map((loc) => normalizeLocationText(loc)),
        salary_min: salaryMin ? parseInt(salaryMin) : undefined,
        salary_max: salaryMax ? parseInt(salaryMax) : undefined,
      });
      onNext({
        target_roles: roles,
        target_locations: locations.map((loc) => normalizeLocationText(loc)),
      });
    } catch {
      setError(t('saveFailed'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={stepShellClass}>
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-text-primary">{t('title')}</h2>
        <p className="text-base text-text-secondary mt-1.5">{t('subtitle')}</p>
      </div>

      <div className={sectionCardClass}>
        <RoleSelector
          label={t('roles')}
          hint={t('rolesHint')}
          roles={roles}
          onChange={setRoles}
        />
      </div>

      <div className={sectionCardClass}>
        <TagInput
          label={t('locations')}
          hint={t('locationsHint')}
          tags={locations}
          onChange={setLocations}
          placeholder={t('locationsPlaceholder')}
          mode="location"
        />
      </div>

      <div className={`${sectionCardClass} space-y-3`}>
        <label className="text-sm font-semibold text-text-primary">{t('salary')}</label>
        <div className="flex items-center gap-3">
          <input
            type="number"
            value={salaryMin}
            onChange={(e) => setSalaryMin(e.target.value)}
            placeholder={t('salaryMin')}
            className="w-32 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-sm text-text-primary shadow-sm outline-none transition-all placeholder:text-text-tertiary focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
          <span className="text-sm text-text-tertiary">–</span>
          <input
            type="number"
            value={salaryMax}
            onChange={(e) => setSalaryMax(e.target.value)}
            placeholder={t('salaryMax')}
            className="w-32 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-sm text-text-primary shadow-sm outline-none transition-all placeholder:text-text-tertiary focus:border-primary focus:ring-2 focus:ring-primary/20"
          />
        </div>
        <p className="text-xs text-text-tertiary">{t('salaryHint')}</p>
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}

      <div className="flex items-center justify-between pt-2">
        <Button variant="ghost" onClick={onBack} size="md">
          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
            <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {t('back')}
        </Button>
        <Button onClick={handleNext} loading={saving} size="lg">
          {t('continue')}
          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Button>
      </div>
    </div>
  );
}

// ─── Step 3: First Scan ───────────────────────────────────────────────────────

type ScanStatus = 'idle' | 'running' | 'done' | 'error';

// Stable keys used to match triggerScan progress callbacks
type ScanStepKey = 'discover' | 'score' | 'enrich';

// Map from triggerScan label strings → stable keys
const LABEL_TO_KEY: Record<string, ScanStepKey> = {
  'Discovering jobs': 'discover',
  'Scoring matches': 'score',
  'Enriching companies': 'enrich',
};

interface ScanStep {
  key: ScanStepKey;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

function Step3({ onBack, onComplete }: { onBack: () => void; onComplete: () => void }) {
  const t = useTranslations('onboarding.step3');
  const [scanStatus, setScanStatus] = useState<ScanStatus>('idle');
  const [steps, setSteps] = useState<ScanStep[]>([
    { key: 'discover', status: 'pending' },
    { key: 'score', status: 'pending' },
    { key: 'enrich', status: 'pending' },
  ]);
  const [jobsFound, setJobsFound] = useState<number | null>(null);

  const stepLabel: Record<ScanStepKey, string> = {
    discover: t('discoverJobs'),
    score: t('scoreMatches'),
    enrich: t('enrichCompanies'),
  };

  function updateStep(label: string, status: ScanStep['status'], detail?: string) {
    const key = LABEL_TO_KEY[label];
    if (!key) return;
    setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, status, detail } : s)));
  }

  async function handleScan() {
    setScanStatus('running');
    setSteps((prev) => prev.map((s) => ({ ...s, status: 'pending' })));

    try {
      await triggerScan((label, status, detail) => {
        if (status === 'running') updateStep(label, 'running');
        if (status === 'done') {
          updateStep(label, 'done', detail);
          if (label === 'Discovering jobs' && detail) {
            try {
              const parsed = JSON.parse(detail) as { found?: number; jobs_found?: number; new?: number };
              if (typeof parsed.found === 'number') setJobsFound(parsed.found);
              else if (typeof parsed.jobs_found === 'number') setJobsFound(parsed.jobs_found);
              else if (typeof parsed.new === 'number') setJobsFound(parsed.new);
            } catch {}
          }
        }
        if (status === 'error') updateStep(label, 'error', detail);
      });
      setScanStatus('done');
    } catch {
      setScanStatus('error');
    }
  }

  const stepIcon = (s: ScanStep['status']) => {
    if (s === 'pending') return <div className="w-5 h-5 rounded-full border-2 border-card-border" />;
    if (s === 'running') return (
      <svg className="w-5 h-5 animate-spin text-primary" viewBox="0 0 24 24" fill="none">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
      </svg>
    );
    if (s === 'done') return (
      <div className="w-5 h-5 rounded-full bg-success flex items-center justify-center">
        <svg className="w-3 h-3 text-white" viewBox="0 0 12 12" fill="none">
          <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    );
    return (
      <div className="w-5 h-5 rounded-full bg-danger/20 flex items-center justify-center">
        <svg className="w-3 h-3 text-danger" viewBox="0 0 12 12" fill="none">
          <path d="M4 4l4 4M8 4l-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </div>
    );
  };

  return (
    <div className={stepShellClass}>
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-text-primary">{t('title')}</h2>
        <p className="text-base text-text-secondary mt-1.5">{t('subtitle')}</p>
      </div>

      <div className="space-y-3 py-2">
        {steps.map((step) => (
          <div key={step.key} className="flex items-center gap-3 rounded-xl border border-border/70 bg-surface/70 px-3 py-3 shadow-sm">
            {stepIcon(step.status)}
            <div className="min-w-0 flex-1">
              <span className={`text-sm font-medium ${step.status === 'pending' ? 'text-text-tertiary' : 'text-text-primary'}`}>
                {stepLabel[step.key]}
              </span>
            </div>
            {step.status === 'done' && (
              <span className="text-xs text-success font-medium">{t('done')}</span>
            )}
            {step.status === 'error' && (
              <span className="text-xs text-danger font-medium">{t('failed')}</span>
            )}
          </div>
        ))}
      </div>

      {scanStatus === 'done' && (
        <div className="rounded-xl border border-success/20 bg-success/10 p-4 text-center">
          <p className="text-base font-semibold text-success">
            {jobsFound === 0
              ? 'No matching jobs were found.'
              : jobsFound != null
                ? t('jobsFound', { count: jobsFound })
                : t('scanComplete')}
          </p>
          <p className="text-sm text-text-secondary mt-1">{t('headsUp')}</p>
        </div>
      )}

      {scanStatus === 'error' && (
        <p className="text-sm text-danger">{t('scanError')}</p>
      )}

      <div className="flex items-center justify-between pt-2">
        {scanStatus === 'idle' && (
          <Button variant="ghost" onClick={onBack} size="md">
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
              <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {t('back')}
          </Button>
        )}
        {scanStatus !== 'done' && (
          <Button
            onClick={handleScan}
            loading={scanStatus === 'running'}
            disabled={scanStatus === 'running'}
            size="lg"
            className={scanStatus === 'idle' ? 'ml-auto' : undefined}
          >
            {scanStatus === 'error' ? t('retryScan') : t('startScan')}
            {scanStatus === 'idle' && (
              <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
                <path d="M13.5 2.5A6.5 6.5 0 112.5 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                <path d="M1 2l1.5 1.5L4 2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </Button>
        )}
        {(scanStatus === 'done' || scanStatus === 'error') && (
          <Button onClick={onComplete} size="lg" variant={scanStatus === 'done' ? 'primary' : 'secondary'}>
            {scanStatus === 'done' ? t('viewMatches') : t('goToDashboard')}
            <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
              <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </Button>
        )}
      </div>
    </div>
  );
}

function InboxForwardingStep({
  profile,
  onBack,
  onNext,
}: {
  profile: UserProfile;
  onBack: () => void;
  onNext: () => void;
}) {
  const forwardingAddress = profile.inbound_parse_token
    ? `parse+${profile.inbound_parse_token}@inbound.jobsmgr.pro`
    : '';
  const [copied, setCopied] = useState(false);
  const [autoSyncActive, setAutoSyncActive] = useState(false);

  async function copyAddress() {
    if (!forwardingAddress || typeof navigator === 'undefined') return;
    await navigator.clipboard?.writeText(forwardingAddress);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  function activateAutoSync() {
    setAutoSyncActive(true);
  }

  return (
    <div className={`${stepShellClass} space-y-8`}>
      {/* Premium Header */}
      <div className="flex flex-col gap-3">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/[0.08] shadow-[0_0_20px_rgba(139,92,246,0.15)]">
          <svg className="h-6 w-6 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div>
          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight bg-gradient-to-r from-text-primary via-text-primary/90 to-primary bg-clip-text text-transparent">
            Connect LinkedIn inbox signals
          </h2>
          <p className="mt-2 text-base text-text-secondary leading-relaxed">
            Activate zero-touch automated message syncing. Our browser extension operates silently in the background, instantly detecting recruiter messages and syncing them directly to your JobsMgr pipeline without any manual forwarding.
          </p>
        </div>
      </div>

      {/* Primary Action Card: 1-Click Automated Background Sync */}
      <div className="relative overflow-hidden rounded-2xl border border-primary/30 bg-gradient-to-br from-surface/90 via-surface/60 to-primary/[0.08] p-6 backdrop-blur-md shadow-[0_8px_32px_rgba(139,92,246,0.18)]">
        <div className="pointer-events-none absolute inset-0 opacity-40" style={DOT_GRID} />
        <div className="relative z-10 flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <span className={`flex h-2.5 w-2.5 rounded-full ${autoSyncActive ? 'bg-success animate-pulse' : 'bg-primary animate-pulse'}`} />
              <p className="text-xs font-bold uppercase tracking-wider text-text-tertiary">
                {autoSyncActive ? 'Background Auto-Sync Enabled' : 'Browser Extension Integration'}
              </p>
            </div>
            <h3 className="text-lg font-bold text-text-primary">
              {autoSyncActive ? 'Automated LinkedIn Sync Active ⚡' : 'One-Click Automated Sync'}
            </h3>
            <p className="text-sm text-text-secondary max-w-md leading-relaxed">
              {autoSyncActive
                ? 'Your extension is now actively monitoring LinkedIn messages and automatically forwarding them to your unique parse address in real time.'
                : 'Instantly connect the extension to your secure parse token. No manual copying, sharing, or email rules required.'}
            </p>
          </div>
          <Button
            type="button"
            size="lg"
            variant={autoSyncActive ? 'secondary' : 'primary'}
            onClick={activateAutoSync}
            disabled={autoSyncActive}
            className="shrink-0 font-semibold shadow-lg shadow-primary/20"
          >
            {autoSyncActive ? (
              <>
                <svg className="w-5 h-5 text-success" viewBox="0 0 16 16" fill="none">
                  <path d="M12 4l-6 6-2-2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Auto-Sync Active
              </>
            ) : (
              <>
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Enable Auto-Sync
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Elegant Interactive Accordion */}
      <details className="group overflow-hidden rounded-2xl border border-border/70 bg-surface/40 backdrop-blur-sm transition-all hover:border-primary/40 hover:bg-surface/60 shadow-sm">
        <summary className="text-sm font-semibold text-text-primary cursor-pointer hover:text-primary select-none list-none flex items-center justify-between p-5">
          <span className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 border border-primary/20">
              <svg className="w-4 h-4 text-primary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 16v-4M12 8h.01" strokeLinecap="round" />
              </svg>
            </div>
            How it works (Click to expand)
          </span>
          <svg className="w-5 h-5 text-text-tertiary transition-transform duration-300 group-open:rotate-180" viewBox="0 0 16 16" fill="none">
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="px-5 pb-5 pt-2 border-t border-border/50 bg-background/30">
          <JourneyFlow
            compact
            currentStep={2}
            title="What happens after forwarding?"
            subtitle="This is the path from inbox email to a reviewed stage suggestion."
          />
        </div>
      </details>

      {/* Manual Override / Troubleshooting Fallbacks */}
      <details className="group overflow-hidden rounded-2xl border border-border/60 bg-surface/30 backdrop-blur-sm transition-all hover:border-border/80 shadow-sm">
        <summary className="text-sm font-semibold text-text-secondary cursor-pointer hover:text-text-primary select-none list-none flex items-center justify-between p-5">
          <span className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface/80 border border-border">
              <svg className="w-4 h-4 text-text-tertiary" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            Manual Override & Fallback Options (Click if extension is disabled)
          </span>
          <svg className="w-5 h-5 text-text-tertiary transition-transform duration-300 group-open:rotate-180" viewBox="0 0 16 16" fill="none">
            <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="p-5 border-t border-border/50 bg-background/30 space-y-6">
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-text-tertiary">Your Unique Forwarding Address</p>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 break-all rounded-xl border border-border/80 bg-background px-4 py-3 text-sm font-semibold text-primary shadow-inner font-mono">
                {forwardingAddress || 'Forwarding address unavailable'}
              </code>
              <Button type="button" size="md" variant="secondary" onClick={copyAddress} disabled={!forwardingAddress}>
                {copied ? 'Copied' : 'Copy Address'}
              </Button>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <h4 className="text-base font-bold tracking-tight text-text-primary">Manual share instructions</h4>
              <p className="text-sm text-text-secondary">If you prefer not to use the automated extension, you can manually share messages.</p>
            </div>
            <div className="grid gap-4">
              {[
                {
                  step: '1',
                  title: '1. Open your LinkedIn messages',
                  body: 'Go to your LinkedIn inbox and open the message or conversation you want JobsMgr to analyze.',
                  href: 'https://www.linkedin.com/messaging/',
                  action: 'Open LinkedIn messages',
                },
                {
                  step: '2',
                  title: '2. Click Share on the message',
                  body: 'Click the Share button on the LinkedIn message and choose to share via email (or copy/paste into your email client).',
                  href: 'https://mail.google.com/mail/u/0/#inbox?compose=new',
                  action: 'Open Email Client',
                },
                {
                  step: '3',
                  title: '3. Send to your JobsMgr address',
                  body: 'Paste your unique forwarding address above as the recipient and send. Check the Review Queue below to verify it appears.',
                  href: '/pipeline',
                  action: 'Open Pipeline',
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-border/70 bg-surface/40 p-4 backdrop-blur-sm"
                >
                  <div className="flex items-start gap-4">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 border border-primary/20 text-sm font-bold text-primary shadow-sm">
                      {item.step}
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-text-primary">{item.title}</p>
                      <p className="mt-0.5 text-xs text-text-secondary leading-normal">{item.body}</p>
                    </div>
                  </div>
                  <a
                    href={item.href}
                    target={item.href.startsWith('http') ? '_blank' : undefined}
                    rel={item.href.startsWith('http') ? 'noreferrer' : undefined}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-border bg-background px-3.5 py-2 text-xs font-semibold text-text-primary transition-all duration-200 hover:border-primary/50 hover:bg-primary/10 hover:text-primary shadow-sm"
                  >
                    {item.action}
                  </a>
                </div>
              ))}
            </div>
          </div>
        </div>
      </details>

      {/* Review Queue Section */}
      <div className="space-y-4 pt-2">
        <div>
          <h3 className="text-lg font-bold tracking-tight text-text-primary">JobsMgr Review Queue</h3>
          <p className="text-sm text-text-secondary">
            Forwarded inbox emails become review items here. Approve or dismiss them before anything mutates your pipeline.
          </p>
        </div>
        <HermesReviewPanel />
      </div>

      {/* Important Disclaimer */}
      <div className="flex items-center gap-4 rounded-2xl border border-warning/30 bg-warning/[0.08] px-5 py-4 text-sm text-warning/90 backdrop-blur-sm shadow-sm">
        <svg className="h-6 w-6 shrink-0 text-warning" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.33 16c-.77 1.333.192 3 1.732 3z" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className="leading-relaxed">
          JobsMgr cannot change LinkedIn, Gmail, or Outlook settings from LinkedIn sign-in alone. This step gives you the address and shortcuts; the forwarding rule stays under your control.
        </p>
      </div>

      {/* Navigation Buttons */}
      <div className="flex items-center justify-between pt-4 border-t border-border/40">
        <Button variant="ghost" onClick={onBack} size="md" className="gap-2">
          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
            <path d="M10 4L6 8l4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Back
        </Button>
        <Button onClick={onNext} size="lg" className="gap-2 shadow-lg shadow-primary/20">
          Continue
          <svg className="w-4 h-4" viewBox="0 0 16 16" fill="none">
            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Button>
      </div>
    </div>
  );
}

// ─── Main OnboardingFlow ──────────────────────────────────────────────────────

type OnboardingStep = 'intro' | 'qualify' | 'upload' | 'profile' | 'preferences' | 'inbox' | 'scan';

const magicUploadEnabled = process.env.NEXT_PUBLIC_ENABLE_MAGIC_UPLOAD === 'true';

export function OnboardingFlow({
  profile,
  onComplete,
}: {
  profile: UserProfile;
  onComplete: () => void;
}) {
  const t = useTranslations('onboarding');
  const [step, setStep] = useState<OnboardingStep>('intro');
  const [updatedProfile, setUpdatedProfile] = useState<UserProfile>(profile);
  const [uploadConfidence, setUploadConfidence] = useState<'high' | 'low' | 'failed' | null>(null);
  const [uploadMessage, setUploadMessage] = useState('');
  const [uploadFields, setUploadFields] = useState<{ imported: string[]; missing: string[] } | null>(null);

  useEffect(() => {
    setUpdatedProfile(profile);
  }, [profile]);

  useEffect(() => {
    if (step !== 'inbox') return;
    let active = true;

    const refreshProfile = async () => {
      try {
        const next = await getProfile();
        if (active) {
          setUpdatedProfile(next);
        }
      } catch {
        // Ignore transient refresh failures; the UI keeps the last known state.
      }
    };

    refreshProfile();
    const timer = window.setInterval(refreshProfile, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [step]);

  function handleUploadComplete(data: Partial<UserProfile> & { _uploadConfidence?: string }) {
    const { _uploadConfidence, _uploadMessage, _uploadFields, _uploadSource, ...profileData } = data as Partial<UserProfile> & {
      _uploadConfidence?: string;
      _uploadMessage?: string;
      _uploadFields?: { imported: string[]; missing: string[] };
      _uploadSource?: 'file' | 'linkedin';
    };
    if (_uploadConfidence === 'failed') {
      setUploadConfidence('failed');
      setUploadMessage(_uploadMessage || '');
      setUploadFields(null);
      setStep('profile');
      return;
    }
    setUpdatedProfile((p) => mergeImportedProfile(p, profileData, _uploadSource));
    if (_uploadConfidence === 'low') setUploadConfidence('low');
    else setUploadConfidence(null);
    setUploadMessage('');
    setUploadFields(_uploadFields ?? null);
    setStep('profile');
  }

  function handleStep1(data: Partial<UserProfile>) {
    setUpdatedProfile((p) => ({ ...p, ...data }));
    setStep('preferences');
  }

function handleStep2(data: Partial<UserProfile>) {
setUpdatedProfile((p) => ({ ...p, ...data }));
setStep('inbox');
}

  return (
    <div className="relative mx-auto max-w-2xl animate-fade-in py-12">
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[120%] h-[120%] max-w-4xl bg-primary/5 blur-3xl rounded-full pointer-events-none" />
      <div className="relative z-10">
        <div className="mb-8 text-center">
        <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-primary-muted border border-primary/20 mb-4">
          <svg className="w-7 h-7 text-primary" viewBox="0 0 24 24" fill="none">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
          <h1 className="text-2xl font-bold text-text-primary">{t('title')}</h1>
          <p className="mt-1.5 text-sm text-text-secondary">{t('subtitle')}</p>
        </div>

      <Card padding="lg" className="overflow-hidden border-card-border/80 bg-card/90 shadow-[0_24px_70px_rgba(15,23,42,0.12)]">
        {/* "Getting started" pill — shown only on upload step */}
        <AnimatePresence>
          {step === 'upload' && (
            <motion.div
              layoutId="onboarding-step-indicator"
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="mb-6 inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary-muted px-3 py-1 text-xs font-medium text-primary"
            >
              <svg className="w-3 h-3" viewBox="0 0 12 12" fill="currentColor">
                <path d="M6 1l1.2 3.6L11 6 7.2 7.4 6 11 4.8 7.4 1 6l3.8-1.4z" />
              </svg>
              {t('quickSetup')}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Numbered step indicator for profile/preferences/scan */}
        <AnimatePresence>
          {(['profile', 'preferences', 'inbox', 'scan'] as OnboardingStep[]).includes(step) && (
            <motion.div
              layoutId="onboarding-step-indicator"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            >
              <Steps current={step === 'profile' ? 1 : step === 'preferences' ? 2 : step === 'inbox' ? 3 : 4} />
            </motion.div>
          )}
        </AnimatePresence>

        <div className="relative min-h-[400px]">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="w-full"
            >
              {step === 'intro' && <IntroSlides onComplete={() => setStep('qualify')} />}
              {step === 'qualify' && (
                <QualificationStep
                  onNext={(vals) => {
                    updateProfile(vals).catch(() => {});
                    apiFetch('/waitlist/claim', { method: 'POST' }).catch(() => {});
                    setStep(magicUploadEnabled ? 'upload' : 'profile');
                  }}
                />
              )}
              {step === 'upload' && magicUploadEnabled && <UploadStep onComplete={handleUploadComplete} onBack={() => setStep('intro')} />}
              {step === 'profile' && <Step1 profile={updatedProfile} onNext={handleStep1} onBack={() => setStep(magicUploadEnabled ? 'upload' : 'intro')} uploadConfidence={uploadConfidence} uploadMessage={uploadMessage} uploadFields={uploadFields} />}
              {step === 'preferences' && <Step2 profile={updatedProfile} onNext={handleStep2} onBack={() => setStep('profile')} />}
              {step === 'inbox' && (
                <InboxSyncStep
                  profile={updatedProfile}
                  onBack={() => setStep('preferences')}
                  onNext={() => setStep('scan')}
                  onProfileUpdated={setUpdatedProfile}
                />
              )}
              {step === 'scan' && <Step3 onBack={() => setStep('inbox')} onComplete={async () => {
                await updateProfile({ onboarding_completed: true }).catch(() => {});
                try {
                  const storedCode = typeof window !== 'undefined' ? localStorage.getItem('referral_code') : null;
                  if (storedCode) {
                    const { claimReferral } = await import('@/lib/api');
                    await claimReferral(storedCode);
                    localStorage.removeItem('referral_code');
                  }
                } catch {}
                onComplete();
              }} />}
            </motion.div>
          </AnimatePresence>
        </div>
      </Card>

      <p className="text-center text-xs text-text-tertiary mt-4">
        {t('editLater')}{' '}
        <Link href="/profile" className="text-primary hover:underline">{t('yourProfile')}</Link>.
      </p>
      </div>
    </div>
  );
}
