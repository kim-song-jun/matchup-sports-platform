import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, render, renderHook } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { StrictMode, type ReactNode } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveV1DataSource } from '@/components/providers/v1-data-source';
import {
  makeCard,
  makeDetail,
  makeEntry,
  makeLeagueDetail,
  makeLeagueEntry,
  makeLeagueSchedule,
  makeLeagueStanding,
  makeSchedule,
  makeScorer,
  makeStanding,
} from '@/test/msw/scoreboard-fixtures';
import { NETWORK_FAILURE, createScoreboardBackend } from '@/test/msw/scoreboard-handlers';
import {
  SB_NOW_MS as T0,
  advance,
  newQueryClient as newClient,
  notifyWithMicrotasks,
  restoreNotifyScheduler,
  useFakeClock,
} from '@/test/scoreboard-fake-clock';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { fetchScheduleAllPages, schedulePollMs, useScoreboardData } from './use-scoreboard-data';

vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  notifyWithMicrotasks();
});
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
  onlineManager.setOnline(true);
});
afterAll(() => {
  server.close();
  restoreNotifyScheduler();
});

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

const liveEntry = (overrides = {}) => makeEntry({ fixtureId: 'fx-1', status: 'live', ...overrides });

describe('fetchScheduleAllPages', () => {
  const get = liveV1DataSource.v1Get;

  it('커서를 따라 쪽을 합치고, items 와 unscheduled 를 fixtureId 로 한 번씩만 담는다', async () => {
    const unscheduled = makeEntry({ fixtureId: 'fx-u', scheduledAt: null, status: 'scheduled' });
    const page = (ids: string[]) =>
      makeSchedule(ids.map((fixtureId) => makeEntry({ fixtureId })), {
        unscheduled: [unscheduled],
        tournamentTitle: '합쳐진 대회',
        bracketPublished: false,
        standings: [makeStanding({ registrationId: 'reg-s' })],
      });
    const backend = createScoreboardBackend({ detail: makeDetail(), schedule: page([]) });
    backend.setPages([page(['fx-1', 'fx-2']), page(['fx-3']), page(['fx-4', 'fx-1'])]);
    server.use(...backend.handlers);

    const result = await fetchScheduleAllPages(get, 'tournament-1');

    expect(result.entries.map((entry) => entry.fixtureId)).toEqual(['fx-1', 'fx-2', 'fx-u', 'fx-3', 'fx-4']);
    expect(backend.scheduleRequests).toEqual([
      { cursor: null, limit: String(SCOREBOARD_TIMING.schedulePageLimit) },
      { cursor: '1', limit: String(SCOREBOARD_TIMING.schedulePageLimit) },
      { cursor: '2', limit: String(SCOREBOARD_TIMING.schedulePageLimit) },
    ]);
    expect(result).toMatchObject({ tournamentTitle: '합쳐진 대회', bracketPublished: false });
    expect(result.standings).toHaveLength(1);
  });

  it('서버가 커서를 끝없이 줘도 5쪽에서 멈춘다', async () => {
    const backend = createScoreboardBackend({
      detail: makeDetail(),
      schedule: makeSchedule([makeEntry({ fixtureId: 'fx-1' })]),
    });
    backend.setEndlessCursor(true);
    server.use(...backend.handlers);

    const result = await fetchScheduleAllPages(get, 'tournament-1');

    expect(backend.scheduleRequests).toHaveLength(SCOREBOARD_TIMING.scheduleMaxPages);
    expect(result.entries.map((entry) => entry.fixtureId)).toEqual(['fx-1']);
  });

  it('경기 시계 기준은 그 경기를 받은 쪽의 왕복 중간 시각과 서버 시각이다', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(10_000);
    const pages = [
      { ...makeSchedule([liveEntry({ fixtureId: 'fx-1' })]), serverNowMs: 500_000, nextCursor: '1' },
      { ...makeSchedule([liveEntry({ fixtureId: 'fx-2' }), liveEntry({ fixtureId: 'fx-1' })]), serverNowMs: 501_000, nextCursor: null },
    ];
    const delays = [400, 1_000];
    let call = 0;
    const stub = (async () => {
      const index = call++;
      vi.setSystemTime(Date.now() + delays[index]);
      return pages[index];
    }) as unknown as typeof get;

    const result = await fetchScheduleAllPages(stub, 'tournament-1');

    // 1쪽: 10_000~10_400 → 10_200, 2쪽: 10_400~11_400 → 10_900. 2쪽에서 다시 나온 fx-1 은 1쪽 기준을 지킨다.
    expect(result.clockBases).toEqual({
      'fx-1': { fetchedAtMs: 10_200, serverNowMs: 500_000 },
      'fx-2': { fetchedAtMs: 10_900, serverNowMs: 501_000 },
    });
  });

  it('취소된 경기도 그대로 돌려준다 — 거르는 일은 쓰는 쪽이 한다', async () => {
    const backend = createScoreboardBackend({
      detail: makeDetail(),
      schedule: makeSchedule([makeEntry({ fixtureId: 'fx-c', status: 'cancelled' })]),
    });
    server.use(...backend.handlers);

    const result = await fetchScheduleAllPages(get, 'tournament-1');

    expect(result.entries.map((entry) => entry.status)).toEqual(['cancelled']);
  });
});

