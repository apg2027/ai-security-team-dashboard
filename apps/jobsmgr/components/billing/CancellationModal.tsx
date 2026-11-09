"use client";
import { useState } from "react";
import { useModalA11y } from '@/hooks/useModalA11y';
function AlertTriangleIcon() {
  return (
    <svg className="text-yellow-400 mt-0.5 shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>
    </svg>
  );
}

interface CancellationModalProps {
  onPause: () => void;
  onCancel: () => void;
  onClose: () => void;
}

export function CancellationModal({ onPause, onCancel, onClose }: CancellationModalProps) {
  const dialogRef = useModalA11y(onClose);
  const [step, setStep] = useState<"pause_offer" | "confirm_cancel">("pause_offer");

  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
      <div
        ref={dialogRef}
        className="bg-gray-900 border border-white/10 rounded-2xl p-8 max-w-md w-full space-y-6"
        role="dialog"
        aria-modal="true"
        aria-label="Cancel subscription"
        tabIndex={-1}
      >
        {step === "pause_offer" ? (
          <>
            <div className="flex items-start gap-3">
              <AlertTriangleIcon />
              <div>
                <h3 className="text-white font-semibold text-lg">Before you go…</h3>
                <p className="text-white/60 text-sm mt-1">
                  Got interviews lined up? Pause your account for just{" "}
                  <span className="text-purple-400 font-medium">$4.99/mo</span>. Your Kanban
                  board and saved jobs stay intact — resume anytime with one click.
                </p>
              </div>
            </div>
            <div className="space-y-3">
              <button onClick={onPause} className="w-full py-3 bg-purple-600 hover:bg-purple-500 text-white rounded-xl font-semibold text-sm transition">
                Pause for $4.99/mo
              </button>
              <button onClick={() => setStep("confirm_cancel")} className="w-full py-3 bg-white/5 hover:bg-white/10 text-white/60 rounded-xl text-sm transition">
                Cancel anyway
              </button>
            </div>
          </>
        ) : (
          <>
            <h3 className="text-white font-semibold text-lg">Are you sure?</h3>
            <p className="text-white/60 text-sm">
              Your Kanban board and all saved jobs will be deleted in 30 days. This cannot be undone.
            </p>
            <div className="space-y-3">
              <button onClick={onCancel} className="w-full py-3 bg-red-600 hover:bg-red-500 text-white rounded-xl font-semibold text-sm transition">
                Yes, cancel my subscription
              </button>
              <button onClick={onClose} className="w-full py-3 bg-white/5 hover:bg-white/10 text-white/60 rounded-xl text-sm transition">
                Keep my subscription
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
