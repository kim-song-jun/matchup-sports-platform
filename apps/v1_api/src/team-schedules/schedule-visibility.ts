import { Prisma } from '@prisma/client';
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
