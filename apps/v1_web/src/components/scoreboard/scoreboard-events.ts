import { publicCardFacts } from '@/components/public-game-records/format';
import type { PublicScheduleCard, PublicScheduleEntry, PublicScheduleScorer } from '@/components/public-game-records/types';
import { pairSecondYellowRed } from '@/lib/second-yellow-red';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { visibleScore } from './scoreboard-model';

export type ScoreboardEventKind =
  | 'goal'
  | 'goal_cancelled'
  | 'yellow'
  | 'red'
  | 'second_yellow_red'
  | 'kickoff'
  | 'halftime'
  | 'period_start'
  | 'regulation_ended'
  | 'ended'
  | 'shootout'
  | 'official';

export interface ScoreboardEvent {
  /** 보여 준 이벤트 장부의 키. 같은 키는 두 번 만들지 않는다. */
  key: string;
  kind: ScoreboardEventKind;
  fixtureId: string;
  fieldId: string | null;
  side: 'home' | 'away' | null;
  scoreAfter: { home: number; away: number } | null;
  penalties: { home: number; away: number } | null;
  /** `null` 은 누구인지 모르는 이벤트, `name` 이 `null` 이면 공개 동의가 없어 가려진 선수다. */
  person: { name: string | null; jerseyNumber: number | null; ownGoal: boolean } | null;
  at: { period: number | null; clockMs: number | null } | null;
  /** 띠 알림을 띄우는 이벤트인가. 판의 숫자·칩만 바꾸는 이벤트는 `false`. */
  banner: boolean;
  detectedAtMs: number;
}

export interface BoardSnapshot {
  receivedAtMs: number;
  entries: ReadonlyMap<string, PublicScheduleEntry>;
}

type Side = 'home' | 'away';
const SIDES: readonly Side[] = ['home', 'away'];
const CARD_COLORS = ['YELLOW', 'RED'] as const;

// ── 키 ──

const part = (value: string | number | null): string => (value === null ? 'x' : String(value));
const minuteOf = (clockMs: number | null): string => (clockMs === null ? 'x' : String(Math.floor(clockMs / 60_000)));

/** 팀|자책 0·1|구간|분|등번호|이름 — 값이 없으면 `x`. */
export function scorerKey(s: PublicScheduleScorer): string {
  return [s.side, s.ownGoal === true ? 1 : 0, part(s.period), minuteOf(s.clockMs), part(s.jerseyNumber), part(s.participantName)].join('|');
}

/** 팀|색|구간|분|등번호|이름 — 값이 없으면 `x`. */
export function cardKey(c: PublicScheduleCard): string {
  return [c.side, part(c.cardColor), part(c.period), minuteOf(c.clockMs), part(c.jerseyNumber), part(c.participantName)].join('|');
}

// ── 차이 비교 ──

const NULL_LAST = Number.MAX_SAFE_INTEGER;

function nth<T>(list: readonly T[], index: number): T | null {
  return index < list.length ? list[index] : null;
}

function byGameTime(a: { period: number | null; clockMs: number | null }, b: { period: number | null; clockMs: number | null }): number {
  return (a.period ?? NULL_LAST) - (b.period ?? NULL_LAST) || (a.clockMs ?? NULL_LAST) - (b.clockMs ?? NULL_LAST);
}

/** 다중집합 차이(이번 − 이전). 같은 키가 이전에 n 개 있었으면 이번의 앞선 n 개를 뺀다. 결과는 이번 응답의 순서를 유지한다. */
function addedItems<T>(next: readonly T[], prev: readonly T[], keyOf: (item: T) => string): T[] {
  const remaining = new Map<string, number>();
  for (const item of prev) remaining.set(keyOf(item), (remaining.get(keyOf(item)) ?? 0) + 1);
  const added: T[] = [];
  for (const item of next) {
    const key = keyOf(item);
    const left = remaining.get(key) ?? 0;
    if (left > 0) remaining.set(key, left - 1);
    else added.push(item);
  }
  return added;
}

type Emit = (event: Omit<ScoreboardEvent, 'fixtureId' | 'fieldId' | 'detectedAtMs'>) => void;

