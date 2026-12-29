'use client';

import { useMemo, type CSSProperties } from 'react';
import type { PublicScheduleEntry, PublicStandingRow } from '@/components/public-game-records/types';
import { toKstDateString } from '@/lib/kst-calendar';
import { DEFAULT_SCOREBOARD_OPTIONS, type ScoreboardDisplayOptions } from '@/lib/scoreboard-route';
import { fieldView, recentEnded, scheduledTimeLabel, scorerLines, type FieldView } from './board-ab-model';
import { FixtureRing, PenaltyLine, TeamEventChip } from './board-motion-parts';
import { entryName } from './board-c-model';
import { MatchStatusChip } from './match-status-chip';
import { FixtureScoreDigits } from './score-digits';
import { formatBoardClock, type ClockAnchor } from './scoreboard-clock';
import { SCOREBOARD_LAYOUT, SCOREBOARD_TIMING } from './scoreboard-constants';
import { ScoreboardEmpty } from './scoreboard-empty';
import {
  bGridLayout,
  fieldOf,
  sideName,
  sideTeamFitEm,
  todayEntries,
  visibleScore,
  type ScoreboardField,
  type ScoreboardKind,
} from './scoreboard-model';
import { useFixtureMotion } from './scoreboard-motion';
import { pageAt } from './scoreboard-rotation';
import { TeamMatchMeta, hasVisibleTeamMeta } from './team-match-meta';
import styles from './scoreboard.module.css';

export interface BoardBProps {
  /** 취소된 경기를 뺀 일정 */
  entries: readonly PublicScheduleEntry[];
  kind: ScoreboardKind;
  /** 오늘 경기가 있는 구장(`boardFields`) */
  fields: readonly ScoreboardField[];
  standings?: readonly PublicStandingRow[];
  options?: ScoreboardDisplayOptions;
  clocks: ReadonlyMap<string, ClockAnchor>;
  nowMs: number;
  frozenAtMs: number | null;
  endedSeenAtMs: ReadonlyMap<string, number>;
  /** 쪽 넘기기를 센 시작 시각 */
  startedAtMs: number;
  /** 이 쪽(0부터)으로 고정한다. 골·퇴장 띠가 다른 쪽 구장을 가리킬 때 쓴다 */
  forcedPage?: number | null;
}

function scorerDensity(count: number): 'roomy' | 'compact' | 'dense' {
  if (count <= SCOREBOARD_LAYOUT.aScorersRoomyMax) return 'roomy';
  return count <= SCOREBOARD_LAYOUT.aScorersCompactMax ? 'compact' : 'dense';
}

