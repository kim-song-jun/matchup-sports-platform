import { GameContractError } from './game-contract';

/**
 * Live-operations substitution — pure derivation + validation, no Prisma.
 *
 * Contract this module enforces (see the live-substitution task's design
 * note): a SUBSTITUTION event carries the INCOMING participant as
 * `participantId` (the established "this event's subject" column every
 * other event type already uses) and the OUTGOING participant as
 * `payload.outParticipantId` — a plain string, not `assistParticipantId`,
 * because that column is contractually GOAL-only elsewhere
 * (`game-invariants.ts#validateEventShape`, `games.service.ts
 * #assertEventReferences`'s ASSIST_INVALID checks). Reusing it here would
 * either have to loosen that GOAL-only guarantee or silently overload its
 * meaning — a dedicated payload field keeps both events' contracts single-
 * purpose.
 *
 * "On the pitch right now" is never stored as a column — it is folded from
 * `V1GameParticipant.started` (who began the match) plus every NON-reversed
 * SUBSTITUTION event so far, applied in `sequence` order (chronological).
 * Order matters: rolling substitutions can send the same player back on
 * later, so folding out of order can produce the exact opposite of the real
 * final state (see this file's spec for a concrete example).
 */

export interface SubstitutionParticipant {
  readonly id: string;
  readonly sideId: string;
  readonly started: boolean;
  /** 같은 명단 리비전의 행끼리 후보가 있는지 보기 위한 값. */
  readonly lineupId?: string;
  /** Last-known pitch placement — carried forward onto the incoming
   * participant's row by the caller when a substitution is accepted (see
   * `validateSubstitution`'s return value). Not itself derived; a plain
   * snapshot column exactly like `saveLineup` already writes for every
   * participant regardless of on/off-pitch status. */
  readonly position: string | null;
  readonly positionX: number | null;
  readonly positionY: number | null;
}

/** The subset of a stored `V1GameEvent` row this module needs. `sequence` is
 * required so the fold can be ordered correctly regardless of what order the
 * caller's query happened to return rows in. */
export interface SubstitutionPriorEvent {
  readonly id: string;
  readonly sequence: number;
  readonly type: string;
  readonly sideId: string | null;
  readonly participantId: string | null;
  readonly reversesEventId: string | null;
  readonly payload: Record<string, unknown>;
  readonly period?: number;
  readonly clockMs?: number;
}

function outParticipantIdOf(event: SubstitutionPriorEvent): string | null {
  const value = event.payload.outParticipantId;
  return typeof value === 'string' ? value : null;
}

/** Every participant who started the match, minus everyone folded off by an
 * active (non-reversed) SUBSTITUTION, plus everyone folded on. Reversing a
 * SUBSTITUTION (via `GamesService.reverseEvent`, which never touches
 * `started`) is enough on its own to put both players back where they were —
 * this function needs no special-case for that, since a reversed event is
 * simply skipped in the fold. */
export function deriveOnPitchParticipantIds(
  participants: readonly SubstitutionParticipant[],
  priorEvents: readonly SubstitutionPriorEvent[],
): ReadonlySet<string> {
  const reversedIds = new Set(
    priorEvents
      .map((event) => event.reversesEventId)
      .filter((id): id is string => id !== null),
  );
  const onPitch = new Set(participants.filter((p) => p.started).map((p) => p.id));
  const ordered = [...priorEvents].sort((left, right) => left.sequence - right.sequence);
  for (const event of ordered) {
    if (event.type !== 'SUBSTITUTION' || reversedIds.has(event.id)) continue;
    const outParticipantId = outParticipantIdOf(event);
    if (event.participantId === null || outParticipantId === null) continue; // malformed row defensively ignored — cannot happen for events that passed validateSubstitution at append time
    onPitch.delete(outParticipantId);
    onPitch.add(event.participantId);
  }
  return onPitch;
}

