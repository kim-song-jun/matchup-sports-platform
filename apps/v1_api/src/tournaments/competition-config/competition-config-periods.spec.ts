import { normalizeCompetitionPeriods, withDeciderFrom, withMatchDecider } from './competition-config-periods';

const halves = [
  { code: 'FIRST_HALF', label: '전반', durationMinutes: 20, extraTime: false },
  { code: 'SECOND_HALF', label: '후반', durationMinutes: 20, extraTime: false },
];
const single = [{ code: 'SINGLE_PERIOD', label: '단일', durationMinutes: 30, extraTime: false }];

describe('normalizeCompetitionPeriods', () => {
  it('전·후반을 하나로 줄이면 단일 피리어드가 된다', () => {
    expect(normalizeCompetitionPeriods(halves, [{ durationMinutes: 30 }])).toEqual(single);
  });

  it('단판을 다시 둘로 나누면 단일·2피리어드가 아니라 전·후반으로 저장한다', () => {
    expect(normalizeCompetitionPeriods(single, [{ durationMinutes: 25 }, { durationMinutes: 15 }])).toEqual([
      { code: 'FIRST_HALF', label: '전반', durationMinutes: 25, extraTime: false },
      { code: 'SECOND_HALF', label: '후반', durationMinutes: 15, extraTime: false },
    ]);
  });

  it('단판을 세 개 이상으로 나누면 단일 이름과 코드를 이어 받지 않고 새 순번을 부여한다', () => {
    expect(normalizeCompetitionPeriods(single, [{ durationMinutes: 10 }, { durationMinutes: 10 }, { durationMinutes: 10 }])).toEqual([
      { code: 'PERIOD_1', label: '1피리어드', durationMinutes: 10, extraTime: false },
      { code: 'PERIOD_2', label: '2피리어드', durationMinutes: 10, extraTime: false },
      { code: 'PERIOD_3', label: '3피리어드', durationMinutes: 10, extraTime: false },
    ]);
  });

  it('전·후반 뒤에 피리어드를 더하면 기존 둘은 유지하고 새 행만 번호로 붙인다', () => {
    expect(normalizeCompetitionPeriods(halves, [{ durationMinutes: 20 }, { durationMinutes: 20 }, { durationMinutes: 10 }])).toEqual([
      ...halves,
      { code: 'PERIOD_3', label: '3피리어드', durationMinutes: 10, extraTime: false },
    ]);
  });
});

describe('연장 피리어드와 승부 결정 설정', () => {
  const extra = [
    { code: 'EXTRA_FIRST_HALF', label: '연장 전반', durationMinutes: 5, extraTime: true },
    { code: 'EXTRA_SECOND_HALF', label: '연장 후반', durationMinutes: 5, extraTime: true },
  ];

  it('연장을 켜면 뒤에 붙고, 경기 시간만 바꾸면 그대로 남는다', () => {
    expect(normalizeCompetitionPeriods(halves, [{ durationMinutes: 20 }, { durationMinutes: 20 }], [5, 5])).toEqual([...halves, ...extra]);
    expect(normalizeCompetitionPeriods([...halves, ...extra], [{ durationMinutes: 30 }])).toEqual([...single, ...extra]);
  });

  it('단판 연장은 이름이 「연장」이고, 빈 배열은 연장을 지운다', () => {
    expect(normalizeCompetitionPeriods(halves, [{ durationMinutes: 20 }, { durationMinutes: 20 }], [10])[2])
      .toEqual({ code: 'EXTRA_TIME', label: '연장', durationMinutes: 10, extraTime: true });
    expect(normalizeCompetitionPeriods([...halves, ...extra], [{ durationMinutes: 20 }, { durationMinutes: 20 }], [])).toEqual(halves);
  });

  it('기본값(3명·꺼짐)은 result 를 바꾸지 않는다', () => {
    const result = { mvpMin: 0 };
    expect(withMatchDecider(result, { shootoutKicks: 3, decideDraws: false })).toEqual(result);
  });

  it('바꾼 값은 담기고, 끈 뒤에도 리그 승점 선택은 남는다', () => {
    const on = withMatchDecider({}, { shootoutKicks: 5, decideDraws: true, shootoutWinPoints: 3 });
    expect(on).toEqual({ penaltyShootout: { earlyStop: true, initialKicks: 5 }, drawDecider: { enabled: true, shootoutWinPoints: 3 } });
    expect(withMatchDecider(on, { shootoutKicks: 3, decideDraws: false }).drawDecider).toEqual({ enabled: false, shootoutWinPoints: 3 });
    expect(withDeciderFrom(on, {})).toEqual({});
  });
});
