import { Prisma, V1GameSideKey, V1GameSourceType, V1VisibilityMode } from '@prisma/client';
import { persistCanonicalGameAggregate } from './game-source-aggregate';

describe('persistCanonicalGameAggregate', () => {
  it('batches side, lineup, participant, and period inserts via createManyAndReturn and invokes onIdentity per linked participant', async () => {
    const tx = {
      v1Game: {
        create: jest.fn(async () => ({
          id: 'game-1',
          sourceType: V1GameSourceType.TEAM_MATCH,
          teamMatchId: 'tm-1',
          competitionConfigVersionId: 'cfg-1',
          state: 'SCHEDULED',
          version: 0,
        })),
      },
      v1GameSide: {
        create: jest.fn(),
        createManyAndReturn: jest.fn(async ({ data }: { data: Array<{ sideKey: V1GameSideKey }> }) =>
          data.map((row, index) => ({ id: `side-${index + 1}`, sideKey: row.sideKey })),
        ),
      },
      v1GameLineup: {
        create: jest.fn(),
        createManyAndReturn: jest.fn(async ({ data }: { data: Array<{ sideId: string }> }) =>
          data.map((row, index) => ({ id: `lineup-${index + 1}`, sideId: row.sideId })),
        ),
      },
      v1GameParticipant: {
        create: jest.fn(),
        createManyAndReturn: jest.fn(async ({ data }: { data: Array<{ userId?: string }> }) =>
          data.map((row, index) => ({ id: `part-${index + 1}`, userId: row.userId ?? null })),
        ),
      },
      v1GamePeriod: {
        createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
      },
      v1GameVisibilityPolicy: {
        create: jest.fn(async () => ({})),
      },
    };
    const identities: Array<{ participantId: string; userId: string }> = [];

    const game = await persistCanonicalGameAggregate(
      tx as unknown as Prisma.TransactionClient,
      {
        sourceType: V1GameSourceType.TEAM_MATCH,
        sourceId: 'tm-1',
        competitionConfigVersionId: 'cfg-1',
        sides: [
          { sideKey: 'HOME', teamId: 'team-home', displayNameSnapshot: '홈팀' },
          { sideKey: 'AWAY', teamId: 'team-away', displayNameSnapshot: '어웨이팀' },
        ],
        participants: [
          { sideKey: 'HOME', userId: 'u-1', displayNameSnapshot: '김일', jerseyNumber: 7 },
          { sideKey: 'HOME', displayNameSnapshot: '게스트' },
          { sideKey: 'AWAY', userId: 'u-2', displayNameSnapshot: '박이', position: 'GK' },
        ],
        periodCount: 2,
        visibilityMode: V1VisibilityMode.LIVE,
      },
      async (participantId, userId) => {
        identities.push({ participantId, userId });
      },
    );

    expect(game.id).toBe('game-1');
    expect(tx.v1GameSide.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(tx.v1GameSide.create).not.toHaveBeenCalled();
    expect(tx.v1GameLineup.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(tx.v1GameLineup.create).not.toHaveBeenCalled();
    expect(tx.v1GameParticipant.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(tx.v1GameParticipant.create).not.toHaveBeenCalled();
    expect(tx.v1GameParticipant.createManyAndReturn).toHaveBeenCalledWith({
      data: [
        {
          gameId: 'game-1',
          sideId: 'side-1',
          lineupId: 'lineup-1',
          userId: 'u-1',
          displayNameSnapshot: '김일',
          jerseyNumber: 7,
          position: undefined,
        },
        {
          gameId: 'game-1',
          sideId: 'side-1',
          lineupId: 'lineup-1',
          userId: undefined,
          displayNameSnapshot: '게스트',
          jerseyNumber: undefined,
          position: undefined,
        },
        {
          gameId: 'game-1',
          sideId: 'side-2',
          lineupId: 'lineup-2',
          userId: 'u-2',
          displayNameSnapshot: '박이',
          jerseyNumber: undefined,
          position: 'GK',
        },
      ],
      select: { id: true, userId: true },
    });
    expect(identities).toEqual([
      { participantId: 'part-1', userId: 'u-1' },
      { participantId: 'part-3', userId: 'u-2' },
    ]);
    expect(tx.v1GamePeriod.createMany).toHaveBeenCalledWith({
      data: [
        { gameId: 'game-1', number: 1 },
        { gameId: 'game-1', number: 2 },
      ],
    });
    expect(tx.v1GameVisibilityPolicy.create).toHaveBeenCalledWith({
      data: { gameId: 'game-1', mode: V1VisibilityMode.LIVE },
    });
  });

  it('rejects non-TEAM_MATCH source types and participants referencing missing sides before inserting rows', async () => {
    const tx = {
      v1Game: { create: jest.fn(async () => ({ id: 'game-1' })) },
      v1GameSide: {
        createManyAndReturn: jest.fn(async () => [{ id: 'side-1', sideKey: 'HOME' }]),
      },
      v1GameLineup: {
        createManyAndReturn: jest.fn(async () => [{ id: 'lineup-1', sideId: 'side-1' }]),
      },
      v1GameParticipant: { createManyAndReturn: jest.fn() },
      v1GamePeriod: { createMany: jest.fn() },
      v1GameVisibilityPolicy: { create: jest.fn() },
    };

    await expect(
      persistCanonicalGameAggregate(tx as unknown as Prisma.TransactionClient, {
        sourceType: 'INVALID' as typeof V1GameSourceType.TEAM_MATCH,
        sourceId: 'tm-1',
        competitionConfigVersionId: 'cfg-1',
        sides: [],
        participants: [],
        periodCount: 0,
        visibilityMode: V1VisibilityMode.LIVE,
      }),
    ).rejects.toThrow('CANONICAL_GAME_SOURCE_REQUIRED');

    await expect(
      persistCanonicalGameAggregate(tx as unknown as Prisma.TransactionClient, {
        sourceType: V1GameSourceType.TEAM_MATCH,
        sourceId: 'tm-1',
        competitionConfigVersionId: 'cfg-1',
        sides: [{ sideKey: 'HOME', displayNameSnapshot: '홈팀' }],
        participants: [{ sideKey: 'AWAY', displayNameSnapshot: '없는쪽' }],
        periodCount: 0,
        visibilityMode: V1VisibilityMode.LIVE,
      }),
    ).rejects.toThrow('PARTICIPANT_INVALID');
    expect(tx.v1GameParticipant.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('skips participant and period batch inserts when counts are zero', async () => {
    const tx = {
      v1Game: { create: jest.fn(async () => ({ id: 'game-empty' })) },
      v1GameSide: {
        createManyAndReturn: jest.fn(async () => [{ id: 'side-1', sideKey: 'HOME' }]),
      },
      v1GameLineup: {
        createManyAndReturn: jest.fn(async () => [{ id: 'lineup-1', sideId: 'side-1' }]),
      },
      v1GameParticipant: { createManyAndReturn: jest.fn() },
      v1GamePeriod: { createMany: jest.fn() },
      v1GameVisibilityPolicy: { create: jest.fn(async () => ({})) },
    };

    await persistCanonicalGameAggregate(tx as unknown as Prisma.TransactionClient, {
      sourceType: V1GameSourceType.TEAM_MATCH,
      sourceId: 'tm-empty',
      competitionConfigVersionId: 'cfg-1',
      sides: [{ sideKey: 'HOME', displayNameSnapshot: '홈팀' }],
      participants: [],
      periodCount: 0,
      visibilityMode: V1VisibilityMode.STATUS_ONLY,
    });

    expect(tx.v1GameParticipant.createManyAndReturn).not.toHaveBeenCalled();
    expect(tx.v1GamePeriod.createMany).not.toHaveBeenCalled();
  });
});
