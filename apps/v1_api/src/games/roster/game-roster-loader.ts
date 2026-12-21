import { type Prisma, V1GameResultRevisionState, V1GameState } from '@prisma/client';
import { parseLineupCatalog } from '../../tournaments/competition-config/competition-config.parse';
import { compareRosterOrder } from '../../common/roster-order';
import { leagueTeamRosterBase, readLeagueTeamRosters } from '../../league-matches/league-fixture-creation';
import { readSuspensionDiscipline, type OrderedCompetitionGame } from '../../tournaments/discipline/suspension-verdicts';
import { suspensionRulesEnabled, type SuspensionRules } from '../../tournaments/discipline/card-suspension';
import { loadTeamCompetitionGameOrder } from '../../tournaments/discipline/team-game-order';
import { participantDisplayName } from '../../tournaments/participant-display-name';
import { rosterBlockReason } from '../../tournaments/roster-cleanup';
import { readJerseyNumbers } from '../../tournaments/tournament-player-jersey';
import { selectLineupParticipantsWithDraftFallback, type LineupRevision } from '../core/latest-lineup-participants';
import { computeGameRoster, type GameRosterBaseEntry, type GameRosterComputation } from './game-roster-computation';
import type { PlayedLineupRow } from './game-roster-view';

type Tx = Prisma.TransactionClient;

/** 라인업 리비전의 참가자 행 — 기록 명단 선택(`selectLineupParticipantsWithDraftFallback`)의 입력. */
interface SideLineupRow {
  readonly id: string;
  readonly sideId: string;
  readonly lineupId: string;
  readonly userId: string | null;
  readonly displayNameSnapshot: string;
  readonly jerseyNumber: number | null;
  readonly position: string | null;
}

export type GameRosterBaseSource = 'REGISTRATION' | 'TEAM_MEMBERS';

export interface CompetitionRosterBase {
  readonly source: GameRosterBaseSource;
  readonly entries: GameRosterBaseEntry[];
}

export interface CompetitionTeamScope {
  /** 리그면 leagueId, 대회면 tournamentId. 참가 신청(`V1TournamentRegistration.tournamentId`)의 키와 같다. */
  readonly competitionId: string;
  readonly isLeague: boolean;
  readonly teamId: string;
}

/**
 * 기준 명단 = confirmed 참가 신청의 활성 선수. 리그는 명단이 없는 팀에 한해 팀 활성 멤버로 폴백한다.
 * 대회에 confirmed 신청이 없거나 리그 팀이 비활성이면 `null` — 계산 대상이 아니다.
 * DB 를 바꾸지 않는다 — 조회 API 가 그대로 부른다.
 */
export async function loadCompetitionRosterBase(
  tx: Tx,
  scope: CompetitionTeamScope,
): Promise<CompetitionRosterBase | null> {
  if (scope.isLeague) {
    const team = (await readLeagueTeamRosters(tx, scope.competitionId, [scope.teamId])).get(scope.teamId);
    if (team === undefined) return null;
    return {
      source: team.registeredPlayerCount > 0 ? 'REGISTRATION' : 'TEAM_MEMBERS',
      entries: leagueTeamRosterBase(team).sort(rosterOrder),
    };
  }

  const registration = await tx.v1TournamentRegistration.findFirst({
    where: { tournamentId: scope.competitionId, teamId: scope.teamId, status: 'confirmed' },
    select: {
      id: true,
      players: {
        where: { removedAt: null },
        select: {
          id: true,
          userId: true,
          goalkeeper: true,
          user: { select: { profile: { select: { nickname: true, displayName: true } } } },
        },
        orderBy: { id: 'asc' },
      },
    },
  });
  if (registration === null) return null;
  const jerseys = await readJerseyNumbers(tx, registration.id);
  return {
    source: 'REGISTRATION',
    entries: registration.players.map((player) => ({
      userId: player.userId,
      accountLinked: true,
      displayNameSnapshot: participantDisplayName(player),
      jerseyNumber: jerseys.get(player.id) ?? null,
      sourceParticipantId: player.id,
      goalkeeper: player.goalkeeper,
    })).sort(rosterOrder),
  };
}

