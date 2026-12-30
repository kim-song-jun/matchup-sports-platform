'use client';

import { useState } from 'react';
import { CalendarIcon } from 'lucide-react';
import { addDays, addMonths, dayLabel, monthKeyOf, monthLabel, todayKey, weekdayIndex } from '@/components/teams/team-schedule-calendar.model';
import { useCompetitionMatchDates } from '@/hooks/use-competition-match-day';
import { gaClick } from '@/lib/click-analytics';
import type { CompetitionKind } from './competition-kind-segment';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import styles from './competition-period-picker.module.css';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
/** 오늘이 든 달에서 앞(종료를 볼 때는 뒤)으로 넘길 수 있는 달 수. */
const MONTH_SPAN = 11;

export function periodLabel(from: string | undefined, to: string | undefined): string | null {
  if (from && to) return from === to ? dayLabel(from) : `${dayLabel(from)} ~ ${dayLabel(to)}`;
  if (from) return `${dayLabel(from)}부터`;
  return to ? `${dayLabel(to)}까지` : null;
}

/**
 * 필터 시트의 기간. 첫 번째 누름은 시작하는 날, 두 번째는 끝나는 날이고 하루만 고르면 그날 하루다.
 * `past` 는 끝난 대회를 볼 때 — 지난 날짜만 고른다.
 */
export function CompetitionPeriodPicker({ kind, past, from, to, awaitingEnd, onChange }: {
  kind: CompetitionKind;
  past: boolean;
  from: string | undefined;
  to: string | undefined;
  awaitingEnd: boolean;
  onChange: (period: { from: string | undefined; to: string | undefined; awaitingEnd: boolean }) => void;
}) {
  const [open, setOpen] = useState(false);
  const label = awaitingEnd && from ? dayLabel(from) : periodLabel(from, to);
  return (
    <>
      <div className="tm-filter-chip-wrap">
        <button type="button" className={`tm-chip ${label ? '' : 'tm-chip-active'}`} aria-pressed={!label}
          onClick={() => onChange({ from: undefined, to: undefined, awaitingEnd: false })} {...gaClick('filter_chip', { option: 'period' })}>전체</button>
        <button type="button" className={`tm-chip tab-num ${label ? 'tm-chip-active' : ''}`} aria-expanded={open}
          onClick={() => setOpen(!open)} {...gaClick('filter_chip', { option: 'period' })}>
          <CalendarIcon size={16} aria-hidden="true" />{label ?? '달력에서 고르기'}
        </button>
      </div>
      {open ? <Calendar key={String(past)} {...{ kind, past, from, to, awaitingEnd, onChange }} /> : null}
    </>
  );
}

function Calendar({ kind, past, from, to, awaitingEnd, onChange }: Parameters<typeof CompetitionPeriodPicker>[0]) {
  const [today] = useState(() => todayKey(new Date()));
  const thisMonth = `${monthKeyOf(today)}-01`;
  const first = past ? addMonths(thisMonth, -MONTH_SPAN) : thisMonth;
  const last = past ? thisMonth : addMonths(thisMonth, MONTH_SPAN);
  const [month, setMonth] = useState(() => {
    const start = from ? `${monthKeyOf(from)}-01` : thisMonth;
    return start < first ? first : start > last ? last : start;
  });
  const { data } = useCompetitionMatchDates(kind, monthKeyOf(month));
  const matchDays = new Set(data?.dates);
  const days: string[] = [];
  for (let day = month; monthKeyOf(day) === monthKeyOf(month); day = addDays(day, 1)) days.push(day);
  const end = to ?? from;

  const pick = (day: string) => {
    if (awaitingEnd && from && day >= from) onChange({ from, to: day, awaitingEnd: false });
    else onChange({ from: day, to: undefined, awaitingEnd: true });
  };

  return (
    <div className={`${styles.calendar} tab-num`}>
      <div className={styles.head}>
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 달" disabled={month <= first} onClick={() => setMonth(addMonths(month, -1))}>
          <ChevronLeftIcon size={18} aria-hidden="true" />
        </button>
        <strong aria-live="polite">{monthLabel(month)}</strong>
        <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 달" disabled={month >= last} onClick={() => setMonth(addMonths(month, 1))}>
          <ChevronRightIcon size={18} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.grid} role="group" aria-label="기간 고르기">
        {WEEKDAYS.map((name) => <span key={name} className={styles.weekday} aria-hidden="true">{name}</span>)}
        {/* weekdayIndex 는 월요일 0 — 일요일 시작 칸 수로 옮긴다. */}
        {Array.from({ length: (weekdayIndex(month) + 1) % 7 }, (_, index) => <span key={`blank-${index}`} />)}
        {days.map((day) => {
          const disabled = past ? day > today : day < today;
          const isStart = day === from;
          const isEnd = Boolean(end) && day === end;
          const between = Boolean(from && end && day > from && day < end);
          const marked = !disabled && matchDays.has(day);
          return (
            <button key={day} type="button" disabled={disabled} aria-pressed={isStart || isEnd || between}
              aria-label={[dayLabel(day), day === today ? '오늘' : null, marked ? '경기 있음' : null].filter(Boolean).join(', ')}
              className={[styles.day, between && styles.between, isStart && end !== from && styles.start, isEnd && end !== from && styles.end,
                (isStart || isEnd) && styles.picked, day === today && styles.today, marked && styles.marked].filter(Boolean).join(' ')}
              onClick={() => pick(day)}>
              <span>{Number(day.slice(8))}</span>
            </button>
          );
        })}
      </div>
      <p className={styles.status} role="status">
        {!from ? '시작하는 날을 골라 주세요.' : awaitingEnd ? `${dayLabel(from)}부터예요. 끝나는 날을 골라 주세요.` : periodLabel(from, to)}
      </p>
    </div>
  );
}
