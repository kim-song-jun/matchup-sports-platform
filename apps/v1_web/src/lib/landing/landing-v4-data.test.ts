import { describe, expect, it } from 'vitest';
import type { CursorPage, V1Team, V1TeamMatch, V1TournamentListItem, V1TournamentListPage } from '@/types/api';
import { formatLandingCount, idleSportsText, sportChips, summarizeLandingData } from './landing-v4-data';

const NOW = new Date('2026-09-28T00:00:00.000Z');
const FUTURE = '2026-10-01T09:00:00.000Z';
const PAST = '2026-09-01T09:00:00.000Z';

function tournament(overrides: Partial<V1TournamentListItem>): V1TournamentListItem {
  return {
    id: 't-default',
    title: '기본 대회',
    status: 'open',
    kind: 'regular_tournament',
    scheduledAt: FUTURE,
    registrationDeadlineAt: null,
    teamCount: 4,
    confirmedCount: 0,
    pendingPaymentCount: 0,
    sport: { code: 'futsal', name: '풋살' },
    promoHomeEnabled: false,
    promoHomePriority: 0,
    promoHomeDateText: null,
    promoHomeLocationText: null,
    promoHomeTeamsText: null,
    promoHomePrizeText: null,
    ...overrides,
  } as V1TournamentListItem;
}

function teamMatch(overrides: Partial<V1TeamMatch>): V1TeamMatch {
  return {
    id: overrides.id ?? 'tm-default',
    title: '기본 팀매치',
    status: 'matched',
    startsAt: FUTURE,
    sport: { sportId: 's', name: '풋살' },
    hostTeam: { teamId: 'h', name: '홈팀' },
    approvedOpponentTeam: { teamId: 'o', name: '상대팀' },
    ...overrides,
  } as V1TeamMatch;
}

function tournamentPage(items: V1TournamentListItem[], hasNext = false): V1TournamentListPage {
  return { items, pageInfo: { nextCursor: null, hasNext } };
}

function cursorPage<T>(items: T[], hasNext = false): CursorPage<T> {
  return { items, nextCursor: null, pageInfo: { nextCursor: null, hasNext } };
}

