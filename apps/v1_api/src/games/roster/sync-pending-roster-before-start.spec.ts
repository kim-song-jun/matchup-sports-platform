import { ConflictException } from '@nestjs/common';
import { V1GameState, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { syncPendingCompetitionRostersBeforeStart } from './sync-pending-roster-before-start';

function buildPrisma(
  game: {
    state: V1GameState;
    teamMatchId: string | null;
    teamMatch: { tournamentId: string | null; leagueId: string | null } | null;
    sides: Array<{ id: string; teamId: string | null }>;
  } | null,
  pendingEvent: { id: string } | null = { id: 'evt-1' },
) {
  const tx = {} as Prisma.TransactionClient;
  const transaction = jest.fn(async (fn: (t: Prisma.TransactionClient) => Promise<boolean>) => fn(tx));
  const findFirstOutbox = jest.fn().mockResolvedValue(pendingEvent);
  const prisma = {
    v1Game: { findUnique: jest.fn().mockResolvedValue(game) },
    v1OutboxEvent: { findFirst: findFirstOutbox },
    $transaction: transaction,
  } as unknown as PrismaService;
  return { prisma, transaction, findFirstOutbox };
}

describe('syncPendingCompetitionRostersBeforeStart', () => {
  it('대기 중인 GAME 재동기화 이벤트가 있으면 배정 사이드만 시작 전에 동기화한다', async () => {
    const { prisma, transaction, findFirstOutbox } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [
        { id: 'side-home', teamId: 'team-h' },
        { id: 'side-away', teamId: null },
      ],
    });
    const syncSide = jest.fn().mockResolvedValue(true);

    const synced = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(synced).toBe(1);
    expect(findFirstOutbox).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(syncSide).toHaveBeenCalledWith(expect.anything(), { gameId: 'game-1', sideId: 'side-home' });
  });

  it('대기 중인 TEAM 재동기화 이벤트가 있으면 양 배정 사이드를 시작 전에 동기화한다', async () => {
    const { prisma, transaction, findFirstOutbox } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [
        { id: 'side-home', teamId: 'team-h' },
        { id: 'side-away', teamId: 'team-a' },
      ],
    });
    const syncSide = jest.fn().mockResolvedValue(true);

    const synced = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(synced).toBe(2);
    expect(findFirstOutbox).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { aggregateType: 'GAME', aggregateId: 'game-1' },
            { aggregateType: 'TEAM', aggregateId: { in: ['team-h', 'team-a'] } },
          ],
        }),
      }),
    );
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('대기 중인 COMPETITION_ROSTER_RESYNC 이벤트가 없으면 쓰기 트랜잭션을 열지 않는다', async () => {
    const { prisma, transaction, findFirstOutbox } = buildPrisma(
      {
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-1',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [
          { id: 'side-home', teamId: 'team-h' },
          { id: 'side-away', teamId: 'team-a' },
        ],
      },
      null,
    );
    const syncSide = jest.fn();

    const synced = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(synced).toBe(0);
    expect(findFirstOutbox).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
    expect(syncSide).not.toHaveBeenCalled();
  });

  it('친선 경기이거나 이미 시작된 경기는 아웃박스 조회 없이 건너뛴다', async () => {
    const friendly = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: null,
      teamMatch: null,
      sides: [{ id: 'side-home', teamId: 'team-h' }],
    });
    const live = buildPrisma({
      state: V1GameState.LIVE,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [{ id: 'side-home', teamId: 'team-h' }],
    });

    expect(await syncPendingCompetitionRostersBeforeStart(friendly.prisma, 'g-f')).toBe(0);
    expect(await syncPendingCompetitionRostersBeforeStart(live.prisma, 'g-l')).toBe(0);
    expect(friendly.findFirstOutbox).not.toHaveBeenCalled();
    expect(live.findFirstOutbox).not.toHaveBeenCalled();
    expect(friendly.transaction).not.toHaveBeenCalled();
    expect(live.transaction).not.toHaveBeenCalled();
  });

  it('워커와 잠금 경합(COMMAND_CONCURRENCY_CONFLICT)이면 경고 로그 후 1회 재시도한다', async () => {
    const { prisma } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [{ id: 'side-home', teamId: 'team-h' }],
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
    });
    const syncSide = jest.fn().mockRejectedValue(new Error('db_down'));

    await expect(
      syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { retryDelayMs: 0, syncSide }),
    ).rejects.toThrow('db_down');
  });
});
