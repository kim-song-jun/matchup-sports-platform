import { ConflictException, type Logger } from '@nestjs/common';
import { V1GameLineupState, V1GameState, V1OutboxStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { syncGameSideRoster } from './game-roster-sync';
import { COMPETITION_ROSTER_RESYNC_TYPE } from './roster-resync-events';

const DEFAULT_RETRY_DELAY_MS = 150;
const ACTIVE_ROSTER_RESYNC_STATUSES = [
  V1OutboxStatus.PENDING,
  V1OutboxStatus.RETRY,
  V1OutboxStatus.PROCESSING,
] as const;

type ActiveLineupCount = {
  readonly sideId: string;
  readonly revision: number;
  readonly state: V1GameLineupState;
  readonly _count: { readonly participants: number };
};

export interface SyncPendingRostersBeforeStartOptions {
  readonly logger?: Pick<Logger, 'warn'>;
  readonly retryDelayMs?: number;
  readonly syncSide?: (tx: Prisma.TransactionClient, target: { gameId: string; sideId: string }) => Promise<boolean>;
}

export interface SyncPendingRostersBeforeStartResult {
  readonly syncedCount: number;
  readonly syncedOutboxIds: ReadonlySet<string>;
}

/**
 * `withCommand('start')` 가 `v1_games` 행 잠금을 잡은 뒤에 새로 커밋된 `COMPETITION_ROSTER_RESYNC`
 * 아웃박스 이벤트가 발견되었음을 알리는 내부 센티넬. 트랜잭션을 롤백해 경기 잠금을 먼저 푼 뒤
 * 정본 잠금 순서(`v1_tournaments → fillEmptyLeagueRosters → v1_games`)로 다시 동기화하기 위해 쓴다.
 */
export class PendingRosterResyncNeededError extends Error {
  constructor(readonly gameId: string) {
    super(`Pending competition roster resync detected after locking game=${gameId}`);
    this.name = 'PendingRosterResyncNeededError';
  }
}

function isConcurrencyConflict(error: unknown): boolean {
  if (!(error instanceof ConflictException)) return false;
  const response = error.getResponse();
  return typeof response === 'object' && response !== null && (response as { code?: unknown }).code === 'COMMAND_CONCURRENCY_CONFLICT';
}

function waitMs(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 사이드의 유효 리비전(제출본 우선, 없으면 최신 초안)에 선수가 0명인지 판정한다.
 * 이미 참가자가 채워진 사이드까지 시작 직전에 새 리비전으로 승격하면 기존 참가자 UUID가
 * 바뀌어 열려 있던 콘솔·호출자가 들고 있는 참가자 id가 `PARTICIPANT_NOT_IN_CURRENT_ROSTER`로
 * 거부되므로, 실제로 비어 있는 배정 사이드만 사전 동기화한다.
 */
function isSideRosterEmpty(sideId: string, activeLineups: readonly ActiveLineupCount[]): boolean {
  const sideLineups = activeLineups.filter((lineup) => lineup.sideId === sideId);
  if (sideLineups.length === 0) return true;
  const submitted = sideLineups
    .filter((lineup) => lineup.state === V1GameLineupState.SUBMITTED || lineup.state === V1GameLineupState.LOCKED)
    .sort((a, b) => b.revision - a.revision);
  if (submitted.length > 0) return submitted[0]._count.participants === 0;
  const drafts = [...sideLineups].sort((a, b) => b.revision - a.revision);
  return drafts[0]._count.participants === 0;
}

function buildPendingResyncWhere(gameId: string, emptyAssignedTeamIds: readonly string[], excludeIds?: ReadonlySet<string>) {
  return {
    type: COMPETITION_ROSTER_RESYNC_TYPE,
    status: { in: [...ACTIVE_ROSTER_RESYNC_STATUSES] },
    ...(excludeIds && excludeIds.size > 0 ? { id: { notIn: [...excludeIds] } } : {}),
    OR: [
      { aggregateType: 'GAME', aggregateId: gameId },
      { aggregateType: 'TEAM', aggregateId: { in: [...emptyAssignedTeamIds] } },
    ],
  };
}

/**
 * 토너먼트 진출·대진 수정 직후 바로 경기를 시작하면 비동기 워커(`COMPETITION_ROSTER_RESYNC`)가
 * 새 팀의 빈 `DRAFT` 명단을 채우기 전에 `V1Game.state` 가 `LIVE` 로 바뀔 수 있다. 그러면 워커는
 * `SCHEDULED` 가 아니라서 동기화를 건너뛰고 경기 명단이 빈 채로 남는다.
 *
 * `executeCommand('start')` 가 `withCommand` 로 게임 행을 잠그기 **전에** 이 헬퍼를 먼저 돌려,
 * 현재 유효 명단이 비어 있는 배정 사이드가 있고 대기·처리 중(`PENDING`/`RETRY`/`PROCESSING`)인
 * `COMPETITION_ROSTER_RESYNC` 아웃박스 이벤트가 있을 때만 `syncGameSideRoster`(정본 잠금 순서
 * `v1_tournaments → fillEmptyLeagueRosters → v1_games`)로 그 빈 사이드만 동기화한다.
 */
export async function syncPendingCompetitionRostersBeforeStart(
  prisma: PrismaService,
  gameId: string,
  options: SyncPendingRostersBeforeStartOptions = {},
): Promise<SyncPendingRostersBeforeStartResult> {
  const game = await prisma.v1Game.findUnique({
    where: { id: gameId },
    select: {
      state: true,
      teamMatchId: true,
      teamMatch: { select: { tournamentId: true, leagueId: true } },
      sides: { select: { id: true, teamId: true }, orderBy: { id: 'asc' } },
      lineups: {
        where: { invalidatedAt: null },
        select: {
          sideId: true,
          revision: true,
          state: true,
          _count: { select: { participants: true } },
        },
      },
    },
  });
  if (
    game === null ||
    game.state !== V1GameState.SCHEDULED ||
    game.teamMatchId === null ||
    (game.teamMatch?.tournamentId ?? game.teamMatch?.leagueId ?? null) === null
  ) {
    return { syncedCount: 0, syncedOutboxIds: new Set<string>() };
  }

  const emptyAssignedSides = game.sides.filter(
    (side): side is { id: string; teamId: string } => side.teamId !== null && isSideRosterEmpty(side.id, game.lineups),
  );
  if (emptyAssignedSides.length === 0) {
    return { syncedCount: 0, syncedOutboxIds: new Set<string>() };
  }

  const emptyAssignedTeamIds = [...new Set(emptyAssignedSides.map((side) => side.teamId))];
  const activeEvents = await prisma.v1OutboxEvent.findMany({
    where: buildPendingResyncWhere(gameId, emptyAssignedTeamIds),
    select: { id: true },
  });
  if (activeEvents.length === 0) {
    return { syncedCount: 0, syncedOutboxIds: new Set<string>() };
  }

  const syncSide = options.syncSide ?? syncGameSideRoster;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let syncedCount = 0;

  for (const side of emptyAssignedSides) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const changed = await prisma.$transaction((tx) => syncSide(tx, { gameId, sideId: side.id }));
        if (changed) syncedCount += 1;
        break;
      } catch (error) {
        if (!isConcurrencyConflict(error) || attempt > 0) throw error;
        options.logger?.warn(
          `pending competition roster sync contended before start game=${gameId} side=${side.id}; retrying once`,
        );
        await waitMs(retryDelayMs);
      }
    }
  }

  return {
    syncedCount,
    syncedOutboxIds: new Set(activeEvents.map((event) => event.id)),
  };
}

