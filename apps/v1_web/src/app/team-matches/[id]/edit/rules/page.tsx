import type { Metadata } from 'next';
import { TeamMatchEditPageClient } from '@/components/team-matches/team-matches-create-client';

export const metadata: Metadata = { title: '경기 규칙 수정' };

export default async function TeamMatchEditRulesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamMatchEditPageClient teamMatchId={id} rulesStep />;
}
