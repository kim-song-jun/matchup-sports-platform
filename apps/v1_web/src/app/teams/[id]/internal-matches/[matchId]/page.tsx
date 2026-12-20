import type { Metadata } from 'next';
import { TeamInternalMatchDetailPageClient } from '@/components/team-internal-matches/team-internal-match-detail';

export const metadata: Metadata = { title: '팀 내 경기' };

export default async function TeamInternalMatchDetailPage({ params }: { params: Promise<{ id: string; matchId: string }> }) {
  const { id, matchId } = await params;
  return <TeamInternalMatchDetailPageClient teamId={id} matchId={matchId} />;
}