/**
 * 확정된 참가 신청을 찾는다. 팀장·매니저는 등번호 원본으로, 활성 팀원은 참가 명단 조회 연결로 사용한다.
 * 호출자는 조회 id와 등번호 편집 id·권한을 분리해서 직렬화한다.
 * 등번호 저장 API(`PATCH …/players/:playerId/jersey-number`)의 권한과 같아서, 열어 줘도 저장이 403 이 되는 사람에게는 주지 않는다.
 * 기준 명단을 읽는 쿼리(`loadCompetitionRosterBase`)와 같은 조건으로 찾는다.
 * `editable` 은 저장 API 의 잠금·마감 가드(`rosterBlockReason`)와 같은 판정이다 — 잠긴 명단에 입력 칸을 열면 저장이 409 가 된다.
 */
export async function loadJerseyRegistration(
  tx: Tx,
  scope: CompetitionTeamScope,
  input: { baseSource: GameRosterBaseSource; isTeamManager: boolean; isTeamMember?: boolean },
): Promise<{ id: string; editable: boolean } | null> {
  if ((!input.isTeamManager && !input.isTeamMember) || input.baseSource !== 'REGISTRATION') return null;
  const registration = await tx.v1TournamentRegistration.findFirst({
    where: { tournamentId: scope.competitionId, teamId: scope.teamId, status: 'confirmed' },
    select: {
      id: true,
      status: true,
      rosterLockedAt: true,
      rosterDeadlineOverrideAt: true,
      tournament: { select: { rosterDeadlineAt: true, status: true, kind: true } },
    },
  });
  if (!registration) return null;
  return { id: registration.id, editable: rosterBlockReason(registration, registration.tournament) === null };
}

/** 명단 화면·요약·계산 목록이 이 순서를 그대로 쓴다 — 규칙은 `compareRosterOrder` 한 곳에 있다. */
function rosterOrder(a: GameRosterBaseEntry, b: GameRosterBaseEntry): number {
  return compareRosterOrder(
    { jerseyNumber: a.jerseyNumber, name: a.displayNameSnapshot, id: a.userId },
    { jerseyNumber: b.jerseyNumber, name: b.displayNameSnapshot, id: b.userId },
  );
}

export interface GameRosterSideContext extends CompetitionTeamScope {
  readonly goalkeeperPositionCode?: string;
  readonly gameId: string;
  readonly sideId: string;
  readonly gameState: V1GameState;
  readonly teamMatchId: string;
  readonly tournamentId: string | null;
  readonly leagueId: string | null;
  readonly startAt: Date | null;
}

export interface LoadedGameRoster {
  readonly context: GameRosterSideContext;
  readonly baseSource: GameRosterBaseSource;
  readonly base: readonly GameRosterBaseEntry[];
  readonly computation: GameRosterComputation;
  /** 규정이 켜진 대회·리그에서 카드가 쌓인 선수의 누적 — 화면의 "경고 1/2장" 칩이 쓴다. 규정이 없으면 `rules` 가 null. */
  readonly discipline: GameRosterDiscipline;
}

export interface GameRosterDiscipline {
  readonly rules: SuspensionRules | null;
  readonly cardsByUserId: ReadonlyMap<string, { readonly yellowTotal: number; readonly redTotal: number }>;
}

export interface GameRosterPreload {
  readonly base?: CompetitionRosterBase | null;
  readonly orderedGames?: readonly OrderedCompetitionGame[];
}

/**
 * 대회·리그 경기 한 사이드의 명단 계산 입력을 읽어 `computeGameRoster` 에 넘긴다. DB 를 바꾸지 않는다.
 * 친선 경기·팀 미정 사이드·기준 명단이 없는 팀은 `null`.
 *
 * 한 팀의 여러 경기를 돌 때는 `preloaded` 로 기준 명단과 팀 경기 순서를 한 번만 읽어 넘긴다.
 */
