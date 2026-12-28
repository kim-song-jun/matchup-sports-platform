import Link from 'next/link';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';
import { optimizedCssUrl } from '@/lib/assets';
import { formatAmountNumber, formatTournamentDateShort } from '@/lib/date-utils';
import { isVenueFixed } from '@/components/browse/browse-filters';
import { gaClick } from '@/lib/click-analytics';
import { buildTeamMatchRowBadges, type TeamMatchRowBadge } from './team-matches.card-model';
import { buildTeamMatchSchedule, kstDateKey } from './team-matches.schedule';
import type { TeamMatchModel } from './team-matches.types';

export const TEAM_MATCH_COST_EXPLANATION = '신청하는 팀의 비용이에요';

const SKELETON_ROWS = 4;
const THUMB_PX = 104;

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
  plain,
}: {
  match: TeamMatchModel;
  position: number;
  showDate: boolean;
  groupLabel: string | null;
  /** 시안 모양(날짜 줄이 있는 화면): 구장 · 수준 · 구장 확정, 모집 중 배지 없음. */
  plain?: boolean;
}) {
  const { state, extra, closed } = buildTeamMatchRowBadges(match);
  const visibleState = plain
    ? state.filter((badge) => badge.label !== '상대 모집 중' && badge.label !== '팀 모집 중')
    : groupLabel
      ? state.filter((badge) => !isRedundantGroupBadge(groupLabel, badge.label))
      : state;
  const league = match.league;
  const isLeagueFixture = league != null;
  const scheduled = kstDateKey(match.startsAt) !== null;
  const conditions = [match.sport, match.grade ? `${match.grade}등급` : '', match.format, match.gender].filter(Boolean);
  const day = showDate && scheduled ? formatTournamentDateShort(match.startsAt) : null;
  const fixed = isVenueFixed(match.venue);
  const meta = plain
    ? [day, match.venue, match.grade, fixed ? '구장 확정' : '', league?.title]
    : [day, match.venue, match.opponentTeam ? `${match.hostTeam} vs ${match.opponentTeam}` : match.hostTeam, ...conditions, league?.title];
  const image = match.listImageUrl ?? match.imageUrl;
  return (
    <Link className={`tm-home-feed-row tm-team-match-sched-row tm-pressable${closed ? ' tm-card-closed' : ''}`} href={`/team-matches/${match.id}`} {...gaClick('list_card', { position, section: 'list' })}>
      <div
        className={`tm-match-row-thumb${image ? '' : ' tm-match-media-sport'}`}
        style={image ? { backgroundImage: optimizedCssUrl(image, THUMB_PX) } : undefined}
      >
        {image ? null : <SportIllustration sport={match.sport} sizes="104px" />}
      </div>
      <div className="tm-home-feed-body">
        <div className="tm-home-feed-head">
          <strong className="tm-home-feed-time">{scheduled ? match.time : '미정'}</strong>
          {visibleState.map((badge) => <RowBadge key={badge.label} badge={badge} />)}
          {extra.map((badge) => <RowBadge key={badge.label} badge={badge} />)}
          {plain && !fixed ? <span className="tm-badge tm-badge-grey">구장 미정</span> : null}
          {plain && (match.gender === '남' || match.gender === '여') ? <span className="tm-badge tm-badge-grey">{match.gender}성 전용</span> : null}
        </div>
        <div className="tm-text-body-lg tm-home-feed-title">{match.title}</div>
        <div className="tm-text-caption">
          {meta.filter(Boolean).join(' · ')}
        </div>
        {/* Unknown cost reads "비용 미정", never 0. League fixtures carry no opponent cost, so that slot says what a tap does. */}
        {isLeagueFixture && match.opponentCost === null ? (
          <div className="tm-text-label tm-match-row-act">경기 보기</div>
        ) : match.opponentCost === null ? (
          <div className="tm-text-caption tm-match-row-cost">{match.costText ?? '비용 미정'}</div>
        ) : (
          <div className="tm-text-label tm-home-feed-cost">
            <span className="sr-only">상대팀 부담금, {TEAM_MATCH_COST_EXPLANATION}. </span>
            {match.opponentCost === 0 ? '무료초청' : `팀당 ${formatAmountNumber(match.opponentCost)}원`}
          </div>
        )}
      </div>
    </Link>
  );
}

/**
 * /team-matches rows in server order. Each state group gets a quiet label; with `dateHeaders` each KST day
 * inside it gets a heading and the start time is the lead column. Without them (non-chronological sorts)
 * the date moves into that column instead.
 */
export function TeamMatchScheduleList({ matches, dateHeaders, plain, hideDate }: { matches: readonly TeamMatchModel[]; dateHeaders: boolean; plain?: boolean; hideDate?: boolean }) {
  const schedule = buildTeamMatchSchedule(matches, { dateHeaders, now: new Date() });
  const items = plain ? schedule.filter((item) => item.kind === 'match') : schedule;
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
        return <TeamMatchScheduleRow key={item.match.id} match={item.match} position={item.position} showDate={plain ? !hideDate : !dateHeaders} groupLabel={activeGroupLabel} plain={plain} />;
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
