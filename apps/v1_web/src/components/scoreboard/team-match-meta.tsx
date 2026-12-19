'use client';

import type { PublicScheduleEntry, PublicStandingRow } from '@/components/public-game-records/types';
import type { ScoreboardDisplayOptions } from '@/lib/scoreboard-route';
import {
  formatStandingSummary,
  sideCardCounts,
  sideName,
  teamStandingForSide,
} from './scoreboard-model';
import styles from './scoreboard.module.css';

const SEGMENTED_BAR_MAX_THRESHOLD = 10;

export interface TeamMatchMetaProps {
  entry: PublicScheduleEntry;
  side: 'home' | 'away';
  standings: readonly PublicStandingRow[];
  options: ScoreboardDisplayOptions;
  density: 'a' | 'c' | 'b';
}

export function hasVisibleTeamMeta(
  entry: PublicScheduleEntry,
  standings: readonly PublicStandingRow[],
  options: ScoreboardDisplayOptions,
): boolean {
  for (const side of ['home', 'away'] as const) {
    if (options.standing && teamStandingForSide(entry, side, standings) !== null) return true;
    if (options.fouls && entry.status === 'live' && entry.teamFouls != null) return true;
    if (options.cards) {
      const { yellow, red } = sideCardCounts(entry, side);
      if (yellow > 0 || red > 0) return true;
    }
  }
  return false;
}

/** 팀 이름 아래에 순위·골득실, 라이브 팀 파울 바, 경고·퇴장 개수를 표시 옵션에 따라 간결하게 얹는다. */
export function TeamMatchMeta({ entry, side, standings, options, density }: TeamMatchMetaProps) {
  const compact = density === 'b';
  const standingRow = options.standing ? teamStandingForSide(entry, side, standings) : null;
  const standingText = standingRow === null ? null : formatStandingSummary(standingRow, compact);

  const fouls = options.fouls && entry.status === 'live' ? (entry.teamFouls ?? null) : null;
  const foulCount = fouls === null ? null : side === 'home' ? fouls.home : fouls.away;
  const foulThreshold = fouls === null ? 0 : fouls.threshold;
  const foulReached = foulCount !== null && foulThreshold > 0 && foulCount >= foulThreshold;

  const cards = options.cards ? sideCardCounts(entry, side) : { yellow: 0, red: 0 };
  const hasCards = cards.yellow > 0 || cards.red > 0;
  const reserveCardSlot = options.cards && density !== 'b';

  if (standingText === null && foulCount === null && !hasCards) return null;

  const teamLabel = sideName(entry, side);
  const foulAriaLabel =
    foulCount === null
      ? undefined
      : foulReached
        ? `${teamLabel} 팀 파울 기준 ${foulThreshold}개 도달, 10m 프리킥`
        : `${teamLabel} 팀 파울 ${foulCount}개, 기준 ${foulThreshold}개`;

  return (
    <div className={styles.teamMeta} data-side={side} data-density={density}>
      {standingText === null ? null : <p className={styles.teamMetaStanding}>{standingText}</p>}
      {foulCount !== null || hasCards ? (
        <div className={styles.teamMetaRow} data-side={side}>
          {foulCount !== null ? (
            <span className={styles.foulGroup} role="img" aria-label={foulAriaLabel} data-reached={foulReached ? 'true' : 'false'}>
              {!compact && foulThreshold > 0 ? (
                foulThreshold <= SEGMENTED_BAR_MAX_THRESHOLD ? (
                  <span className={styles.foulBar} aria-hidden="true">
                    {Array.from({ length: foulThreshold }, (_, index) => (
                      <span key={index} className={styles.foulSeg} data-filled={index < foulCount ? 'true' : 'false'} />
                    ))}
                  </span>
                ) : (
                  <span className={styles.foulBarSingle} aria-hidden="true">
                    <span
                      className={styles.foulSegFill}
                      style={{ width: `${Math.min(100, (foulCount / foulThreshold) * 100)}%` }}
                    />
                  </span>
                )
              ) : null}
              <span className={styles.foulText} data-reached={foulReached ? 'true' : 'false'}>
                {foulReached ? (compact ? `파울 ${foulCount} · 10m` : '10m 프리킥') : `파울 ${foulCount}/${foulThreshold}`}
              </span>
            </span>
          ) : null}
          {hasCards || reserveCardSlot ? (
            <span
              className={styles.cardBadges}
              data-fixed-slot={reserveCardSlot ? 'true' : 'false'}
              data-empty={hasCards ? 'false' : 'true'}
              aria-hidden={hasCards ? undefined : 'true'}
              aria-label={hasCards ? `경고 ${cards.yellow}장, 퇴장 ${cards.red}장` : undefined}
            >
              {cards.yellow > 0 ? (
                <span className={styles.cardBadge}>
                  <span className={styles.cardMini} data-card="yellow" aria-hidden="true" />
                  <span>{cards.yellow}</span>
                </span>
              ) : null}
              {cards.red > 0 ? (
                <span className={styles.cardBadge}>
                  <span className={styles.cardMini} data-card="red" aria-hidden="true" />
                  <span>{cards.red}</span>
                </span>
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
