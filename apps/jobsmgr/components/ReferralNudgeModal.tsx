'use client';
import { useState } from 'react';
import { useModalA11y } from '@/hooks/useModalA11y';

interface Props {
  referralUrl: string;
  onClose: () => void;
}

export function ReferralNudgeModal({ referralUrl, onClose }: Props) {
  const dialogRef = useModalA11y(onClose);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(referralUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <div
        ref={dialogRef}
        className="bg-card border border-white/10 rounded-xl p-6 max-w-sm w-full shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Share JobsMgr"
        tabIndex={-1}
      >
        <div className="text-2xl mb-3">🎯</div>
        <h2 className="text-base font-semibold text-text-primary mb-1">
          Your first matches are in!
        </h2>
        <p className="text-sm text-text-secondary mb-4">
          Know someone job hunting? Share JobsMgr — they get 20% off and you earn $15 credit.
        </p>

        <div
          className="flex items-center gap-2 p-2 rounded-lg bg-background border border-white/10 mb-4 cursor-pointer"
          onClick={handleCopy}
        >
          <span className="text-xs text-text-tertiary truncate flex-1">{referralUrl}</span>
          <span className="text-xs text-primary font-medium shrink-0">
            {copied ? 'Copied!' : 'Copy'}
          </span>
        </div>

        <div className="flex gap-2">
          <button
            onClick={handleCopy}
            className="flex-1 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-sm font-medium transition-colors"
          >
            {copied ? 'Copied!' : 'Share JobsMgr'}
          </button>
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-lg border border-white/10 text-text-secondary hover:text-text-primary text-sm transition-colors"
          >
            Maybe later
          </button>
        </div>
      </div>
    </div>
  );
}
