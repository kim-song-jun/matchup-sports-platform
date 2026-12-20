import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { RequireActivityProfile } from '@/components/auth/require-activity-profile';
import { RequireAuth } from '@/components/auth/require-auth';

export const metadata: Metadata = { title: '매치 만들기' };

export default function MatchCreateLayout({ children }: { children: ReactNode }) {
  return (
    <RequireAuth>
      <RequireActivityProfile title="매치를 만들려면 정보가 필요해요">{children}</RequireActivityProfile>
    </RequireAuth>
  );
}
