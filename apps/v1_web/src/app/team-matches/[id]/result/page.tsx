import type { Metadata } from 'next';
import { TeamMatchResultEntry } from '@/components/team-matches/team-match-result-entry';

export const metadata: Metadata = { title: '결과 보내기' };

// Next 16: params는 async — detail/edit page.tsx와 동일하게 await 해야 id가 채워진다.
export default async function TeamMatchResultPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamMatchResultEntry teamMatchId={id} />;
}
