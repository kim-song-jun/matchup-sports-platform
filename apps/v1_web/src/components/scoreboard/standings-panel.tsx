import { SCOREBOARD_LAYOUT, SCOREBOARD_TIMING } from './scoreboard-constants';
import { standingTeamKey, type RightPanelPage } from './scoreboard-model';
import styles from './scoreboard.module.css';

type StandingsPage = Extract<RightPanelPage, { kind: 'standings' }>;

const MINUS = '−';

function goalDifference(goalsFor: number, goalsAgainst: number): string {
  const diff = goalsFor - goalsAgainst;
  if (diff === 0) return '0';
  return diff > 0 ? `+${diff}` : `${MINUS}${-diff}`;
}

function density(rows: number): 'roomy' | 'normal' | 'dense' {
  if (rows <= SCOREBOARD_LAYOUT.standingsRoomyRows) return 'roomy';
  return rows <= SCOREBOARD_LAYOUT.standingsNormalRows ? 'normal' : 'dense';
}

const COLUMNS = ['순위', '팀', '경기', '승', '무', '패', '득실', '승점'];

export function StandingsPanel({
  page,
  liveTeamKeys,
  rotating,
}: {
  page: StandingsPage;
  liveTeamKeys: ReadonlySet<string>;
  /** 오른쪽 판이 쪽을 넘기는 중인가 — 안내 문구에 넘김 주기를 붙인다 */
  rotating: boolean;
}) {
  const hasLive = page.rows.some((row) => liveTeamKeys.has(standingTeamKey(row)));
  const note = [
    hasLive ? '진행 중인 경기는 결과가 확정되면 순위에 들어가요' : null,
    rotating ? `${SCOREBOARD_TIMING.cRightPageMs / 1000}초마다 다음 화면` : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');

  return (
    <>
      <div className={styles.cTableWrap}>
        <table className={styles.cTable} data-density={density(page.rows.length)}>
          <thead>
            <tr>
              {COLUMNS.map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.rows.map((row, index) => (
              <tr key={standingTeamKey(row)} data-cut={page.cutAfter === index + 1 ? 'true' : undefined}>
                <td>{row.sharedRank ?? row.position}</td>
                <td>
                  <span className={styles.cTeamCell}>
                    <span className={styles.cTeamCellName}>{row.teamName ?? '미정'}</span>
                    {liveTeamKeys.has(standingTeamKey(row)) ? (
                      <span className={`${styles.chip} ${styles.cRowChip}`} data-sb-chip data-tone="live">
                        <span className={styles.chipDot} aria-hidden="true" />
                        경기 중
                      </span>
                    ) : null}
                  </span>
                </td>
                <td>{row.wins + row.draws + row.losses}</td>
                <td>{row.wins}</td>
                <td>{row.draws}</td>
                <td>{row.losses}</td>
                <td>{goalDifference(row.goalsFor, row.goalsAgainst)}</td>
                <td>{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note === '' ? null : <p className={styles.cNote}>{note}</p>}
    </>
  );
}