export async function loadGameRoster(
  tx: Tx,
  target: { gameId: string; sideId: string },
  preloaded: GameRosterPreload = {},
): Promise<LoadedGameRoster | null> {
  const context = await loadGameRosterContext(tx, target);
  return context === null ? null : loadGameRosterForContext(tx, context, preloaded);
}

/** 경기·사이드에서 대회·리그와 팀을 푼다. 친선 경기·팀 미정 사이드는 `null`. */
export async function loadGameRosterContext(
  tx: Tx,
  target: { gameId: string; sideId: string },
): Promise<GameRosterSideContext | null> {
  const game = await tx.v1Game.findUnique({
    where: { id: target.gameId },
    select: {
      id: true,
      state: true,
      competitionConfig: { select: { lineup: true } },
      teamMatch: { select: { id: true, tournamentId: true, leagueId: true, startAt: true } },
      sides: { where: { id: target.sideId }, select: { id: true, teamId: true } },
    },
  });
  const side = game?.sides[0];
  const teamMatch = game?.teamMatch ?? null;
  if (game === null || game === undefined || side === undefined || side.teamId === null || teamMatch === null) {
    return null;
  }
  const competitionId = teamMatch.leagueId ?? teamMatch.tournamentId;
  if (competitionId === null) return null;

  const context: GameRosterSideContext = {
    competitionId,
    isLeague: teamMatch.leagueId !== null,
    teamId: side.teamId,
    goalkeeperPositionCode: parseLineupCatalog(game.competitionConfig?.lineup ?? null).positions.find((position) => position.goalkeeper)?.code ?? "GK",
    gameId: game.id,
    sideId: side.id,
    gameState: game.state,
    teamMatchId: teamMatch.id,
    tournamentId: teamMatch.tournamentId,
    leagueId: teamMatch.leagueId,
    startAt: teamMatch.startAt,
  };
  return context;
}

/** 그 시각을 덮는(`startsAt <= at < endsAt`) 취소 안 된 그 팀 결장 기간. */
export function unavailabilityCoveringWhere(teamId: string, at: Date): Prisma.V1TeamMemberUnavailabilityWhereInput {
  return { teamId, revokedAt: null, startsAt: { lte: at }, endsAt: { gt: at } };
}

export async function loadGameRosterForContext(
  tx: Tx,
  context: GameRosterSideContext,
  preloaded: GameRosterPreload = {},
): Promise<LoadedGameRoster | null> {
  const base = preloaded.base !== undefined ? preloaded.base : await loadCompetitionRosterBase(tx, context);
  if (base === null) return null;

  // The four reads are independent; only the suspension read below needs the game order.
  const [roles, adjustments, unavailabilities, orderedGames] = await Promise.all([
    tx.v1GameRosterRole.findMany({
      where: { gameId: context.gameId, sideId: context.sideId, teamId: context.teamId },
      select: { userId: true, goalkeeper: true },
    }),
    // 사이드 팀이 바뀌었으면 옛 팀의 조정은 이 팀 명단과 무관하다.
    tx.v1GameRosterAdjustment.findMany({
      where: { gameId: context.gameId, sideId: context.sideId, teamId: context.teamId, revokedAt: null },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        userId: true,
        reason: true,
        actorUserId: true,
        actorRole: true,
        createdAt: true,
        revokedAt: true,
      },
    }),
    context.startAt === null
      ? []
      : tx.v1TeamMemberUnavailability.findMany({
          where: unavailabilityCoveringWhere(context.teamId, context.startAt),
          select: {
            id: true,
            userId: true,
            startsAt: true,
            endsAt: true,
            reason: true,
            actorUserId: true,
            actorRole: true,
            revokedAt: true,
          },
        }),
    preloaded.orderedGames ?? loadTeamCompetitionGameOrder(tx, context),
  ]);
  const goalkeeperByUser = new Map(roles.map((row) => [row.userId, row.goalkeeper]));
  const entries = base.entries.map((entry) => ({ ...entry, goalkeeper: entry.goalkeeper ?? goalkeeperByUser.get(entry.userId) ?? false }));
  const { rules, verdicts: suspensionVerdicts } = await readSuspensionDiscipline(tx, {
    competitionId: context.competitionId,
    orderedGames,
    upcomingKey: context.teamMatchId,
  });

  return {
    context,
    baseSource: base.source,
    base: entries,
    computation: computeGameRoster({
      base: entries,
      adjustments,
      unavailabilities,
      gameStartAt: context.startAt,
      suspensionVerdicts,
    }),
    discipline: {
      rules: suspensionRulesEnabled(rules) ? rules : null,
      cardsByUserId: new Map(
        [...suspensionVerdicts].map(([userId, verdict]) => [userId, { yellowTotal: verdict.yellowTotal, redTotal: verdict.redTotal }]),
      ),
    },
  };
}

