'use client';

import type { CSSProperties } from 'react';
import type { PublicScheduleEntry, PublicStandingRow } from '@/components/public-game-records/types';
import { formatTournamentDateMedium } from '@/lib/date-utils';
import { toKstDateString } from '@/lib/kst-calendar';
import { DEFAULT_SCOREBOARD_OPTIONS, type ScoreboardDisplayOptions } from '@/lib/scoreboard-route';
import { fieldView, scheduledTimeLabel, scorerLines, type FieldView } from './board-ab-model';
import { FixtureRing, PenaltyLine, TeamEventChip } from './board-motion-parts';
import { entryName } from './board-c-model';
import { MatchStatusChip } from './match-status-chip';
import { FixtureScoreDigits } from './score-digits';
import { formatBoardClock, type ClockAnchor } from './scoreboard-clock';
import { SCOREBOARD_LAYOUT } from './scoreboard-constants';
import { ScoreboardEmpty } from './scoreboard-empty';
import {
  kstDateOf,
  nextMatchLine,
  sideName,
  sideTeamFitEm,
  visibleScore,
  type ScoreboardField,
  type ScoreboardKind,
} from './scoreboard-model';
import { useFixtureMotion } from './scoreboard-motion';
import { TeamMatchMeta, hasVisibleTeamMeta } from './team-match-meta';
import styles from './scoreboard.module.css';

export interface BoardAProps {
  /** 취소된 경기를 뺀 일정. 이 구장의 경기는 날짜와 상관없이 여기서 고른다 */
  entries: readonly PublicScheduleEntry[];
  field: ScoreboardField;
  kind: ScoreboardKind;
  standings?: readonly PublicStandingRow[];
  options?: ScoreboardDisplayOptions;
  clocks: ReadonlyMap<string, ClockAnchor>;
  nowMs: number;
  frozenAtMs: number | null;
  endedSeenAtMs: ReadonlyMap<string, number>;
  todayKst: string;
}

function scorerDensity(count: number): 'roomy' | 'compact' | 'dense' {
  if (count <= SCOREBOARD_LAYOUT.aScorersRoomyMax) return 'roomy';
  return count <= SCOREBOARD_LAYOUT.aScorersCompactMax ? 'compact' : 'dense';
}

function NameSide({
  entry,
  side,
  fitEm,
}: {
  entry: PublicScheduleEntry;
  side: 'home' | 'away';
  fitEm: number;
}) {
  const { chips } = useFixtureMotion(entry.fixtureId);
  return (
    <div className={styles.aSide} data-side={side} style={{ '--sb-fit-em': fitEm } as CSSProperties}>
      <TeamEventChip chip={chips[side]} />
      <h2 className={styles.aTeam}>{sideName(entry, side)}</h2>
    </div>
  );
}

