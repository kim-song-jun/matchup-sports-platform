'use client';

import Link from 'next/link';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { dayLabel } from '@/components/teams/team-schedule-calendar.model';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { TeamAvatar } from '@/components/v1-ui/team-avatar';
import { gaClick } from '@/lib/click-analytics';
import { formatKstTime, formatTournamentDateShort } from '@/lib/date-utils';
import { competitionDetailHref, fixtureDetailHref } from '@/lib/fixture-detail-route';
import type { V1CompetitionDayMatch, V1CompetitionMatchDay } from '@/types/api';
import styles from './competition-match-day.module.css';

/** 앱의 가로 카드는 이만큼만 보이고 나머지는 「모두 보기」로 연다. */
const CARD_LIMIT = 6;

type LinkClick = (event: ReactMouseEvent<HTMLAnchorElement>) => void;

export const matchDayTitle = (day: Pick<V1CompetitionMatchDay, 'isToday'>) => (day.isToday ? '오늘 경기' : '다음 경기');

const matchHref = (match: V1CompetitionDayMatch) => fixtureDetailHref({
  isRegularLeague: match.competition.kind === 'league',
  competitionId: match.competition.id,
  fixtureId: match.id,
});

/** 대회·리그마다 묶는다. 순서는 서버가 준 첫 경기의 순서다. */
function byCompetition(matches: readonly V1CompetitionDayMatch[]): Array<{ competition: V1CompetitionDayMatch['competition']; matches: V1CompetitionDayMatch[] }> {
  const groups = new Map<string, { competition: V1CompetitionDayMatch['competition']; matches: V1CompetitionDayMatch[] }>();
  for (const match of matches) {
    const group = groups.get(match.competition.id);
    if (group) group.matches.push(match);
    else groups.set(match.competition.id, { competition: match.competition, matches: [match] });
  }
  return [...groups.values()];
}

function Team({ team, end = false }: { team: V1CompetitionDayMatch['home']; end?: boolean }) {
  return (
    <span className={`${styles.team}${end ? ` ${styles.teamEnd}` : ''}`}>
      <TeamAvatar name={team.name} logoUrl={team.logoUrl} size="sm" className={styles.crest} />
      <span>{team.name}</span>
    </span>
  );
}

function StateLabel({ match: { state, score } }: { match: V1CompetitionDayMatch }) {
  if (state === 'scheduled') return null;
  const penalties = score?.penalties;
  return (
    <small className={state === 'live' ? styles.live : styles.state}>
      {state === 'live' ? '진행 중' : '종료'}{penalties ? ` · PK ${penalties.home}:${penalties.away}` : ''}
    </small>
  );
}

/** 한 경기 한 줄. 오늘이 아닌 날의 칸에는 시간 대신 날짜만 적는다. */
function MatchRow({ match, when }: { match: V1CompetitionDayMatch; when: string | null }) {
  return (
    <Link className={`${styles.match} tab-num${match.state === 'ended' ? ` ${styles.ended}` : ''}`} href={matchHref(match)} {...gaClick('list_card', { section: 'match_day' })}>
      <time dateTime={match.startAt}>{when}</time>
      <Team team={match.home} />
      {match.score
        ? <strong className={styles.score}>{match.score.home} : {match.score.away}</strong>
        : <span className={styles.versus}>vs</span>}
      <Team team={match.away} end />
      <StateLabel match={match} />
    </Link>
  );
}

function MatchCard({ match, when }: { match: V1CompetitionDayMatch; when: string | null }) {
  const side = (team: V1CompetitionDayMatch['home'], score: number | undefined) => (
    <span className={styles.cardTeam}><Team team={team} />{score === undefined ? null : <strong>{score}</strong>}</span>
  );
  return (
    <Link className={`${styles.card} tab-num${match.state === 'ended' ? ` ${styles.ended}` : ''}`} href={matchHref(match)} {...gaClick('list_card', { section: 'match_day' })}>
      {match.state === 'scheduled' ? <time dateTime={match.startAt}>{when}</time> : <StateLabel match={match} />}
      <small>{match.competition.title}</small>
      {side(match.home, match.score?.home)}
      {side(match.away, match.score?.away)}
    </Link>
  );
}

/**
 * 배너 옆(웹)·아래(앱)의 「오늘 경기」 칸. 오늘 경기가 없으면 가장 가까운 날의 경기를 「다음 경기」로 보여 주고, 그것도 없으면 칸이 없다.
 * 서버는 화면 폭을 모르므로 두 모양을 다 그리고 CSS 로 하나만 보인다.
 */
