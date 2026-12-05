'use client';

import { useParams } from 'next/navigation';
import { AdminLinkButton, AdminPageHeader } from '@/components/admin';
import { TeamMatchSharedRecord } from '@/components/team-matches/team-match-shared-record';

export default function AdminTeamMatchRecordPage() {
  const { id } = useParams<{ id: string }>();
  return (
    <>
      <AdminPageHeader
        eyebrow="플랫폼 · 팀매치"
        title="공동 경기 기록"
        action={<AdminLinkButton variant="secondary" size="sm" href={`/admin/team-matches/${encodeURIComponent(id)}`}>팀매치 상세</AdminLinkButton>}
      />
      <TeamMatchSharedRecord teamMatchId={id} admin />
    </>
  );
}
