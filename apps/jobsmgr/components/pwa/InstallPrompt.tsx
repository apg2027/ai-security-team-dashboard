'use client';

import { usePwaInstall } from '@/hooks/usePwaInstall';

export function InstallPrompt() {
  const { platform, canInstall, isStandalone, triggerInstall, dismiss, isDismissed } =
    usePwaInstall();

  // Don't render if already installed, dismissed, or on desktop
  if (isStandalone || isDismissed || platform === 'desktop') return null;

  // Android: native install banner
  if (canInstall) {
    return (
      <div className="fixed bottom-20 left-4 right-4 z-50 bg-card border border-card-border rounded-xl p-4 shadow-card-hover flex items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-medium text-text-primary">Install Job Scout</p>
          <p className="text-xs text-text-secondary mt-0.5">Add to your home screen for the best experience</p>
        </div>
        <button
          onClick={triggerInstall}
          className="bg-primary text-primary-foreground text-sm font-medium px-3 py-1.5 rounded-lg shrink-0"
        >
          Install
        </button>
        <button
          onClick={dismiss}
          className="text-text-tertiary text-sm px-2 py-1.5 shrink-0"
          aria-label="Dismiss"
        >
          ×
        </button>
      </div>
    );
  }

  // iOS Safari: manual A2HS instructions
  if (platform === 'ios') {
    return (
      <div className="fixed bottom-20 left-4 right-4 z-50 bg-card border border-card-border rounded-xl p-4 shadow-card-hover">
        <div className="flex items-start justify-between mb-2">
          <p className="text-sm font-medium text-text-primary">Install Job Scout</p>
          <button
            onClick={dismiss}
            className="text-text-tertiary text-sm ml-2 shrink-0"
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
        <p className="text-xs text-text-secondary mb-3">
          Add to your home screen to enable push notifications and get the full app experience.
        </p>
        <ol className="text-xs text-text-secondary space-y-1.5">
          <li className="flex items-center gap-2">
            <span className="text-primary font-bold">1</span>
            Tap the <strong>Share</strong> button (
            <span className="inline-block align-middle" aria-label="share icon">⬆</span>
            ) in Safari
          </li>
          <li className="flex items-center gap-2">
            <span className="text-primary font-bold">2</span>
            Scroll down and tap <strong>&quot;Add to Home Screen&quot;</strong>
          </li>
          <li className="flex items-center gap-2">
            <span className="text-primary font-bold">3</span>
            Tap <strong>Add</strong> to confirm
          </li>
        </ol>
      </div>
    );
  }

  return null;
}
