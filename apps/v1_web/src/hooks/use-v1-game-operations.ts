import { useV1DataSource } from '@/components/providers/v1-data-source';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { retryTransientFailure, v1Get, v1Post } from '@/lib/api-client';
import { v1Keys } from '@/lib/query-keys';
import type { V1AdminTournamentBracket } from '@/types/api';
import type {
  FixtureLineupResponse,
  GameCommandName,
  GameCommandRequest,
  GameDetail,
  GameEventsBackfill,
  GameLineup,
  GameMutationResult,
  GameRevisionMutationResult,
} from '@/types/game-operations';

/**
 * Task 21 — REST reads/commands for the live tournament operations console.
 * `POST /games/:gameId/commands/:command` (start/pause/resume/end/end-period/
 * start-period/revert-period — 이슈 #375) and the
 * fixture-scoped lineup read are the only REST surfaces this console needs
 * beyond the `/game-operations` socket (event append itself goes through the
 * socket-first path in `use-v1-game-operations-console.ts`, falling back to
 * the durable local queue when offline).
 */

export function fixtureLineupQueryOptions(tournamentId: string, fixtureId: string) {
  return {
    queryKey: v1Keys.fixtureLineup(tournamentId, fixtureId),
    queryFn: () =>
      v1Get<FixtureLineupResponse>(
        `/tournament-ops/tournaments/${tournamentId}/fixtures/${fixtureId}/lineup`,
      ),
    retry: retryTransientFailure,
  } as const;
}

export function gameDetailQueryOptions(gameId: string) {
  return {
    queryKey: v1Keys.game(gameId),
    queryFn: () => v1Get<GameDetail>(`/games/${gameId}`),
    retry: retryTransientFailure,
  } as const;
}

const CONSOLE_PREFETCH_STALE_TIME_MS = 10_000;

/**
 * 운영 보드·경기 정보 시트의 콘솔 진입 링크 hover/focus 시 lineup과 game을 미리 받아
 * 콘솔 진입 직후의 2단계 직렬 대기를 없앤다.
 */
export function prefetchFixtureOperateConsole(
  queryClient: QueryClient | null | undefined,
  tournamentId: string,
  fixtureId: string,
  gameId?: string | null,
): void {
  if (!queryClient || !tournamentId || !fixtureId) return;
  void queryClient.prefetchQuery({
    ...fixtureLineupQueryOptions(tournamentId, fixtureId),
    staleTime: CONSOLE_PREFETCH_STALE_TIME_MS,
  });
  if (gameId) {
    void queryClient.prefetchQuery({
      ...gameDetailQueryOptions(gameId),
      staleTime: CONSOLE_PREFETCH_STALE_TIME_MS,
    });
  }
}

function readGameIdFromBoardData(data: unknown, fixtureId: string): string | null {
  if (!data || typeof data !== 'object') return null;
  if ('items' in data && Array.isArray(data.items)) {
    for (const item of data.items) {
      if (
        item &&
        typeof item === 'object' &&
        'fixtureId' in item &&
        item.fixtureId === fixtureId &&
        'gameId' in item &&
        typeof item.gameId === 'string' &&
        item.gameId.length > 0
      ) {
        return item.gameId;
      }
    }
  }
  if ('pages' in data && Array.isArray(data.pages)) {
    for (const page of data.pages) {
      const found = readGameIdFromBoardData(page, fixtureId);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 이미 받아 둔 운영 보드 또는 어드민 대진 캐시에서 fixtureId에 대응하는 gameId를 찾는다.
 * 콘솔 첫 렌더에서 lineup 응답을 기다리지 않고 useV1Game을 병렬로 시작하는 데 쓴다.
 */
export function findCachedGameIdForFixture(
  queryClient: QueryClient,
  tournamentId: string,
  fixtureId: string,
): string | null {
  if (!tournamentId || !fixtureId) return null;

  const boardQueries = queryClient.getQueriesData<unknown>({
    queryKey: v1Keys.tournamentOperationsBoardAll(tournamentId),
  });
  for (const [, data] of boardQueries) {
    const found = readGameIdFromBoardData(data, fixtureId);
    if (found) return found;
  }

  const bracket = queryClient.getQueryData<V1AdminTournamentBracket>(
    v1Keys.adminTournamentBracket(tournamentId),
  );
  const bracketFixture = bracket?.fixtures?.find((fixture) => fixture.id === fixtureId);
  if (bracketFixture?.game?.id) return bracketFixture.game.id;

  return null;
}

export function useV1FixtureLineup(tournamentId: string, fixtureId: string) {
  return useQuery({
    ...fixtureLineupQueryOptions(tournamentId, fixtureId),
    enabled: Boolean(tournamentId) && Boolean(fixtureId),
  });
}

export function useV1Game(gameId: string | null) {
  return useQuery({
    queryKey: v1Keys.game(gameId ?? ''),
    queryFn: () => v1Get<GameDetail>(`/games/${gameId}`),
    enabled: Boolean(gameId),
    retry: retryTransientFailure,
  });
}

export function useV1GameEventsBackfill(gameId: string | null, afterSequence: number) {
  const { v1Get } = useV1DataSource();
  return useQuery({
    queryKey: [...v1Keys.gameEvents(gameId ?? ''), afterSequence] as const,
    queryFn: () =>
      v1Get<GameEventsBackfill>(`/games/${gameId}/events`, { afterSequence }),
    enabled: Boolean(gameId),
    retry: retryTransientFailure,
  });
}

/**
 * T3 추가 — 양쪽 사이드 라이브 라인업. 대회 콘솔이 쓰는 useV1FixtureLineup과
 * 달리 tournamentId/fixtureId가 필요 없다(gameId만으로 조회, GamesService.
 * listOperationsLineups). 팀매치 경량 콘솔(Task 10)이 소비한다.
 */
export function useV1GameOperationsLineup(gameId: string | null) {
  return useQuery({
    queryKey: v1Keys.gameOperationsLineup(gameId ?? ''),
    queryFn: () => v1Get<GameLineup[]>(`/games/${gameId}/operations-lineup`),
    enabled: Boolean(gameId),
    retry: retryTransientFailure,
  });
}

/**
 * `start`/`pause`/`resume`/`end` — always REST, always online-only (D-10:
 * "start/pause/resume/end/officialize require online server
 * acknowledgement"). This function throws (rejects) exactly like any other
 * network failure when offline; the caller must NOT wrap this in the
 * offline queue (`assertQueueable()` in `lib/game-operations-queue.ts`
 * enforces that these command kinds can never even be constructed as a
 * queued item).
 */
export function postV1GameCommand(
  gameId: string,
  command: GameCommandName,
  body: GameCommandRequest,
  options: { signal?: AbortSignal } = {},
): Promise<GameMutationResult | GameRevisionMutationResult> {
  return v1Post<GameMutationResult | GameRevisionMutationResult>(
    `/games/${gameId}/commands/${command}`,
    body,
    { headers: { 'Idempotency-Key': body.clientCommandId }, signal: options.signal },
  );
}