describe('summarizeLandingData', () => {
  it('홍보(promoHomeEnabled)가 꺼진 대회는 지금 열려 있어요에서 빠진다', () => {
    const on = tournament({ id: 'on', promoHomeEnabled: true });
    const off = tournament({ id: 'off', promoHomeEnabled: false });
    const data = summarizeLandingData(null, tournamentPage([off, on]), null, NOW);
    expect(data.tournaments.map((c) => c.id)).toEqual(['on']);
  });

  it('상태 우선순위(in_progress > open > closed)로 정렬하고 최대 3개만 남긴다', () => {
    const closed = tournament({ id: 'closed', status: 'closed', promoHomeEnabled: true });
    const open = tournament({ id: 'open', status: 'open', promoHomeEnabled: true });
    const open2 = tournament({ id: 'open2', status: 'open', promoHomeEnabled: true, promoHomePriority: 1 });
    const inProgress = tournament({ id: 'live', status: 'in_progress', promoHomeEnabled: true });
    const data = summarizeLandingData(null, tournamentPage([closed, open2, open, inProgress]), null, NOW);
    expect(data.tournaments.map((c) => c.id)).toEqual(['live', 'open', 'open2']);
  });

  it('지난 팀매치·상대 미확정 팀매치는 제외하고, 조건을 만족하는 것만 남긴다', () => {
    const upcoming = teamMatch({ id: 'upcoming', startsAt: FUTURE });
    const past = teamMatch({ id: 'past', startsAt: PAST });
    const noOpponent = teamMatch({ id: 'no-opponent', startsAt: FUTURE, approvedOpponentTeam: null });
    const data = summarizeLandingData(cursorPage([past, noOpponent, upcoming]), null, null, NOW);
    expect(data.teamMatches.map((c) => c.id)).toEqual(['upcoming']);
  });

  it('시간을 정하지 않은 팀매치는 빼고 나머지는 그대로 둔다', () => {
    const data = summarizeLandingData(cursorPage([teamMatch({ id: 'tbd', startsAt: null }), teamMatch({ id: 'timed', startsAt: FUTURE })]), null, null, NOW);
    expect(data.teamMatches.map((c) => c.id)).toEqual(['timed']);
  });

  it('팀매치는 startsAt 오름차순으로 정렬한다', () => {
    const later = teamMatch({ id: 'later', startsAt: '2026-10-05T09:00:00.000Z' });
    const sooner = teamMatch({ id: 'sooner', startsAt: '2026-10-02T09:00:00.000Z' });
    const data = summarizeLandingData(cursorPage([later, sooner]), null, null, NOW);
    expect(data.teamMatches.map((c) => c.id)).toEqual(['sooner', 'later']);
  });

  it('실제 양 팀 ID를 랜딩 팀매치 모델에 보존한다', () => {
    const data = summarizeLandingData(
      cursorPage([teamMatch({
        id: 'team-match-with-identities',
        hostTeam: { teamId: 'real-host-team', name: '홈팀', logoUrl: null },
        approvedOpponentTeam: { teamId: 'real-opponent-team', name: '상대팀', logoUrl: null },
      })]),
      null,
      null,
      NOW,
    );

    expect(data.teamMatches[0]).toMatchObject({
      hostTeamId: 'real-host-team',
      opponentTeamId: 'real-opponent-team',
    });
  });

  it('다음 페이지가 있어도 이번 페이지에 모집 중이 0개면 "0개 이상"이 아니라 "0개"다', () => {
    const none = summarizeLandingData(null, tournamentPage([tournament({ status: 'completed' })], true), null, NOW);
    expect(formatLandingCount(none.counts.tournamentsOpen)).toBe('0개');
    const some = summarizeLandingData(null, tournamentPage([tournament({ status: 'open' })], true), null, NOW);
    expect(formatLandingCount(some.counts.tournamentsOpen)).toBe('1개 이상');
  });

  it('pageInfo.hasNext 가 있으면 more:true 로 "N개 이상" 표기를 만든다', () => {
    const data = summarizeLandingData(
      cursorPage([teamMatch({})], true),
      null,
      cursorPage([{ id: 'a' } as V1Team], false),
      NOW,
    );
    expect(data.counts.teamMatches).toEqual({ value: 1, more: true });
    expect(formatLandingCount(data.counts.teamMatches)).toBe('1개 이상');
    expect(data.counts.teams).toEqual({ value: 1, more: false });
    expect(formatLandingCount(data.counts.teams)).toBe('1개');
  });

  it('종목별로 팀매치·대회·팀 건수를 집계한다', () => {
    const data = summarizeLandingData(
      cursorPage([teamMatch({ sport: { sportId: 's', name: '축구' } }), teamMatch({ sport: { sportId: 's', name: '축구' } })]),
      tournamentPage([tournament({ sport: { code: 'soccer', name: '축구' } })]),
      cursorPage([{ sport: { sportId: 's', name: '풋살' } } as V1Team]),
      NOW,
    );
    expect(data.bySport['축구']).toEqual({ teamMatches: 2, tournaments: 1, teams: 0 });
    expect(data.bySport['풋살']).toEqual({ teamMatches: 0, tournaments: 0, teams: 1 });
  });

  it('세 목록이 모두 null 이면 수치·종목 집계 없이 hasAnyData 도 false 다', () => {
    const data = summarizeLandingData(null, null, null, NOW);
    expect(data.counts).toEqual({ teamMatches: null, tournaments: null, tournamentsOpen: null, teams: null });
    expect(data.bySport).toEqual({});
    expect(data.hasAnyData).toBe(false);
    expect(data.tournaments).toEqual([]);
    expect(data.teamMatches).toEqual([]);
  });

  it('일부만 실패해도 hasAnyData 는 true 이고, 실패한 목록만 null 로 남는다', () => {
    const data = summarizeLandingData(cursorPage([teamMatch({})]), null, null, NOW);
    expect(data.hasAnyData).toBe(true);
    expect(data.counts.teamMatches).toEqual({ value: 1, more: false });
    expect(data.counts.tournaments).toBeNull();
  });

  it('모집 중(open) 대회 개수를 페이지 안에서 따로 센다', () => {
    const data = summarizeLandingData(
      null,
      tournamentPage([tournament({ status: 'open' }), tournament({ status: 'closed' }), tournament({ status: 'open' })]),
      null,
      NOW,
    );
    expect(data.counts.tournamentsOpen).toEqual({ value: 2, more: false });
  });

  it('신청 마감 시각이 지난 raw open 홍보 대회는 마감으로 보이고 모집 중 개수와 정원 칸에서 빠진다', () => {
    const expired = tournament({
      id: 'expired',
      status: 'open',
      kind: 'regular_tournament',
      promoHomeEnabled: true,
      registrationDeadlineAt: new Date(NOW.getTime() - 1).toISOString(),
      teamCount: 4,
      confirmedCount: 1,
      pendingPaymentCount: 0,
    });
    const data = summarizeLandingData(null, tournamentPage([expired]), null, NOW);

    expect(data.tournaments[0]).toMatchObject({ status: 'closed', statusLabel: '모집 마감', slots: null });
    expect(data.counts.tournamentsOpen).toEqual({ value: 0, more: false });
  });

  it('입금 대기가 정원을 채운 raw open 홍보 대회는 마감으로 보이고 모집 중 개수와 정원 칸에서 빠진다', () => {
    const full = tournament({
      id: 'full',
      status: 'open',
      kind: 'regular_tournament',
      promoHomeEnabled: true,
      registrationDeadlineAt: FUTURE,
      teamCount: 4,
      confirmedCount: 3,
      pendingPaymentCount: 1,
    });
    const data = summarizeLandingData(null, tournamentPage([full]), null, NOW);

    expect(data.tournaments[0]).toMatchObject({ status: 'closed', statusLabel: '모집 마감', slots: null });
    expect(data.counts.tournamentsOpen).toEqual({ value: 0, more: false });
  });

  it('마감되지 않고 정원에 여유가 있는 raw open 대회는 모집 중으로 유지한다', () => {
    const open = tournament({
      id: 'open',
      status: 'open',
      kind: 'regular_tournament',
      promoHomeEnabled: true,
      registrationDeadlineAt: FUTURE,
      teamCount: 4,
      confirmedCount: 1,
      pendingPaymentCount: 1,
    });
    const data = summarizeLandingData(null, tournamentPage([open]), null, NOW);

    expect(data.tournaments[0]).toMatchObject({ status: 'open', statusLabel: '모집 중', slots: { confirmed: 1, total: 4, remaining: 2 } });
    expect(data.counts.tournamentsOpen).toEqual({ value: 1, more: false });
  });

  it('정규 리그의 모집 중이 아닌 진행 상태는 마감 계산으로 다시 라벨링하지 않는다', () => {
    const inProgressLeague = tournament({
      id: 'league-in-progress',
      status: 'in_progress',
      kind: 'regular_league',
      promoHomeEnabled: true,
      registrationDeadlineAt: FUTURE,
      teamCount: 4,
      confirmedCount: 4,
      pendingPaymentCount: 0,
    });
    const data = summarizeLandingData(null, tournamentPage([inProgressLeague]), null, NOW);

    expect(data.tournaments[0]).toMatchObject({ status: 'in_progress', statusLabel: '진행 중', slots: null });
  });

  it('신청 마감 시각이 지난 raw open 정규 리그도 모집 마감으로 보인다', () => {
    const expiredLeague = tournament({
      id: 'expired-league',
      status: 'open',
      kind: 'regular_league',
      promoHomeEnabled: true,
      registrationDeadlineAt: new Date(NOW.getTime() - 1).toISOString(),
      teamCount: 4,
      confirmedCount: 1,
      pendingPaymentCount: 0,
    });
    const data = summarizeLandingData(null, tournamentPage([expiredLeague]), null, NOW);

    expect(data.tournaments[0]).toMatchObject({ status: 'closed', statusLabel: '모집 마감', slots: null });
    expect(data.counts.tournamentsOpen).toEqual({ value: 0, more: false });
  });

  it('마감 전 raw open 정규 리그는 모집 중 상태를 유지한다', () => {
    const openLeague = tournament({
      id: 'open-league',
      status: 'open',
      kind: 'regular_league',
      promoHomeEnabled: true,
      registrationDeadlineAt: FUTURE,
      teamCount: 4,
      confirmedCount: 1,
      pendingPaymentCount: 0,
    });
    const data = summarizeLandingData(null, tournamentPage([openLeague]), null, NOW);

    expect(data.tournaments[0]).toMatchObject({ status: 'open', statusLabel: '모집 중', slots: null });
    expect(data.counts.tournamentsOpen).toEqual({ value: 1, more: false });
  });

  it('팀매치는 최대 6개까지 남기고, 로고·장소·형식·수준을 싣는다(없는 값은 null)', () => {
    const items = Array.from({ length: 7 }, (_, i) =>
      teamMatch({ id: `m${i}`, startsAt: `2026-10-0${i + 1}T09:00:00.000Z` }),
    );
    items[0] = teamMatch({
      id: 'm0',
      startsAt: '2026-10-01T09:00:00.000Z',
      hostTeam: { teamId: 'h', name: '마포 레인저스', logoUrl: '/logo/h.png' },
      approvedOpponentTeam: { teamId: 'o', name: '한강 로버스', logoUrl: null },
      place: { name: '케이풋살파크', address: null, latitude: null, longitude: null, provider: null, providerPlaceId: null },
      matchFormat: '4:4',
      levelLabel: '입문',
    });
    const data = summarizeLandingData(cursorPage(items), null, null, NOW);
    expect(data.teamMatches).toHaveLength(6);
    expect(data.teamMatches[0]).toMatchObject({
      hostName: '마포 레인저스',
      hostLogoUrl: '/logo/h.png',
      opponentLogoUrl: null,
      place: '케이풋살파크',
      formatText: '4:4',
      levelLabel: '입문',
    });
    expect(data.teamMatches[1]).toMatchObject({ hostLogoUrl: null, place: null, formatText: null, levelLabel: null });
  });

  it('대회 이미지는 홈 홍보 이미지 > 커버 > null 순이고, 형식 라벨은 리그를 먼저 가른다', () => {
    const promo = tournament({ id: 'a', promoHomeEnabled: true, promoHomeImageUrl: '/p.png', coverImageUrl: '/c.png', format: 'knockout', kind: 'regular_tournament' });
    const cover = tournament({ id: 'b', promoHomeEnabled: true, promoHomeImageUrl: null, coverImageUrl: '/c.png', format: 'group_knockout', kind: 'regular_league' });
    const none = tournament({ id: 'c', promoHomeEnabled: true, promoHomeImageUrl: null, coverImageUrl: null, format: 'group_knockout', kind: null });
    const byId = Object.fromEntries(summarizeLandingData(null, tournamentPage([promo, cover, none]), null, NOW).tournaments.map((t) => [t.id, t]));
    expect([byId.a.imageUrl, byId.b.imageUrl, byId.c.imageUrl]).toEqual(['/p.png', '/c.png', null]);
    expect([byId.a.formatLabel, byId.b.formatLabel, byId.c.formatLabel]).toEqual(['토너먼트', '리그 방식', '조별리그 + 토너먼트']);
  });

  it('정원 칸은 모집 중 대회에만 있고, 리그 판정은 format 이 아니라 kind 로 한다', () => {
    const open = tournament({ id: 'open', status: 'open', promoHomeEnabled: true, teamCount: 4, confirmedCount: 1, format: 'knockout', kind: null });
    // format='league' 인 리그 방식 대회는 진짜 대회라 정원이 있다 — 정원을 잃으면 안 된다
    const leagueFormat = tournament({ id: 'leagueFormat', status: 'open', promoHomeEnabled: true, teamCount: 8, confirmedCount: 2, format: 'league', kind: 'regular_tournament' });
    const mirror = tournament({ id: 'mirror', status: 'open', promoHomeEnabled: true, teamCount: 8, confirmedCount: 0, format: 'group_knockout', kind: 'regular_league' });
    const byId = Object.fromEntries(summarizeLandingData(null, tournamentPage([open, leagueFormat, mirror]), null, NOW).tournaments.map((t) => [t.id, t]));
    expect(byId.open.slots).toEqual({ confirmed: 1, total: 4, remaining: 3 });
    expect(byId.leagueFormat.slots).toEqual({ confirmed: 2, total: 8, remaining: 6 });
    expect(byId.mirror.slots).toBeNull();

    const live = tournament({ id: 'live', status: 'in_progress', promoHomeEnabled: true, teamCount: 4, confirmedCount: 4, format: 'knockout', kind: null });
    expect(summarizeLandingData(null, tournamentPage([live]), null, NOW).tournaments[0].slots).toBeNull();
  });
});

