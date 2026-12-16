import { QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PublicScheduleEntry, PublicTournamentScheduleResponse } from '@/components/public-game-records/types';
import { DEFAULT_SCOREBOARD_OPTIONS, type ScoreboardParams } from '@/lib/scoreboard-route';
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
} from '@/test/msw/scoreboard-fixtures';
import { createScoreboardBackend, type ScoreboardStep } from '@/test/msw/scoreboard-handlers';
import { advance, newQueryClient, notifyWithMicrotasks, restoreNotifyScheduler, useFakeClock } from '@/test/scoreboard-fake-clock';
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

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  useFakeClock();
  Object.defineProperty(navigator, 'wakeLock', {
    configurable: true,
    value: { request: vi.fn(async () => ({ released: false, release: vi.fn(async () => {}) })) },
  });
});
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
  onlineManager.setOnline(true);
  Reflect.deleteProperty(navigator, 'wakeLock');
  window.matchMedia = originalMatchMedia;
});

const PARAMS: ScoreboardParams = { mode: 'c', field: null, theme: 'dark', options: DEFAULT_SCOREBOARD_OPTIONS };
const score = (home: number, away: number, penalties: { home: number; away: number } | null = null) => ({ home, away, penalties });
const team = (key: string, teamName: string) => ({ registrationId: `reg-${key}`, teamId: `team-${key}`, teamName });

// ── 시나리오: 응답마다 한 걸음 ──

const EARLY = makeScorer({ participantName: '이영호', jerseyNumber: 9, period: 1, clockMs: 5 * 60_000 });
const AWAY_SCORER = makeScorer({ side: 'away', participantName: '최도윤', jerseyNumber: 11, period: 1, clockMs: 8 * 60_000 });
/** 새 골 — 후반 12분 10번 김민수 */
const NEW_GOAL = makeScorer({ participantName: '김민수', jerseyNumber: 10, period: 2, clockMs: 12 * 60_000 });

/** 이 파일의 기본 경기: FC 성수(홈) vs 망원 유나이티드, A구장, 진행 중 1 : 1 */
function game(id: string, overrides: Partial<PublicScheduleEntry> = {}): PublicScheduleEntry {
  return makeEntry({
    fixtureId: id,
    home: team(`${id}h`, id === 'f1' ? 'FC 성수' : `${id} 홈`),
    away: team(`${id}a`, id === 'f1' ? '망원 유나이티드' : `${id} 원정`),
    score: score(1, 1),
    scorers: [EARLY, AWAY_SCORER],
    ...overrides,
  });
}

/** `game` 의 골 한 번 뒤 — 홈 2 : 1 */
const afterGoal = (id: string, overrides: Partial<PublicScheduleEntry> = {}) =>
  game(id, { score: score(2, 1), scorers: [EARLY, NEW_GOAL, AWAY_SCORER], ...overrides });

const onField = (field: string, name: string) => ({ fieldId: field, fieldName: name });
const FIELD_A = onField('field-a', 'A구장');
const FIELD_C = onField('field-c', 'C구장');

const S = (...entries: PublicScheduleEntry[]): PublicTournamentScheduleResponse => makeSchedule(entries);

function mount(steps: readonly ScoreboardStep[], params: ScoreboardParams = PARAMS, seed = makeDetail()) {
  const backend = createScoreboardBackend({ detail: seed, schedule: makeSchedule([]) });
  backend.setSequence(steps);
  server.use(...backend.handlers);
  return render(
    <QueryClientProvider client={newQueryClient()}>
      <ScoreboardPageClient tournamentId={seed.id} seed={seed} params={params} />
    </QueryClientProvider>,
  );
}

type View = ReturnType<typeof render>;
const region = (view: View, name: string) => view.container.querySelector(`[data-sb-region="${name}"]`) as HTMLElement;
const status = (view: View) => region(view, 'zone').querySelector('[role="status"]') as HTMLElement;
const left = (view: View) => view.container.querySelector('[data-sb-left] [data-fixture-id]') as HTMLElement;
const rings = (view: View) => [...view.container.querySelectorAll('[data-ring]')];
const chips = (root: Element | null) => [...(root?.querySelectorAll('[data-sb-team-chip]') ?? [])].map((chip) => chip.textContent);

