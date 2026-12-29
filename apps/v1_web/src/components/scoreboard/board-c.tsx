'use client';

import { useMemo, type CSSProperties } from 'react';
import type { PublicScheduleEntry, PublicStandingRow } from '@/components/public-game-records/types';
import type { V1TournamentDetail } from '@/types/api';
import { formatKstTime } from '@/lib/date-utils';
import { DEFAULT_SCOREBOARD_OPTIONS, type ScoreboardDisplayOptions } from '@/lib/scoreboard-route';
import { scorerLines } from './board-ab-model';
import { BracketPanel } from './bracket-panel';
import {
  entryName,
  leftPanelState,
  otherFieldLines,
  type LeftMode,
} from './board-c-model';
import { FixtureRing, PenaltyLine, TeamEventChip } from './board-motion-parts';
import { MatchdayPanel } from './matchday-panel';
import { MatchStatusChip } from './match-status-chip';
import { PanelShell } from './panel-shell';
import { FixtureScoreDigits } from './score-digits';
import { formatBoardClock, type ClockAnchor } from './scoreboard-clock';
import { PORTRAIT_RIGHT_PANEL_LAYOUT, SCOREBOARD_TIMING } from './scoreboard-constants';
import { ScoreboardEmpty } from './scoreboard-empty';
import {
  activeEntries,
  fieldOf,
  liveTeamKeysOf,
  nextMatch,
  pairTeamFitEm,
  rightPanelPages,
  scoreWidthEm,
  scoreboardKindOf,
  sideName,
  sideTeamFitEm,
  upcomingEntries,
  upcomingMatchdayPage,
  visibleScore,
} from './scoreboard-model';
import { useFixtureMotion } from './scoreboard-motion';
import { pageAt } from './scoreboard-rotation';
import styles from './scoreboard.module.css';
import { StandingsPanel } from './standings-panel';
import { TeamMatchMeta, hasVisibleTeamMeta } from './team-match-meta';

const LEFT_TITLE: Record<LeftMode, string> = {
  live: '지금 경기',
  recent: '방금 끝난 경기',
  next: '다음 경기',
  last: '마지막 경기',
};

const NEXT_STRIP_COUNT = 3;

export interface BoardCProps {
  /** 취소된 경기까지 담은 일정 원본. 취소 경기는 여기서 걸러 쓰되, 결선 대진의 취소 판정에는 원본을 쓴다. */
  entries: readonly PublicScheduleEntry[];
  detail: V1TournamentDetail;
  standings: readonly PublicStandingRow[];
  clocks: ReadonlyMap<string, ClockAnchor>;
  frozenAtMs: number | null;
  endedSeenAtMs: ReadonlyMap<string, number>;
  todayKst: string;
  /** 왼쪽을 이 경기로 바꾸고 20초를 `sinceMs` 부터 다시 센다. 진행 중인 경기가 아니면 무시한다. */
  focus?: { fixtureId: string; sinceMs: number } | null;
  nowMs: number;
  /** 쪽·경기 넘기기를 센 시작 시각 */
  startedAtMs: number;
  options?: ScoreboardDisplayOptions;
  /** 폰 세로 화면 — 오른쪽 판을 잘게 나누고 띠 칸의 「다음 일정」을 오른쪽 판의 한 쪽으로 옮긴다 */
  portrait?: boolean;
}

function clockTextOf(
  entry: PublicScheduleEntry,
  clocks: ReadonlyMap<string, ClockAnchor>,
  nowMs: number,
  frozenAtMs: number | null,
): string | null {
  const anchor = entry.status === 'live' ? (clocks.get(entry.fixtureId) ?? null) : null;
  return anchor === null ? null : formatBoardClock(anchor, nowMs, frozenAtMs, entry.periodCount, entry.decider?.extraMinutes.length === 1);
}

function OtherLine({
  entry,
  clocks,
  nowMs,
  frozenAtMs,
}: {
  entry: PublicScheduleEntry;
  clocks: ReadonlyMap<string, ClockAnchor>;
  nowMs: number;
  frozenAtMs: number | null;
}) {
  const score = visibleScore(entry);
  return (
    <li className={styles.cOther} data-sb-other data-fixture-id={entry.fixtureId}>
      <span className={styles.cOtherField}>{fieldOf(entry).name}</span>
      <span className={styles.cOtherTeams}>
        <span className={styles.cOtherName}>{sideName(entry, 'home')}</span>
        {score === null ? (
          <span className={styles.cOtherVs}>vs</span>
        ) : (
          <span className={styles.cOtherScore}>
            <FixtureScoreDigits fixtureId={entry.fixtureId} home={score.home} away={score.away} />
          </span>
        )}
        <span className={styles.cOtherName}>{sideName(entry, 'away')}</span>
      </span>
      <MatchStatusChip entry={entry} clock={clockTextOf(entry, clocks, nowMs, frozenAtMs)} />
    </li>
  );
}

