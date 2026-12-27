import { ConflictException, type Logger } from '@nestjs/common';
import { V1GameState, V1OutboxStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { syncGameSideRoster } from './game-roster-sync';
import { COMPETITION_ROSTER_RESYNC_TYPE } from './roster-resync-events';

const DEFAULT_RETRY_DELAY_MS = 150;

export interface SyncPendingRostersBeforeStartOptions {
  readonly logger?: Pick<Logger, 'warn'>;
  readonly retryDelayMs?: number;
  readonly syncSide?: (tx: Prisma.TransactionClient, target: { gameId: string; sideId: string }) => Promise<boolean>;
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
 * 토너먼트 진출·대진 수정·참가 명단 변경 직후 바로 경기를 시작하면 비동기 워커(`COMPETITION_ROSTER_RESYNC`)가
 * 새 팀의 명단을 채우기 전에 `V1Game.state` 가 `LIVE` 로 바뀔 수 있다. 그러면 워커는 `SCHEDULED` 가
 * 아니라서 동기화를 건너뛰고 경기 명단이 빈 `DRAFT` 로 남는다.
 *
 * `executeCommand('start')` 가 `withCommand` 로 게임 행을 잠그기 **전에** 이 헬퍼를 먼저 돌려,
 * 이 경기 또는 배정 팀에 대해 대기 중인 `COMPETITION_ROSTER_RESYNC` 아웃박스 이벤트가 실제로 있을 때만
 * `syncGameSideRoster`(정본 잠금 순서 `v1_tournaments → fillEmptyLeagueRosters → v1_games`)로
 * 배정 사이드를 동기화한다. 대기 중인 재동기화 이벤트가 없으면 쓰기 트랜잭션을 열지 않아
 * 기존 초안·무라인업 시작 계약을 그대로 보존한다.
 */
export async function syncPendingCompetitionRostersBeforeStart(
  prisma: PrismaService,
  gameId: string,
  options: SyncPendingRostersBeforeStartOptions = {},
): Promise<number> {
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
    return 0;
  }

  const assignedSides = game.sides.filter((side): side is { id: string; teamId: string } => side.teamId !== null);
  if (assignedSides.length === 0) return 0;

  const assignedTeamIds = [...new Set(assignedSides.map((side) => side.teamId))];
  const pendingResync = await prisma.v1OutboxEvent.findFirst({
    where: {
      type: COMPETITION_ROSTER_RESYNC_TYPE,
      status: { in: [V1OutboxStatus.PENDING, V1OutboxStatus.RETRY] },
      OR: [
        { aggregateType: 'GAME', aggregateId: gameId },
        { aggregateType: 'TEAM', aggregateId: { in: assignedTeamIds } },
      ],
    },
    select: { id: true },
  });
  if (pendingResync === null) return 0;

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

  return syncedCount;
}
