'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AdminPageHeader } from '@/components/admin';
import { ReviewSourcePageClient } from '@/components/reviews/reviews-api-clients';

export default function AdminTeamMatchReviewsPage() {
  const { id } = useParams<{ id: string }>();
  return <>
    <AdminPageHeader title="운영 리뷰" description="Teameet 운영 이름으로 바로 공개되고, 참가자 평점과 따로 보여요." action={<Link className="tm-btn tm-btn-md tm-btn-outline" href={`/admin/team-matches/${id}`}>팀매치 상세</Link>} />
    <ReviewSourcePageClient sourceType="platform_team_match" sourceId={id} complete={false} admin />
  </>;
}
