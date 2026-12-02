import type { Prisma } from '@prisma/client';

/** 참가팀을 일반 방문자에게 감추는 정규 리그 상태 — 접수 전(초안)·접수 중. */
export const PARTICIPANT_HIDDEN_LEAGUE_STATUSES = ['draft', 'open'] as const;

/**
 * 참가팀을 감추는 리그의 대진은 그 경기 두 팀의 활성 팀원에게만 팀이 보인다. 리그 경기가 아니면 늘 통과한다.
 * 팀매치 공개 표면(목록·상세·경기 기록)이 쓴다.
 */
export function leagueTeamsVisibleMatchWhere(userId?: string): Prisma.V1TeamMatchWhereInput {
  const member = { is: { memberships: { some: { userId, status: 'active' as const } } } };
  return {
    OR: [
      { leagueId: null },
      { league: { is: { status: { notIn: [...PARTICIPANT_HIDDEN_LEAGUE_STATUSES] } } } },
      ...(userId === undefined ? [] : [{ hostTeam: member }, { approvedApplicantTeam: member }]),
    ],
  };
}
