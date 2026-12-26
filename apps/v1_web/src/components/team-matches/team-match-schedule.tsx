import { Fragment } from 'react';
import Link from 'next/link';
import { formatAmountNumber, formatTournamentDateShort } from '@/lib/date-utils';
import { gaClick } from '@/lib/click-analytics';
import { buildTeamMatchRowBadges, type TeamMatchRowBadge } from './team-matches.card-model';
import { buildTeamMatchSchedule, kstDateKey } from './team-matches.schedule';
import type { TeamMatchModel } from './team-matches.types';

export const TEAM_MATCH_COST_EXPLANATION = '신청하는 팀의 비용이에요';

const SKELETON_ROWS = 4;

function RowBadge({ badge }: { badge: TeamMatchRowBadge }) {
  return (
    <span className={`tm-badge tm-badge-${badge.tone}`}>
      {badge.dot ? <svg width="7" height="7" viewBox="0 0 7 7" aria-hidden="true" style={{ flexShrink: 0 }}><circle cx="3.5" cy="3.5" r="3.5" fill="currentColor" /></svg> : null}
      {badge.label}
    </span>
  );
}

function isRedundantGroupBadge(groupLabel: string, badgeLabel: string): boolean {
  if (groupLabel.startsWith(badgeLabel)) return true;
  if (groupLabel.startsWith('끝난 경기') && badgeLabel === '경기 종료') return true;
  return false;
}

