import type { Metadata } from 'next';
import { TeamInternalMatchFormationPageClient } from '@/components/team-internal-matches/team-internal-match-formation';

export const metadata: Metadata = { title: '마감하고 팀 짜기' };

export default async function TeamInternalMatchFormationPage({ params }: { params: Promise<{ id: string; matchId: string }> }) {
  const { id, matchId } = await params;
  return <TeamInternalMatchFormationPageClient teamId={id} matchId={matchId} />;
}
