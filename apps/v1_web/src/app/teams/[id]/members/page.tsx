import type { Metadata } from 'next';
import { TeamMembersPageClient } from '@/components/teams/teams-client';

export const metadata: Metadata = { title: '팀원 관리' };

export default async function TeamMembersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamMembersPageClient teamId={id} />;
}
