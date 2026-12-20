import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { TeamCompetitionEntriesClient } from './team-competition-entries-client';

export const metadata: Metadata = { title: '참가 선수 관리' };

/** 팀 관리 시트 "참가 선수 관리" — 신청한 대회·리그마다 참가 선수 명단으로 가는 목록(팀장·매니저). */
export default async function TeamCompetitionEntriesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireAuth>
      <TeamCompetitionEntriesClient teamId={id} />
    </RequireAuth>
  );
}
