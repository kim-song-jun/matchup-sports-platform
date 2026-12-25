'use client';

import Link from 'next/link';
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Card, ErrorState } from '@/components/v1-ui/primitives';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/v1-ui/icons';
import { Legend } from '@/components/teams/team-calendar-legend';
import {
  TEAM_CALENDAR_KINDS,
  TEAM_CALENDAR_KIND_LABEL,
  TEAM_CALENDAR_KIND_TONE,
  WEEKDAY_LABELS,
  addDays,
  countsOnCalendar,
  dayLabel,
  groupByDate,
  mergeTeamCalendarEntries,
  monthGrid,
  myAnswer,
  todayKey,
  weekDays,
  weekdayIndex,
} from '@/components/teams/team-schedule-calendar.model';
import { attendanceStatusLabel } from '@/components/team-schedules/team-schedules.view-model';
import { TeamParticipationSkeleton } from '@/components/teams/team-participation-skeleton';
import { LG_UP_MEDIA_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useV1MySchedule } from '@/hooks/use-v1-api';
import { formatKstTime } from '@/lib/date-utils';
import { krHolidayName } from '@/lib/kr-holidays';
import { gaClick } from '@/lib/click-analytics';
import { useMyMonthSchedule } from './use-my-month-schedule';

// ponytail: 한 주에 100건(서버 상한)까지. 넘는 사용자가 생기면 커서로 이어 읽는다.
const LIMIT = 100;
/** 이만큼 옆으로 밀면 주를 넘긴다. 그보다 짧으면 스크롤·탭의 흔들림으로 본다. */
const SWIPE_PX = 40;

const monthDay = (dateKey: string) => `${Number(dateKey.slice(5, 7))}/${Number(dateKey.slice(8))}`;

const loadMonthCard = () => import('./my-schedule-month-card');
const MyScheduleMonthCard = lazy(() => loadMonthCard().then((module) => ({ default: module.MyScheduleMonthCard })));
// 폰에서 [달력 펼치기]를 누를 때만 받는다 — 접힌 채로 쓰면 월 달력 코드를 받지 않는다.
const MyScheduleMonthPanel = lazy(() => import('./my-schedule-month-panel').then((module) => ({ default: module.MyScheduleMonthPanel })));

/** Starts downloading the month grid on wide screens, e.g. while the profile request is still in flight. */
export function useMyScheduleMonthPreload() {
  const wide = useMediaQuery(LG_UP_MEDIA_QUERY);
  useEffect(() => {
    // A failed hint is harmless: the lazy import that renders the card reports the real failure.
    if (wide) loadMonthCard().catch(() => undefined);
  }, [wide]);
}

/** 마이페이지의 일정 — 내가 속한 모든 팀의 일정(`/me/schedule`). 폰·앱은 한 주, 넓은 화면은 월 달력. */
export function MyScheduleCalendarCard({ now, reveal = true }: {
  /** 시험용 — 오늘을 고정한다. */
  now?: Date;
  /** false 면 조회만 하고 아무것도 그리지 않는다 — 위의 덩어리가 자리를 잡은 뒤에 그려 밀리지 않게 한다. */
  reveal?: boolean;
}) {
  const wide = useMediaQuery(LG_UP_MEDIA_QUERY);
  if (!wide) return <MyScheduleWeek now={now} reveal={reveal} />;
  // The month grid is wide-screen only; phones never load it.
  return (
    <Suspense fallback={<MyScheduleMonthPlaceholder now={now} reveal={reveal} />}>
      <MyScheduleMonthCard now={now} reveal={reveal} />
    </Suspense>
  );
}

/**
 * Holds the month card's slot while its chunk loads, and already requests the month the card will open on.
 * It reuses the real card's frame (Card, `.tm-team-cal`, head, body margins) and sizes the calendar column
 * to the month's week count, so the swap moves nothing below it.
 */
