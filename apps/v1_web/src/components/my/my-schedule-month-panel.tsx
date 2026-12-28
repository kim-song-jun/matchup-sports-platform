'use client';

import { useMemo, type ReactNode } from 'react';
import { ErrorState } from '@/components/v1-ui/primitives';
import { MonthView } from '@/components/teams/team-schedule-calendar';
import { groupByDate, mergeTeamCalendarEntries } from '@/components/teams/team-schedule-calendar.model';
import { TeamParticipationSkeleton } from '@/components/teams/team-participation-skeleton';
import { MyScheduleDay } from './my-schedule-day';
import { useMyMonthSchedule } from './use-my-month-schedule';

/**
 * 폰 마이페이지에서 [달력 펼치기]를 눌렀을 때의 한 달 달력(2026-12-22 사용자 확정 A안 — 팀 일정 달력과 같은 모양).
 * 달력에서 날짜를 고르면 아래에 그날 일정이 나온다. 접기 버튼은 달력과 목록 사이에 둔다(`toggle`).
 * 펼칠 때만 불러오는 덩어리라, 접힌 채로 쓰는 폰은 월 달력 코드를 받지 않는다.
 */
export function MyScheduleMonthPanel({ now, today, selected, onSelect, toggle }: {
  now: Date;
  /** 오늘(KST 날짜 키). */
  today: string;
  /** 고른 날 — 접은 한 주 줄과 같은 값이라 접고 펼쳐도 유지된다. */
  selected: string;
  onSelect: (day: string) => void;
  /** 달력과 목록 사이에 그릴 접기 버튼. */
  toggle: ReactNode;
}) {
  const query = useMyMonthSchedule(selected);
  const items = query.data?.items;
  const entries = useMemo(
    () => mergeTeamCalendarEntries({ schedules: items ?? [], games: [], internalMatches: [], now }),
    [items, now],
  );
  const byDate = useMemo(() => groupByDate(entries), [entries]);
  const dayEntries = byDate.get(selected) ?? [];

  return (
    <>
      <div className="tm-my-month-panel">
        <MonthView selected={selected} today={today} byDate={byDate} onSelect={onSelect} />
      </div>
      {toggle}
      {query.isLoading ? (
        <TeamParticipationSkeleton label="내 일정 불러오는 중" />
      ) : query.isError ? (
        <ErrorState message="내 일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} />
      ) : (
        <MyScheduleDay selected={selected} today={today} entries={dayEntries} items={items} />
      )}
    </>
  );
}