function SingleCellScorerList({ lines }: { lines: ReturnType<typeof scorerLines> }) {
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

function Cell({
  field,
  view,
  standings,
  options,
  clocks,
  nowMs,
  frozenAtMs,
  singleField,
}: {
  field: ScoreboardField;
  view: FieldView | null;
  standings: readonly PublicStandingRow[];
  options: ScoreboardDisplayOptions;
  clocks: ReadonlyMap<string, ClockAnchor>;
  nowMs: number;
  frozenAtMs: number | null;
  singleField: boolean;
}) {
  const fieldAttr = field.id ?? undefined;
  const motion = useFixtureMotion(view?.entry.fixtureId ?? '');
  if (view === null) {
    return (
      <article className={styles.bCell} aria-label={field.name} data-sb-cell data-field-id={fieldAttr} data-single={singleField ? 'true' : undefined}>
        <div className={styles.bHead}>
          <h3 className={styles.bField}>{field.name}</h3>
        </div>
      </article>
    );
  }
  const { mode, entry } = view;
  const score = visibleScore(entry);
  const homeName = sideName(entry, 'home');
  const awayName = sideName(entry, 'away');
  const homeFitEm = sideTeamFitEm(homeName, awayName);
  const awayFitEm = sideTeamFitEm(awayName, homeName);
  const metaDensity = singleField ? 'a' : 'b';
  const homeScorers = singleField && options.scorers ? scorerLines(entry, 'home') : [];
  const awayScorers = singleField && options.scorers ? scorerLines(entry, 'away') : [];
  const hasMetaZone =
    hasVisibleTeamMeta(entry, standings, options) || homeScorers.length > 0 || awayScorers.length > 0;
  const anchor = mode === 'live' && options.clock ? (clocks.get(entry.fixtureId) ?? null) : null;
  const nextLine = view.upcoming[0] ?? null;
  return (
    <article
      className={styles.bCell}
      aria-label={field.name}
      data-sb-cell
      data-field-id={fieldAttr}
      data-fixture-id={entry.fixtureId}
      data-single={singleField ? 'true' : undefined}
      data-ring={motion.ring === null ? undefined : 'on'}
    >
      <FixtureRing ring={motion.ring} />
      <div className={styles.bHead}>
        <span className={styles.bHeadName}>
          <h3 className={styles.bField}>{field.name}</h3>
          <span className={styles.bMatchName}>{entryName(entry)}</span>
        </span>
        <MatchStatusChip entry={entry} clock={null} />
      </div>
      <div className={styles.bVs}>
        <div className={styles.teamBox} data-team-box="home" style={{ '--sb-fit-em': homeFitEm } as CSSProperties}>
          <p className={styles.bTeam} data-side="home">
            {homeName}
          </p>
          <TeamEventChip chip={motion.chips.home} />
        </div>
        {score === null ? (
          <span className={styles.bScoreNote} data-sb-score-note>
            {entry.status === 'live' ? '경기 중' : 'vs'}
          </span>
        ) : (
          <span className={styles.bScoreCol}>
            <span className={styles.bScore} data-sb-score>
              <FixtureScoreDigits fixtureId={entry.fixtureId} home={score.home} away={score.away} />
            </span>
            <PenaltyLine entry={entry} />
          </span>
        )}
        <div className={styles.teamBox} data-team-box="away" style={{ '--sb-fit-em': awayFitEm } as CSSProperties}>
          <p className={styles.bTeam} data-side="away">
            {awayName}
          </p>
          <TeamEventChip chip={motion.chips.away} />
        </div>
      </div>
      <p className={styles.bState} data-sb-clock={anchor === null ? undefined : true}>
        {anchor !== null
          ? formatBoardClock(anchor, nowMs, frozenAtMs, entry.periodCount, entry.decider?.extraMinutes.length === 1)
          : mode === 'next'
            ? `곧 시작 ${scheduledTimeLabel(entry)}`
            : null}
      </p>
      {hasMetaZone ? (
        <div className={styles.matchMetaZone} data-density={metaDensity}>
          <div className={styles.metaZoneCol} data-meta-side="home">
            <TeamMatchMeta entry={entry} side="home" standings={standings} options={options} density={metaDensity} />
            <SingleCellScorerList lines={homeScorers} />
          </div>
          <span className={styles.metaZoneDivider} aria-hidden="true" />
          <div className={styles.metaZoneCol} data-meta-side="away">
            <TeamMatchMeta entry={entry} side="away" standings={standings} options={options} density={metaDensity} />
            <SingleCellScorerList lines={awayScorers} />
          </div>
        </div>
      ) : null}
      <p className={styles.bNext} data-sb-next-line={nextLine === null ? undefined : true}>
        {nextLine === null ? null : (
          <>
            <span className={styles.bNextLabel}>다음</span>{' '}
            <b className={styles.bNextTime}>{scheduledTimeLabel(nextLine)}</b>{' '}
            <span className={styles.bNextTeams}>{`${sideName(nextLine, 'home')} vs ${sideName(nextLine, 'away')}`}</span>
          </>
        )}
      </p>
    </article>
  );
}

/** B 구장 격자 — 오늘 경기가 있는 구장마다 칸 하나. 칸 수에 따라 1×1 ~ 3×2, 일곱 곳부터는 쪽을 넘긴다. */
export function BoardB({
  entries,
  kind,
  fields,
  standings = [],
  options = DEFAULT_SCOREBOARD_OPTIONS,
  clocks,
  nowMs,
  frozenAtMs,
  endedSeenAtMs,
  startedAtMs,
  forcedPage = null,
}: BoardBProps) {
  const todayKst = toKstDateString(new Date(nowMs));
  const todayList = useMemo(() => todayEntries(entries, todayKst), [entries, todayKst]);
  const layout = bGridLayout(fields.length);
  const pageIndex =
    forcedPage === null
      ? pageAt(nowMs - startedAtMs, SCOREBOARD_TIMING.bPageMs, layout.pages)
      : Math.min(Math.max(0, forcedPage), layout.pages - 1);
  const pageFields = fields.slice(pageIndex * layout.perPage, (pageIndex + 1) * layout.perPage);

  // 오늘 경기가 하나도 없는데 확정을 기다리는 지난 경기가 남아 페이지 수준 빈 상태가 나오지 않는 경우
  if (fields.length === 0) {
    return (
      <div className={`${styles.board} ${styles.bBoard}`} data-sb-board="b">
        <ScoreboardEmpty kind="all_done" scoreboardKind={kind} />
      </div>
    );
  }

  const singleField = layout.cols === 1 && layout.rows === 1;

  return (
    <div className={`${styles.board} ${styles.bBoard}`} data-sb-board="b">
      {layout.pages > 1 ? (
        <p className={styles.bPager} data-sb-pager>
          {`${pageIndex + 1} / ${layout.pages}`}
        </p>
      ) : null}
      <div className={styles.bGrid} data-sb-grid data-cols={layout.cols} data-rows={layout.rows}>
        {pageFields.map((field) => (
          <Cell
            key={field.id ?? 'unassigned'}
            field={field}
            view={fieldView(todayList, field, { nowMs, endedSeenAtMs, todayKst })}
            standings={standings}
            options={options}
            clocks={clocks}
            nowMs={nowMs}
            frozenAtMs={frozenAtMs}
            singleField={singleField}
          />
        ))}
      </div>
    </div>
  );
}

/** 띠 칸의 「방금 끝난 경기」 — 끝나는 것을 본 최근 경기 세 개(구장 · 두 팀 · 점수 · 칩). */
export function BRecentStrip({
  entries,
  endedSeenAtMs,
}: {
  entries: readonly PublicScheduleEntry[];
  endedSeenAtMs: ReadonlyMap<string, number>;
}) {
  const recent = recentEnded(entries, endedSeenAtMs, SCOREBOARD_LAYOUT.recentStripMax);
  if (recent.length === 0) return null;
  return (
    <div className={styles.bRecent}>
      <span className={styles.bRecentLabel}>방금 끝난 경기</span>
      {recent.map((entry) => {
        const score = visibleScore(entry);
        return (
          <div key={entry.fixtureId} className={styles.bRecentItem} data-sb-recent-item data-fixture-id={entry.fixtureId}>
            <div className={styles.bRecentTop}>
              <span className={styles.bRecentField}>{fieldOf(entry).name}</span>
              <MatchStatusChip entry={entry} clock={null} />
            </div>
            <div className={styles.bRecentTeams}>
              <span className={styles.bRecentName} data-side="home">
                {sideName(entry, 'home')}
              </span>
              {score === null ? (
                <span className={styles.bRecentVs}>vs</span>
              ) : (
                <span className={styles.bRecentScore}>
                  <FixtureScoreDigits fixtureId={entry.fixtureId} home={score.home} away={score.away} />
                </span>
              )}
              <span className={styles.bRecentName} data-side="away">
                {sideName(entry, 'away')}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
