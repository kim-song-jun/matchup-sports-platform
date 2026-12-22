import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { TeamMatchManagementClient } from './team-match-management-client';

export const metadata: Metadata = { title: '매치 관리' };

/** 팀 관리 시트 "매치 관리" — 대회·리그를 뺀 친선 매치의 신청·명단·결과를 한곳에서 처리한다(팀장·매니저). */
export default async function TeamMatchManagementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequireAuth>
      <TeamMatchManagementClient teamId={id} />
    </RequireAuth>
  );
}
