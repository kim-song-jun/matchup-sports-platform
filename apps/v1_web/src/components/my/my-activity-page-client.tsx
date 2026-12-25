'use client';

import { useV1MyActivitySummary, useV1MyTournamentStaffAssignments, useV1Profile, useV1ReceivedInvitations } from '@/hooks/use-v1-api';
import { MyActivityPageView } from './my-activity-page-view';
import { ErrorState } from '@/components/v1-ui/primitives';
import { myActivitySections } from './my.view-model';

export function MyActivityPageClient() {
  const profile = useV1Profile();
  const summary = useV1MyActivitySummary();
  const invitations = useV1ReceivedInvitations();
  // 대부분의 사용자는 스태프가 아니다 — "대회 운영" 메뉴는 유효한 배정이 있을 때만 보인다.
  const staffAssignments = useV1MyTournamentStaffAssignments({ enabled: Boolean(profile.data) });

  if (profile.isError) {
    return <ErrorState message="프로필 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void profile.refetch()} />;
  }

  const data = summary.data;
  const manner = data?.totals.mannerScore ?? profile.data?.reputation.mannerScore;
  return (
    <MyActivityPageView
      model={{
        stats: [
          { label: '전체 활동', value: data?.totals.activityCount ?? '—', unit: data ? '회' : undefined },
          { label: '이번 달 경기', value: data?.monthly.matchCount ?? '—', unit: data ? '경기' : undefined },
          { label: '이번 달 승률', value: formatWinRate(data?.monthly.winRate) },
          // 만점을 함께 적는다 -- 선수 카드의 MAN 은 같은 후기를 100점으로 환산해 보여주므로,
          // 척도가 없으면 "94 인데 4.7" 두 숫자가 다른 사실처럼 읽힌다.
          { label: '매너 점수', value: formatScore(manner), unit: typeof manner === 'number' ? '/5' : undefined },
        ],
        sections: myActivitySections({
          userId: profile.data?.userId ?? null,
          invitationCount: invitations.data?.items.length ?? 0,
          staffTournamentCount: staffAssignments.data?.items.length ?? 0,
        }),
      }}
    />
  );
}

function formatScore(value: number | null | undefined) {
  if (typeof value !== 'number') return '-';
  return Number.isInteger(value) ? value : value.toFixed(1);
}

function formatWinRate(value: number | null | undefined) {
  if (typeof value !== 'number') return '-';
  return `${Math.round(value)}%`;
}
