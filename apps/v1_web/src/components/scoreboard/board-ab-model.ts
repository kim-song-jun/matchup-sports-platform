import { formatGoalMinute, periodPrefix } from '@/components/public-game-records/format';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { formatKstTime } from '@/lib/date-utils';
import {
  byTime,
  fieldNow,
  isScoreVisible,
  kstDateOf,
  type ScoreboardField,
} from './scoreboard-model';

// 이 파일의 목록 함수는 모두 `activeEntries`(취소 제외)를 거친 목록을 받는다.

export type FieldHeadlineMode = 'live' | 'recent' | 'next' | 'last';

export interface FieldView {
  mode: FieldHeadlineMode;
  /** 크게 보이는 경기 */
  entry: PublicScheduleEntry;
  /** 「다음 경기」 줄에 쓸 이 구장의 예정 경기 — 크게 보이는 경기는 뺀다 */
  upcoming: PublicScheduleEntry[];
}

/**
 * 한 구장이 지금 무엇을 보여 주는가. 진행 중(이른 예정 시각) → 방금 끝난 경기 → 다음 경기 → 오늘 마지막으로 끝난 경기.
 * 지난 날 경기는 마지막 경기로 내세우지 않는다 — 보일 것이 없으면 `null`.
 */
export function fieldView(
  entries: readonly PublicScheduleEntry[],
  field: ScoreboardField,
  ctx: { nowMs: number; endedSeenAtMs: ReadonlyMap<string, number>; todayKst: string },
): FieldView | null {
  const now = fieldNow(entries, field, ctx);
  if (now.live.length > 0) return { mode: 'live', entry: now.live[0], upcoming: now.next };
  if (now.recent !== null) return { mode: 'recent', entry: now.recent, upcoming: now.next };
  if (now.next.length > 0) return { mode: 'next', entry: now.next[0], upcoming: now.next.slice(1) };
  const last = entries
    .filter((entry) => entry.fieldId === field.id && entry.status === 'ended' && kstDateOf(entry) === ctx.todayKst)
    .sort((a, b) => byTime(b, a))[0];
  return last === undefined ? null : { mode: 'last', entry: last, upcoming: [] };
}

/** 「14:30」. 예정 시각이 없으면 「시간 미정」. */
export function scheduledTimeLabel(entry: PublicScheduleEntry): string {
  return entry.scheduledAt === null ? '시간 미정' : formatKstTime(entry.scheduledAt);
}

export interface ScorerLine {
  key: string;
  /** 「10번 김민수」. 공개 동의가 없어 둘 다 가려졌으면 `null` — 이름 대신 문구를 만들지 않는다 */
  who: string | null;
  /** 「12′」, 둘째 구간부터는 「후반 3′」·「연장 전반 2′」. 기록 시각이 없으면 빈 문자열 */
  minute: string;
  ownGoal: boolean;
}

const NULL_LAST = Number.MAX_SAFE_INTEGER;

/** 한 팀의 득점자 줄(경기 시각순). 점수를 공개하지 않는 경기는 득점자로 점수를 거꾸로 알려 주지 않도록 비운다. */
export function scorerLines(entry: PublicScheduleEntry, side: 'home' | 'away'): ScorerLine[] {
  if (!isScoreVisible(entry)) return [];
  return entry.scorers
    .filter((scorer) => scorer.side === side)
    .sort((a, b) => (a.period ?? NULL_LAST) - (b.period ?? NULL_LAST) || (a.clockMs ?? NULL_LAST) - (b.clockMs ?? NULL_LAST))
    .map((scorer, index) => {
      const number = scorer.jerseyNumber === null ? null : `${scorer.jerseyNumber}번`;
      const who = [number, scorer.participantName].filter((part) => part !== null).join(' ');
      const minute = formatGoalMinute(scorer.clockMs);
      const named = minute !== '' && scorer.period !== null && scorer.period >= 2;
      return {
        key: `${index}-${scorer.period}-${scorer.clockMs}`,
        who: who === '' ? null : who,
        minute: named && scorer.period !== null ? `${periodPrefix(scorer.period, entry.periodCount, entry.decider?.extraMinutes.length === 1)}${minute}` : minute,
        ownGoal: scorer.ownGoal === true,
      };
    });
}

/** 끝나는 것을 본 경기를 본 시각이 늦은 순으로 `limit` 개. TV 를 켜기 전에 끝난 경기는 넣지 않는다. */
export function recentEnded(
  entries: readonly PublicScheduleEntry[],
  endedSeenAtMs: ReadonlyMap<string, number>,
  limit: number,
): PublicScheduleEntry[] {
  return entries
    .flatMap((entry) => {
      const seenAtMs = entry.status === 'ended' ? endedSeenAtMs.get(entry.fixtureId) : undefined;
      return seenAtMs === undefined ? [] : [{ entry, seenAtMs }];
    })
    .sort((a, b) => b.seenAtMs - a.seenAtMs || byTime(b.entry, a.entry))
    .slice(0, limit)
    .map(({ entry }) => entry);
}
