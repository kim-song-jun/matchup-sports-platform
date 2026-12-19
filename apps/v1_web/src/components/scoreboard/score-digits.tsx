import { useFixtureMotion, type ScoreRoll, type ScoreRolls } from './scoreboard-motion';
import styles from './scoreboard.module.css';

type Side = 'home' | 'away';

/** 자리(일의 자리·십의 자리…)마다 따로 굴린다 — 9 → 10 은 십의 자리가 새로 올라오고 일의 자리가 9 에서 0 으로 바뀐다. */
function RollingPlaces({ from, to }: { from: number; to: number }) {
  const before = String(from);
  const after = String(to);
  const width = Math.max(before.length, after.length);
  return Array.from({ length: width }, (_, index) => {
    const fromRight = width - 1 - index;
    const old = before[before.length - 1 - fromRight] ?? '';
    const next = after[after.length - 1 - fromRight] ?? '';
    const changed = old !== next;
    return (
      <span key={fromRight} className={styles.digitPlace} data-rolling={changed ? 'true' : undefined}>
        {changed && old !== '' ? (
          <span className={styles.digitPlaceOld} aria-hidden="true" data-sb-digit-old>
            {old}
          </span>
        ) : null}
        <span className={styles.digitPlaceNew}>{next}</span>
      </span>
    );
  });
}

function Digit({ side, value, roll }: { side: Side; value: number; roll: ScoreRoll | undefined }) {
  return (
    <span className={styles.digit} data-side={side} data-roll={roll?.kind}>
      {roll?.kind === 'up' ? <RollingPlaces from={roll.from} to={value} /> : value}
    </span>
  );
}

/** 점수. 읽어 주는 글자는 「2 대 1」 한 덩어리로 두고, 숫자는 그림으로만 둔다. 굴림이 있는 쪽 숫자만 `roll.key` 가 바뀔 때 처음부터 다시 움직인다. */
export function ScoreDigits({ home, away, roll = null }: { home: number; away: number; roll?: ScoreRolls | null }) {
  return (
    <span className={styles.digits} role="img" aria-label={`${home} 대 ${away}`}>
      <Digit key={roll?.home === undefined ? 'home-still' : `home-${roll.home.key}`} side="home" value={home} roll={roll?.home} />
      <span className={styles.digitsSeparator}>:</span>
      <Digit key={roll?.away === undefined ? 'away-still' : `away-${roll.away.key}`} side="away" value={away} roll={roll?.away} />
    </span>
  );
}

/** 경기 하나의 점수 — 그 경기에 켜 둔 굴림이 있으면 함께 보인다. */
export function FixtureScoreDigits({ fixtureId, home, away }: { fixtureId: string; home: number; away: number }) {
  return <ScoreDigits home={home} away={away} roll={useFixtureMotion(fixtureId).roll} />;
}
