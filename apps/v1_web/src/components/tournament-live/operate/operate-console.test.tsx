import { transferableAbortController } from 'node:util';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentOpsRoleProvider } from '@/components/tournament-ops/role-context';
import { findCachedGameIdForFixture } from '@/hooks/use-v1-game-operations';
import { v1Keys } from '@/lib/query-keys';
import type { V1AdminTournamentBracket, V1TournamentOperationsBoardItem } from '@/types/api';
import type { GameDetail } from '@/types/game-operations';
import { OperateConsole } from './operate-console';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/admin/live/t-1/fixtures/f-1/operate',
  useSearchParams: () => new URLSearchParams(),
}));

const socketListeners = new Map<string, Set<(...args: unknown[]) => void>>();
const mockSocket = {
  connected: false,
  on: (event: string, listener: (...args: unknown[]) => void) => {
    const set = socketListeners.get(event) ?? new Set();
    set.add(listener);
    socketListeners.set(event, set);
  },
  off: (event: string, listener: (...args: unknown[]) => void) => {
    socketListeners.get(event)?.delete(listener);
  },
  emit: () => {},
};

function emitSocketEvent(event: string, payload: unknown) {
  for (const listener of socketListeners.get(event) ?? []) {
    listener(payload);
  }
}

vi.mock('@/lib/v1-game-operations-socket', () => ({
  getV1GameOperationsSocket: () => mockSocket,
  setGameOperationsAuthorizationSubjectVersion: () => {},
}));

const API = 'http://localhost/api/v1';
const server = setupServer();
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-12-07T00:00:00.000Z' });

function makeGameDetail(id: string): GameDetail {
  return {
    id,
    sourceType: 'TEAM_MATCH',
    state: 'SCHEDULED',
    version: 1,
    lastSequence: 0,
    competitionConfigVersionId: 'cfg-1',
    currentOfficialRevisionId: null,
    actorRole: 'tournament_director',
    realtimeAuthorization: { kind: 'staff', subjectVersion: 1 },
    sides: [
      { id: 's-home', gameId: id, sideKey: 'HOME', teamId: 't-h', displayNameSnapshot: '홈 팀', createdAt: '', updatedAt: '' },
      { id: 's-away', gameId: id, sideKey: 'AWAY', teamId: 't-a', displayNameSnapshot: '원정 팀', createdAt: '', updatedAt: '' },
    ],
    periods: [],
    periodDurations: [{ durationMinutes: 15, extraTime: false }],
    lineups: [],
    substitutionPolicy: { mode: 'rolling', maxSubstitutions: null },
    isKnockoutFixture: false,
  };
}

function makeBoardItem(over: Partial<V1TournamentOperationsBoardItem> = {}): V1TournamentOperationsBoardItem {
  return {
    fixtureId: 'f-1',
    tournamentId: 't-1',
    round: '8강',
    fixtureNumber: 1,
    legNumber: null,
    groupName: null,
    gameId: 'g-board',
    gameState: 'LIVE',
    fieldId: 'fld-1',
    fieldName: '구장 1',
    homeRegistrationId: 'r-1',
    awayRegistrationId: 'r-2',
    scheduledAt: '2026-12-20T01:00:00.000Z',
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: 'sr-1',
    ...over,
  };
}

let queryClient: QueryClient;
let lineupRequests: number;
let gameRequests: string[];
let lineupGate: PromiseWithResolvers<string | null>;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