// ──────────────────────────────────────────────────────────────

describe('S0 첫 응답은 기준일 뿐', () => {
  it('첫 응답에는 띠도 굴림도 테두리도 칩도 없다 — 점수는 새 값 그대로', async () => {
    const view = mount([S(afterGoal('f1', FIELD_A))]);
    await advance(0);

    expect(status(view)).toBeEmptyDOMElement();
    expect(view.container.querySelector('[data-roll]')).toBeNull();
    expect(rings(view)).toEqual([]);
    expect(view.container.querySelector('[data-sb-team-chip]')).toBeNull();
    expect(view.container.querySelector('[data-swap]')).toBeNull();
    expect(left(view).querySelector('[role="img"]')).toHaveAttribute('aria-label', '2 대 1');
  });
});

describe('S1 골', () => {
  it('숫자 굴림·테두리·칩은 곧바로, 띠는 8초 — 320ms 들어오고 7760ms 에 나가기 시작해 8000ms 에 사라진다', async () => {
    const view = mount([S(game('f1', FIELD_A)), S(afterGoal('f1', FIELD_A))]);
    await advance(0);
    await advance(5_000);

    const panel = left(view);
    expect(panel).toHaveAttribute('data-fixture-id', 'f1');
    expect(panel).toHaveAttribute('data-ring', 'on');
    expect(panel.querySelector('[data-roll][data-side="home"]')).toHaveAttribute('data-roll', 'up');
    expect(panel.querySelector('[data-side="away"][data-roll]')).toBeNull();
    expect(chips(panel)).toEqual(['골']);
    expect(status(view)).toHaveTextContent('골!');
    expect(status(view)).toHaveTextContent('FC 성수');
    expect(status(view)).toHaveTextContent('2 : 1');
    expect(status(view)).toHaveTextContent('A구장 · 10번 김민수 · 후반 12′');
    expect(status(view).querySelector('[data-sb-banner]')).toHaveAttribute('data-phase', 'in');

    await advance(320);
    expect(status(view).querySelector('[data-sb-banner]')).toHaveAttribute('data-phase', 'hold');

    await advance(2_400 - 320 - 1);
    expect(panel).toHaveAttribute('data-ring', 'on');
    await advance(1);
    expect(panel).not.toHaveAttribute('data-ring');
    expect(panel.querySelector('[data-roll]')).toBeNull();
    expect(chips(panel)).toEqual(['골']);

    await advance(7_760 - 2_400);
    expect(status(view).querySelector('[data-sb-banner]')).toHaveAttribute('data-phase', 'out');
    expect(chips(panel)).toEqual(['골']);

    await advance(239);
    expect(status(view)).toHaveTextContent('골!');
    await advance(1);
    expect(status(view)).toBeEmptyDOMElement();
    expect(chips(panel)).toEqual([]);
  });

  it('점수는 띠를 기다리지 않는다 — 줄이 밀려 있어도 판의 숫자는 곧바로 최신', async () => {
    const view = mount([
      S(game('f1', FIELD_A), game('f2', FIELD_C)),
      S(afterGoal('f1', FIELD_A), afterGoal('f2', FIELD_C)),
    ]);
    await advance(0);
    await advance(5_000);

    expect(status(view)).toHaveTextContent('A구장');
    const others = [...view.container.querySelectorAll('[data-sb-other]')];
    expect(others).toHaveLength(1);
    expect(others[0].querySelector('[role="img"]')).toHaveAttribute('aria-label', '2 대 1');
  });
});

