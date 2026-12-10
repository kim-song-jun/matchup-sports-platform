'use client';

import Link from 'next/link';
import { useId, useMemo, useState } from 'react';
import { Card, ErrorState } from '@/components/v1-ui/primitives';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { DayBlock, Legend, MonthView } from '@/components/teams/team-schedule-calendar';
import {
  dayLabel,
  groupByDate,
  mergeTeamCalendarEntries,
  monthGridRange,
  todayKey,
  type TeamCalendarEntry,
} from '@/components/teams/team-schedule-calendar.model';
import { TeamParticipationSkeleton } from '@/components/teams/team-detail-profile';
import { useV1MySchedule } from '@/hooks/use-v1-api';

// ponytail: 보이는 달력 한 장에서 100건(서버 상한)까지. 넘는 사용자가 생기면 커서로 이어 읽는다.
const LIMIT = 100;
const UPCOMING_COUNT = 2;

/** 마이페이지의 월 달력 — 내가 속한 모든 팀의 일정(`/me/schedule`). 달력과 줄은 팀 상세 [일정] 탭 것을 같이 쓴다. */
export function MyScheduleCalendarCard({ now: nowProp }: { /** 시험용 — 오늘을 고정한다. */ now?: Date }) {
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
  const teamOf = (entry: TeamCalendarEntry) => {
    const item = items?.find((row) => `schedule-${row.id}` === entry.key);
    return { teamId: item?.teamId ?? '', teamName: item?.teamName ?? null };
  };
  const titleId = useId();
  const helpId = useId();
  const [helpOpen, setHelpOpen] = useState(false);
  const listProps = { teamId: '', teamOf, canManageRosters: false, now };

  return (
    <div className="tm-my-cal">
      <Card pad={16}>
        <section className="tm-team-cal" aria-labelledby={titleId}>
          <div className="tm-section-title" style={{ alignItems: 'center' }}>
            <h2 id={titleId} className="tm-text-body-lg">내 일정</h2>
            <button
              type="button"
              className="tm-my-cal-help"
              aria-label="내 일정 설명"
              aria-expanded={helpOpen}
              aria-controls={helpId}
              onClick={() => setHelpOpen((open) => !open)}
            >
              ?
            </button>
            <Link className="tm-team-detail-more-link" href="/my/schedule" aria-label="내 일정 전체 보기">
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
          <div className="tm-my-cal-body">
            <div className="tm-my-cal-col">
              <MonthView selected={selected} today={today} byDate={byDate} onSelect={setSelected} />
            </div>
            <div className="tm-my-cal-col">
              {query.isLoading ? (
                <TeamParticipationSkeleton label="내 일정 불러오는 중" />
              ) : query.isError ? (
                <ErrorState message="내 일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} />
              ) : (
                <>
                  <DayBlock
                    {...listProps}
                    heading={selected === today ? `오늘 · ${dayLabel(selected)}` : dayLabel(selected)}
                    isToday={selected === today}
                    showCount
                    entries={byDate.get(selected) ?? []}
                    empty={<p className="tm-text-caption" style={{ margin: 0 }}>이 날은 일정이 없어요</p>}
                  />
                  {upcoming.length > 0 ? (
                    <div className="tm-my-cal-upcoming">
                      <DayBlock {...listProps} heading="다가오는 일정" entries={upcoming} showDate />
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
