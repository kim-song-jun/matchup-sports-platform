import { Prisma } from '@prisma/client';
import { LIVE_COMPETITION_TEAM_MATCH_WHERE } from '../common/competition/competition-visibility';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * 일정 공개 범위 읽기 규칙(2026-12-18 팀 상세 [홈·기록·정보] 개편).
 * - PUBLIC: 누구나. 팀 밖 사람은 이것만 본다.
 * - TEAM·MEMBERS: 활성 팀원("팀 내 공개").
 * - PRIVATE: 팀장·매니저만("비공개").
 * 팀원이 읽는 모든 일정 조회가 이 조건을 AND 로 붙여, 비공개 일정이 일반 팀원에게 새지 않게 한다.
 */
export const SCHEDULE_OPERATOR_ROLES = ['owner', 'manager'] as const;

/** 이 사용자가 팀장·매니저인 팀 id. 로그인하지 않았으면 빈 목록. */
export async function operatorTeamIds(prisma: Pick<PrismaService, 'v1TeamMembership'>, userId: string | null | undefined, teamIds?: readonly string[]): Promise<string[]> {
  if (!userId) return [];
  const rows = await prisma.v1TeamMembership.findMany({
    where: {
      userId,
      status: 'active',
      role: { in: [...SCHEDULE_OPERATOR_ROLES] },
      ...(teamIds ? { teamId: { in: [...teamIds] } } : {}),
    },
    select: { teamId: true },
  });
  return rows.map((row) => row.teamId);
}

/** 비공개 일정을 팀장·매니저가 아닌 사람에게서 숨기는 where 조각. */
export async function privateScheduleHiddenWhere(
  prisma: Pick<PrismaService, 'v1TeamMembership'>,
  userId: string | null | undefined,
  teamIds?: readonly string[],
): Promise<Prisma.V1TeamScheduleWhereInput> {
  const operatorTeams = await operatorTeamIds(prisma, userId, teamIds);
  return operatorTeams.length === 0
    ? { visibility: { not: 'PRIVATE' } }
    : { OR: [{ visibility: { not: 'PRIVATE' } }, { teamId: { in: operatorTeams } }] };
}

/**
 * 일정에서 숨기는 팀 매치 id — 취소·보관·삭제된 팀 매치와 삭제·보류된 대회·리그 경기. `matchIds` 를 주면 그 안에서만 찾는다.
 * `teamMatchId` 에는 Prisma relation 이 없어 일정 쿼리에 조건으로 걸 수 없으므로 숨길 매치 id 를 따로 조회한다.
 */
export async function hiddenTeamMatchIds(
  prisma: Pick<PrismaService, 'v1TeamMatch'>,
  teamIds: readonly string[],
  matchIds?: readonly string[],
): Promise<string[]> {
  const hidden = await prisma.v1TeamMatch.findMany({
    where: { AND: [
      { OR: [{ status: { in: ['cancelled', 'archived'] } }, { deletedAt: { not: null } }, { NOT: LIVE_COMPETITION_TEAM_MATCH_WHERE }] },
      { OR: [{ hostTeamId: { in: [...teamIds] } }, { approvedApplicantTeamId: { in: [...teamIds] } }] },
      ...(matchIds ? [{ id: { in: [...matchIds] } }] : []),
    ] },
    select: { id: true },
  });
  return hidden.map((match) => match.id);
}