describe('S6 골 취소', () => {
  it('띠 없이 「득점 취소」 칩 6초 — 숫자는 굴림 없이 바꿈(fix), 테두리 없음', async () => {
    const view = mount([S(afterGoal('f1', FIELD_A)), S(game('f1', FIELD_A))]);
    await advance(0);
    await advance(5_000);

    const panel = left(view);
    expect(status(view)).toBeEmptyDOMElement();
    expect(view.container.querySelector('[data-sb-banner]')).toBeNull();
    expect(chips(panel)).toEqual(['득점 취소']);
    expect(panel.querySelector('[data-roll][data-side="home"]')).toHaveAttribute('data-roll', 'fix');
    expect(panel.querySelector('[data-roll="up"]')).toBeNull();
    expect(rings(view)).toEqual([]);
    expect(panel.querySelector('[role="img"]')).toHaveAttribute('aria-label', '1 대 1');

    await advance(5_999);
    expect(chips(panel)).toEqual(['득점 취소']);
    await advance(1);
    expect(chips(panel)).toEqual([]);
  });

  it('줄에서 기다리던 골이 취소되면 그 골 띠는 나오지 않고, 같은 골을 다시 기록하면 띠가 나온다', async () => {
    const goals = (...ids: string[]) => ids.map((id, index) => afterGoal(id, onField(`field-${index}`, `${'ABC'[index]}구장`)));
    const base = ['f1', 'f2', 'f3'].map((id, index) => game(id, onField(`field-${index}`, `${'ABC'[index]}구장`)));
    const view = mount([
      S(...base),
      S(...goals('f1', 'f2', 'f3')),
      S(...goals('f1', 'f2'), base[2]),
      S(...goals('f1', 'f2'), base[2]),
      S(...goals('f1', 'f2'), base[2]),
      S(...goals('f1', 'f2', 'f3')),
    ]);
    await advance(0);
    await advance(5_000);
    expect(status(view)).toHaveTextContent('A구장');

    // 10초: 셋째 골(C구장)은 아직 줄에서 기다리는 중 — 취소돼 줄에서 빠진다
    await advance(5_000);
    await advance(3_600);
    expect(status(view)).toHaveTextContent('B구장');

    // 15초·20초 폴에서도 취소 상태 유지, B구장 띠가 21.6초에 끝난 뒤 C구장 띠가 빠졌는지 본다
    await advance(1_400);
    await advance(5_000);
    await advance(2_200);
    expect(status(view)).toBeEmptyDOMElement();

    // 25초: 같은 골(같은 선수·같은 분)이 다시 기록됐다 — 한 번도 띠로 나가지 않았으니 지금 나와야 한다
    await advance(2_800);
    expect(status(view)).toHaveTextContent('골!');
    expect(status(view)).toHaveTextContent('C구장 · 10번 김민수 · 후반 12′');
  });

  it('같은 점수로 돌아가는 취소가 두 번째여도 칩이 나온다', async () => {
    const view = mount([
      S(afterGoal('f1', FIELD_A)),
      S(game('f1', FIELD_A)),
      S(afterGoal('f1', FIELD_A)),
      S(game('f1', FIELD_A)),
    ]);
    await advance(0);
    await advance(5_000);
    expect(chips(left(view))).toEqual(['득점 취소']);

    await advance(5_000);
    expect(status(view)).toHaveTextContent('골!');

    await advance(5_000);
    expect(chips(left(view))).toEqual(['득점 취소']);
  });
});

describe('R30 떠 있는 골의 취소', () => {
  it('지금 화면에 떠 있는 골 띠의 골이 취소되면 띠는 곧바로 나가고(240ms) 판은 「득점 취소」 칩을 보인다', async () => {
    const view = mount([
      S(game('f1', FIELD_A), game('f2', FIELD_C)),
      S(afterGoal('f1', FIELD_A), afterGoal('f2', FIELD_C)),
      S(afterGoal('f1', FIELD_A), afterGoal('f2', FIELD_C)),
      S(afterGoal('f1', FIELD_A), game('f2', FIELD_C)),
    ]);
    await advance(0);
    await advance(5_000);
    await advance(5_000);
    // 5초: A구장 띠(5~13초). 13.6초에 C구장 띠가 떠서 15초에는 그 띠가 화면에 있다
    await advance(3_600);
    expect(status(view)).toHaveTextContent('C구장');
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f2');
    await advance(500);
    expect(status(view).querySelector('[data-sb-banner]')).toHaveAttribute('data-phase', 'hold');

    await advance(900);
    expect(chips(left(view))).toEqual(['득점 취소']);
    expect(status(view).querySelector('[data-sb-banner]')).toHaveAttribute('data-phase', 'out');
    expect(status(view)).toHaveTextContent('C구장');

    await advance(239);
    expect(status(view)).toHaveTextContent('C구장');
    await advance(1);
    expect(status(view)).toBeEmptyDOMElement();
  });
});