describe('sportChips · idleSportsText', () => {
  const counted = { value: 1, more: false };
  const counts = { teamMatches: counted, tournaments: counted, tournamentsOpen: counted, teams: counted };
  const bySport = {
    축구: { teamMatches: 11, tournaments: 0, teams: 3 },
    풋살: { teamMatches: 74, tournaments: 2, teams: 0 },
    러닝: { teamMatches: 0, tournaments: 0, teams: 1 },
    수영: { teamMatches: 0, tournaments: 0, teams: 0 },
  };

  it('각 지표 칩은 그 수치가 1 이상인 종목만 많은 순으로 보인다', () => {
    expect(sportChips(bySport, 'teamMatches')).toEqual([{ name: '풋살', count: 74 }, { name: '축구', count: 11 }]);
    expect(sportChips(bySport, 'tournaments')).toEqual([{ name: '풋살', count: 2 }]);
    expect(sportChips(bySport, 'teams')).toEqual([{ name: '축구', count: 3 }, { name: '러닝', count: 1 }]);
  });

  it('준비 중은 모든 수치가 0 인 종목만이다 — 한 지표라도 있으면 빠진다', () => {
    // 축구는 대회 0·풋살은 팀 0·러닝은 팀만 1 이지만 다른 수치가 있어 준비 중이 아니다
    expect(idleSportsText({ bySport, counts })).toBe('수영 준비 중');
    // bySport 에 아예 없는 운영 종목도 전부 0 이다
    expect(idleSportsText({ bySport: { 풋살: bySport.풋살 }, counts })).toBe('축구·러닝·수영 준비 중');
  });

  it('운영 종목이 전부 무언가 있으면 준비 중이 없다', () => {
    const one = { teamMatches: 0, tournaments: 1, teams: 0 };
    expect(idleSportsText({ bySport: { 풋살: one, 축구: one, 러닝: one, 수영: one }, counts })).toBeNull();
  });

  it('목록을 하나라도 못 받았으면 0 을 단정하지 않는다', () => {
    expect(idleSportsText({ bySport, counts: { ...counts, teams: null } })).toBeNull();
  });
});
