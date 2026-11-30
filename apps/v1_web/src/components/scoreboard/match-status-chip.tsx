import { fixtureStatusLabel, resultStateLabel } from '@/components/public-game-records/format';
import type { PublicPeriodBreak, PublicScheduleEntry } from '@/components/public-game-records/types';
import { formatKstTime } from '@/lib/date-utils';
import { outcomeLabel } from './scoreboard-model';
import { useFixtureMotion } from './scoreboard-motion';
import styles from './scoreboard.module.css';

type Tone = 'live' | 'warn' | 'upcoming' | 'done';

const PERIOD_BREAK_LABEL: Record<PublicPeriodBreak, string> = {
  halftime: '하프타임',
  regulation_ended: '정규 시간 종료',
};

function chipOf(entry: PublicScheduleEntry): { tone: Tone; label: string } {
  switch (entry.status) {
    case 'live':
      if (entry.clock === null && entry.periodBreak !== null) {
        return { tone: 'warn', label: PERIOD_BREAK_LABEL[entry.periodBreak] };
      }
      return entry.clock?.isPaused === true ? { tone: 'warn', label: '일시 중지' } : { tone: 'live', label: '경기 중' };
    case 'scheduled':
      return {
        tone: 'upcoming',
        label: entry.scheduledAt === null ? '시간 미정' : `${formatKstTime(entry.scheduledAt)} 시작`,
      };
    case 'ended':
      if (entry.resultState === 'pending') return { tone: 'done', label: '결과 확인 중' };
      return { tone: 'done', label: entry.resultState === 'void' ? resultStateLabel('void') : '경기 끝' };
    default:
      return { tone: 'done', label: fixtureStatusLabel(entry.status) };
  }
}

/** 상태는 색만으로 구분하지 않는다 — 글자가 늘 붙고 진행 중에는 점이 더해진다. 상태가 바뀐 직후에는 칩이 새로 나타나는 표시(`data-swap`)를 단다. */
export function MatchStatusChip({ entry, clock }: { entry: PublicScheduleEntry; clock: string | null }) {
  const { tone, label } = chipOf(entry);
  const reason = entry.status === 'ended' ? outcomeLabel(entry) : null;
  const { swap } = useFixtureMotion(entry.fixtureId);
  return (
    <span className={styles.chipGroup}>
      <span key={swap ?? 'still'} className={styles.chip} data-sb-chip data-tone={tone} data-swap={swap === null ? undefined : 'on'}>
        {tone === 'live' ? <span className={styles.chipDot} aria-hidden="true" /> : null}
        {label}
      </span>
      {clock === null ? null : <span className={styles.chipClock}>{clock}</span>}
      {reason === null ? null : <span className={styles.chipReason}>{reason}</span>}
    </span>
  );
}
