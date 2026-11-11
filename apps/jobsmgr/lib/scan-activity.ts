'use client';

export const SCAN_ACTIVITY_KEY = 'ljs_scan_activity';
export const SCAN_ACTIVITY_TTL_MS = 20 * 60 * 1000;

export interface ScanActivity {
  status: 'running' | 'done' | 'error';
  startedAt: number;
  updatedAt: number;
}

function readRawScanActivity(): ScanActivity | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = window.localStorage.getItem(SCAN_ACTIVITY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScanActivity>;
    if (
      parsed &&
      (parsed.status === 'running' || parsed.status === 'done' || parsed.status === 'error') &&
      typeof parsed.startedAt === 'number' &&
      typeof parsed.updatedAt === 'number'
    ) {
      return {
        status: parsed.status,
        startedAt: parsed.startedAt,
        updatedAt: parsed.updatedAt,
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function readScanActivity(): ScanActivity | null {
  const activity = readRawScanActivity();
  if (!activity) return null;
  if (Date.now() - activity.updatedAt > SCAN_ACTIVITY_TTL_MS) return null;
  return activity;
}

export function setScanActivity(status: ScanActivity['status']): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  const current = readRawScanActivity();
  const activity: ScanActivity = {
    status,
    startedAt: current?.startedAt ?? now,
    updatedAt: now,
  };
  window.localStorage.setItem(SCAN_ACTIVITY_KEY, JSON.stringify(activity));
}

export function clearScanActivity(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(SCAN_ACTIVITY_KEY);
}
