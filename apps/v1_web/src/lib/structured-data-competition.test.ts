import { describe, expect, it } from 'vitest';
import type { PublicMatchDetail } from '@/components/public-game-records/types';
import { buildSportsEventLd, buildTeamMatchEventLd } from '@/lib/structured-data';
import { buildFixtureEventLd } from '@/lib/structured-data-competition';
import type { V1TeamMatch, V1TournamentDetail } from '@/types/api';

const fixture = (over: Partial<PublicMatchDetail> = {}) => ({
  tournamentId: 't1', tournamentTitle: '가을 풋살컵', fixtureId: 'f1', round: '결승',
  scheduledAt: '2026-10-03T01:00:00.000Z', venue: '송파 풋살파크', fieldName: 'A코트', status: 'completed',
  home: { registrationId: 'r1', teamId: 'team-a', teamName: '송파 유나이티드' },
  away: { registrationId: 'r2', teamId: 'team-b', teamName: '한강 로버스' },
  scoreStatus: 'official', score: { home: 2, away: 1, penalties: null },
  ...over,
}) as PublicMatchDetail;

const TOURNAMENT_KIND = { isRegularLeague: false } as const;
const LEAGUE_KIND = { isRegularLeague: true } as const;

describe('buildFixtureEventLd', () => {
  it('경기 자체의 공개 사실과 팀 연결은 싣되 미완성 상위 Event 를 참조하지 않는다', () => {
    const ld = buildFixtureEventLd(fixture(), TOURNAMENT_KIND);

    expect(ld).toMatchObject({ name: '송파 유나이티드 vs 한강 로버스 | 가을 풋살컵 결승', startDate: '2026-10-03T01:00:00.000Z' });
    expect(ld).not.toHaveProperty('superEvent');
    expect(ld?.homeTeam).toMatchObject({ '@id': 'https://teameet.co.kr/teams/team-a#team' });
    expect(ld?.location).toMatchObject({ name: '송파 풋살파크 A코트' });
  });

  it('장소 스냅샷에 좌표가 있으면 geo 와 도로명 주소를 싣고, 없으면 geo 를 지어내지 않는다', () => {
    const place = { name: '송파 풋살파크', address: '서울 송파구 올림픽로 1', latitude: 37.51, longitude: 127.1, provider: 'kakao' as const, providerPlaceId: 'k1' };
    const withGeo = buildFixtureEventLd(fixture({ place }), TOURNAMENT_KIND)?.location as Record<string, unknown>;
    expect(withGeo.geo).toEqual({ '@type': 'GeoCoordinates', latitude: 37.51, longitude: 127.1 });
    expect(withGeo.address).toMatchObject({ streetAddress: '서울 송파구 올림픽로 1' });

    const nameOnly = buildFixtureEventLd(fixture({ place: { ...place, latitude: null, longitude: null, provider: null, providerPlaceId: null } }), TOURNAMENT_KIND)?.location as Record<string, unknown>;
    expect(nameOnly).not.toHaveProperty('geo');
    expect(buildFixtureEventLd(fixture(), TOURNAMENT_KIND)?.location).not.toHaveProperty('geo');
  });

  it('description 은 검색 메타 설명과 같은 문장이고, 확정된 점수만 싣는다', () => {
    const official = String(buildFixtureEventLd(fixture(), TOURNAMENT_KIND)?.description);

    expect(official).toContain('최종 스코어 송파 유나이티드 2 : 1 한강 로버스');
    expect(official).toContain('송파 풋살파크 A코트');
    for (const scoreStatus of ['pending', 'live'] as const) {
      const unconfirmed = String(buildFixtureEventLd(fixture({ scoreStatus }), TOURNAMENT_KIND)?.description);
      expect(unconfirmed).toContain('송파 유나이티드 vs 한강 로버스');
      expect(unconfirmed).not.toContain('최종 스코어');
      expect(unconfirmed).not.toContain('2 : 1');
    }
  });

  it('같은 대회의 다른 경기는 description 이 서로 다르다', () => {
    const rematch = buildFixtureEventLd(fixture({ round: '조별리그', home: { registrationId: 'r3', teamId: 'team-c', teamName: '잠실 FC' } }), TOURNAMENT_KIND);

    expect(rematch?.description).not.toBe(buildFixtureEventLd(fixture(), TOURNAMENT_KIND)?.description);
  });

  it('이미지는 og:image 와 같은 기본 이미지를 싣는다', () => {
    expect(buildFixtureEventLd(fixture(), TOURNAMENT_KIND)?.image).toBe('https://teameet.co.kr/opengraph-image');
  });

  it('맞붙는 두 팀을 homeTeam·awayTeam 과 같은 @id 로 performer 에도 싣고, 모르는 팀은 지어내지 않는다', () => {
    const both = buildFixtureEventLd(fixture(), TOURNAMENT_KIND);
    expect(both?.performer).toEqual([both?.homeTeam, both?.awayTeam]);
    expect(both?.performer).toEqual([
      expect.objectContaining({ '@id': 'https://teameet.co.kr/teams/team-a#team' }),
      expect.objectContaining({ '@id': 'https://teameet.co.kr/teams/team-b#team' }),
    ]);

    expect(buildFixtureEventLd(fixture({ away: null }), TOURNAMENT_KIND)?.performer).toEqual([
      expect.objectContaining({ name: '송파 유나이티드' }),
    ]);
    expect(buildFixtureEventLd(fixture({ home: null, away: null }), TOURNAMENT_KIND)).not.toHaveProperty('performer');
  });

  it('대회 경기는 대회 경기 주소를, 리그 경기는 리그 경기 주소를 url 과 @id 로 쓴다', () => {
    const tournamentLd = buildFixtureEventLd(fixture(), TOURNAMENT_KIND);
    const leagueLd = buildFixtureEventLd(fixture(), LEAGUE_KIND);

    expect(tournamentLd).toMatchObject({
      url: 'https://teameet.co.kr/tournaments/t1/matches/f1',
      '@id': 'https://teameet.co.kr/tournaments/t1/matches/f1#event',
    });
    expect(leagueLd).toMatchObject({
      url: 'https://teameet.co.kr/league-matches/t1/fixtures/f1',
      '@id': 'https://teameet.co.kr/league-matches/t1/fixtures/f1#event',
    });
    // 주소 말고는 두 종류의 내용이 같다 — 종류가 바꾸는 것은 대표 주소뿐이다.
    expect({ ...leagueLd, url: null, '@id': null }).toEqual({ ...tournamentLd, url: null, '@id': null });
  });

  it('리그 경기의 SportsEvent url 은 리그 경기 페이지가 자기 canonical 로 내는 주소와 같다', () => {
    const teamMatch = {
      teamMatchId: 'f1', title: '1주차', sportName: '풋살', startsAt: '2026-10-03T01:00:00.000Z',
      placeName: '송파 풋살파크', status: 'matched', hostTeam: { teamId: 'team-a', name: '송파 유나이티드' },
    } as unknown as V1TeamMatch;
    const leagueFixturePageLd = buildTeamMatchEventLd(teamMatch, 'f1', { path: '/league-matches/t1/fixtures/f1' });

    expect(buildFixtureEventLd(fixture(), LEAGUE_KIND)?.url).toBe(leagueFixturePageLd?.url);
  });

  it('일정 미정 경기는 LD 를 내지 않고, 취소 경기는 취소 상태로 적는다', () => {
    expect(buildFixtureEventLd(fixture({ scheduledAt: null }), TOURNAMENT_KIND)).toBeNull();
    expect(buildFixtureEventLd(fixture({ status: 'cancelled' }), TOURNAMENT_KIND)?.eventStatus).toBe('https://schema.org/EventCancelled');
  });
});

