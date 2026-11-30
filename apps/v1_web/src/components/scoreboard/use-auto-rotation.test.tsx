import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import type { ScoreboardEvent, ScoreboardEventKind } from './scoreboard-events';
import { useAutoRotation } from './use-auto-rotation';

type Input = Parameters<typeof useAutoRotation>[0];

const FIELD_NAMES: ReadonlyMap<string, string> = new Map([
  ['field-a', 'A구장'],
  ['field-b', 'B구장'],
  ['field-mw', '망원 풋살장'],
]);

const event = (kind: ScoreboardEventKind, fieldId: string | null, banner = true): ScoreboardEvent => ({
  key: `${kind}-${fieldId}`,
  kind,
  fixtureId: `fx-${fieldId}`,
  fieldId,
  side: 'home',
  scoreAfter: null,
  penalties: null,
  person: null,
  at: null,
  banner,
  detectedAtMs: 0,
});

function setup(overrides: Partial<Input> = {}) {
  let input: Input = {
    enabled: true,
    bPages: 1,
    fieldCount: 3,
    liveFieldIds: ['field-a'],
    fieldNames: FIELD_NAMES,
    nowMs: 0,
    ...overrides,
  };
  const hook = renderHook((props: Input) => useAutoRotation(props), { initialProps: input });
  return {
    result: hook.result,
    /** 시각을 옮기고(필요하면 입력도 바꾸고) 다시 그린다 */
    at(nowMs: number, patch: Partial<Input> = {}) {
      input = { ...input, ...patch, nowMs };
      hook.rerender(input);
    },
  };
}

const viewOf = (result: { current: ReturnType<typeof useAutoRotation> }) => result.current.view;

