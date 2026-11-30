import { formatKstTime } from '@/lib/date-utils';
import { visibleScore } from './board-c-model';
import { MatchStatusChip } from './match-status-chip';
import { ScoreDigits } from './score-digits';
import { fieldOf, sideName, type RightPanelPage } from './scoreboard-model';
import styles from './scoreboard.module.css';

type MatchdayPage = Extract<RightPanelPage, { kind: 'matchday' }>;

/**
 * 리그의 그날 경기(또는 지난 경기일 결과) — 시각순 한 줄씩: 시각 · 구장 · 두 팀 · 점수 · 상태 칩.
 * 경기가 모두 같은 구장이면 줄마다 같은 이름을 되풀이하지 않고 구장 칸을 뺀다(머리 줄 장소 알약이 알린다).
 */
export function MatchdayPanel({ page }: { page: MatchdayPage }) {
  const showField = new Set(page.entries.map((entry) => fieldOf(entry).name)).size > 1;
  return (
    <ol className={styles.cDay} data-field-col={showField}>
      {page.entries.map((entry) => {
        const score = visibleScore(entry);
        return (
          <li key={entry.fixtureId} className={styles.cDayRow} data-sb-matchday-row data-fixture-id={entry.fixtureId}>
            <span className={styles.cDayTime}>{entry.scheduledAt === null ? '시간 미정' : formatKstTime(entry.scheduledAt)}</span>
            {showField ? <span className={styles.cDayField}>{fieldOf(entry).name}</span> : null}
            <span className={styles.cDayTeams}>
              <span className={styles.cDayName} data-side="home">
                {sideName(entry, 'home')}
              </span>
              {score === null ? (
                <span className={styles.cDayVs}>vs</span>
              ) : (
                <span className={styles.cDayScore}>
                  <ScoreDigits home={score.home} away={score.away} />
                </span>
              )}
              <span className={styles.cDayName} data-side="away">
                {sideName(entry, 'away')}
              </span>
            </span>
            <span className={styles.cDayChip}>
              <MatchStatusChip entry={entry} clock={null} />
            </span>
          </li>
        );
      })}
    </ol>
  );
}
