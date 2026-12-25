'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import type { ScoreboardEvent } from './scoreboard-events';

type Side = 'home' | 'away';

/** 바뀐 쪽 숫자 하나의 굴림. `key` 가 바뀔 때만 키프레임이 처음부터 다시 돈다 */
export interface ScoreRoll {
  /** `up` 득점(옛 숫자가 위로 나가고 새 숫자가 아래서 올라온다) · `fix` 골 취소(굴림 없이 흐려졌다 나타난다) */
  kind: 'up' | 'fix';
  key: string;
  /** 바뀌기 전 숫자 */
  from: number;
}

export type ScoreRolls = Partial<Record<Side, ScoreRoll>>;

export interface TeamChip {
  kind: 'goal' | 'cancel';
  key: string;
}

/** 한 경기에 지금 얹혀 있는 판 위 강조. 판의 숫자·글자는 늘 최신 값이고 이것은 그 위에 얹는 표시일 뿐이다. */
export interface FixtureMotion {
  /** 칸 테두리를 깜빡이는 중이면 그 깜빡임의 키(새 골마다 바뀐다) */
  ring: string | null;
  roll: ScoreRolls | null;
  chips: Record<Side, TeamChip | null>;
  /** 상태 칩이 바뀐 직후면 그 키 */
  swap: string | null;
}

const NONE: FixtureMotion = { ring: null, roll: null, chips: { home: null, away: null }, swap: null };

type Timed<T> = T & { untilMs: number };

interface Marks {
  ring?: Timed<{ key: string }>;
  roll: Partial<Record<Side, Timed<ScoreRoll>>>;
  chip: Partial<Record<Side, Timed<TeamChip>>>;
  swap?: Timed<{ key: string }>;
}

type MarkMap = ReadonlyMap<string, Marks>;
const NO_MARKS: MarkMap = new Map();

const STATE_CHANGE_KINDS: ReadonlySet<ScoreboardEvent['kind']> = new Set([
  'kickoff',
  'halftime',
  'period_start',
  'regulation_ended',
  'ended',
  'official',
]);

/** 한 응답의 이벤트를 켜 둘 표시로 옮긴다. 같은 응답의 같은 쪽 골 여럿은 한 번 굴리고, 옛 숫자는 첫 골 전 값이다. */
function applyEvents(current: MarkMap, events: readonly ScoreboardEvent[], nowMs: number): MarkMap {
  if (events.length === 0) return current;
  const next = new Map(current);
  const rollFrom = new Map<string, number>();
  const marksOf = (fixtureId: string): Marks => {
    const existing = next.get(fixtureId);
    const copy: Marks = existing === undefined ? { roll: {}, chip: {} } : { ...existing, roll: { ...existing.roll }, chip: { ...existing.chip } };
    next.set(fixtureId, copy);
    return copy;
  };

  for (const event of events) {
    if (event.kind === 'goal' && event.side !== null && event.scoreAfter !== null) {
      const marks = marksOf(event.fixtureId);
      const rollKey = `${event.fixtureId}|${event.side}`;
      const from = rollFrom.get(rollKey) ?? event.scoreAfter[event.side] - 1;
      rollFrom.set(rollKey, from);
      marks.ring = { key: event.key, untilMs: nowMs + SCOREBOARD_TIMING.ringMs };
      marks.roll[event.side] = { kind: 'up', key: event.key, from, untilMs: nowMs + SCOREBOARD_TIMING.ringMs };
      // 끝나는 순간과 겹친 골(banner:false)은 칩 없이 숫자와 테두리만
      if (event.banner) marks.chip[event.side] = { kind: 'goal', key: event.key, untilMs: nowMs + SCOREBOARD_TIMING.goalChipMs };
    } else if (event.kind === 'goal_cancelled' && event.side !== null && event.scoreAfter !== null) {
      const marks = marksOf(event.fixtureId);
      const rollKey = `${event.fixtureId}|${event.side}`;
      const from = Math.max(rollFrom.get(rollKey) ?? 0, event.scoreAfter[event.side] + 1);
      rollFrom.set(rollKey, from);
      marks.roll[event.side] = { kind: 'fix', key: event.key, from, untilMs: nowMs + SCOREBOARD_TIMING.ringMs };
      marks.chip[event.side] = { kind: 'cancel', key: event.key, untilMs: nowMs + SCOREBOARD_TIMING.cancelChipMs };
    } else if (STATE_CHANGE_KINDS.has(event.kind)) {
      marksOf(event.fixtureId).swap = { key: event.key, untilMs: nowMs + SCOREBOARD_TIMING.ringMs };
    }
  }
  return next;
}

const SIDES = ['home', 'away'] as const;

const countMarks = (marks: Marks): number =>
  (marks.ring === undefined ? 0 : 1) + (marks.swap === undefined ? 0 : 1) + Object.keys(marks.roll).length + Object.keys(marks.chip).length;

