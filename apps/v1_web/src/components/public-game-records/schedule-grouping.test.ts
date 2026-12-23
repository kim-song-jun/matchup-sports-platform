import { describe, expect, it } from 'vitest';
import { buildScheduleFilters, groupScheduleEntries, groupUnscheduledEntries, partitionLiveSchedule } from './schedule-grouping';
import type { PublicScheduleEntry } from './types';

/**
 * alpha 실측 데이터 그대로: A조(1) · B조(2) · 4강(3,4) · 결승(5) · 3·4위전(6).
 * 서버가 준 배열 순서는 진행 순서와 다르다(결승이 4강보다 앞에 온다) — 그룹 순서를
 * `fixtureNumber` 로 정하는 이유가 바로 이것이다.
 */
function entry(overrides: Partial<PublicScheduleEntry> & Pick<PublicScheduleEntry, 'fixtureId' | 'round' | 'fixtureNumber'>): PublicScheduleEntry {
  return {
    groupId: 'g',
    groupName: null,
    legNumber: 1,
    scheduledAt: null,
    venue: null,
    fieldName: null,
    home: null,
    away: null,
    visibilityMode: 'official_only',
    status: 'ended',
    resultState: 'official',
    scoreStatus: 'official',
    score: null,
    clock: null,
    periodBreak: null,
    scorers: [],
    cards: [],
    hasVideo: false,
    ...overrides,
  } as PublicScheduleEntry;
}

const ALPHA_SHAPE: PublicScheduleEntry[] = [
  entry({ fixtureId: 'b', round: '조별 1라운드', groupName: 'B조', fixtureNumber: 2 }),
  entry({ fixtureId: 'a', round: '조별 1라운드', groupName: 'A조', fixtureNumber: 1 }),
  entry({ fixtureId: 'final', round: '결승', groupName: '결승', fixtureNumber: 5 }),
  entry({ fixtureId: 'semi1', round: '4강', groupName: '4강', fixtureNumber: 3 }),
  entry({ fixtureId: 'third', round: '3·4위전', groupName: '3위 결정전', fixtureNumber: 6 }),
  entry({ fixtureId: 'semi2', round: '4강', groupName: '4강', fixtureNumber: 4 }),
];

describe('groupScheduleEntries', () => {
  it('생성/경기 번호와 관계없이 조별 A/B/C 다음 12강/8강/4강/결승 순으로 정렬한다', () => {
    const entries = [
      entry({ fixtureId: 'semi', round: 'semi', fixtureNumber: 1 }),
      entry({ fixtureId: 'b', round: 'group', groupName: 'B조', fixtureNumber: 1 }),
      entry({ fixtureId: 'c', round: 'league_r1', groupName: 'C조', fixtureNumber: 1 }),
      entry({ fixtureId: 'a', round: 'group', groupName: 'A조', fixtureNumber: 99 }),
      entry({ fixtureId: 'final', round: 'final', fixtureNumber: 1 }),
      entry({ fixtureId: 'quarter', round: 'quarter', fixtureNumber: 1 }),
      entry({ fixtureId: 'r12', round: 'round12', fixtureNumber: 1 }),
    ];
    expect(groupScheduleEntries(entries).flatMap(phase => phase.groups.map(group => group.label)))
      .toEqual(['A조', 'B조', 'C조', '12강', '8강', '4강', '결승']);
    expect(groupUnscheduledEntries(entries).map(group => group.label))
      .toEqual(['A조', 'B조', 'C조', '12강', '8강', '4강', '결승']);
  });

  it('16강이 있으면 조별 다음 16강 → 8강 → 결승 순으로 정렬한다 (영문 코드·한글 라운드 혼재)', () => {
    const entries = [
      entry({ fixtureId: 'final', round: '결승', fixtureNumber: 1 }),
      entry({ fixtureId: 'quarter', round: '8강', fixtureNumber: 1 }),
      entry({ fixtureId: 'r16', round: '16강', fixtureNumber: 9 }),
      entry({ fixtureId: 'r16-code', round: 'round16', fixtureNumber: 8 }),
      entry({ fixtureId: 'a', round: 'group', groupName: 'A조', fixtureNumber: 1 }),
    ];
    expect(groupScheduleEntries(entries).flatMap(phase => phase.groups.map(group => group.label)))
      .toEqual(['A조', '16강', '8강', '결승']);
    expect(groupUnscheduledEntries(entries).map(group => group.label))
      .toEqual(['A조', '16강', '8강', '결승']);
  });

  it('시간 미정/확정 모두 여러 live 경기를 추출하고 이미 종료/예정 경기는 올리지 않는다', () => {
    const current = entry({ fixtureId: 'live-a', round: 'group', status: 'live', fixtureNumber: 1 });
    const next = entry({ fixtureId: 'scheduled', round: 'final', status: 'scheduled', fixtureNumber: 1, scheduledAt: '2020-01-01T00:00:00Z' });
    const ended = entry({ fixtureId: 'ended', round: 'semi', status: 'ended', fixtureNumber: 1 });
    const second = entry({ fixtureId: 'live-b', round: 'quarter', status: 'live', fixtureNumber: 2 });
    const result = partitionLiveSchedule([ended, current, next], [current, second]);
    expect(result.live.map(item => item.fixtureId)).toEqual(['live-a', 'live-b']);
    expect(result.items.map(item => item.fixtureId)).toEqual(['ended', 'scheduled']);
    expect(result.unscheduled).toEqual([]);
  });

  it('조별리그와 결선으로 나누고, 각 단계 안에서 진행 순서대로 묶는다', () => {
    const phases = groupScheduleEntries(ALPHA_SHAPE);

    expect(phases.map((phase) => phase.label)).toEqual(['조별리그', '결선']);
    expect(phases[0].groups.map((group) => group.label)).toEqual(['A조', 'B조']);
    // 결승의 경기 번호가 더 작아도 순위 결정전 다음에 표시한다.
    expect(phases[1].groups.map((group) => group.label)).toEqual(['4강', '3위 결정전', '결승']);
    // 같은 그룹 안에서도 fixtureNumber 순
    expect(phases[1].groups[0].entries.map((e) => e.fixtureId)).toEqual(['semi1', 'semi2']);
  });

  it('조별리그가 없는 순수 토너먼트는 결선 단계만 남긴다 (빈 제목을 만들지 않는다)', () => {
    const phases = groupScheduleEntries([
      entry({ fixtureId: 'f', round: '결승', groupName: '결승', fixtureNumber: 1 }),
    ]);

    expect(phases.map((phase) => phase.key)).toEqual(['knockout']);
  });

  it('"3위 결정전"을 조별리그로 오해하지 않는다 ("조"로 끝나지 않고 round 도 조별이 아니다)', () => {
    const phases = groupScheduleEntries([
      entry({ fixtureId: 'third', round: '3·4위전', groupName: '3위 결정전', fixtureNumber: 1 }),
    ]);

    expect(phases[0].key).toBe('knockout');
  });

  it('그룹 이름이 없으면 라운드 이름으로 묶는다 (제목 없는 묶음을 만들지 않는다)', () => {
    const phases = groupScheduleEntries([
      entry({ fixtureId: 'x', round: '8강', groupName: null, fixtureNumber: 1 }),
    ]);

    expect(phases[0].groups[0].label).toBe('8강');
  });

  it('그룹 이름이 없는 결선 픽스처는 영문 round 키를 번역해 묶는다 (alpha #ab100000 실측: semi/final/third_place)', () => {
    const phases = groupScheduleEntries([
      entry({ fixtureId: 'semi1', round: 'semi', groupName: null, fixtureNumber: 1 }),
      entry({ fixtureId: 'semi2', round: 'semi', groupName: null, fixtureNumber: 2 }),
      entry({ fixtureId: 'final', round: 'final', groupName: null, fixtureNumber: 1 }),
      entry({ fixtureId: 'third', round: 'third_place', groupName: null, fixtureNumber: 1 }),
    ]);

    expect(phases[0].groups.map((group) => group.label)).toEqual(['4강', '3·4위전', '결승']);
  });
});

