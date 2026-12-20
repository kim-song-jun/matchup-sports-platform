/**
 * 종목 칩의 계약은 두 가지다 — **종목만 담을 것**, 그리고 **걸리지 않는 링크를 만들지 말 것**.
 * 서버 프리렌더가 이 함수를 마스터 종목 없이도 호출하므로 두 경로를 모두 고정한다.
 */
import { describe, expect, it } from 'vitest';
import { buildTeamSportChips, formatTeamCardMembers, formatTeamRegion, isNewTeam, teamCardGenderLabel, toTeam } from './teams.card-model';
import { getTeamListViewModel } from './teams.view-model';
import type { V1Sport, V1Team } from '@/types/api';

const base = getTeamListViewModel();

function team(sportName: string, id = sportName): V1Team {
  return { id, teamId: id, name: `${sportName} 팀`, sportName, regionName: '서울', memberCount: 5 } as unknown as V1Team;
}

describe('buildTeamSportChips', () => {
  it('첫 페이지 일부 팀만 있어도 응답 facet의 전체·종목별 건수를 쓴다', () => {
    const sports = [
      { id: 'sport-futsal', name: '풋살' },
      { id: 'sport-soccer', name: '축구' },
    ];
    const teams = [
      ...Array.from({ length: 18 }, (_, index) => team('풋살', `futsal-${index}`)),
      ...Array.from({ length: 2 }, (_, index) => team('축구', `soccer-${index}`)),
    ];
    const facets = { sports: [{ sportId: 'sport-futsal', count: 94 }, { sportId: 'sport-soccer', count: 11 }] };

    const chips = buildTeamSportChips(teams, base, new URLSearchParams(), undefined, sports, false, facets);

    expect(chips.map(({ label, count }) => ({ label, count }))).toEqual([
      { label: '전체', count: 105 },
      { label: '풋살', count: 94 },
      { label: '축구', count: 11 },
    ]);
  });

  it('종목을 선택해도 전체 칩은 선택 종목 total이 아니라 sportId 필터를 뺀 facet 합계를 쓴다', () => {
    const sports = [
      { id: 'sport-futsal', name: '풋살' },
      { id: 'sport-soccer', name: '축구' },
    ];
    const onlySelectedSport = Array.from({ length: 20 }, (_, index) => team('풋살', `futsal-${index}`));
    const facets = { sports: [{ sportId: 'sport-futsal', count: 94 }, { sportId: 'sport-soccer', count: 11 }] };

    const chips = buildTeamSportChips(
      onlySelectedSport,
      base,
      new URLSearchParams('sportId=sport-futsal'),
      'sport-futsal',
      sports,
      false,
      facets,
    );

    expect(chips.map(({ label, count }) => ({ label, count }))).toEqual([
      { label: '전체', count: 105 },
      { label: '풋살', count: 94 },
      { label: '축구', count: 11 },
    ]);
  });

  it('마스터 종목이 있으면 그 ID 로 필터 링크를 만든다', () => {
    const sports = [{ id: 'uuid-futsal', name: '풋살', levels: [] }] as unknown as V1Sport[];

    const chips = buildTeamSportChips([team('풋살')], base, new URLSearchParams(), undefined, sports);

    expect(chips[1]).toMatchObject({ label: '풋살', count: 1, href: '/teams?sportId=uuid-futsal' });
  });

  it('클릭 라벨용 종목 키는 전체 칩에 all, 마스터 종목에는 그 코드를 싣고 코드가 없으면 비운다', () => {
    const sports = [
      { id: 'uuid-futsal', name: '풋살', code: 'futsal' },
      { id: 'uuid-new', name: '새 종목' },
    ];

    const chips = buildTeamSportChips([team('풋살')], base, new URLSearchParams(), undefined, sports);

    expect(chips[0].sportKey).toBe('all');
    expect(chips[1].sportKey).toBe('futsal');
    expect(chips[2].sportKey).toBeUndefined();
  });

  it('마스터 종목이 없으면 실제 팀 목록의 종목을 많은 순으로 쓴다', () => {
    const chips = buildTeamSportChips(
      [team('풋살', 'a'), team('풋살', 'b'), team('농구', 'c')],
      base,
      new URLSearchParams(),
    );

    expect(chips.slice(1).map((chip) => chip.label)).toEqual(['풋살', '농구']);
    expect(chips[1].count).toBe(2);
  });

  it('마스터 종목이 없으면 종목 칩에 링크를 붙이지 않는다 — ID 를 모르므로', () => {
    const chips = buildTeamSportChips([team('풋살')], base, new URLSearchParams());

    // '전체' 칩은 sportId 없이도 유효한 링크다.
    expect(chips[0].href).toBe('/teams');
    expect(chips.slice(1).every((chip) => chip.href === undefined)).toBe(true);
  });

  it('base 뷰모델의 비종목 칩을 종목 자리에 쓰지 않는다', () => {
    // base.chips 는 '가입 가능 / 내 주변 / 초보-중수 / 주 1회' — 종목이 아니다.
    const chips = buildTeamSportChips([team('풋살')], base, new URLSearchParams());

    const labels = chips.map((chip) => chip.label);
    for (const notASport of ['가입 가능', '내 주변', '초보-중수', '주 1회']) {
      expect(labels).not.toContain(notASport);
    }
  });

  it('팀이 하나도 없으면 종목 칩도 없다 — 없는 종목을 지어내지 않는다', () => {
    const chips = buildTeamSportChips([], base, new URLSearchParams());

    expect(chips).toHaveLength(1);
    expect(chips[0].count).toBe(0);
  });
});

