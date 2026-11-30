import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScoreboardEvent, ScoreboardEventKind } from './scoreboard-events';
import { ScoreboardMotionProvider, useFixtureMotion, type FixtureMotion } from './scoreboard-motion';

const T0 = Date.parse('2026-12-06T05:08:21.000Z');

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
  fixtureId: 'f1',
  fieldId: 'field-a',
  side: 'home',
  scoreAfter: { home: 1, away: 0 },
  penalties: null,
  person: null,
  at: null,
  banner: true,
  detectedAtMs: T0,
  ...overrides,
});

type Batch = { id: number; events: ScoreboardEvent[] };

function setup(options: { reducedMotion?: boolean; enabled?: boolean } = {}) {
  const seen: Record<string, FixtureMotion> = {};
  function Probe({ fixtureId }: { fixtureId: string }) {
    seen[fixtureId] = useFixtureMotion(fixtureId);
    return null;
  }
  const tree = (batch: Batch, props: { reducedMotion?: boolean; enabled?: boolean }) => (
    <ScoreboardMotionProvider batch={batch} enabled={props.enabled ?? true} reducedMotion={props.reducedMotion ?? false}>
      <Probe fixtureId="f1" />
      <Probe fixtureId="f2" />
    </ScoreboardMotionProvider>
  );
  const view = render(tree({ id: 0, events: [] }, options));
  let id = 0;
  return {
    seen,
    unmount: view.unmount,
    receive(events: ScoreboardEvent[], props: { reducedMotion?: boolean; enabled?: boolean } = options) {
      id += 1;
      view.rerender(tree({ id, events }, props));
    },
    setProps(props: { reducedMotion?: boolean; enabled?: boolean }) {
      view.rerender(tree({ id, events: [] }, props));
    },
    advance(ms: number) {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    },
  };
}