function ScorerList({ lines }: { lines: ReturnType<typeof scorerLines> }) {
  if (lines.length === 0) return null;
  return (
    <ul className={styles.aScorers} data-density={scorerDensity(lines.length)} aria-label="득점자">
      {lines.map((line) => (
        <li key={line.key}>
          {line.who === null ? null : `${line.who} `}
          <span className={styles.aScorerMinute}>{line.minute}</span>
          {line.ownGoal ? (
            <>
              {' '}
              <span className={styles.aOwnGoal}>(자책)</span>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Status({
  view,
  kind,
  clocks,
  nowMs,
  frozenAtMs,
  todayKst,
  showClock,
}: {
  view: FieldView;
  kind: ScoreboardKind;
  clocks: ReadonlyMap<string, ClockAnchor>;
  nowMs: number;
  frozenAtMs: number | null;
  todayKst: string;
  showClock: boolean;
}) {
  const { mode, entry } = view;
  if (mode === 'next') {
    const line = kstDateOf(entry) === todayKst ? null : nextMatchLine(entry, kind);
    return line === null ? (
      <p className={styles.aWhen}>{`곧 시작 ${scheduledTimeLabel(entry)}`}</p>
    ) : (
      <p className={styles.aWhenLong}>{line}</p>
    );
  }
  const anchor = mode === 'live' && showClock ? (clocks.get(entry.fixtureId) ?? null) : null;
  if (anchor === null) return null;
  return (
    <div className={styles.aClock}>
      <b className={styles.aClockText} data-sb-clock>
        {formatBoardClock(anchor, nowMs, frozenAtMs, entry.periodCount, entry.decider?.extraMinutes.length === 1)}
      </b>
    </div>
  );
}

/** A 한 구장 — 그 구장의 지금 경기를 크게. 진행 중이 없으면 방금 끝난 경기 → 곧 시작 → 오늘 마지막 경기. */
export function BoardA({
  entries,
  field,
  kind,
  standings = [],
  options = DEFAULT_SCOREBOARD_OPTIONS,
  clocks,
  nowMs,
  frozenAtMs,
  endedSeenAtMs,
  todayKst,
}: BoardAProps) {
  const view = fieldView(entries, field, { nowMs, endedSeenAtMs, todayKst });
  const { ring } = useFixtureMotion(view?.entry.fixtureId ?? '');
  if (view === null) {
    return (
      <div className={`${styles.board} ${styles.aBoard}`} data-sb-board="a" data-field-id={field.id ?? undefined}>
        <ScoreboardEmpty kind="no_today" scoreboardKind={kind} />
      </div>
    );
  }
  const { entry } = view;
  const score = visibleScore(entry);
  const homeName = sideName(entry, 'home');
  const awayName = sideName(entry, 'away');
  const homeFitEm = sideTeamFitEm(homeName, awayName);
  const awayFitEm = sideTeamFitEm(awayName, homeName);
  const homeScorers = options.scorers ? scorerLines(entry, 'home') : [];
  const awayScorers = options.scorers ? scorerLines(entry, 'away') : [];
  const hasMetaZone =
    hasVisibleTeamMeta(entry, standings, options) || homeScorers.length > 0 || awayScorers.length > 0;
  return (
    <div
      className={`${styles.board} ${styles.aBoard}`}
      data-sb-board="a"
      data-field-id={field.id ?? undefined}
      data-fixture-id={entry.fixtureId}
      data-ring={ring === null ? undefined : 'on'}
    >
      <FixtureRing ring={ring} />
      <div className={styles.aHead}>
        {view.mode === 'next' ? null : <MatchStatusChip entry={entry} clock={null} />}
        <p className={styles.aStage}>{entryName(entry)}</p>
      </div>
      <div className={styles.aVs}>
        <NameSide entry={entry} side="home" fitEm={homeFitEm} />
        <div className={styles.aScore}>
          {score === null ? (
            <span className={styles.aScoreNote} data-sb-score-note>
              {entry.status === 'live' ? '경기 중' : 'vs'}
            </span>
          ) : (
            <span className={styles.aScoreDigits} data-sb-score>
              <FixtureScoreDigits fixtureId={entry.fixtureId} home={score.home} away={score.away} />
            </span>
          )}
          <PenaltyLine entry={entry} />
        </div>
        <NameSide entry={entry} side="away" fitEm={awayFitEm} />
      </div>
      <Status view={view} kind={kind} clocks={clocks} nowMs={nowMs} frozenAtMs={frozenAtMs} todayKst={todayKst} showClock={options.clock} />
      {hasMetaZone ? (
        <div className={styles.matchMetaZone} data-density="a">
          <div className={styles.metaZoneCol} data-meta-side="home">
            <TeamMatchMeta entry={entry} side="home" standings={standings} options={options} density="a" />
            <ScorerList lines={homeScorers} />
          </div>
          <span className={styles.metaZoneDivider} aria-hidden="true" />
          <div className={styles.metaZoneCol} data-meta-side="away">
            <TeamMatchMeta entry={entry} side="away" standings={standings} options={options} density="a" />
            <ScorerList lines={awayScorers} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 띠 칸의 「다음 경기」 — 이 구장의 다음 두 경기를 가로 한 줄로. 크게 나온 경기는 뺀다. */
export function ANextStrip({
  entries,
  field,
  nowMs,
  endedSeenAtMs,
}: {
  entries: readonly PublicScheduleEntry[];
  field: ScoreboardField;
  nowMs: number;
  endedSeenAtMs: ReadonlyMap<string, number>;
}) {
  const todayKst = toKstDateString(new Date(nowMs));
  const upcoming = fieldView(entries, field, { nowMs, endedSeenAtMs, todayKst })?.upcoming.slice(0, SCOREBOARD_LAYOUT.aNextMax) ?? [];
  if (upcoming.length === 0) return null;
  return (
    <div className={styles.aNext}>
      <span className={styles.aNextLabel}>다음 경기</span>
      {upcoming.map((entry) => {
        const date = kstDateOf(entry) === todayKst ? null : formatTournamentDateMedium(entry.scheduledAt);
        return (
          <div key={entry.fixtureId} className={styles.aNextItem} data-sb-next-item data-fixture-id={entry.fixtureId}>
            {date === null ? null : <span className={styles.aNextDate}>{date}</span>}
            <b className={styles.aNextTime}>{scheduledTimeLabel(entry)}</b>
            <span className={styles.aNextTeams}>{`${sideName(entry, 'home')} vs ${sideName(entry, 'away')}`}</span>
          </div>
        );
      })}
    </div>
  );
}
