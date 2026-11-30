'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import type { ScoreboardEvent } from './scoreboard-events';
import {
  buildAutoSlots,
  currentView,
  interruptForEvent,
  nextSlotLabel,
  rotationTick,
  startRotation,
  type AutoSlot,
  type RotationState,
} from './scoreboard-rotation';

export interface AutoRotationInput {
  /** 켜져 있는 동안만 센다. 꺼졌다가 켜지면 처음(C)부터 다시 센다 */
  enabled: boolean;
  /** B 의 쪽 수(`bGridLayout(fieldCount).pages`) */
  bPages: number;
  /** B 가 그리는 구장 수(`boardFields`). 1곳 이하면 B 칸이 없다 */
  fieldCount: number;
  /** 진행 중인 경기가 있는 구장, 구장 순서 */
  liveFieldIds: readonly (string | null)[];
  /** 바닥 줄의 「다음: …」 에 쓰는 구장 이름 */
  fieldNames: ReadonlyMap<string, string>;
  nowMs: number;
}

export interface AutoRotation {
  view: AutoSlot;
  /** 지금 칸(끼어든 중이면 끊긴 칸) 다음 칸의 이름. 도는 칸이 C 하나뿐이면 `null` */
  nextLabel: string | null;
  /** 골·퇴장 띠가 시작될 때 부른다. 호출 시각은 훅이 마지막으로 받은 `nowMs` */
  interrupt(event: ScoreboardEvent): void;
}

interface Rotation {
  state: RotationState;
  /** 이번 바퀴의 칸 목록 — 바퀴가 시작할 때만 다시 만든다 */
  slots: readonly AutoSlot[];
}

const IDLE_VIEW: AutoSlot = { mode: 'c', ms: SCOREBOARD_TIMING.autoCMs };

function begin(input: AutoRotationInput): Rotation {
  return { state: startRotation(input.nowMs), slots: buildAutoSlots(input) };
}

/** 칸 경계를 하나씩 넘으며 `input.nowMs` 를 따라잡는다. 첫 칸(C)으로 돌아올 때마다 칸 목록을 새로 만든다. */
function catchUp(rotation: Rotation, input: AutoRotationInput): Rotation {
  let { state, slots } = rotation;
  const endsAt = () => state.slotStartedAtMs + currentView(state, slots).ms;
  while (endsAt() <= input.nowMs) {
    state = rotationTick(state, slots, endsAt());
    if (state.interrupt === null && state.slotIndex === 0) slots = buildAutoSlots(input);
  }
  return state === rotation.state && slots === rotation.slots ? rotation : { state, slots };
}

/** 전광판 자동 순환 — C → B(쪽마다) → 진행 중 구장 A. 시각은 호출하는 쪽이 정해 넘긴다. */
export function useAutoRotation(input: AutoRotationInput): AutoRotation {
  const [stored, setStored] = useState<Rotation | null>(null);

  // 입력으로 정해지는 값이라 렌더 중에 맞춘다(같은 시각이면 두 번째 렌더에서 변하지 않는다)
  const rotation = input.enabled ? (stored === null ? begin(input) : catchUp(stored, input)) : null;
  if (rotation !== stored) setStored(rotation);

  // 호출하는 쪽의 effect 가 다시 걸리지 않게 `interrupt` 는 늘 같은 함수다
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });
  const interrupt = useCallback((event: ScoreboardEvent) => {
    setStored((previous) => {
      if (previous === null) return previous;
      const now = latest.current;
      const caught = catchUp(previous, now);
      const state = interruptForEvent(caught.state, caught.slots, event, now.nowMs);
      return state === caught.state ? caught : { ...caught, state };
    });
  }, []);

  if (rotation === null) return { view: IDLE_VIEW, nextLabel: null, interrupt };
  return {
    view: currentView(rotation.state, rotation.slots),
    nextLabel: rotation.slots.length > 1 ? nextSlotLabel(rotation.state, rotation.slots, input.fieldNames) : null,
    interrupt,
  };
}
