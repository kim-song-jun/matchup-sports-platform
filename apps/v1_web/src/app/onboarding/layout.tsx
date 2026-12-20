import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { RequireAuth } from '@/components/auth/require-auth';

export const metadata: Metadata = { title: '운동 설정' };

export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return <RequireAuth>{children}</RequireAuth>;
}