describe('S7 두 구장 동시 골 — 구장 격자(B)', () => {
  it('A구장 띠 → 0.6초 쉼 → C구장 띠, 두 칸은 둘 다 곧바로 굴림·테두리', async () => {
    const view = mount(
      [S(game('f1', FIELD_A), game('f2', FIELD_C)), S(afterGoal('f1', FIELD_A), afterGoal('f2', FIELD_C))],
      { ...PARAMS, mode: 'b' },
    );
    await advance(0);
    await advance(5_000);

    const cell = (id: string) => view.container.querySelector(`[data-sb-cell][data-fixture-id="${id}"]`);
    expect(cell('f1')).toHaveAttribute('data-ring', 'on');
    expect(cell('f2')).toHaveAttribute('data-ring', 'on');
    expect(cell('f1')?.querySelector('[data-roll]')).toHaveAttribute('data-roll', 'up');
    expect(cell('f2')?.querySelector('[data-roll]')).toHaveAttribute('data-roll', 'up');
    expect(status(view)).toHaveTextContent('A구장 · 10번 김민수');
    expect(status(view)).not.toHaveTextContent('C구장');

    await advance(8_000);
    expect(status(view)).toBeEmptyDOMElement();
    await advance(599);
    expect(status(view)).toBeEmptyDOMElement();
    await advance(1);
    expect(status(view)).toHaveTextContent('C구장 · 10번 김민수');
    expect(status(view)).not.toHaveTextContent('A구장');
  });
});

