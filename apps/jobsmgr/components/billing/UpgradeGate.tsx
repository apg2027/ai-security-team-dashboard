"use client";

import { useRouter } from "next/navigation";

function LockIcon() {
  return (
    <svg className="mx-auto text-purple-400" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
    </svg>
  );
}

interface UpgradeGateProps {
  children: React.ReactNode;
  isLocked: boolean;
  isLoading?: boolean;
  featureName?: string;
}

export function UpgradeGate({ children, isLocked, isLoading = false, featureName = "this feature" }: UpgradeGateProps) {
  const router = useRouter();

  if (isLoading) {
    return <div className="pointer-events-none select-none opacity-60">{children}</div>;
  }

  if (!isLocked) return <>{children}</>;

  return (
    <div className="relative">
      <div className="pointer-events-none select-none blur-sm opacity-40">{children}</div>
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-gray-950/60 rounded-xl">
        <div className="bg-gray-900 border border-white/10 rounded-xl p-5 text-center max-w-xs space-y-3 shadow-xl">
          <LockIcon />
          <p className="text-white font-semibold text-sm">Upgrade to unlock {featureName}</p>
          <button
            onClick={() => router.push("/pricing")}
            className="w-full py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-sm font-semibold transition"
          >
            View plans
          </button>
        </div>
      </div>
    </div>
  );
}
