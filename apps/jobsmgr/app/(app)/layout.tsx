'use client';

import { usePathname } from 'next/navigation';
import { Sidebar } from '@/components/layout/Sidebar';
import { InstallPrompt } from '@/components/pwa/InstallPrompt';
import { BottomNav } from '@/components/layout/BottomNav';
import { TrialExpiredBanner } from '@/components/layout/TrialExpiredBanner';
import { ChatWidget } from '@/components/chat/ChatWidget';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAdminRoute = pathname.startsWith('/admin');
  const isCoachRoute = pathname.startsWith('/coach');

  if (isAdminRoute) {
    return (
      <div className="min-h-screen bg-surface">
        <main className="min-h-screen">
          {children}
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-studio-canvas">
      <Sidebar />
      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        <TrialExpiredBanner />
        <main
          className={
            isCoachRoute
              ? 'flex-1 pt-14 md:pt-0 pb-16 md:pb-0 px-0 py-0'
              : 'flex-1 pt-14 md:pt-0 pb-16 md:pb-0 px-3 md:px-8 py-4 md:py-10'
          }
        >
          {children}
        </main>
      </div>
      <InstallPrompt />
      <BottomNav />
      {isCoachRoute ? null : <ChatWidget />}
    </div>
  );
}
