'use client';

import { Card } from '@/components/ui/Card';
import { usePushSubscription } from '@/hooks/usePushSubscription';

export function NotificationsCard() {
  const { isSupported, isSubscribed, isLoading, subscribe, unsubscribe } = usePushSubscription();

  // Don't render if browser doesn't support push
  if (!isSupported) return null;

  return (
    <Card>
      {/* Title row */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-semibold text-text-primary">Push Notifications</h3>
          <p className="text-sm text-text-secondary mt-0.5">
            {isSubscribed
              ? "You'll receive alerts when high-scoring jobs are found."
              : 'Get notified when high-scoring jobs match your profile.'}
          </p>
        </div>
        {/* Toggle button */}
        <button
          onClick={isSubscribed ? unsubscribe : subscribe}
          disabled={isLoading}
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${
            isSubscribed ? 'bg-primary' : 'bg-surface-3'
          }`}
          role="switch"
          aria-checked={isSubscribed}
          aria-label="Toggle push notifications"
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
              isSubscribed ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>
      {isLoading && (
        <p className="text-xs text-text-tertiary mt-2">
          {isSubscribed ? 'Disabling...' : 'Enabling...'}
        </p>
      )}
    </Card>
  );
}