/**
 * 시작된 경기의 기록 명단. 종료된 경기는 현재 공식 리비전의 출전자(공식 정정 반영), 그 밖에는 제출본(없으면 최신 리비전).
 * 시작 전이면 null — 참가 명단에서 계산한 출전자를 쓴다. 그 사이드의 비무효 라인업·참가자 행을 이미 읽었으면 넘긴다.
 */
export async function loadPlayedLineup(
  tx: Tx,
  context: Pick<GameRosterSideContext, 'gameId' | 'sideId' | 'gameState' | 'goalkeeperPositionCode'>,
  side?: { readonly lineups: readonly LineupRevision[]; readonly rows: readonly SideLineupRow[] },
): Promise<PlayedLineupRow[] | null> {
  if (context.gameState === V1GameState.SCHEDULED) return null;
  // 공식 정정은 제출 라인업을 바꾸지 않는다. 종료된 경기는 현재 공식 리비전의 출전자만 투영한다.
  const officialGame = context.gameState === V1GameState.ENDED
    ? await tx.v1Game.findUnique({
        where: { id: context.gameId },
        select: {
          currentOfficialRevision: {
            select: {
              state: true,
              resultParticipants: {
                where: { sideId: context.sideId },
                select: { participantId: true, goalkeeper: true },
              },
            },
          },
        },
      })
    : null;
  const officialParticipants = officialGame?.currentOfficialRevision?.state === V1GameResultRevisionState.OFFICIAL
    ? officialGame.currentOfficialRevision.resultParticipants
    : null;
  if (officialParticipants !== null) {
    // 공식 출전자가 0명이어도 확정된 값이므로 제출 명단으로 채우지 않는다.
    if (officialParticipants.length === 0) return [];
    const snapshots = await tx.v1GameParticipant.findMany({
      where: { gameId: context.gameId, sideId: context.sideId, id: { in: officialParticipants.map((row) => row.participantId) } },
      select: { id: true, userId: true, displayNameSnapshot: true, jerseyNumber: true },
    });
    const goalkeepers = new Map(officialParticipants.map((row) => [row.participantId, row.goalkeeper]));
    return snapshots.map((row) => ({ ...row, goalkeeper: goalkeepers.get(row.id) ?? false }));
  }
  const lineups = side?.lineups ?? await tx.v1GameLineup.findMany({
    where: { gameId: context.gameId, sideId: context.sideId, invalidatedAt: null },
    orderBy: { revision: 'asc' },
  });
  const rows = side?.rows ?? await tx.v1GameParticipant.findMany({
    where: { lineupId: { in: lineups.map((lineup) => lineup.id) } },
    select: { id: true, sideId: true, lineupId: true, userId: true, displayNameSnapshot: true, jerseyNumber: true, position: true },
  });
  return selectLineupParticipantsWithDraftFallback(rows, lineups).map((row) => ({ ...row, goalkeeper: row.position === (context.goalkeeperPositionCode ?? 'GK') }));
}