/**
 * Everyone who was on the pitch at *any* point — the starters plus every
 * player an active SUBSTITUTION ever brought on. This is deliberately NOT
 * `deriveOnPitchParticipantIds`: that one answers "who is out there right
 * now" and therefore *removes* a substituted-off player, while an appearance
 * is permanent — a starter who came off in the 30th minute still played the
 * match.
 *
 * The distinction is the whole point of the appearance gate: being named on
 * a lineup (`V1GameParticipant`) is an entry, not an appearance. A bench
 * player who never came on has no `started` flag and is never the INCOMING
 * side of a SUBSTITUTION, so they are correctly absent from this set and
 * must not be counted as having played the match.
 *
 * A reversed SUBSTITUTION is skipped for the same reason it is skipped in
 * the on-pitch fold — `reverseEvent` is how a mis-entered substitution is
 * undone, so the player it named never actually came on.
 */
export function deriveAppearedParticipantIds(
  participants: readonly Pick<SubstitutionParticipant, 'id' | 'started'>[],
  // Narrower than the on-pitch fold's input on purpose: no `sequence` (set
  // union needs no ordering) and no `payload` (the OUTGOING player is
  // irrelevant — going off does not un-play a match). Keeping the parameter
  // to exactly what is read lets callers pass raw `V1GameEvent` rows, whose
  // `payload` is a `Prisma.JsonValue` and so is not assignable to
  // `SubstitutionPriorEvent['payload']`.
  priorEvents: readonly Pick<
    SubstitutionPriorEvent,
    'id' | 'type' | 'participantId' | 'reversesEventId'
  >[],
): ReadonlySet<string> {
  const reversedIds = new Set(
    priorEvents
      .map((event) => event.reversesEventId)
      .filter((id): id is string => id !== null),
  );
  const appeared = new Set(participants.filter((p) => p.started).map((p) => p.id));
  for (const event of priorEvents) {
    if (event.type !== 'SUBSTITUTION' || reversedIds.has(event.id)) continue;
    // Unlike the on-pitch fold this needs no `sequence` ordering: set union is
    // commutative, and nothing is ever removed.
    if (event.participantId === null) continue; // malformed row defensively ignored — cannot happen for events that passed validateSubstitution at append time
    appeared.add(event.participantId);
  }
  return appeared;
}

/** Active (non-reversed) SUBSTITUTION count for one side — what
 * `substitutions: 'limited'` caps against. */
export function countActiveSubstitutions(
  sideId: string,
  priorEvents: readonly SubstitutionPriorEvent[],
): number {
  const reversedIds = new Set(
    priorEvents
      .map((event) => event.reversesEventId)
      .filter((id): id is string => id !== null),
  );
  return priorEvents.filter(
    (event) => event.type === 'SUBSTITUTION' && event.sideId === sideId && !reversedIds.has(event.id),
  ).length;
}

/** 쓴 교체 기회 — 같은 시점(피리어드·시각)에 함께 바꾼 선수들은 1번이다. */
export function substitutionWindowKeys(
  sideId: string,
  priorEvents: readonly SubstitutionPriorEvent[],
  halftimeFree: boolean,
): ReadonlySet<string> {
  const reversedIds = new Set(priorEvents.map((event) => event.reversesEventId));
  return new Set(
    priorEvents
      .filter((event) => event.type === 'SUBSTITUTION' && event.sideId === sideId && !reversedIds.has(event.id))
      .filter((event) => !(halftimeFree && event.payload.duringBreak === true))
      .map((event) => `${event.period}:${event.clockMs}`),
  );
}

/** Everyone named by an active SUBSTITUTION, going off or coming on. There is no
 * starter/bench split (roster = appearances), so "who may come on" is "who has
 * not been used in a substitution yet" — not "who is off the pitch". */
function substitutedParticipantIds(priorEvents: readonly SubstitutionPriorEvent[]): ReadonlySet<string> {
  const reversedIds = new Set(priorEvents.map((event) => event.reversesEventId));
  const used = new Set<string>();
  for (const event of priorEvents) {
    if (event.type !== 'SUBSTITUTION' || reversedIds.has(event.id)) continue;
    const outParticipantId = outParticipantIdOf(event);
    if (outParticipantId !== null) used.add(outParticipantId);
    if (event.participantId !== null) used.add(event.participantId);
  }
  return used;
}

