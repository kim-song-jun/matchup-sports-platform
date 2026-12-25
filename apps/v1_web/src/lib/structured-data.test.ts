/**
 * 구조화 데이터의 계약은 두 가지다: **틀린 사실을 내보내지 않는 것**과
 * **script 태그를 깨뜨리지 않는 것**. 아래는 그 둘만 지킨다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoNonFootballCompetitionClaim } from '@/test/public-claims';
import { TEAM_LOGO_PRESETS } from './team-logo-presets';
import {
  buildBreadcrumbLd,
  buildTeamSubpageBreadcrumbLd,
  buildTournamentSubpageBreadcrumbLd,
  buildSiteIdentityLd,
  buildSportsEventLd,
  buildSportsTeamLd,
  organizationId,
  serializeJsonLd,
} from './structured-data';
import type { V1TeamDetail, V1TournamentDetail } from '@/types/api';

function tournament(overrides: Partial<V1TournamentDetail> = {}): V1TournamentDetail {
  return {
    id: 'tour-1',
    sportId: 'sport-1',
    sport: { code: 'futsal', name: '풋살' },
    title: '제2회 팀밋 풋살컵',
    status: 'open',
    format: 'group_knockout',
    kind: 'regular_tournament',
    registrationDeadlineAt: '2026-09-20T14:59:59.000Z',
    scheduledAt: '2026-10-01T01:00:00.000Z',
    scheduledEndAt: '2026-10-01T09:00:00.000Z',
    venue: '서울 강남 풋살파크',
    latitude: 37.5,
    longitude: 127.03,
    coverImageUrl: 'https://teameet.co.kr/uploads/cover.png',
    teamCount: 8,
    confirmedCount: 0,
    pendingPaymentCount: 0,
    entryFee: 120000,
    promoListSubtitle: '5대5 풋살 남자부',
    prizeSummary: '우승 100만원',
    ...overrides,
  } as unknown as V1TournamentDetail;
}

describe('serializeJsonLd', () => {
  it('본문에 섞인 </script> 가 스크립트 태그를 조기 종료시키지 못한다', () => {
    const serialized = serializeJsonLd({ name: '</script><img src=x onerror=alert(1)>' });

    expect(serialized).not.toContain('</script>');
    expect(serialized).not.toContain('<img');
    // 이스케이프해도 JSON 으로서의 값은 원문 그대로여야 한다 — 의미가 바뀌면 안 된다.
    expect(JSON.parse(serialized)).toEqual({ name: '</script><img src=x onerror=alert(1)>' });
  });
});

describe('buildSportsEventLd', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-10T00:00:00.000Z')); });
  afterEach(() => vi.useRealTimers());

  it('모집 중 상태라도 마감 또는 결제 대기를 포함한 정원 마감이면 신청 가능으로 광고하지 않는다', () => {
    for (const item of [
      tournament({ registrationDeadlineAt: '2026-09-09T14:59:59.000Z' }),
      tournament({ confirmedCount: 6, pendingPaymentCount: 2 }),
    ]) expect(buildSportsEventLd(item)?.offers).toMatchObject({ availability: 'https://schema.org/SoldOut' });
  });

  // 2026-10-27: 리그도 대회처럼 접수 중일 때만 신청을 받는다 — 진행 중이면 마감이 남아도 받지 않는다.
  it('리그는 접수 중일 때만 신청 가능으로 안내한다', () => {
    expect(buildSportsEventLd(tournament({ kind: 'regular_league', status: 'open', entryFeeConfigured: true }))?.offers)
      .toMatchObject({ availability: 'https://schema.org/InStock' });
    expect(buildSportsEventLd(tournament({ kind: 'regular_league', status: 'in_progress', entryFeeConfigured: true }))?.offers)
      .toMatchObject({ availability: 'https://schema.org/SoldOut' });
  });

  it('장소 이름만 있는 대회도 매치·팀과 같은 모양으로 국가가 든 address 를 싣고, 구장 이름을 도로명으로 지어내지 않는다', () => {
    const location = buildSportsEventLd(tournament())?.location as Record<string, unknown>;

    expect(location.name).toBe('서울 강남 풋살파크');
    expect(location.address).toEqual({ '@type': 'PostalAddress', addressCountry: 'KR' });
  });

  it('실제 등록된 대회 주소를 PostalAddress 로 제공한다', () => {
    const ld = buildSportsEventLd(tournament({ venueAddress: '  서울특별시 강남구 테헤란로 1  ' }));

    expect(ld?.location).toMatchObject({
      '@type': 'Place',
      name: '서울 강남 풋살파크',
      address: {
        '@type': 'PostalAddress',
        addressCountry: 'KR',
        streetAddress: '서울특별시 강남구 테헤란로 1',
      },
    });
  });

  it.each([null, '', '   '])('등록 주소가 %j이면 도로명 없이 국가만 든 PostalAddress 를 내보낸다', (venueAddress) => {
    const location = buildSportsEventLd(tournament({ venueAddress }))?.location as { address: Record<string, unknown> };

    expect(location.address).toEqual({ '@type': 'PostalAddress', addressCountry: 'KR' });
    expect(location.address).not.toHaveProperty('streetAddress');
  });

  it('일정이 확정된 대회는 화면에 보이는 값 그대로 SportsEvent 를 만든다', () => {
    const ld = buildSportsEventLd(tournament());

    expect(ld).toMatchObject({
      '@type': 'SportsEvent',
      name: '제2회 팀밋 풋살컵',
      sport: '풋살',
      startDate: '2026-10-01T01:00:00.000Z',
      endDate: '2026-10-01T09:00:00.000Z',
      eventStatus: 'https://schema.org/EventScheduled',
      organizer: { '@id': organizationId() },
    });
    expect(ld?.location).toMatchObject({
      '@type': 'Place',
      name: '서울 강남 풋살파크',
      geo: { '@type': 'GeoCoordinates', latitude: 37.5, longitude: 127.03 },
    });
    expect(ld?.offers).toMatchObject({
      price: 120000,
      priceCurrency: 'KRW',
      availability: 'https://schema.org/InStock',
      validThrough: '2026-09-20T14:59:59.000Z',
    });
  });

  it('일정 미정 대회는 LD 자체를 내보내지 않는다 — 없는 날짜를 지어내지 않기 위해', () => {
    expect(buildSportsEventLd(tournament({ scheduledAt: null }))).toBeNull();
  });

  it('취소된 대회는 EventCancelled 로 표시한다', () => {
    expect(buildSportsEventLd(tournament({ status: 'cancelled' }))?.eventStatus).toBe(
      'https://schema.org/EventCancelled',
    );
  });

  it('모집이 끝난 대회를 InStock 으로 광고하지 않는다', () => {
    expect(buildSportsEventLd(tournament({ status: 'completed' }))?.offers).toMatchObject({
      availability: 'https://schema.org/SoldOut',
    });
  });

  it('상대 경로 이미지를 절대 URL 로 바꾼다 — 크롤러가 해석할 수 있게', () => {
    // API 는 이미지를 `/uploads/...` 로만 내려준다(실측). 그대로 두면 JSON-LD 의 image 가
    // 상대 경로로 나가 크롤러가 해석하지 못한다.
    expect(buildSportsEventLd(tournament({ coverImageUrl: '/uploads/cover.png' }), {})?.image).toBe(
      'https://teameet.co.kr/uploads/cover.png',
    );
  });

  it('이미 절대 URL 인 이미지는 건드리지 않는다', () => {
    expect(
      buildSportsEventLd(tournament(), { image: 'https://cdn.example.com/a.png' })?.image,
    ).toBe('https://cdn.example.com/a.png');
  });

  it('좌표가 없으면 geo 를 붙이지 않는다', () => {
    const ld = buildSportsEventLd(tournament({ latitude: null, longitude: null }));
    expect(ld?.location).not.toHaveProperty('geo');
  });

  it('장소 미정이면 location 을 붙이지 않는다', () => {
    expect(buildSportsEventLd(tournament({ venue: null }))).not.toHaveProperty('location');
  });

  it('description 은 검색 메타 설명과 같은 문장이라 대회 이름·일정·장소와 상금 문구를 담는다', () => {
    const description = String(buildSportsEventLd(tournament())?.description);

    expect(description.startsWith('제2회 팀밋 풋살컵 · ')).toBe(true);
    expect(description).toContain('서울 강남 풋살파크');
    expect(description).toContain('참가비 120,000원');
    expect(description).toContain('우승 100만원');
  });

  it('부문만 다른 대회는 description 도 서로 다르다', () => {
    const descriptions = ['(3학년부)', '(남성부)', '(여성 한음부)'].map((division) =>
      buildSportsEventLd(tournament({ title: `제3회 회장배${division}` }))?.description,
    );

    expect(new Set(descriptions).size).toBe(3);
  });

  it('대표 이미지가 없으면 og:image 와 같은 기본 이미지를 싣는다', () => {
    expect(buildSportsEventLd(tournament({ coverImageUrl: null }))?.image).toBe('https://teameet.co.kr/opengraph-image');
  });

  it('참가 팀 수를 참석 인원 필드에 넣지 않는다 — 값의 의미가 다르다', () => {
    // maximumAttendeeCapacity 는 '최대 참석 인원(개인)'이다. 팀 수를 넣으면 8명 대회처럼
    // 읽혀 검색엔진이 틀린 사실을 갖게 된다.
    expect(buildSportsEventLd(tournament({ teamCount: 8 }))).not.toHaveProperty('maximumAttendeeCapacity');
  });

  it('무료 대회는 참가비 0 을 명시한다 — 필드 누락으로 "미확인"이 되지 않게', () => {
    const ld = buildSportsEventLd(tournament({ entryFee: 0 }));
    expect(ld?.offers).toMatchObject({ price: 0, priceCurrency: 'KRW' });
    expect(ld?.isAccessibleForFree).toBe(true);
  });
});

describe('buildSportsTeamLd', () => {
  /** 팀 **상세** 응답 모양 — 로고·소개가 `profile` 아래에 있는 것이 목록 응답과 다른 점이다. */
  function team(profile: Partial<V1TeamDetail['profile']> = {}): V1TeamDetail {
    return {
      id: 'team-1',
      teamId: 'team-1',
      name: '강남 FC',
      sport: { sportId: 's1', name: '풋살' },
      // 실제 shape: regionName 은 표시용 전체 이름, region.name 은 하위 지역명만.
      regionName: '서울 송파구',
      region: { regionId: 'r1', name: '송파구', parentName: '서울' },
      profile: {
        logoUrl: null,
        coverImageUrl: null,
        introduction: '주말   저녁에\n모이는 팀입니다',
        ...profile,
      },
    } as unknown as V1TeamDetail;
  }

  it('상세 응답의 profile 에서 로고·소개를 읽는다 — 목록 구조로 읽으면 통째로 빠진다', () => {
    // 실사고: 목록 타입(`logoUrl` 최상위)으로 읽어 로고·커버·소개가 전부 LD 에서 누락됐다.
    const ld = buildSportsTeamLd(team({ logoUrl: '/images/team-logos/a.jpg' }));

    expect(ld.logo).toBe('https://teameet.co.kr/images/team-logos/a.jpg');
    expect(ld.image).toBe('https://teameet.co.kr/images/team-logos/a.jpg');
    expect(ld.description).toBe('주말 저녁에 모이는 팀입니다');
  });

  it('커버가 있으면 커버를 대표 이미지로 쓴다', () => {
    const ld = buildSportsTeamLd(team({ logoUrl: '/a.png', coverImageUrl: '/b.png' }));

    expect(ld.image).toBe('https://teameet.co.kr/b.png');
    expect(ld.logo).toBe('https://teameet.co.kr/a.png');
  });

  it('저장 로고가 없는 팀도 metadata와 같은 로컬 엠블럼을 SportsTeam 로고와 이미지로 쓴다', () => {
    const ld = buildSportsTeamLd(team());

    expect(ld.logo).toBeTypeOf('string');
    expect(TEAM_LOGO_PRESETS).toContain(new URL(ld.logo as string).pathname);
    expect(ld.image).toBe(ld.logo);
  });

  it('팀 화면의 종목·지역을 SportsTeam 으로 옮긴다', () => {
    const ld = buildSportsTeamLd(team());

    expect(ld).toMatchObject({
      '@type': 'SportsTeam',
      name: '강남 FC',
      sport: '풋살',
      memberOf: { '@id': organizationId() },
    });
    // 화면 표기와 같은 '서울 송파구' 여야 한다 — region.name('송파구')만 쓰면 정보가 깎인다.
    expect(ld.location).toMatchObject({ '@type': 'Place', name: '서울 송파구' });
  });

  it('regionName 이 없으면 부모 지역과 조합해 같은 형태를 만든다', () => {
    const base = team();
    const ld = buildSportsTeamLd({ ...base, regionName: undefined } as unknown as V1TeamDetail);

    expect(ld.location).toMatchObject({ name: '서울 송파구' });
  });

  it('소개에 적은 전화번호는 가리고, 번호가 없는 소개는 글자를 그대로 둔다', () => {
    expect(buildSportsTeamLd(team({ introduction: '가입 문의는 010-1234-5678 로 주세요' })).description)
      .toBe('가입 문의는 ***-****-**** 로 주세요');
    expect(buildSportsTeamLd(team({ introduction: '매주 토요일 7시, 연락은 인스타 DM 으로' })).description)
      .toBe('매주 토요일 7시, 연락은 인스타 DM 으로');
  });

  it('줄바꿈으로 갈라 적은 번호도 한 줄로 접은 뒤 가린다', () => {
    expect(buildSportsTeamLd(team({ introduction: '문의 010 1234\n5678 환영' })).description).toBe('문의 ***-****-**** 환영');
  });

  it('공백만 있는 소개는 description 을 아예 넣지 않는다', () => {
    const ld = buildSportsTeamLd(team({ introduction: '  \n\n  ' }));

    expect(ld).not.toHaveProperty('description');
  });

  it('지역 정보가 아예 없으면 location 을 붙이지 않는다', () => {
    const base = team();
    const ld = buildSportsTeamLd({ ...base, regionName: undefined, region: null } as unknown as V1TeamDetail);

    expect(ld).not.toHaveProperty('location');
  });

});

