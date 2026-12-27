import { ConflictException } from '@nestjs/common';
import { V1GameLineupState, V1GameState, V1OutboxStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  hasUnseenPendingCompetitionRosterResync,
  syncPendingCompetitionRostersBeforeStart,
} from './sync-pending-roster-before-start';

type TestLineup = {
  id: string;
  sideId: string;
  revision: number;
  state: V1GameLineupState;
};

function emptyDraft(sideId: string, revision = 1): TestLineup {
  return { id: `lineup-${sideId}-r${revision}`, sideId, revision, state: V1GameLineupState.DRAFT };
}

function buildPrisma(
  game: {
    state: V1GameState;
    teamMatchId: string | null;
    teamMatch: { tournamentId: string | null; leagueId: string | null } | null;
    sides: Array<{ id: string; teamId: string | null }>;
    lineups?: TestLineup[];
  } | null,
  options: {
    activeEvents?: Array<{ id: string }>;
    populatedLineupIds?: string[];
  } = {},
) {
  const tx = {} as Prisma.TransactionClient;
  const transaction = jest.fn(async (fn: (t: Prisma.TransactionClient) => Promise<boolean>) => fn(tx));
  const findManyOutbox = jest.fn().mockResolvedValue(options.activeEvents ?? [{ id: 'evt-1' }]);
  const populatedLineupIds = new Set(options.populatedLineupIds ?? []);
  const findManyParticipants = jest.fn(async (args?: { where?: { lineupId?: { in?: string[] } } }) => {
    const requested = args?.where?.lineupId?.in ?? [];
    return requested.filter((id) => populatedLineupIds.has(id)).map((lineupId) => ({ lineupId }));
  });
  const resolvedGame =
    game === null
      ? null
      : {
          ...game,
          lineups: game.lineups ?? game.sides.map((side) => emptyDraft(side.id)),
        };
  const prisma = {
    v1Game: { findUnique: jest.fn().mockResolvedValue(resolvedGame) },
    v1GameParticipant: { findMany: findManyParticipants },
    v1OutboxEvent: { findMany: findManyOutbox },
    $transaction: transaction,
  } as unknown as PrismaService;
  return { prisma, transaction, findManyOutbox };
}