beforeEach(() => {
  vi.stubGlobal('AbortController', function NativeAbortController() {
    return transferableAbortController();
  });
  vi.stubEnv('NEXT_PUBLIC_API_URL', API);
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  socketListeners.clear();
  lineupRequests = 0;
  gameRequests = [];
  lineupGate = Promise.withResolvers<string | null>();

  server.use(
    http.get(`${API}/auth/me`, () => ok({ user: { id: 'operator-1' } })),
    http.get(`${API}/me/tournament-staff`, () => ok({ platformRole: null, items: [] })),
    http.get(`${API}/tournament-ops/tournaments/:tid/fixtures/:fid/lineup`, async () => {
      lineupRequests += 1;
      const gameId = await lineupGate.promise;
      return ok({ gameId, lineups: [] });
    }),
    http.get(`${API}/games/:gameId`, ({ params }) => {
      const id = String(params.gameId);
      gameRequests.push(id);
      return ok(makeGameDetail(id));
    }),
    http.get(`${API}/games/:gameId/events`, () => ok({ events: [], lastSequence: 0, gap: null })),
    http.get(`${API}/games/:gameId/lineups`, () => ok([])),
    http.get(`${API}/teams/:teamId/games/:gameId/roster`, ({ params }) =>
      ok({
        gameId: String(params.gameId),
        sideId: String(params.teamId) === 't-h' ? 's-home' : 's-away',
        teamId: String(params.teamId),
        teamMatchId: 'tm-1',
        competitionId: 't-1',
        competitionKind: 'TOURNAMENT',
        gameState: 'SCHEDULED',
        deadline: null,
        editable: false,
        viewerRole: 'ADMIN',
        baseSource: 'REGISTRATION',
        jerseyRegistrationId: null,
        jerseyEditable: false,
        disciplineRules: null,
        base: [],
        participants: [],
        excluded: [],
        suspended: [],
        unavailable: [],
        counts: { base: 0, participating: 0, excluded: 0, unavailable: 0, suspended: 0 },
        legacyLineupPending: false,
      }),
    ),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  server.resetHandlers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function renderConsole(initialGameId?: string | null) {
  return render(
    <QueryClientProvider client={queryClient}>
      <TournamentOpsRoleProvider role="TOURNAMENT_DIRECTOR">
        <OperateConsole tournamentId="t-1" fixtureId="f-1" initialGameId={initialGameId} />
      </TournamentOpsRoleProvider>
    </QueryClientProvider>,
  );
}

describe('findCachedGameIdForFixture', () => {
  it('reads gameId from cached tournamentOperationsBoardAll pages or adminTournamentBracket', () => {
    expect(findCachedGameIdForFixture(queryClient, 't-1', 'f-1')).toBeNull();

    queryClient.setQueryData([...v1Keys.tournamentOperationsBoardAll('t-1'), 'all'], {
      items: [makeBoardItem({ fixtureId: 'f-1', gameId: 'g-from-board' })],
      liveWarnings: [],
    });
    expect(findCachedGameIdForFixture(queryClient, 't-1', 'f-1')).toBe('g-from-board');
    expect(findCachedGameIdForFixture(queryClient, 't-1', 'f-missing')).toBeNull();

    queryClient.clear();
    queryClient.setQueryData<Partial<V1AdminTournamentBracket>>(v1Keys.adminTournamentBracket('t-1'), {
      groups: [],
      standings: [],
      slots: [],
      fixtures: [
        {
          id: 'f-1',
          tournamentId: 't-1',
          groupId: null,
          round: '결승',
          fixtureNumber: 1,
          legNumber: 1,
          parentFixtureId: null,
          homeRegistrationId: null,
          homeTeamName: '홈',
          awayRegistrationId: null,
          awayTeamName: '원정',
          scheduledAt: null,
          venue: null,
          status: 'scheduled',
          createdAt: '',
          updatedAt: '',
          result: null,
          videos: [],
          homeSlotId: null,
          awaySlotId: null,
          game: {
            id: 'g-from-bracket',
            state: 'SCHEDULED',
            version: 1,
            hasLiveRecords: false, hasOnlyCancelledRecords: false,
            hasOfficialResult: false,
            latestRevision: null,
          },
        },
      ],
    });
    expect(findCachedGameIdForFixture(queryClient, 't-1', 'f-1')).toBe('g-from-bracket');
  });
});

describe('OperateConsole parallel game fetch', () => {
  it('starts useV1Game in parallel before fixtureLineup resolves when operationsBoardAll cache has gameId', async () => {
    queryClient.setQueryData([...v1Keys.tournamentOperationsBoardAll('t-1'), 'all'], {
      items: [makeBoardItem({ fixtureId: 'f-1', gameId: 'g-board-1' })],
      liveWarnings: [],
    });

    renderConsole();

    await waitFor(() => {
      expect(lineupRequests).toBe(1);
      expect(gameRequests).toEqual(['g-board-1']);
    });

    await act(async () => {
      lineupGate.resolve('g-board-1');
    });
  });

  it('starts useV1Game in parallel when initialGameId is passed', async () => {
    renderConsole('g-param-1');

    await waitFor(() => {
      expect(lineupRequests).toBe(1);
      expect(gameRequests).toEqual(['g-param-1']);
    });

    await act(async () => {
      lineupGate.resolve('g-param-1');
    });
  });

  it('falls back cleanly to sequential fetch when cache is cold', async () => {
    renderConsole();

    await waitFor(() => expect(lineupRequests).toBe(1));
    expect(gameRequests).toEqual([]);

    await act(async () => {
      lineupGate.resolve('g-cold-1');
    });

    await waitFor(() => {
      expect(gameRequests).toEqual(['g-cold-1']);
    });
  });

  it('refetches fixture lineup when assigned side team changes or game transitions to LIVE', async () => {
    let currentGame: GameDetail = {
      ...makeGameDetail('g-sync-1'),
      sides: [
        { id: 's-home', gameId: 'g-sync-1', sideKey: 'HOME', teamId: null, displayNameSnapshot: 'TBD', createdAt: '', updatedAt: '' },
        { id: 's-away', gameId: 'g-sync-1', sideKey: 'AWAY', teamId: null, displayNameSnapshot: 'TBD', createdAt: '', updatedAt: '' },
      ],
    };
    let gameFetches = 0;
    server.use(
      http.get(`${API}/games/:gameId`, () => {
        gameFetches += 1;
        return ok(currentGame);
      }),
    );

    renderConsole('g-sync-1');
    await act(async () => {
      lineupGate.resolve('g-sync-1');
    });
    await waitFor(() => {
      expect(lineupRequests).toBe(1);
      expect(queryClient.getQueryData(v1Keys.game('g-sync-1'))).toBeDefined();
    });

    // 미배정(TBD, teamId=null) 상태로 열려 있던 콘솔에서 실제 소켓 game.snapshot 버전이 올라가면
    // 낡은 sides 캐시에 의존하지 않고 경기 상세와 명단을 함께 다시 조회한다.
    await act(async () => {
      emitSocketEvent('game.snapshot', {
        gameId: 'g-sync-1',
        version: 1,
        state: 'SCHEDULED',
        lastSequence: 0,
        events: [],
      });
    });
    const fetchesBeforeVersionBump = gameFetches;
    const lineupsBeforeVersionBump = lineupRequests;
    await act(async () => {
      emitSocketEvent('game.snapshot', {
        gameId: 'g-sync-1',
        version: 2,
        state: 'SCHEDULED',
        lastSequence: 0,
        events: [],
      });
    });
    await waitFor(() => {
      expect(gameFetches).toBeGreaterThan(fetchesBeforeVersionBump);
      expect(lineupRequests).toBeGreaterThan(lineupsBeforeVersionBump);
    });

    const afterVersionBump = lineupRequests;
    // 4강전 팀 배정 직후 gameDetail 의 사이드 팀이 채워지면 명단을 자동으로 다시 조회한다.
    currentGame = { ...makeGameDetail('g-sync-1'), version: 2 };
    await act(async () => {
      queryClient.setQueryData(v1Keys.game('g-sync-1'), currentGame);
    });
    await waitFor(() => {
      expect(lineupRequests).toBeGreaterThan(afterVersionBump);
    });

    // 이미 팀이 배정된 상태에서 대진 수정으로 팀이 교체(version 2→3)되어도 경기 상세와 명단을 함께 갱신한다.
    const fetchesBeforeTeamReplace = gameFetches;
    const lineupsBeforeTeamReplace = lineupRequests;
    await act(async () => {
      emitSocketEvent('game.snapshot', {
        gameId: 'g-sync-1',
        version: 3,
        state: 'SCHEDULED',
        lastSequence: 0,
        events: [],
      });
    });
    await waitFor(() => {
      expect(gameFetches).toBeGreaterThan(fetchesBeforeTeamReplace);
      expect(lineupRequests).toBeGreaterThan(lineupsBeforeTeamReplace);
    });

    const afterTeamReplace = lineupRequests;
    // 다른 기기에서 경기가 시작되어 상태가 LIVE 로 바뀌면 최신 명단을 다시 조회한다.
    await act(async () => {
      emitSocketEvent('game.snapshot', {
        gameId: 'g-sync-1',
        version: 4,
        state: 'LIVE',
        lastSequence: 0,
        events: [],
      });
    });
    await waitFor(() => {
      expect(lineupRequests).toBeGreaterThan(afterTeamReplace);
    });
  });
});