function isSentOff(participantId: string, priorEvents: readonly SubstitutionPriorEvent[]): boolean {
  const reversedIds = new Set(priorEvents.map((event) => event.reversesEventId));
  return priorEvents.some(
    (event) =>
      event.type === 'CARD' &&
      event.participantId === participantId &&
      event.payload.card === 'RED' &&
      !reversedIds.has(event.id),
  );
}

export interface ValidateSubstitutionInput {
  readonly sideId: string;
  readonly inParticipantId: string;
  readonly outParticipantId: string;
  readonly participants: readonly SubstitutionParticipant[];
  readonly priorEvents: readonly SubstitutionPriorEvent[];
  readonly substitutionMode: 'limited' | 'rolling';
  /** `null` = no configured cap. Irrelevant when `substitutionMode` is
   * `'rolling'` — Task 166 이후 롤링은 교체 기록 자체를 거부하므로 이 값이 읽히는
   * 지점에 도달하지 않는다. */
  readonly maxSubstitutions: number | null;
  /** 선발·후보를 나누는 경기(축구)의 한 팀 선발 상한. 나누지 않는 경기는 `null`. */
  readonly starterLimit?: number | null;
  /** 팀당 교체 기회(같은 시점에 함께 바꾸면 1번). `null` 이면 제한이 없다. */
  readonly maxSubstitutionWindows?: number | null;
  /** 참이면 하프타임에 한 교체는 기회로 세지 않는다. */
  readonly halftimeSubstitutionFree?: boolean;
  /** 이번에 적는 교체의 시각 — 기회를 셀 때만 쓴다. */
  readonly at?: { readonly period: number; readonly clockMs: number; readonly duringBreak: boolean };
}

/** Throws `GameContractError` on the first violated invariant; returns the
 * OUTGOING participant's last-known pitch placement so the caller can carry
 * it onto the incoming participant's row (`V1GameParticipant.position*`
 * columns are a placement snapshot, not a derived value — unlike on-pitch
 * membership itself, copying them forward is a plain write). */
