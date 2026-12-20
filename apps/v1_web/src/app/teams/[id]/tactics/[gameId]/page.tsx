import type { Metadata } from 'next';
import { TacticsBoardClient } from './tactics-board-client';

export const metadata: Metadata = { title: '전술판' };

export default async function TeamTacticsBoardPage({
  params,
}: {
  params: Promise<{ id: string; gameId: string }>;
}) {
  const { id, gameId } = await params;
  return <TacticsBoardClient teamId={id} gameId={gameId} />;
}
