import type { Metadata } from 'next';
import { TeamContactNewPageClient } from '@/components/teams/team-contact-new-client';

export const metadata: Metadata = { title: '컨택 보내기' };

export default async function TeamContactNewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TeamContactNewPageClient teamId={id} />;
}
