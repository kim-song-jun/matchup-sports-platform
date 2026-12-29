import type { ReactNode } from 'react';
import { formatGoalMinute, periodPrefix } from '@/components/public-game-records/format';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import type { ScoreboardEvent } from './scoreboard-events';
import { sideName, visibleScore } from './scoreboard-model';
import styles from './scoreboard.module.css';
import type { BannerPhase } from './use-banner-queue';

const LEAD: Partial<Record<ScoreboardEvent['kind'], string>> = {
  goal: '골!',
  red: '퇴장',
  second_yellow_red: '경고 누적 퇴장',
  yellow: '경고',
  ended: '경기 종료',
  shootout: '승부차기',
};

/** 「10번 김민수」. 번호만 있으면 「10번」, 둘 다 가려졌으면 `null` */
function whoOf(person: ScoreboardEvent['person']): string | null {
  if (person === null) return null;
  const who = [person.jerseyNumber === null ? null : `${person.jerseyNumber}번`, person.name].filter((part) => part !== null).join(' ');
  return who === '' ? null : who;
}

/** 「후반 12′」. 단판의 정규 구간은 구간 이름 없이 「12′」. 기록 시각이 없으면 `null` */
function timeOf(at: ScoreboardEvent['at'], periodCount: number | null | undefined, singleExtra: boolean): string | null {
  if (at === null || at.clockMs === null) return null;
  const minute = formatGoalMinute(at.clockMs);
  return at.period === null ? minute : `${periodPrefix(at.period, periodCount, singleExtra)}${minute}`;
}

/** 둘째 줄. 자책골은 득점 팀 쪽에 얹히는 골이라 자책한 선수 이름을 쓰지 않고 「자책골」 만 적는다. */
function detailOf(event: ScoreboardEvent, fieldName: string, entry: PublicScheduleEntry | undefined): string {
  const ownGoal = event.person?.ownGoal === true;
  return [fieldName, ownGoal ? '자책골' : whoOf(event.person), timeOf(event.at, entry?.periodCount, entry?.decider?.extraMinutes.length === 1)]
    .filter((part) => part !== null && part !== '')
    .join(' · ');
}

/** 종료 띠의 「FC 성수 2 : 1 망원 유나이티드」. 점수를 공개하지 않는 경기는 「vs」 */
function matchupOf(event: ScoreboardEvent, entry: PublicScheduleEntry | undefined): string {
  if (entry === undefined) return '';
  const score = event.scoreAfter === null ? null : visibleScore(entry) === null ? null : `${event.scoreAfter.home} : ${event.scoreAfter.away}`;
  return `${sideName(entry, 'home')} ${score ?? 'vs'} ${sideName(entry, 'away')}`;
}

function CardIcon({ color }: { color: 'red' | 'yellow' }) {
  return <span className={styles.cardIcon} data-sb-card-icon data-card={color} aria-hidden="true" />;
}

/**
 * 띠 칸 안에 그리는 이벤트 띠. 띠가 없는 때에는 부르지 않는다 — 프레임의 `banner` 자리로만 넘긴다.
 * 글자로 뜻을 전한다(첫 글자가 종류). 색과 카드 그림은 거들 뿐이다.
 */
export function EventBanner({
  event,
  phase,
  fieldName,
  entry,
}: {
  event: ScoreboardEvent;
  phase: BannerPhase;
  fieldName: string;
  entry: PublicScheduleEntry | undefined;
}) {
  const lead = LEAD[event.kind] ?? '';
  const teamName = entry === undefined || event.side === null ? '' : sideName(entry, event.side);
  const isCard = event.kind === 'yellow' || event.kind === 'red' || event.kind === 'second_yellow_red';

  let body: ReactNode;
  if (event.kind === 'ended') {
    body = (
      <>
        <span className={styles.bannerTeam}>{`· ${[fieldName, matchupOf(event, entry)].filter((part) => part !== '').join(' · ')}`}</span>
        {entry?.resultState === 'pending' ? (
          <>
            {' '}
            <span className={styles.bannerChip}>결과 확인 중</span>
          </>
        ) : null}
      </>
    );
  } else if (event.kind === 'shootout' && event.penalties !== null) {
    const { home, away } = event.penalties;
    const winner = entry === undefined || home === away ? null : sideName(entry, home > away ? 'home' : 'away');
    body = <span className={styles.bannerTeam}>{`${home} : ${away}${winner === null ? '' : ` · ${winner} 승`}`}</span>;
  } else {
    body = (
      <>
        {teamName === '' ? null : <span className={styles.bannerTeam}>{teamName}</span>}
        {event.kind === 'goal' && event.scoreAfter !== null ? (
          <>
            {' '}
            <span className={styles.bannerScore} data-sb-banner-score>{`${event.scoreAfter.home} : ${event.scoreAfter.away}`}</span>
          </>
        ) : null}
      </>
    );
  }

  const showsDetail = event.kind === 'goal' || isCard;
  return (
    <div className={styles.banner} data-sb-banner data-kind={event.kind} data-phase={phase}>
      <div className={styles.bannerMain}>
        <span className={styles.bannerLead}>
          {isCard ? <CardIcon color={event.kind === 'yellow' ? 'yellow' : 'red'} /> : null}
          {lead}
        </span>{' '}
        {body}
      </div>
      {showsDetail ? (
        <p className={styles.bannerDetail} data-sb-banner-detail>
          {detailOf(event, fieldName, entry)}
        </p>
      ) : null}
    </div>
  );
}
