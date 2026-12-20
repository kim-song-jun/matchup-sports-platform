import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TeamCreatePageClient } from '@/components/teams/teams-form-client';

export const metadata: Metadata = { title: '팀 만들기' };

export default function TeamCreatePage() {
  return (
    <Suspense fallback={null}>
      <TeamCreatePageClient />
    </Suspense>
  );
}