describe('리그 대진 LD (buildTeamMatchEventLd + path 옵션)', () => {
  it('리그 경기 주소를 @id 로 쓰되 미완성 상위 Event 는 참조하지 않는다', () => {
    const teamMatch = {
      teamMatchId: 'f9', title: '1주차', sportName: '풋살', startsAt: '2026-09-20T01:00:00.000Z',
      placeName: '송파 풋살파크', status: 'matched', hostTeam: { teamId: 'team-a', name: '송파 유나이티드' },
    } as unknown as V1TeamMatch;

    const ld = buildTeamMatchEventLd(teamMatch, 'f9', { path: '/league-matches/lg1/fixtures/f9' });

    expect(ld?.['@id']).toBe('https://teameet.co.kr/league-matches/lg1/fixtures/f9#event');
    expect(ld).not.toHaveProperty('superEvent');
    expect(buildTeamMatchEventLd(teamMatch, 'f9')?.['@id']).toBe('https://teameet.co.kr/team-matches/f9#event');
  });
});

describe('buildSportsEventLd — 참가비 미설정 리그 게이트', () => {
  const event = (over: Partial<V1TournamentDetail>) => buildSportsEventLd({
    id: 'x1', title: '송파 풋살 리그', scheduledAt: '2026-10-03T01:00:00.000Z', status: 'open',
    sport: { code: 'futsal', name: '풋살' }, kind: 'regular_league', entryFee: 0, entryFeeConfigured: false,
    registrationDeadlineAt: null, coverImageUrl: null,
    ...over,
  } as V1TournamentDetail);

  it('미설정 리그는 무료도 가격도 말하지 않는다', () => {
    const ld = event({});

    expect(ld).not.toHaveProperty('offers');
    expect(ld).not.toHaveProperty('isAccessibleForFree');
  });

  it('참가비를 확정한 리그는 0원이면 무료, 유료면 가격을 싣는다', () => {
    expect(event({ entryFeeConfigured: true })).toMatchObject({ isAccessibleForFree: true, offers: { price: 0 } });
    expect(event({ entryFeeConfigured: true, entryFee: 70000 })).toMatchObject({
      isAccessibleForFree: false,
      offers: { price: 70000 },
    });
  });

  it('대회는 entryFeeConfigured 와 무관하게 현행대로 가격을 싣는다', () => {
    expect(event({ kind: 'regular_tournament', entryFee: 0 })).toMatchObject({
      isAccessibleForFree: true,
      offers: { price: 0 },
    });
  });
});
