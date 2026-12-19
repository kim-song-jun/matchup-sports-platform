import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { bannerDurationMs, type ScoreboardEvent } from './scoreboard-events';

export type AutoSlot =
  | { mode: 'c'; ms: number }
  | { mode: 'b'; page: number; ms: number }
  | { mode: 'a'; fieldId: string | null; ms: number };

/**
 * 한 바퀴의 칸: C → B(쪽마다) → 진행 중 구장 A(구장 순서).
 * 오늘 구장이 1곳 이하면 B 칸이 없고(B 1×1 은 A 와 같은 화면), 구장이 정해지지 않은 경기(`null`)는 A 칸이 없다.
 */
export function buildAutoSlots(input: { bPages: number; fieldCount: number; liveFieldIds: readonly (string | null)[] }): AutoSlot[] {
  const slots: AutoSlot[] = [{ mode: 'c', ms: SCOREBOARD_TIMING.autoCMs }];
  if (input.fieldCount > 1) {
    for (let page = 0; page < input.bPages; page += 1) slots.push({ mode: 'b', page, ms: SCOREBOARD_TIMING.autoBPageMs });
  }
  for (const fieldId of input.liveFieldIds) {
    if (fieldId !== null) slots.push({ mode: 'a', fieldId, ms: SCOREBOARD_TIMING.autoAMs });
  }
  return slots;
}

export interface RotationState {
  /** 끼어드는 동안에는 끊긴 칸을 그대로 가리킨다. */
  slotIndex: number;
  /** 지금 화면(끼어든 화면 포함)이 시작된 시각 */
  slotStartedAtMs: number;
  interrupt: { fieldId: string | null; untilMs: number; resumeIndex: number } | null;
  /** 칸 하나를 끝까지 보여 주기 전에 연달아 끼어든 횟수 */
  consecutiveJumps: number;
}

export function startRotation(nowMs: number): RotationState {
  return { slotIndex: 0, slotStartedAtMs: nowMs, interrupt: null, consecutiveJumps: 0 };
}

// 칸 목록은 바퀴마다 다시 만들어져 줄어들 수 있다.
const slotAt = (slots: readonly AutoSlot[], index: number): AutoSlot => slots[index % slots.length];

/** 지금 보이는 화면. 끼어드는 중이면 그 구장 A. */
export function currentView(state: RotationState, slots: readonly AutoSlot[]): AutoSlot {
  if (state.interrupt !== null) return { mode: 'a', fieldId: state.interrupt.fieldId, ms: state.interrupt.untilMs - state.slotStartedAtMs };
  return slotAt(slots, state.slotIndex);
}

/** `nowMs` 에 맞는 칸으로 넘긴다. 끼어들기가 끝났으면 끊긴 칸의 다음 칸부터 다시 센다. */
export function rotationTick(state: RotationState, slots: readonly AutoSlot[], nowMs: number): RotationState {
  let { slotIndex, slotStartedAtMs, consecutiveJumps } = state;
  if (state.interrupt !== null) {
    if (nowMs < state.interrupt.untilMs) return state;
    slotIndex = (state.interrupt.resumeIndex + 1) % slots.length;
    slotStartedAtMs = state.interrupt.untilMs;
  }
  slotIndex %= slots.length;
  while (nowMs - slotStartedAtMs >= slots[slotIndex].ms) {
    slotStartedAtMs += slots[slotIndex].ms;
    slotIndex = (slotIndex + 1) % slots.length;
    consecutiveJumps = 0;
  }
  const unchanged = state.interrupt === null && slotIndex === state.slotIndex && slotStartedAtMs === state.slotStartedAtMs;
  return unchanged ? state : { slotIndex, slotStartedAtMs, interrupt: null, consecutiveJumps };
}

const JUMP_KINDS: ReadonlySet<ScoreboardEvent['kind']> = new Set(['goal', 'red', 'second_yellow_red']);

/**
 * 띠가 뜨는 골·퇴장이 시작될 때 그 구장 A 로 옮긴다(띠 길이 + 2초). 이미 그 화면이면 옮기지 않고, 연달아 세 번 옮겼으면 네 번째는 옮기지 않는다.
 * 끼어든 구장에서 띠가 이어지면 돌아오는 시각만 늘린다.
 */
export function interruptForEvent(state: RotationState, slots: readonly AutoSlot[], event: ScoreboardEvent, nowMs: number): RotationState {
  if (!event.banner || !JUMP_KINDS.has(event.kind) || event.fieldId === null) return state;
  const untilMs = nowMs + bannerDurationMs(event.kind) + SCOREBOARD_TIMING.autoInterruptExtraMs;

  const view = currentView(state, slots);
  if (view.mode === 'a' && view.fieldId === event.fieldId) {
    if (state.interrupt === null || state.interrupt.untilMs >= untilMs) return state;
    return { ...state, interrupt: { ...state.interrupt, untilMs } };
  }
  if (state.consecutiveJumps >= SCOREBOARD_TIMING.autoMaxConsecutiveJumps) return state;
  return {
    slotIndex: state.slotIndex,
    slotStartedAtMs: nowMs,
    interrupt: { fieldId: event.fieldId, untilMs, resumeIndex: state.slotIndex },
    consecutiveJumps: state.consecutiveJumps + 1,
  };
}

/** `elapsedMs` 가 몇 번째 쪽인지(0부터). 끝 쪽 다음은 처음으로 돌아간다. */
export function pageAt(elapsedMs: number, pageMs: number, pageCount: number): number {
  if (pageCount <= 1) return 0;
  return Math.floor(Math.max(0, elapsedMs) / pageMs) % pageCount;
}

const LABEL_C = '진행판';
const LABEL_B = '구장 전체';
const LABEL_FIELD = '구장';

/** 바닥 줄의 「자동 · 다음: …」 — 지금 칸(끼어드는 중이면 끊긴 칸) 다음 칸의 이름. A 칸은 구장 이름. */
export function nextSlotLabel(state: RotationState, slots: readonly AutoSlot[], fieldNames: ReadonlyMap<string, string>): string {
  const next = slotAt(slots, state.slotIndex + 1);
  if (next.mode === 'c') return LABEL_C;
  if (next.mode === 'b') return LABEL_B;
  return (next.fieldId === null ? undefined : fieldNames.get(next.fieldId)) ?? LABEL_FIELD;
}
