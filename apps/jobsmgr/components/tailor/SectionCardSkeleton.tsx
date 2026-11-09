export function SectionCardSkeleton() {
  return (
    <div
      className="bg-surface border border-border rounded-xl p-5 animate-pulse"
      aria-hidden="true"
      role="presentation"
    >
      {/* Header row */}
      <div className="flex items-center justify-between mb-4">
        <div className="h-5 w-36 bg-surface-alt rounded" />
        <div className="flex gap-2">
          <div className="h-4 w-20 bg-surface-alt rounded" />
          <div className="h-6 w-20 bg-surface-alt rounded-md" />
        </div>
      </div>

      {/* Body lines */}
      <div className="space-y-2.5">
        <div className="h-3 w-full bg-surface-alt rounded" />
        <div className="h-3 w-11/12 bg-surface-alt rounded" />
        <div className="h-3 w-4/5 bg-surface-alt rounded" />
        <div className="h-3 w-full bg-surface-alt rounded" />
        <div className="h-3 w-3/4 bg-surface-alt rounded" />
      </div>

      {/* Keyword chips */}
      <div className="mt-3 flex gap-1.5">
        <div className="h-5 w-16 bg-surface-alt rounded" />
        <div className="h-5 w-20 bg-surface-alt rounded" />
        <div className="h-5 w-12 bg-surface-alt rounded" />
      </div>

      {/* Action buttons */}
      <div className="mt-4 flex gap-2">
        <div className="h-8 w-20 bg-surface-alt rounded-lg" />
        <div className="h-8 w-14 bg-surface-alt rounded-lg" />
        <div className="h-8 w-16 bg-surface-alt rounded-lg" />
      </div>
    </div>
  );
}
