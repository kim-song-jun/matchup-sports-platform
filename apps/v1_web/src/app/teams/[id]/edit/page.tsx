import type { Metadata } from 'next';
import { Suspense } from 'react';
import { TeamEditPageClient } from '@/components/teams/teams-form-client';

export const metadata: Metadata = { title: '팀 정보 수정' };

export default async function TeamEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={null}>
      <TeamEditPageClient teamId={id} />
    </Suspense>
  );
}
