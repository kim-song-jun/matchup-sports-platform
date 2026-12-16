import type { Prisma } from '@prisma/client';
import { TIME_CORRECTION_ROW_FILTER } from '../games/core/event-time-corrections';
import {
  parseTournamentFixtureOfficialScore,
  parseTournamentFixtureRevisionGoals,
  type TournamentFixtureGoalEventRow,
} from './tournament-fixture-official-result';

export type GameParticipantRecord = {
  id: string;
  sideId: string;
  userId: string | null;
  displayNameSnapshot: string;
};

export type HydratableTournamentGame = {
  id?: string;
  sides: readonly { id: string; sideKey: 'HOME' | 'AWAY' }[];
  participants?: readonly GameParticipantRecord[];
  events?: readonly TournamentFixtureGoalEventRow[];
  currentOfficialRevision: {
    id: string;
    state: string;
    score: Prisma.JsonValue;
    goalEvents?: Prisma.JsonValue | null;
    outcomeReason?: string | null;
    outcomeNote?: string | null;
    tournamentResultLineages?: readonly { note: string | null }[];
    officialAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
};

export type HydratedGameRecords = {
  participants?: readonly GameParticipantRecord[];
  events?: readonly TournamentFixtureGoalEventRow[];
};

export type GameHydrationNeed = {
  needsParticipants: boolean;
  needsEvents: boolean;
};

type GameRecordReader = Pick<Prisma.TransactionClient, 'v1GameParticipant' | 'v1GameEvent'>;

export function getGameResultHydrationNeed(
  game: Pick<HydratableTournamentGame, 'currentOfficialRevision'> | null | undefined,
): GameHydrationNeed {
  const revision = game?.currentOfficialRevision;
  if (!game || !revision || revision.state !== 'OFFICIAL') {
    return { needsParticipants: false, needsEvents: false };
  }
  if (parseTournamentFixtureOfficialScore(revision.score) === null) {
    return { needsParticipants: false, needsEvents: false };
  }
  const revisionGoals = parseTournamentFixtureRevisionGoals(revision.goalEvents);
  if (revisionGoals === null) {
    return { needsParticipants: true, needsEvents: true };
  }
  return {
    needsParticipants: revisionGoals.some((goal) => goal.participantId !== null),
    needsEvents: false,
  };
}

export async function hydrateTournamentGameRecords(
  db: GameRecordReader,
  games: ReadonlyArray<HydratableTournamentGame | null | undefined>,
): Promise<Map<string, HydratedGameRecords>> {
  const participantGameIds: string[] = [];
  const eventGameIds: string[] = [];

  for (const game of games) {
    if (!game || typeof game.id !== 'string') continue;
    const need = getGameResultHydrationNeed(game);
    if (need.needsParticipants && game.participants === undefined) {
      participantGameIds.push(game.id);
    }
    if (need.needsEvents && game.events === undefined) {
      eventGameIds.push(game.id);
    }
  }

  const uniqueParticipantGameIds = [...new Set(participantGameIds)];
  const uniqueEventGameIds = [...new Set(eventGameIds)];
  const byGameId = new Map<string, HydratedGameRecords>();
  if (uniqueParticipantGameIds.length === 0 && uniqueEventGameIds.length === 0) {
    return byGameId;
  }

  const [participantRows, eventRows] = await Promise.all([
    uniqueParticipantGameIds.length === 0
      ? Promise.resolve([])
      : db.v1GameParticipant.findMany({
          where: { gameId: { in: uniqueParticipantGameIds } },
          select: { id: true, gameId: true, sideId: true, userId: true, displayNameSnapshot: true },
        }),
    uniqueEventGameIds.length === 0
      ? Promise.resolve([])
      : db.v1GameEvent.findMany({
          where: {
            gameId: { in: uniqueEventGameIds },
            OR: [
              { type: { in: ['GOAL', 'OWN_GOAL'] } },
              { reversesEventId: { not: null } },
              TIME_CORRECTION_ROW_FILTER,
            ],
          },
          orderBy: [{ gameId: 'asc' }, { sequence: 'asc' }],
          select: {
            id: true,
            gameId: true,
            type: true,
            sideId: true,
            participantId: true,
            clockMs: true,
            reversesEventId: true,
            payload: true,
            sequence: true,
            correctsEventId: true,
          },
        }),
  ]);

  for (const gameId of uniqueParticipantGameIds) {
    byGameId.set(gameId, { participants: [] });
  }
  for (const row of participantRows) {
    const entry = byGameId.get(row.gameId) ?? {};
    const list = (entry.participants as GameParticipantRecord[] | undefined) ?? [];
    list.push({
      id: row.id,
      sideId: row.sideId,
      userId: row.userId,
      displayNameSnapshot: row.displayNameSnapshot,
    });
    entry.participants = list;
    byGameId.set(row.gameId, entry);
  }

  for (const gameId of uniqueEventGameIds) {
    const entry = byGameId.get(gameId) ?? {};
    entry.events = [];
    byGameId.set(gameId, entry);
  }
  for (const row of eventRows) {
    const entry = byGameId.get(row.gameId) ?? {};
    const list = (entry.events as TournamentFixtureGoalEventRow[] | undefined) ?? [];
    list.push({
      id: row.id,
      type: row.type,
      sideId: row.sideId,
      participantId: row.participantId,
      clockMs: row.clockMs,
      reversesEventId: row.reversesEventId,
      payload: row.payload,
      sequence: row.sequence,
      correctsEventId: row.correctsEventId,
    });
    entry.events = list;
    byGameId.set(row.gameId, entry);
  }

  return byGameId;
}

export function attachHydratedGameRecords<G extends HydratableTournamentGame>(
  game: G,
  hydratedByGameId: ReadonlyMap<string, HydratedGameRecords>,
): G {
  if (typeof game.id !== 'string') return game;
  const hydrated = hydratedByGameId.get(game.id);
  if (hydrated === undefined) return game;
  return {
    ...game,
    ...(game.participants === undefined && hydrated.participants !== undefined
      ? { participants: hydrated.participants }
      : {}),
    ...(game.events === undefined && hydrated.events !== undefined
      ? { events: hydrated.events }
      : {}),
  };
}