describe('ScoreboardMotionProvider — 골', () => {
  it('골: 테두리·숫자 굴림은 2.4초, 「골」 칩은 8초 — 같은 경기 말고 다른 경기는 그대로', () => {
    const { seen, receive, advance } = setup();
    const goal = ev('goal');

    receive([goal]);

    expect(seen.f1.ring).toBe(goal.key);
    expect(seen.f1.roll).toEqual({ home: { kind: 'up', key: goal.key, from: 0 } });
    expect(seen.f1.chips.home).toEqual({ kind: 'goal', key: goal.key });
    expect(seen.f1.chips.away).toBeNull();
    expect(seen.f2).toMatchObject({ ring: null, roll: null, swap: null });

    advance(2_399);
    expect(seen.f1.ring).toBe(goal.key);
    advance(1);
    expect(seen.f1.ring).toBeNull();
    expect(seen.f1.roll).toBeNull();
    expect(seen.f1.chips.home).toEqual({ kind: 'goal', key: goal.key });

    advance(8_000 - 2_400 - 1);
    expect(seen.f1.chips.home).not.toBeNull();
    advance(1);
    expect(seen.f1.chips.home).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('끝나는 순간과 겹친 골(banner:false)은 굴림·테두리만, 칩은 없다', () => {
    const { seen, receive } = setup();
    const goal = ev('goal', { banner: false });

    receive([goal]);

    expect(seen.f1.ring).toBe(goal.key);
    expect(seen.f1.roll).not.toBeNull();
    expect(seen.f1.chips.home).toBeNull();
  });

  it('한 응답의 같은 쪽 골 둘은 한 번 굴린다 — 옛 숫자는 첫 골 전, 키는 마지막 골', () => {
    const { seen, receive } = setup();
    const first = ev('goal', { scoreAfter: { home: 2, away: 0 } });
    const second = ev('goal', { scoreAfter: { home: 3, away: 0 } });

    receive([first, second]);

    expect(seen.f1.roll).toEqual({ home: { kind: 'up', key: second.key, from: 1 } });
    expect(seen.f1.ring).toBe(second.key);
  });

  it('양쪽이 같은 응답에서 득점하면 쪽마다 따로 굴리고 칩도 쪽마다', () => {
    const { seen, receive } = setup();
    const home = ev('goal', { side: 'home', scoreAfter: { home: 1, away: 0 } });
    const away = ev('goal', { side: 'away', scoreAfter: { home: 1, away: 1 } });

    receive([home, away]);

    expect(seen.f1.roll).toEqual({
      home: { kind: 'up', key: home.key, from: 0 },
      away: { kind: 'up', key: away.key, from: 0 },
    });
    expect(seen.f1.chips).toEqual({ home: { kind: 'goal', key: home.key }, away: { kind: 'goal', key: away.key } });
  });

  it('두 경기가 같은 응답에서 득점하면 둘 다 곧바로', () => {
    const { seen, receive } = setup();

    receive([ev('goal', { fixtureId: 'f1' }), ev('goal', { fixtureId: 'f2' })]);

    expect(seen.f1.ring).not.toBeNull();
    expect(seen.f2.ring).not.toBeNull();
  });

  it('테두리가 켜진 동안 또 골이 나면 키가 바뀌어 처음부터 다시 깜빡이고 2.4초를 다시 센다', () => {
    const { seen, receive, advance } = setup();
    const first = ev('goal');
    receive([first]);
    advance(2_000);

    const second = ev('goal', { scoreAfter: { home: 2, away: 0 } });
    receive([second]);

    expect(seen.f1.ring).toBe(second.key);
    advance(2_399);
    expect(seen.f1.ring).toBe(second.key);
    advance(1);
    expect(seen.f1.ring).toBeNull();
  });

  it('이벤트 없는 응답이 와도 켜 둔 표시를 지우지 않는다 — 10초마다 오는 응답이 칩 8초를 끊으면 안 된다', () => {
    const { seen, receive, advance } = setup();
    receive([ev('goal')]);
    advance(3_000);

    receive([]);
    receive([]);

    expect(seen.f1.chips.home).not.toBeNull();
    advance(5_000);
    expect(seen.f1.chips.home).toBeNull();
  });
});

describe('ScoreboardMotionProvider — 골 취소 · 상태 바뀜', () => {
  it('골 취소: 숫자는 굴림 없이 바꿈(fix), 「득점 취소」 칩은 6초, 테두리는 없다', () => {
    const { seen, receive, advance } = setup();
    const cancel = ev('goal_cancelled', { banner: false, scoreAfter: { home: 0, away: 0 } });

    receive([cancel]);

    expect(seen.f1.roll).toEqual({ home: { kind: 'fix', key: cancel.key, from: 1 } });
    expect(seen.f1.chips.home).toEqual({ kind: 'cancel', key: cancel.key });
    expect(seen.f1.ring).toBeNull();

    advance(5_999);
    expect(seen.f1.chips.home).not.toBeNull();
    advance(1);
    expect(seen.f1.chips.home).toBeNull();
  });

  it('골 칩이 떠 있는 쪽의 골이 취소되면 취소 칩으로 바뀐다', () => {
    const { seen, receive } = setup();
    receive([ev('goal')]);

    const cancel = ev('goal_cancelled', { banner: false, scoreAfter: { home: 0, away: 0 } });
    receive([cancel]);

    expect(seen.f1.chips.home).toEqual({ kind: 'cancel', key: cancel.key });
  });

  it.each(['kickoff', 'halftime', 'period_start', 'regulation_ended', 'ended', 'official'] as const)(
    '%s: 상태 칩만 바뀐 표시(swap)를 켠다',
    (kind) => {
      const { seen, receive, advance } = setup();
      const state = ev(kind, { side: null, scoreAfter: null, banner: kind === 'ended' });

      receive([state]);

      expect(seen.f1.swap).toBe(state.key);
      expect(seen.f1.ring).toBeNull();
      expect(seen.f1.roll).toBeNull();
      advance(2_400);
      expect(seen.f1.swap).toBeNull();
    },
  );

  it('경고·퇴장·승부차기는 판 위 표시가 없다(띠가 맡는다)', () => {
    const { seen, receive } = setup();

    receive([ev('yellow'), ev('red'), ev('second_yellow_red'), ev('shootout', { side: null })]);

    expect(seen.f1).toMatchObject({ ring: null, roll: null, swap: null, chips: { home: null, away: null } });
  });
});

describe('ScoreboardMotionProvider — 움직임 줄이기 · 끄기 · 정리', () => {
  it('움직임 줄이기: 굴림은 없고 테두리·칩은 같은 시간 켜 둔다', () => {
    const { seen, receive, advance } = setup({ reducedMotion: true });

    receive([ev('goal')]);

    expect(seen.f1.roll).toBeNull();
    expect(seen.f1.ring).not.toBeNull();
    expect(seen.f1.chips.home).not.toBeNull();
    advance(2_400);
    expect(seen.f1.ring).toBeNull();
    expect(seen.f1.chips.home).not.toBeNull();
  });

  it('꺼지면(404 같은 일) 켜 둔 표시를 모두 걷고 새 이벤트도 받지 않는다', () => {
    const { seen, receive, setProps } = setup();
    receive([ev('goal')]);
    expect(seen.f1.ring).not.toBeNull();

    setProps({ enabled: false });
    expect(seen.f1).toMatchObject({ ring: null, roll: null, chips: { home: null, away: null } });
    expect(vi.getTimerCount()).toBe(0);

    receive([ev('goal')], { enabled: false });
    expect(seen.f1.ring).toBeNull();
  });

  it('표시가 모두 끝나면 타이머가 하나도 남지 않고, 언마운트하면 걸린 타이머도 치운다', () => {
    const { receive, advance, unmount } = setup();
    receive([ev('goal')]);
    expect(vi.getTimerCount()).toBe(1);

    advance(8_000);
    expect(vi.getTimerCount()).toBe(0);

    receive([ev('goal', { fixtureId: 'f2' })]);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('공급자 밖에서 읽으면 아무 표시도 없다', () => {
    let motion: FixtureMotion | null = null;
    function Probe() {
      motion = useFixtureMotion('f1');
      return null;
    }

    render(<Probe />);

    expect(motion).toMatchObject({ ring: null, roll: null, swap: null, chips: { home: null, away: null } });
  });
});
