import type { Prisma } from '@prisma/client';
import {
  attachHydratedGameRecords,
  getGameResultHydrationNeed,
  hydrateTournamentGameRecords,
  type HydratableTournamentGame,
} from './hydrate-tournament-game-records';

function makeGame(overrides: Partial<HydratableTournamentGame> = {}): HydratableTournamentGame {
  return {
    id: 'game-1',
    sides: [
      { id: 'side-home', sideKey: 'HOME' },
      { id: 'side-away', sideKey: 'AWAY' },
    ],
    currentOfficialRevision: null,
    ...overrides,
  };
}

function officialRevision(overrides: Record<string, unknown> = {}) {
  return {
    id: 'rev-1',
    state: 'OFFICIAL',
    score: { home: 2, away: 1 },
    goalEvents: null as Prisma.JsonValue | null,
    outcomeReason: 'NORMAL',
    outcomeNote: null,
    tournamentResultLineages: [],
    officialAt: new Date('2026-10-01T00:00:00.000Z'),
    createdAt: new Date('2026-10-01T00:00:00.000Z'),
    updatedAt: new Date('2026-10-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('hydrate-tournament-game-records', () => {
  describe('getGameResultHydrationNeed', () => {
    it('skips both participants and events when there is no official revision or revision is VOID', () => {
      expect(getGameResultHydrationNeed(null)).toEqual({ needsParticipants: false, needsEvents: false });
      expect(getGameResultHydrationNeed(makeGame())).toEqual({ needsParticipants: false, needsEvents: false });
      expect(
        getGameResultHydrationNeed(makeGame({ currentOfficialRevision: officialRevision({ state: 'VOID' }) })),
      ).toEqual({ needsParticipants: false, needsEvents: false });
    });

    it('skips both when goalEvents is empty array or guest-only scorers', () => {
      expect(
        getGameResultHydrationNeed(makeGame({ currentOfficialRevision: officialRevision({ goalEvents: [] }) })),
      ).toEqual({ needsParticipants: false, needsEvents: false });
      expect(
        getGameResultHydrationNeed(
          makeGame({
            currentOfficialRevision: officialRevision({
              goalEvents: [
                {
                  id: 'g1',
                  sideId: 'side-home',
                  participantId: null,
                  minute: 12,
                  period: 1,
                  ownGoal: false,
                  playerNameSnapshot: '게스트',
                },
              ],
            }),
          }),
        ),
      ).toEqual({ needsParticipants: false, needsEvents: false });
    });

    it('requests only participants (no events) when goalEvents supplies scorers with participantId', () => {
      expect(
        getGameResultHydrationNeed(
          makeGame({
            currentOfficialRevision: officialRevision({
              goalEvents: [
                {
                  id: 'g1',
                  sideId: 'side-home',
                  participantId: 'p1',
                  minute: 12,
                  period: 1,
                  ownGoal: false,
                  playerNameSnapshot: null,
                },
              ],
            }),
          }),
        ),
      ).toEqual({ needsParticipants: true, needsEvents: false });
    });

    it('requests both participants and events when goalEvents is null (legacy fallback)', () => {
      expect(
        getGameResultHydrationNeed(makeGame({ currentOfficialRevision: officialRevision({ goalEvents: null }) })),
      ).toEqual({ needsParticipants: true, needsEvents: true });
    });
  });

  describe('hydrateTournamentGameRecords', () => {
    it('executes zero queries when all games are SCHEDULED / non-official / guest-only goalEvents', async () => {
      const db = {
        v1GameParticipant: { findMany: jest.fn() },
        v1GameEvent: { findMany: jest.fn() },
      };

      const result = await hydrateTournamentGameRecords(db as never, [
        makeGame({ id: 'g-sched' }),
        makeGame({ id: 'g-void', currentOfficialRevision: officialRevision({ state: 'VOID' }) }),
        makeGame({ id: 'g-empty-goals', currentOfficialRevision: officialRevision({ goalEvents: [] }) }),
      ]);

      expect(result.size).toBe(0);
      expect(db.v1GameParticipant.findMany).not.toHaveBeenCalled();
      expect(db.v1GameEvent.findMany).not.toHaveBeenCalled();
    });

    it('batches participants and events across only the games that require them', async () => {
      const db = {
        v1GameParticipant: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'p-1', gameId: 'g-snap', sideId: 'side-home', userId: 'u-1', displayNameSnapshot: '김선수' },
            { id: 'p-2', gameId: 'g-legacy', sideId: 'side-away', userId: 'u-2', displayNameSnapshot: '박선수' },
          ]),
        },
        v1GameEvent: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'ev-1',
              gameId: 'g-legacy',
              type: 'GOAL',
              sideId: 'side-away',
              participantId: 'p-2',
              clockMs: 120_000,
              reversesEventId: null,
              payload: null,
              sequence: 1,
              correctsEventId: null,
            },
          ]),
        },
      };

      const snapGame = makeGame({
        id: 'g-snap',
        currentOfficialRevision: officialRevision({
          goalEvents: [
            { id: 'g1', sideId: 'side-home', participantId: 'p-1', minute: 10, period: 1, ownGoal: false, playerNameSnapshot: null },
          ],
        }),
      });
      const legacyGame = makeGame({
        id: 'g-legacy',
        currentOfficialRevision: officialRevision({ goalEvents: null }),
      });
      const scheduledGame = makeGame({ id: 'g-sched', currentOfficialRevision: null });

      const hydratedByGameId = await hydrateTournamentGameRecords(db as never, [scheduledGame, snapGame, legacyGame]);

      expect(db.v1GameParticipant.findMany).toHaveBeenCalledTimes(1);
      expect(db.v1GameParticipant.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { gameId: { in: ['g-snap', 'g-legacy'] } },
        }),
      );
      expect(db.v1GameEvent.findMany).toHaveBeenCalledTimes(1);
      expect(db.v1GameEvent.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ gameId: { in: ['g-legacy'] } }),
        }),
      );

      expect(attachHydratedGameRecords(scheduledGame, hydratedByGameId)).toBe(scheduledGame);
      expect(attachHydratedGameRecords(snapGame, hydratedByGameId)).toMatchObject({
        participants: [{ id: 'p-1', userId: 'u-1', displayNameSnapshot: '김선수' }],
      });
      expect(attachHydratedGameRecords(snapGame, hydratedByGameId).events).toBeUndefined();
      expect(attachHydratedGameRecords(legacyGame, hydratedByGameId)).toMatchObject({
        participants: [{ id: 'p-2', userId: 'u-2', displayNameSnapshot: '박선수' }],
        events: [{ id: 'ev-1', participantId: 'p-2', clockMs: 120_000 }],
      });
    });
  });
});
