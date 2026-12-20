import type { Metadata } from 'next';
import { TeamInternalMatchFormPageClient } from '@/components/team-internal-matches/team-internal-match-form';

export const metadata: Metadata = { title: '팀 내 경기 만들기' };

export default async function TeamInternalMatchCreatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamInternalMatchFormPageClient teamId={id} />;
}
