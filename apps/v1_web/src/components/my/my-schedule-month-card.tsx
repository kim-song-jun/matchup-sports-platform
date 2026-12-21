'use client';

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import { Card, ErrorState } from '@/components/v1-ui/primitives';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { MonthView } from '@/components/teams/team-schedule-calendar';
import { Legend } from '@/components/teams/team-calendar-legend';
import {
  TEAM_CALENDAR_KIND_LABEL,
  TEAM_CALENDAR_KIND_TONE,
  dayLabel,
  groupByDate,
  mergeTeamCalendarEntries,
  monthGridRange,
  myAnswer,
  todayKey,
  type TeamCalendarEntry,
} from '@/components/teams/team-schedule-calendar.model';
import { attendanceStatusLabel } from '@/components/team-schedules/team-schedules.view-model';
import { TeamParticipationSkeleton } from '@/components/teams/team-participation-skeleton';
import { useV1MySchedule } from '@/hooks/use-v1-api';
import { formatKstTime } from '@/lib/date-utils';
import { gaClick } from '@/lib/click-analytics';

// ponytail: 보이는 달력 한 장에서 100건(서버 상한)까지. 넘는 사용자가 생기면 커서로 이어 읽는다.
const LIMIT = 100;
const UPCOMING_COUNT = 2;

/** 넓은 화면(PC 웹)의 마이페이지 월 달력. 왼쪽에서 날짜를 고르면 오른쪽에 그날과 다가오는 일정이 나온다. */
export function MyScheduleMonthCard({ now: nowProp, reveal }: { /** 시험용 — 오늘을 고정한다. */ now?: Date; reveal: boolean }) {
  const now = useMemo(() => nowProp ?? new Date(), [nowProp]);
  const today = todayKey(now);
  const [selected, setSelected] = useState(today);
  const range = useMemo(() => monthGridRange(selected), [selected]);
  const query = useV1MySchedule({ from: range.from, to: range.to, limit: LIMIT });
  const items = query.data?.items;

  const entries = useMemo(
    () => mergeTeamCalendarEntries({ schedules: items ?? [], games: [], internalMatches: [], now }),
    [items, now],
  );
  const byDate = useMemo(() => groupByDate(entries), [entries]);
  // 지난 날을 골라도 "다가오는"은 앞으로의 예정만 — 끝났거나 완료·취소된 일정은 뺀다.
  const upcoming = entries
    .filter((entry) => entry.dateKey !== null && entry.dateKey > selected
      && entry.source === 'schedule' && entry.state === 'SCHEDULED' && !entry.ended)
    .slice(0, UPCOMING_COUNT);
  const dayEntries = byDate.get(selected) ?? [];
  const row = (entry: TeamCalendarEntry, withDate?: boolean) => {
    const item = items?.find((candidate) => `schedule-${candidate.id}` === entry.key);
    if (!item || !entry.dateKey || !entry.startAt) return null;
    const answer = myAnswer(entry);
    return (
      <li key={entry.key}>
        <Link className="tm-my-row tm-pressable" href={`/teams/${item.teamId}/schedules/${item.id}`}>
          <span className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[entry.kind]}`} aria-hidden="true" />
          <span className="tm-my-row-body">
            <span className="tm-text-label">{entry.title}</span>
            <span className="tm-text-caption">
              {[
                `${withDate ? `${dayLabel(entry.dateKey)} ` : ''}${formatKstTime(entry.startAt)}`,
                item.teamName,
                TEAM_CALENDAR_KIND_LABEL[entry.kind],
                item.state === 'CANCELLED' ? '취소됨' : answer ? attendanceStatusLabel(answer) : null,
              ].filter(Boolean).join(' · ')}
            </span>
          </span>
          <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
        </Link>
      </li>
    );
  };
  const titleId = useId();
  const helpId = useId();
  const [helpOpen, setHelpOpen] = useState(false);

  if (!reveal) return null;
  return (
    <div className="tm-my-month">
      <Card pad={20}>
        <section className="tm-team-cal" aria-labelledby={titleId}>
          <div className="tm-my-block-head">
            <h2 id={titleId} className="tm-text-body-lg">내 일정</h2>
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
              전체
              <ChevronRightIcon size={16} strokeWidth={2} aria-hidden="true" />
            </Link>
          </div>
          {helpOpen ? (
            <div id={helpId} className="tm-my-cal-help-panel" role="note">
              <p className="tm-text-caption" style={{ margin: 0 }}>
                내가 속한 모든 팀의 일정을 한 달 단위로 보여줘요. 날짜 아래 점은 일정 종류예요.
              </p>
              <Legend />
            </div>
          ) : null}
          <div className="tm-my-month-body">
            <div>
              <MonthView selected={selected} today={today} byDate={byDate} onSelect={setSelected} />
            </div>
            <div className="tm-my-month-side">
              {query.isLoading ? (
                <TeamParticipationSkeleton label="내 일정 불러오는 중" />
              ) : query.isError ? (
                <ErrorState message="내 일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} />
              ) : (
                <>
                  <div>
                    <h3 className="tm-text-label tm-my-month-today">
                      {selected === today ? `오늘 · ${dayLabel(selected)}` : dayLabel(selected)}
                    </h3>
                    {dayEntries.length > 0 ? (
                      <ul className="tm-my-rows">{dayEntries.map((entry) => row(entry))}</ul>
                    ) : (
                      <p className="tm-text-caption">이 날은 일정이 없어요</p>
                    )}
                  </div>
                  {upcoming.length > 0 ? (
                    <div>
                      <h3 className="tm-text-label">다가오는 일정</h3>
                      <ul className="tm-my-rows">{upcoming.map((entry) => row(entry, true))}</ul>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </section>
      </Card>
    </div>
  );
}
