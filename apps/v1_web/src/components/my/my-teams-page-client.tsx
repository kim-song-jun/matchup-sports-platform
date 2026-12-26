'use client';

import { MyDissolvedTeamsSection } from './my-dissolved-teams-section';
import { isTeamOperatorRole } from '@/lib/team-role';
import { teamRoleLabel } from '@/lib/v1-status-labels';
import { useV1MyTeams, useV1Profile } from '@/hooks/use-v1-api';
import { usePublicUserRecordsOverview } from '@/components/public-game-records/use-public-game-records';
import type { V1MyTeam } from '@/types/api';
import { MyTeamsPageView } from './my-teams-page-view';
import { ErrorState } from '@/components/v1-ui/primitives';
import { PageSkeleton } from '@/components/v1-ui/page-skeleton';
import type { MyTeam, MyTeamsViewModel } from './my.types';

export function MyTeamsPageClient() {
  const query = useV1MyTeams();
  // 카드 아래 「내 기록」 한 줄 — 활동 기록과 같은 응답의 팀별 합계를 읽는다. 조회가 실패해도 팀 목록은 그대로 보여 준다.
  const profile = useV1Profile();
  const myUserId = profile.data?.userId ?? '';
  const recordsQuery = usePublicUserRecordsOverview(myUserId);

  // 로딩 중: 데이터가 아직 없는데 KPI 0/0/0 + "소속 팀이 없어요" 빈 상태를 그대로 그리면
  // 실제로 소속 팀이 없는 것처럼 보인다 — 스켈레톤으로 로딩 중임을 명시한다.
  if (query.isPending) {
    return <PageSkeleton variant="list" />;
  }

  // 에러 상태: mock 폴백 없이 에러를 명시적으로 표시한다.
  if (query.isError) {
    return <ErrorState message="팀 목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} />;
  }

  const items = query.data?.items ?? [];
  const teams = items.map(toMyTeam);
  const model: MyTeamsViewModel = {
    teams,
    summary: buildTeamSummary(teams),
    // 프로필을 기다리는 동안에도 줄 자리를 잡는다 — 나중에 끼워 넣으면 아래 카드가 밀린다.
    records:
      !profile.isPending && (myUserId === '' || recordsQuery.isError)
        ? null
        : {
            loading: profile.isPending || recordsQuery.isPending,
            userId: myUserId,
            byTeamId: new Map(
              (recordsQuery.data?.summary.byTeam ?? []).map((team) => [
                team.teamId,
                { appearances: team.appearances, goals: team.goals, assists: team.assists },
              ]),
            ),
          },
    dissolvedSection: <MyDissolvedTeamsSection />,
  };

  return <MyTeamsPageView model={model} />;
}

function toMyTeam(item: V1MyTeam): MyTeam {
  return {
    id: item.teamId,
    name: item.name,
    logoUrl: item.logoUrl ?? null,
    coverImageUrl: item.coverImageUrl ?? null,
    sport: item.sport.name,
    region: item.region?.name ?? '지역 미정',
    role: item.role,
    roleLabel: teamRoleLabel(item.role) ?? '비회원',
    members: item.memberCount,
    manner: item.trust?.score != null && hasTrustValue(item.trust.trustState) ? String(item.trust.score) : '-',
    description: `${item.sport.name} 팀이에요.`,
  };
}

function buildTeamSummary(teams: MyTeam[]) {
  const numericManners = teams
    .map((team) => Number(team.manner))
    .filter((score) => Number.isFinite(score) && score > 0);
  const averageManner = numericManners.length > 0
    ? (numericManners.reduce((sum, score) => sum + score, 0) / numericManners.length).toFixed(1)
    : '-';
  return [
    { label: '소속 팀', value: teams.length, unit: '팀' },
    { label: '운영 중인 팀', value: teams.filter((team) => isTeamOperatorRole(team.role)).length, unit: '팀' },
    { label: '평균 매너', value: averageManner, ...(averageManner !== '-' ? { unit: '점' } : {}) },
  ];
}

function hasTrustValue(value: string) {
  return value === 'verified' || value === 'estimated';
}
