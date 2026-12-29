import { afterEach, describe, expect, it } from 'vitest';
import { takeRequestedBooking, teamMatchFromBookingHref } from './requested-booking';

afterEach(() => window.history.replaceState(null, '', '/'));

describe('대관에서 팀매치 열기', () => {
  it('구장·KST 날짜·시간을 초안 값으로 바꾸고 주소에서 지운다', () => {
    window.history.replaceState(null, '', teamMatchFromBookingHref({ venue: '광교 풋살장 A코트', address: '경기 수원시 영통구 1', startsAt: '2026-12-31T09:00:00.000Z', endsAt: '2026-12-31T11:00:00.000Z' }));
    expect(takeRequestedBooking()).toEqual({ place: { kind: 'manual', name: '광교 풋살장 A코트', address: '경기 수원시 영통구 1' }, date: '2026-12-31', startTime: '18:00', endTime: '20:00' });
    expect(window.location.search).toBe('');
    expect(takeRequestedBooking()).toBeNull();
  });

  it('시간이 깨진 주소는 무시한다', () => {
    window.history.replaceState(null, '', '/team-matches/new?venue=x&startsAt=nope&endsAt=nope');
    expect(takeRequestedBooking()).toBeNull();
  });
});