describe('useScoreboardData', () => {
  beforeEach(() => {
    useFakeClock();
  });

  function setup(options: { schedule?: ReturnType<typeof makeSchedule>; client?: QueryClient; seed?: ReturnType<typeof makeDetail> } = {}) {
    const seed = options.seed ?? makeDetail();
    const backend = createScoreboardBackend({
      detail: seed,
      schedule: options.schedule ?? makeSchedule([liveEntry()]),
    });
    server.use(...backend.handlers);
    const client = options.client ?? newClient();
    const hook = renderHook(() => useScoreboardData('tournament-1', seed), {
      wrapper: wrapperFor(client),
    });
    return { backend, client, seed, ...hook };
  }

  it('첫 응답은 기준일 뿐이라 이벤트가 없고, 받은 시각을 기억한다', async () => {
    const { result } = setup({ schedule: makeSchedule([liveEntry({ score: { home: 2, away: 1, penalties: null } })]) });
    expect(result.current.status).toBe('loading');
    expect(result.current.schedule).toBeNull();

    await advance(0);

    expect(result.current.status).toBe('ready');
    expect(result.current.schedule?.entries).toHaveLength(1);
    expect(result.current.lastSuccessAtMs).toBe(T0);
    expect(result.current.eventBatch.events).toEqual([]);
    expect(result.current.consecutiveFailures).toBe(0);
    expect(result.current.offline).toBe(false);
  });

  it('2초 뒤 응답에서 골이 늘면 이벤트 하나를 내고, 같은 응답을 다시 받아도 또 내지 않는다', async () => {
    const { backend, result } = setup();
    await advance(0);
    const baseBatchId = result.current.eventBatch.id;

    backend.setSchedule(
      makeSchedule([liveEntry({ score: { home: 1, away: 0, penalties: null }, scorers: [makeScorer()] })]),
    );
    await advance(2_000);

    expect(result.current.eventBatch.id).toBe(baseBatchId + 1);
    expect(result.current.eventBatch.events.map((event) => event.kind)).toEqual(['goal']);

    await advance(2_000);

    expect(result.current.eventBatch.id).toBe(baseBatchId + 2);
    expect(result.current.eventBatch.events).toEqual([]);
  });

  it('보여 준 이벤트 장부에서 키를 잊게 하면 같은 골을 취소했다 다시 기록할 때 새 이벤트로 나온다', async () => {
    const { backend, result } = setup();
    await advance(0);
    const goal = makeSchedule([liveEntry({ score: { home: 1, away: 0, penalties: null }, scorers: [makeScorer()] })]);

    backend.setSchedule(goal);
    await advance(2_000);
    const first = result.current.eventBatch.events[0];
    expect(first.kind).toBe('goal');

    backend.setSchedule(makeSchedule([liveEntry()]));
    await advance(2_000);
    expect(result.current.eventBatch.events.map((event) => event.kind)).toEqual(['goal_cancelled']);

    // 장부에 남아 있으면 같은 선수·같은 분의 재기록은 이벤트가 되지 않는다
    backend.setSchedule(goal);
    await advance(2_000);
    expect(result.current.eventBatch.events).toEqual([]);

    backend.setSchedule(makeSchedule([liveEntry()]));
    await advance(2_000);
    act(() => result.current.forgetEvents([first.key]));
    backend.setSchedule(goal);
    await advance(2_000);

    expect(result.current.eventBatch.events.map((event) => event.key)).toEqual([first.key]);
  });

  it('두 번 연달아 실패하면 끊김이고 그때 시계가 멈춘다. 마지막 값은 남긴다', async () => {
    const { backend, result } = setup();
    await advance(0);
    backend.failSchedule(503);

    await advance(2_000);
    expect(result.current.consecutiveFailures).toBe(1);
    expect(result.current.offline).toBe(false);
    expect(result.current.frozenAtMs).toBeNull();

    await advance(10_000);
    expect(result.current.consecutiveFailures).toBe(2);
    expect(result.current.offline).toBe(true);
    expect(result.current.frozenAtMs).toBe(T0 + 12_000);
    expect(result.current.lastSuccessAtMs).toBe(T0);
    expect(result.current.schedule?.entries).toHaveLength(1);
    expect(result.current.status).toBe('ready');
  });

  it('끊겼다 25초가 넘어 돌아오면 그 사이의 골은 이벤트로 터뜨리지 않는다', async () => {
    const { backend, result } = setup();
    await advance(0);
    backend.failSchedule(503);
    await advance(2_000);
    await advance(10_000);
    expect(result.current.offline).toBe(true);

    await advance(10_000);
    backend.failSchedule(null);
    backend.setSchedule(
      makeSchedule([liveEntry({ score: { home: 1, away: 0, penalties: null }, scorers: [makeScorer()] })]),
    );
    await advance(10_000);

    expect(result.current.offline).toBe(false);
    expect(result.current.frozenAtMs).toBeNull();
    expect(result.current.consecutiveFailures).toBe(0);
    expect(result.current.schedule?.entries[0].score?.home).toBe(1);
    expect(result.current.eventBatch.events).toEqual([]);
  });

  it('한 번 실패하고 곧 돌아오면 이벤트를 그대로 낸다 — 기준을 다시 잡는 것은 25초가 넘을 때만이다', async () => {
    const { backend, result } = setup();
    await advance(0);
    backend.failSchedule(503);
    await advance(2_000);
    backend.failSchedule(null);
    backend.setSchedule(
      makeSchedule([liveEntry({ cards: [makeCard()], score: { home: 0, away: 0, penalties: null } })]),
    );

    await advance(10_000);

    expect(result.current.consecutiveFailures).toBe(0);
    expect(result.current.eventBatch.events.map((event) => event.kind)).toEqual(['yellow']);
  });

  it('기기가 오프라인이어도 요청이 멈추지 않고 실패로 세어져 끊김 안내가 나온다', async () => {
    const { backend, result } = setup();
    await advance(0);
    expect(result.current.lastSuccessAtMs).toBe(T0);

    onlineManager.setOnline(false);
    backend.failSchedule(NETWORK_FAILURE);
    backend.failDetail(NETWORK_FAILURE);
    await advance(2_000);
    await advance(10_000);

    expect(backend.scheduleRequests.length).toBeGreaterThanOrEqual(3);
    expect(result.current.consecutiveFailures).toBe(2);
    expect(result.current.offline).toBe(true);
    expect(result.current.frozenAtMs).toBe(T0 + 12_000);
    expect(result.current.schedule?.entries).toHaveLength(1);

    onlineManager.setOnline(true);
    backend.failSchedule(null);
    backend.failDetail(null);
    await advance(10_000);

    expect(result.current.offline).toBe(false);
    expect(result.current.consecutiveFailures).toBe(0);
  });

  it('오프라인이어도 상세를 30초마다 계속 요청한다 — 요청이 멈춰 마지막 값에서 굳지 않게', async () => {
    const { backend, result } = setup();
    await advance(0);

    onlineManager.setOnline(false);
    backend.failDetail(NETWORK_FAILURE);
    await advance(SCOREBOARD_TIMING.detailPollMs);

    expect(backend.detailRequests.count).toBe(1);
    expect(result.current.detail.title).toBe('테스트 대회');
    expect(result.current.status).toBe('ready');
  });

  it('받기 중 404 는 끊김이 아니라 not_found 이고, 마지막 일정을 들고 있지 않는다', async () => {
    const { backend, result } = setup();
    await advance(0);
    expect(result.current.status).toBe('ready');

    backend.failSchedule(404);
    await advance(2_000);
    await advance(10_000);

    expect(result.current.status).toBe('not_found');
    expect(result.current.schedule).toBeNull();
    expect(result.current.offline).toBe(false);
    expect(result.current.frozenAtMs).toBeNull();

    backend.failSchedule(null);
    await advance(10_000);
    expect(result.current.status).toBe('ready');
    expect(result.current.schedule?.entries).toHaveLength(1);
  });

  it('상세가 404 여도 not_found 이다(받기 중 리그가 보류된 경우)', async () => {
    const { backend, result } = setup();
    await advance(0);

    backend.failDetail(404);
    await advance(SCOREBOARD_TIMING.detailPollMs);

    expect(result.current.status).toBe('not_found');
    expect(result.current.schedule).toBeNull();
  });

  it('할 일이 없고 대회도 끝났으면 30초마다, 진행 중 대회나 오늘 할 일이 있으면 10초마다, 진행 중 경기가 있으면 2초마다 받는다', async () => {
    const endedOfficial = makeEntry({ fixtureId: 'fx-1', status: 'ended', resultState: 'official', scoreStatus: 'official' });
    expect(schedulePollMs([liveEntry()], T0, 'in_progress')).toBe(2_000);
    expect(schedulePollMs([endedOfficial], T0, 'in_progress')).toBe(10_000);
    expect(schedulePollMs([endedOfficial], T0, 'completed')).toBe(30_000);

    const completed = setup({
      seed: makeDetail({ status: 'completed' }),
      schedule: makeSchedule([endedOfficial]),
    });
    await advance(0);
    expect(completed.result.current.status).toBe('ready');
    expect(completed.backend.scheduleRequests).toHaveLength(1);

    await advance(10_000);
    expect(completed.backend.scheduleRequests).toHaveLength(1);

    await advance(20_000);
    expect(completed.backend.scheduleRequests).toHaveLength(2);
    completed.unmount();

    const inProgress = setup({
      seed: makeDetail({ status: 'in_progress' }),
      schedule: makeSchedule([endedOfficial]),
    });
    await advance(0);
    expect(inProgress.backend.scheduleRequests).toHaveLength(1);
    await advance(10_000);
    expect(inProgress.backend.scheduleRequests).toHaveLength(2);
  });

  it('상세는 시드로 시작해 30초마다 새로 받는다', async () => {
    const { backend, result } = setup();
    await advance(0);
    expect(result.current.detail.title).toBe('테스트 대회');
    expect(backend.detailRequests.count).toBe(0);

    backend.setDetail(makeDetail({ title: '바뀐 대회 이름' }));
    await advance(SCOREBOARD_TIMING.detailPollMs);

    expect(backend.detailRequests.count).toBe(1);
    expect(result.current.detail.title).toBe('바뀐 대회 이름');
  });

  it('리그 시드와 응답도 같은 훅으로 받는다', async () => {
    const entry = makeLeagueEntry({ status: 'live' });
    const seed = makeLeagueDetail({ entries: [entry] });
    const backend = createScoreboardBackend({
      detail: seed,
      schedule: makeLeagueSchedule([entry], [makeLeagueStanding()]),
    });
    server.use(...backend.handlers);
    const { result } = renderHook(() => useScoreboardData('league-1', seed), { wrapper: wrapperFor(newClient()) });

    await advance(0);

    expect(result.current.status).toBe('ready');
    expect(result.current.schedule?.standings[0].groupName).toBe('1부');
  });

  it('시계는 받은 시각에 고정하고, 첫 응답 뒤 끝나는 것을 본 경기는 그 응답의 받은 시각을 한 번만 적는다', async () => {
    const { backend, result } = setup({ schedule: makeSchedule([liveEntry()]) });
    await advance(0);
    expect(result.current.endedSeenAtMs.size).toBe(0);
    expect(result.current.clocks.get('fx-1')).toEqual({
      periodNumber: 1,
      elapsedMs: 60_000,
      isPaused: false,
      anchoredAtMs: T0,
    });

    backend.setSchedule(makeSchedule([liveEntry({ status: 'ended', clock: null, resultState: 'pending' })]));
    await advance(2_000);
    expect(result.current.endedSeenAtMs.get('fx-1')).toBe(T0 + 2_000);
    expect(result.current.clocks.has('fx-1')).toBe(false);

    await advance(10_000);
    expect(result.current.endedSeenAtMs.get('fx-1')).toBe(T0 + 2_000);
  });

  it('첫 응답에 이미 끝나 있던 경기는 「방금 끝남」 으로 적지 않는다 — TV 를 켠 순간 끝난 경기는 표시가 없다', async () => {
    const { result } = setup({
      schedule: makeSchedule([liveEntry({ fixtureId: 'fx-old', status: 'ended', clock: null, resultState: 'official' })]),
    });

    await advance(0);
    expect(result.current.schedule?.entries).toHaveLength(1);
    expect(result.current.endedSeenAtMs.size).toBe(0);

    await advance(10_000);
    expect(result.current.endedSeenAtMs.size).toBe(0);
  });

  it('응답에 처음 나타난 경기가 이미 끝나 있어도 끝나는 것을 본 것이 아니라서 적지 않는다', async () => {
    const { backend, result } = setup({ schedule: makeSchedule([liveEntry()]) });
    await advance(0);

    backend.setSchedule(
      makeSchedule([
        liveEntry(),
        liveEntry({ fixtureId: 'fx-late', status: 'ended', clock: null, resultState: 'official' }),
      ]),
    );
    await advance(2_000);

    expect(result.current.endedSeenAtMs.size).toBe(0);
  });

  it('25초 넘게 끊겼다 돌아오면 그 사이 끝난 경기는 적지 않고, 그 뒤 끝나는 경기부터 적는다', async () => {
    const { backend, result } = setup({
      schedule: makeSchedule([liveEntry(), liveEntry({ fixtureId: 'fx-2', fieldId: 'field-b', fieldName: 'B구장' })]),
    });
    await advance(0);
    backend.failSchedule(503);
    await advance(2_000);
    await advance(10_000);
    expect(result.current.offline).toBe(true);

    await advance(10_000);
    backend.failSchedule(null);
    const endedMeanwhile = { status: 'ended', clock: null, resultState: 'official' } as const;
    backend.setSchedule(
      makeSchedule([liveEntry(endedMeanwhile), liveEntry({ fixtureId: 'fx-2', fieldId: 'field-b', fieldName: 'B구장' })]),
    );
    await advance(10_000);
    expect(result.current.offline).toBe(false);
    expect(result.current.endedSeenAtMs.size).toBe(0);

    backend.setSchedule(
      makeSchedule([
        liveEntry(endedMeanwhile),
        liveEntry({ fixtureId: 'fx-2', fieldId: 'field-b', fieldName: 'B구장', ...endedMeanwhile }),
      ]),
    );
    await advance(2_000);

    expect([...result.current.endedSeenAtMs.keys()]).toEqual(['fx-2']);
    expect(result.current.endedSeenAtMs.get('fx-2')).toBe(T0 + 34_000);
  });

  it('취소된 경기는 끝난 경기·시계·이벤트 어디에도 넣지 않는다', async () => {
    const { backend, result } = setup({ schedule: makeSchedule([liveEntry()]) });
    await advance(0);

    backend.setSchedule(makeSchedule([liveEntry({ status: 'cancelled', score: { home: 3, away: 0, penalties: null } })]));
    await advance(2_000);

    expect(result.current.schedule?.entries[0].status).toBe('cancelled');
    expect(result.current.eventBatch.events).toEqual([]);
    expect(result.current.clocks.size).toBe(0);
    expect(result.current.endedSeenAtMs.size).toBe(0);
  });

  it('StrictMode 가 효과를 두 번 돌려도 캐시에 있던 응답은 한 번만 처리한다', async () => {
    const client = newClient();
    client.setQueryData(['scoreboard', 'schedule', 'tournament-1'], {
      tournamentTitle: '캐시',
      bracketPublished: true,
      clockBases: {},
      entries: [liveEntry()],
      standings: [],
    });
    const seed = makeDetail();
    server.use(...createScoreboardBackend({ detail: seed, schedule: makeSchedule([liveEntry()]) }).handlers);
    let batchId = -1;
    function Probe() {
      batchId = useScoreboardData('tournament-1', seed).eventBatch.id;
      return null;
    }

    render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      </StrictMode>,
    );

    expect(batchId).toBe(1);
  });

  it('쿼리 키는 v1 로 시작하지 않아 localStorage 에 저장되지 않는다', async () => {
    const { client } = setup();
    await advance(0);

    const keys = client.getQueryCache().getAll().map((query) => query.queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        ['scoreboard', 'schedule', 'tournament-1'],
        ['scoreboard', 'detail', 'tournament-1'],
      ]),
    );
  });

  it('오늘 날짜(KST)를 쓰는 판단이 UTC 자정 근처에서도 한국 날짜를 따른다', async () => {
    // UTC 2026-12-05 16:00 = KST 2026-12-06 01:00. 경기는 KST 12-06 10:00(UTC 01:00).
    vi.setSystemTime(Date.parse('2026-12-05T16:00:00.000Z'));
    const { backend } = setup({
      schedule: makeSchedule([makeEntry({ fixtureId: 'fx-1', status: 'scheduled', scoreStatus: 'unavailable', score: null, clock: null })]),
    });
    await advance(0);

    await advance(10_000);

    expect(backend.scheduleRequests).toHaveLength(2);
  });
});
