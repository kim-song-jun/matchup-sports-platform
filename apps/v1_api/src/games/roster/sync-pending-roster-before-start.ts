import { ConflictException, type Logger } from '@nestjs/common';
import { V1GameState, V1OutboxStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { syncGameSideRoster } from './game-roster-sync';
import { COMPETITION_ROSTER_RESYNC_TYPE } from './roster-resync-events';

const DEFAULT_RETRY_DELAY_MS = 150;
const ACTIVE_ROSTER_RESYNC_STATUSES = [
  V1OutboxStatus.PENDING,
  V1OutboxStatus.RETRY,
  V1OutboxStatus.PROCESSING,
] as const;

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

function buildPendingResyncWhere(gameId: string, assignedTeamIds: readonly string[], excludeIds?: ReadonlySet<string>) {
  return {
    type: COMPETITION_ROSTER_RESYNC_TYPE,
    status: { in: [...ACTIVE_ROSTER_RESYNC_STATUSES] },
    ...(excludeIds && excludeIds.size > 0 ? { id: { notIn: [...excludeIds] } } : {}),
    OR: [
      { aggregateType: 'GAME', aggregateId: gameId },
      { aggregateType: 'TEAM', aggregateId: { in: [...assignedTeamIds] } },
    ],
  };
}

/**
 * 토너먼트 진출·대진 수정·참가 명단 변경 직후 바로 경기를 시작하면 비동기 워커(`COMPETITION_ROSTER_RESYNC`)가
 * 새 팀의 명단을 채우기 전에 `V1Game.state` 가 `LIVE` 로 바뀔 수 있다. 그러면 워커는 `SCHEDULED` 가
 * 아니라서 동기화를 건너뛰고 경기 명단이 빈 `DRAFT` 로 남는다.
 *
 * `executeCommand('start')` 가 `withCommand` 로 게임 행을 잠그기 **전에** 이 헬퍼를 먼저 돌려,
 * 이 경기 또는 배정 팀에 대해 대기·처리 중(`PENDING`/`RETRY`/`PROCESSING`)인 `COMPETITION_ROSTER_RESYNC`
 * 아웃박스 이벤트가 실제로 있을 때만 `syncGameSideRoster`(정본 잠금 순서
 * `v1_tournaments → fillEmptyLeagueRosters → v1_games`)로 배정 사이드를 동기화한다.
 * 이미 동기화한 아웃박스 id 집합을 돌려줘, `withCommand` 내부에서 새로 커밋된 이벤트를 구분할 수 있게 한다.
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

  const assignedSides = game.sides.filter((side): side is { id: string; teamId: string } => side.teamId !== null);
  if (assignedSides.length === 0) {
    return { syncedCount: 0, syncedOutboxIds: new Set<string>() };
  }

  const assignedTeamIds = [...new Set(assignedSides.map((side) => side.teamId))];
  const activeEvents = await prisma.v1OutboxEvent.findMany({
    where: buildPendingResyncWhere(gameId, assignedTeamIds),
    select: { id: true },
  });
  if (activeEvents.length === 0) {
    return { syncedCount: 0, syncedOutboxIds: new Set<string>() };
  }

  const syncSide = options.syncSide ?? syncGameSideRoster;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let syncedCount = 0;

  for (const side of assignedSides) {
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
 * `withCommand('start')` 가 `v1_games` 행 잠금을 얻은 시점에, 사전 동기화 때 보지 못한
 * 새 `COMPETITION_ROSTER_RESYNC` 아웃박스 이벤트가 커밋됐는지 확인한다(READ COMMITTED 경합 방지).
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
      sides: { select: { teamId: true } },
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

  const assignedTeamIds = [
    ...new Set(game.sides.map((side) => side.teamId).filter((teamId): teamId is string => teamId !== null)),
  ];
  if (assignedTeamIds.length === 0) return false;

  const unseen = await tx.v1OutboxEvent.findFirst({
    where: buildPendingResyncWhere(gameId, assignedTeamIds, alreadySyncedOutboxIds),
    select: { id: true },
  });
  return unseen !== null;
}
