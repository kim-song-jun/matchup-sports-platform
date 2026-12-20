import { Prisma } from '@prisma/client';
import { excludeUnfilledSlotFixturesWhere } from '../common/competition/unfilled-slot-gate';
import { PUBLIC_COMPETITION_TEAM_MATCH_WHERE } from '../common/competition/competition-visibility';

/**
 * Every condition a team match must meet before its detail screen opens for anyone (the `id` is added by the caller).
 * The chat share card reads this too, so a card never shows a match the detail would 404.
 */
export function teamMatchPublicWhere(options: { includeCancelledLeague?: boolean } = {}): Prisma.V1TeamMatchWhereInput {
  return {
    deletedAt: null,
    status: { notIn: ['archived'] },
    OR: [{ tournamentId: null }, { leagueId: { not: null } }],
    AND: [{
      // 공개 일정에 남기는 취소 리그 경기는 상세에서도 읽는다. 모집 신청 등 다른
      // 읽기 경로와 일반 친선 모집은 기존 취소 차단을 유지한다.
      OR: [
        { status: { not: 'cancelled' } },
        ...(options.includeCancelledLeague ? [{ leagueId: { not: null } }] : []),
      ],
    }, PUBLIC_COMPETITION_TEAM_MATCH_WHERE, {
      OR: [
        { hostTeam: { status: 'active', deletedAt: null } },
        { hostTeamId: null, leagueId: null, tournamentId: null },
      ],
    }, excludeUnfilledSlotFixturesWhere()],
  };
}