describe('buildScheduleFilters', () => {
  it('내 경기가 없으면 "내 팀" 칩을 만들지 않는다 (눌러도 빈 화면인 버튼)', () => {
    const phases = groupScheduleEntries(ALPHA_SHAPE);

    expect(buildScheduleFilters(phases, false).map((f) => f.key)).toEqual(['all', 'group_stage', 'knockout']);
    expect(buildScheduleFilters(phases, true).map((f) => f.key)).toEqual(['all', 'mine', 'group_stage', 'knockout']);
  });

  it('없는 단계는 칩으로 만들지 않는다', () => {
    const phases = groupScheduleEntries([entry({ fixtureId: 'f', round: '결승', groupName: '결승', fixtureNumber: 1 })]);

    expect(buildScheduleFilters(phases, false).map((f) => f.key)).toEqual(['all', 'knockout']);
  });
});

it('KUFF 결선은 시간 배정 여부와 관계없이 4강, 5·6위전, 3·4위전, 결승 순으로 표시한다', () => {
  const matches = [
    entry({ fixtureId: 'final', round: 'final', groupName: '결승', fixtureNumber: 11, scheduledAt: '2026-12-27T16:30:00+09:00' }),
    entry({ fixtureId: 'third', round: 'third_place', groupName: '3위 결정전', fixtureNumber: 10, scheduledAt: '2026-12-27T16:00:00+09:00' }),
    entry({ fixtureId: 'fifth', round: 'fifth_place', groupName: '5·6위전', fixtureNumber: 9, scheduledAt: '2026-12-27T15:30:00+09:00' }),
    entry({ fixtureId: 'semi2', round: 'semi', groupName: '4강', fixtureNumber: 8, scheduledAt: '2026-12-27T15:00:00+09:00' }),
    entry({ fixtureId: 'semi1', round: 'semi', groupName: '4강', fixtureNumber: 7, scheduledAt: '2026-12-27T14:30:00+09:00' }),
  ];
  const expected = ['4강', '5·6위전', '3위 결정전', '결승'];
  expect(groupScheduleEntries(matches)[0].groups.map(group => group.label)).toEqual(expected);
  expect(groupUnscheduledEntries(matches.map(match => ({ ...match, scheduledAt: null }))).map(group => group.label)).toEqual(expected);
});
