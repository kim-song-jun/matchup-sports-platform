import type { Metadata } from 'next';
import { TeamMatchResultEntry } from '@/components/team-matches/team-match-result-entry';

export const metadata: Metadata = { title: '결과 확인' };

export default async function TeamMatchResultApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamMatchResultEntry teamMatchId={id} approval />;
}