function detectGoals(prev: PublicScheduleEntry, next: PublicScheduleEntry, emit: Emit): void {
  if (prev.scoreStatus !== 'live' || prev.score === null || next.score === null) return;
  const scoringStatus = next.scoreStatus === 'live' || next.scoreStatus === 'pending';
  const bothLive = next.scoreStatus === 'live';
  const banner = bothLive && next.status === 'live';
  const running = { home: prev.score.home, away: prev.score.away };

  for (const side of SIDES) {
    const delta = next.score[side] - prev.score[side];
    if (delta > 0 && scoringStatus) {
      const scorers = addedItems(
        next.scorers.filter((s) => s.side === side),
        prev.scorers.filter((s) => s.side === side),
        scorerKey,
      ).sort(byGameTime);
      for (let index = 0; index < delta; index += 1) {
        running[side] += 1;
        const scorer = nth(scorers, index);
        emit({
          key: `${next.fixtureId}|goal|${side}|${running[side]}|${scorer === null ? 'x' : scorerKey(scorer)}`,
          kind: 'goal',
          side,
          scoreAfter: { ...running },
          penalties: null,
          person: scorer === null ? null : { name: scorer.participantName, jerseyNumber: scorer.jerseyNumber, ownGoal: scorer.ownGoal === true },
          at: scorer === null ? null : { period: scorer.period, clockMs: scorer.clockMs },
          banner,
        });
      }
    } else if (delta < 0 && bothLive) {
      for (let index = 0; index < -delta; index += 1) {
        running[side] -= 1;
        emit({
          key: `${next.fixtureId}|goal_cancelled|${side}|${running[side]}`,
          kind: 'goal_cancelled',
          side,
          scoreAfter: { ...running },
          penalties: null,
          person: null,
          at: null,
          banner: false,
        });
      }
    }
  }
}

function detectCards(prev: PublicScheduleEntry, next: PublicScheduleEntry, emit: Emit): void {
  if (prev.scoreStatus !== 'live' || next.scoreStatus !== 'live') return;
  const ordered = [...next.cards].sort(byGameTime);
  const pairs = pairSecondYellowRed(ordered, publicCardFacts);

  const picks: Array<{ side: Side; color: 'YELLOW' | 'RED'; card: PublicScheduleCard | null; countAfter: number }> = [];
  for (const side of SIDES) {
    for (const color of CARD_COLORS) {
      const nextCards = ordered.filter((c) => c.side === side && c.cardColor === color);
      const prevCards = prev.cards.filter((c) => c.side === side && c.cardColor === color);
      const delta = nextCards.length - prevCards.length;
      if (delta <= 0) continue;
      const added = addedItems(nextCards, prevCards, cardKey);
      for (let index = 0; index < delta; index += 1) {
        picks.push({ side, color, card: nth(added, index), countAfter: prevCards.length + index + 1 });
      }
    }
  }

  // 새 퇴장과 짝인 두 번째 경고는 그 퇴장 한 줄에 합친다.
  const absorbed = new Set<PublicScheduleCard>();
  for (const pick of picks) {
    const yellow = pick.card === null ? undefined : pairs.yellowOfRed.get(pick.card);
    if (yellow !== undefined) absorbed.add(yellow);
  }

  for (const { side, color, card, countAfter } of picks) {
    if (card !== null && absorbed.has(card)) continue;
    const kind = color === 'YELLOW' ? 'yellow' : card !== null && pairs.yellowOfRed.has(card) ? 'second_yellow_red' : 'red';
    emit({
      key: `${next.fixtureId}|card|${side}|${color}|${countAfter}|${card === null ? 'x' : cardKey(card)}`,
      kind,
      side,
      scoreAfter: null,
      penalties: null,
      person: card === null ? null : { name: card.participantName, jerseyNumber: card.jerseyNumber, ownGoal: false },
      at: card === null ? null : { period: card.period, clockMs: card.clockMs },
      banner: true,
    });
  }
}

function detectStateChanges(prev: PublicScheduleEntry, next: PublicScheduleEntry, emit: Emit): void {
  const id = next.fixtureId;
  const state = (kind: ScoreboardEventKind, section: string | number, banner: boolean, extra: Partial<Pick<ScoreboardEvent, 'scoreAfter' | 'penalties'>> = {}): void =>
    emit({ key: `${id}|${kind}|${section}`, kind, side: null, scoreAfter: null, penalties: null, person: null, at: null, banner, ...extra });
  const published = visibleScore(next);

  if (prev.status === 'scheduled' && next.status === 'live') state('kickoff', part(next.clock?.periodNumber ?? null), false);

  // 구간 이벤트는 점수가 공개되는 경기만 — 비공개 경기는 시계·휴식 상태가 응답에 오지 않는다.
  if (prev.scoreStatus === 'live' && next.scoreStatus === 'live') {
    if (prev.periodBreak !== 'halftime' && next.periodBreak === 'halftime') state('halftime', part(prev.clock?.periodNumber ?? null), false);
    if (prev.periodBreak !== null && next.periodBreak === null && next.clock !== null) state('period_start', next.clock.periodNumber, false);
    if (prev.periodBreak !== 'regulation_ended' && next.periodBreak === 'regulation_ended') {
      state('regulation_ended', part(prev.clock?.periodNumber ?? null), false);
    }
  }

  if (prev.status === 'live' && next.status === 'ended') state('ended', 'x', true, { scoreAfter: published });

  const penalties = next.score?.penalties ?? null;
  if (published !== null && penalties !== null && (prev.score?.penalties ?? null) === null) {
    state('shootout', 'x', true, { scoreAfter: published, penalties: { home: penalties.home, away: penalties.away } });
  }

  if (prev.resultState === 'pending' && (next.resultState === 'official' || next.resultState === 'corrected')) state('official', 'x', false);
}