/**
 * `withCommand('start')` 가 `v1_games` 행 잠금을 얻은 시점에, 유효 명단이 비어 있는 배정 사이드와
 * 사전 동기화 때 보지 못한 새 `COMPETITION_ROSTER_RESYNC` 아웃박스 이벤트가 커밋됐는지 확인한다
 * (READ COMMITTED 경합 방지).
 */
export async function hasUnseenPendingCompetitionRosterResync(
  tx: Prisma.TransactionClient,
  gameId: string,
  alreadySyncedOutboxIds: ReadonlySet<string>,
): Promise<boolean> {
  const game = await tx.v1Game.findUnique({
    where: { id: gameId },
    select: {
      state: true,
      teamMatchId: true,
      teamMatch: { select: { tournamentId: true, leagueId: true } },
      sides: { select: { id: true, teamId: true } },
      lineups: {
        where: { invalidatedAt: null },
        select: {
          sideId: true,
          revision: true,
          state: true,
          _count: { select: { participants: true } },
        },
      },
    },
  });
  if (
    game === null ||
    game.state !== V1GameState.SCHEDULED ||
    game.teamMatchId === null ||
    (game.teamMatch?.tournamentId ?? game.teamMatch?.leagueId ?? null) === null
  ) {
    return false;
  }

  const emptyAssignedTeamIds = [
    ...new Set(
      game.sides
        .filter((side): side is { id: string; teamId: string } => side.teamId !== null && isSideRosterEmpty(side.id, game.lineups))
        .map((side) => side.teamId),
    ),
  ];
  if (emptyAssignedTeamIds.length === 0) return false;

  const unseen = await tx.v1OutboxEvent.findFirst({
    where: buildPendingResyncWhere(gameId, emptyAssignedTeamIds, alreadySyncedOutboxIds),
    select: { id: true },
  });
  return unseen !== null;
}
