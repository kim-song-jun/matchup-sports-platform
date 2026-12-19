import { act, renderHook } from '@testing-library/react';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScoreboardEvent, ScoreboardEventKind } from './scoreboard-events';
import { useBannerQueue } from './use-banner-queue';

const T0 = Date.parse('2026-12-06T05:08:21.000Z');
const ORDER = ['field-a', 'field-c'];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

let seq = 0;
const ev = (kind: ScoreboardEventKind, overrides: Partial<ScoreboardEvent> = {}): ScoreboardEvent => ({
  key: `${kind}-${seq++}`,
  kind,
  fixtureId: 'fx-a',
  fieldId: 'field-a',
  side: 'home',
  scoreAfter: { home: 1, away: 0 },
  penalties: null,
  person: null,
  at: null,
  banner: true,
  detectedAtMs: Date.now(),
  ...overrides,
});

type Batch = { id: number; events: ScoreboardEvent[] };
interface Props {
  batch: Batch;
  enabled?: boolean;
}

function setup(options: { onStart?: (event: ScoreboardEvent) => void; onDiscard?: (events: readonly ScoreboardEvent[]) => void; strict?: boolean } = {}) {
  const wrapper = options.strict ? ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode> : undefined;
  const hook = renderHook(
    ({ batch, enabled }: Props) =>
      useBannerQueue(batch, { fieldOrder: ORDER, enabled, onStart: options.onStart, onDiscard: options.onDiscard }),
    { initialProps: { batch: { id: 0, events: [] } } as Props, wrapper },
  );
  let id = 0;
  return {
    ...hook,
    /** 응답 하나가 이벤트를 싣고 도착한 것 */
    receive(...events: ScoreboardEvent[]) {
      id += 1;
      hook.rerender({ batch: { id, events }, enabled: true });
    },
    advance(ms: number) {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    },
  };
}

const keyOf = (result: { current: { banner: ScoreboardEvent | null } }) => result.current.banner?.key ?? null;

