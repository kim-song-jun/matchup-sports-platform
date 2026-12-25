import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { renderToString } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { DEFAULT_SCOREBOARD_OPTIONS, type ScoreboardParams } from '@/lib/scoreboard-route';
import {
  makeCard,
  makeDetail,
  makeEntry,
  makeGroup,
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
  advance,
  newQueryClient,
  notifyWithMicrotasks,
  restoreNotifyScheduler,
  useFakeClock,
} from '@/test/scoreboard-fake-clock';
import { PORTRAIT_NARROW_QUERY, SCOREBOARD_TIMING } from './scoreboard-constants';
import { ScoreboardFrame } from './scoreboard-frame';
import type { ScoreboardScopeDetail } from './scoreboard-model';
import { ScoreboardPageClient } from './scoreboard-page-client';

vi.mock('@/lib/client-error-reporter', () => ({ reportClientError: vi.fn() }));

const theme = vi.hoisted(() => ({ useForcedTheme: vi.fn() }));
vi.mock('@/components/providers/theme-provider', () => ({
  useForcedTheme: theme.useForcedTheme,
  useTheme: () => {
    throw new Error('전광판은 사용자의 테마 설정을 읽지 않는다');
  },
}));

const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  notifyWithMicrotasks();
});
afterAll(() => {
  server.close();
  restoreNotifyScheduler();
});

const PARAMS: ScoreboardParams = { mode: 'c', field: null, theme: 'dark', options: DEFAULT_SCOREBOARD_OPTIONS };
const TODAY_10 = '2026-12-06T01:00:00.000Z';
const NEXT_WEEK_10 = '2026-12-12T01:00:00.000Z';

const live = (overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({ fixtureId: 'fx-1', status: 'live', score: { home: 1, away: 0, penalties: null }, ...overrides });
const scheduledLater = (overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({
    fixtureId: 'fx-next',
    status: 'scheduled',
    scoreStatus: 'unavailable',
    score: null,
    clock: null,
    scheduledAt: NEXT_WEEK_10,
    ...overrides,
  });
const ended = (overrides: Partial<PublicScheduleEntry> = {}) =>
  makeEntry({
    fixtureId: 'fx-end',
    status: 'ended',
    resultState: 'official',
    scoreStatus: 'official',
    clock: null,
    scheduledAt: '2026-12-05T01:00:00.000Z',
    ...overrides,
  });

// jsdom 에 없는 브라우저 API(Screen Wake Lock·Fullscreen·matchMedia) 스텁 — 불가피한 브라우저 API mock 이다.
const wakeLockRequest = vi.fn();
let fullscreenElement: Element | null = null;
const requestFullscreen = vi.fn(async () => {});
const exitFullscreen = vi.fn(async () => {});
const originalMatchMedia = window.matchMedia;

function stubFullscreen(supported: boolean) {
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: supported });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fullscreenElement });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exitFullscreen });
  Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: requestFullscreen });
}

function stubWakeLock(supported: boolean) {
  if (supported) Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: wakeLockRequest } });
  else Reflect.deleteProperty(navigator, 'wakeLock');
}

beforeEach(() => {
  useFakeClock();
  window.sessionStorage.clear();
  fullscreenElement = null;
  wakeLockRequest.mockResolvedValue({ released: false, release: vi.fn(async () => {}) });
  stubFullscreen(true);
  stubWakeLock(true);
  theme.useForcedTheme.mockClear();
});

afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
  onlineManager.setOnline(true);
  vi.clearAllMocks();
  for (const name of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) Reflect.deleteProperty(document, name);
  Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  Reflect.deleteProperty(navigator, 'wakeLock');
  window.matchMedia = originalMatchMedia;
});

type Backend = ReturnType<typeof createScoreboardBackend>;

type SeedDetail = ReturnType<typeof makeDetail> & Pick<ScoreboardScopeDetail, 'scoreboardDisplayOptions'>;

function mount(backend: Backend, seed: SeedDetail = makeDetail(), params: ScoreboardParams = PARAMS) {
  server.use(...backend.handlers);
  return render(
    <QueryClientProvider client={newQueryClient()}>
      <ScoreboardPageClient tournamentId={seed.id} seed={seed} params={params} />
    </QueryClientProvider>,
  );
}

function tournamentBackend(entries: PublicScheduleEntry[], overrides = {}) {
  return createScoreboardBackend({ detail: makeDetail(), schedule: makeSchedule(entries, overrides) });
}

const region = (container: HTMLElement, name: string) => container.querySelector(`[data-sb-region="${name}"]`) as HTMLElement;

