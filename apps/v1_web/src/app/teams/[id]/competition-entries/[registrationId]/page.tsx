import type { Metadata } from 'next';
import { RequireAuth } from '@/components/auth/require-auth';
import { TeamCompetitionEntryClient } from './team-competition-entry-client';

export const metadata: Metadata = { title: '대회·리그 관리' };

/** 대회·리그 관리의 대회 화면 — 한 신청의 참가 명단·경기별 출전·신청 정보를 탭으로 본다. */
export default async function TeamCompetitionEntryPage({ params }: { params: Promise<{ id: string; registrationId: string }> }) {
  const { id, registrationId } = await params;
  return (
    <RequireAuth>
      <TeamCompetitionEntryClient teamId={id} registrationId={registrationId} />
    </RequireAuth>
  );
}