export function CompetitionMatchDayBox({ day, allHref, onOpenAll }: { day: V1CompetitionMatchDay | undefined; allHref: string; onOpenAll: LinkClick }) {
  if (!day || day.matches.length === 0) return null;
  const { matches } = day;
  const title = matchDayTitle(day);
  const when = (match: V1CompetitionDayMatch) => (day.isToday ? formatKstTime(match.startAt) : formatTournamentDateShort(match.startAt));
  const groups = byCompetition(matches);
  const only = groups.length === 1 ? groups[0].competition.title : null;
  const all = { href: allHref, scroll: false, onClick: onOpenAll, ...gaClick('list_expand', { option: 'match_day' }) };
  return (
    <section className={styles.box} aria-label={title}>
      <div className={styles.head}>
        <h2>{title} <span className="tab-num">{matches.length}</span></h2>
        <Link className={styles.more} {...all}>모두 보기</Link>
      </div>
      <div className={styles.list} role="group" aria-label={`${title} ${matches.length}개`} tabIndex={0}>
        {only ? <p className={styles.only}>{only}</p> : null}
        {groups.map(({ competition, matches: rows }) => (
          <div key={competition.id}>
            {only ? null : <h3 className={styles.groupName}>{competition.title}</h3>}
            {rows.map((match) => <MatchRow key={match.id} match={match} when={when(match)} />)}
          </div>
        ))}
      </div>
      <div className={styles.cards}>
        {matches.slice(0, CARD_LIMIT).map((match) => <MatchCard key={match.id} match={match} when={when(match)} />)}
        {matches.length > CARD_LIMIT ? <Link className={styles.moreCard} {...all}>{matches.length - CARD_LIMIT}경기<br />더 보기</Link> : null}
      </div>
    </section>
  );
}

/** 「모두 보기」 — 배너 아래 목록 자리에 그날의 경기를 대회·리그마다 묶어 펼친다. */
export function CompetitionMatchDayAll({ day, pending, failed, checkedAt, onRetry, listHref, onBackToList }: {
  day: V1CompetitionMatchDay | undefined;
  pending: boolean;
  failed: boolean;
  /** 응답을 받은 시각(epoch ms). */
  checkedAt: number;
  onRetry: () => void;
  listHref: string;
  onBackToList: LinkClick;
}) {
  const back = <Link className={styles.more} href={listHref} scroll={false} onClick={onBackToList}>전체 목록 보기</Link>;
  if (!day) {
    return (
      <section className={styles.all} aria-label="경기 모두 보기">
        <div className={styles.head}><h2>경기</h2>{back}</div>
        {failed
          ? <ErrorState title="경기를 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={onRetry} retryLabel="다시 불러오기" />
          : pending ? <div className={`tm-skeleton ${styles.skeleton}`} role="status" aria-label="경기 불러오는 중" /> : null}
      </section>
    );
  }
  const title = matchDayTitle(day);
  const groups = byCompetition(day.matches);
  return (
    <section className={styles.all} aria-label={title}>
      <div className={styles.head}>
        <h2>{day.matches.length === 0 ? '경기' : <>{title} <span className="tab-num">{day.matches.length}</span></>}</h2>
        {back}
      </div>
      {day.date ? (
        <p className={`${styles.date} tab-num`}>
          {dayLabel(day.date)}{day.isToday && checkedAt > 0 ? ` · ${formatKstTime(new Date(checkedAt).toISOString())} 기준` : ''}
        </p>
      ) : null}
      {groups.length === 0 ? (
        <EmptyState illustration={{ name: 'journey-done' }} title="예정된 경기가 없어요" sub="대회 목록에서 다른 대회를 찾아보세요." />
      ) : (
        <div className={groups.length > 1 ? styles.columns : undefined}>
          {groups.map(({ competition, matches }) => {
            const places = [...new Set(matches.flatMap((match) => match.placeName ?? []))].join(' · ');
            return (
              <section key={competition.id} className={styles.competition} aria-label={competition.title}>
                <div className={styles.head}>
                  <h3>{competition.title} <span className="tab-num">{matches.length}</span></h3>
                  <Link className={styles.more} aria-label={`${competition.title} 상세 보기`} href={competitionDetailHref({ isRegularLeague: competition.kind === 'league', competitionId: competition.id })}>상세 보기</Link>
                </div>
                {places ? <p className={styles.place}>{places}</p> : null}
                {matches.map((match) => <MatchRow key={match.id} match={match} when={formatKstTime(match.startAt)} />)}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
