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
});
