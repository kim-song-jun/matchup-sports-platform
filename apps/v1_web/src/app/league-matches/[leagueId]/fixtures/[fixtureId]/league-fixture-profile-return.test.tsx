import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useV1LeagueMatch, useV1LeagueMatchStandings, useV1ResolveChatRoom, useV1TeamMatch } from '@/hooks/use-v1-api';
import { usePublicLeagueFixtureRecord } from '@/components/public-game-records/use-public-game-records';
import type { PublicMatchDetail } from '@/components/public-game-records/types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { resolveRouteChrome } from '@/lib/route-chrome';
import { enterFrom, openColdTab } from '@/test/back-origin';
import LeagueFixtureDetailClient from './league-fixture-detail-client';

const navigation = vi.hoisted(() => ({
  router: { back: vi.fn(), replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/league-matches/league-one/fixtures/fixture-one',
  useRouter: () => navigation.router,
}));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1LeagueMatch: vi.fn(), useV1LeagueMatchStandings: vi.fn(), useV1TeamMatch: vi.fn(), useV1ResolveChatRoom: vi.fn(),
}));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({ usePublicLeagueFixtureRecord: vi.fn() }));
// Unrelated participant actions are outside this public-link contract. The actual caller,
// shared renderer and Back component stay unmocked.
vi.mock('@/components/game-roster/use-my-match-roster-team', () => ({ useMyMatchRosterTeam: () => ({ status: 'none' }) }));
vi.mock('@/components/game-roster/match-team-roster-card', () => ({ MatchTeamRosterCard: () => null }));
vi.mock('@/components/public-game-records/attest-requests', () => ({ AttestRequestsSection: () => null }));
vi.mock('@/components/public-game-records/claim-my-record', () => ({ LeagueClaimMyRecordSection: () => null }));

const fixturePath = '/league-matches/league-one/fixtures/fixture-one';
const parentPath = '/tournaments/league-one?schedule=upcoming#league-schedule';
const anchor = '#match-events-period-1';
const fixtureUrl = `${fixturePath}?view=record&mode=public${anchor}`;
const players = [
  ['라인업 홈 선수', '/users/u-home'], ['라인업 원정 선수', '/users/u-away'],
  ['득점 선수', '/users/u-goal'], ['도움 선수', '/users/u-assist'],
  ['기타 득점 선수', '/users/u-other'], ['MVP 선수', '/users/u-mvp'],
] as const;

function makeRecord(profileHref: (path: string) => string | null = (path) => path): PublicMatchDetail {
  return {
    tournamentId: 'league-one', tournamentTitle: '검증 리그', fixtureId: 'fixture-one', gameId: 'game-one',
    round: '1주차', fixtureNumber: 1, legNumber: 1, groupId: null, groupName: null,
    scheduledAt: '2026-08-01T10:00:00.000Z', venue: null, fieldName: null,
    home: { registrationId: 'reg-home', teamId: 'team-home', teamName: '홈팀' },
    away: { registrationId: 'reg-away', teamId: 'team-away', teamName: '원정팀' },
    visibilityMode: 'live', status: 'ended', resultState: 'official', scoreStatus: 'official',
    score: { home: 1, away: 0, penalties: null }, clock: null, periodBreak: null,
    lineup: {
      home: [{ participantId: 'p-home', displayName: players[0][0], jerseyNumber: 1, position: null, profileHref: profileHref(players[0][1]) }],
      away: [{ participantId: 'p-away', displayName: players[1][0], jerseyNumber: 2, position: null, profileHref: profileHref(players[1][1]) }],
    },
    events: [
      {
        type: 'GOAL', cardColor: null, sideId: 'side-home', side: 'home', participantId: 'p-goal',
        participantName: players[2][0], profileHref: profileHref(players[2][1]), jerseyNumber: 9, period: 1, clockMs: 600_000,
        assist: { participantName: players[3][0], jerseyNumber: 3, profileHref: profileHref(players[3][1]) },
      },
      {
        type: 'GOAL', cardColor: null, sideId: 'side-away', side: 'away', participantId: 'p-other',
        participantName: players[4][0], profileHref: profileHref(players[4][1]), jerseyNumber: 10, period: null, clockMs: 300_000, assist: null,
      },
    ],
    mvp: { participantId: 'p-mvp', displayName: players[5][0], profileHref: profileHref(players[5][1]) },
    outcome: null, pendingProjection: false, history: [], videos: [], nextMatch: null,
  };
}

function playerHref(name: string): string {
  const href = screen.getByRole('link', { name }).getAttribute('href');
  expect(href).not.toBeNull();
  return href!;
}

function profileBack() {
  const fallback = resolveRouteChrome(window.location.pathname)?.chrome.backHref;
  expect(fallback).toBe('/teams');
  return <AppBackLink fallbackHref={fallback as string}>뒤로</AppBackLink>;
}

