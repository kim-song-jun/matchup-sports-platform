import { describe, expect, it } from 'vitest';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import type { ScoreboardEvent, ScoreboardEventKind } from './scoreboard-events';
import {
  buildAutoSlots,
  currentView,
  interruptForEvent,
  nextSlotLabel,
  pageAt,
  rotationTick,
  startRotation,
  type AutoSlot,
} from './scoreboard-rotation';

const event = (kind: ScoreboardEventKind, fieldId: string | null, key = `${kind}-${fieldId}`): ScoreboardEvent => ({
  key,
  kind,
  fixtureId: `fx-${fieldId}`,
  fieldId,
  side: 'home',
  scoreAfter: null,
  penalties: null,
  person: null,
  at: null,
  banner: true,
  detectedAtMs: 0,
});

describe('자동 칸 목록', () => {
  it('자동 칸: C 45 → B 쪽마다 15 → 진행 중 구장 A 10', () => {
    expect(buildAutoSlots({ bPages: 2, fieldCount: 7, liveFieldIds: ['field-a', 'field-c'] })).toEqual([
      { mode: 'c', ms: 45_000 },
      { mode: 'b', page: 0, ms: 15_000 },
      { mode: 'b', page: 1, ms: 15_000 },
      { mode: 'a', fieldId: 'field-a', ms: 10_000 },
      { mode: 'a', fieldId: 'field-c', ms: 10_000 },
    ]);
    expect(buildAutoSlots({ bPages: 1, fieldCount: 2, liveFieldIds: [] }).map((s) => s.mode)).toEqual(['c', 'b']);
  });

  it('칸 길이는 SCOREBOARD_TIMING 에서 온다', () => {
    const slots = buildAutoSlots({ bPages: 1, fieldCount: 3, liveFieldIds: ['f1'] });
    expect(slots.map((s) => s.ms)).toEqual([SCOREBOARD_TIMING.autoCMs, SCOREBOARD_TIMING.autoBPageMs, SCOREBOARD_TIMING.autoAMs]);
  });

  it('오늘 구장이 1곳 이하면 B 칸 없음(리그 경기일)', () => {
    expect(buildAutoSlots({ bPages: 1, fieldCount: 1, liveFieldIds: ['f-mw'] }).map((s) => s.mode)).toEqual(['c', 'a']);
    expect(buildAutoSlots({ bPages: 1, fieldCount: 0, liveFieldIds: [] }).map((s) => s.mode)).toEqual(['c']);
  });

  it('구장 미정은 A 칸에서 뺀다', () => {
    const slots = buildAutoSlots({ bPages: 1, fieldCount: 3, liveFieldIds: ['field-a', null, 'field-b'] });
    expect(slots.filter((s) => s.mode === 'a')).toEqual([
      { mode: 'a', fieldId: 'field-a', ms: 10_000 },
      { mode: 'a', fieldId: 'field-b', ms: 10_000 },
    ]);
  });
});

describe('쪽 계산', () => {
  it('쪽 계산', () => {
    expect(pageAt(31_000, 15_000, 3)).toBe(2);
    expect(pageAt(0, 15_000, 3)).toBe(0);
    expect(pageAt(14_999, 15_000, 3)).toBe(0);
    expect(pageAt(15_000, 15_000, 3)).toBe(1);
  });

  it('끝 쪽 다음은 처음으로, 한 쪽뿐이면 늘 0', () => {
    expect(pageAt(45_000, 15_000, 3)).toBe(0);
    expect(pageAt(100_000, 15_000, 1)).toBe(0);
    expect(pageAt(100_000, 15_000, 0)).toBe(0);
  });
});

