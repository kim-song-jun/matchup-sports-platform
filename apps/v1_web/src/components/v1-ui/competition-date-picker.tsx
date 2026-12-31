'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DateStrip } from '@/components/browse/date-strip';
import { addDays, addMonths, dayLabel, monthKeyOf, monthLabel, todayKey, weekdayIndex } from '@/components/teams/team-schedule-calendar.model';
import { useV1AllTournaments } from '@/hooks/use-v1-api';
import { trackControl } from '@/lib/click-analytics';
import type { CompetitionDiscoveryFilters } from '@/lib/competition-discovery';
import { ChevronLeftIcon, ChevronRightIcon } from './icons';
import styles from './competition-date-picker.module.css';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
/** 오늘이 든 달에서 앞으로 넘길 수 있는 달 수. */
const MONTH_SPAN = 11;

/**
 * 홈과 같은 날짜 줄. 하루를 고르면 그날이 기간에 든 대회·리그만 남고, 「전체」는 날짜를 푼다.
 * 점은 시작하는 날에만 찍는다 — 기간 내내 찍으면 긴 리그 때문에 모든 날에 점이 생긴다.
 */
export function CompetitionDatePicker({ filters, calendarOpen, onCalendarOpen, picked, onPick }: {
  filters: CompetitionDiscoveryFilters;
  calendarOpen: boolean;
  onCalendarOpen: (open: boolean) => void;
  /** 날짜를 고르면 목록과 함께 다시 마운트된다. 방금 누른 자리로 초점을 되돌릴지 그 밖에서 기억한다. */
  picked: RefObject<boolean>;
  onPick: (day: string | undefined) => void;
}) {
  const [today] = useState(() => todayKey(new Date()));
  const value = filters.dateFrom;
  const { data } = useV1AllTournaments({ ...filters, dateFrom: today, dateTo: undefined });
  const marked = new Set((data ?? []).flatMap((item) => item.scheduledAt ? [todayKey(new Date(item.scheduledAt))] : []));
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const day = rootRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    const strip = day?.parentElement;
    if (day && strip && !calendarOpen) strip.scrollLeft = day.offsetLeft - strip.offsetLeft - (strip.clientWidth - day.clientWidth) / 2;
    if (picked.current) (day ?? rootRef.current?.querySelector<HTMLElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
    picked.current = false;
  }, [calendarOpen, picked, value]);

  const pick = (day: string | null) => {
    if ((day ?? undefined) === value) return;
    trackControl('filter_chip', { option: 'period' });
    picked.current = true;
    onPick(day ?? undefined);
  };
  const toggleCalendar = (open: boolean) => {
    picked.current = true;
    onCalendarOpen(open);
  };
  return (
    <div ref={rootRef} className={styles.root}>
      {calendarOpen
        ? <Calendar today={today} value={value} marked={marked} onPick={pick} onClose={() => toggleCalendar(false)} />
        : <DateStrip value={value ?? null} onChange={pick} marked={marked} withAll onOpenCalendar={() => toggleCalendar(true)} />}
    </div>
  );
}

function Calendar({ today, value, marked, onPick, onClose }: {
  today: string;
  value: string | undefined;
  marked: ReadonlySet<string>;
  onPick: (day: string) => void;
  onClose: () => void;
}) {
  const first = `${monthKeyOf(today)}-01`;
  const last = addMonths(first, MONTH_SPAN);
  const [month, setMonth] = useState(() => {
    const start = value ? `${monthKeyOf(value)}-01` : first;
    return start < first ? first : start > last ? last : start;
  });
  const days: string[] = [];
  for (let day = month; monthKeyOf(day) === monthKeyOf(month); day = addDays(day, 1)) days.push(day);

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
        <button type="button" className={`tm-btn tm-btn-sm tm-btn-neutral ${styles.close}`} onClick={onClose}>달력 닫기</button>
      </div>
      <div className={styles.grid} role="group" aria-label="날짜 고르기">
        {WEEKDAYS.map((name) => <span key={name} className={styles.weekday} aria-hidden="true">{name}</span>)}
        {/* weekdayIndex 는 월요일 0 — 일요일 시작 칸 수로 옮긴다. */}
        {Array.from({ length: (weekdayIndex(month) + 1) % 7 }, (_, index) => <span key={`blank-${index}`} />)}
        {days.map((day) => {
          const disabled = day < today;
          const dot = !disabled && marked.has(day);
          return (
            <button key={day} type="button" disabled={disabled} aria-pressed={day === value}
              aria-label={[dayLabel(day), day === today ? '오늘' : null, dot ? '시작하는 대회·리그 있음' : null].filter(Boolean).join(', ')}
              className={[styles.day, day === value && styles.picked, day === today && styles.today, dot && styles.marked].filter(Boolean).join(' ')}
              onClick={() => onPick(day)}>
              <span>{Number(day.slice(8))}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
