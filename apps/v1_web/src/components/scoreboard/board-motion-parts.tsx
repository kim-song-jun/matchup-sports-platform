import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import { visibleScore } from './scoreboard-model';
import type { TeamChip } from './scoreboard-motion';
import styles from './scoreboard.module.css';

const CHIP_LABEL: Record<TeamChip['kind'], string> = { goal: '골', cancel: '득점 취소' };

/** 골 난 경기 칸을 두르는 파란 테두리. 칸이 `position: relative` 여야 하고, 키가 바뀌면 깜빡임이 처음부터 다시 돈다. */
export function FixtureRing({ ring }: { ring: string | null }) {
  return ring === null ? null : <span key={ring} className={styles.ring} data-sb-ring aria-hidden="true" />;
}

/** 팀 이름 옆 「골」·「득점 취소」 칩. 감싼 칸(`teamBox`)의 위쪽 모서리에 얹히므로 나타나도 이름이 밀리지 않는다. */
export function TeamEventChip({ chip }: { chip: TeamChip | null }) {
  return chip === null ? null : (
    <span key={chip.key} className={styles.teamChip} data-sb-team-chip data-kind={chip.kind}>
      {CHIP_LABEL[chip.kind]}
    </span>
  );
}

/** 점수 아래 「승부차기 4 : 3」. 점수를 공개하지 않는 경기는 승부차기 점수로 결과를 거꾸로 알려 주지 않는다. */
export function PenaltyLine({ entry }: { entry: PublicScheduleEntry }) {
  const penalties = entry.score?.penalties ?? null;
  if (penalties === null || visibleScore(entry) === null) return null;
  return (
    <span className={styles.penalties} data-sb-penalties>
      {`승부차기 ${penalties.home} : ${penalties.away}`}
    </span>
  );
}
