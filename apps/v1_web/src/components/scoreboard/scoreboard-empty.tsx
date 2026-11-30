import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { formatKstTime, formatTournamentDateMedium } from '@/lib/date-utils';
import type { ScoreboardMode } from '@/lib/scoreboard-route';
import { hasPendingWork, nextMatch, todayEntries, type ScoreboardKind } from './scoreboard-model';
import styles from './scoreboard.module.css';

export type EmptyKind =
  | 'private'
  | 'unpublished'
  | 'no_fixtures'
  | 'no_today'
  | 'all_done'
  | 'no_field'
  | 'loading';

/**
 * 판 대신 보여 줄 빈 상태. `entries` 는 취소된 경기를 뺀 목록이다.
 * `private`(404)은 응답 상태로 정해져 여기서 나오지 않는다.
 */
export function emptyStateFor(input: {
  kind: ScoreboardKind;
  mode: ScoreboardMode;
  schedule: { bracketPublished: boolean } | null;
  entries: readonly PublicScheduleEntry[];
  todayKst: string;
  nowMs: number;
  fieldCount: number;
}): EmptyKind | null {
  const { kind, mode, schedule, entries, todayKst, nowMs, fieldCount } = input;
  if (schedule === null) return 'loading';
  // 리그 응답은 늘 bracketPublished: true 라 대진 공개 문구는 대회에서만 의미가 있다
  if (kind === 'tournament' && !schedule.bracketPublished) return 'unpublished';
  if (entries.length === 0) return 'no_fixtures';
  if (mode === 'a' && fieldCount === 0) return 'no_field';

  const hasNext = nextMatch(entries, nowMs) !== null;
  if (todayEntries(entries, todayKst).length === 0) {
    if (hasNext) return 'no_today';
    return hasPendingWork(entries, todayKst) ? null : 'all_done';
  }
  // 다음 경기가 없어도 진행 중·오늘 예정(지연 시작)·결과 확정 대기 경기가 남았으면 끝난 것이 아니다
  return !hasNext && !hasPendingWork(entries, todayKst) ? 'all_done' : null;
}

/** C 진행판은 오늘 경기 없음·모두 끝남을 왼쪽 판에만 그리고 오른쪽 판은 계속 돈다(R9). 그 밖은 무대 가운데. */
export function emptyPlacement(kind: EmptyKind, mode: ScoreboardMode): 'stage' | 'left' {
  return mode === 'c' && (kind === 'no_today' || kind === 'all_done') ? 'left' : 'stage';
}

const COPY: Record<EmptyKind, { title: string; description: string | null }> = {
  private: { title: '공개된 대회·리그만 볼 수 있어요', description: null },
  unpublished: { title: '대진이 공개되면 여기에 경기가 나와요', description: null },
  no_fixtures: { title: '경기 일정이 정해지면 여기에 나와요', description: null },
  no_today: { title: '오늘은 경기가 없어요', description: null },
  all_done: { title: '모든 경기가 끝났어요', description: null },
  no_field: { title: '구장이 정해진 경기가 없어요', description: '주소에서 mode=c 로 열어 주세요' },
  loading: { title: '불러오는 중', description: null },
};

/** 「다음 경기 12월 6일 (토) 10:00」, 리그는 「다음 경기 4주차 · 12월 6일 (토) 10:00」. */
function nextMatchLine(next: PublicScheduleEntry | null, kind: ScoreboardKind): string | null {
  if (next === null || next.scheduledAt === null) return null;
  const date = formatTournamentDateMedium(next.scheduledAt);
  if (date === null) return null;
  const when = `${date} ${formatKstTime(next.scheduledAt)}`;
  return kind === 'league' ? `다음 경기 ${next.round} · ${when}` : `다음 경기 ${when}`;
}

export function ScoreboardEmpty({
  kind,
  next = null,
  scoreboardKind,
  placement = 'stage',
}: {
  kind: EmptyKind;
  next?: PublicScheduleEntry | null;
  scoreboardKind: ScoreboardKind;
  placement?: 'stage' | 'left';
}) {
  const copy = COPY[kind];
  const description = kind === 'no_today' ? nextMatchLine(next, scoreboardKind) : copy.description;
  return (
    <div className={styles.empty} data-sb-empty={kind} data-placement={placement}>
      <h2 className={styles.emptyTitle}>{copy.title}</h2>
      {description === null ? null : <p className={styles.emptyDescription}>{description}</p>}
    </div>
  );
}
