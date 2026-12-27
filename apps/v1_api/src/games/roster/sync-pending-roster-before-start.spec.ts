import { ConflictException } from '@nestjs/common';
import { V1GameLineupState, V1GameState, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { syncPendingCompetitionRostersBeforeStart } from './sync-pending-roster-before-start';

function buildPrisma(game: {
  state: V1GameState;
  teamMatchId: string | null;
  teamMatch: { tournamentId: string | null; leagueId: string | null } | null;
  sides: Array<{ id: string; teamId: string | null }>;
  lineups: Array<{ sideId: string; state: V1GameLineupState }>;
} | null) {
  const tx = {} as Prisma.TransactionClient;
  const transaction = jest.fn(async (fn: (t: Prisma.TransactionClient) => Promise<boolean>) => fn(tx));
  const prisma = {
    v1Game: { findUnique: jest.fn().mockResolvedValue(game) },
    $transaction: transaction,
  } as unknown as PrismaService;
  return { prisma, transaction };
}

describe('syncPendingCompetitionRostersBeforeStart', () => {
  it('대회 시작 전 경기에서 제출본이 없는 배정 사이드만 시작 전에 동기화한다', async () => {
    const { prisma, transaction } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [
        { id: 'side-home', teamId: 'team-h' },
        { id: 'side-away', teamId: 'team-a' },
      ],
      lineups: [
        { sideId: 'side-home', state: V1GameLineupState.DRAFT },
        { sideId: 'side-away', state: V1GameLineupState.SUBMITTED },
      ],
    });
    const syncSide = jest.fn().mockResolvedValue(true);

    const synced = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(synced).toBe(1);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(syncSide).toHaveBeenCalledWith(expect.anything(), { gameId: 'game-1', sideId: 'side-home' });
  });

  it('양 사이드 모두 이미 SUBMITTED/LOCKED 면 쓰기 트랜잭션을 열지 않는다', async () => {
    const { prisma, transaction } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [
        { id: 'side-home', teamId: 'team-h' },
        { id: 'side-away', teamId: 'team-a' },
      ],
      lineups: [
        { sideId: 'side-home', state: V1GameLineupState.SUBMITTED },
        { sideId: 'side-away', state: V1GameLineupState.LOCKED },
      ],
    });
    const syncSide = jest.fn().mockResolvedValue(true);

    const synced = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(synced).toBe(0);
    expect(transaction).not.toHaveBeenCalled();
    expect(syncSide).not.toHaveBeenCalled();
  });

  it('친선 경기이거나 이미 시작된 경기는 건너뛴다', async () => {
    for (const game of [
      {
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-friendly',
        teamMatch: { tournamentId: null, leagueId: null },
        sides: [{ id: 'side-home', teamId: 'team-h' }],
        lineups: [{ sideId: 'side-home', state: V1GameLineupState.DRAFT }],
      },
      {
        state: V1GameState.LIVE,
        teamMatchId: 'tm-live',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [{ id: 'side-home', teamId: 'team-h' }],
        lineups: [{ sideId: 'side-home', state: V1GameLineupState.DRAFT }],
      },
    ]) {
      const { prisma, transaction } = buildPrisma(game);
      const syncSide = jest.fn().mockResolvedValue(true);
      await expect(syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide })).resolves.toBe(0);
      expect(transaction).not.toHaveBeenCalled();
    }
  });

  it('워커와 잠금 경합(COMMAND_CONCURRENCY_CONFLICT)이면 경고 로그 후 1회 재시도한다', async () => {
    const { prisma } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [{ id: 'side-home', teamId: 'team-h' }],
      lineups: [{ sideId: 'side-home', state: V1GameLineupState.DRAFT }],
    });
    const warn = jest.fn();
    const syncSide = jest
      .fn()
      .mockRejectedValueOnce(new ConflictException({ code: 'COMMAND_CONCURRENCY_CONFLICT', message: 'busy' }))
      .mockResolvedValueOnce(true);

    const synced = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', {
      logger: { warn },
      retryDelayMs: 0,
      syncSide,
    });

    expect(synced).toBe(1);
    expect(syncSide).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('재시도 뒤에도 잠금 경합이 계속되면 빈 명단으로 시작하지 않도록 ConflictException 을 전파한다', async () => {
    const { prisma } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [{ id: 'side-home', teamId: 'team-h' }],
      lineups: [{ sideId: 'side-home', state: V1GameLineupState.DRAFT }],
    });
    const warn = jest.fn();
    const conflict = new ConflictException({ code: 'COMMAND_CONCURRENCY_CONFLICT', message: 'busy' });
    const syncSide = jest.fn().mockRejectedValue(conflict);

    await expect(
      syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', {
        logger: { warn },
        retryDelayMs: 0,
        syncSide,
      }),
    ).rejects.toBe(conflict);
    expect(syncSide).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('경합 외의 DB 오류는 삼키지 않고 전파한다', async () => {
    const { prisma } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [{ id: 'side-home', teamId: 'team-h' }],
      lineups: [{ sideId: 'side-home', state: V1GameLineupState.DRAFT }],
    });
    const syncSide = jest.fn().mockRejectedValue(new Error('db_down'));

    await expect(
      syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { retryDelayMs: 0, syncSide }),
    ).rejects.toThrow('db_down');
  });
});
