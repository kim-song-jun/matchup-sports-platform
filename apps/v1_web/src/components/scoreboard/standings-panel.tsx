import type { CSSProperties } from 'react';
import { SCOREBOARD_TIMING } from './scoreboard-constants';
import { standingTeamKey, standingsDensity, teamNameWidthEm, type RightPanelPage } from './scoreboard-model';
import styles from './scoreboard.module.css';

type StandingsPage = Extract<RightPanelPage, { kind: 'standings' }>;

const MINUS = '−';

function goalDifference(goalsFor: number, goalsAgainst: number): string {
  const diff = goalsFor - goalsAgainst;
  if (diff === 0) return '0';
  return diff > 0 ? `+${diff}` : `${MINUS}${-diff}`;
}

const UNKNOWN_TEAM = '미정';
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
  const liveRows = page.rows.filter((row) => liveTeamKeys.has(standingTeamKey(row))).length;
  // 이름 칸은 이 쪽에서 가장 긴 이름이 한 줄에 들도록 글자를 줄인다(css `.cTeamCellName`) — 쪽 안의 이름이 모두 같은 크기가 된다
  const nameEm = Math.max(1, ...page.rows.map((row) => teamNameWidthEm(row.teamName ?? UNKNOWN_TEAM)));
  const note = [
    liveRows > 0 ? '진행 중인 경기는 결과가 확정되면 순위에 들어가요' : null,
    rotating ? `${SCOREBOARD_TIMING.cRightPageMs / 1000}초마다 다음 화면` : null,
  ]
    .filter((part) => part !== null)
    .join(' · ');

  return (
    <>
      <div className={styles.cTableWrap}>
        <table
          className={styles.cTable}
          data-density={standingsDensity(page.rows.length, liveRows)}
          style={{ '--sb-name-em': nameEm } as CSSProperties}
        >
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
                    <span className={styles.cTeamCellName}>{row.teamName ?? UNKNOWN_TEAM}</span>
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