describe('모드별 띠', () => {
  it('모드 A 는 다른 구장 이벤트를 띄우지 않는다 — 이 구장의 이벤트는 띄운다', async () => {
    const view = mount(
      [
        S(game('f1', FIELD_A), game('f2', FIELD_C)),
        S(game('f1', FIELD_A), afterGoal('f2', FIELD_C)),
        S(afterGoal('f1', FIELD_A), afterGoal('f2', FIELD_C)),
      ],
      { ...PARAMS, mode: 'a', field: 'field-a' },
    );
    await advance(0);
    await advance(5_000);

    expect(status(view)).toBeEmptyDOMElement();
    expect(view.container.querySelector('[data-sb-board="a"]')).toHaveAttribute('data-field-id', 'field-a');

    await advance(5_000);
    expect(status(view)).toHaveTextContent('골!');
    expect(status(view)).toHaveTextContent('A구장');
    expect(view.container.querySelector('[data-sb-board="a"]')).toHaveAttribute('data-ring', 'on');
  });

  const sevenFields = (scored: boolean) =>
    [1, 2, 3, 4, 5, 6, 7].map((n) => {
      const id = `g${n}`;
      const field = onField(`fld-${n}`, `${n}구장`);
      return n === 7 && scored ? afterGoal(id, field) : game(id, field);
    });

  it('모드 B 는 다른 쪽 구장의 띠 동안 그 쪽을 보였다가 돌아온다', async () => {
    const view = mount(
      [S(...sevenFields(false)), S(...sevenFields(true))],
      { ...PARAMS, mode: 'b' },
    );
    const pager = () => view.container.querySelector('[data-sb-pager]')?.textContent;
    await advance(0);
    expect(pager()).toBe('1 / 2');
    await advance(5_000);

    expect(status(view)).toHaveTextContent('7구장');
    expect(pager()).toBe('2 / 2');

    await advance(7_999);
    expect(pager()).toBe('2 / 2');
    await advance(1);
    expect(status(view)).toBeEmptyDOMElement();
    expect(pager()).toBe('1 / 2');
  });

  it('모드 C 는 왼쪽을 골 난 경기로 바꾸고 20초를 다시 센다', async () => {
    const view = mount([S(game('f1', FIELD_A), game('f2', FIELD_C)), S(game('f1', FIELD_A), afterGoal('f2', FIELD_C))]);
    await advance(0);
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f1');
    expect(view.container.querySelector('[data-sb-left]')).toHaveTextContent('1 / 2');

    await advance(5_000);
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f2');
    expect(view.container.querySelector('[data-sb-left]')).toHaveTextContent('2 / 2');
    expect(left(view)).toHaveAttribute('data-ring', 'on');

    await advance(19_999);
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f2');
    await advance(1);
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f1');
  });

  it('모드 C: 이미 왼쪽에 있는 경기의 골은 20초 박자를 다시 세지 않는다 — 원래 경계에서 다음 경기로 넘어간다', async () => {
    const view = mount([S(game('f1', FIELD_A), game('f2', FIELD_C)), S(afterGoal('f1', FIELD_A), game('f2', FIELD_C))]);
    await advance(0);
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f1');

    await advance(5_000);
    expect(status(view)).toHaveTextContent('A구장');
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f1');

    await advance(14_999);
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f1');
    await advance(1);
    expect(left(view)).toHaveAttribute('data-fixture-id', 'f2');
  });

  describe('모드 auto', () => {
    const AUTO: ScoreboardParams = { ...PARAMS, mode: 'auto' };
    const boardOf = (view: View) => view.container.querySelector('[data-sb-board]');

    it('골이 나면 그 구장 A 로 갔다가 띠 길이 + 2초 뒤 끊긴 칸의 다음 칸으로 돌아온다', async () => {
      const view = mount([S(game('f1', FIELD_A), game('f2', FIELD_C)), S(game('f1', FIELD_A), afterGoal('f2', FIELD_C))], AUTO);
      await advance(0);
      await advance(5_000);

      expect(boardOf(view)).toHaveAttribute('data-sb-board', 'a');
      expect(boardOf(view)).toHaveAttribute('data-field-id', 'field-c');
      expect(status(view)).toHaveTextContent('C구장');

      await advance(9_999);
      expect(boardOf(view)).toHaveAttribute('data-sb-board', 'a');
      await advance(1);
      expect(boardOf(view)).toHaveAttribute('data-sb-board', 'b');
    });

    it('경고 띠는 화면을 옮기지 않는다 — 옮기는 길은 골·퇴장 두 가지뿐', async () => {
      const yellowCard = makeCard({ side: 'away', cardColor: 'YELLOW', participantName: '박지훈', jerseyNumber: 7 });
      const view = mount(
        [S(game('f1', FIELD_A), game('f2', FIELD_C)), S(game('f1', FIELD_A), game('f2', { ...FIELD_C, cards: [yellowCard] }))],
        AUTO,
      );
      await advance(0);
      await advance(5_000);

      expect(status(view)).toHaveTextContent('경고');
      expect(boardOf(view)).toHaveAttribute('data-sb-board', 'c');
      expect(left(view)).toHaveAttribute('data-fixture-id', 'f1');
    });
  });
});