describe('useBannerQueue — 띠 하나의 시간표', () => {
  it('아무 일도 없으면 띠가 없고 타이머도 없다', () => {
    const { result } = setup();

    expect(result.current).toEqual({ banner: null, phase: 'hold' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('골 띠는 도착한 순간 나오고 320ms 들어옴 → 머묾 → 7760ms 나감 시작 → 8000ms 사라진다', () => {
    const { result, receive, advance } = setup();
    const goal = ev('goal');

    receive(goal);
    expect(result.current).toEqual({ banner: goal, phase: 'in' });

    advance(319);
    expect(result.current.phase).toBe('in');
    advance(1);
    expect(result.current.phase).toBe('hold');

    advance(7_760 - 320 - 1);
    expect(result.current.phase).toBe('hold');
    advance(1);
    expect(result.current).toEqual({ banner: goal, phase: 'out' });

    advance(239);
    expect(result.current.banner).toBe(goal);
    advance(1);
    expect(result.current.banner).toBeNull();
  });

  it('종류별 길이: 경고 4초, 퇴장 6초, 종료 6초, 승부차기 6초', () => {
    const lengths: Array<[ScoreboardEventKind, number]> = [
      ['yellow', 4_000],
      ['red', 6_000],
      ['second_yellow_red', 6_000],
      ['ended', 6_000],
      ['shootout', 6_000],
    ];
    for (const [kind, ms] of lengths) {
      const { result, receive, advance, unmount } = setup();
      receive(ev(kind));

      advance(ms - 1);
      expect(result.current.banner?.kind, `${kind} ${ms - 1}ms`).toBe(kind);
      advance(1);
      expect(result.current.banner, `${kind} ${ms}ms`).toBeNull();
      unmount();
    }
  });

  it('띠가 없는 이벤트(banner:false)는 줄에 들어가지 않는다', () => {
    const { result, receive } = setup();

    receive(ev('goal', { banner: false }), ev('kickoff', { banner: false }));

    expect(result.current.banner).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('useBannerQueue — 줄 순서와 쉬는 시간', () => {
  it('앞 띠가 끝나고 0.6초 쉰 뒤에 다음 띠가 나온다', () => {
    const { result, receive, advance } = setup();
    const first = ev('goal', { fieldId: 'field-a' });
    const second = ev('goal', { fieldId: 'field-c', fixtureId: 'fx-c' });

    receive(second, first);
    expect(keyOf(result)).toBe(first.key);

    advance(8_000);
    expect(result.current.banner).toBeNull();
    advance(599);
    expect(result.current.banner).toBeNull();
    advance(1);
    expect(result.current).toEqual({ banner: second, phase: 'in' });
  });

  it.each([
    ['골 > 퇴장 > 경고', ['yellow', 'red', 'goal'], ['goal', 'red', 'yellow']],
    ['퇴장 > 종료 > 경고', ['yellow', 'ended', 'red'], ['red', 'ended', 'yellow']],
  ] as const)('등급 순서 %s — 같은 응답이면 높은 등급이 먼저', (_name, received, expected) => {
    const { result, receive, advance } = setup();
    const lengthOf = { goal: 8_000, red: 6_000, ended: 6_000, yellow: 4_000 } as const;

    // 종료는 같은 경기의 경고를 빼므로 경고는 다른 경기에서 난 것으로 둔다
    receive(...received.map((kind) => ev(kind, kind === 'yellow' ? { fixtureId: 'fx-y' } : {})));

    const shown: string[] = [];
    for (let step = 0; step < expected.length; step += 1) {
      const kind = result.current.banner?.kind as keyof typeof lengthOf;
      shown.push(kind);
      advance(lengthOf[kind] + 600);
    }
    expect(shown).toEqual(expected);
  });

  it('같은 등급이면 먼저 감지한 것부터, 같은 응답이면 구장 순서', () => {
    const { result, receive, advance } = setup();
    const early = ev('goal', { fieldId: 'field-c', fixtureId: 'fx-c', detectedAtMs: T0 - 5_000 });
    const lateA = ev('goal', { fieldId: 'field-a', detectedAtMs: T0 });
    const lateC = ev('goal', { fieldId: 'field-c', fixtureId: 'fx-c2', detectedAtMs: T0 });

    receive(lateC, lateA, early);

    const order: Array<string | null> = [];
    for (let step = 0; step < 3; step += 1) {
      order.push(keyOf(result));
      advance(8_600);
    }
    expect(order).toEqual([early.key, lateA.key, lateC.key]);
  });

  it('기다리는 동안 새 응답이 와도 줄은 이어진다 — 지금 띠를 끊지 않는다', () => {
    const { result, receive, advance } = setup();
    const first = ev('goal');
    const second = ev('goal', { fieldId: 'field-c', fixtureId: 'fx-c' });
    receive(first);
    advance(5_000);

    receive(second);
    expect(keyOf(result)).toBe(first.key);

    advance(3_000 + 600);
    expect(keyOf(result)).toBe(second.key);
  });
});

describe('useBannerQueue — 기다리다 오래된 알림 버리기', () => {
  it('골은 40초를 넘게 기다리면 나오지 않는다(다섯째 골은 34.4초에 시작, 여섯째는 43초라 버린다)', () => {
    const { result, receive, advance } = setup();
    const goals = Array.from({ length: 6 }, (_, index) => ev('goal', { fieldId: 'field-a', fixtureId: `fx-${index}`, detectedAtMs: T0 + index }));

    receive(...goals);

    const shown = new Set<string>();
    for (let t = 0; t < 70_000; t += 100) {
      if (result.current.banner !== null) shown.add(result.current.banner.key);
      advance(100);
    }
    expect([...shown]).toEqual(goals.slice(0, 5).map((goal) => goal.key));
  });

  it('골 아닌 알림은 20초를 넘게 기다리면 나오지 않는다', () => {
    const { result, receive, advance } = setup();
    const goals = Array.from({ length: 3 }, (_, index) => ev('goal', { fixtureId: `fx-${index}`, detectedAtMs: T0 + index }));
    const yellow = ev('yellow', { fixtureId: 'fx-y', detectedAtMs: T0 + 10 });

    receive(...goals, yellow);

    const shown = new Set<string>();
    for (let t = 0; t < 60_000; t += 100) {
      if (result.current.banner !== null) shown.add(result.current.banner.key);
      advance(100);
    }
    expect([...shown]).toEqual(goals.map((goal) => goal.key));
  });
});

describe('useBannerQueue — onStart · onDiscard', () => {
  it('띠가 시작될 때마다 한 번씩 부른다 — 줄에서 기다리던 띠는 나올 때', () => {
    const onStart = vi.fn();
    const { receive, advance } = setup({ onStart });
    const first = ev('goal');
    const second = ev('red', { fieldId: 'field-c', fixtureId: 'fx-c' });

    receive(first, second);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenLastCalledWith(first);

    advance(8_000);
    expect(onStart).toHaveBeenCalledTimes(1);
    advance(600);
    expect(onStart).toHaveBeenCalledTimes(2);
    expect(onStart).toHaveBeenLastCalledWith(second);
  });

  it('StrictMode 가 효과를 두 번 돌려도 onStart 는 한 번, 띠는 하나', () => {
    const onStart = vi.fn();
    const { result, receive } = setup({ onStart, strict: true });
    const goal = ev('goal');

    receive(goal);

    expect(onStart).toHaveBeenCalledTimes(1);
    expect(keyOf(result)).toBe(goal.key);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('골 취소가 기다리던 골을 줄에서 빼면 onDiscard 로 알린다 — 떠 있는 골은 줄에서 빼는 것이 아니라 onDiscard 에 오르지 않는다', () => {
    const onDiscard = vi.fn();
    const { receive, advance } = setup({ onDiscard });
    const showing = ev('goal', { fixtureId: 'fx-a', side: 'home', scoreAfter: { home: 1, away: 0 } });
    const waiting = ev('goal', { fixtureId: 'fx-c', fieldId: 'field-c', side: 'home', scoreAfter: { home: 1, away: 0 } });
    receive(showing, waiting);
    advance(5_000);

    receive(ev('goal_cancelled', { fixtureId: 'fx-c', fieldId: 'field-c', side: 'home', scoreAfter: { home: 0, away: 0 }, banner: false }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onDiscard.mock.calls[0][0]).toEqual([waiting]);

    receive(ev('goal_cancelled', { fixtureId: 'fx-a', side: 'home', scoreAfter: { home: 0, away: 0 }, banner: false }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('R30: 떠 있는 골이 취소되면 띠는 곧바로 나가기 시작해 240ms 뒤 사라지고, 기다리던 다음 띠는 0.6초 쉰 뒤 나온다', () => {
    const onStart = vi.fn();
    const { result, receive, advance } = setup({ onStart });
    const showing = ev('goal', { fixtureId: 'fx-a', side: 'home', scoreAfter: { home: 1, away: 0 } });
    const next = ev('goal', { fixtureId: 'fx-c', fieldId: 'field-c', side: 'home', scoreAfter: { home: 1, away: 0 } });
    receive(showing, next);
    advance(5_000);
    expect(result.current).toEqual({ banner: showing, phase: 'hold' });

    receive(ev('goal_cancelled', { fixtureId: 'fx-a', side: 'home', scoreAfter: { home: 0, away: 0 }, banner: false }));
    expect(result.current).toEqual({ banner: showing, phase: 'out' });

    advance(239);
    expect(result.current.banner).toBe(showing);
    advance(1);
    expect(result.current.banner).toBeNull();
    advance(599);
    expect(result.current.banner).toBeNull();
    advance(1);
    expect(result.current).toEqual({ banner: next, phase: 'in' });
    expect(onStart).toHaveBeenCalledTimes(2);
  });

  it('R30: 이미 나가는 중이라 240ms 안에 끝날 띠는 더 늘리지 않는다', () => {
    const { result, receive, advance } = setup();
    const showing = ev('goal', { side: 'home', scoreAfter: { home: 1, away: 0 } });
    receive(showing);
    advance(7_900);

    receive(ev('goal_cancelled', { side: 'home', scoreAfter: { home: 0, away: 0 }, banner: false }));
    expect(result.current.phase).toBe('out');

    advance(99);
    expect(result.current.banner).toBe(showing);
    advance(1);
    expect(result.current.banner).toBeNull();
  });

  it('R30: 점수가 그 골 아래로 내려가지 않는 취소(앞선 골의 취소)는 떠 있는 띠를 건드리지 않는다', () => {
    const { result, receive, advance } = setup();
    const showing = ev('goal', { side: 'home', scoreAfter: { home: 1, away: 0 } });
    receive(showing);
    advance(2_000);

    receive(ev('goal_cancelled', { side: 'home', scoreAfter: { home: 1, away: 0 }, banner: false }));
    expect(result.current).toEqual({ banner: showing, phase: 'hold' });
    receive(ev('goal_cancelled', { side: 'away', scoreAfter: { home: 1, away: 0 }, banner: false }));
    receive(ev('goal_cancelled', { fixtureId: 'fx-other', side: 'home', scoreAfter: { home: 0, away: 0 }, banner: false }));
    expect(result.current).toEqual({ banner: showing, phase: 'hold' });

    advance(6_000);
    expect(result.current.banner).toBeNull();
  });
});

describe('useBannerQueue — 정리', () => {
  it('줄이 비면 타이머도 없다 — 1초 시계로 돌지 않는다', () => {
    const { receive, advance } = setup();
    receive(ev('goal'));
    expect(vi.getTimerCount()).toBe(1);

    advance(8_000);

    expect(vi.getTimerCount()).toBe(0);
  });

  it('띠마다 다음 경계까지 타이머 하나만 걸려 있다', () => {
    const { receive, advance } = setup();
    receive(ev('goal'), ev('yellow', { fixtureId: 'fx-y' }));

    for (const ms of [320, 7_440, 240, 600, 320, 3_440, 240]) {
      expect(vi.getTimerCount()).toBe(1);
      advance(ms);
    }
  });

  it('언마운트하면 남은 타이머를 모두 치운다', () => {
    const { receive, unmount } = setup();
    receive(ev('goal'), ev('goal', { fixtureId: 'fx-c', fieldId: 'field-c' }));
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('꺼지면 띠도 줄도 비운다 — 다시 켜도 옛 응답의 이벤트는 되살아나지 않는다', () => {
    const onStart = vi.fn();
    const hook = renderHook(
      ({ batch, enabled }: Props) => useBannerQueue(batch, { fieldOrder: ORDER, enabled, onStart }),
      { initialProps: { batch: { id: 0, events: [] }, enabled: true } as Props },
    );
    const waiting = [ev('goal'), ev('goal', { fixtureId: 'fx-c', fieldId: 'field-c' })];
    hook.rerender({ batch: { id: 1, events: waiting }, enabled: true });
    expect(hook.result.current.banner).not.toBeNull();

    hook.rerender({ batch: { id: 1, events: waiting }, enabled: false });
    expect(hook.result.current).toEqual({ banner: null, phase: 'hold' });
    expect(vi.getTimerCount()).toBe(0);

    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    hook.rerender({ batch: { id: 1, events: waiting }, enabled: true });

    expect(hook.result.current.banner).toBeNull();
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});