function TeamMatchScheduleRow({
  match,
  position,
  showDate,
  groupLabel,
}: {
  match: TeamMatchModel;
  position: number;
  showDate: boolean;
  groupLabel: string | null;
}) {
  const { state, extra, closed } = buildTeamMatchRowBadges(match);
  const visibleState = groupLabel
    ? state.filter((badge) => !isRedundantGroupBadge(groupLabel, badge.label))
    : state;
  const league = match.league;
  const isLeagueFixture = league != null;
  const scheduled = kstDateKey(match.startsAt) !== null;
  const conditions = [match.sport, match.grade ? `${match.grade}등급` : '', match.format, match.gender].filter(Boolean);
  const day = showDate && scheduled ? formatTournamentDateShort(match.startsAt) : null;
  return (
    <Link className={`tm-team-match-sched-row tm-pressable${closed ? ' tm-card-closed' : ''}`} href={`/team-matches/${match.id}`} {...gaClick('list_card', { position, section: 'list' })}>
      <div className="tm-team-match-sched-when">
        <span className="tm-team-match-sched-time tab-num">{scheduled ? match.time : '미정'}</span>
        {day ? <span className="tm-text-micro tm-team-match-sched-day">{day}</span> : null}
        {visibleState.map((badge) => <RowBadge key={badge.label} badge={badge} />)}
      </div>
      <div className="tm-team-match-sched-main">
        {extra.length > 0 ? (
          <div className="tm-team-match-row-badges">
            {extra.map((badge) => <RowBadge key={badge.label} badge={badge} />)}
          </div>
        ) : null}
        <div className="tm-text-body-lg tm-match-row-title">{match.title}</div>
        {match.venue ? <div className="tm-text-caption tm-team-match-sched-venue">{match.venue}</div> : null}
        <div className="tm-text-caption tm-team-match-row-host">
          <strong style={{ fontWeight: 600, color: 'var(--text-strong)' }}>
            {match.opponentTeam ? `${match.hostTeam} vs ${match.opponentTeam}` : match.hostTeam}
          </strong>
          {match.manner !== null && match.wins !== null ? (
            <> · 매너 <span className="tab-num">{match.manner}</span> · 승 <span className="tab-num">{match.wins}</span></>
          ) : null}
        </div>
        <div className="tm-match-row-foot">
          <span className="tm-text-caption tm-team-match-row-cond">
            {conditions.length > 0 ? (
              <span>
                {conditions.map((condition, index) => (
                  <Fragment key={index}>
                    {index > 0 ? ' ' : null}
                    <span className="inline-block max-w-full">{index > 0 ? `· ${condition}` : condition}</span>
                  </Fragment>
                ))}
              </span>
            ) : null}
            {/* The dot stays with the league name so a wrapped line never starts with it. */}
            {league ? (
              <span className="tm-team-match-row-cond-league">
                {conditions.length > 0 ? <span aria-hidden="true">{' · '}</span> : null}
                {league.title}
              </span>
            ) : null}
          </span>
          {/* Unknown cost reads "비용 미정", never 0. League fixtures carry no opponent cost, so that slot says what a tap does. */}
          {isLeagueFixture && match.opponentCost === null ? (
            <span className="tm-text-label tm-match-row-act">경기 보기</span>
          ) : match.opponentCost === null ? (
            <span className="tm-text-caption tm-match-row-cost">비용 미정</span>
          ) : match.opponentCost === 0 ? (
            <span className="tm-text-label tm-match-row-act"><span className="sr-only">상대팀 부담금, {TEAM_MATCH_COST_EXPLANATION}. </span>무료초청</span>
          ) : (
            <span className="tab-num tm-match-row-cost" style={{ display: 'inline-flex', alignItems: 'baseline', gap: 1 }}>
              <span className="sr-only">상대팀 부담금, {TEAM_MATCH_COST_EXPLANATION}. </span>
              <span style={{ fontSize: 'var(--font-size-body-lg)', fontWeight: 700, color: 'var(--blue700)', fontVariantNumeric: 'tabular-nums' }}>{formatAmountNumber(match.opponentCost)}</span>
              <span style={{ fontSize: 'var(--font-size-body-sm)', fontWeight: 500, color: 'var(--blue700)' }}>원</span>
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

/**
 * /team-matches rows in server order. Each state group gets a quiet label; with `dateHeaders` each KST day
 * inside it gets a heading and the start time is the lead column. Without them (non-chronological sorts)
 * the date moves into that column instead.
 */
export function TeamMatchScheduleList({ matches, dateHeaders }: { matches: readonly TeamMatchModel[]; dateHeaders: boolean }) {
  const items = buildTeamMatchSchedule(matches, { dateHeaders, now: new Date() });
  const DayHeading = items.some((item) => item.kind === 'group') ? 'h4' : 'h3';
  let activeGroupLabel: string | null = null;
  return (
    <div className="tm-team-match-schedule">
      {items.map((item) => {
        if (item.kind === 'group') {
          activeGroupLabel = item.label;
          return <h3 key={item.key} className="tm-team-match-schedule-group">{item.label}</h3>;
        }
        if (item.kind === 'day') return <DayHeading key={item.key} className="tm-team-match-schedule-head">{item.label}</DayHeading>;
        return <TeamMatchScheduleRow key={item.match.id} match={item.match} position={item.position} showDate={!dateHeaders} groupLabel={activeGroupLabel} />;
      })}
    </div>
  );
}

/** Same column shape as a row, so the list does not jump when the data arrives. */
export function TeamMatchScheduleSkeleton() {
  return (
    <>
      <p className="sr-only" role="status">팀매치 목록을 불러오는 중이에요.</p>
      <TeamMatchScheduleSkeletonRows className="tm-team-match-schedule-skeleton" />
    </>
  );
}

/** Decoration only — also laid over hidden cards, so it says nothing about loading. */
export function TeamMatchScheduleSkeletonRows({ rows = SKELETON_ROWS, className }: { rows?: number; className?: string }) {
  return (
    <div className={className ? `tm-team-match-schedule ${className}` : 'tm-team-match-schedule'} aria-hidden="true">
      <div className="tm-skeleton tm-team-match-skel-head" />
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="tm-team-match-sched-row">
          <div className="tm-team-match-sched-when">
            <div className="tm-skeleton tm-team-match-skel-time" />
            <div className="tm-skeleton tm-team-match-skel-badge" />
          </div>
          <div className="tm-team-match-sched-main">
            <div className="tm-skeleton tm-team-match-skel-line tm-team-match-skel-title" />
            <div className="tm-skeleton tm-team-match-skel-line" />
            <div className="tm-skeleton tm-team-match-skel-line" />
            <div className="tm-skeleton tm-team-match-skel-line tm-team-match-skel-foot" />
          </div>
        </div>
      ))}
    </div>
  );
}
