import { periodLabel } from '@/components/public-game-records/format';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { competitionFixtureName } from '@/lib/tournament-round-label';
import { shownElapsedMs, type ClockAnchor } from './scoreboard-clock';
import { SCOREBOARD_LAYOUT, SCOREBOARD_TIMING } from './scoreboard-constants';
import { emptyStateFor, type EmptyKind } from './scoreboard-empty';
import {
  boardFields,
  buildFieldList,
  byTime,
  fieldNow,
  isScoreVisible,
  sideTeamKey,
  todayEntries,
  upcomingEntries,
  type ScoreboardField,
  type ScoreboardKind,
} from './scoreboard-model';
import { pageAt } from './scoreboard-rotation';

// 이 파일의 목록 함수는 모두 `activeEntries`(취소 제외)를 거친 목록을 받는다.

export type LeftMode = 'live' | 'recent' | 'next' | 'last';

export type LeftState =
  | { type: 'match'; mode: LeftMode; entry: PublicScheduleEntry; position: { index: number; count: number } | null }
  | { type: 'empty'; empty: EmptyKind };

export interface LeftInput {
  entries: readonly PublicScheduleEntry[];
  kind: ScoreboardKind;
  nowMs: number;
  todayKst: string;
  endedSeenAtMs: ReadonlyMap<string, number>;
  startedAtMs: number;
  focus: { fixtureId: string; sinceMs: number } | null;
}

/** 이미 시작한 경기(진행 중 포함) 중 예정 시각이 가장 늦은 것. 시각 없는 경기는 앞쪽으로 본다. */
function lastStarted(entries: readonly PublicScheduleEntry[]): PublicScheduleEntry | null {
  return entries.filter((entry) => entry.status !== 'scheduled').sort((a, b) => byTime(b, a))[0] ?? null;
}

/**
 * 왼쪽 판이 무엇을 보여 주는가. 진행 중(구장 순서로 돌려 가며) → 방금 끝난 경기 → 오늘 없음·모두 끝남(빈 상태)
 * → 오늘의 다음 경기 → 마지막으로 시작한 경기. `focus` 가 진행 중 경기를 가리키면 그 경기부터 20초를 다시 센다.
 */
export function leftPanelState(input: LeftInput): LeftState {
  const { entries, kind, nowMs, todayKst, endedSeenAtMs, startedAtMs, focus } = input;
  const ctx = { nowMs, endedSeenAtMs };

  const lives = boardFields(entries, todayKst).flatMap((field) => fieldNow(entries, field, ctx).live);
  if (lives.length > 0) {
    // 20초 박자는 시작 시각부터, `focus` 가 진행 중 경기를 가리키면 그 경기를 첫 칸으로 `sinceMs` 부터 다시 센다
    const focusIndex = focus === null ? -1 : lives.findIndex((entry) => entry.fixtureId === focus.fixtureId);
    const origin = focusIndex >= 0 && focus !== null ? { index: focusIndex, sinceMs: focus.sinceMs } : { index: 0, sinceMs: startedAtMs };
    const shown = (origin.index + pageAt(nowMs - origin.sinceMs, SCOREBOARD_TIMING.cLeftLiveMs, lives.length)) % lives.length;
    return {
      type: 'match',
      mode: 'live',
      entry: lives[shown],
      position: lives.length > 1 ? { index: shown, count: lives.length } : null,
    };
  }

  const recent = buildFieldList(entries)
    .flatMap((field) => fieldNow(entries, field, ctx).recent ?? [])
    .sort((a, b) => (endedSeenAtMs.get(b.fixtureId) ?? 0) - (endedSeenAtMs.get(a.fixtureId) ?? 0) || byTime(b, a))[0];
  if (recent !== undefined) return { type: 'match', mode: 'recent', entry: recent, position: null };

  const empty = emptyStateFor({ kind, mode: 'c', schedule: { bracketPublished: true }, entries, todayKst, nowMs, fieldCount: 0 });
  if (empty !== null) return { type: 'empty', empty };

  const next = upcomingEntries(entries, nowMs, todayKst, 1)[0];
  if (next !== undefined) return { type: 'match', mode: 'next', entry: next, position: null };
  const last = lastStarted(entries);
  return last === null ? { type: 'empty', empty: 'no_fixtures' } : { type: 'match', mode: 'last', entry: last, position: null };
}

