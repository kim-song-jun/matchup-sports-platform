import type { Metadata } from 'next';
import { TeamInviteGatherPageClient } from '@/components/teams/team-invite-gather-client';

export const metadata: Metadata = { title: '멤버 초대' };

export default async function TeamInvitePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamInviteGatherPageClient teamId={id} />;
}
