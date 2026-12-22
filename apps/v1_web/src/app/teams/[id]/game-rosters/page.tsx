import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { TeamGameRostersClient } from './team-game-rosters-client';

export const metadata: Metadata = { title: '출전·결장 기간' };

/**
 * Task 179 팀 B — 선수 × 다가오는 대회·리그 경기 일괄 관리. 대회·리그 관리 맨 위 [결장 기간]에서 전체를 열고,
 * 대회 화면의 [경기별 출전]에서는 `?competition=` 으로 그 대회 경기만 걸러 연다.
 */
export default async function TeamGameRostersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireAuth>
      <TeamGameRostersClient teamId={id} />
    </RequireAuth>
  );
}