/**
 * 소개문 폴백 (2026-09-07 · 사용자 확정).
 *
 * 예전엔 `introductionPreview` 가 없으면 `{지역}에서 활동하는 {종목} 팀이에요.` 를 만들어
 * 넣었다. 그 문장은 카드 바로 윗줄(`풋살 · 서울 전체 · 4/24명`)과 **같은 말**이라 정보가
 * 되지 않으면서 ~35px 를 먹었다 — alpha 실측에서 50팀 중 **25팀**이 그 문장을 보여줬다.
 * 모르는 것을 문장으로 만들지 않는다.
 */
describe('toTeam — 소개문', () => {
  // `as never` 로 캐스팅하면 타입 검사가 통째로 꺼져 `toTeam` 이 실제로 읽는 필드가 빠져도
  // 컴파일러가 못 잡는다(#1105 Copilot). 같은 파일 위쪽과 같은 `Partial<T>` → `T` 패턴을 쓴다.
  const api = (over: Partial<V1Team>): V1Team => ({
    id: 't1', name: '팀', sport: { id: 's', name: '풋살' }, region: { id: 'r', name: '서울 전체' },
    memberCount: 4, ...over,
  } as unknown as V1Team);

  it('서버가 소개를 안 주면 빈 문자열이다 — 지역·종목으로 문장을 만들지 않는다', () => {
    const intro = toTeam(api({})).intro;

    expect(intro).toBe('');
    expect(intro).not.toMatch(/에서 활동하는/);
  });

  it('서버가 준 소개는 그대로 쓴다', () => {
    expect(toTeam(api({ introductionPreview: '매주 토요일에 모여요' })).intro).toBe('매주 토요일에 모여요');
  });
});

// G12(F20): "경기 전체"는 종목 앱에서 "경기(시합) 전체"로 읽힌다 — 시/도 전체만 정식 이름으로 푼다.
describe('formatTeamRegion — 시/도 전체 표기', () => {
  it('경기 시/도 전체는 "경기도 전체"로 쓴다', () => {
    expect(formatTeamRegion({ name: '경기', parentName: null })).toBe('경기도 전체');
  });

  it('다른 시/도와 구/군 표기는 그대로다', () => {
    expect(formatTeamRegion({ name: '서울', parentName: null })).toBe('서울 전체');
    expect(formatTeamRegion({ name: '수원시', parentName: '경기' })).toBe('경기 수원시');
  });
});

describe('toTeam — 카드 정보 줄(수준 · 최근 3개월 경기)', () => {
  const api = (extra: Record<string, unknown>) => ({ ...team('풋살'), ...extra }) as unknown as V1Team;

  it('서버가 준 수준과 최근 3개월 경기 수를 카드 모델에 싣는다', () => {
    const model = toTeam(api({ levelLabel: '입문-고수', recentMatchCount: 17 }));

    expect(model.level).toBe('입문-고수');
    expect(model.recentMatchCount).toBe(17);
  });

  it('수준을 정하지 않은 팀은 자리표시자 대신 빈 문자열이다 — 카드가 수준 칸을 뺀다', () => {
    expect(toTeam(api({})).level).toBe('');
  });

  it('경기가 0건이면 0 그대로 둔다 — 카드가 "0경기"를 보여 준다', () => {
    expect(toTeam(api({ recentMatchCount: 0 })).recentMatchCount).toBe(0);
  });

  it('서버가 경기 수를 안 준 응답이면 undefined 로 둔다 — 0 으로 지어내지 않는다', () => {
    expect(toTeam(api({})).recentMatchCount).toBeUndefined();
  });
});

describe('teamCardGenderLabel', () => {
  it.each([
    ['남', '남성'], ['여', '여성'], ['성별 무관', '성별 무관'], ['혼성', '혼성'], ['', ''], [null, ''], [undefined, ''], [' 남 ', '남성'],
  ])('%s → %s', (raw, expected) => {
    expect(teamCardGenderLabel(raw)).toBe(expected);
  });
});

describe('formatTeamCardMembers', () => {
  it('목표 인원이 있으면 현재/목표, 없으면 현재 인원만 쓴다', () => {
    expect(formatTeamCardMembers({ members: 9, capacity: 24 })).toBe('9/24명');
    expect(formatTeamCardMembers({ members: 3, capacity: 0 })).toBe('3명');
  });
});

// 팀 상세 '신생팀' 배지 — 서버 '최근 3개월'과 같은 달력 3개월(UTC) 기준.
describe('isNewTeam', () => {
  const now = new Date('2026-11-26T06:00:00.000Z');

  it('만든 지 3개월이 안 됐으면 신생팀, 딱 3개월 전 같은 시각까지 포함한다', () => {
    expect(isNewTeam('2026-11-01T00:00:00.000Z', now)).toBe(true);
    expect(isNewTeam('2026-08-26T06:00:00.000Z', now)).toBe(true);
  });

  it('3개월이 지났으면 신생팀이 아니다', () => {
    expect(isNewTeam('2026-08-26T05:59:59.999Z', now)).toBe(false);
    expect(isNewTeam('2025-01-01T00:00:00.000Z', now)).toBe(false);
  });

  it('날짜가 없거나 읽을 수 없으면 배지를 달지 않는다', () => {
    expect(isNewTeam(undefined, now)).toBe(false);
    expect(isNewTeam(null, now)).toBe(false);
    expect(isNewTeam('not-a-date', now)).toBe(false);
  });
});
