'use client';

import { useId, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { DAY_MS } from '@/lib/kst-calendar';
import { krHolidayName } from '@/lib/kr-holidays';

/** 기간 — KST 'YYYY-MM-DD'. 끝나는 날은 그날 끝까지다. */
export type DatePeriod = { start: string | null; end: string | null };

/** 'YYYY-MM-DD' 에 날 수를 더한다(KST 달력 날짜끼리라 시간대와 무관하다). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 시작일·마감일을 포함한 날 수. */
export function periodDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS) + 1;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** '12월 19일(토)' */
export function formatPeriodDate(date: string): string {
  const day = new Date(`${date}T00:00:00.000Z`);
  return `${day.getUTCMonth() + 1}월 ${day.getUTCDate()}일(${WEEKDAYS[day.getUTCDay()]})`;
}

/** 기간 한 칸 — 누르면 달력이 펼쳐진다. 모집 기간과 결장 기간이 같이 쓴다. */
export function PeriodField({
  label,
  labelNote,
  endLabel,
  guide,
  period,
  today,
  disabled = false,
  error,
  isSelectable,
  onPick,
}: {
  label: string;
  labelNote?: string;
  /** 끝나는 날의 이름 — '마감일' · '마지막 날'. */
  endLabel: string;
  /** 달력 아래 한 줄 안내. */
  guide: string;
  period: DatePeriod;
  today: string;
  disabled?: boolean;
  error?: string;
  isSelectable: (date: string) => boolean;
  onPick: (date: string) => void;
}) {
  const ids = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="tm-recruit-field">
      <div className="tm-recruit-label" id={`${ids}-label`}>
        {label}{labelNote ? <small>{labelNote}</small> : null}
      </div>
      <button
        type="button"
        className="tm-input tm-recruit-period"
        disabled={disabled}
        aria-labelledby={`${ids}-label`}
        aria-describedby={`${ids}-value`}
        aria-expanded={open}
        aria-controls={`${ids}-calendar`}
        onClick={() => setOpen((value) => !value)}
      >
        <CalendarDays size={20} strokeWidth={2} aria-hidden="true" />
        <span id={`${ids}-value`} className="tm-recruit-period-value">
          {period.start ? (
            <>
              <b>{formatPeriodDate(period.start)}</b> ~ {period.end ? <b>{formatPeriodDate(period.end)}</b> : endLabel}
            </>
          ) : (
            `시작일과 ${endLabel}을 골라 주세요`
          )}
        </span>
        {period.start && period.end ? <span className="tm-recruit-period-days">{periodDays(period.start, period.end)}일</span> : null}
      </button>
      {open ? (
        <PeriodCalendar
          id={`${ids}-calendar`}
          period={period}
          today={today}
          endLabel={endLabel}
          guide={guide}
          isSelectable={isSelectable}
          onPick={onPick}
          onDone={() => setOpen(false)}
        />
      ) : null}
      {error ? <p className="tm-recruit-error">{error}</p> : null}
    </div>
  );
}

/** 'YYYY-MM' 의 달력 칸 — 앞뒤 달 날짜로 주를 채운다. */
function monthCells(month: string): Array<{ date: string; outside: boolean }> {
  const first = `${month}-01`;
  const leading = new Date(`${first}T00:00:00.000Z`).getUTCDay();
  const start = addDays(first, -leading);
  const cells: Array<{ date: string; outside: boolean }> = [];
  for (let index = 0; index < 42; index += 1) {
    const date = addDays(start, index);
    if (index >= 35 && date.slice(0, 7) !== month) break;
    cells.push({ date, outside: date.slice(0, 7) !== month });
  }
  return cells;
}

function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** 기간 달력 — 시작하는 날과 끝나는 날을 차례로 누른다(일정 탭 달력과 같은 칸 모양). 지난 날은 막는다. */
function PeriodCalendar({
  id,
  period,
  today,
  endLabel,
  guide,
  isSelectable,
  onPick,
  onDone,
}: {
  id: string;
  period: DatePeriod;
  today: string;
  endLabel: string;
  guide: string;
  isSelectable: (date: string) => boolean;
  onPick: (date: string) => void;
  onDone: () => void;
}) {
  const [month, setMonth] = useState(() => (period.end ?? period.start ?? today).slice(0, 7));
  const [year, monthNumber] = month.split('-').map(Number);
  const canGoBack = month > today.slice(0, 7);
  return (
    <div className="tm-recruit-cal" id={id}>
      <div className="tm-team-cal-nav">
        <span className="tm-team-cal-nav-label" aria-live="polite">
          {year}년 {monthNumber}월
        </span>
        <span className="tm-team-cal-nav-buttons">
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 달" disabled={!canGoBack} onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 달" onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </span>
      </div>
      <div className="tm-team-cal-month" role="group" aria-label={`${year}년 ${monthNumber}월`}>
        {WEEKDAYS.map((weekday, index) => (
          <div key={weekday} className={`tm-team-cal-weekday${index === 0 ? ' is-sunday' : ''}`} aria-hidden="true">
            {weekday}
          </div>
        ))}
        {monthCells(month).map(({ date, outside }) => {
          const selectable = isSelectable(date);
          const isStart = date === period.start;
          const isEnd = date === period.end;
          const inRange = Boolean(period.start && period.end && date > period.start && date < period.end);
          // 공휴일은 일요일처럼 빨간 숫자 + 읽기 라벨에 이름(팀·마이 일정 달력과 같은 규칙, 2026-12-22 A안).
          const holiday = krHolidayName(date);
          const className = [
            'tm-team-cal-day',
            new Date(`${date}T00:00:00.000Z`).getUTCDay() === 0 ? 'is-sunday' : '',
            holiday ? 'is-holiday' : '',
            outside ? 'is-outside' : '',
            date === today ? 'is-today' : '',
            !selectable ? 'is-disabled' : '',
            isStart ? 'is-start' : '',
            isEnd ? 'is-end' : '',
            isStart && (isEnd || !period.end) ? 'is-single' : '',
            inRange ? 'in-range' : '',
          ]
            .filter(Boolean)
            .join(' ');
          const label = `${formatPeriodDate(date)}${holiday ? `, ${holiday}` : ''}${isStart ? ', 시작일' : ''}${isEnd ? `, ${endLabel}` : ''}`;
          return (
            <button
              key={date}
              type="button"
              className={className}
              disabled={!selectable}
              aria-label={label}
              aria-pressed={isStart || isEnd || inRange}
              onClick={() => onPick(date)}
            >
              <span className="tm-team-cal-day-num">{Number(date.slice(8))}</span>
            </button>
          );
        })}
      </div>
      <div className="tm-recruit-cal-foot">
        <span className="tm-text-caption">{guide}</span>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-primary" disabled={!period.start || !period.end} onClick={onDone}>
          완료
        </button>
      </div>
    </div>
  );
}
