interface CreditMeterProps {
  used: number;
  limit: number;
  boost: number;
  /** Optional: when provided, a Boost Pack upsell appears once usage crosses the threshold. */
  onBuyBoost?: () => void;
  /** Usage fraction (0–1) that triggers the boost upsell. Defaults to 0.8. */
  upsellThreshold?: number;
}

export function CreditMeter({ used, limit, boost, onBuyBoost, upsellThreshold = 0.8 }: CreditMeterProps) {
  const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 100;
  const remaining = limit - used + boost;
  const showUpsell = !!onBuyBoost && limit > 0 && used / limit >= upsellThreshold && boost <= 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-sm">
        <span className="text-text-secondary">AI credits this cycle</span>
        <span className="font-medium text-text-primary">{remaining} remaining</span>
      </div>

      <div className="h-2 overflow-hidden rounded-full bg-surface-raised">
        <div
          className={`h-full rounded-full transition-all ${pct > 80 ? 'bg-danger' : 'bg-primary'}`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex items-center justify-between text-xs text-text-tertiary">
        <span>{used} used</span>
        <span>
          {limit} limit{boost > 0 ? ` + ${boost} boost` : ''}
        </span>
      </div>

      {showUpsell ? (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border border-primary/20 bg-primary-muted px-3 py-2">
          <p className="text-xs text-text-secondary">
            {remaining <= 0 ? "You're out of credits." : `Only ${remaining} credit${remaining === 1 ? '' : 's'} left.`} Top up instantly.
          </p>
          <button
            type="button"
            onClick={onBuyBoost}
            className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-hover"
          >
            +50 $10
          </button>
        </div>
      ) : null}
    </div>
  );
}