function formatCompactScorer(line: ReturnType<typeof scorerLines>[number]): string {
  const name = line.who === null ? line.minute : line.minute === '' ? line.who : `${line.who} ${line.minute}`;
  return line.ownGoal ? `${name}(자책)` : name;
}

function LeftMatch({
  mode,
  entry,
  position,
  others,
  standings,
  options,
  clocks,
  nowMs,
  frozenAtMs,
}: {
  mode: LeftMode;
  entry: PublicScheduleEntry;
  position: { index: number; count: number } | null;
  others: { lines: PublicScheduleEntry[]; more: number };
  standings: readonly PublicStandingRow[];
  options: ScoreboardDisplayOptions;
  clocks: ReadonlyMap<string, ClockAnchor>;
  nowMs: number;
  frozenAtMs: number | null;
}) {
  const anchor = mode === 'live' && options.clock ? (clocks.get(entry.fixtureId) ?? null) : null;
  const score = visibleScore(entry);
  const homeName = sideName(entry, 'home');
  const awayName = sideName(entry, 'away');
  const homeFitEm = sideTeamFitEm(homeName, awayName);
  const awayFitEm = sideTeamFitEm(awayName, homeName);
  const homeScorers = options.scorers ? scorerLines(entry, 'home') : [];
  const awayScorers = options.scorers ? scorerLines(entry, 'away') : [];
  const hasMetaZone =
    hasVisibleTeamMeta(entry, standings, options) || homeScorers.length > 0 || awayScorers.length > 0;
  const motion = useFixtureMotion(entry.fixtureId);
  return (
    <div
      className={styles.cPanel}
      data-fixture-id={entry.fixtureId}
      data-left-mode={mode}
      data-has-others={others.lines.length > 0 ? 'true' : undefined}
      data-ring={motion.ring === null ? undefined : 'on'}
    >
      <FixtureRing ring={motion.ring} />
      <div className={styles.cPanelHead}>
        <div className={styles.cPanelTitleGroup}>
          {mode === 'live' ? (
            <h2 className={styles.cPanelTitle}>{`${fieldOf(entry).name} · ${entryName(entry)}`}</h2>
          ) : (
            <>
              <h2 className={styles.cPanelTitle}>{LEFT_TITLE[mode]}</h2>
              <span className={styles.cPanelSub}>{`${fieldOf(entry).name} · ${entryName(entry)}`}</span>
            </>
          )}
        </div>
        <span className={styles.cHeadAside}>
          <MatchStatusChip entry={entry} clock={null} />
          {position === null ? null : <span className={styles.cPage}>{`${position.index + 1} / ${position.count}`}</span>}
        </span>
      </div>
      <div className={styles.cMain}>
        <div className={styles.cVs} style={{ '--sb-fit-pair-em': pairTeamFitEm(homeName, awayName) } as CSSProperties}>
          <div className={styles.teamBox} data-team-box="home" style={{ '--sb-fit-em': homeFitEm } as CSSProperties}>
            <p className={styles.cTeam} data-side="home">
              {homeName}
            </p>
            <TeamEventChip chip={motion.chips.home} />
          </div>
          {score === null ? (
            <span className={styles.cScoreNote} data-sb-score-note>
              {entry.status === 'live' ? '경기 중' : 'vs'}
            </span>
          ) : (
            <span className={styles.cScoreCol} style={{ '--sb-score-em': scoreWidthEm(score.home, score.away) } as CSSProperties}>
              <span className={styles.cScore} data-sb-score>
                <FixtureScoreDigits fixtureId={entry.fixtureId} home={score.home} away={score.away} />
              </span>
              <PenaltyLine entry={entry} />
            </span>
          )}
          <div className={styles.teamBox} data-team-box="away" style={{ '--sb-fit-em': awayFitEm } as CSSProperties}>
            <p className={styles.cTeam} data-side="away">
              {awayName}
            </p>
            <TeamEventChip chip={motion.chips.away} />
          </div>
        </div>
        {anchor === null ? null : <p className={styles.cClock}>{formatBoardClock(anchor, nowMs, frozenAtMs, entry.periodCount, entry.decider?.extraMinutes.length === 1)}</p>}
        {hasMetaZone ? (
          <div className={styles.matchMetaZone} data-density="c">
            <div className={styles.metaZoneCol} data-meta-side="home">
              <TeamMatchMeta entry={entry} side="home" standings={standings} options={options} density="c" />
              {homeScorers.length > 0 ? (
                <p className={styles.metaZoneScorers} aria-label="홈 득점자">
                  {homeScorers.map(formatCompactScorer).join(' · ')}
                </p>
              ) : null}
            </div>
            <span className={styles.metaZoneDivider} aria-hidden="true" />
            <div className={styles.metaZoneCol} data-meta-side="away">
              <TeamMatchMeta entry={entry} side="away" standings={standings} options={options} density="c" />
              {awayScorers.length > 0 ? (
                <p className={styles.metaZoneScorers} aria-label="원정 득점자">
                  {awayScorers.map(formatCompactScorer).join(' · ')}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {others.lines.length === 0 ? null : (
        <ul className={styles.cOthers} aria-label="다른 구장">
          {others.lines.map((line) => (
            <OtherLine key={line.fixtureId} entry={line} clocks={clocks} nowMs={nowMs} frozenAtMs={frozenAtMs} />
          ))}
          {others.more > 0 ? <li className={styles.cOthersMore}>{`외 ${others.more}곳`}</li> : null}
        </ul>
      )}
    </div>
  );
}

/** C 진행판 본문 — 왼쪽 「지금 경기」와 오른쪽 순위·대진(리그는 그날 경기) 판. 오른쪽은 쪽의 종류(`kind`)로만 고른다. */
export function BoardC({
  entries,
  detail,
  standings,
  clocks,
  frozenAtMs,
  endedSeenAtMs,
  todayKst,
  focus = null,
  nowMs,
  startedAtMs,
  options = DEFAULT_SCOREBOARD_OPTIONS,
  portrait = false,
}: BoardCProps) {
  const active = useMemo(() => activeEntries(entries), [entries]);
  const entriesById = useMemo(() => new Map(entries.map((entry) => [entry.fixtureId, entry])), [entries]);
  const basePages = useMemo(
    () =>
      rightPanelPages(detail, { standings, entries: active, entriesById, todayKst }, portrait ? PORTRAIT_RIGHT_PANEL_LAYOUT : undefined),
    [detail, standings, active, entriesById, todayKst, portrait],
  );
  const nextPage = portrait ? upcomingMatchdayPage(active, nowMs, todayKst, basePages) : null;
  const pages = nextPage === null ? basePages : [...basePages, nextPage];
  const liveTeamKeys = useMemo(() => liveTeamKeysOf(active), [active]);

  const kind = scoreboardKindOf(detail);
  const left = leftPanelState({ entries: active, kind, nowMs, todayKst, endedSeenAtMs, startedAtMs, focus });
  const elapsedMs = nowMs - startedAtMs;
  const pageIndex = pageAt(elapsedMs, SCOREBOARD_TIMING.cRightPageMs, pages.length);
  const page = pages[pageIndex] ?? null;
  const pager =
    pages.length > 1
      ? {
          titles: pages.map((item) => item.title),
          activeIndex: pageIndex,
          progress: (Math.max(0, elapsedMs) % SCOREBOARD_TIMING.cRightPageMs) / SCOREBOARD_TIMING.cRightPageMs,
        }
      : null;

  return (
    <div className={`${styles.board} ${styles.cBoard}`} data-sb-board="c" data-solo={page === null}>
      <div className={styles.cLeft} data-sb-left>
        {left.type === 'empty' ? (
          <ScoreboardEmpty kind={left.empty} next={nextMatch(active, nowMs)} scoreboardKind={kind} placement="left" />
        ) : (
          <LeftMatch
            mode={left.mode}
            entry={left.entry}
            position={left.position}
            others={otherFieldLines({ entries: active, leftFieldId: left.entry.fieldId, nowMs, todayKst, endedSeenAtMs })}
            standings={standings}
            options={options}
            clocks={clocks}
            nowMs={nowMs}
            frozenAtMs={frozenAtMs}
          />
        )}
      </div>
      {page === null ? null : (
        <PanelShell title={page.title} sub={page.kind === 'standings' ? page.cutLabel : null} pager={pager}>
          {page.kind === 'standings' ? (
            <StandingsPanel page={page} liveTeamKeys={liveTeamKeys} />
          ) : page.kind === 'bracket' ? (
            <BracketPanel page={page} />
          ) : (
            <MatchdayPanel page={page} />
          )}
        </PanelShell>
      )}
    </div>
  );
}

/** 띠 칸의 「다음 일정」 — 오늘 남은 예정 경기 세 개(시각 · 구장 · 두 팀). */
export function CNextStrip({ entries, nowMs, todayKst }: { entries: readonly PublicScheduleEntry[]; nowMs: number; todayKst: string }) {
  const upcoming = upcomingEntries(entries, nowMs, todayKst, NEXT_STRIP_COUNT);
  if (upcoming.length === 0) return null;
  return (
    <div className={styles.cNext}>
      <span className={styles.cNextLabel}>다음 일정</span>
      {upcoming.map((entry) => (
        <div key={entry.fixtureId} className={styles.cNextItem} data-sb-next-item data-fixture-id={entry.fixtureId}>
          <span className={styles.cNextMeta}>
            <b className={styles.cNextTime}>{entry.scheduledAt === null ? '시간 미정' : formatKstTime(entry.scheduledAt)}</b>
            <span className={styles.cNextField}>{fieldOf(entry).name}</span>
          </span>
          <em className={styles.cNextTeams}>{`${sideName(entry, 'home')} vs ${sideName(entry, 'away')}`}</em>
        </div>
      ))}
    </div>
  );
}
