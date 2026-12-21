'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, Lock, X } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { ErrorState } from '@/components/v1-ui/primitives';
import { ChevronLeftIcon, ChevronRightIcon, PlusIcon } from '@/components/v1-ui/icons';
import { useTeamInternalMatches } from '@/hooks/use-team-internal-matches';
import { useV1SetMyScheduleAttendance, useV1TeamSchedules, useV1TeamUpcomingGames } from '@/hooks/use-v1-api';
import { rosterPermissionHint } from '@/lib/competition-status';
import { v1Keys } from '@/lib/query-keys';
import { formatKstTime } from '@/lib/date-utils';
import { UPCOMING_GAME_TIME_TBD } from '@/lib/upcoming-game-time';
import type { V1AttendanceStatus, V1ClientSettableAttendanceStatus, V1TeamScheduleListItem } from '@/types/api';
import {
  attendanceStatusLabel,
  attendanceSummaryText,
  isScheduleStaleConflict,
  mapScheduleErrorMessageUnlessGated,
  scheduleVisibilityLabel,
} from '@/components/team-schedules/team-schedules.view-model';
import { internalMatchScoreText } from '@/components/team-internal-matches/internal-match-score';
import { MyParticipationChip } from './my-participation-chip';
import { TeamParticipationSkeleton } from './team-detail-profile';
import { UPCOMING_GAME_STATUS_COLOR, upcomingGameLinks, upcomingGameRosterStatus } from './team-upcoming-game';
import {
  TEAM_CALENDAR_KINDS,
  TEAM_CALENDAR_KIND_HINT,
  TEAM_CALENDAR_KIND_LABEL,
  TEAM_CALENDAR_KIND_TONE,
  addDays,
  addMonths,
  answerableSchedule,
  countsOnCalendar,
  dayLabel,
  groupByDate,
  mergeTeamCalendarEntries,
  monthGrid,
  monthGridRange,
  monthKeyOf,
  monthLabel,
  myAnswer,
  rsvpClosedWithoutAnswer,
  todayKey,
  weekDays,
  weekTitle,
  weekdayIndex,
  WEEKDAY_LABELS,
  type TeamCalendarEntry,
  type TeamCalendarKind,
} from './team-schedule-calendar.model';

/**
 * 팀 상세 [일정] 탭 — E안(2026-12-03 사용자 확정): 기본은 한 주 날짜 줄, [달력 펼치기]로 한 달 달력.
 * 아래에는 고른 날의 일정(접힌 상태에선 이번 주 남은 일정까지)을 경기·훈련·이벤트·팀 내 경기 구분 없이 시각순으로 보인다.
 * 응답하지 않은 일정은 줄에서 바로 참석·불참을 고른다(서버가 목록에 내 응답을 싣는다 — PR #2665).
 * 결정: 취소된 일정은 흐린 줄 + "취소됨"(달력 점 없음) · 지난 날도 고를 수 있고 지난 일정은 응답 버튼 없이 ·
 * 운영진 [만들기]는 종류 고르는 시트(훈련·이벤트/자체전/팀매치) · 펼침 상태는 이 기기에 기억 · 친선 매치 칩은 "친선".
 */

const EXPANDED_STORAGE_KEY = 'tm-team-schedule-calendar-expanded';
const INTERNAL_MATCH_LIMIT = 50;
const SCHEDULE_LIMIT = 100;
/** 날짜 미정 경기는 처음엔 이만큼만 — 나머지는 [N개 더 보기]로 제자리에서 펼친다(2026-12-06 사용자 결정). */
const UNDATED_PREVIEW_LIMIT = 3;

/**
 * 달력을 펼쳤을 때 아래 목록에 무엇을 보일지 — 고른 날 · 이 달 응답 안 한 일정 · 날짜 미정 경기(2026-12-07 사용자 확정 C안).
 * 펼친 달력에서 날짜 미정 경기가 안 보이고(제보 6), 「응답 안 한 일정」을 눌러도 그 일정으로 갈 수 없던(제보 7) 것을 칩으로 푼다.
 */
type ListMode = 'day' | 'unanswered' | 'undated';