/**
 * 이전 응답과 이번 응답의 차이에서 이벤트를 만든다. 공개 응답에는 이벤트 id 가 없어서 점수·카드 수가 늘었을 때만 만들고,
 * 이미 보여 준 이벤트는 장부로 거른다. 첫 응답과 오래 벌어진 응답(끊김 회복·잠자기)은 기준으로만 쓴다.
 */
export function diffSnapshots(
  prev: BoardSnapshot | null,
  next: BoardSnapshot,
  ledger: ReadonlySet<string>,
): { events: ScoreboardEvent[]; ledger: ReadonlySet<string> } {
  if (prev === null || next.receivedAtMs - prev.receivedAtMs > SCOREBOARD_TIMING.rebaselineGapMs) return { events: [], ledger };

  const events: ScoreboardEvent[] = [];
  const seen = new Set(ledger);
  for (const entry of next.entries.values()) {
    const before = prev.entries.get(entry.fixtureId);
    if (before === undefined) continue;
    const emit: Emit = (event) => {
      // 골 취소는 장부에 넣지 않는다 — 같은 점수로 되돌아가는 취소는 몇 번이든 새 일이다.
      if (event.kind !== 'goal_cancelled') {
        if (seen.has(event.key)) return;
        seen.add(event.key);
      }
      events.push({ ...event, fixtureId: entry.fixtureId, fieldId: entry.fieldId, detectedAtMs: next.receivedAtMs });
    };
    detectGoals(before, entry, emit);
    detectCards(before, entry, emit);
    detectStateChanges(before, entry, emit);
  }
  return { events, ledger: events.length === 0 ? ledger : seen };
}

// ── 띠 줄 ──

export interface BannerQueue {
  current: { event: ScoreboardEvent; startedAtMs: number; /** 일찍 나가게 한 띠의 끝 시각. 없으면 시작 + 종류별 길이 */ endsAtMs?: number } | null;
  waiting: ScoreboardEvent[];
  /** 앞 띠가 끝난 뒤 쉬는 시간이 지나 다음 띠가 나갈 수 있는 시각 */
  nextFreeAtMs: number;
}

export const EMPTY_QUEUE: BannerQueue = { current: null, waiting: [], nextFreeAtMs: 0 };

const BANNER_SPEC = {
  goal: { grade: 1, ms: SCOREBOARD_TIMING.bannerMs.goal },
  red: { grade: 2, ms: SCOREBOARD_TIMING.bannerMs.red },
  second_yellow_red: { grade: 2, ms: SCOREBOARD_TIMING.bannerMs.red },
  ended: { grade: 3, ms: SCOREBOARD_TIMING.bannerMs.ended },
  shootout: { grade: 3, ms: SCOREBOARD_TIMING.bannerMs.shootout },
  yellow: { grade: 4, ms: SCOREBOARD_TIMING.bannerMs.yellow },
} as const;

type BannerKind = keyof typeof BANNER_SPEC;

function isBannerKind(kind: ScoreboardEventKind): kind is BannerKind {
  return kind in BANNER_SPEC;
}

/** 띠가 없는 종류는 0. */
export function bannerDurationMs(kind: ScoreboardEventKind): number {
  return isBannerKind(kind) ? BANNER_SPEC[kind].ms : 0;
}

/** 떠 있는 띠가 사라지는 시각. */
export function bannerEndMs(current: NonNullable<BannerQueue['current']>): number {
  return current.endsAtMs ?? current.startedAtMs + bannerDurationMs(current.event.kind);
}

function maxWaitMs(kind: ScoreboardEventKind): number {
  return kind === 'goal' ? SCOREBOARD_TIMING.maxWaitMs.goal : SCOREBOARD_TIMING.maxWaitMs.other;
}

/** `cancel`(골 취소)이 가리키는, 그 쪽 점수가 취소 뒤 점수보다 큰 기다리는 골. */
function isCancelledGoal(waiting: ScoreboardEvent, cancel: ScoreboardEvent): boolean {
  return (
    waiting.kind === 'goal' &&
    waiting.fixtureId === cancel.fixtureId &&
    cancel.side !== null &&
    waiting.side === cancel.side &&
    waiting.scoreAfter !== null &&
    cancel.scoreAfter !== null &&
    waiting.scoreAfter[cancel.side] > cancel.scoreAfter[cancel.side]
  );
}