function MyScheduleMonthPlaceholder({ now, reveal }: { now?: Date; reveal: boolean }) {
  const today = todayKey(now ?? new Date());
  useMyMonthSchedule(today);
  if (!reveal) return null;
  const weeks = monthGrid(today).length / 7;
  return (
    <div className="tm-my-month">
      <Card pad={20} aria-busy="true">
        <p className="sr-only" role="status">내 일정을 불러오는 중이에요.</p>
        <section className="tm-team-cal" aria-hidden="true">
          <div className="tm-my-block-head tm-my-month-skeleton-head">
            <div className="tm-skeleton tm-my-block-title-skeleton" />
          </div>
          <div className="tm-my-month-body">
            <div className="tm-skeleton tm-my-month-skeleton-grid" style={{ '--weeks': weeks } as CSSProperties} />
            <div className="tm-my-month-side">
              <div className="tm-my-rows-skeleton">
                {[0, 1, 2].map((index) => <div key={index} className="tm-skeleton tm-my-row-skeleton" />)}
              </div>
            </div>
          </div>
        </section>
      </Card>
    </div>
  );
}

/**
 * 폰·앱의 일정. 기본은 한 주 보기(옆으로 밀거나 화살표로 주를 넘긴다)이고, [달력 펼치기]로 한 달 달력을 연다
 * (2026-12-22 사용자 확정 A안 — 팀 일정 달력과 같은 버튼). 마이페이지에 들어올 때마다 접힌 채로 시작한다(기억하지 않음).
 */