export function validateSubstitution(input: ValidateSubstitutionInput): {
  readonly position: string | null;
  readonly positionX: number | null;
  readonly positionY: number | null;
} {
  // Task 166 BE-3: **롤링 교체 종목은 교체를 기록하지 않는다**(정본 §3 — 롤링 종목은
  // 교체 기록이 없다). 롤링에서는 선수가 경기 내내 자유롭게 드나들어 "교체 이벤트" 라는
  // 개념 자체가 성립하지 않는다 — 그런데도 기록을 받으면 그 경기의 출전 시간·on-pitch
  // 파생이 실제와 무관한 값이 된다.
  //
  // **다른 모든 검사보다 먼저** 던진다: 롤링 경기에서는 뒤따르는 검사들(같은 팀인지,
  // 피치 위에 있는지)이 물어보는 질문 자체가 의미가 없다. 그 검사들이 먼저 걸리면
  // 운영자가 "선수를 잘못 골랐다" 로 읽고 다른 조합을 계속 시도하게 된다.
  //
  // 이미 기록된 SUBSTITUTION 이벤트는 그대로 읽힌다(`deriveOnPitchParticipantIds`) —
  // 이 가드는 **새 기록만** 막는다.
  if (input.substitutionMode === 'rolling') {
    throw new GameContractError(
      'SUBSTITUTION_NOT_TRACKED',
      '이 종목은 자유(롤링) 교체라 교체를 따로 기록하지 않아요',
    );
  }
  if (input.inParticipantId === input.outParticipantId) {
    throw new GameContractError(
      'SUBSTITUTION_INVALID',
      '나가는 선수와 들어오는 선수가 같을 수 없어요',
    );
  }
  const inParticipant = input.participants.find((p) => p.id === input.inParticipantId);
  const outParticipant = input.participants.find((p) => p.id === input.outParticipantId);
  if (inParticipant === undefined || outParticipant === undefined) {
    throw new GameContractError(
      'PARTICIPANT_SIDE_MISMATCH',
      '교체할 선수 정보를 찾을 수 없어요',
    );
  }
  if (inParticipant.sideId !== input.sideId || outParticipant.sideId !== input.sideId) {
    throw new GameContractError(
      'PARTICIPANT_SIDE_MISMATCH',
      '교체할 두 선수는 같은 팀 소속이어야 해요',
    );
  }
  const onPitch = deriveOnPitchParticipantIds(input.participants, input.priorEvents);
  if (!onPitch.has(input.outParticipantId)) {
    throw new GameContractError(
      'SUBSTITUTION_OUT_NOT_ON_PITCH',
      '나가는 선수가 지금 피치 위에 없어요',
    );
  }
  // 퇴장한 선수의 자리는 채울 수 없다 — 그 팀은 한 명 적게 뛴다. 퇴장 기록을 되돌리면 다시 교체할 수 있다.
  if (isSentOff(input.outParticipantId, input.priorEvents)) {
    throw new GameContractError('SUBSTITUTION_INVALID', '퇴장한 선수는 교체할 수 없어요');
  }
  if (substitutedParticipantIds(input.priorEvents).has(input.inParticipantId)) {
    throw new GameContractError(
      'SUBSTITUTION_IN_ALREADY_ON_PITCH',
      '이미 교체에 쓴 선수는 다시 들어올 수 없어요',
    );
  }
  // 지금 뛰는 선수는 다시 들어올 수 없다. 선발·후보를 나누는 경기(축구)는 언제나 검사한다 — 후보가 없는데 받으면
  // 나간 선수만 빠져 한 명이 줄어든다. 나누지 않는 경기는 명단 전원이 피치 위로 파생되므로 후보가 있을 때만 본다.
  const starterLimit = input.starterLimit ?? null;
  const roster = input.participants.filter(
    (p) => p.sideId === input.sideId && p.lineupId === inParticipant.lineupId,
  );
  const hasBench = roster.some((p) => !p.started);
  if ((starterLimit !== null || hasBench) && onPitch.has(input.inParticipantId)) {
    if (starterLimit !== null && !hasBench && roster.length > starterLimit) {
      throw new GameContractError('SUBSTITUTION_STARTERS_REQUIRED', '선발을 먼저 정해야 교체할 수 있어요');
    }
    throw new GameContractError('SUBSTITUTION_IN_ALREADY_ON_PITCH', '이미 뛰고 있는 선수예요');
  }
  if (isSentOff(input.inParticipantId, input.priorEvents)) {
    throw new GameContractError('SUBSTITUTION_INVALID', '퇴장한 선수는 들어올 수 없어요');
  }
  if (input.substitutionMode === 'limited' && input.maxSubstitutions !== null) {
    const used = countActiveSubstitutions(input.sideId, input.priorEvents);
    if (used >= input.maxSubstitutions) {
      throw new GameContractError(
        'SUBSTITUTION_LIMIT_REACHED',
        `이 대회는 팀당 교체 선수를 ${input.maxSubstitutions}명까지만 허용해요`,
        { maxSubstitutions: input.maxSubstitutions, used },
      );
    }
  }
  const windowLimit = input.maxSubstitutionWindows ?? null;
  const halftimeFree = input.halftimeSubstitutionFree ?? false;
  if (input.substitutionMode === 'limited' && windowLimit !== null && input.at !== undefined && !(halftimeFree && input.at.duringBreak)) {
    const used = substitutionWindowKeys(input.sideId, input.priorEvents, halftimeFree);
    if (!used.has(`${input.at.period}:${input.at.clockMs}`) && used.size >= windowLimit) {
      throw new GameContractError(
        'SUBSTITUTION_WINDOW_LIMIT_REACHED',
        `이 대회는 팀당 교체 기회가 ${windowLimit}번이에요`,
        { maxSubstitutionWindows: windowLimit, used: used.size },
      );
    }
  }
  return {
    position: outParticipant.position,
    positionX: outParticipant.positionX,
    positionY: outParticipant.positionY,
  };
}