/**
 * 띠를 줄에 세운다. 순서: 등급 → 감지 순서 → 구장 순서(`fieldOrder`). 띠가 없는 이벤트(`banner: false`)는 줄에 넣지 않고,
 * 골 취소는 기다리던 그 골을, 종료는 그 경기의 기다리던 경고를 뺀다.
 */
export function enqueueEvents(q: BannerQueue, events: readonly ScoreboardEvent[], fieldOrder: readonly (string | null)[]): BannerQueue {
  let waiting = [...q.waiting];
  for (const event of events) {
    if (event.kind === 'goal_cancelled') waiting = waiting.filter((w) => !isCancelledGoal(w, event));
    else if (event.banner && isBannerKind(event.kind)) waiting.push(event);
  }
  const endedFixtures = new Set(events.filter((e) => e.kind === 'ended' && e.banner).map((e) => e.fixtureId));
  waiting = waiting.filter((w) => !(w.kind === 'yellow' && endedFixtures.has(w.fixtureId)));

  const fieldRank = (fieldId: string | null): number => {
    const index = fieldOrder.indexOf(fieldId);
    return index === -1 ? fieldOrder.length : index;
  };
  const grade = (kind: ScoreboardEventKind): number => (isBannerKind(kind) ? BANNER_SPEC[kind].grade : Number.MAX_SAFE_INTEGER);
  waiting.sort((a, b) => grade(a.kind) - grade(b.kind) || a.detectedAtMs - b.detectedAtMs || fieldRank(a.fieldId) - fieldRank(b.fieldId));
  return { ...q, waiting };
}

/**
 * 지금 떠 있는 골 띠의 골이 취소됐으면(같은 경기·같은 쪽의 점수가 그 골 아래로 내려감) 그 띠를 곧바로 나가게 한다 — 나가는 시간(240ms)만 남기고
 * 끝내며, 이어지는 쉬는 시간은 줄어든 끝 시각부터 센다. 이미 그보다 일찍 끝날 띠는 늘리지 않는다. 기다리던 골은 `enqueueEvents` 가 뺀다.
 */
export function exitCancelledGoalBanner(q: BannerQueue, events: readonly ScoreboardEvent[], nowMs: number): BannerQueue {
  const { current } = q;
  if (current === null || current.event.kind !== 'goal') return q;
  if (!events.some((event) => event.kind === 'goal_cancelled' && isCancelledGoal(current.event, event))) return q;
  const endsAtMs = nowMs + SCOREBOARD_TIMING.bannerOutMs;
  return endsAtMs >= bannerEndMs(current) ? q : { ...q, current: { ...current, endsAtMs } };
}

/**
 * `nowMs` 시점의 줄 상태. 떠 있던 띠가 끝났으면 내리고 쉬는 시간을 시작하며, 쉬는 시간이 지났으면 다음 띠를 띄운다.
 * 너무 오래 기다린 띠는 버린다. 호출 간격에 기대지 않는다 — 다음 경계(`nextBannerBoundaryMs`)에 맞춰 부르면 된다.
 */
export function advanceQueue(q: BannerQueue, nowMs: number): BannerQueue {
  let { current, nextFreeAtMs } = q;
  let waiting = q.waiting.filter((event) => nowMs - event.detectedAtMs <= maxWaitMs(event.kind));
  if (current !== null) {
    const endMs = bannerEndMs(current);
    if (nowMs >= endMs) {
      current = null;
      nextFreeAtMs = endMs + SCOREBOARD_TIMING.bannerGapMs;
    }
  }
  if (current === null && waiting.length > 0 && nowMs >= nextFreeAtMs) {
    current = { event: waiting[0], startedAtMs: nowMs };
    waiting = waiting.slice(1);
  }
  const unchanged = current === q.current && nextFreeAtMs === q.nextFreeAtMs && waiting.length === q.waiting.length;
  return unchanged ? q : { current, waiting, nextFreeAtMs };
}

/** 줄 상태가 다음에 바뀔 수 있는 시각(떠 있는 띠가 끝나는 때, 또는 다음 띠가 나갈 수 있는 때). 할 일이 없으면 `null`. */
export function nextBannerBoundaryMs(q: BannerQueue): number | null {
  if (q.current !== null) return bannerEndMs(q.current);
  return q.waiting.length > 0 ? q.nextFreeAtMs : null;
}

export function eventsForField(events: readonly ScoreboardEvent[], fieldId: string | null): ScoreboardEvent[] {
  return events.filter((event) => event.fieldId === fieldId);
}
