import { Prisma } from '@prisma/client';

/**
 * 대회·리그(`v1_tournaments` 행)와 그 경기를 사용자에게 내보내도 되는지의 **유일한 출처**.
 *
 * - live: 삭제되지 않았고 보류(on_hold)도 아님 — 팀원·운영자에게 가는 알림, 내 일정·위젯·홈 다음 경기,
 *   내 활동 수가 쓴다. 비공개 대회의 참가 팀은 자기 경기를 계속 보고 운영자는 비공개 리그의 결과도
 *   받아야 하므로 공개 여부는 보지 않는다.
 * - public: live + 공개(isPublic) — 로그인 없이 열리는 공개 화면·기록·집계가 쓴다.
 *
 * 리그 경기는 `leagueId`·`tournamentId` 가 같은 리그를 가리키고, 옛 리그 경기는 `leagueId` 만, 대회 경기는
 * `tournamentId` 만 가진다. 그래서 두 관계를 모두 본다. 둘 다 null 인 친선 경기는 늘 통과한다.
 * 보류는 공개를 함께 끄므로 public 에서는 중복이지만, 상태만 바뀐 행이 새지 않게 남긴다.
 */
export const LIVE_COMPETITION_WHERE = {
  deletedAt: null,
  status: { not: 'on_hold' },
} satisfies Prisma.V1TournamentWhereInput;

export const PUBLIC_COMPETITION_WHERE = {
  ...LIVE_COMPETITION_WHERE,
  isPublic: true,
} satisfies Prisma.V1TournamentWhereInput;

function competitionTeamMatchWhere(competition: Prisma.V1TournamentWhereInput): Prisma.V1TeamMatchWhereInput {
  return {
    AND: [
      { OR: [{ leagueId: null }, { league: { is: competition } }] },
      { OR: [{ tournamentId: null }, { tournament: { is: competition } }] },
    ],
  };
}

export const LIVE_COMPETITION_TEAM_MATCH_WHERE = competitionTeamMatchWhere(LIVE_COMPETITION_WHERE);
export const PUBLIC_COMPETITION_TEAM_MATCH_WHERE = competitionTeamMatchWhere(PUBLIC_COMPETITION_WHERE);

/** 게임 기준. 팀매치가 없는 게임은 대회·리그에 속하지 않으므로 통과한다. */
export const LIVE_COMPETITION_GAME_WHERE: Prisma.V1GameWhereInput = {
  OR: [{ teamMatchId: null }, { teamMatch: { is: LIVE_COMPETITION_TEAM_MATCH_WHERE } }],
};
export const PUBLIC_COMPETITION_GAME_WHERE: Prisma.V1GameWhereInput = {
  OR: [{ teamMatchId: null }, { teamMatch: { is: PUBLIC_COMPETITION_TEAM_MATCH_WHERE } }],
};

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

const SQL_ALIAS = /^[a-z_][a-z0-9_]*$/i;

/**
 * `PUBLIC_COMPETITION_TEAM_MATCH_WHERE` 의 raw SQL 판. `alias` 는 `v1_team_matches` 의 별칭이고
 * `Prisma.raw` 로 들어가므로 식별자 모양만 받는다. LEFT JOIN 으로 팀매치가 없는 행(두 열 모두 NULL)은
 * `IN (NULL, NULL)` 이 아무것도 고르지 않아 통과한다 — Prisma 판의 "팀매치 없는 게임은 통과"와 같다.
 */
export function publicCompetitionTeamMatchSql(alias: string): Prisma.Sql {
  if (!SQL_ALIAS.test(alias)) throw new Error(`Invalid SQL alias: ${alias}`);
  const a = Prisma.raw(alias);
  return Prisma.sql`NOT EXISTS (
        SELECT 1 FROM v1_tournaments competition
        WHERE competition.id IN (${a}.league_id, ${a}.tournament_id)
          AND NOT (competition.is_public IS TRUE AND competition.deleted_at IS NULL AND competition.status <> 'on_hold')
      )`;
}

/** 이 팀매치가 삭제·보류된 대회·리그의 경기인가. 행이 없으면 false(호출부의 기존 판정에 맡긴다). */
export async function isTeamMatchOutsideLiveCompetition(tx: Prisma.TransactionClient, teamMatchId: string): Promise<boolean> {
  return (await tx.v1TeamMatch.count({ where: { id: teamMatchId, NOT: LIVE_COMPETITION_TEAM_MATCH_WHERE } })) > 0;
}

/** 이 팀 일정이 삭제·보류된 대회·리그 경기의 일정인가(대회·리그 경기는 양 팀 일정에 연결된다). */
export async function isScheduleOutsideLiveCompetition(tx: Prisma.TransactionClient, scheduleId: string): Promise<boolean> {
  const schedule = await tx.v1TeamSchedule.findUnique({ where: { id: scheduleId }, select: { teamMatchId: true } });
  return schedule?.teamMatchId ? isTeamMatchOutsideLiveCompetition(tx, schedule.teamMatchId) : false;
}