describe('syncPendingCompetitionRostersBeforeStart', () => {
  it('대기 중인 GAME 재동기화 이벤트가 있으면 명단이 비어 있는 배정 사이드만 시작 전에 동기화한다', async () => {
    const { prisma, transaction, findManyOutbox } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [
        { id: 'side-home', teamId: 'team-h' },
        { id: 'side-away', teamId: null },
      ],
    });
    const syncSide = jest.fn().mockResolvedValue(true);

    const result = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(result.syncedCount).toBe(1);
    expect([...result.syncedOutboxIds]).toEqual(['evt-1']);
    expect(findManyOutbox).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(syncSide).toHaveBeenCalledWith(expect.anything(), { gameId: 'game-1', sideId: 'side-home' });
  });

  it('이미 참가자가 채워진 초안 사이드는 TEAM 아웃박스가 있어도 재동기화로 참가자 id를 교체하지 않고 빈 사이드만 채운다', async () => {
    const homeLineup = emptyDraft('side-home', 1);
    const awayLineup = emptyDraft('side-away', 2);
    const { prisma, transaction, findManyOutbox } = buildPrisma(
      {
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-1',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [
          { id: 'side-home', teamId: 'team-h' },
          { id: 'side-away', teamId: 'team-a' },
        ],
        lineups: [homeLineup, awayLineup],
      },
      { populatedLineupIds: [homeLineup.id] },
    );
    const syncSide = jest.fn().mockResolvedValue(true);

    const result = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(result.syncedCount).toBe(1);
    expect(findManyOutbox).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          OR: [
            { aggregateType: 'GAME', aggregateId: 'game-1' },
            { aggregateType: 'TEAM', aggregateId: { in: ['team-a'] } },
          ],
        }),
      }),
    );
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(syncSide).toHaveBeenCalledWith(expect.anything(), { gameId: 'game-1', sideId: 'side-away' });
  });

  it('양 사이드 모두 이미 참가자가 채워져 있으면 아웃박스 조회나 쓰기 트랜잭션을 열지 않는다', async () => {
    const homeLineup = emptyDraft('side-home', 1);
    const awayLineup = emptyDraft('side-away', 1);
    const { prisma, transaction, findManyOutbox } = buildPrisma(
      {
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-1',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [
          { id: 'side-home', teamId: 'team-h' },
          { id: 'side-away', teamId: 'team-a' },
        ],
        lineups: [homeLineup, awayLineup],
      },
      { populatedLineupIds: [homeLineup.id, awayLineup.id] },
    );
    const syncSide = jest.fn();

    const result = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(result.syncedCount).toBe(0);
    expect(findManyOutbox).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(syncSide).not.toHaveBeenCalled();
  });

  it('PENDING·RETRY 뿐 아니라 워커가 claim 한 PROCESSING 재동기화 이벤트도 포함해 동기화한다', async () => {
    const { prisma, transaction, findManyOutbox } = buildPrisma({
      state: V1GameState.SCHEDULED,
      teamMatchId: 'tm-1',
      teamMatch: { tournamentId: 't-1', leagueId: null },
      sides: [
        { id: 'side-home', teamId: 'team-h' },
        { id: 'side-away', teamId: 'team-a' },
      ],
    });
    const syncSide = jest.fn().mockResolvedValue(true);

    const result = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(result.syncedCount).toBe(2);
    expect(findManyOutbox).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: [V1OutboxStatus.PENDING, V1OutboxStatus.RETRY, V1OutboxStatus.PROCESSING] },
          OR: [
            { aggregateType: 'GAME', aggregateId: 'game-1' },
            { aggregateType: 'TEAM', aggregateId: { in: ['team-h', 'team-a'] } },
          ],
        }),
      }),
    );
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it('대기·처리 중인 COMPETITION_ROSTER_RESYNC 이벤트가 없으면 쓰기 트랜잭션을 열지 않는다', async () => {
    const { prisma, transaction, findManyOutbox } = buildPrisma(
      {
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-1',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [
          { id: 'side-home', teamId: 'team-h' },
          { id: 'side-away', teamId: 'team-a' },
        ],
      },
      { activeEvents: [] },
    );
    const syncSide = jest.fn();

    const result = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', { syncSide });

    expect(result.syncedCount).toBe(0);
    expect(result.syncedOutboxIds.size).toBe(0);
    expect(findManyOutbox).toHaveBeenCalledTimes(1);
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

    expect((await syncPendingCompetitionRostersBeforeStart(friendly.prisma, 'g-f')).syncedCount).toBe(0);
    expect((await syncPendingCompetitionRostersBeforeStart(live.prisma, 'g-l')).syncedCount).toBe(0);
    expect(friendly.findManyOutbox).not.toHaveBeenCalled();
    expect(live.findManyOutbox).not.toHaveBeenCalled();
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

    const result = await syncPendingCompetitionRostersBeforeStart(prisma, 'game-1', {
      logger: { warn },
      retryDelayMs: 0,
      syncSide,
    });

    expect(result.syncedCount).toBe(1);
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

describe('hasUnseenPendingCompetitionRosterResync', () => {
  it('빈 배정 사이드와 함께 새로 커밋된 아웃박스 이벤트가 보이면 true 를 돌려주고, 참가자가 이미 채워져 있으면 false 를 돌려준다', async () => {
    const emptyLineup = emptyDraft('side-home', 2);
    const populatedLineup = emptyDraft('side-home', 1);
    const findFirst = jest.fn().mockResolvedValueOnce({ id: 'evt-new' }).mockResolvedValueOnce(null);
    const findManyParticipants = jest
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ lineupId: populatedLineup.id }]);
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce({
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-1',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [{ id: 'side-home', teamId: 'team-h' }],
        lineups: [emptyLineup],
      })
      .mockResolvedValueOnce({
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-1',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [{ id: 'side-home', teamId: 'team-h' }],
        lineups: [emptyLineup],
      })
      .mockResolvedValueOnce({
        state: V1GameState.SCHEDULED,
        teamMatchId: 'tm-1',
        teamMatch: { tournamentId: 't-1', leagueId: null },
        sides: [{ id: 'side-home', teamId: 'team-h' }],
        lineups: [populatedLineup],
      });
    const tx = {
      v1Game: { findUnique },
      v1GameParticipant: { findMany: findManyParticipants },
      v1OutboxEvent: { findFirst },
    } as unknown as Prisma.TransactionClient;

    expect(await hasUnseenPendingCompetitionRosterResync(tx, 'game-1', new Set(['evt-old']))).toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { notIn: ['evt-old'] },
          status: { in: [V1OutboxStatus.PENDING, V1OutboxStatus.RETRY, V1OutboxStatus.PROCESSING] },
        }),
      }),
    );
    expect(await hasUnseenPendingCompetitionRosterResync(tx, 'game-1', new Set(['evt-old', 'evt-new']))).toBe(false);
    expect(await hasUnseenPendingCompetitionRosterResync(tx, 'game-1', new Set())).toBe(false);
    expect(findFirst).toHaveBeenCalledTimes(2);
  });
});