describe('ScoreboardFrame 칸 나누기', () => {
  const frameProps = {
    title: '테스트 대회',
    place: '망원 시민체육공원',
    nowMs: Date.parse('2026-12-06T05:08:21.000Z'),
    footerNote: null,
    offline: false,
    lastSuccessAtMs: null,
    idle: false,
  };

  it('머리 · 본문 · 띠 칸 · 바닥 네 칸이 이 순서이고, 띠 자리(role=status)는 띠 칸 안에 하나뿐이다', () => {
    const { container } = render(
      <ScoreboardFrame {...frameProps} zone={<p>다음 일정</p>} banner={null}>
        <p>본문 판</p>
      </ScoreboardFrame>,
    );

    const names = [...container.querySelectorAll('[data-sb-region]')].map((node) => node.getAttribute('data-sb-region'));
    expect(names).toEqual(['head', 'body', 'zone', 'foot']);
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(region(container, 'zone').querySelector('[role="status"]')).not.toBeNull();
    expect(region(container, 'body').querySelector('[role="status"]')).toBeNull();
    expect(region(container, 'body')).toHaveTextContent('본문 판');
    expect(region(container, 'zone')).toHaveTextContent('다음 일정');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('테스트 대회');
    expect(region(container, 'head')).toHaveTextContent('망원 시민체육공원');
    expect(region(container, 'head')).toHaveTextContent('14:08:21');
    expect(region(container, 'head')).not.toHaveTextContent('지금');
  });

  it('초 단위 시계와 간결한 실시간 갱신 시각이 표시된다', () => {
    const lastSuccessAtMs = Date.parse('2026-12-06T05:08:17.000Z');
    const { container } = render(
      <ScoreboardFrame {...frameProps} lastSuccessAtMs={lastSuccessAtMs} pollMs={5_000} zone={null} banner={null}>
        <p>본문 판</p>
      </ScoreboardFrame>,
    );

    expect(region(container, 'head')).toHaveTextContent('14:08:21');
    expect(region(container, 'foot')).toHaveTextContent('실시간 · 14:08:17');
    expect(region(container, 'foot')).not.toHaveTextContent('새로 받아요');
  });

  it('띠가 있으면 아래 줄을 감싼 요소가 aria-hidden 이고, 띠는 띠 자리 안에 들어간다', () => {
    const { container, rerender } = render(
      <ScoreboardFrame {...frameProps} zone={<p>다음 일정</p>} banner={null}>
        <p>본문 판</p>
      </ScoreboardFrame>,
    );
    expect(screen.getByText('다음 일정').parentElement).not.toHaveAttribute('aria-hidden');

    rerender(
      <ScoreboardFrame {...frameProps} zone={<p>다음 일정</p>} banner={<b>골!</b>}>
        <p>본문 판</p>
      </ScoreboardFrame>,
    );

    expect(screen.getByText('다음 일정').parentElement).toHaveAttribute('aria-hidden', 'true');
    expect(region(container, 'zone').querySelector('[role="status"]')).toContainElement(screen.getByText('골!'));
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  it('시각이 아직 없으면(서버 렌더) 시계 글자를 그리지 않는다', () => {
    const { container } = render(
      <ScoreboardFrame {...frameProps} nowMs={0} zone={null} banner={null}>
        <p>본문 판</p>
      </ScoreboardFrame>,
    );

    expect(region(container, 'head')).not.toHaveTextContent(':');
  });
});

describe('ScoreboardPageClient', () => {
  it('서버 HTML 에는 시드(대회 이름·장소)만 있고 일정·시각은 없다', () => {
    const html = renderToString(
      <QueryClientProvider client={newQueryClient()}>
        <ScoreboardPageClient tournamentId="tournament-1" seed={makeDetail()} params={PARAMS} />
      </QueryClientProvider>,
    );

    expect(html).toContain('테스트 대회');
    expect(html).toContain('망원 시민체육공원');
    expect(html).not.toContain('실시간');
    expect(html).not.toContain('불러오는 중');
    expect(html).not.toContain('새로 받아요');
  });

  it('주소의 테마로 강제 테마를 정한다 — 저장된 사용자 테마를 읽지 않는다', async () => {
    mount(tournamentBackend([live()]), makeDetail(), { ...PARAMS, theme: 'light' });
    await advance(0);

    expect(theme.useForcedTheme).toHaveBeenCalledWith('light');
    expect(theme.useForcedTheme).not.toHaveBeenCalledWith('dark');
  });

  it('첫 받기 전에는 2초 뒤에야 「불러오는 중」 을 보인다', async () => {
    server.use(http.get('*/api/v1/tournaments/:id/schedule', () => new Promise(() => {})));
    render(
      <QueryClientProvider client={newQueryClient()}>
        <ScoreboardPageClient tournamentId="tournament-1" seed={makeDetail()} params={PARAMS} />
      </QueryClientProvider>,
    );

    await advance(1900);
    expect(screen.queryByText('불러오는 중')).not.toBeInTheDocument();

    await advance(200);
    expect(screen.getByRole('heading', { name: '불러오는 중' })).toBeInTheDocument();
  });

  it('머리 줄에 대회 이름·장소·한국 초 단위 시각을, 바닥 줄에 간결한 실시간 갱신 시각을 보인다', async () => {
    const { container } = mount(tournamentBackend([live()]));
    await advance(0);

    expect(region(container, 'head')).toHaveTextContent('테스트 대회');
    expect(region(container, 'head')).toHaveTextContent('망원 시민체육공원');
    expect(region(container, 'head')).toHaveTextContent('14:08:21');
    expect(screen.getByText('실시간 · 14:08:21')).toBeInTheDocument();
    expect(container.querySelector('[data-sb-board]')).not.toBeNull();

    await advance(1_000);
    expect(region(container, 'head')).toHaveTextContent('14:08:22');
    expect(screen.getByText('실시간 · 14:08:21')).toBeInTheDocument();
  });

  describe('C 진행판 연결', () => {
    it('본문에는 지금 경기, 띠 칸에는 다음 일정 — 다음 일정은 본문 안에 없다', async () => {
      const upcoming = makeEntry({
        fixtureId: 'fx-up',
        status: 'scheduled',
        scoreStatus: 'unavailable',
        score: null,
        clock: null,
        scheduledAt: '2026-12-06T05:20:00.000Z',
        fieldId: 'field-b',
        fieldName: 'B구장',
      });
      const { container } = mount(tournamentBackend([live(), upcoming]));
      await advance(0);

      expect(within(region(container, 'body')).getByRole('img', { name: '1 대 0' })).toBeInTheDocument();
      expect(region(container, 'body')).not.toHaveTextContent('다음 일정');
      expect(region(container, 'zone')).toHaveTextContent('다음 일정');
      expect(region(container, 'zone')).toHaveTextContent('14:20');
      expect(region(container, 'zone')).toHaveTextContent('B구장');
    });

    it('2초마다 받은 새 점수가 왼쪽 점수에 곧바로 반영된다', async () => {
      const backend = tournamentBackend([live()]);
      mount(backend);
      await advance(0);
      expect(screen.getByRole('img', { name: '1 대 0' })).toBeInTheDocument();

      backend.setSchedule(makeSchedule([live({ score: { home: 2, away: 0, penalties: null } })]));
      await advance(2_000);

      expect(screen.getByRole('img', { name: '2 대 0' })).toBeInTheDocument();
    });
  });

  describe('A 한 구장 · B 구장 격자 연결', () => {
    const side = (key: string, teamName: string) => ({ registrationId: `reg-${key}`, teamId: `team-${key}`, teamName });
    const liveB = (overrides: Partial<PublicScheduleEntry> = {}) =>
      live({
        fixtureId: 'fx-b',
        fieldId: 'field-b',
        fieldName: 'B구장',
        home: side('bh', '다른홈'),
        away: side('ba', '다른원정'),
        ...overrides,
      });
    const nextAt = (id: string, time: string, overrides: Partial<PublicScheduleEntry> = {}) =>
      makeEntry({
        fixtureId: id,
        status: 'scheduled',
        scoreStatus: 'unavailable',
        score: null,
        clock: null,
        scheduledAt: `2026-12-06T${time}:00.000Z`,
        home: side(`${id}h`, `${id}홈`),
        away: side(`${id}a`, `${id}원정`),
        ...overrides,
      });
    const mountMode = async (backend: Backend, params: Partial<ScoreboardParams>, seed = makeDetail()) => {
      const view = mount(backend, seed, { ...PARAMS, ...params });
      await advance(0);
      return view;
    };

    it('B: 구장 격자는 본문에, 띠 칸에는 다음 일정이 아니라 방금 끝난 경기가 온다', async () => {
      const backend = tournamentBackend([live(), liveB()]);
      const { container } = await mountMode(backend, { mode: 'b' });

      expect(container.querySelectorAll('[data-sb-cell]')).toHaveLength(2);
      expect(region(container, 'zone')).not.toHaveTextContent('다음 일정');
      expect(region(container, 'zone')).not.toHaveTextContent('방금 끝난 경기');

      backend.setSchedule(
        makeSchedule([live({ status: 'ended', resultState: 'official', scoreStatus: 'official', clock: null }), liveB()]),
      );
      await advance(5_000);

      expect(region(container, 'zone')).toHaveTextContent('방금 끝난 경기');
      expect(region(container, 'body')).not.toHaveTextContent('방금 끝난 경기');
    });

    it('B: 칸은 오늘 경기가 있는 구장만 — 지난주에만 쓴 경기장은 칸이 없다(R5)', async () => {
      const entries = [
        makeLeagueEntry({ status: 'live' }),
        makeLeagueEntry({
          fixtureId: 'lg-last-week',
          status: 'ended',
          resultState: 'official',
          scoreStatus: 'official',
          clock: null,
          fieldId: 'field-seongsu',
          fieldName: '성수 풋살장',
          venue: '성수 풋살장',
          scheduledAt: '2026-11-29T01:00:00.000Z',
        }),
      ];
      const seed = makeLeagueDetail({ entries });
      const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
      const { container } = await mountMode(backend, { mode: 'b' }, seed);

      expect(container.querySelectorAll('[data-sb-cell]')).toHaveLength(1);
      expect(region(container, 'body')).toHaveTextContent('망원 풋살장');
      expect(region(container, 'body')).not.toHaveTextContent('성수 풋살장');
    });

    it('B: 오늘 구장이 하나도 없고 확정을 기다리는 지난 경기만 남았으면 무대 가운데에 「모든 경기가 끝났어요」', async () => {
      const pendingOld = ended({ resultState: 'pending', scoreStatus: 'pending' });
      const { container } = await mountMode(tournamentBackend([pendingOld]), { mode: 'b' });

      expect(screen.getByRole('heading', { name: '모든 경기가 끝났어요' })).toBeInTheDocument();
      expect(container.querySelector('[data-sb-empty]')).toHaveAttribute('data-placement', 'stage');
      expect(container.querySelector('[data-sb-grid]')).toBeNull();
    });

    it('A: 머리 장소는 그 구장 이름, 본문에는 그 구장 경기만, 띠 칸에는 다음 경기 두 개', async () => {
      const backend = tournamentBackend([liveB(), live(), nextAt('n1', '05:30'), nextAt('n2', '05:55'), nextAt('n3', '06:20')]);
      const { container } = await mountMode(backend, { mode: 'a' });

      expect(region(container, 'head')).toHaveTextContent('A구장');
      expect(region(container, 'head')).not.toHaveTextContent('망원 시민체육공원');
      expect(region(container, 'body')).toHaveTextContent('합정 FS');
      expect(region(container, 'body')).not.toHaveTextContent('다른홈');
      expect(region(container, 'body')).not.toHaveTextContent('다음 경기');
      expect(region(container, 'zone')).toHaveTextContent('다음 경기');
      expect(container.querySelectorAll('[data-sb-next-item]')).toHaveLength(2);
      expect(region(container, 'zone')).not.toHaveTextContent('n3홈');
    });

    it('A: 주소의 구장 이름으로 그 구장을 보여 주고 안내는 없다', async () => {
      const backend = tournamentBackend([live(), liveB()]);
      const { container } = await mountMode(backend, { mode: 'a', field: 'B구장' });

      expect(region(container, 'head')).toHaveTextContent('B구장');
      expect(region(container, 'body')).toHaveTextContent('다른홈');
      expect(region(container, 'foot')).not.toHaveTextContent('찾지 못해');
    });

    it('A: 주소의 구장을 못 찾으면 첫 구장을 보이고 바닥 줄에 안내를 계속 띄운다', async () => {
      const backend = tournamentBackend([live(), liveB()]);
      const { container } = await mountMode(backend, { mode: 'a', field: 'Z구장' });

      expect(region(container, 'body')).toHaveTextContent('합정 FS');
      expect(region(container, 'foot')).toHaveTextContent('주소의 구장(Z구장)을 찾지 못해 A구장을 보여 줘요');

      await advance(10_000);
      expect(region(container, 'foot')).toHaveTextContent('주소의 구장(Z구장)을 찾지 못해 A구장을 보여 줘요');
    });

    it('A: 리그는 경기장 이름으로 찾고, 오늘 쓰지 않는 경기장도 다음 경기를 알린다', async () => {
      const entries = [
        makeLeagueEntry({ status: 'live' }),
        makeLeagueEntry({
          fixtureId: 'lg-seongsu',
          round: '4주차',
          status: 'scheduled',
          scoreStatus: 'unavailable',
          score: null,
          clock: null,
          fieldId: 'field-seongsu',
          fieldName: '성수 풋살장',
          venue: '성수 풋살장',
          scheduledAt: NEXT_WEEK_10,
        }),
      ];
      const seed = makeLeagueDetail({ entries });
      const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
      const { container } = await mountMode(backend, { mode: 'a', field: '성수 풋살장' }, seed);

      expect(region(container, 'head')).toHaveTextContent('성수 풋살장');
      expect(region(container, 'body')).toHaveTextContent('다음 경기 4주차 · 12월 12일 (토) 10:00');
      expect(region(container, 'foot')).not.toHaveTextContent('찾지 못해');
    });

    describe('오늘 경기가 하나도 없는 날(리그)', () => {
      const leagueEntry = (fixtureId: string, fieldId: string, fieldName: string, scheduledAt: string, round: string) =>
        makeLeagueEntry({
          fixtureId,
          round,
          status: 'scheduled',
          scoreStatus: 'unavailable',
          score: null,
          clock: null,
          fieldId,
          fieldName,
          venue: fieldName,
          scheduledAt,
        });
      const noMatchToday = () => [
        leagueEntry('lg-mangwon', 'field-mangwon', '망원 풋살장', NEXT_WEEK_10, '4주차'),
        leagueEntry('lg-seongsu', 'field-seongsu', '성수 풋살장', '2026-12-19T01:00:00.000Z', '5주차'),
      ];
      const mountLeague = async (params: Partial<ScoreboardParams>) => {
        const entries = noMatchToday();
        const seed = makeLeagueDetail({ entries });
        const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
        return mountMode(backend, { mode: 'a', ...params }, seed);
      };

      it('머리에 그 구장 이름, 본문에 다른 구장이 아니라 그 구장의 다음 경기 날짜를 보인다', async () => {
        const { container } = await mountLeague({ field: '성수 풋살장' });

        expect(region(container, 'head')).toHaveTextContent('성수 풋살장');
        expect(region(container, 'body')).toHaveTextContent('다음 경기 5주차 · 12월 19일 (토) 10:00');
        expect(region(container, 'body')).not.toHaveTextContent('12월 12일');
        expect(container.querySelector('[data-sb-empty="no_today"]')).toBeNull();
        expect(container.querySelector('[data-sb-board="a"]')).toHaveAttribute('data-field-id', 'field-seongsu');
        expect(region(container, 'foot')).not.toHaveTextContent('찾지 못해');
      });

      it('주소의 구장을 못 찾으면 첫 구장의 다음 경기를 보이고 안내를 계속 띄운다', async () => {
        const { container } = await mountLeague({ field: '성수 풋살 장' });

        expect(region(container, 'head')).toHaveTextContent('망원 풋살장');
        expect(region(container, 'body')).toHaveTextContent('다음 경기 4주차 · 12월 12일 (토) 10:00');
        expect(region(container, 'foot')).toHaveTextContent('주소의 구장(성수 풋살 장)을 찾지 못해 망원 풋살장을 보여 줘요');
      });

      it('그 구장에 앞으로 경기가 없으면 구장 판 안에서 「오늘은 경기가 없어요」', async () => {
        const entries = [
          leagueEntry('lg-mangwon', 'field-mangwon', '망원 풋살장', NEXT_WEEK_10, '4주차'),
          makeLeagueEntry({
            fixtureId: 'lg-seongsu-old',
            status: 'ended',
            resultState: 'official',
            scoreStatus: 'official',
            clock: null,
            fieldId: 'field-seongsu',
            fieldName: '성수 풋살장',
            venue: '성수 풋살장',
            scheduledAt: '2026-11-29T01:00:00.000Z',
          }),
        ];
        const seed = makeLeagueDetail({ entries });
        const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
        const { container } = await mountMode(backend, { mode: 'a', field: '성수 풋살장' }, seed);

        expect(region(container, 'head')).toHaveTextContent('성수 풋살장');
        expect(container.querySelector('[data-sb-board="a"] [data-sb-empty="no_today"]')).not.toBeNull();
        expect(region(container, 'body')).not.toHaveTextContent('12월 12일');
      });
    });

    it('A: 오늘 모든 구장의 경기가 끝나도 그 구장의 마지막 결과를 판에 둔다(D-d)', async () => {
      const backend = tournamentBackend([ended({ scheduledAt: TODAY_10, score: { home: 2, away: 1, penalties: null } })]);
      const { container } = await mountMode(backend, { mode: 'a' });

      expect(screen.queryByRole('heading', { name: '모든 경기가 끝났어요' })).not.toBeInTheDocument();
      expect(container.querySelector('[data-sb-board="a"]')).toHaveAttribute('data-fixture-id', 'fx-end');
      expect(region(container, 'head')).toHaveTextContent('A구장');
      expect(container.querySelector('[data-sb-board="a"] [data-sb-score]')).toHaveTextContent(/2.*1/);
    });

    it('받기 중 404 뒤에는 A·B 판도 띠 칸도 남기지 않는다', async () => {
      for (const mode of ['a', 'b'] as const) {
        const backend = tournamentBackend([live(), liveB(), nextAt('n1', '05:30')]);
        const { container, unmount } = await mountMode(backend, { mode });
        expect(container.querySelector(`[data-sb-board="${mode}"]`)).not.toBeNull();

        backend.failSchedule(404);
        await advance(5_000);

        expect(container.querySelector('[data-sb-board]')).toBeNull();
        expect(region(container, 'zone').textContent).toBe('');
        unmount();
      }
    });
  });

  it('할 일이 없고 대회도 끝나도 바닥 동기화 문구는 간결한 「실시간 · HH:MM:SS」 를 유지한다', async () => {
    const completed = mount(tournamentBackend([ended()]), makeDetail({ status: 'completed' }));
    await advance(0);
    expect(screen.getByText('실시간 · 14:08:21')).toBeInTheDocument();
    completed.unmount();

    mount(tournamentBackend([ended()]), makeDetail({ status: 'in_progress' }));
    await advance(0);
    expect(screen.getByText('실시간 · 14:08:21')).toBeInTheDocument();
  });

  describe('연결 끊김', () => {
    it('두 번 연달아 실패하면 주황 안내와 흐린 판, 돌아오면 사라진다. 마지막 값은 그대로 둔다', async () => {
      const backend = tournamentBackend([live()]);
      const { container } = mount(backend);
      await advance(0);
      expect(region(container, 'body')).toHaveAttribute('data-stale', 'false');

      backend.failSchedule(503);
      await advance(2_000);
      expect(screen.queryByText(/연결이 잠깐 끊겼어요/)).not.toBeInTheDocument();

      await advance(10_000);
      expect(screen.getByText('연결이 잠깐 끊겼어요 · 다시 연결하는 중 · 마지막 점수 14:08')).toBeInTheDocument();
      expect(region(container, 'body')).toHaveAttribute('data-stale', 'true');
      expect(container.querySelector('[data-sb-board]')).not.toBeNull();
      expect(screen.queryByText(/실시간 ·/)).not.toBeInTheDocument();

      backend.failSchedule(null);
      await advance(10_000);
      expect(screen.queryByText(/연결이 잠깐 끊겼어요/)).not.toBeInTheDocument();
      expect(region(container, 'body')).toHaveAttribute('data-stale', 'false');
      expect(screen.getByText('실시간 · 14:08:43')).toBeInTheDocument();
    });

    it('기기의 네트워크가 끊겨도 점수만 멈추지 않고 주황 안내가 나온다', async () => {
      const backend = tournamentBackend([live()]);
      const { container } = mount(backend);
      await advance(0);

      onlineManager.setOnline(false);
      backend.failSchedule(NETWORK_FAILURE);
      await advance(2_000);
      await advance(10_000);

      expect(screen.getByText('연결이 잠깐 끊겼어요 · 다시 연결하는 중 · 마지막 점수 14:08')).toBeInTheDocument();
      expect(region(container, 'body')).toHaveAttribute('data-stale', 'true');
    });

    it('첫 받기부터 두 번 실패하면 「마지막 점수」 부분을 뺀 안내', async () => {
      const backend = tournamentBackend([live()]);
      backend.failSchedule(503);
      mount(backend);

      await advance(0);
      await advance(10_000);

      expect(screen.getByText('연결이 잠깐 끊겼어요 · 다시 연결하는 중')).toBeInTheDocument();
    });
  });

  describe('바닥 줄 안내', () => {
    it('진행 중 점수가 모두 비공개면 안내를 한 줄 더 붙인다', async () => {
      const hidden = live({ scoreStatus: 'unavailable', score: null, clock: null, periodBreak: null });
      mount(tournamentBackend([hidden]));
      await advance(0);

      expect(screen.getByText('진행 중 점수는 경기가 끝나면 나와요')).toBeInTheDocument();
      expect(screen.getByText('실시간 · 14:08:21')).toBeInTheDocument();
    });

    it('공개되는 진행 중 경기가 하나라도 있으면 붙이지 않는다', async () => {
      const hidden = live({ fixtureId: 'fx-hidden', scoreStatus: 'unavailable', score: null, clock: null });
      mount(tournamentBackend([hidden, live({ fixtureId: 'fx-open', fieldId: 'field-b', fieldName: 'B구장' })]));
      await advance(0);

      expect(screen.queryByText('진행 중 점수는 경기가 끝나면 나와요')).not.toBeInTheDocument();
    });

    it('진행 중 경기가 없으면 붙이지 않는다', async () => {
      mount(tournamentBackend([scheduledLater({ scheduledAt: TODAY_10 })]));
      await advance(0);

      expect(screen.queryByText('진행 중 점수는 경기가 끝나면 나와요')).not.toBeInTheDocument();
    });
  });

  describe('화면 켜 두기', () => {
    it('열 때와 화면이 다시 보일 때 요청한다', async () => {
      mount(tournamentBackend([live()]));
      await advance(0);
      expect(wakeLockRequest).toHaveBeenCalledTimes(1);
      expect(wakeLockRequest).toHaveBeenCalledWith('screen');

      await act(async () => {
        fireEvent(document, new Event('visibilitychange'));
      });

      expect(wakeLockRequest).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/화면 켜 두기를 지원하지 않아요/)).not.toBeInTheDocument();
    });

    it('지원하지 않으면 바닥 줄에 TV 절전 안내를 낸다', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      stubWakeLock(false);
      mount(tournamentBackend([live()]));
      await advance(0);

      expect(screen.getByText('이 브라우저는 화면 켜 두기를 지원하지 않아요 · TV 절전을 꺼 주세요')).toBeInTheDocument();
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });
  });

  describe('전체 화면과 커서', () => {
    it('지원하면 버튼이 있고, 누르면 전체 화면을 요청한다', async () => {
      mount(tournamentBackend([live()]));
      await advance(0);

      fireEvent.click(screen.getByRole('button', { name: '전체 화면' }));

      expect(requestFullscreen).toHaveBeenCalledTimes(1);
    });

    it('처음 열면 판 위에 큰 「전체 화면으로 보기」 안내가 뜨고, 누르면 전체 화면을 요청하며 걷힌다', async () => {
      mount(tournamentBackend([live()]));
      await advance(100);

      const gate = screen.getByRole('dialog', { name: 'TV 에 꽉 차게 띄울까요?' });
      const enter = within(gate).getByRole('button', { name: '전체 화면으로 보기' });
      expect(enter).toHaveFocus();
      expect(requestFullscreen).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(enter);
      });

      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('브라우저가 전체 화면을 거절하면 안내가 남고 방법을 알려 주며, 해제 표시는 남지 않는다', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      requestFullscreen.mockRejectedValueOnce(new Error('denied'));
      mount(tournamentBackend([live()]));
      await advance(100);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: '전체 화면으로 보기' }));
      });

      expect(screen.getByRole('dialog', { name: 'TV 에 꽉 차게 띄울까요?' })).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('전체 화면을 열지 못했어요');
      expect(window.sessionStorage.getItem('teameet.scoreboard.fullscreenGate')).toBeNull();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('전체 화면을 열지 못했어요'), expect.any(Error));
      warn.mockRestore();
    });

    it('아무도 안 누르면 15초 뒤 안내가 접히고, 머리 줄 「전체 화면」 버튼은 가만히 있어도 보인다 — 사람 손길이 닿으면 보통 규칙으로 돌아간다', async () => {
      mount(tournamentBackend([live()]));
      await advance(SCOREBOARD_TIMING.cursorIdleMs);
      const button = screen.getByRole('button', { name: '전체 화면' });
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(button).toHaveAttribute('data-visible', 'false');

      await advance(SCOREBOARD_TIMING.fullscreenGateMs - SCOREBOARD_TIMING.cursorIdleMs);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(button).toHaveAttribute('data-visible', 'true');

      act(() => {
        fireEvent.mouseMove(document.body);
      });
      await advance(SCOREBOARD_TIMING.cursorIdleMs);
      expect(button).toHaveAttribute('data-visible', 'false');
    });

    it('같은 탭에서 안내를 닫은 뒤 다시 열면(자동 새로고침 등) 안내가 뜨지 않는다', async () => {
      const first = mount(tournamentBackend([live()]));
      await advance(100);
      fireEvent.click(screen.getByRole('button', { name: '전광판 바로 보기' }));
      first.unmount();

      mount(tournamentBackend([live()]));
      await advance(100);

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('버튼은 머리 줄 안에서 시계 바로 앞에 있다 — 시계 위에 떠 있지 않다', async () => {
      const { container } = mount(tournamentBackend([live()]));
      await advance(0);
      const head = region(container, 'head');
      const button = screen.getByRole('button', { name: '전체 화면' });
      const clock = within(head).getByText('14:08:21');

      expect(head).toContainElement(button);
      expect(button.nextElementSibling).toBe(clock);
    });

    it('이미 전체 화면이면 「전체 화면 끝내기」 이고 누르면 끝낸다', async () => {
      mount(tournamentBackend([live()]));
      await advance(0);
      fullscreenElement = document.documentElement;
      act(() => {
        fireEvent(document, new Event('fullscreenchange'));
      });

      fireEvent.click(screen.getByRole('button', { name: '전체 화면 끝내기' }));

      expect(exitFullscreen).toHaveBeenCalledTimes(1);
    });

    it('지원하지 않으면 버튼을 그리지 않는다', async () => {
      stubFullscreen(false);
      mount(tournamentBackend([live()]));
      await advance(0);

      expect(screen.queryByRole('button', { name: /전체 화면/ })).not.toBeInTheDocument();
    });

    it('웹킷 접두사만 있는 브라우저도 전체 화면을 지원하는 것으로 본다', async () => {
      Reflect.deleteProperty(document, 'fullscreenEnabled');
      Object.defineProperty(document, 'webkitFullscreenEnabled', { configurable: true, value: true });
      mount(tournamentBackend([live()]));
      await advance(0);

      expect(screen.getByRole('button', { name: '전체 화면' })).toBeInTheDocument();
      Reflect.deleteProperty(document, 'webkitFullscreenEnabled');
    });

    it('3초 가만히 있으면 커서·버튼을 숨기고, 움직이면 다시 보인다', async () => {
      const { container } = mount(tournamentBackend([live()]));
      await advance(0);
      const root = container.querySelector('[data-sb-root]');
      const button = screen.getByRole('button', { name: '전체 화면' });
      expect(root).toHaveAttribute('data-idle', 'false');
      expect(button).toHaveAttribute('data-visible', 'true');

      await advance(3000);
      expect(root).toHaveAttribute('data-idle', 'true');
      expect(button).toHaveAttribute('data-visible', 'false');

      act(() => {
        fireEvent.mouseMove(document.body);
      });
      expect(root).toHaveAttribute('data-idle', 'false');
      expect(button).toHaveAttribute('data-visible', 'true');
    });

    it('커서가 숨어도 키보드로 버튼에 포커스가 가면 버튼이 보인다', async () => {
      mount(tournamentBackend([live()]));
      await advance(3000);
      const button = screen.getByRole('button', { name: '전체 화면' });
      expect(button).toHaveAttribute('data-visible', 'false');

      act(() => button.focus());
      expect(button).toHaveAttribute('data-visible', 'true');

      act(() => button.blur());
      expect(button).toHaveAttribute('data-visible', 'false');
    });

    it('상단 표시 설정 팝오버에서 팀 파울 · 순위를 끄면 즉시 숨겨지고 주소의 hide 파라미터도 갱신된다', async () => {
      window.history.replaceState(null, '', '/tournaments/t1/scoreboard');
      mount(
        tournamentBackend([
          live({
            teamFouls: { periodNumber: 2, threshold: 5, home: 3, away: 5 },
          }),
        ]),
      );
      await advance(0);

      expect(screen.getByText('파울 3/5')).toBeInTheDocument();
      expect(screen.getByText('10m 프리킥')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '표시 설정' }));
      const foulsSwitch = screen.getByRole('switch', { name: '팀 파울' });
      expect(foulsSwitch).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(foulsSwitch);

      expect(screen.queryByText('파울 3/5')).not.toBeInTheDocument();
      expect(window.location.search).toBe('?hide=fouls');
    });

    it('표시 설정 팝오버는 Esc 로 닫힌다', async () => {
      mount(tournamentBackend([live()]));
      await advance(0);
      fireEvent.click(screen.getByRole('button', { name: '전광판 바로 보기' }));
      fireEvent.click(screen.getByRole('button', { name: '표시 설정' }));
      expect(screen.getByRole('dialog', { name: '전광판 표시 설정' })).toBeInTheDocument();

      fireEvent.keyDown(document, { key: 'Escape' });

      expect(screen.queryByRole('dialog', { name: '전광판 표시 설정' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '표시 설정' })).toHaveAttribute('aria-expanded', 'false');
    });

    it('상단 표시 설정 팝오버는 축구 대회에서 팀 파울을 빼고, 공개하는 항목만 보여 준다', async () => {
      const soccer = makeDetail({
        sport: { code: 'soccer', name: '축구' },
        groups: [makeGroup({ phase: 'group' })],
      });
      const backend = createScoreboardBackend({ detail: soccer, schedule: makeSchedule([live()]) });
      mount(backend, soccer);
      await advance(0);

      fireEvent.click(screen.getByRole('button', { name: '표시 설정' }));
      expect(screen.getByRole('switch', { name: '순위 · 골득실' })).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: '팀 파울' })).toBeNull();
      expect(screen.getByRole('switch', { name: '경고 · 퇴장' })).toBeInTheDocument();
      expect(screen.getByText('이 대회에서 공개하는 항목만 고를 수 있어요')).toBeInTheDocument();
    });

    it('점수가 모두 비공개인 대회는 순위 외 점수·시계 의존 항목을 표시 설정에서 뺀다', async () => {
      const detail = makeDetail({ groups: [makeGroup({ phase: 'group' })] });
      const withheld = live({ scoreStatus: 'unavailable', score: null, clock: null, periodBreak: null });
      const backend = createScoreboardBackend({ detail, schedule: makeSchedule([withheld]) });
      mount(backend, detail);
      await advance(0);

      fireEvent.click(screen.getByRole('button', { name: '표시 설정' }));
      expect(screen.getByRole('switch', { name: '순위 · 골득실' })).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: '팀 파울' })).toBeNull();
      expect(screen.queryByRole('switch', { name: '경고 · 퇴장' })).toBeNull();
      expect(screen.queryByRole('switch', { name: '득점자' })).toBeNull();
      expect(screen.queryByRole('switch', { name: '경기 시계' })).toBeNull();
    });

    it('운영자 설정에서 일부 항목을 끄면 ?hide= 없이도 본문(BoardC·BoardA)과 설정 팝오버에서 강제로 숨겨진다', async () => {
      window.history.replaceState(null, '', '/tournaments/tournament-1/scoreboard');
      const detail: SeedDetail = {
        ...makeDetail({ groups: [makeGroup({ phase: 'group' })] }),
        scoreboardDisplayOptions: { fouls: false, cards: false },
      };
      const entry = live({
        teamFouls: { periodNumber: 2, threshold: 5, home: 3, away: 5 },
        cards: [makeCard({ side: 'home', cardColor: 'YELLOW' })],
        scorers: [makeScorer({ side: 'home', participantName: '김민수', period: 1, clockMs: 12 * 60_000 })],
        clock: { periodNumber: 1, elapsedMs: 60_000, isPaused: false },
      });
      const standings = [
        makeStanding({ registrationId: 'reg-home', teamId: 'team-home', position: 1, points: 3, goalsFor: 2, goalsAgainst: 0 }),
      ];

      // BoardC
      const backendC = createScoreboardBackend({
        detail: detail as ReturnType<typeof makeDetail>,
        schedule: makeSchedule([entry], { standings }),
      });
      const viewC = mount(backendC, detail);
      await advance(0);

      expect(screen.queryByText('파울 3/5')).not.toBeInTheDocument();
      expect(screen.queryByText('10m 프리킥')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/경고/)).not.toBeInTheDocument();
      expect(screen.getByText('1위 · 승점 3 · 득실 +2')).toBeInTheDocument();
      expect(screen.getByText(/김민수/)).toBeInTheDocument();
      expect(screen.getByText(/전반 1:00/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '표시 설정' }));
      expect(screen.getByRole('switch', { name: '순위 · 골득실' })).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: '팀 파울' })).toBeNull();
      expect(screen.queryByRole('switch', { name: '경고 · 퇴장' })).toBeNull();
      expect(screen.getByRole('switch', { name: '득점자' })).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: '경기 시계' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('switch', { name: '득점자' }));
      expect(screen.queryByText(/김민수/)).not.toBeInTheDocument();
      expect(window.location.search).toBe('?hide=scorers');
      viewC.unmount();

      // BoardA (?hide= 없이 열어도 강제 숨김)
      const backendA = createScoreboardBackend({
        detail: detail as ReturnType<typeof makeDetail>,
        schedule: makeSchedule([entry], { standings }),
      });
      const { container } = mount(backendA, detail, { ...PARAMS, mode: 'a' });
      await advance(0);

      expect(container.querySelector('[data-sb-board="a"]')).not.toBeNull();
      expect(screen.queryByText('파울 3/5')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/경고/)).not.toBeInTheDocument();
      expect(screen.getByText('1위 · 승점 3 · 득실 +2')).toBeInTheDocument();
      expect(screen.getByText(/김민수/)).toBeInTheDocument();
      expect(container.querySelector('[data-sb-clock]')).not.toBeNull();
    });

    it('운영자 설정에서 5개 항목을 모두 끄면 표시 설정 버튼 자체가 사라지고 본문 추가 항목도 모두 숨겨진다', async () => {
      const detail: SeedDetail = {
        ...makeDetail({ groups: [makeGroup({ phase: 'group' })] }),
        scoreboardDisplayOptions: { standing: false, fouls: false, cards: false, scorers: false, clock: false },
      };
      const entry = live({
        score: { home: 1, away: 0, penalties: null },
        teamFouls: { periodNumber: 2, threshold: 5, home: 3, away: 5 },
        cards: [makeCard({ side: 'home', cardColor: 'YELLOW' })],
        scorers: [makeScorer({ side: 'home', participantName: '김민수', period: 1, clockMs: 12 * 60_000 })],
        clock: { periodNumber: 1, elapsedMs: 60_000, isPaused: false },
      });
      const standings = [
        makeStanding({ registrationId: 'reg-home', teamId: 'team-home', position: 1, points: 3, goalsFor: 2, goalsAgainst: 0 }),
      ];

      const backend = createScoreboardBackend({
        detail: detail as ReturnType<typeof makeDetail>,
        schedule: makeSchedule([entry], { standings }),
      });
      const { container } = mount(backend, detail);
      await advance(0);

      expect(screen.queryByRole('button', { name: '표시 설정' })).not.toBeInTheDocument();
      expect(screen.queryByText('1위 · 승점 3 · 득실 +2')).not.toBeInTheDocument();
      expect(screen.queryByText('파울 3/5')).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/경고/)).not.toBeInTheDocument();
      expect(screen.queryByText(/김민수/)).not.toBeInTheDocument();
      expect(screen.queryByText(/전반 1:00/)).not.toBeInTheDocument();
      expect(within(region(container, 'body')).getByRole('img', { name: '1 대 0' })).toBeInTheDocument();
    });
  });

  it('움직임 줄이기 설정이면 페이지 루트에 reduced 를 표시한다', async () => {
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    const { container } = mount(tournamentBackend([live()]));
    await advance(0);

    expect(container.querySelector('[data-sb-mode]')).toHaveAttribute('data-motion', 'reduced');
  });

  describe('빈 상태', () => {
    it('대진이 공개되기 전인 대회', async () => {
      mount(tournamentBackend([], { bracketPublished: false }));
      await advance(0);

      expect(screen.getByRole('heading', { name: '대진이 공개되면 여기에 경기가 나와요' })).toBeInTheDocument();
    });

    it('오늘 경기가 없고 다음 경기가 있으면 다음 경기 날짜·시각을 한국 시각으로', async () => {
      mount(tournamentBackend([scheduledLater()]), makeDetail(), { ...PARAMS, mode: 'b' });
      await advance(0);

      expect(screen.getByRole('heading', { name: '오늘은 경기가 없어요' })).toBeInTheDocument();
      expect(screen.getByText('다음 경기 12월 12일 (토) 10:00')).toBeInTheDocument();
    });

    it('모든 경기가 끝났으면 「모든 경기가 끝났어요」', async () => {
      mount(tournamentBackend([ended()]));
      await advance(0);

      expect(screen.getByRole('heading', { name: '모든 경기가 끝났어요' })).toBeInTheDocument();
    });

    describe('C 는 빈 상태를 왼쪽 판에만 그리고 오른쪽 판은 계속 보인다(R9)', () => {
      const withStandings = () => {
        const detail = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] });
        return { detail, standings: [makeStanding()] };
      };
      const mountC = async (entries: PublicScheduleEntry[], mode: ScoreboardParams['mode']) => {
        const { detail, standings } = withStandings();
        const backend = createScoreboardBackend({ detail, schedule: makeSchedule(entries, { standings }) });
        const view = mount(backend, detail, { ...PARAMS, mode });
        await advance(0);
        return view;
      };

      it('모든 경기가 끝난 날', async () => {
        const { container } = await mountC([ended({ scheduledAt: TODAY_10 })], 'c');

        const leftPanel = container.querySelector('[data-sb-left]') as HTMLElement;
        expect(within(leftPanel).getByRole('heading', { name: '모든 경기가 끝났어요' })).toBeInTheDocument();
        expect(leftPanel.querySelector('[data-sb-empty]')).toHaveAttribute('data-placement', 'left');
        expect(container.querySelector('[data-sb-right]')).toHaveTextContent('A조 순위');
      });

      it('오늘 경기가 없는 날 — 다음 경기 안내도 왼쪽 판에', async () => {
        const { container } = await mountC([scheduledLater()], 'c');

        const leftPanel = container.querySelector('[data-sb-left]') as HTMLElement;
        expect(within(leftPanel).getByText('다음 경기 12월 12일 (토) 10:00')).toBeInTheDocument();
        expect(container.querySelector('[data-sb-right]')).toHaveTextContent('A조 순위');
      });

      it('C 가 아닌 모드는 무대 가운데에 그리고 판이 없다', async () => {
        const { container } = await mountC([scheduledLater()], 'b');

        expect(container.querySelector('[data-sb-empty]')).toHaveAttribute('data-placement', 'stage');
        expect(container.querySelector('[data-sb-left]')).toBeNull();
        expect(container.querySelector('[data-sb-right]')).toBeNull();
      });
    });

    it('오늘 마지막 경기가 시작 시각이 지나도 시작하지 않았으면 끝난 것이 아니다', async () => {
      mount(tournamentBackend([ended({ scheduledAt: '2026-12-06T00:00:00.000Z' }), scheduledLater({ scheduledAt: TODAY_10 })]));
      await advance(0);

      expect(screen.queryByText('모든 경기가 끝났어요')).not.toBeInTheDocument();
    });

    it('구장이 하나도 없으면 한 구장 화면은 주소를 바꾸라고 알린다', async () => {
      mount(tournamentBackend([live({ fieldId: null, fieldName: null })]), makeDetail(), { ...PARAMS, mode: 'a' });
      await advance(0);

      expect(screen.getByRole('heading', { name: '구장이 정해진 경기가 없어요' })).toBeInTheDocument();
      expect(screen.getByText('주소에서 mode=c 로 열어 주세요')).toBeInTheDocument();
    });

    it('취소된 경기는 판단에 넣지 않는다 — 취소 경기만 있으면 일정이 없는 것이다', async () => {
      mount(tournamentBackend([live({ status: 'cancelled' })]));
      await advance(0);

      expect(screen.getByRole('heading', { name: '경기 일정이 정해지면 여기에 나와요' })).toBeInTheDocument();
    });
  });

  describe('받기 중 404', () => {
    it('끊김이 아니라 비공개 안내이고 판도 마지막 값도 남기지 않는다', async () => {
      const backend = tournamentBackend([live()]);
      const { container } = mount(backend);
      await advance(0);
      expect(container.querySelector('[data-sb-board]')).not.toBeNull();

      expect(screen.getByRole('img', { name: '1 대 0' })).toBeInTheDocument();

      backend.failSchedule(404);
      await advance(5_000);

      expect(screen.getByRole('heading', { name: '공개된 대회·리그만 볼 수 있어요' })).toBeInTheDocument();
      expect(container.querySelector('[data-sb-board]')).toBeNull();
      expect(screen.queryByRole('img', { name: '1 대 0' })).not.toBeInTheDocument();
      expect(region(container, 'zone')).not.toHaveTextContent('다음 일정');
      expect(screen.queryByText(/연결이 잠깐 끊겼어요/)).not.toBeInTheDocument();
      expect(screen.queryByText(/실시간 ·/)).not.toBeInTheDocument();
    });

    it('받기를 계속해서 다시 공개되면 판이 저절로 돌아온다', async () => {
      const backend = tournamentBackend([live()]);
      const { container } = mount(backend);
      await advance(0);
      backend.failSchedule(404);
      await advance(5_000);

      backend.failSchedule(null);
      await advance(10_000);

      expect(screen.queryByText('공개된 대회·리그만 볼 수 있어요')).not.toBeInTheDocument();
      expect(container.querySelector('[data-sb-board]')).not.toBeNull();
    });
  });

  describe('정규 리그', () => {
    const EMPTY_TITLES = [
      '공개된 대회·리그만 볼 수 있어요',
      '대진이 공개되면 여기에 경기가 나와요',
      '경기 일정이 정해지면 여기에 나와요',
      '오늘은 경기가 없어요',
      '모든 경기가 끝났어요',
      '구장이 정해진 경기가 없어요',
      '불러오는 중',
    ];

    function leagueBackend(entries: PublicScheduleEntry[]) {
      const seed = makeLeagueDetail({ entries });
      return {
        seed,
        backend: createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) }),
      };
    }

    it('오늘 진행 중 경기가 있으면 빈 상태가 아니고, 머리 장소는 오늘 경기장이다', async () => {
      const { seed, backend } = leagueBackend([makeLeagueEntry({ status: 'live' })]);
      const { container } = mount(backend, seed);
      await advance(0);

      expect(region(container, 'head')).toHaveTextContent('망원 풋살장');
      expect(container.querySelector('[data-sb-board]')).not.toBeNull();
      for (const title of EMPTY_TITLES) expect(screen.queryByText(title)).not.toBeInTheDocument();
    });

    it('일정이 0건이면 대진 공개 문구가 아니라 일정 안내', async () => {
      const seed = makeLeagueDetail({ entries: [] });
      const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule([], []) });
      mount(backend, seed);
      await advance(0);

      expect(screen.getByRole('heading', { name: '경기 일정이 정해지면 여기에 나와요' })).toBeInTheDocument();
      expect(screen.queryByText('대진이 공개되면 여기에 경기가 나와요')).not.toBeInTheDocument();
    });

    it('다음 경기 문구에 주차가 붙는다', async () => {
      const next = makeLeagueEntry({ status: 'scheduled', round: '4주차', scheduledAt: NEXT_WEEK_10 });
      const { seed, backend } = leagueBackend([next]);
      mount(backend, seed, { ...PARAMS, mode: 'b' });
      await advance(0);

      expect(screen.getByText('다음 경기 4주차 · 12월 12일 (토) 10:00')).toBeInTheDocument();
    });

    it('C 는 순위 → 그날 경기 쪽을 돌리고 대진 쪽·대진 공개 문구가 없다', async () => {
      const entries = [makeLeagueEntry({ status: 'live', score: { home: 1, away: 0, penalties: null } })];
      const seed = makeLeagueDetail({ entries });
      const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
      const { container } = mount(backend, seed);
      await advance(0);

      const rightPanel = () => container.querySelector('[data-sb-right]') as HTMLElement;
      expect(rightPanel()).toHaveTextContent('1부 순위');
      await advance(15_000);
      expect(rightPanel()).toHaveTextContent('3주차 경기');
      expect(screen.queryByText('결선 대진')).not.toBeInTheDocument();
      expect(screen.queryByText(/대진이 공개되면/)).not.toBeInTheDocument();
      expect(within(container.querySelector('[data-sb-left]') as HTMLElement).getByText('경기 중')).toBeInTheDocument();
    });

    it('받기 중 보류되면(404) 비공개 안내로 바뀌고 장소 알약·판을 남기지 않는다', async () => {
      const { seed, backend } = leagueBackend([makeLeagueEntry({ status: 'live' })]);
      const { container } = mount(backend, seed);
      await advance(0);
      expect(region(container, 'head')).toHaveTextContent('망원 풋살장');

      backend.failSchedule(404);
      await advance(5_000);

      expect(screen.getByRole('heading', { name: '공개된 대회·리그만 볼 수 있어요' })).toBeInTheDocument();
      expect(region(container, 'head')).not.toHaveTextContent('망원 풋살장');
      expect(container.querySelector('[data-sb-board]')).toBeNull();
    });
  });

  describe('자동 순환(mode=auto)', () => {
    const AUTO: ScoreboardParams = { ...PARAMS, mode: 'auto' };
    const side = (key: string, teamName: string) => ({ registrationId: `reg-${key}`, teamId: `team-${key}`, teamName });
    const liveB = (overrides: Partial<PublicScheduleEntry> = {}) =>
      live({
        fixtureId: 'fx-b',
        fieldId: 'field-b',
        fieldName: 'B구장',
        home: side('bh', '다른홈'),
        away: side('ba', '다른원정'),
        ...overrides,
      });
    const foot = (container: HTMLElement) => region(container, 'foot');
    const boardKind = (container: HTMLElement) => container.querySelector('[data-sb-board]')?.getAttribute('data-sb-board');

    async function mountAuto(backend: Backend, params: Partial<ScoreboardParams> = {}, seed = makeDetail()) {
      const view = mount(backend, seed, { ...AUTO, ...params });
      await advance(0);
      return view;
    }

    it('C 45초 → 구장 격자 → 진행 중 구장 A(구장 순서) → C, 바닥 줄 다음 칸 이름과 머리 줄 장소가 따라 바뀐다', async () => {
      const { container } = await mountAuto(tournamentBackend([live(), liveB()]));
      expect(boardKind(container)).toBe('c');
      expect(foot(container)).toHaveTextContent('자동 · 다음: 구장 전체');

      await advance(44_000);
      expect(boardKind(container)).toBe('c');

      await advance(1_000);
      expect(boardKind(container)).toBe('b');
      expect(container.querySelectorAll('[data-sb-cell]')).toHaveLength(2);
      expect(foot(container)).toHaveTextContent('자동 · 다음: A구장');

      await advance(15_000);
      expect(boardKind(container)).toBe('a');
      expect(container.querySelector('[data-sb-board="a"]')).toHaveAttribute('data-field-id', 'field-a');
      expect(region(container, 'head')).toHaveTextContent('A구장');
      expect(foot(container)).toHaveTextContent('자동 · 다음: B구장');

      await advance(10_000);
      expect(container.querySelector('[data-sb-board="a"]')).toHaveAttribute('data-field-id', 'field-b');
      expect(region(container, 'head')).toHaveTextContent('B구장');
      expect(foot(container)).toHaveTextContent('자동 · 다음: 진행판');

      await advance(10_000);
      expect(boardKind(container)).toBe('c');
      expect(region(container, 'head')).not.toHaveTextContent('B구장');
      expect(foot(container)).toHaveTextContent('자동 · 다음: 구장 전체');
    });

    it('구장 일곱 곳이면 격자는 두 쪽이고 쪽마다 15초씩 보인다', async () => {
      const entries = [1, 2, 3, 4, 5, 6, 7].map((n) =>
        live({
          fixtureId: `fx-${n}`,
          fieldId: `field-${n}`,
          fieldName: `${n}구장`,
          home: side(`h${n}`, `홈${n}`),
          away: side(`a${n}`, `원정${n}`),
        }),
      );
      const { container } = await mountAuto(tournamentBackend(entries));

      await advance(45_000);
      expect(container.querySelector('[data-sb-pager]')).toHaveTextContent('1 / 2');
      expect(container.querySelectorAll('[data-sb-cell]')).toHaveLength(6);
      expect(foot(container)).toHaveTextContent('자동 · 다음: 구장 전체');

      await advance(15_000);
      expect(container.querySelector('[data-sb-pager]')).toHaveTextContent('2 / 2');
      expect(container.querySelectorAll('[data-sb-cell]')).toHaveLength(1);
      expect(foot(container)).toHaveTextContent('자동 · 다음: 1구장');
    });

    it('경기장이 한 곳인 리그는 구장 격자 없이 C → 그 경기장 A → C 이고 다음 칸 이름이 경기장 이름이다(R10)', async () => {
      const entries = [makeLeagueEntry({ status: 'live' })];
      const seed = makeLeagueDetail({ entries });
      const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
      const { container } = await mountAuto(backend, {}, seed);
      expect(foot(container)).toHaveTextContent('자동 · 다음: 망원 풋살장');

      await advance(44_000);
      expect(boardKind(container)).toBe('c');
      await advance(1_000);
      expect(boardKind(container)).toBe('a');
      expect(foot(container)).toHaveTextContent('자동 · 다음: 진행판');

      await advance(10_000);
      expect(boardKind(container)).toBe('c');
      expect(container.querySelector('[data-sb-board="b"]')).toBeNull();
    });

    it('C 칸 안에서 오른쪽 판은 그대로 15초마다 넘어간다', async () => {
      const entries = [makeLeagueEntry({ status: 'live' })];
      const seed = makeLeagueDetail({ entries });
      const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
      const { container } = await mountAuto(backend, {}, seed);
      const rightPanel = () => container.querySelector('[data-sb-right]') as HTMLElement;

      expect(rightPanel()).toHaveTextContent('1부 순위');
      await advance(15_000);
      expect(boardKind(container)).toBe('c');
      expect(rightPanel()).toHaveTextContent('3주차 경기');
    });

    it('도는 칸이 C 하나뿐이면 바닥 줄은 「자동」만 — 자기 자신을 다음 칸으로 알리지 않는다', async () => {
      const upcoming = makeEntry({
        fixtureId: 'fx-up',
        status: 'scheduled',
        scoreStatus: 'unavailable',
        score: null,
        clock: null,
        scheduledAt: '2026-12-06T05:20:00.000Z',
      });
      const { container } = await mountAuto(tournamentBackend([upcoming]));

      expect(boardKind(container)).toBe('c');
      expect(within(foot(container)).getByText('자동')).toBeInTheDocument();
      expect(foot(container)).not.toHaveTextContent('다음:');
    });

    it('오늘 경기가 없는 날은 C 만 돌고, 안내는 왼쪽 판에만 그리고 오른쪽 판은 계속 보인다(R9)', async () => {
      const detail = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: null })] });
      const backend = createScoreboardBackend({
        detail,
        schedule: makeSchedule([scheduledLater()], { standings: [makeStanding()] }),
      });
      const { container } = await mountAuto(backend, {}, detail);

      const leftPanel = container.querySelector('[data-sb-left]') as HTMLElement;
      expect(within(leftPanel).getByText('오늘은 경기가 없어요')).toBeInTheDocument();
      expect(leftPanel.querySelector('[data-sb-empty]')).toHaveAttribute('data-placement', 'left');
      expect(container.querySelector('[data-sb-right]')).toHaveTextContent('A조 순위');

      await advance(45_000);
      expect(boardKind(container)).toBe('c');
      expect(container.querySelector('[data-sb-right]')).toHaveTextContent('A조 순위');
    });

    it('주소의 field 는 쓰지 않는다 — A 칸에서도 주소 구장 안내가 나오지 않는다', async () => {
      const { container } = await mountAuto(tournamentBackend([live()]), { field: '없는구장' });
      await advance(45_000);

      expect(boardKind(container)).toBe('a');
      expect(foot(container)).not.toHaveTextContent('주소의 구장');
      expect(region(container, 'head')).toHaveTextContent('A구장');
    });

    it('움직임 줄이기 설정이어도 순환은 멈추지 않는다', async () => {
      window.matchMedia = ((query: string) => ({
        matches: true,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      const { container } = await mountAuto(tournamentBackend([live(), liveB()]));
      expect(container.querySelector('[data-sb-mode]')).toHaveAttribute('data-motion', 'reduced');

      await advance(45_000);
      expect(boardKind(container)).toBe('b');
    });

    it('받기 중 404 뒤에는 판도 「자동」 안내도 남기지 않고, 다시 공개되면 돌아온다', async () => {
      const backend = tournamentBackend([live(), liveB()]);
      const { container } = await mountAuto(backend);
      expect(foot(container)).toHaveTextContent('자동 · 다음: 구장 전체');

      backend.failSchedule(404);
      await advance(5_000);
      expect(screen.getByRole('heading', { name: '공개된 대회·리그만 볼 수 있어요' })).toBeInTheDocument();
      expect(container.querySelector('[data-sb-board]')).toBeNull();
      expect(foot(container)).not.toHaveTextContent('자동');

      backend.failSchedule(null);
      await advance(10_000);
      expect(container.querySelector('[data-sb-board]')).not.toBeNull();
      expect(foot(container)).toHaveTextContent('자동 · 다음:');
    });
  });

  describe('폰 세로 — 모드 c 만 세로 무대, 나머지는 TV 비율 그대로', () => {
    /** 폰 세로 질의만 참으로 답하는 matchMedia 스텁 — 불가피한 브라우저 API 대역 */
    const stubPortraitNarrow = (matches: boolean) => {
      window.matchMedia = ((query: string) => ({
        matches: matches && query === PORTRAIT_NARROW_QUERY,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
    };
    const detail = makeDetail({ groups: [makeGroup({ id: 'group-a', name: 'A조', advanceCount: 2 })] });
    const sixTeams = Array.from({ length: 6 }, (_, i) =>
      makeStanding({ registrationId: `reg-${i + 1}`, teamId: `team-${i + 1}`, teamName: `${i + 1}번팀`, position: i + 1 }),
    );
    const standingRows = (container: HTMLElement) => container.querySelectorAll('[data-sb-right] tbody tr').length;
    const mountWith = async (portrait: boolean, mode: ScoreboardParams['mode'], entries: PublicScheduleEntry[]) => {
      stubPortraitNarrow(portrait);
      const backend = createScoreboardBackend({ detail, schedule: makeSchedule(entries, { standings: sixTeams }) });
      const view = mount(backend, detail, { ...PARAMS, mode });
      await advance(0);
      return view;
    };

    it('모드 c + 폰 세로: 여섯 팀 조가 세 줄씩 나뉘고, 가로·큰 화면에서는 한 쪽에 여섯 줄이다', async () => {
      const narrow = await mountWith(true, 'c', [live()]);
      expect(standingRows(narrow.container)).toBe(3);
      narrow.unmount();

      const wide = await mountWith(false, 'c', [live()]);
      expect(standingRows(wide.container)).toBe(6);
    });

    it('모드 c + 폰 세로: 오늘 남은 예정 경기가 마지막 쪽 「다음 경기」로 들어간다', async () => {
      const later = scheduledLater({ fixtureId: 'fx-later', scheduledAt: '2026-12-06T05:00:00.000Z' });
      const { container } = await mountWith(true, 'c', [live(), later]);
      const rightTitles = async () => {
        const titles: string[] = [];
        for (let page = 0; page < 3; page += 1) {
          titles.push(container.querySelector('[data-sb-right] h2')?.textContent ?? '');
          await advance(SCOREBOARD_TIMING.cRightPageMs);
        }
        return titles;
      };

      expect(await rightTitles()).toEqual(['A조 순위', 'A조 순위 2', '다음 경기']);
    });

    it('모드 auto 는 폰 세로여도 TV 비율 쪽 나누기 그대로다 — 세로 무대는 c 전용이다', async () => {
      const { container } = await mountWith(true, 'auto', [scheduledLater()]);

      expect(standingRows(container)).toBe(6);
    });
  });
});
