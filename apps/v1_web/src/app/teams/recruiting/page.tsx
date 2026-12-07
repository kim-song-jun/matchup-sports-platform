import { Suspense } from 'react';
import { TeamRecruitingListPageClient } from '@/components/teams/team-recruiting-list-client';
import { buildPublicMetadata } from '@/lib/seo';

export const metadata = buildPublicMetadata({
  title: '팀원 모집 중인 풋살·축구 팀',
  description: '지금 팀원을 구하는 풋살·축구 팀을 모아 봤어요. 구하는 포지션과 남은 모집 기간을 보고 바로 가입을 신청해 보세요.',
  path: '/teams/recruiting',
});

export default function TeamRecruitingPage() {
  return (
    <Suspense fallback={null}>
      <TeamRecruitingListPageClient />
    </Suspense>
  );
}
