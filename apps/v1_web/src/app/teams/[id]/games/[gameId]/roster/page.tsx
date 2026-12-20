import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { CompetitionRosterManager } from '@/components/game-roster/competition-roster-manager';

export const metadata: Metadata = { title: '경기 출전 명단' };

/** 대회·리그 경기 명단(Task 179). 알림 딥링크가 이 경로를 쓴다(`lineup-todo.service.ts` rosterScreenPath). */
export default async function TeamGameRosterPage({
  params,
}: {
  params: Promise<{ id: string; gameId: string }>;
}) {
  const { id, gameId } = await params;
  return (
    <RequireAuth>
      <CompetitionRosterManager teamId={id} gameId={gameId} />
    </RequireAuth>
  );
}
