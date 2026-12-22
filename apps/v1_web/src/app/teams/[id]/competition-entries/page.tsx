import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { TeamCompetitionEntriesClient } from './team-competition-entries-client';

export const metadata: Metadata = { title: '대회·리그 관리' };

/** 팀 관리 시트 "대회·리그 관리" — 신청한 대회·리그 목록. 줄을 누르면 대회별 화면으로 간다(팀원 조회, 수정은 팀장·매니저). */
export default async function TeamCompetitionEntriesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireAuth>
      <TeamCompetitionEntriesClient teamId={id} />
    </RequireAuth>
  );
}