function MyScheduleWeek({ now: nowProp, reveal }: { now?: Date; reveal: boolean }) {
  const now = useMemo(() => nowProp ?? new Date(), [nowProp]);
  const today = todayKey(now);
  const [anchor, setAnchor] = useState(today);
  const days = weekDays(anchor);
  const thisWeek = days.includes(today);
  const query = useV1MySchedule({
    from: new Date(`${days[0]}T00:00:00+09:00`).toISOString(),
    to: new Date(`${days[6]}T23:59:59.999+09:00`).toISOString(),
    limit: LIMIT,
  });
  const items = query.data?.items;
  const entries = useMemo(
    () => mergeTeamCalendarEntries({ schedules: items ?? [], games: [], internalMatches: [], now }),
    [items, now],
  );
  const byDate = useMemo(() => groupByDate(entries), [entries]);
  const rows = days.flatMap((day) => byDate.get(day) ?? []);

  const swipeStart = useRef<number | null>(null);
  const move = (weeks: number) => setAnchor((current) => addDays(current, weeks * 7));
  const onPointerUp = (event: PointerEvent) => {
    if (swipeStart.current === null) return;
    const dx = event.clientX - swipeStart.current;
    swipeStart.current = null;
    if (Math.abs(dx) > SWIPE_PX) move(dx < 0 ? 1 : -1);
  };

  const titleId = useId();
  const helpId = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);

  if (!reveal) return null;
  const toggle = (
    <div className="tm-team-cal-toggle tm-my-cal-toggle">
      <button
        type="button"
        className="tm-btn tm-btn-sm tm-btn-ghost"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        {...gaClick('my_schedule', { option: expanded ? 'collapse' : 'expand' })}
      >
        {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        {expanded ? '달력 접기' : '달력 펼치기'}
      </button>
    </div>
  );
  return (
    <section className="tm-my-block" aria-labelledby={titleId}>
      <div className="tm-my-block-head">
        <h2 id={titleId} className="tm-text-body-lg" aria-live="polite">
          {expanded ? '내 일정' : thisWeek ? '이번 주 일정' : `${monthDay(days[0])} ~ ${monthDay(days[6])}`}
        </h2>
        <button
          type="button"
          className="tm-my-cal-help tm-tap-44"
          aria-label="내 일정 설명"
          aria-expanded={helpOpen}
          aria-controls={helpId}
          onClick={() => setHelpOpen((open) => !open)}
        >
          ?
        </button>
        <Link className="tm-team-detail-more-link" href="/my/schedule" aria-label="내 일정 전체 보기" {...gaClick('my_schedule', { option: 'all' })}>
          더보기
          <ChevronRightIcon size={16} strokeWidth={2} aria-hidden="true" />
        </Link>
      </div>
      {helpOpen ? (
        <div id={helpId} className="tm-my-cal-help-panel" role="note">
          <p className="tm-text-caption" style={{ margin: 0 }}>
            {expanded
              ? '내가 속한 모든 팀의 일정을 한 달 단위로 보여줘요. 날짜를 누르면 그날 일정이 아래에 나와요. 날짜 아래 점은 일정 종류예요.'
              : '내가 속한 모든 팀의 일정이에요. 옆으로 밀면 다른 주가 보여요. 날짜 아래 점은 일정 종류예요.'}
          </p>
          <Legend />
        </div>
      ) : null}
      {expanded ? (
        <Suspense fallback={<><TeamParticipationSkeleton label="한 달 달력 불러오는 중" />{toggle}</>}>
          <MyScheduleMonthPanel now={now} today={today} toggle={toggle} />
        </Suspense>
      ) : (
        <>
          <div className="tm-my-week">
            <button type="button" className="tm-my-week-arrow" aria-label="이전 주" onClick={() => move(-1)} {...gaClick('my_schedule', { option: 'prev' })}>
              <ChevronLeftIcon size={18} strokeWidth={2} aria-hidden="true" />
            </button>
            <ol
              className="tm-my-week-strip"
              onPointerDown={(event) => { swipeStart.current = event.clientX; }}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { swipeStart.current = null; }}
            >
              {days.map((day) => {
                const counted = (byDate.get(day) ?? []).filter(countsOnCalendar);
                const kinds = TEAM_CALENDAR_KINDS.filter((kind) => counted.some((entry) => entry.kind === kind));
                // 일요일·공휴일은 빨간 글자 — 펼친 월 달력과 같은 규칙(2026-12-22 사용자 확정 A안). 공휴일 이름은 읽기 라벨로.
                const holiday = krHolidayName(day);
                return (
                  <li key={day} className={weekdayIndex(day) === 6 || holiday ? 'is-red-day' : undefined}>
                    <span className="sr-only">
                      {`${dayLabel(day)}${day === today ? ', 오늘' : ''}${holiday ? `, ${holiday}` : ''}, ${counted.length > 0 ? `일정 ${counted.length}개` : '일정 없음'}`}
                    </span>
                    <span className="tm-text-caption" aria-hidden="true">{WEEKDAY_LABELS[weekdayIndex(day)]}</span>
                    <span className={`tm-my-week-num tab-num${day === today ? ' is-today' : ''}`} aria-hidden="true">{Number(day.slice(8))}</span>
                    <span className="tm-team-cal-dots" aria-hidden="true">
                      {kinds.slice(0, 3).map((kind) => (
                        <span key={kind} className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[kind]}`} />
                      ))}
                    </span>
                  </li>
                );
              })}
            </ol>
            <button type="button" className="tm-my-week-arrow" aria-label="다음 주" onClick={() => move(1)} {...gaClick('my_schedule', { option: 'next' })}>
              <ChevronRightIcon size={18} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
          {toggle}
          {query.isLoading ? (
            <TeamParticipationSkeleton label="내 일정 불러오는 중" />
          ) : query.isError ? (
            <ErrorState message="내 일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} />
          ) : rows.length === 0 ? (
            <div className="tm-my-week-empty">
              <p className="tm-text-caption" style={{ margin: 0 }}>이 주는 일정이 없어요</p>
              {thisWeek ? null : (
                <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={() => setAnchor(today)} {...gaClick('my_schedule', { option: 'this_week' })}>이번 주로</button>
              )}
            </div>
          ) : (
            <ul className="tm-my-rows">
              {rows.map((entry) => {
                const item = items?.find((row) => `schedule-${row.id}` === entry.key);
                if (!item || !entry.dateKey || !entry.startAt) return null;
                const cancelled = item.state === 'CANCELLED';
                const answer = myAnswer(entry);
                return (
                  <li key={entry.key}>
                    <Link className="tm-my-row tm-pressable" href={`/teams/${item.teamId}/schedules/${item.id}`}>
                      <span className="tm-my-row-body">
                        <span className="tm-text-label">
                          {WEEKDAY_LABELS[weekdayIndex(entry.dateKey)]} {formatKstTime(entry.startAt)} · {entry.title}
                        </span>
                        <span className="tm-text-caption">
                          {[
                            item.teamName,
                            TEAM_CALENDAR_KIND_LABEL[entry.kind],
                            cancelled ? '취소됨' : answer ? attendanceStatusLabel(answer) : null,
                          ].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