function readExpanded(): boolean {
  try {
    return window.localStorage.getItem(EXPANDED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function writeExpanded(value: boolean) {
  try {
    window.localStorage.setItem(EXPANDED_STORAGE_KEY, value ? '1' : '0');
  } catch {
    // 저장을 못 쓰는 환경(사생활 보호 창 등)이면 이번 방문에만 펼친다.
  }
}

export function TeamScheduleCalendar({
  teamId,
  canManageSchedules,
  canManageRosters,
  canManageInternalMatches,
  isMember = true,
  now: nowProp,
}: {
  teamId: string;
  canManageSchedules: boolean;
  canManageRosters: boolean;
  canManageInternalMatches: boolean;
  /**
   * 소속 팀원인지. 아니면(가입 전·비로그인) 서버가 공개 일정만 내려 주고, 경기·팀 내 경기 조회와 참석 응답은 팀원 몫이라 읽지도 묻지도 않는다
   * (2026-12-18 팀 상세 [홈·기록·정보] 개편 — 홈 달력은 팀원·비회원이 같은 화면을 쓴다).
   */
  isMember?: boolean;
  /** 시험용 — 오늘을 고정한다. */
  now?: Date;
}) {
  const now = useMemo(() => nowProp ?? new Date(), [nowProp]);
  const today = todayKey(now);
  const [selected, setSelected] = useState(today);
  const [expanded, setExpanded] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [listMode, setListMode] = useState<ListMode>('day');
  // 날짜를 고르면(달 넘기기·[오늘] 포함) 목록은 그 날로 돌아간다 — 달력에서 고른 날과 아래 목록이 어긋나지 않게.
  const selectDay = (day: string) => {
    setSelected(day);
    setListMode('day');
  };
  // 저장된 펼침 상태는 그린 뒤에 읽는다 — 서버 렌더는 늘 한 주라 처음부터 읽으면 수화가 어긋난다.
  useEffect(() => setExpanded(readExpanded()), []);

  const range = useMemo(() => monthGridRange(selected), [selected]);
  const filters = useMemo(() => ({ from: range.from, to: range.to, limit: SCHEDULE_LIMIT }), [range]);
  const schedulesQuery = useV1TeamSchedules(teamId, filters);
  const gamesQuery = useV1TeamUpcomingGames(teamId, { enabled: isMember });
  const internalQuery = useTeamInternalMatches(teamId, INTERNAL_MATCH_LIMIT, isMember);

  const entries = useMemo(
    () =>
      mergeTeamCalendarEntries({
        schedules: schedulesQuery.data?.items ?? [],
        // 경기·팀 내 경기 조회가 실패해도 팀 일정은 보인다(예전 섹션들도 실패를 조용히 넘겼다).
        games: gamesQuery.data?.items ?? [],
        internalMatches: internalQuery.data?.items ?? [],
        now,
      }),
    [schedulesQuery.data, gamesQuery.data, internalQuery.data, now],
  );
  const byDate = useMemo(() => groupByDate(entries), [entries]);
  const undatedGames = entries.filter((entry) => entry.dateKey === null);
  const hasGames = entries.some((entry) => entry.source === 'game');

  const toggleExpanded = () => {
    setListMode('day');
    setExpanded((value) => {
      writeExpanded(!value);
      return !value;
    });
  };

  const titleId = useId();
  const selectedEntries = byDate.get(selected) ?? [];
  // 이번 주 남은 일정은 고른 날과 상관없이 오늘이 든 주의 오늘 뒤 날짜다(2026-12-07 사용자 결정) — 고른 날은 위 묶음에 이미 있으니 뺀다.
  const restOfWeek = weekDays(today)
    .filter((day) => day > today && day !== selected)
    .flatMap((day) => byDate.get(day) ?? []);
  const monthKey = monthKeyOf(selected);
  const monthEntries = entries.filter((entry) => entry.dateKey !== null && monthKeyOf(entry.dateKey) === monthKey && countsOnCalendar(entry));
  const unansweredEntries = isMember ? monthEntries.filter((entry) => answerableSchedule(entry, now) !== null) : [];
  const unanswered = unansweredEntries.length;
  // 고른 칩의 목록이 비면(마지막 하나에 응답했거나 달을 바꿨을 때) 칩이 사라지니 고른 날로 돌아간다.
  const effectiveMode: ListMode =
    !expanded || (listMode === 'unanswered' && unanswered === 0) || (listMode === 'undated' && undatedGames.length === 0) ? 'day' : listMode;

  return (
    <section className="tm-team-cal" aria-labelledby={titleId}>
      <div className="tm-section-title" style={{ alignItems: 'center' }}>
        <h2 id={titleId} className="tm-text-body-lg" style={{ margin: 0 }}>팀 일정</h2>
        <div className="tm-team-cal-title-actions">
          {/* 운영진 [일정 만들기]는 제목 줄의 작은 버튼(A안, 2026-12-05) — 누르면 종류 고르는 시트. */}
          {canManageSchedules ? (
            <button type="button" className="tm-team-cal-create" aria-label="일정 만들기" aria-haspopup="dialog" onClick={() => setCreateOpen(true)}>
              <span className="tm-team-cal-create-pill tm-on-tint">
                <PlusIcon size={14} strokeWidth={2.6} aria-hidden="true" />
                만들기
              </span>
            </button>
          ) : null}
          {/* B안(2026-12-06): 두 버튼이 붙어 보이지 않게 간격과 얇은 세로선으로 가른다. */}
          {canManageSchedules ? <span className="tm-team-cal-title-sep" aria-hidden="true" /> : null}
          {isMember ? (
            <Link className="tm-team-detail-more-link" href={`/teams/${teamId}/schedules`} aria-label="팀 일정 전체 보기">
              전체
              <ChevronRightIcon size={16} strokeWidth={2} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      </div>

      {isMember ? null : <p className="tm-text-caption" style={{ margin: 0 }}>팀이 공개로 정한 일정만 보여요.</p>}

      {expanded ? (
        <MonthView selected={selected} today={today} byDate={byDate} onSelect={selectDay} help={<CalendarKindHelp />} />
      ) : (
        <WeekView selected={selected} today={today} byDate={byDate} onSelect={selectDay} help={<CalendarKindHelp />} />
      )}

      <div className="tm-team-cal-toggle">
        <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" aria-expanded={expanded} onClick={toggleExpanded}>
          {expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          {expanded ? '달력 접기' : '달력 펼치기'}
        </button>
      </div>

      {expanded ? (
        <>
          <p className="tm-text-caption tm-team-cal-month-count">{`${Number(monthKey.slice(5))}월 일정 ${monthEntries.length}개`}</p>
          <div className="tm-team-cal-list-chips" role="group" aria-label="아래 목록 고르기">
            <ListChip label={selected === today ? '오늘' : dayLabel(selected)} active={effectiveMode === 'day'} onClick={() => setListMode('day')} />
            {unanswered > 0 ? (
              <ListChip label="응답 안 한 일정" active={effectiveMode === 'unanswered'} count={unanswered} warn onClick={() => setListMode('unanswered')} />
            ) : null}
            {undatedGames.length > 0 ? (
              <ListChip label="날짜 미정 경기" active={effectiveMode === 'undated'} count={undatedGames.length} onClick={() => setListMode('undated')} />
            ) : null}
          </div>
        </>
      ) : null}

      <hr className="tm-team-cal-divider" />

      {schedulesQuery.isLoading ? (
        <TeamParticipationSkeleton label="팀 일정 불러오는 중" />
      ) : schedulesQuery.isError ? (
        <ErrorState message="팀 일정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." onRetry={() => void schedulesQuery.refetch()} />
      ) : (
        <>
          {effectiveMode === 'unanswered' ? (
            <DayBlock readOnly={!isMember} heading="응답 안 한 일정" showCount entries={unansweredEntries} teamId={teamId} canManageRosters={canManageRosters} now={now} showDate />
          ) : null}
          {effectiveMode === 'undated' ? (
            <DayBlock readOnly={!isMember} heading="날짜 미정 경기" showCount entries={undatedGames} teamId={teamId} canManageRosters={canManageRosters} now={now} />
          ) : null}
          {effectiveMode === 'day' ? (
            <DayBlock readOnly={!isMember}
              heading={selected === today ? `오늘 · ${dayLabel(selected)}` : dayLabel(selected)}
              isToday={selected === today}
              showCount
              entries={selectedEntries}
              teamId={teamId}
              canManageRosters={canManageRosters}
              now={now}
              empty={
                <div className="tm-card tm-on-tint tm-team-cal-empty">
                  <div className="tm-text-label">이 날은 일정이 없어요</div>
                  {canManageSchedules ? (
                    <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={`/teams/${teamId}/schedules/new?date=${selected}`}>
                      이 날 일정 만들기
                    </Link>
                  ) : null}
                </div>
              }
            />
          ) : null}
          {!expanded && restOfWeek.length > 0 ? (
            <DayBlock readOnly={!isMember} heading="이번 주 남은 일정" entries={restOfWeek} teamId={teamId} canManageRosters={canManageRosters} now={now} showDate />
          ) : null}
          {!expanded && undatedGames.length > 0 ? (
            <DayBlock readOnly={!isMember}
              heading="날짜 미정 경기"
              showCount
              limit={UNDATED_PREVIEW_LIMIT}
              entries={undatedGames}
              teamId={teamId}
              canManageRosters={canManageRosters}
              now={now}
            />
          ) : null}
          {hasGames && rosterPermissionHint(canManageRosters) ? (
            <p className="tm-text-caption" style={{ margin: 0 }}>{rosterPermissionHint(canManageRosters)}</p>
          ) : null}
        </>
      )}

      <BottomSheet open={createOpen} onClose={() => setCreateOpen(false)} title="만들기">
        <div className="tm-team-more-menu">
          <Link className="tm-list-row tm-pressable" href={`/teams/${teamId}/schedules/new`} data-sheet-exit onClick={() => setCreateOpen(false)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-label">훈련·이벤트</div>
              <div className="tm-text-caption">팀원에게 참석을 묻는 일정</div>
            </div>
            <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
          </Link>
          {canManageInternalMatches ? (
            <Link className="tm-list-row tm-pressable" href={`/teams/${teamId}/internal-matches/new`} data-sheet-exit onClick={() => setCreateOpen(false)}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="tm-text-label">팀 내 경기(자체전)</div>
                <div className="tm-text-caption">팀원을 나눠 뛴 경기 기록</div>
              </div>
              <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
            </Link>
          ) : null}
          {/* 팀매치는 운영 메뉴에서 이 시트로 옮겼다(2026-12-21) — 만들면 팀 일정에도 자동으로 오른다. */}
          <Link className="tm-list-row tm-pressable" href={`/team-matches/new/team?teamId=${encodeURIComponent(teamId)}`} data-sheet-exit onClick={() => setCreateOpen(false)}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="tm-text-label">
                팀매치 <span className="tm-badge tm-badge-blue" style={{ marginLeft: 4 }}>상대 팀 모집</span>
              </div>
              <div className="tm-text-caption">우리 팀 명의로 상대 팀을 구해요</div>
            </div>
            <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
          </Link>
        </div>
      </BottomSheet>
    </section>
  );
}

// ── 달력 ─────────────────────────────────────────────────────────────────────

type DayPickerProps = {
  selected: string;
  today: string;
  byDate: Map<string, TeamCalendarEntry[]>;
  onSelect: (day: string) => void;
  /** 제목 옆에 붙는 작은 안내(팀 상세의 점 색 안내 ?). 마이페이지 달력은 아래에 색 줄을 따로 둬서 쓰지 않는다. */
  help?: ReactNode;
};

function dayKinds(entries: readonly TeamCalendarEntry[] | undefined): TeamCalendarKind[] {
  const kinds = new Set<TeamCalendarKind>();
  for (const entry of entries ?? []) if (countsOnCalendar(entry)) kinds.add(entry.kind);
  return TEAM_CALENDAR_KINDS.filter((kind) => kinds.has(kind));
}

function DayButton({ day, selected, today, entries, outside, onSelect, compact }: {
  day: string;
  selected: boolean;
  today: boolean;
  entries: TeamCalendarEntry[] | undefined;
  outside?: boolean;
  onSelect: (day: string) => void;
  compact?: boolean;
}) {
  const kinds = dayKinds(entries);
  const count = (entries ?? []).filter(countsOnCalendar).length;
  const label = `${dayLabel(day)}${today ? ', 오늘' : ''}${count > 0 ? `, 일정 ${count}개` : ', 일정 없음'}`;
  const className = [
    'tm-team-cal-day',
    selected ? 'is-selected' : '',
    today ? 'is-today' : '',
    outside ? 'is-outside' : '',
    weekdayIndex(day) === 6 ? 'is-sunday' : '',
  ].filter(Boolean).join(' ');
  return (
    <button type="button" className={className} aria-pressed={selected} aria-label={label} onClick={() => onSelect(day)}>
      {compact ? null : <span className="tm-team-cal-day-week" aria-hidden="true">{WEEKDAY_LABELS[weekdayIndex(day)]}</span>}
      <span className="tm-team-cal-day-num tab-num" aria-hidden="true">{Number(day.slice(8))}</span>
      <span className="tm-team-cal-dots" aria-hidden="true">
        {kinds.slice(0, 3).map((kind) => (
          <span key={kind} className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[kind]}`} />
        ))}
      </span>
    </button>
  );
}

function WeekView({ selected, today, byDate, onSelect, help }: DayPickerProps) {
  const week = weekTitle(selected);
  return (
    <div className="tm-team-cal-picker">
      <div className="tm-team-cal-nav">
        <span className="tm-team-cal-nav-label" aria-live="polite">
          {week.title} <span className="tm-team-cal-nav-range tab-num">{week.range}</span>
          {help}
        </span>
        <div className="tm-team-cal-nav-buttons">
          {selected !== today ? (
            <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral tm-team-cal-today" onClick={() => onSelect(today)}>오늘</button>
          ) : null}
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 주" onClick={() => onSelect(addDays(selected, -7))}>
            <ChevronLeftIcon size={20} aria-hidden="true" />
          </button>
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 주" onClick={() => onSelect(addDays(selected, 7))}>
            <ChevronRightIcon size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="tm-team-cal-week" role="group" aria-label="날짜 고르기">
        {weekDays(selected).map((day) => (
          <DayButton key={day} day={day} selected={day === selected} today={day === today} entries={byDate.get(day)} onSelect={onSelect} />
        ))}
      </div>
    </div>
  );
}

export function MonthView({ selected, today, byDate, onSelect, help }: DayPickerProps) {
  const month = monthKeyOf(selected);
  return (
    <div className="tm-team-cal-picker">
      <div className="tm-team-cal-nav">
        <span className="tm-team-cal-nav-label" aria-live="polite">
          {monthLabel(selected)}
          {help}
        </span>
        <div className="tm-team-cal-nav-buttons">
          {selected !== today ? (
            <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral tm-team-cal-today" onClick={() => onSelect(today)}>오늘</button>
          ) : null}
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 달" onClick={() => onSelect(addMonths(selected, -1))}>
            <ChevronLeftIcon size={20} aria-hidden="true" />
          </button>
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 달" onClick={() => onSelect(addMonths(selected, 1))}>
            <ChevronRightIcon size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="tm-team-cal-month" role="group" aria-label="날짜 고르기">
        {WEEKDAY_LABELS.map((label) => (
          <span key={label} className="tm-team-cal-weekday" aria-hidden="true">{label}</span>
        ))}
        {monthGrid(selected).map((day) => (
          <DayButton
            key={day}
            day={day}
            selected={day === selected}
            today={day === today}
            outside={monthKeyOf(day) !== month}
            entries={byDate.get(day)}
            onSelect={onSelect}
            compact
          />
        ))}
      </div>
    </div>
  );
}

/** 펼친 달력 아래 목록을 고르는 칩. 개수는 글자로 함께 읽힌다("응답 안 한 일정 2개"). */
function ListChip({ label, active, count, warn, onClick }: {
  label: string;
  active: boolean;
  count?: number;
  /** 응답 안 한 일정 — 고르지 않았을 때도 개수를 주황 글자로 눈에 띄게 한다. */
  warn?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`tm-chip${active ? ' tm-chip-active' : ''}`}
      aria-pressed={active}
      aria-label={count !== undefined ? `${label} ${count}개` : label}
      onClick={onClick}
    >
      {label}
      {count !== undefined ? (
        <span className={`tab-num tm-team-cal-chip-count${warn && !active ? ' is-warn' : ''}`} aria-hidden="true">
          {count}
        </span>
      ) : null}
    </button>
  );
}

/**
 * 달력 점 색 안내 — 제목 옆 [?]. 마우스를 올리거나 누르면 어떤 색이 어떤 일정인지 말풍선으로 보인다(2026-12-18 사용자 확정).
 * 점 색 줄을 달력 아래에 늘 펼쳐 두던 것을 이 버튼 하나로 줄였다. 말풍선은 한 번 더 누르거나 바깥을 누르거나 Esc 로 닫는다.
 */
function CalendarKindHelp() {
  const [pinned, setPinned] = useState(false);
  const [hovering, setHovering] = useState(false);
  const popId = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!pinned) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setPinned(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPinned(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pinned]);
  const shown = pinned || hovering;
  return (
    <span ref={wrapRef} className="tm-team-cal-help" onMouseEnter={() => setHovering(true)} onMouseLeave={() => setHovering(false)}>
      <button
        type="button"
        className="tm-my-cal-help tm-tap-44"
        aria-label="일정 색 안내"
        aria-expanded={shown}
        aria-controls={shown ? popId : undefined}
        onClick={() => {
          if (pinned) setHovering(false);
          setPinned((value) => !value);
        }}
      >
        ?
      </button>
      {shown ? (
        <div id={popId} className="tm-team-cal-help-pop" role="region" aria-label="달력 점 색 안내">
          <div className="tm-team-cal-help-title">달력 점 색 안내</div>
          <ul className="tm-team-cal-help-list">
            {TEAM_CALENDAR_KINDS.map((kind) => (
              <li key={kind}>
                <span className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[kind]}`} aria-hidden="true" />
                <b>{TEAM_CALENDAR_KIND_LABEL[kind]}</b>
                <span>{TEAM_CALENDAR_KIND_HINT[kind]}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </span>
  );
}

export function Legend() {
  return (
    <ul className="tm-team-cal-legend" aria-label="일정 종류 색">
      {TEAM_CALENDAR_KINDS.map((kind) => (
        <li key={kind}>
          <span className={`tm-team-cal-dot tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[kind]}`} aria-hidden="true" />
          {TEAM_CALENDAR_KIND_LABEL[kind]}
        </li>
      ))}
    </ul>
  );
}

// ── 목록 ─────────────────────────────────────────────────────────────────────

export function DayBlock({
  heading,
  isToday,
  showCount,
  entries,
  teamId,
  canManageRosters,
  now,
  empty,
  showDate,
  limit,
  teamOf,
  readOnly,
}: {
  heading: string;
  isToday?: boolean;
  /** 제목 오른쪽에 일정 개수("2개")를 둔다 — 고른 날 묶음에만. */
  showCount?: boolean;
  entries: TeamCalendarEntry[];
  teamId: string;
  canManageRosters: boolean;
  now: Date;
  empty?: ReactNode;
  showDate?: boolean;
  /** 처음엔 이만큼만 보이고 나머지는 [N개 더 보기]로 제자리에서 펼친다. */
  limit?: number;
  /** 여러 팀의 일정을 섞어 보일 때(마이페이지) 줄마다 그 팀의 id 와 이름. */
  teamOf?: (entry: TeamCalendarEntry) => { teamId: string; teamName: string | null };
  /** 팀원이 아니면 참석 응답 버튼·응답 마감 안내를 그리지 않는다. */
  readOnly?: boolean;
}) {
  const headingId = useId();
  const listId = useId();
  const [showAll, setShowAll] = useState(false);
  const hiddenCount = limit === undefined ? 0 : Math.max(0, entries.length - limit);
  const visible = hiddenCount > 0 && !showAll ? entries.slice(0, limit) : entries;
  return (
    <section className="tm-team-cal-day-block" aria-labelledby={headingId}>
      <div className="tm-team-cal-day-head">
        <h3 id={headingId} className={`tm-team-cal-day-heading${isToday ? ' is-today' : ''}`}>{heading}</h3>
        {showCount && entries.length > 0 ? <span className="tm-text-caption tab-num">{`${entries.length}개`}</span> : null}
      </div>
      {entries.length === 0 ? (
        empty ?? null
      ) : (
        <ul id={listId} className="tm-team-cal-list">
          {visible.map((entry) => (
            <li key={entry.key} className={`tm-team-cal-row${isMuted(entry) ? ' is-muted' : ''}`}>
              <span className={`tm-team-cal-row-bar tm-team-cal-dot-${TEAM_CALENDAR_KIND_TONE[entry.kind]}`} aria-hidden="true" />
              <div className="tm-team-cal-row-body">
                <EntryRow entry={entry} teamId={teamOf?.(entry).teamId ?? teamId} teamName={teamOf?.(entry).teamName} canManageRosters={canManageRosters} now={now} showDate={showDate} readOnly={readOnly} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {hiddenCount > 0 ? (
        <button
          type="button"
          className="tm-btn tm-btn-sm tm-btn-ghost tm-team-cal-more"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? '접기' : `${heading} ${hiddenCount}개 더 보기`}
          {showAll ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
        </button>
      ) : null}
    </section>
  );
}

function isMuted(entry: TeamCalendarEntry): boolean {
  return entry.source === 'schedule' && entry.state === 'CANCELLED';
}

function timeText(entry: TeamCalendarEntry, showDate?: boolean): string {
  if (entry.startAt === null) return UPCOMING_GAME_TIME_TBD;
  const start = formatKstTime(entry.startAt);
  const time = entry.source === 'schedule' ? `${start}–${formatKstTime(entry.schedule.endAt)}` : start;
  return showDate && entry.dateKey ? `${dayLabel(entry.dateKey)} ${time}` : time;
}

/** 둘째 줄 — "17:00–19:00 · 친선 · 완료 · 참석 1명". 조각마다 따로 감싸 종류·상태 글자를 각각 찾을 수 있게 한다. */
function MetaLine({ parts }: { parts: Array<ReactNode | null | false | undefined> }) {
  const shown = parts.filter((part): part is ReactNode => part !== null && part !== false && part !== undefined && part !== '');
  return (
    <div className="tm-team-cal-row-meta">
      {shown.map((part, index) => (
        <span key={index}>
          {index > 0 ? <span aria-hidden="true">{' · '}</span> : null}
          {part}
        </span>
      ))}
    </div>
  );
}

const ANSWER_TONE: Record<V1AttendanceStatus, 'green' | 'red' | 'grey' | 'orange'> = {
  GOING: 'green',
  NOT_GOING: 'red',
  MAYBE: 'grey',
  WAITLISTED: 'orange',
};

/** 첫 줄 오른쪽 내 응답 배지 — 글자(참석·불참 등)와 색을 함께 쓴다. 친선도 같은 말을 쓴다(2026-12-07 이름 통일). */
function AnswerBadge({ answer }: { answer: V1AttendanceStatus }) {
  return (
    <span className={`tm-badge tm-badge-sm tm-badge-${ANSWER_TONE[answer]} tm-team-cal-row-answer`}>
      <span className="sr-only">내 응답 · </span>
      {attendanceStatusLabel(answer)}
    </span>
  );
}

function RowHead({ title, struck, trailing }: { title: string; struck?: boolean; trailing?: ReactNode }) {
  return (
    <div className="tm-team-cal-row-head">
      <span className={`tm-team-cal-row-title${struck ? ' tm-team-cal-strike' : ''}`}>{title}</span>
      {trailing ?? null}
    </div>
  );
}

function EntryRow({ entry, teamId, teamName, canManageRosters, now, showDate, readOnly }: {
  entry: TeamCalendarEntry;
  teamId: string;
  teamName?: string | null;
  canManageRosters: boolean;
  now: Date;
  showDate?: boolean;
  readOnly?: boolean;
}) {
  const answerable = readOnly ? null : answerableSchedule(entry, now);
  const closed = readOnly ? false : rsvpClosedWithoutAnswer(entry, now);
  const answer = myAnswer(entry);
  const kindLabel = TEAM_CALENDAR_KIND_LABEL[entry.kind];

  if (entry.source === 'internal') {
    return (
      <Link className="tm-team-cal-row-link tm-pressable" href={`/teams/${teamId}/internal-matches/${entry.match.id}`}>
        <RowHead title={entry.title} trailing={<span className="tm-team-cal-row-score tab-num">{internalMatchScoreText(entry.match)}</span>} />
        <MetaLine
          parts={[
            timeText(entry, showDate),
            kindLabel,
            entry.match.viewerSideNumber ? `내 팀 ${entry.match.viewerSideNumber}팀` : null,
          ]}
        />
      </Link>
    );
  }

  if (entry.source === 'game') {
    const status = upcomingGameRosterStatus(entry.game);
    const links = upcomingGameLinks(teamId, entry.game, canManageRosters);
    const detail = links.find((link) => link.label === '경기 상세');
    const actions = links.filter((link) => link !== detail);
    const body = (
      <>
        <RowHead title={entry.title} trailing={answer ? <AnswerBadge answer={answer} /> : null} />
        <MetaLine parts={[timeText(entry, showDate), kindLabel, entry.game.opponentName !== null ? entry.game.title : null]} />
      </>
    );
    return (
      <>
        {detail ? (
          <Link className="tm-team-cal-row-link tm-pressable" href={detail.href} aria-label={`${entry.title} 경기 상세`}>{body}</Link>
        ) : (
          <div className="tm-team-cal-row-link">{body}</div>
        )}
        {/* 응답 전에는 응답만 보인다 — 참석·불참·명단·전술 버튼이 한꺼번에 나오면 무엇부터 할지 헷갈린다(2026-12-07 사용자 결정).
            응답하면(또는 응답을 받지 않는 경기면) 내 출전·명단 상태와 명단·전술 입구가 나온다. */}
        {answerable ? (
          <AnswerButtons teamId={teamId} schedule={answerable} title={entry.title} />
        ) : (
          <>
            <div className="tm-team-cal-row-status">
              {entry.game.viewerParticipating ? <MyParticipationChip /> : null}
              <span className="tm-text-caption" style={{ fontWeight: 700, color: UPCOMING_GAME_STATUS_COLOR[status.tone] }}>{status.text}</span>
            </div>
            {closed ? <RsvpClosedNote /> : null}
            <div className="tm-team-cal-actions">
              {actions.map((link) => (
                <Link key={link.label} className="tm-btn tm-btn-sm tm-btn-neutral" href={link.href} aria-label={`${entry.title} ${link.label}`}>
                  {link.label}
                </Link>
              ))}
              <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={`/teams/${teamId}/tactics/${entry.game.gameId}`} aria-label={`${entry.title} 전술`}>
                전술
              </Link>
            </div>
          </>
        )}
      </>
    );
  }

  const schedule = entry.schedule;
  const summary = attendanceSummaryText(schedule.goingCount, schedule.waitlistedCount, schedule.capacity);
  const cancelled = entry.state === 'CANCELLED';
  const done = entry.state === 'COMPLETED' || (entry.state === 'SCHEDULED' && entry.ended);
  return (
    <>
      <Link className="tm-team-cal-row-link tm-pressable" href={`/teams/${teamId}/schedules/${schedule.id}`}>
        <RowHead
          title={entry.title}
          struck={cancelled}
          trailing={answer && !cancelled ? <AnswerBadge answer={answer} /> : null}
        />
        <MetaLine
          parts={[
            timeText(entry, showDate),
            teamName,
            kindLabel,
            // 공개 일정은 표시 없이 두고, "팀 내 공개"·"비공개"만 작게 알린다(2026-12-18). 경기·팀 내 경기는 공개 범위 개념이 없다.
            schedule.visibility === 'PUBLIC' ? null : <span className="tm-team-cal-row-visibility">{schedule.visibility === 'PRIVATE' ? <Lock size={12} strokeWidth={2.4} aria-hidden="true" /> : null}{scheduleVisibilityLabel(schedule.visibility)}</span>,
            cancelled ? <span className="tm-team-cal-row-cancelled">취소됨</span> : null,
            done ? '완료' : null,
            summary,
          ]}
        />
      </Link>
      {answerable ? <AnswerButtons teamId={teamId} schedule={answerable} title={entry.title} /> : null}
      {closed ? <RsvpClosedNote /> : null}
    </>
  );
}

/** 응답하지 않았는데 참석 신청 마감이 지난 일정 — 버튼 없이 사유만. 바꿀 일이 있으면 상세에서 운영진에게 묻는다. */
function RsvpClosedNote() {
  return (
    <div className="tm-team-cal-row-status">
      <span className="tm-text-caption" style={{ fontWeight: 700 }}>응답 마감</span>
      <span className="tm-text-caption">투표 마감이 지났어요</span>
    </div>
  );
}

/**
 * 응답하지 않은 일정의 응답 상자 — 「참석할 수 있어요?」와 같은 무게의 [✓ 참석]·[✕ 불참] 두 칸(2026-12-07 사용자 확정 시안).
 * 어느 쪽도 먼저 칠하지 않아 고르기 전에 이미 고른 것처럼 보이지 않는다. 상자가 곧 "응답 전"이라 따로 배지를 두지 않는다.
 * 친선도 같은 말(참석·불참)을 쓴다. 응답이 없으니 출석 행 버전은 0 이다.
 */
export function AnswerButtons({ teamId, schedule, title, compact }: {
  teamId: string;
  schedule: V1TeamScheduleListItem;
  title: string;
  /** 마이 「지금 처리할 것」 — 질문 상자 없이 줄 오른쪽에 [불참][참석] 두 버튼만(2026-12-11 마이 B안). */
  compact?: boolean;
}) {
  const mutation = useV1SetMyScheduleAttendance(teamId, schedule.id);
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const questionId = useId();
  const answer = (status: V1ClientSettableAttendanceStatus) => {
    setError(null);
    mutation.mutate(
      { status, expectedVersion: 0 },
      {
        onError: (err) => {
          setError(mapScheduleErrorMessageUnlessGated(err, '응답을 보내지 못했어요. 다시 시도해 주세요.'));
          // 다른 기기에서 먼저 응답해 목록이 낡았으면(버전 충돌 등) 목록을 다시 읽어 줄을 "내 응답"으로 바꾼다 —
          // 그대로 두면 버전 0 으로 같은 실패를 되풀이한다.
          if (isScheduleStaleConflict(err)) {
            void queryClient.invalidateQueries({ queryKey: [...v1Keys.team(teamId), 'schedules'] });
            // 마이페이지 달력은 내 일정(`/me/schedule`)을 읽는다.
            void queryClient.invalidateQueries({ queryKey: [...v1Keys.all, 'me', 'schedule'] });
          }
        },
      },
    );
  };
  const button = (status: V1ClientSettableAttendanceStatus, tone: 'neutral' | 'primary', icon?: ReactNode) => (
    <button
      type="button"
      className={`tm-btn tm-btn-sm tm-btn-${tone}`}
      disabled={mutation.isPending}
      aria-label={`${title} ${attendanceStatusLabel(status)}`}
      onClick={() => answer(status)}
    >
      {icon}
      {attendanceStatusLabel(status)}
    </button>
  );
  const errorText = error ? <p className="tm-text-caption tm-team-cal-answer-error" role="alert">{error}</p> : null;
  if (compact) {
    return (
      <div className="tm-my-answer" role="group" aria-label={`${title} 참석 응답`}>
        {button('NOT_GOING', 'neutral')}
        {button('GOING', 'primary')}
        {errorText}
      </div>
    );
  }
  return (
    <div className="tm-team-cal-ask" role="group" aria-labelledby={questionId}>
      <p id={questionId} className="tm-text-label tm-team-cal-ask-question">참석할 수 있어요?</p>
      <div className="tm-team-cal-answer">
        {button('GOING', 'neutral', <Check size={16} strokeWidth={2.4} aria-hidden="true" />)}
        {button('NOT_GOING', 'neutral', <X size={16} strokeWidth={2.4} aria-hidden="true" />)}
        {errorText}
      </div>
    </div>
  );
}