describe('buildSiteIdentityLd', () => {
  it('Organization 과 WebSite 를 각각 한 번씩만 선언하고 서로 잇는다', () => {
    const graph = buildSiteIdentityLd({ contactEmail: 'help@example.com' })['@graph'] as Array<Record<string, unknown>>;
    const types = graph.map((node) => node['@type']);

    expect(types).toEqual(['Organization', 'WebSite']);
    expect(graph[1].publisher).toEqual({ '@id': organizationId() });
  });

  it('contactPoint 이메일은 넘겨받은 사업자 정보 값이다', () => {
    const graph = buildSiteIdentityLd({ contactEmail: 'help@example.com' })['@graph'] as Array<Record<string, unknown>>;
    expect(graph[0].contactPoint).toMatchObject({ '@type': 'ContactPoint', email: 'help@example.com' });
  });

  it('Organization 설명이 대회 종목을 축구·풋살 밖으로 약속하지 않는다', () => {
    const graph = buildSiteIdentityLd({ contactEmail: 'help@example.com' })['@graph'] as Array<Record<string, unknown>>;
    expectNoNonFootballCompetitionClaim(String(graph[0].description));
  });
});

describe('buildBreadcrumbLd', () => {
  it('순서를 1부터 매기고 절대 URL 로 만든다', () => {
    const ld = buildBreadcrumbLd([
      { name: '대회', path: '/tournaments' },
      { name: '풋살컵', path: '/tournaments/tour-1' },
    ]);

    expect(ld.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: '대회', item: 'https://teameet.co.kr/tournaments' },
      {
        '@type': 'ListItem',
        position: 2,
        name: '풋살컵',
        item: 'https://teameet.co.kr/tournaments/tour-1',
      },
    ]);
  });
});

