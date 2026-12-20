import type { Metadata } from 'next';
import { ResultsPageClient } from '@/components/tournament-live/results-page-client';

export const metadata: Metadata = { title: '경기 결과' };

export default async function TournamentResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ResultsPageClient tournamentId={id} />;
}
