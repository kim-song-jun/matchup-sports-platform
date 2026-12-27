import { ConflictException, type Logger } from '@nestjs/common';
import { V1GameLineupState, V1GameState, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { syncGameSideRoster } from './game-roster-sync';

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
 * 토너먼트 진출·대진 수정 직후 바로 경기를 시작하면 비동기 워커(`COMPETITION_ROSTER_RESYNC`)가
 * 새 팀의 명단을 채우기 전에 `V1Game.state` 가 `LIVE` 로 바뀔 수 있다. 그러면 워커는 `SCHEDULED` 가
 * 아니라서 동기화를 건너뛰고 경기 명단이 빈 `DRAFT` 로 남는다.
 *
 * `executeCommand('start')` 가 `withCommand` 로 게임 행을 잠그기 **전에** 이 헬퍼를 먼저 돌려,
 * 대회·리그 시작 전 경기 중 제출본(`SUBMITTED`/`LOCKED`)이 아직 없는 배정 사이드만
 * `syncGameSideRoster`(정본 잠금 순서 `v1_tournaments → fillEmptyLeagueRosters → v1_games`)로
 * 동기화한다. 이미 제출본이 있으면 쓰기 트랜잭션을 열지 않는다.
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
      lineups: {
        where: { invalidatedAt: null },
        select: { sideId: true, state: true },
      },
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

  const submittedSideIds = new Set(
    game.lineups
      .filter((lineup) => lineup.state === V1GameLineupState.SUBMITTED || lineup.state === V1GameLineupState.LOCKED)
      .map((lineup) => lineup.sideId),
  );
  const pendingSideIds = game.sides
    .filter((side) => side.teamId !== null && !submittedSideIds.has(side.id))
    .map((side) => side.id);

  if (pendingSideIds.length === 0) return 0;

  const syncSide = options.syncSide ?? syncGameSideRoster;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let syncedCount = 0;

  for (const sideId of pendingSideIds) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const changed = await prisma.$transaction((tx) => syncSide(tx, { gameId, sideId }));
        if (changed) syncedCount += 1;
        break;
      } catch (error) {
        if (!isConcurrencyConflict(error)) throw error;
        if (attempt === 0) {
          options.logger?.warn(
            `pending competition roster sync contended before start game=${gameId} side=${sideId}; retrying once`,
          );
          await waitMs(retryDelayMs);
          continue;
        }
        options.logger?.warn(
          `pending competition roster sync remained contended before start game=${gameId} side=${sideId}; continuing to start`,
        );
      }
    }
  }

  return syncedCount;
}
