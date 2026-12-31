import { useEffect, useState } from 'react';
import type { RentalBookingStatus } from '@/types/rental';

export const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

const clockFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const dayFormat = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short' });

export const clock = (iso: string) => clockFormat.format(new Date(iso));
/** ISO 시각이나 `YYYY-MM-DD` 를 「12월 31일 (목)」 모양으로. */
export const dayLabel = (value: string) => dayFormat.format(new Date(value.length === 10 ? `${value}T12:00:00+09:00` : value));
/** 「18:00 ~ 20:00」. 자정에 끝나는 시간은 00:00 이 아니라 24:00 으로 적는다. */
export const slotRange = (startsAt: string, endsAt: string) => `${clock(startsAt)} ~ ${clock(endsAt) === '00:00' ? '24:00' : clock(endsAt)}`;
export const whenLabel = (startsAt: string, endsAt: string) => `${dayLabel(startsAt)} ${slotRange(startsAt, endsAt)}`;
/** 자정부터의 분. 1440 은 24:00 이다. */
export const minuteLabel = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const lengthLabel = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60}시간` : `${minutes}분`);
export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export const BOOKING_TONE: Record<RentalBookingStatus, 'blue' | 'grey' | 'green' | 'red' | 'yellow'> = {
  waiting: 'yellow', requested: 'yellow', awaiting_payment: 'blue', confirmed: 'green', rejected: 'red', expired: 'grey', cancelled: 'grey',
};

/** 기한까지 남은 시간 `mm:ss`. 기한이 없으면 null, 지나면 00:00. */
export function useCountdown(until: string | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [until]);
  if (!until) return null;
  const seconds = Math.max(0, Math.floor((Date.parse(until) - now) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