describe('순환 진행', () => {
  const slots = buildAutoSlots({ bPages: 2, fieldCount: 7, liveFieldIds: ['field-a', 'field-c'] });
  const view = (nowMs: number) => currentView(rotationTick(startRotation(0), slots, nowMs), slots);

  it('시간이 흐르면 칸 길이만큼씩 다음 칸으로, 마지막 다음은 처음', () => {
    expect(view(0)).toMatchObject({ mode: 'c' });
    expect(view(44_999)).toMatchObject({ mode: 'c' });
    expect(view(45_000)).toMatchObject({ mode: 'b', page: 0 });
    expect(view(60_000)).toMatchObject({ mode: 'b', page: 1 });
    expect(view(75_000)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    expect(view(85_000)).toMatchObject({ mode: 'a', fieldId: 'field-c' });
    expect(view(95_000)).toMatchObject({ mode: 'c' });
  });

  it('오래 못 불려도(잠자기) 지나간 칸을 건너뛰어 지금 칸을 맞춘다', () => {
    const cycle = 45_000 + 30_000 + 20_000;
    expect(view(3 * cycle + 46_000)).toMatchObject({ mode: 'b', page: 0 });
    const state = rotationTick(startRotation(1_000), slots, 1_000 + 3 * cycle + 46_000);
    expect(state.slotStartedAtMs).toBe(1_000 + 3 * cycle + 45_000);
  });

  it('칸이 안 바뀌면 같은 상태 객체를 돌려준다', () => {
    const state = startRotation(0);
    expect(rotationTick(state, slots, 10_000)).toBe(state);
  });

  it('칸 목록이 줄어도 범위를 벗어나지 않는다', () => {
    const long = buildAutoSlots({ bPages: 1, fieldCount: 3, liveFieldIds: ['a', 'b'] });
    const state = rotationTick(startRotation(0), long, 45_000 + 15_000 + 10_000);
    expect(state.slotIndex).toBe(3);
    const short = buildAutoSlots({ bPages: 1, fieldCount: 3, liveFieldIds: [] });
    expect(short).toContainEqual(currentView(state, short));
    expect(rotationTick(state, short, 70_000).slotIndex).toBeLessThan(short.length);
  });
});

describe('끼어들기', () => {
  const slots = buildAutoSlots({ bPages: 2, fieldCount: 7, liveFieldIds: ['field-a', 'field-c'] });
  const atB0 = () => rotationTick(startRotation(0), slots, 45_000);

  it('골이면 그 구장 A 로 띠 + 2초, 끝나면 끊긴 칸의 다음 칸', () => {
    const jumped = interruptForEvent(atB0(), slots, event('goal', 'field-c'), 50_000);
    expect(currentView(jumped, slots)).toMatchObject({ mode: 'a', fieldId: 'field-c', ms: 10_000 });
    expect(rotationTick(jumped, slots, 59_999)).toBe(jumped);
    const resumed = rotationTick(jumped, slots, 60_000);
    expect(currentView(resumed, slots)).toMatchObject({ mode: 'b', page: 1 });
    expect(resumed).toMatchObject({ slotIndex: 2, slotStartedAtMs: 60_000, interrupt: null });
    expect(currentView(rotationTick(resumed, slots, 74_999), slots)).toMatchObject({ mode: 'b', page: 1 });
    expect(currentView(rotationTick(resumed, slots, 75_000), slots)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
  });

  it('퇴장·경고 누적 퇴장도 끼어들고, 띠 길이에 맞춰 돌아온다', () => {
    const red = interruptForEvent(atB0(), slots, event('red', 'field-a'), 50_000);
    expect(currentView(red, slots)).toMatchObject({ mode: 'a', fieldId: 'field-a', ms: SCOREBOARD_TIMING.bannerMs.red + SCOREBOARD_TIMING.autoInterruptExtraMs });
    expect(interruptForEvent(atB0(), slots, event('second_yellow_red', 'field-a'), 50_000).interrupt).not.toBeNull();
  });

  it('경고·종료·승부차기 띠와 구장 미정 경기는 화면을 옮기지 않는다', () => {
    const state = atB0();
    for (const kind of ['yellow', 'ended', 'shootout'] as const) {
      expect(interruptForEvent(state, slots, event(kind, 'field-c'), 50_000)).toBe(state);
    }
    expect(interruptForEvent(state, slots, event('goal', null), 50_000)).toBe(state);
  });

  it('띠가 없는 골(경기가 끝나는 순간의 골)은 화면을 옮기지 않는다', () => {
    const state = atB0();
    expect(interruptForEvent(state, slots, { ...event('goal', 'field-c'), banner: false }, 50_000)).toBe(state);
    expect(interruptForEvent(state, slots, { ...event('red', 'field-c'), banner: false }, 50_000)).toBe(state);
  });

  it('이미 그 화면이면 끼어들지 않는다', () => {
    const atA = rotationTick(startRotation(0), slots, 75_000);
    expect(currentView(atA, slots)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    expect(interruptForEvent(atA, slots, event('goal', 'field-a'), 76_000)).toBe(atA);
  });

  it('끼어든 그 구장에서 띠가 이어지면 돌아오는 시각만 늘린다', () => {
    const first = interruptForEvent(atB0(), slots, event('goal', 'field-c'), 50_000);
    const second = interruptForEvent(first, slots, event('red', 'field-c'), 58_600);
    expect(second.consecutiveJumps).toBe(1);
    expect(second.interrupt).toMatchObject({ fieldId: 'field-c', resumeIndex: 1, untilMs: 58_600 + 6_000 + 2_000 });
    expect(currentView(second, slots)).toMatchObject({ mode: 'a', fieldId: 'field-c' });
  });

  it('끼어든 사이 다른 구장 골이 나면 그 구장으로 옮기되, 돌아갈 칸은 처음 끊긴 칸', () => {
    const first = interruptForEvent(atB0(), slots, event('goal', 'field-c'), 50_000);
    const second = interruptForEvent(first, slots, event('goal', 'field-a'), 58_600);
    expect(currentView(second, slots)).toMatchObject({ mode: 'a', fieldId: 'field-a' });
    expect(second.interrupt).toMatchObject({ resumeIndex: 1, untilMs: 58_600 + 8_000 + 2_000 });
    expect(second.consecutiveJumps).toBe(2);
    expect(currentView(rotationTick(second, slots, 68_600), slots)).toMatchObject({ mode: 'b', page: 1 });
  });

  it('마지막 칸에서 끊기면 처음 칸으로 돌아온다', () => {
    const lastAt = rotationTick(startRotation(0), slots, 85_000);
    expect(currentView(lastAt, slots)).toMatchObject({ mode: 'a', fieldId: 'field-c' });
    const jumped = interruptForEvent(lastAt, slots, event('goal', 'field-a'), 86_000);
    expect(currentView(rotationTick(jumped, slots, 96_000), slots)).toMatchObject({ mode: 'c' });
  });

  it('연달아 세 번 뒤 넷째는 끼어들지 않고, 한 칸을 끝까지 보여 주면 다시 센다', () => {
    const list = buildAutoSlots({ bPages: 1, fieldCount: 3, liveFieldIds: ['f1', 'f2', 'f3'] });
    const goal = (id: string) => event('goal', id);
    let s = startRotation(0);

    s = interruptForEvent(s, list, goal('f1'), 1_000);
    expect(s.consecutiveJumps).toBe(1);
    s = rotationTick(s, list, 11_000);
    expect(currentView(s, list)).toMatchObject({ mode: 'b' });

    s = interruptForEvent(s, list, goal('f2'), 12_000);
    expect(s.consecutiveJumps).toBe(2);
    s = rotationTick(s, list, 22_000);
    expect(currentView(s, list)).toMatchObject({ mode: 'a', fieldId: 'f1' });

    s = interruptForEvent(s, list, goal('f3'), 23_000);
    expect(s.consecutiveJumps).toBe(3);
    s = rotationTick(s, list, 33_000);
    expect(currentView(s, list)).toMatchObject({ mode: 'a', fieldId: 'f2' });

    expect(interruptForEvent(s, list, goal('f1'), 34_000)).toBe(s);

    s = rotationTick(s, list, 43_000);
    expect(currentView(s, list)).toMatchObject({ mode: 'a', fieldId: 'f3' });
    expect(s.consecutiveJumps).toBe(0);
    expect(interruptForEvent(s, list, goal('f1'), 44_000).interrupt).not.toBeNull();
  });
});

describe('다음 칸 이름', () => {
  const names = new Map([['field-a', 'A구장'], ['field-c', 'C구장']]);
  const slots: AutoSlot[] = buildAutoSlots({ bPages: 1, fieldCount: 7, liveFieldIds: ['field-a', 'field-c'] });

  it('진행판 · 구장 전체 · 구장 이름, 마지막 다음은 진행판', () => {
    const at = (nowMs: number) => rotationTick(startRotation(0), slots, nowMs);
    expect(nextSlotLabel(at(0), slots, names)).toBe('구장 전체');
    expect(nextSlotLabel(at(45_000), slots, names)).toBe('A구장');
    expect(nextSlotLabel(at(60_000), slots, names)).toBe('C구장');
    expect(nextSlotLabel(at(70_000), slots, names)).toBe('진행판');
  });

  it('끼어든 동안은 끊긴 칸의 다음 칸 이름', () => {
    const jumped = interruptForEvent(rotationTick(startRotation(0), slots, 45_000), slots, event('goal', 'field-c'), 50_000);
    expect(nextSlotLabel(jumped, slots, names)).toBe('A구장');
  });

  it('이름을 모르는 구장은 그냥 「구장」', () => {
    expect(nextSlotLabel(rotationTick(startRotation(0), slots, 45_000), slots, new Map())).toBe('구장');
  });

  it('리그 경기일(경기장 1곳): 진행판 다음은 그 경기장', () => {
    const league = buildAutoSlots({ bPages: 1, fieldCount: 1, liveFieldIds: ['f-mw'] });
    expect(nextSlotLabel(startRotation(0), league, new Map([['f-mw', '망원 풋살장']]))).toBe('망원 풋살장');
  });
});
