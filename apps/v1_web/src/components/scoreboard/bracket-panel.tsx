import { SCOREBOARD_LAYOUT } from './scoreboard-constants';
import type { BracketMatch, RightPanelPage } from './scoreboard-model';
import styles from './scoreboard.module.css';

type BracketPage = Extract<RightPanelPage, { kind: 'bracket' }>;

function BracketCard({ match }: { match: BracketMatch }) {
  const side = (which: 'home' | 'away') => (
    <div className={styles.cCardSide} data-side={which} data-winner={match.winner === which ? 'true' : undefined}>
      <span className={styles.cCardName}>{match[which]}</span>
      {match.score === null ? null : (
        <span className={styles.cCardScore} data-sb-card-score>
          {match.score[which]}
        </span>
      )}
    </div>
  );
  return (
    <li className={styles.cCard} data-fixture-id={match.fixtureId} data-state={match.state}>
      {side('home')}
      {side('away')}
      {match.penalties === null ? null : (
        <span className={styles.cCardPenalty}>{`(${match.penalties.home} : ${match.penalties.away})`}</span>
      )}
      {match.state === 'live' ? (
        <span className={`${styles.chip} ${styles.cRowChip}`} data-sb-chip data-tone="live">
          <span className={styles.chipDot} aria-hidden="true" />
          진행 중
        </span>
      ) : null}
    </li>
  );
}

/** 결선 조 하나가 한 칸 — 칸 안은 경기 번호 순 두 줄 카드. 승자는 굵게. */
export function BracketPanel({ page }: { page: BracketPage }) {
  const roomy = page.columns.every((column) => column.matches.length <= SCOREBOARD_LAYOUT.bracketRoomyMatches);
  return (
    <div className={styles.cBracket} data-cols={page.columns.length} data-density={roomy ? 'roomy' : 'dense'}>
      {page.columns.map((column) => (
        <section key={column.groupId} className={styles.cBracketCol}>
          <h3 className={styles.cBracketTitle}>{column.title}</h3>
          <ul className={styles.cBracketList}>
            {column.matches.map((match) => (
              <BracketCard key={match.fixtureId} match={match} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