describe('움직임 줄이기', () => {
  it('data-motion=reduced — 굴림은 없고 띠·테두리·칩은 같은 시간 나온다', async () => {
    window.matchMedia = ((query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    const view = mount([S(game('f1', FIELD_A)), S(afterGoal('f1', FIELD_A))]);
    await advance(0);
    await advance(5_000);

    expect(view.container.querySelector('[data-sb-mode]')).toHaveAttribute('data-motion', 'reduced');
    expect(view.container.querySelector('[data-roll]')).toBeNull();
    expect(view.container.querySelector('[data-sb-digit-old]')).toBeNull();
    expect(left(view)).toHaveAttribute('data-ring', 'on');
    expect(chips(left(view))).toEqual(['골']);
    expect(status(view)).toHaveTextContent('골!');
    expect(left(view).querySelector('[role="img"]')).toHaveAttribute('aria-label', '2 대 1');

    await advance(2_399);
    expect(left(view)).toHaveAttribute('data-ring', 'on');
    await advance(1);
    expect(left(view)).not.toHaveAttribute('data-ring');

    await advance(5_600 - 1);
    expect(status(view)).toHaveTextContent('골!');
    await advance(1);
    expect(status(view)).toBeEmptyDOMElement();
    expect(chips(left(view))).toEqual([]);
  });
});

describe('S12 끊김 회복', () => {
  it('끊겼다 돌아온 첫 응답은 골이 들어 있어도 띠·굴림 없이 점수만 새 값', async () => {
    const view = mount([
      S(game('f1', FIELD_A)),
      { failure: 503 },
      { failure: 503 },
      { failure: 503 },
      S(afterGoal('f1', FIELD_A)),
    ]);
    await advance(0);
    await advance(5_000);
    await advance(10_000);
    await advance(10_000);
    await advance(10_000);

    expect(status(view)).toBeEmptyDOMElement();
    expect(view.container.querySelector('[data-roll]')).toBeNull();
    expect(rings(view)).toEqual([]);
    expect(left(view).querySelector('[role="img"]')).toHaveAttribute('aria-label', '2 대 1');
  });
});

describe('띠는 띠 칸 안', () => {
  it.each([
    ['c', { mode: 'c' as const, field: null }, true],
    ['a', { mode: 'a' as const, field: 'field-a' }, true],
    // 구장 격자의 아래 줄은 끝나는 것을 본 경기가 있어야 채워진다 — 이 시나리오에서는 비어 있어도 감싼 요소는 같다
    ['b', { mode: 'b' as const, field: null }, false],
  ])('모드 %s: 본문에는 띠가 없고, 띠 동안 아래 줄은 aria-hidden, 띠가 가면 풀린다', async (_name, mode, hasStrip) => {
    const next = makeEntry({
      fixtureId: 'f-next',
      status: 'scheduled',
      scoreStatus: 'unavailable',
      score: null,
      clock: null,
      scheduledAt: '2026-12-06T08:00:00.000Z',
      ...FIELD_A,
      home: team('nh', '다음홈'),
      away: team('na', '다음원정'),
    });
    const ended = game('f-done', {
      ...FIELD_A,
      status: 'ended',
      resultState: 'official',
      scoreStatus: 'official',
      clock: null,
      scheduledAt: '2026-12-06T00:00:00.000Z',
    });
    const view = mount(
      [S(game('f1', FIELD_A), next, ended), S(afterGoal('f1', FIELD_A), next, ended)],
      { ...PARAMS, ...mode },
    );
    await advance(0);
    const row = () => region(view, 'zone').firstElementChild as HTMLElement;
    expect(row()).not.toHaveAttribute('aria-hidden');

    await advance(5_000);

    const banners = view.container.querySelectorAll('[data-sb-banner]');
    expect(banners).toHaveLength(1);
    expect(banners[0].closest('[data-sb-region]')).toHaveAttribute('data-sb-region', 'zone');
    expect(region(view, 'body').querySelector('[data-sb-banner]')).toBeNull();
    expect(row()).toHaveAttribute('aria-hidden', 'true');
    if (hasStrip) expect(row().textContent).not.toBe('');

    await advance(8_000);
    expect(view.container.querySelector('[data-sb-banner]')).toBeNull();
    expect(row()).not.toHaveAttribute('aria-hidden');
  });
});

describe('404 뒤에는 아무것도 그리지 않는다', () => {
  it('줄에 띠가 남아 있어도 404 가 오면 띠·테두리·칩이 모두 사라지고 줄도 비워진다', async () => {
    const fields = [FIELD_A, FIELD_C, onField('field-d', 'D구장')];
    const before = ['f1', 'f2', 'f3'].map((id, index) => game(id, fields[index]));
    const after = ['f1', 'f2', 'f3'].map((id, index) => afterGoal(id, fields[index]));
    const view = mount([S(...before), S(...after), { failure: 404 }, S(...after)]);
    await advance(0);
    await advance(5_000);
    expect(status(view)).toHaveTextContent('골!');

    await advance(5_000);
    expect(view.container.querySelector('[data-sb-banner]')).toBeNull();
    expect(rings(view)).toEqual([]);
    expect(view.container.querySelector('[data-sb-team-chip]')).toBeNull();

    await advance(5_000);
    expect(view.container.querySelector('[data-sb-banner]')).toBeNull();

    // 20초: 다시 200 이 오지만 점수가 5초 때와 같아 새 이벤트가 없다(404 는 기준을 지우지 않고, 마지막 성공과 15초 벌어졌을 뿐이다).
    await advance(5_000);
    expect(view.container.querySelector('[data-sb-banner]')).toBeNull();
    expect(status(view)).toBeEmptyDOMElement();
    expect(rings(view)).toEqual([]);
  });
});

describe('승부차기 · 상태 칩', () => {
  const shootoutBase = (overrides: Partial<PublicScheduleEntry> = {}) =>
    game('f1', {
      ...FIELD_A,
      status: 'ended',
      scoreStatus: 'pending',
      resultState: 'pending',
      clock: null,
      score: score(2, 2),
      scorers: [],
      ...overrides,
    });

  it('승부차기 결과가 오면 점수 아래에 「승부차기 3 : 4」 가 곧바로 나오고 승부차기 띠가 뜬다', async () => {
    const view = mount([S(shootoutBase()), S(shootoutBase({ score: score(2, 2, { home: 3, away: 4 }) }))]);
    await advance(0);
    expect(left(view).querySelector('[data-sb-penalties]')).toBeNull();

    await advance(10_000);

    expect(left(view).querySelector('[data-sb-penalties]')).toHaveTextContent('승부차기 3 : 4');
    expect(status(view)).toHaveTextContent('승부차기 3 : 4 · 망원 유나이티드 승');
  });

  it.each([
    ['a', { mode: 'a' as const, field: 'field-a' }],
    ['b', { mode: 'b' as const, field: null }],
  ])('모드 %s 에도 점수 아래에 같은 줄이 나온다', async (_name, mode) => {
    const view = mount([S(shootoutBase({ score: score(2, 2, { home: 4, away: 3 }) }))], { ...PARAMS, ...mode });
    await advance(0);

    expect(view.container.querySelector('[data-sb-penalties]')).toHaveTextContent('승부차기 4 : 3');
  });

  it('점수를 공개하지 않는 경기는 승부차기 점수로 결과를 알려 주지 않는다', async () => {
    const view = mount([S(shootoutBase({ scoreStatus: 'unavailable', score: score(2, 2, { home: 4, away: 3 }) }))]);
    await advance(0);

    expect(view.container.querySelector('[data-sb-penalties]')).toBeNull();
  });

  it('하프타임으로 바뀌면 상태 칩이 바뀐 표시(swap)와 함께 나오고 띠는 없다', async () => {
    const view = mount([
      S(game('f1', FIELD_A)),
      S(game('f1', { ...FIELD_A, clock: null, periodBreak: 'halftime' })),
    ]);
    await advance(0);
    await advance(5_000);

    const chip = left(view).querySelector('[data-sb-chip]');
    expect(chip).toHaveTextContent('하프타임');
    expect(chip).toHaveAttribute('data-swap', 'on');
    expect(status(view)).toBeEmptyDOMElement();

    await advance(2_400);
    expect(left(view).querySelector('[data-sb-chip]')).not.toHaveAttribute('data-swap');
  });
});

describe('정규 리그', () => {
  const MW = { fieldId: 'field-mangwon', fieldName: '망원 풋살장', venue: '망원 풋살장' };
  const lg = (overrides: Partial<PublicScheduleEntry> = {}) =>
    makeLeagueEntry({
      fixtureId: 'lg-1',
      status: 'live',
      home: team('lgh', 'FC 성수'),
      away: team('lga', '망원 유나이티드'),
      score: score(1, 1),
      scorers: [EARLY, AWAY_SCORER],
      ...MW,
      ...overrides,
    });
  const lgAfterGoal = (overrides: Partial<PublicScheduleEntry> = {}) =>
    lg({ score: score(2, 1), scorers: [EARLY, NEW_GOAL, AWAY_SCORER], ...overrides });

  function mountLeague(steps: ScoreboardStep[], entries: PublicScheduleEntry[]) {
    const seed = makeLeagueDetail({ entries });
    const backend = createScoreboardBackend({ detail: seed, schedule: makeLeagueSchedule(entries, [makeLeagueStanding()]) });
    backend.setSequence(steps);
    server.use(...backend.handlers);
    return render(
      <QueryClientProvider client={newQueryClient()}>
        <ScoreboardPageClient tournamentId={seed.id} seed={seed} params={PARAMS} />
      </QueryClientProvider>,
    );
  }
  const L = (...entries: PublicScheduleEntry[]) => makeLeagueSchedule(entries, []);

  it('리그 S1: 같은 띠 — 둘째 줄 구장은 경기장 이름, 그날 경기 쪽의 점수도 곧바로 굴리고 테두리는 왼쪽 한 곳뿐', async () => {
    const view = mountLeague([L(lg()), L(lgAfterGoal())], [lg()]);
    await advance(0);
    await advance(5_000);

    expect(status(view)).toHaveTextContent('골!');
    expect(status(view)).toHaveTextContent('FC 성수');
    expect(status(view)).toHaveTextContent('2 : 1');
    expect(status(view)).toHaveTextContent('망원 풋살장 · 10번 김민수 · 후반 12′');

    const row = view.container.querySelector('[data-sb-matchday-row][data-fixture-id="lg-1"]');
    expect(row).not.toBeNull();
    const rolling = [...(row?.querySelectorAll('[data-roll]') ?? [])];
    expect(rolling.map((node) => [node.getAttribute('data-side'), node.getAttribute('data-roll')])).toEqual([['home', 'up']]);

    const ringed = rings(view);
    expect(ringed).toHaveLength(1);
    expect(ringed[0].closest('[data-sb-left]')).not.toBeNull();
    expect(row).not.toHaveAttribute('data-ring');
  });

  it('리그 S2: 경고 띠 4초, 퇴장 띠 6초 — 대회와 같은 길이', async () => {
    const yellow = makeCard({ side: 'home', cardColor: 'YELLOW', participantName: '박지훈', jerseyNumber: 7, period: 1, clockMs: 9 * 60_000 });
    const red = makeCard({ side: 'away', cardColor: 'RED', participantName: '정우성', jerseyNumber: 3, period: 2, clockMs: 14 * 60_000 });
    const view = mountLeague([L(lg()), L(lg({ cards: [yellow] })), L(lg({ cards: [yellow, red] }))], [lg()]);
    await advance(0);
    await advance(5_000);

    expect(status(view)).toHaveTextContent('경고');
    expect(status(view)).toHaveTextContent('망원 풋살장 · 7번 박지훈 · 전반 9′');
    await advance(3_999);
    expect(status(view)).toHaveTextContent('경고');
    await advance(1);
    expect(status(view)).toBeEmptyDOMElement();

    await advance(1_000);
    expect(status(view)).toHaveTextContent('퇴장');
    expect(status(view)).toHaveTextContent('망원 풋살장 · 3번 정우성 · 후반 14′');
    await advance(5_999);
    expect(status(view)).toHaveTextContent('퇴장');
    await advance(1);
    expect(status(view)).toBeEmptyDOMElement();
  });
});
