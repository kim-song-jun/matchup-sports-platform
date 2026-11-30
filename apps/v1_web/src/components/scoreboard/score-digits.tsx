import styles from './scoreboard.module.css';

type Side = 'home' | 'away';

export interface ScoreRoll {
  side: Side;
  kind: 'up' | 'fix';
  /** 바뀔 때마다 숫자 요소를 새로 만들어 굴림 애니메이션을 처음부터 다시 시작한다 */
  key: string;
}

/** 점수. 읽어 주는 글자는 「2 대 1」 한 덩어리로 두고, 숫자는 그림으로만 둔다. */
export function ScoreDigits({ home, away, roll = null }: { home: number; away: number; roll?: ScoreRoll | null }) {
  const digit = (side: Side, value: number) => {
    const rolling = roll !== null && roll.side === side;
    return (
      <span
        key={rolling ? `${side}-${roll.key}` : `${side}-still`}
        className={styles.digit}
        data-side={side}
        data-roll={rolling ? roll.kind : undefined}
      >
        {value}
      </span>
    );
  };
  return (
    <span className={styles.digits} role="img" aria-label={`${home} 대 ${away}`}>
      {digit('home', home)}
      <span className={styles.digitsSeparator}>:</span>
      {digit('away', away)}
    </span>
  );
}
