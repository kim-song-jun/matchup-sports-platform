import type { Metadata } from 'next';
import { OperationsBoardClient } from '@/components/tournament-live/operations-board-client';

export const metadata: Metadata = { title: '운영 보드' };

interface Props {
  params: Promise<{ id: string }>;
}

export default async function TournamentOperationsBoardPage({ params }: Props) {
  const { id } = await params;
  return <OperationsBoardClient tournamentId={id} />;
}
