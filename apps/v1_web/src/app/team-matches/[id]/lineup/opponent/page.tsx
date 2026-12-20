import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { TeamMatchOpponentLineupPageClient } from './opponent-lineup-client';

export const metadata: Metadata = { title: '상대 출전 명단' };

export default async function TeamMatchOpponentLineupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireAuth>
      <TeamMatchOpponentLineupPageClient teamMatchId={id} />
    </RequireAuth>
  );
}