/** 끝난 표시를 걷는다. 걷을 것이 없으면 같은 객체를 돌려줘 다시 그리지 않게 한다. */
function prune(current: MarkMap, nowMs: number): MarkMap {
  const alive = (mark: { untilMs: number } | undefined) => mark !== undefined && mark.untilMs > nowMs;
  let changed = false;
  const next = new Map<string, Marks>();
  for (const [fixtureId, marks] of current) {
    const kept: Marks = { roll: {}, chip: {} };
    if (alive(marks.ring)) kept.ring = marks.ring;
    if (alive(marks.swap)) kept.swap = marks.swap;
    for (const side of SIDES) {
      const roll = marks.roll[side];
      if (roll !== undefined && alive(roll)) kept.roll[side] = roll;
      const chip = marks.chip[side];
      if (chip !== undefined && alive(chip)) kept.chip[side] = chip;
    }
    const remaining = countMarks(kept);
    if (remaining !== countMarks(marks)) changed = true;
    if (remaining > 0) next.set(fixtureId, remaining === countMarks(marks) ? marks : kept);
  }
  return changed ? next : current;
}

function nextExpiryMs(marks: MarkMap): number | null {
  let earliest: number | null = null;
  const consider = (untilMs: number | undefined) => {
    if (untilMs !== undefined && (earliest === null || untilMs < earliest)) earliest = untilMs;
  };
  for (const entry of marks.values()) {
    consider(entry.ring?.untilMs);
    consider(entry.swap?.untilMs);
    for (const side of SIDES) {
      consider(entry.roll[side]?.untilMs);
      consider(entry.chip[side]?.untilMs);
    }
  }
  return earliest;
}

function viewOf(marks: Marks, reducedMotion: boolean): FixtureMotion {
  const rolls: ScoreRolls = {};
  for (const side of SIDES) {
    const roll = marks.roll[side];
    if (roll !== undefined) rolls[side] = { kind: roll.kind, key: roll.key, from: roll.from };
  }
  const chip = (side: Side): TeamChip | null => {
    const mark = marks.chip[side];
    return mark === undefined ? null : { kind: mark.kind, key: mark.key };
  };
  return {
    ring: marks.ring?.key ?? null,
    // 움직임 줄이기: 굴림은 없이 숫자가 곧바로 바뀐다. 테두리·칩은 그대로 둔다
    roll: reducedMotion || Object.keys(rolls).length === 0 ? null : rolls,
    chips: { home: chip('home'), away: chip('away') },
    swap: marks.swap?.key ?? null,
  };
}

const MotionContext = createContext<ReadonlyMap<string, FixtureMotion>>(new Map());

/** 이 경기에 지금 얹혀 있는 강조. 공급자 밖이거나 아무 일도 없으면 모두 비어 있다. */
export function useFixtureMotion(fixtureId: string): FixtureMotion {
  return useContext(MotionContext).get(fixtureId) ?? NONE;
}

/**
 * 응답마다 온 이벤트를 판 위 강조(테두리 · 숫자 굴림 · 「골」/「득점 취소」 칩 · 상태 칩 바뀜)로 켜고, 끝나는 시각에 걷는다.
 * 점수는 이 표시를 기다리지 않는다 — 이것은 판의 값 위에 얹는 표시일 뿐이다. 꺼지면(404 같은 일) 모두 걷는다.
 */
export function ScoreboardMotionProvider({
  batch,
  enabled,
  reducedMotion,
  children,
}: {
  batch: { id: number; events: ScoreboardEvent[] };
  enabled: boolean;
  reducedMotion: boolean;
  children: ReactNode;
}) {
  const [marks, setMarks] = useState<MarkMap>(NO_MARKS);
  const processedRef = useRef(batch.id);
  const eventsRef = useRef(batch.events);
  useEffect(() => {
    eventsRef.current = batch.events;
  });

  useEffect(() => {
    if (!enabled) {
      processedRef.current = batch.id;
      setMarks((current) => (current.size === 0 ? current : NO_MARKS));
      return undefined;
    }
    if (batch.id !== processedRef.current) {
      processedRef.current = batch.id;
      const events = eventsRef.current;
      setMarks((current) => applyEvents(prune(current, Date.now()), events, Date.now()));
    }
    return undefined;
  }, [batch.id, enabled]);

  // 가장 이른 끝 시각에 한 번 깨어 걷는다 — 표시가 모두 끝나면 타이머도 없다
  useEffect(() => {
    const untilMs = nextExpiryMs(marks);
    if (untilMs === null) return undefined;
    const timer = setTimeout(() => setMarks((current) => prune(current, Date.now())), Math.max(0, untilMs - Date.now()));
    return () => clearTimeout(timer);
  }, [marks]);

  const views = useMemo(() => new Map([...marks].map(([fixtureId, entry]) => [fixtureId, viewOf(entry, reducedMotion)] as const)), [marks, reducedMotion]);
  return <MotionContext.Provider value={views}>{children}</MotionContext.Provider>;
}
