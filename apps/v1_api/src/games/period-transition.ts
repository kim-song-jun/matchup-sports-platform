import { ConflictException } from '@nestjs/common';
import { V1GamePeriodState, V1GameState, type Prisma, type V1Game } from '@prisma/client';
import { parsePeriodDurations } from '../tournaments/competition-config/competition-config.parse';
import type { GameMutationResult } from './games.types';

/** `currentNumber` 피리어드 다음이 첫 연장인가. */
export async function entersExtraTime(tx: Prisma.TransactionClient, gameId: string, currentNumber: number) {
  const game = await tx.v1Game.findUnique({ where: { id: gameId }, select: { competitionConfig: { select: { periods: true } } } });
  const periods = parsePeriodDurations(game?.competitionConfig.periods);
  return periods?.[currentNumber]?.extraTime === true && periods[currentNumber - 1]?.extraTime !== true;
}

/** Caller holds the canonical game row lock and owns authorization, idempotency and audit. */
export async function endLiveGamePeriod(
  tx: Prisma.TransactionClient,
  game: Pick<V1Game, 'id' | 'state'>,
  durableCommandId: string,
): Promise<GameMutationResult> {
  if (game.state !== V1GameState.LIVE) {
    throw new ConflictException({
      code: 'PERIOD_NOT_STARTED',
      message: '경기가 진행 중이어야 피리어드를 종료할 수 있어요',
    });
  }
  const current = await tx.v1GamePeriod.findFirst({
    where: { gameId: game.id, state: V1GamePeriodState.LIVE },
  });
  if (current === null) {
    throw new ConflictException({ code: 'PERIOD_NOT_STARTED', message: '진행 중인 피리어드가 없어요' });
  }
  const next = await tx.v1GamePeriod.findFirst({
    where: { gameId: game.id, number: current.number + 1 },
  });
  await tx.v1GamePeriod.update({
    where: { id: current.id },
    data: { state: V1GamePeriodState.ENDED, endedAt: new Date() },
  });
  // 정규 → 연장 경계는 SCHEDULED 로 둔다. 연장은 그때 동점이어야 열리므로 `start-period` 가 판정한다.
  if (next !== null && !(await entersExtraTime(tx, game.id, current.number))) {
    await tx.v1GamePeriod.update({ where: { id: next.id }, data: { state: V1GamePeriodState.HALFTIME } });
  }
  const updated = await tx.v1Game.update({ where: { id: game.id }, data: { version: { increment: 1 } } });
  return {
    gameId: updated.id, state: updated.state, version: updated.version, durableCommandId, replayed: false,
  };
}
