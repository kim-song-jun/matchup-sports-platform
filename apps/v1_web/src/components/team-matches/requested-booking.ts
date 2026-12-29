import { toKstDateString } from '@/lib/kst-calendar';
import type { PlaceValue } from '@/lib/place';

const PARAMS = ['venue', 'address', 'startsAt', 'endsAt'] as const;
const clockFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 대관 확정 화면의 「팀매치 열기」 주소. 구장과 시간을 작성 화면에 그대로 넘긴다. */
export function teamMatchFromBookingHref(booking: { venue: string; address: string; startsAt: string; endsAt: string }): string {
  return `/team-matches/new?${new URLSearchParams(booking)}`;
}

/**
 * 위 주소로 들어왔으면 초안에 넣을 값을 준다. 한 번 읽고 주소에서 지워, 새로고침이 그 뒤에 고친 값을 덮지 않는다.
 */
export function takeRequestedBooking(): { place: PlaceValue; date: string; startTime: string; endTime: string } | null {
  const url = new URL(window.location.href);
  const [venue, address, startsAt, endsAt] = PARAMS.map((key) => url.searchParams.get(key)?.trim() ?? '');
  if (!venue) return null;
  PARAMS.forEach((key) => url.searchParams.delete(key));
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return {
    place: { kind: 'manual', name: venue, address: address || null },
    date: toKstDateString(start),
    startTime: clockFormat.format(start),
    endTime: clockFormat.format(end),
  };
}
