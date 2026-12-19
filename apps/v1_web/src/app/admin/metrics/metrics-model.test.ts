import { describe, expect, it } from 'vitest';
import type { AdminMetricsDay } from '@/types/admin-metrics';
import {
  averageKnown,
  biggestDropOff,
  buildFunnel,
  buildMetricsCsv,
  buildWeeklyRows,
  formatCount,
  mondayOf,
  pointChange,
  readRatePercent,
  relativeChange,
  sumKnown,
} from './metrics-model';

function day(date: string, overrides: Partial<AdminMetricsDay> = {}): AdminMetricsDay {
  return {
    date,
    activeUsers: 100,
    applications: { match: 10, teamMatch: 4, tournament: 1 },
    signup: { completed: 20, onboardingCompleted: 15, firstApplication: 6 },
    notifications: { sent: 200, read: 100 },
    ...overrides,
  };
}

const EMPTY_DAY = (date: string): AdminMetricsDay =>
  day(date, {
    activeUsers: null,
    applications: { match: null, teamMatch: null, tournament: null },
    signup: { completed: null, onboardingCompleted: null, firstApplication: null },
    notifications: { sent: null, read: null },
  });

describe('합계·평균은 기록 없음(null)을 0 으로 세지 않는다', () => {
  it('값이 있는 날만 더하고, 전부 없으면 null 이다', () => {
    expect(sumKnown([3, null, 4])).toBe(7);
    expect(sumKnown([null, null])).toBeNull();
    // 0 은 "기록 없음"이 아니라 실제 0 이라 합계에 남는다.
    expect(sumKnown([0, null])).toBe(0);
  });

  it('평균은 값이 있는 날 수로 나눈다(없는 날이 분모에 들어가면 낮게 나온다)', () => {
    expect(averageKnown([100, null, 200])).toBe(150);
    expect(averageKnown([null])).toBeNull();
  });

  it('읽음률은 보낸 알림이 없거나 기록이 없으면 0% 가 아니라 null 이다', () => {
    expect(readRatePercent(200, 100)).toBe(50);
    expect(readRatePercent(10, 0)).toBe(0);
    expect(readRatePercent(0, 0)).toBeNull();
    expect(readRatePercent(null, 5)).toBeNull();
    expect(readRatePercent(5, null)).toBeNull();
  });

  it('기록 없음은 0 이 아니라 대시로 보인다', () => {
    expect(formatCount(null)).toBe('–');
    expect(formatCount(0)).toBe('0');
    expect(formatCount(1234)).toBe('1,234');
  });
});

describe('직전 기간 대비 증감', () => {
  it('늘면 up, 줄면 down, 같으면 flat 이고 크기는 부호 없는 %다', () => {
    expect(relativeChange(110, 100)).toEqual({ direction: 'up', amount: 10 });
    expect(relativeChange(90, 100)).toEqual({ direction: 'down', amount: 10 });
    expect(relativeChange(100, 100)).toEqual({ direction: 'flat', amount: 0 });
  });

  it('비교할 직전 값이 없거나 0 이면 비율을 지어내지 않고 null 이다', () => {
    expect(relativeChange(50, 0)).toBeNull();
    expect(relativeChange(50, null)).toBeNull();
    expect(relativeChange(null, 50)).toBeNull();
  });

  it('읽음률 증감은 %p 로 센다', () => {
    expect(pointChange(62.4, 59.6)).toEqual({ direction: 'up', amount: 2 });
    expect(pointChange(40, 55)).toEqual({ direction: 'down', amount: 15 });
    expect(pointChange(null, 55)).toBeNull();
  });
});

