'use client';

import { useRef, useState } from 'react';
import { CalendarIcon } from 'lucide-react';
import { toKstDateString } from '@/lib/kst-calendar';

const DAY_COUNT = 14;

/** 달력 버튼 + 오늘부터 2주. `value` 가 null 이면 어느 날도 고르지 않은 상태다. */
export function DateStrip({ value, onChange, marked, onOpenCalendar }: { value: string | null; onChange: (date: string | null) => void; marked?: ReadonlySet<string>; /** 주면 브라우저 날짜 선택 대신 이 화면을 연다. */ onOpenCalendar?: () => void }) {
  const [today] = useState(() => toKstDateString(new Date()));
  const pickerRef = useRef<HTMLInputElement>(null);
  const start = Date.parse(`${today}T12:00:00+09:00`);
  const days = Array.from({ length: DAY_COUNT }, (_, index) => toKstDateString(new Date(start + index * 86_400_000)));
  // 2주 밖의 날짜를 달력에서 고르면 그 날짜를 줄 끝에 함께 보여 준다.
  if (value && !days.includes(value)) days.push(value);

  return (
    <div className="tm-date-strip" role="group" aria-label="날짜">
      <button type="button" className="tm-date-strip-day" aria-label="달력에서 날짜 고르기" onClick={() => (onOpenCalendar ? onOpenCalendar() : pickerRef.current?.showPicker?.())}>
        <CalendarIcon size={18} strokeWidth={2} aria-hidden="true" />
      </button>
      <input ref={pickerRef} type="date" className="sr-only" tabIndex={-1} aria-hidden="true" min={today} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} />
      {days.map((day) => {
        const noon = new Date(`${day}T12:00:00+09:00`);
        const weekday = noon.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'short' });
        return (
          <button
            key={day}
            type="button"
            className={`tm-date-strip-day${weekday === '토' ? ' is-sat' : weekday === '일' ? ' is-sun' : ''}`}
            aria-pressed={day === value}
            onClick={() => onChange(day === value ? null : day)}
          >
            <span>{day === today ? '오늘' : weekday}</span>
            <strong>{Number(day.slice(8))}</strong>
            {marked?.has(day) ? <i className="tm-date-strip-dot" aria-hidden="true" /> : null}
            {marked?.has(day) ? <span className="sr-only">대회·리그 일정 있음</span> : null}
          </button>
        );
      })}
    </div>
  );
}
