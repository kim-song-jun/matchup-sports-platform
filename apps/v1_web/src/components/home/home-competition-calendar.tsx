'use client';

import Link from 'next/link';
import { useState } from 'react';
import { addDays, addMonths, dayLabel, monthKeyOf, monthLabel, weekdayIndex } from '@/components/teams/team-schedule-calendar.model';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/v1-ui/icons';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';
import { optimizedCssUrl } from '@/lib/assets';
import { competitionDetailHref } from '@/lib/fixture-detail-route';
import { toKstDateString } from '@/lib/kst-calendar';
import { resolveTournamentImage } from '@/lib/tournament-promo';
import { resolveTournamentCapacity } from '@/lib/tournament-registration-availability';
import type { V1TournamentListItem } from '@/types/api';
import { COMPETITION_EVENT_LABEL, onePerCompetition, type CompetitionEvent } from './home-recruiting';

const THUMB_PX = 104;
/** 시안과 같이 일요일부터. */
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

const kstDayLabel = (iso: string) => dayLabel(toKstDateString(new Date(iso)));

function teamsLabel(item: V1TournamentListItem): string | null {
  const capacity = item.kind === 'regular_league'
    ? resolveTournamentCapacity({ ...item, kind: 'regular_league' }).teamCount
    : item.teamCount ?? null;
  return capacity ? `${capacity}팀 중 ${item.confirmedCount}팀` : null;
}

/** 모집 중 대회·리그 카드 한 장. `kind` 가 있으면 고른 날에 걸린 일정이라 그 이름을, 없으면 대회 날짜를 앞에 둔다. */
export function CompetitionRow({ item, kind }: { item: V1TournamentListItem; kind: CompetitionEvent['kind'] | null }) {
  const league = item.kind === 'regular_league';
  const image = resolveTournamentImage(item, 'cover');
  const head = kind ? COMPETITION_EVENT_LABEL[kind] : item.scheduledAt ? kstDayLabel(item.scheduledAt) : '일정 미정';
  const foot = kind === 'deadline'
    ? item.scheduledAt ? `${kstDayLabel(item.scheduledAt)} ${league ? '시작' : '대회'}` : null
    : item.registrationDeadlineAt ? `${kstDayLabel(item.registrationDeadlineAt)}까지 신청` : null;
  return (
    <li>
      <Link
        className="tm-home-feed-row tm-card-interactive tm-pressable"
        href={item.campaignSlug ? `/tournaments/campaigns/${item.campaignSlug}` : competitionDetailHref({ isRegularLeague: league, competitionId: item.id })}
      >
        <span className={`tm-match-row-thumb${image ? '' : ' tm-match-media-sport'}`} style={image ? { backgroundImage: optimizedCssUrl(image, THUMB_PX) } : undefined}>
          {image ? null : <SportIllustration sport={item.sport?.name} sizes="76px" />}
        </span>
        <span className="tm-home-feed-body">
          <span className="tm-home-feed-head">
            <strong className="tm-home-feed-time">{head}</strong>
            <span className={`tm-badge ${league ? 'tm-badge-green' : 'tm-badge-blue'}`}>{league ? '리그' : '대회'}</span>
            <span className="tm-badge tm-badge-yellow">신청 받는 중</span>
          </span>
          <span className="tm-text-body-lg tm-home-feed-title">{item.title}</span>
          <span className="tm-text-caption">{[item.venue, teamsLabel(item)].filter(Boolean).join(' · ')}</span>
          {foot ? <span className="tm-text-caption tm-home-feed-cost">{foot}</span> : null}
        </span>
      </Link>
    </li>
  );
}

/** 날짜 줄의 달력 버튼을 누르면 그 자리에 열리는 월 달력. 날짜를 고르면 아래 경기 목록이 그 날로 바뀐다. */
export function HomeMonthCalendar({ today, value, events, onSelect, onClose }: {
  today: string;
  value: string;
  events: CompetitionEvent[];
  onSelect: (day: string) => void;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(() => `${monthKeyOf(value)}-01`);
  const firstMonth = `${monthKeyOf(today)}-01`;
  const days: string[] = [];
  for (let day = month; monthKeyOf(day) === monthKeyOf(month); day = addDays(day, 1)) days.push(day);
  const monthEvents = events.filter((event) => monthKeyOf(event.day) === monthKeyOf(month)).sort((a, b) => a.day.localeCompare(b.day));
  const listed = onePerCompetition(monthEvents);

  return (
    <section className="tm-home-cal" aria-label="대회·리그 달력">
      <div className="tm-home-cal-head">
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 달" disabled={month <= firstMonth} onClick={() => setMonth(addMonths(month, -1))}>
          <ChevronLeftIcon size={18} aria-hidden="true" />
        </button>
        <strong aria-live="polite">{monthLabel(month)}</strong>
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 달" disabled={month >= addMonths(firstMonth, 11)} onClick={() => setMonth(addMonths(month, 1))}>
          <ChevronRightIcon size={18} aria-hidden="true" />
        </button>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral tm-home-cal-close" onClick={onClose}>달력 닫기</button>
      </div>
      <div className="tm-home-cal-grid" role="group" aria-label="날짜 고르기">
        {WEEKDAYS.map((label) => <span key={label} className="tm-home-cal-weekday" aria-hidden="true">{label}</span>)}
        {/* weekdayIndex 는 월요일 0 — 일요일 시작 칸 수로 옮긴다. */}
        {Array.from({ length: (weekdayIndex(month) + 1) % 7 }, (_, index) => <span key={`blank-${index}`} />)}
        {days.map((day) => {
          const marks = monthEvents.filter((event) => event.day === day);
          return (
            <button
              key={day}
              type="button"
              className="tm-home-cal-day"
              disabled={day < today}
              aria-pressed={day === value}
              aria-label={[dayLabel(day), ...marks.map((event) => `${event.item.title} ${COMPETITION_EVENT_LABEL[event.kind]}`)].join(', ')}
              onClick={() => onSelect(day)}
            >
              <strong>{Number(day.slice(8))}</strong>
              {marks.length > 0 ? (
                <span className="tm-home-cal-marks">
                  {marks.map((event) => (
                    <i key={`${event.item.id}-${event.kind}`} className={`tm-home-cal-mark is-${event.kind}`}>
                      <span>{event.kind === 'deadline' ? '마감 · ' : ''}{event.item.title}</span>
                    </i>
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      <p className="tm-home-cal-legend">
        {(Object.keys(COMPETITION_EVENT_LABEL) as CompetitionEvent['kind'][]).map((kind) => (
          <span key={kind}><i className={`tm-home-cal-mark is-${kind}`} aria-hidden="true" />{COMPETITION_EVENT_LABEL[kind]}</span>
        ))}
      </p>
      {listed.length > 0 ? (
        <ul className="tm-home-feed-list">{listed.map((event) => <CompetitionRow key={event.item.id} item={event.item} kind={null} />)}</ul>
      ) : (
        <p className="tm-text-caption">이 달에는 날짜가 정해진 신청 대회나 리그가 없어요.</p>
      )}
    </section>
  );
}
