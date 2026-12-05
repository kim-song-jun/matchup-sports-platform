'use client';

import { useParams } from 'next/navigation';
import { AdminLinkButton, AdminPageHeader } from '@/components/admin';
import { ReviewSourcePageClient } from '@/components/reviews/reviews-api-clients';

export default function AdminTeamMatchReviewsPage() {
  const { id } = useParams<{ id: string }>();
  return <>
    <AdminPageHeader
      eyebrow="플랫폼 · 팀매치"
      title="운영 리뷰"
      description="Teameet 운영 이름으로 바로 공개되고, 참가자 평점과 따로 보여요."
      action={<AdminLinkButton variant="secondary" size="sm" href={`/admin/team-matches/${encodeURIComponent(id)}`}>팀매치 상세</AdminLinkButton>}
    />
    <ReviewSourcePageClient sourceType="platform_team_match" sourceId={id} complete={false} admin />
  </>;
}