describe('buildTournamentSubpageBreadcrumbLd · buildTeamSubpageBreadcrumbLd', () => {
  it('대회 하위 화면은 대회 > 대회명 > 화면명 3단 경로를 만든다', () => {
    const ld = buildTournamentSubpageBreadcrumbLd({ id: 't 1', title: '풋살컵' }, { name: '대진표', segment: 'bracket' });
    expect(ld.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: '대회', item: 'https://teameet.co.kr/tournaments' },
      { '@type': 'ListItem', position: 2, name: '풋살컵', item: 'https://teameet.co.kr/tournaments/t%201' },
      { '@type': 'ListItem', position: 3, name: '대진표', item: 'https://teameet.co.kr/tournaments/t%201/bracket' },
    ]);
  });

  it('팀 하위 화면은 팀 > 팀명 > 화면명 3단 경로를 만든다', () => {
    const ld = buildTeamSubpageBreadcrumbLd({ id: 'team-1', name: '한강 FC' }, { name: '전적', segment: 'records' });
    expect(ld.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: '팀', item: 'https://teameet.co.kr/teams' },
      { '@type': 'ListItem', position: 2, name: '한강 FC', item: 'https://teameet.co.kr/teams/team-1' },
      { '@type': 'ListItem', position: 3, name: '전적', item: 'https://teameet.co.kr/teams/team-1/records' },
    ]);
  });
});
