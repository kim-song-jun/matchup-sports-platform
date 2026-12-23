import { scheduleTimeChangeText } from './schedule-time-change';

const at = (kst: string) => new Date(`${kst}+09:00`);

describe('scheduleTimeChangeText', () => {
  it('시작 시각이 같은 날 안에서 바뀌면 새 날짜 없이 새 시각만 붙인다', () => {
    expect(
      scheduleTimeChangeText({
        previousStartAt: at('2026-12-24T19:00:00'),
        previousEndAt: at('2026-12-24T21:00:00'),
        startAt: at('2026-12-24T21:00:00'),
        endAt: at('2026-12-24T23:00:00'),
      }),
    ).toBe('12/24 (목) 19:00 → 21:00');
  });

  it('날짜가 바뀌면 새 날짜도 적는다 — KST 날짜 기준이라 UTC 로는 같은 날이어도 바뀐 것으로 본다', () => {
    expect(
      scheduleTimeChangeText({
        previousStartAt: at('2026-12-24T19:00:00'),
        previousEndAt: at('2026-12-24T21:00:00'),
        startAt: at('2026-12-25T07:00:00'),
        endAt: at('2026-12-25T09:00:00'),
      }),
    ).toBe('12/24 (목) 19:00 → 12/25 (금) 07:00');
  });

  it('종료 시각만 바뀌면 종료를 말한다', () => {
    expect(
      scheduleTimeChangeText({
        previousStartAt: at('2026-12-24T19:00:00'),
        previousEndAt: at('2026-12-24T21:00:00'),
        startAt: at('2026-12-24T19:00:00'),
        endAt: at('2026-12-24T22:00:00'),
      }),
    ).toBe('종료 12/24 (목) 21:00 → 22:00');
  });

  const SAME_TIMES = {
    previousStartAt: at('2026-12-24T19:00:00'),
    previousEndAt: at('2026-12-24T21:00:00'),
    startAt: at('2026-12-24T19:00:00'),
    endAt: at('2026-12-24T21:00:00'),
  };

  it('응답 마감만 바뀌면 마감 문장만 말한다', () => {
    expect(
      scheduleTimeChangeText({ ...SAME_TIMES, rsvpDeadline: { previous: at('2026-12-23T12:00:00'), next: at('2026-12-23T18:00:00') } }),
    ).toBe('응답 마감 12/23 (수) 12:00 → 18:00');
  });

  it('마감이 다른 날로 바뀌면 새 날짜도 적고, 없어지거나 처음 생기는 경우도 말한다', () => {
    expect(
      scheduleTimeChangeText({ ...SAME_TIMES, rsvpDeadline: { previous: at('2026-12-23T12:00:00'), next: at('2026-12-22T09:00:00') } }),
    ).toBe('응답 마감 12/23 (수) 12:00 → 12/22 (화) 09:00');
    expect(scheduleTimeChangeText({ ...SAME_TIMES, rsvpDeadline: { previous: at('2026-12-23T12:00:00'), next: null } })).toBe('응답 마감이 없어졌어요');
    expect(scheduleTimeChangeText({ ...SAME_TIMES, rsvpDeadline: { previous: null, next: at('2026-12-23T12:00:00') } })).toBe('응답 마감 12/23 (수) 12:00');
  });

  it('시각과 마감이 함께 바뀌면 둘 다 한 문장으로 말한다', () => {
    expect(
      scheduleTimeChangeText({
        previousStartAt: at('2026-12-24T19:00:00'),
        previousEndAt: at('2026-12-24T21:00:00'),
        startAt: at('2026-12-24T21:00:00'),
        endAt: at('2026-12-24T23:00:00'),
        rsvpDeadline: { previous: at('2026-12-23T12:00:00'), next: at('2026-12-23T18:00:00') },
      }),
    ).toBe('12/24 (목) 19:00 → 21:00 · 응답 마감 12/23 (수) 12:00 → 18:00');
  });

  it('장소만 바뀌면 장소만, 시각과 함께 바뀌면 둘 다 말한다', () => {
    expect(scheduleTimeChangeText({ ...SAME_TIMES, placeChanged: true }, '마포 풋살장')).toBe('장소 마포 풋살장');
    expect(scheduleTimeChangeText({ ...SAME_TIMES, placeChanged: true }, null)).toBe('장소 미정');
    expect(
      scheduleTimeChangeText({ ...SAME_TIMES, placeChanged: true, rsvpDeadline: { previous: null, next: at('2026-12-23T12:00:00') } }, '마포 풋살장'),
    ).toBe('응답 마감 12/23 (수) 12:00 · 장소 마포 풋살장');
  });
});
