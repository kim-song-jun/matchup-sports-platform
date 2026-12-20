import type { Metadata } from 'next';
import { VideosPageClient } from '@/components/tournament-live/videos-page-client';

export const metadata: Metadata = { title: '경기 영상' };

export default async function TournamentOpsVideosPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <VideosPageClient tournamentId={id} />;
}