/** 구장 한 곳을 한 줄로 줄일 때 보여 줄 경기 — 진행 중 → 방금 끝남 → 오늘 다음 경기 → 마지막으로 시작한 경기. */
function fieldLineEntry(
  todayList: readonly PublicScheduleEntry[],
  field: ScoreboardField,
  ctx: { nowMs: number; endedSeenAtMs: ReadonlyMap<string, number> },
): PublicScheduleEntry | null {
  const now = fieldNow(todayList, field, ctx);
  return now.live[0] ?? now.recent ?? now.next[0] ?? lastStarted(todayList.filter((entry) => entry.fieldId === field.id));
}

/** 왼쪽에 크게 나온 구장을 뺀 오늘의 구장 줄. `otherFieldsMax` 줄까지 그리고 나머지 구장 수를 센다. */
export function otherFieldLines(input: {
  entries: readonly PublicScheduleEntry[];
  leftFieldId: string | null;
  nowMs: number;
  todayKst: string;
  endedSeenAtMs: ReadonlyMap<string, number>;
}): { lines: PublicScheduleEntry[]; more: number } {
  const { entries, leftFieldId, nowMs, todayKst, endedSeenAtMs } = input;
  const todayList = todayEntries(entries, todayKst);
  const ctx = { nowMs, endedSeenAtMs };
  const subjects = boardFields(entries, todayKst)
    .filter((field) => field.id !== leftFieldId)
    .flatMap((field) => fieldLineEntry(todayList, field, ctx) ?? []);
  const lines = subjects.slice(0, SCOREBOARD_LAYOUT.otherFieldsMax);
  return { lines, more: subjects.length - lines.length };
}

/** 지금 이 순서로 점수를 그려도 되는 경기의 점수. 비공개 정책이면 `null`. */
export function visibleScore(entry: PublicScheduleEntry): { home: number; away: number } | null {
  return isScoreVisible(entry) && entry.score !== null ? { home: entry.score.home, away: entry.score.away } : null;
}

/** 경기 이름 — 운영자가 정한 제목이 있으면 그것, 없으면 대회·리그 공용 이름 규칙 그대로. */
export function entryName(entry: PublicScheduleEntry): string {
  return competitionFixtureName({
    displayTitle: entry.displayTitle,
    groupName: entry.groupName,
    round: entry.round,
    legNumber: entry.legNumber,
  });
}

/** 지금 구간의 「후반 15분 중 12분」과 막대 비율(0~1). 구간 길이를 모르면 `null`. */
export function periodProgress(
  entry: PublicScheduleEntry,
  anchor: ClockAnchor,
  nowMs: number,
  frozenAtMs: number | null,
): { label: string; ratio: number } | null {
  const total = entry.periodMinutes?.[anchor.periodNumber - 1];
  if (total === undefined || total <= 0) return null;
  const elapsedMs = shownElapsedMs(anchor, nowMs, frozenAtMs);
  return {
    label: `${periodLabel(anchor.periodNumber, entry.periodCount)} ${total}분 중 ${Math.floor(elapsedMs / 60_000)}분`,
    ratio: Math.min(1, elapsedMs / (total * 60_000)),
  };
}

/** 지금 경기 중인 팀의 순위 행 맞춤 키 모음 — 행과 경기의 팀은 `teamId ?? registrationId` 로 맞춘다. */
export function liveTeamKeysOf(entries: readonly PublicScheduleEntry[]): Set<string> {
  return new Set(
    entries
      .filter((entry) => entry.status === 'live')
      .flatMap((entry) => [entry.home, entry.away])
      .flatMap((side) => (side === null ? [] : [sideTeamKey(side)])),
  );
}