beforeEach(() => {
  __resetNavigationHistoryForTests();
  window.sessionStorage.clear();
  Object.values(navigation.router).forEach((fn) => fn.mockReset());
  openColdTab(fixtureUrl);
  vi.mocked(useV1LeagueMatch, { partial: true }).mockReturnValue({
    data: {
      leagueId: 'league-one', title: '검증 리그', state: 'completed', teamIds: ['team-home', 'team-away'],
      maxTeams: null, confirmedCount: 2, pendingPaymentCount: 0,
      startsOn: '2026-08-01T00:00:00.000Z', endsOn: '2026-08-02T00:00:00.000Z', registrationDeadlineAt: null, registrationOpen: false, sportCode: 'futsal', coverImageUrl: null, entryFee: 0, entryFeeConfigured: false, seriesSiblings: [],
      fixtures: [{ teamMatchId: 'fixture-one', title: '검증 경기', homeTeamId: 'team-home', awayTeamId: 'team-away', startAt: '2026-08-01T10:00:00.000Z', placeName: '합성 검증장', status: 'completed', homeScore: 1, awayScore: 0 }],
    }, isError: false,
  });
  vi.mocked(useV1LeagueMatchStandings, { partial: true }).mockReturnValue({
    data: {
      leagueId: 'league-one', tier: null, tierLabel: null, tieBreakOrder: ['points'], standings: [], pendingFixtures: [],
      champions: [], cancelledFixtureCount: 0, promotionDecided: false, promotionForecast: null, tieBreakGroups: [],
    }, isError: false,
  });
  vi.mocked(useV1TeamMatch, { partial: true }).mockReturnValue({ data: undefined, isPending: false, isError: false });
  vi.mocked(useV1ResolveChatRoom, { partial: true }).mockReturnValue({ mutate: vi.fn(), isPending: false });
  vi.mocked(usePublicLeagueFixtureRecord, { partial: true }).mockReturnValue({ data: makeRecord(), isPending: false, isError: false });
});
afterEach(() => { cleanup(); __resetNavigationHistoryForTests(); });

const fixture = <LeagueFixtureDetailClient leagueId="league-one" fixtureId="fixture-one" />;

describe('실제 리그 caller → shared 선수 링크', () => {
  describe.each([
    ['리그 일정에서 들어온 경기', () => enterFrom(parentPath, fixtureUrl)],
    ['새 탭으로 연 경기', () => openColdTab(fixtureUrl)],
  ])('%s', (_label, open) => {
    it.each(players)('%s 링크는 서버가 준 프로필 주소 그대로다(돌아올 곳 꼬리 없음)', (name, path) => {
      open();
      render(fixture);
      expect(playerHref(name)).toBe(path);
    });
  });

  it('경기에서 들어온 선수 프로필의 뒤로가기는 그 경기(쿼리·앵커 그대로)로 한 번만 back한다', () => {
    const { unmount } = render(fixture);
    enterFrom(fixtureUrl, playerHref(players[2][0]));
    unmount();

    render(profileBack());
    const back = screen.getByRole('link', { name: '뒤로가기' });
    expect(back).toHaveAttribute('href', fixtureUrl);
    fireEvent.click(back);
    fireEvent.click(back);
    expect(navigation.router.back).toHaveBeenCalledTimes(1);
    expect(navigation.router.replace).not.toHaveBeenCalled();
  });

  it('선수 링크를 새 탭으로 열면 뒤로가기는 프로필의 기본 상위 화면으로 replace한다', () => {
    const { unmount } = render(fixture);
    const href = playerHref(players[2][0]);
    unmount();
    openColdTab(href);

    render(profileBack());
    const back = screen.getByRole('link', { name: '뒤로가기' });
    expect(back).toHaveAttribute('href', '/teams');
    fireEvent.click(back);
    expect(navigation.router.replace).toHaveBeenCalledWith('/teams');
    expect(navigation.router.back).not.toHaveBeenCalled();
  });

  it('SSR 마크업과 hydration 뒤 클라이언트 렌더의 선수 링크가 같다', () => {
    const html = renderToString(fixture);
    const document = new DOMParser().parseFromString(html, 'text/html');
    const link = Array.from(document.querySelectorAll('a')).find((a) => a.textContent === players[2][0]);
    expect(link).toBeDefined();
    expect(link!.getAttribute('href')).toBe(players[2][1]);
    render(fixture);
    expect(playerHref(players[2][0])).toBe(players[2][1]);
  });

  it('서버가 profileHref:null을 주면 실제 caller에도 선수 링크가 생기지 않는다', () => {
    vi.mocked(usePublicLeagueFixtureRecord, { partial: true }).mockReturnValue({ data: makeRecord(() => null), isPending: false, isError: false });
    render(fixture);
    for (const [name] of players) expect(screen.queryByRole('link', { name })).not.toBeInTheDocument();
    expect(screen.getByText('라인업 홈 선수')).toBeInTheDocument();
    expect(screen.getByText(/도움 ·/)).toHaveTextContent('도움 선수');
  });
});