describe('자동 순환 훅', () => {
  it('렌더 중에 맞춘 상태는 한 번에 멈춘다 — StrictMode 에서 같은 시각으로 다시 그려도, 바퀴가 돌아 칸 목록을 새로 만들어도', () => {
    let renders = 0;
    const input: Input = { enabled: true, bPages: 1, fieldCount: 3, liveFieldIds: ['field-a'], fieldNames: FIELD_NAMES, nowMs: 0 };
    const hook = renderHook(
      (props: Input) => {
        renders += 1;
        return useAutoRotation(props);
      },
      { initialProps: input, wrapper: StrictMode },
    );
    const counts: number[] = [];
    for (const nowMs of [0, 0, 45_000, 200_000, 200_000]) {
      renders = 0;
      hook.rerender({ ...input, nowMs });
      counts.push(renders);
    }
    // C 45초 · B 15초 · A 10초 바퀴 — 200초는 셋째 바퀴의 A 칸
    expect(hook.result.current.view).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    // StrictMode 두 번 그리기 + 상태를 맞춘 한 번. 맞춘 값이 매번 새 객체면 React 가 「Too many re-renders」로 멈춘다
    expect(Math.max(...counts)).toBeLessThanOrEqual(4);
  });

  it('C 45초 → B → 진행 중 구장 A → C, 바닥 줄 다음 칸 이름이 따라 바뀐다', () => {
    const { result, at } = setup();
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    expect(result.current.nextLabel).toBe('구장 전체');

    at(44_999);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });

    at(45_000);
    expect(viewOf(result)).toMatchObject({ mode: 'b', page: 0 });
    expect(result.current.nextLabel).toBe('A구장');

    at(60_000);
    expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    expect(result.current.nextLabel).toBe('진행판');

    at(69_999);
    expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });

    at(70_000);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    expect(result.current.nextLabel).toBe('구장 전체');
  });

  it('리그 경기일(경기장 1곳): C → 그 경기장 A → C, 구장 전체 칸이 없다', () => {
    const { result, at } = setup({ fieldCount: 1, liveFieldIds: ['field-mw'] });
    expect(result.current.nextLabel).toBe('망원 풋살장');

    at(44_999);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });

    at(45_000);
    expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-mw' });
    expect(result.current.nextLabel).toBe('진행판');

    at(54_999);
    expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-mw' });

    at(55_000);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
  });

  it('B 쪽은 쪽 번호와 함께 15초씩 돈다', () => {
    const { result, at } = setup({ bPages: 2, fieldCount: 7, liveFieldIds: [] });
    at(45_000);
    expect(viewOf(result)).toMatchObject({ mode: 'b', page: 0 });
    at(60_000);
    expect(viewOf(result)).toMatchObject({ mode: 'b', page: 1 });
    at(75_000);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
  });

  it('칸이 C 하나뿐이면 다음 칸 이름이 없고(자기 자신을 가리키지 않는다) C 가 계속 보인다', () => {
    const { result, at } = setup({ fieldCount: 0, liveFieldIds: [] });
    expect(result.current.nextLabel).toBeNull();
    at(45_000);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    expect(result.current.nextLabel).toBeNull();
  });

  it('진행 중 구장이 바뀌면 다음 바퀴부터 반영한다(칸 목록은 바퀴 시작에 다시 만든다)', () => {
    const { result, at } = setup();
    at(50_000, { liveFieldIds: ['field-b'] });
    // 이번 바퀴의 A 칸은 처음 만든 그대로
    at(60_000);
    expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    at(70_000);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    at(115_000);
    expect(viewOf(result)).toMatchObject({ mode: 'b' });
    at(130_000);
    expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-b' });
  });

  it('진행 중 구장이 C 한 바퀴 안에 생겨도 그 바퀴 안에는 칸이 늘지 않고, 다음 바퀴 첫 칸은 여전히 C 다', () => {
    const { result, at } = setup({ fieldCount: 1, liveFieldIds: [] });
    at(30_000, { liveFieldIds: ['field-mw'] });
    expect(result.current.nextLabel).toBeNull();

    at(45_000);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    expect(result.current.nextLabel).toBe('망원 풋살장');

    at(90_000);
    expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-mw' });
  });

  it('오래 멈췄다 돌아와도(절전) 여러 바퀴를 건너뛰어 지금 칸을 맞춘다', () => {
    const { result, at } = setup();
    // 70초 한 바퀴 × 10 + 50초 → B 칸(45~60초) 안
    at(70_000 * 10 + 50_000);
    expect(viewOf(result)).toMatchObject({ mode: 'b' });
  });

  it('돌지 않는 동안(enabled false)은 C, 켜지는 시각부터 센다', () => {
    const { result, at } = setup({ enabled: false });
    at(100_000);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    expect(result.current.nextLabel).toBeNull();

    at(120_000, { enabled: true });
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    at(164_999);
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
    at(165_000);
    expect(viewOf(result)).toMatchObject({ mode: 'b' });
  });

  it('다시 돌지 않게 됐다가 켜지면 처음(C)부터 센다', () => {
    const { result, at } = setup();
    at(50_000);
    expect(viewOf(result)).toMatchObject({ mode: 'b' });
    at(51_000, { enabled: false });
    at(52_000, { enabled: true });
    expect(viewOf(result)).toMatchObject({ mode: 'c' });
  });

  describe('interrupt', () => {
    const lap = { fieldCount: 3, liveFieldIds: ['field-a', 'field-b'] };

    it('그 구장 A 로 갔다가(띠 8초 + 2초) 끊긴 칸의 다음 칸으로 돌아간다', () => {
      const { result, at } = setup(lap);
      at(50_000); // B 칸
      act(() => result.current.interrupt(event('goal', 'field-b')));
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-b' });
      expect(result.current.nextLabel).toBe('A구장');

      at(59_999);
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-b' });

      // 끊긴 칸(B)의 다음 칸 = A구장
      at(60_000);
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
      at(70_000);
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-b' });
      at(80_000);
      expect(viewOf(result)).toMatchObject({ mode: 'c' });
    });

    it('끼어든 시각은 훅이 마지막으로 받은 nowMs 다', () => {
      const { result, at } = setup(lap);
      at(52_500);
      act(() => result.current.interrupt(event('red', 'field-b')));
      // 퇴장 띠 6초 + 2초
      at(60_499);
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-b' });
      at(60_500);
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    });

    it('띠가 없는 이벤트(banner false)는 화면을 옮기지 않는다', () => {
      const { result, at } = setup(lap);
      at(50_000);
      act(() => result.current.interrupt(event('goal', 'field-b', false)));
      expect(viewOf(result)).toMatchObject({ mode: 'b' });
    });

    it('골·퇴장이 아닌 이벤트와 구장을 모르는 이벤트는 화면을 옮기지 않는다', () => {
      const { result, at } = setup(lap);
      at(50_000);
      act(() => result.current.interrupt(event('yellow', 'field-b')));
      act(() => result.current.interrupt(event('goal', null)));
      expect(viewOf(result)).toMatchObject({ mode: 'b' });
    });

    it('연달아 세 번 옮겼으면 네 번째는 옮기지 않는다', () => {
      const { result } = setup({ fieldCount: 5, liveFieldIds: ['field-a', 'field-b'] });
      act(() => result.current.interrupt(event('goal', 'field-a')));
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
      act(() => result.current.interrupt(event('goal', 'field-b')));
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-b' });
      act(() => result.current.interrupt(event('goal', 'field-a')));
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
      act(() => result.current.interrupt(event('goal', 'field-b')));
      expect(viewOf(result)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    });

    it('돌지 않을 때(enabled false)는 아무것도 하지 않는다', () => {
      const { result, at } = setup({ ...lap, enabled: false });
      act(() => result.current.interrupt(event('goal', 'field-b')));
      expect(viewOf(result)).toMatchObject({ mode: 'c' });
      // 켜졌을 때 그 끼어들기가 남아 있지 않다
      at(1_000, { enabled: true });
      expect(viewOf(result)).toMatchObject({ mode: 'c' });
      at(1_500);
      expect(viewOf(result)).toMatchObject({ mode: 'c' });
    });

    it('interrupt 함수는 시간이 흘러도 같은 함수다(밖의 effect 가 다시 걸리지 않게)', () => {
      const { result, at } = setup(lap);
      const first = result.current.interrupt;
      at(50_000);
      at(80_000, { liveFieldIds: ['field-a'] });
      expect(result.current.interrupt).toBe(first);
    });
  });
});
