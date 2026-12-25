import { V1GameEventType, type Prisma } from '@prisma/client';

type GameEventLink = { id: string; type: V1GameEventType; reversesEventId: string | null };

/** 취소되지 않고 살아 있는 경기 기록 — 정정 행과, 되돌림 행(`reversesEventId`)이 가리키는 원본을 뺀다. */
export function liveGameEvents<T extends GameEventLink>(events: readonly T[]): T[] {
  const reversed = new Set(events.map((event) => event.reversesEventId));
  return events.filter((event) =>
    event.type !== V1GameEventType.CORRECTION && event.type !== V1GameEventType.TIME_CORRECTION && !reversed.has(event.id));
}

/** `gameIds` 중 살아 있는 기록이 있는 게임. */
export async function loadLiveRecordGameIds(
  db: Pick<Prisma.TransactionClient, 'v1GameEvent'>,
  gameIds: readonly string[],
): Promise<Set<string>> {
  if (gameIds.length === 0) return new Set();
  const events = await db.v1GameEvent.findMany({
    where: { gameId: { in: [...gameIds] } },
    select: { id: true, gameId: true, type: true, reversesEventId: true },
  });
  return new Set(liveGameEvents(events).map((event) => event.gameId));
}

/** 대진 직렬화용. `_count.events` 가 0 인 게임은 읽지 않는다. */
export function loadLiveRecordGameIdsOf(
  db: Pick<Prisma.TransactionClient, 'v1GameEvent'>,
  games: ReadonlyArray<{ id: string; _count: { events: number } } | null>,
): Promise<Set<string>> {
  return loadLiveRecordGameIds(db, games.flatMap((game) => (game !== null && game._count.events > 0 ? [game.id] : [])));
}