describe('가입 퍼널', () => {
  it('가입 완료를 기준으로 단계별 비율을 낸다', () => {
    const steps = buildFunnel({ completed: 1000, onboardingCompleted: 750, firstApplication: 250 });
    expect(steps.map((step) => [step.label, step.count, step.share])).toEqual([
      ['가입 완료', 1000, 1],
      ['온보딩 완료', 750, 0.75],
      ['첫 신청', 250, 0.25],
    ]);
  });

  it('기준(가입 완료)이 0 이거나 없으면 비율은 null 이다', () => {
    expect(buildFunnel({ completed: 0, onboardingCompleted: 0, firstApplication: 0 }).map((step) => step.share)).toEqual([
      null,
      null,
      null,
    ]);
    expect(buildFunnel({ completed: null, onboardingCompleted: 3, firstApplication: 1 }).map((step) => step.share)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('잃은 사람이 가장 많은 단계 사이를 고른다', () => {
    const steps = buildFunnel({ completed: 1000, onboardingCompleted: 900, firstApplication: 200 });
    const worst = biggestDropOff(steps);
    expect(worst?.from.label).toBe('온보딩 완료');
    expect(worst?.to.label).toBe('첫 신청');
    expect(worst?.lost).toBe(700);
  });

  it('기록 없는 단계는 건너뛰고, 잃은 사람이 없으면 null 이다', () => {
    expect(biggestDropOff(buildFunnel({ completed: 10, onboardingCompleted: null, firstApplication: 2 }))).toBeNull();
    expect(biggestDropOff(buildFunnel({ completed: 10, onboardingCompleted: 10, firstApplication: 10 }))).toBeNull();
  });
});

describe('주(월~일) 계산', () => {
  it('일요일은 그 주 월요일로, 월요일은 자기 자신으로 돌아간다(달·해가 바뀌어도)', () => {
    expect(mondayOf('2026-12-13')).toBe('2026-12-07'); // 일
    expect(mondayOf('2026-12-14')).toBe('2026-12-14'); // 월
    expect(mondayOf('2026-12-18')).toBe('2026-12-14'); // 금
    expect(mondayOf('2027-01-01')).toBe('2026-12-28'); // 해 넘김
  });

  it('기간이 주 중간에서 시작하고 주 중간에서 끝나면 양 끝 주를 partial·inProgress 로 알린다', () => {
    // 2026-12-10(목) ~ 2026-12-18(금)
    const dates = ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
    const rows = buildWeeklyRows(dates.map((date) => day(date)));
    expect(rows.map((row) => [row.weekStart, row.dayCount, row.status])).toEqual([
      ['2026-12-14', 5, 'inProgress'],
      ['2026-12-07', 4, 'partial'],
    ]);
  });

  it('7일이 다 찬 주는 full 이고 가장 최근 주가 맨 앞이다', () => {
    const dates = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];
    const rows = buildWeeklyRows(dates.map((date) => day(date)));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ weekStart: '2026-12-07', dayCount: 7, status: 'full' });
  });

  it('주 합계·평균은 일별 값에서 만들고 기록 없는 날은 0 으로 세지 않는다', () => {
    const rows = buildWeeklyRows([
      day('2026-12-07', { activeUsers: 100 }),
      day('2026-12-08', { activeUsers: 300 }),
      EMPTY_DAY('2026-12-09'),
    ]);
    expect(rows[0]).toMatchObject({
      activeAverage: 200, // (100+300)/2, null 인 날은 분모에서 뺀다
      signupCompleted: 40,
      firstApplication: 12,
      applicationsTotal: 30, // (10+4+1) × 2일
      readRate: 50,
    });
  });

  it('주 전체가 기록 없음이면 합계도 평균도 읽음률도 null 이다', () => {
    const rows = buildWeeklyRows([EMPTY_DAY('2026-12-07'), EMPTY_DAY('2026-12-08')]);
    expect(rows[0]).toMatchObject({
      activeAverage: null,
      signupCompleted: null,
      firstApplication: null,
      applicationsTotal: null,
      readRate: null,
    });
  });
});

describe('CSV', () => {
  it('머리글 + 일별 한 줄씩이고, 기록 없는 칸은 빈 칸이다', () => {
    const csv = buildMetricsCsv([day('2026-12-17'), EMPTY_DAY('2026-12-18')]);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('날짜,활성 사용자,매치 신청,팀매치 신청,대회 신청,가입 완료,온보딩 완료,첫 신청,알림 발송,알림 읽음,알림 읽음률(%)');
    expect(lines[1]).toBe('2026-12-17,100,10,4,1,20,15,6,200,100,50');
    // null 은 0 으로 바뀌지 않고 비워 둔다.
    expect(lines[2]).toBe('2026-12-18,,,,,,,,,,');
  });

  it('읽음률은 소수 첫째 자리까지 쓰고, 보낸 알림이 0 이면 비운다', () => {
    const lines = buildMetricsCsv([
      day('2026-12-17', { notifications: { sent: 3, read: 1 } }),
      day('2026-12-18', { notifications: { sent: 0, read: 0 } }),
    ]).split('\r\n');
    expect(lines[1].split(',')[10]).toBe('33.3');
    expect(lines[2].split(',')[10]).toBe('');
    expect(lines[2].split(',')[8]).toBe('0');
  });
});
