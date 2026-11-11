import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Simple plans for every job hunt. Start free, then unlock paid boards and higher AI limits when you need them.',
};

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
