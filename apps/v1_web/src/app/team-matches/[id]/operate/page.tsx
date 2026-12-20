import type { Metadata } from 'next';
import { TeamMatchOperateEntry } from '@/components/team-matches/team-match-operate-entry';

export const metadata: Metadata = { title: '경기 운영' };

interface Props {
  params: Promise<{ id: string }>;
}

export default async function TeamMatchOperatePage({ params }: Props) {
  const { id } = await params;
  return <TeamMatchOperateEntry teamMatchId={id} />;
}
