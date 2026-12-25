import { renderToString } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BracketPageContent } from './bracket-page-client';
import { publicGameRecordsKeys } from '@/components/public-game-records/public-game-records-keys';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { server } from '@/test/msw/server';
import { saveStoredV1Session, V1_USER_ID_KEY, V1_USER_EMAIL_KEY } from '@/lib/session-storage';
import { renderBracketPage, renderBracketStandingsTab } from './bracket-test-utils';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom } from '@/test/back-origin';
import type { PublicScheduleEntry } from '@/components/public-game-records/types';
import type { V1TournamentDetail, V1TournamentFixture, V1TournamentGroup, V1TournamentStanding } from '@/types/api';

// 화면의 쿼리(tab·schedulePhase 등)는 기본 비어 있고, 쿼리를 검증하는 테스트만 setMockSearchParams 로 override 한다.
const { getMockSearchParams, setMockSearchParams, getMockPathname, setMockPathname, replace } = vi.hoisted(() => {
  let params = new URLSearchParams();
  let pathname = '/tournaments/tour-1/bracket';
  return {
    getMockSearchParams: () => params,
    setMockSearchParams: (next: URLSearchParams) => {
      params = next;
    },
    getMockPathname: () => pathname,
    setMockPathname: (next: string) => { pathname = next; },
    replace: vi.fn(),
  };
});

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => getMockPathname(),
  useSearchParams: () => getMockSearchParams(),
  useRouter: () => ({ replace }),
}));

afterEach(() => {
  window.localStorage.removeItem('teameet.v1.session');
  window.localStorage.removeItem(V1_USER_ID_KEY);
  window.localStorage.removeItem(V1_USER_EMAIL_KEY);
  setMockSearchParams(new URLSearchParams());
  setMockPathname('/tournaments/tour-1/bracket');
  replace.mockClear();
  __resetNavigationHistoryForTests();
  window.history.replaceState(null, '', '/');
});

it('순수 토너먼트 순위·대진표에는 결선 탭 없이 전체와 라운드 필터만 표시한다', () => {
  renderBracketStandingsTab(makeTournament({ id: 'tour-1', status: 'closed', format: 'knockout',
    fixtures: [makeFixture({ id: 'semi', round: 'semi', status: 'scheduled' }), makeFixture({ id: 'final', round: 'final', status: 'scheduled' })],
  }));
  expect(screen.queryByRole('tab', { name: '결선' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tablist', { name: '순위·대진 단계' })).not.toBeInTheDocument();
  const rounds = within(screen.getByRole('navigation', { name: '결선 단계 선택' }));
  expect(rounds.getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(rounds.getByRole('button', { name: '결승' }));
  expect(rounds.getByRole('button', { name: '결승' })).toHaveAttribute('aria-pressed', 'true');
});

/**
 * 조별/리그 순위표에서 팀명을 누르면 **그 자리에서** 그 팀의 경기 상세가 펼쳐져야
 * 한다 — 오너 요청("순위·브래킷에서 팀을 눌렀을 때 히스토리가 안 나옴")의
 * 핵심 리그레션 지점. 이전엔 <span>plain text>였다.
 */
function makeTournament(overrides: Partial<V1TournamentDetail> & Pick<V1TournamentDetail, 'id' | 'status' | 'format'>): V1TournamentDetail {
  return {
    kind: 'regular_tournament',
    sportId: 'sport-futsal',
    sport: { code: 'futsal', name: '풋살' },
    title: '테스트 대회',
    registrationDeadlineAt: null,
    rosterDeadlineAt: null,
    bracketPublishedAt: '2026-01-01T00:00:00.000Z',
    bracketPublishScheduledAt: null,
    scheduledAt: null,
    scheduledEndAt: null,
    venue: null,
    latitude: null,
    longitude: null,
    coverImageUrl: null,
    teamCount: 8,
    minPlayers: 5,
    maxPlayers: 10,
    genderCategory: null,
    genderMinMale: null,
    genderMaxMale: null,
    genderMinFemale: null,
    genderMaxFemale: null,
    entryFee: 0,
    entryFeeConfigured: true,
    prizePool: null,
    prizeSummary: null,
    prizeBreakdown: null,
    promoHomeEnabled: false,
    promoHomeTitle: null,
    promoHomeSubtitle: null,
    promoHomeImageUrl: null,
    promoHomeBadgeText: null,
    promoHomeDateText: null,
    promoHomeTeamsText: null,
    promoHomeLocationText: null,
    promoHomePrizeText: null,
    promoHomePriority: 0,
    promoListEnabled: false,
    promoListTitle: null,
    promoListSubtitle: null,
    promoListImageUrl: null,
    promoListBadgeText: null,
    promoListDateText: null,
    promoListTeamsText: null,
    promoListLocationText: null,
    promoListPrizeText: null,
    promoListPriority: 0,
    campaignSlug: null,
    rulesText: null,
    yellowAccumulationLimit: null,
    redCardSuspensionMatches: null,
    refundPolicyText: null,
    confirmedCount: 0,
    participantTeams: [],
    pendingPaymentCount: 0,
    groups: [],
    fixtures: [],
    leagueFixtures: [],
    announcements: [],
    sponsors: [],
    reviews: [],
    reviewsTotalCount: 0,
    awards: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeGroup(overrides: Partial<V1TournamentGroup> & Pick<V1TournamentGroup, 'id' | 'phase'>): V1TournamentGroup {
  return {
    name: overrides.phase,
    sortOrder: 0,
    advanceCount: null,
    groupTeams: [],
    standings: [],
    qualification: null,
    ...overrides,
  };
}

function makeStanding(
  registrationId: string,
  teamName: string,
  position: number,
  overrides: Partial<V1TournamentStanding> = {},
): V1TournamentStanding {
  return {
    registrationId,
    teamId: `team-${registrationId}`,
    teamName,
    teamLogoUrl: null,
    position,
    sharedRank: null,
    points: 3,
    wins: 1,
    draws: 0,
    losses: 0,
    goalsFor: 2,
    goalsAgainst: 0,
    recalculatedAt: null,
    ...overrides,
  };
}

function makeFixture(
  overrides: Partial<V1TournamentFixture> & Pick<V1TournamentFixture, 'id' | 'status'>,
): V1TournamentFixture {
  return {
    groupId: null,
    round: 'group',
    fixtureNumber: 1,
    legNumber: 1,
    scheduledAt: null,
    venue: null,
    liveStatus: 'scheduled',
    homeRegistrationId: null,
    homeTeamId: 'team-home',
    homeTeamName: '홈팀',
    homeTeamLogoUrl: null,
    awayRegistrationId: null,
    awayTeamId: 'team-away',
    awayTeamName: '원정팀',
    awayTeamLogoUrl: null,
    homeSlotLabel: null,
    awaySlotLabel: null,
    result: null,
    videos: [],
    ...overrides,
  };
}

describe('정규리그 + N개 토너먼트 공개 순위와 결선', () => {
  it('경기 일정은 상세 fixture 식별자로 토너먼트를 연결하고 저장된 색과 강수로 필터한다', () => {
    const tournament = namedTournament();
    tournament.groups.find(group => group.id === 'named-1')!.bracketColorIndex = 7;
    const items: PublicScheduleEntry[] = tournament.fixtures.map(fixture => ({
      fixtureId: fixture.id, round: 'final', fixtureNumber: fixture.fixtureNumber, legNumber: 1,
      // The schedule response may omit the knockout group; the detail fixture owns it.
      groupId: null, groupName: null, scheduledAt: null, venue: null, fieldId: null, fieldName: null,
      home: null, away: null, homeSlotLabel: fixture.homeSlotLabel ?? null, awaySlotLabel: fixture.awaySlotLabel ?? null,
      visibilityMode: 'live', status: 'scheduled', resultState: 'pending', scoreStatus: 'unavailable',
      score: null, clock: null, periodBreak: null, scorers: [], cards: [], outcome: null, hasVideo: false,
    }));
    const { container } = renderBracketPage(tournament, { tournamentId: tournament.id, tournamentTitle: tournament.title,
      bracketPublished: true, items: [], unscheduled: items, standings: [], nextCursor: null });
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    const tracks = within(screen.getByRole('navigation', { name: '일정 토너먼트 선택' }));
    expect(tracks.getByRole('button', { name: '챌린지' }).querySelector('span')).toHaveClass('tm-final-color-7');
    fireEvent.click(tracks.getByRole('button', { name: '챌린지' }));
    fireEvent.click(within(screen.getByRole('navigation', { name: '일정 결선 단계 선택' })).getByRole('button', { name: '결승' }));
    expect([...container.querySelectorAll('a[href*="/matches/"]')].map(link => link.getAttribute('href')?.split('?')[0])).toEqual(['/tournaments/public-named-finals/matches/named-game-1']);
    expect(screen.getByText('챌린지 · 결승')).toBeInTheDocument();
  });
  it.each([['챔피언 · 12강', '12강'], ['챔피언 · 본선 첫 경기', '본선 첫 경기']])('일정 호출부가 저장한 %s 이름과 12강 round를 유지한다', (name, label) => {
    const tournament = namedTournament();
    tournament.groups.push(makeGroup({ id: 'champ-first', phase: 'round16', name, bracketTrack: '챔피언' }));
    tournament.fixtures.push(makeFixture({ id: 'first-match', status: 'scheduled', groupId: 'champ-first', round: '12강', fixtureNumber: 18 }));
    const item = { fixtureId: 'first-match', round: '12강', fixtureNumber: 18, legNumber: 1, groupId: null, groupName: null,
      scheduledAt: null, venue: null, fieldId: null, fieldName: null, home: null, away: null, homeSlotLabel: null, awaySlotLabel: null,
      visibilityMode: 'live', status: 'scheduled', resultState: 'pending', scoreStatus: 'unavailable', score: null, clock: null,
      periodBreak: null, scorers: [], cards: [], outcome: null, hasVideo: false } as PublicScheduleEntry;
    renderBracketPage(tournament, { tournamentId: tournament.id, tournamentTitle: tournament.title, bracketPublished: true, items: [], unscheduled: [item], standings: [], nextCursor: null });
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    const rounds = within(screen.getByRole('navigation', { name: '일정 결선 단계 선택' }));
    fireEvent.click(rounds.getByRole('button', { name: label }));
    expect(rounds.queryByRole('button', { name: '16강' })).not.toBeInTheDocument();
    const links = screen.getAllByRole('link').filter(link => link.getAttribute('href')?.includes('/matches/'));
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', expect.stringContaining('/matches/first-match'));
    expect(screen.getAllByText(name).length).toBeGreaterThan(0);
  });

  it.each([['챔피언 · 12강', '12강'], ['챔피언 · 본선 첫 경기', '본선 첫 경기']])('대진 필터는 저장한 %s 이름으로 실제 경기를 선택한다', (name, label) => {
    const tournament = namedTournament();
    tournament.groups.push(makeGroup({ id: 'champ-first', phase: 'round16', name, bracketTrack: '챔피언' }));
    tournament.fixtures.push(makeFixture({ id: 'first-match', status: 'scheduled', groupId: 'champ-first', round: '12강', fixtureNumber: 18, homeTeamName: '첫 경기 홈팀', awayTeamName: '첫 경기 원정팀' }));
    renderBracketStandingsTab(tournament);
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    fireEvent.click(within(screen.getByRole('navigation', { name: '토너먼트 선택' })).getByRole('button', { name: '챔피언' }));
    const rounds = within(screen.getByRole('navigation', { name: '결선 단계 선택' }));
    fireEvent.click(rounds.getByRole('button', { name: label }));
    expect(rounds.queryByRole('button', { name: '16강' })).not.toBeInTheDocument();
    expect(screen.getAllByText('첫 경기 홈팀').length).toBeGreaterThan(0);
    expect(screen.getAllByText('첫 경기 원정팀').length).toBeGreaterThan(0);
    expect(screen.queryByText('미정 홈 0')).not.toBeInTheDocument();
  });

  function namedTournament(withFinals = true): V1TournamentDetail {
    return makeTournament({ id: 'public-named-finals', kind: 'regular_tournament', format: 'league_knockouts', status: 'in_progress',
      bracketPublishedAt: '2026-11-04T00:00:00Z',
      groups: [
        makeGroup({ id: 'pre-a', phase: 'group', name: 'A조', standings: [makeStanding('r-a', '공개 A팀', 1, { points: 6 })] }),
        makeGroup({ id: 'pre-b', phase: 'group', name: 'B조', standings: [makeStanding('r-b', '공개 B팀', 1, { points: 4 })] }),
        ...(withFinals ? ['챔피언', '챌린지', '프렌즈'].map((name, i) => makeGroup({ id: `named-${i}`, phase: 'final', name: `${name} · 결승`, bracketTrack: name })) : []),
      ],
      fixtures: withFinals ? ['챔피언', '챌린지', '프렌즈'].map((_, i) => makeFixture({ id: `named-game-${i}`, groupId: `named-${i}`, round: '결승', fixtureNumber: 20 + i,
        status: 'scheduled', homeTeamId: null, awayTeamId: null, homeTeamName: 'TBD', awayTeamName: 'TBD', homeSlotLabel: `미정 홈 ${i}`, awaySlotLabel: `미정 원정 ${i}` })) : [],
    });
  }

  it('조별 순위표와 결선 탭을 표시하고 조 선택으로 실제 순위 행을 좁힌다', () => {
    renderBracketStandingsTab(namedTournament());
    expect(screen.getByRole('tab', { name: '조별리그' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '결선' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'A조 순위표' })).toHaveTextContent('공개 A팀');
    expect(screen.getByRole('table', { name: 'B조 순위표' })).toHaveTextContent('공개 B팀');
    fireEvent.click(within(screen.getByRole('navigation', { name: '조 선택' })).getByRole('button', { name: 'B조' }));
    expect(screen.queryByRole('table', { name: 'A조 순위표' })).not.toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'B조 순위표' })).toHaveTextContent('공개 B팀');
  });

  it('결선 탭에서 3개 토너먼트의 미정 대진을 각각 보여주고 조별 순위로 돌아올 수 있다', () => {
    renderBracketStandingsTab(namedTournament());
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    ['챔피언', '챌린지', '프렌즈'].forEach((name, i) => {
      const final = screen.getByRole('region', { name });
      expect(final).toHaveTextContent(`미정 홈 ${i}`);
      expect(final).toHaveTextContent(`미정 원정 ${i}`);
    });
    expect(screen.queryByRole('table', { name: 'A조 순위표' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '조별리그' }));
    expect(screen.getByRole('table', { name: 'A조 순위표' })).toHaveTextContent('공개 A팀');
  });

  it('결선 생성 전에도 조별 순위는 표시하며 결선은 준비 상태로 보여준다', () => {
    renderBracketStandingsTab(namedTournament(false));
    expect(screen.getByRole('table', { name: 'A조 순위표' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    expect(screen.getByRole('heading', { name: '토너먼트 대진' })).toBeInTheDocument();
    expect(screen.getByText('토너먼트 대진이 생성되면 여기에서 확인할 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '챔피언' })).not.toBeInTheDocument();
  });

  it('예선에 팀이나 성적이 없어도 조별 영역을 없애지 않고 임의 순위 행도 만들지 않는다', () => {
    const tournament = namedTournament();
    tournament.groups.filter(group => group.phase === 'group').forEach(group => { group.standings = []; group.groupTeams = []; });
    renderBracketStandingsTab(tournament);
    expect(screen.getByRole('region', { name: 'A조 순위' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'B조 순위' })).toBeInTheDocument();
    expect(screen.queryByText('공개 A팀')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '결선' })).toBeInTheDocument();
  });

  it('예선 종료 후 API가 확정한 이름별 진출팀 표시를 조별 순위에 연결한다', () => {
    const tournament = namedTournament();
    tournament.groups[0].qualificationByTrack = { '챔피언': { advancingRegistrationIds: ['r-a'], undecided: false, colorIndex: 7 } };
    tournament.fixtures.push(makeFixture({ id: 'pre-a-finished', groupId: 'pre-a', status: 'completed', homeRegistrationId: 'r-a', awayRegistrationId: 'other-a' }));
    renderBracketStandingsTab(tournament);
    expect(within(screen.getByRole('region', { name: 'A조 순위' })).getByText('챔피언 진출')).toHaveClass('tm-final-color-7');
  });
  it('진출팀 확정 전에는 「운영자가 확정해요」 안내를 보이고, 확정돼 진출 표시가 붙으면 숨긴다', () => {
    const before = namedTournament();
    before.groups[0].qualificationByTrack = { '챔피언': null } as never;
    const { unmount } = renderBracketStandingsTab(before);
    expect(screen.getByText('진출 토너먼트와 참가팀은 운영자가 확정해요.')).toBeInTheDocument();
    unmount();

    const after = namedTournament();
    after.groups[0].qualificationByTrack = { '챔피언': { advancingRegistrationIds: ['r-a'], undecided: false, colorIndex: 7 } };
    after.fixtures.push(makeFixture({ id: 'pre-a-finished', groupId: 'pre-a', status: 'completed', homeRegistrationId: 'r-a', awayRegistrationId: 'other-a' }));
    renderBracketStandingsTab(after);
    expect(screen.getByText('챔피언 진출')).toBeInTheDocument();
    expect(screen.queryByText('진출 토너먼트와 참가팀은 운영자가 확정해요.')).not.toBeInTheDocument();
  });
  it('filters named finals first, shows canonical rounds, preserves common rounds and resets missing rounds', () => {
    const tournament = namedTournament();
    tournament.groups.push(makeGroup({ id: 'champ-semi', phase: 'semi', name: '챔피언 · 4강', bracketTrack: '챔피언' }));
    tournament.fixtures.push(makeFixture({ id: 'champ-semi-game', status: 'scheduled', groupId: 'champ-semi', round: '4강', fixtureNumber: 19 }));
    renderBracketStandingsTab(tournament);
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    const tracks = screen.getByRole('navigation', { name: '토너먼트 선택' });
    const rounds = screen.getByRole('navigation', { name: '결선 단계 선택' });
    expect(within(rounds).getByRole('button', { name: '4강' })).toBeInTheDocument();
    fireEvent.click(within(rounds).getByRole('button', { name: '결승' }));
    fireEvent.click(within(tracks).getByRole('button', { name: '챌린지' }));
    expect(within(rounds).getByRole('button', { name: '결승' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(rounds).queryByRole('button', { name: '4강' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '챔피언' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '챌린지' })).toBeInTheDocument();
    fireEvent.click(within(tracks).getByRole('button', { name: '챔피언' }));
    fireEvent.click(within(rounds).getByRole('button', { name: '4강' }));
    fireEvent.click(within(tracks).getByRole('button', { name: '프렌즈' }));
    expect(within(rounds).getByRole('button', { name: '전체' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(tracks).getByRole('button', { name: '전체' }));
    expect(screen.getByRole('region', { name: '챔피언' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '챌린지' })).toBeInTheDocument();
  });
  it('hides the tournament row for one final and provides all ten names for ten finals', () => {
    const tournament = namedTournament();
    tournament.groups = tournament.groups.filter(group => group.phase === 'group' || group.bracketTrack === '챔피언');
    tournament.fixtures = tournament.fixtures.filter(fixture => fixture.groupId === 'named-0');
    renderBracketStandingsTab(tournament);
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    expect(screen.queryByRole('navigation', { name: '토너먼트 선택' })).not.toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: '결선 단계 선택' })).getByRole('button', { name: '결승' })).toBeInTheDocument();
  });
  it('offers ten long tournament names in an independent scroll row', () => {
    const tournament = namedTournament(false);
    for (let i = 0; i < 10; i++) {
      tournament.groups.push(makeGroup({ id: 'ten-'+i, phase: 'final', name: '장문 토너먼트 '+i+' · 결승', bracketTrack: '장문 토너먼트 '+i, bracketColorIndex: i }));
      tournament.fixtures.push(makeFixture({ id: 'game-'+i, status: 'scheduled', groupId: 'ten-'+i, round: '결승', fixtureNumber: i+20 }));
    }
    renderBracketStandingsTab(tournament);
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    const row = screen.getByRole('navigation', { name: '토너먼트 선택' });
    expect(within(row).getAllByRole('button')).toHaveLength(11);
    expect(row).toHaveClass('tm-bracket-filter-scroll');
    fireEvent.click(within(row).getByRole('button', { name: '장문 토너먼트 9' }));
    expect(screen.getByRole('region', { name: '장문 토너먼트 9' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '장문 토너먼트 0' })).not.toBeInTheDocument();
    expect(row.querySelector('.tm-final-color-9')).toBeInTheDocument();
  });

});

/**
 * 오너 지시 — 이 화면에 들어오면 "경기 일정"이 먼저 보여야 한다(순위·대진표는 결과가
 * 쌓인 뒤에 보는 정보). 기본 탭이 순위·대진표로 되돌아가거나 세그먼트 탭 나열 순서가
 * 뒤집히면 이 테스트가 깨진다.
 */
describe('BracketPageContent — 기본 탭', () => {
  it('처음 렌더하면 경기 일정 탭이 첫 번째이자 선택된 탭이고, 순위표는 아직 안 보인다', () => {
    const tournament = makeTournament({
      id: 'tour-default-tab',
      status: 'in_progress',
      format: 'group_knockout',
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          standings: [
            {
              registrationId: 'reg-1',
              teamId: 'team-1',
              teamName: '성수 FC',
              teamLogoUrl: null,
              position: 1,
              points: 3,
              wins: 1,
              draws: 0,
              losses: 0,
              goalsFor: 2,
              goalsAgainst: 0,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketPage(tournament);

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['경기 일정', '순위 · 대진표']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
    expect(screen.queryByRole('table', { name: 'A조 순위표' })).not.toBeInTheDocument();
    // 서버 HTML 에는 실리지만(detail-first-html.test.tsx), 하이드레이션 뒤엔 닫힌 순위 패널을 내린다.
    expect(screen.queryByRole('table', { name: 'A조 순위표', hidden: true })).not.toBeInTheDocument();
  });
});

describe('BracketPageContent — 순위표 팀 링크', () => {
  it('경기가 하나도 없어도 편성된 팀 전체와 0 기록을 보여준다', () => {
    const tournament = makeTournament({
      id: 'tour-no-results',
      status: 'closed',
      format: 'group_knockout',
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          groupTeams: [
            { id: 'gt-1', registrationId: 'reg-1', teamId: 'team-1', teamName: '성수 FC', teamLogoUrl: null, sortOrder: 0 },
            { id: 'gt-2', registrationId: 'reg-2', teamId: 'team-2', teamName: '마포 FC', teamLogoUrl: null, sortOrder: 1 },
          ],
          standings: [],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    expect(screen.getByRole('button', { name: /성수 FC/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /마포 FC/ })).toBeInTheDocument();
    expect(screen.getAllByRole('cell', { name: '0승 0무 0패' })).toHaveLength(2);
    expect(screen.getAllByText('0점')).toHaveLength(2);
    expect(screen.getByText('아직 경기 기록이 없어요. 첫 결과가 등록되면 순위가 매겨져요.')).toBeInTheDocument();
  });

  it('일부 순위 행만 도착해도 경기 기록과 편성된 팀 전체를 함께 보여준다', () => {
    const tournament = makeTournament({
      id: 'tour-partial-standings',
      status: 'in_progress',
      format: 'group_knockout',
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          groupTeams: [
            { id: 'gt-1', registrationId: 'reg-1', teamId: 'team-1', teamName: '성수 FC', teamLogoUrl: null, sortOrder: 0 },
            { id: 'gt-2', registrationId: 'reg-2', teamId: 'team-2', teamName: '마포 FC', teamLogoUrl: null, sortOrder: 1 },
            { id: 'gt-3', registrationId: 'reg-3', teamId: 'team-3', teamName: '한강 FC', teamLogoUrl: null, sortOrder: 2 },
          ],
          standings: [
            {
              registrationId: 'reg-1', teamId: 'team-1', teamName: '성수 FC', teamLogoUrl: null,
              position: 1, points: 3, wins: 1, draws: 0, losses: 0,
              goalsFor: 4, goalsAgainst: 2, recalculatedAt: '2026-08-14T00:00:00.000Z', sharedRank: null,
            },
            {
              registrationId: 'reg-2', teamId: 'team-2', teamName: '마포 FC', teamLogoUrl: null,
              position: 2, points: 0, wins: 0, draws: 0, losses: 1,
              goalsFor: 2, goalsAgainst: 4, recalculatedAt: '2026-08-14T00:00:00.000Z', sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    expect(screen.getByRole('button', { name: /성수 FC/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /마포 FC/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /한강 FC/ })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '1승 0무 0패' })).toHaveTextContent('1-0-0');
    expect(screen.getByText('3점')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '0승 0무 1패' })).toHaveTextContent('0-0-1');
    expect(screen.getAllByText('0점')).toHaveLength(2);
  });

  it('리그 포맷: 순위표의 팀명을 누르면 /teams/:teamId/records 로 이동한다', () => {
    const tournament = makeTournament({
      id: 'tour-1',
      status: 'open',
      format: 'league',
      groups: [
        makeGroup({
          id: 'group-1',
          phase: 'league',
          standings: [
            {
              registrationId: 'reg-1',
              teamId: 'team-42',
              teamName: '성수 FC',
              teamLogoUrl: null,
              position: 1,
              points: 9,
              wins: 3,
              draws: 0,
              losses: 0,
              goalsFor: 10,
              goalsAgainst: 2,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    const link = screen.getByRole('link', { name: /성수 FC/ });
    // 돌아오는 길은 앱 기록이 정하므로 주소에 출처를 싣지 않는다.
    expect(link).toHaveAttribute('href', '/teams/team-42/records');
  });

  it('조별리그 포맷: 조별 순위표의 팀명을 누르면 /teams/:teamId/records 로 이동한다', () => {
    const tournament = makeTournament({
      id: 'tour-2',
      status: 'open',
      format: 'group_knockout',
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          advanceCount: 2,
          standings: [
            {
              registrationId: 'reg-2',
              teamId: 'team-99',
              teamName: '한강 유나이티드',
              teamLogoUrl: null,
              position: 1,
              points: 6,
              wins: 2,
              draws: 0,
              losses: 0,
              goalsFor: 5,
              goalsAgainst: 1,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    // 예전엔 이 자리가 `/teams/:teamId/records` 링크였다. 오너 지시로 바뀌었다:
    // "각 클릭했을 때 그 팀의 경기 상세 페이지로 넘어가는 것보다 하단에 그 내용
    // 상세를 보여주는 게 더 좋을 것 같고". 화면을 통째로 갈아치우면 방금 보던 순위
    // 맥락을 잃기 때문이다. 그래서 팀 셀은 링크가 아니라 펼침 토글이어야 한다.
    expect(screen.queryByRole('link', { name: /한강 유나이티드/ })).toBeNull();
    const toggle = screen.getByRole('button', { name: /한강 유나이티드/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('조별 순위표의 팀을 누르면 그 자리에서 그 팀의 경기 상세가 펼쳐진다', async () => {
    const tournament = makeTournament({
      id: 'tour-2b',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({
          id: 'fx-1',
          groupId: 'group-a',
          round: 'group',
          status: 'completed',
          homeTeamId: 'team-99',
          homeTeamName: '한강 유나이티드',
          awayTeamId: 'team-77',
          awayTeamName: '마포 FC',
          result: {
            homeScore: 3,
            awayScore: 1,
            hasPenalty: false,
            homePenaltyScore: null,
            awayPenaltyScore: null,
            note: null,
            recordedAt: '2026-07-16T00:00:00.000Z',
            goals: [],
          },
        }),
      ],
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          advanceCount: 2,
          standings: [
            {
              registrationId: 'reg-2',
              teamId: 'team-99',
              teamName: '한강 유나이티드',
              teamLogoUrl: null,
              position: 1,
              points: 3,
              wins: 1,
              draws: 0,
              losses: 0,
              goalsFor: 3,
              goalsAgainst: 1,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    // 펼치기 전에는 상대팀이 어디에도 없다.
    expect(screen.queryByText('마포 FC')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /한강 유나이티드/ }));

    // 펼치면 그 팀 관점(홈/원정·상대·결과)으로 경기가 나온다.
    expect(screen.getByRole('button', { name: /한강 유나이티드/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('마포 FC')).toBeInTheDocument();
    expect(screen.getByText(/승 3-1/)).toBeInTheDocument();
  });

  /* #381 — 조별 순위 영역의 펼침 상세는 "그 조에서 치른 경기"만 보여야 한다.
     예전엔 대회 전체 픽스처를 팀 id 로만 걸러서, 같은 팀의 결선(4강·결승) 경기와
     스코어가 조별 경기와 한 목록에 섞여 나왔다. 결선은 오른쪽 "토너먼트 대진"
     영역이 담당한다. */
  it('조별 순위 펼침에는 그 조 경기만 나오고 결선 경기는 섞이지 않는다', async () => {
    const tournament = makeTournament({
      id: 'tour-381',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({
          id: 'fx-group',
          groupId: 'group-a',
          round: 'group',
          status: 'completed',
          homeTeamId: 'team-99',
          homeTeamName: '한강 유나이티드',
          awayTeamId: 'team-77',
          awayTeamName: '마포 FC',
          result: {
            homeScore: 3, awayScore: 1, hasPenalty: false,
            homePenaltyScore: null, awayPenaltyScore: null,
            note: null, recordedAt: '2026-07-16T00:00:00.000Z', goals: [],
          },
        }),
        // 같은 팀의 결선 경기 — 조별 영역에 나오면 안 된다.
        makeFixture({
          id: 'fx-semi',
          groupId: 'group-semi',
          round: '4강',
          status: 'completed',
          homeTeamId: 'team-99',
          homeTeamName: '한강 유나이티드',
          awayTeamId: 'team-55',
          awayTeamName: '성수 스타즈',
          result: {
            homeScore: 2, awayScore: 0, hasPenalty: false,
            homePenaltyScore: null, awayPenaltyScore: null,
            note: null, recordedAt: '2026-07-20T00:00:00.000Z', goals: [],
          },
        }),
      ],
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          advanceCount: 2,
          standings: [
            {
              registrationId: 'reg-381', teamId: 'team-99', teamName: '한강 유나이티드',
              teamLogoUrl: null, position: 1, points: 3, wins: 1, draws: 0, losses: 0,
              goalsFor: 3, goalsAgainst: 1, recalculatedAt: null, sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    await userEvent.click(screen.getByRole('button', { name: /한강 유나이티드/ }));

    // 그 조 경기는 나온다
    expect(screen.getByText('마포 FC')).toBeInTheDocument();
    // 결선 상대는 조별 순위 영역에 나오면 안 된다
    expect(screen.queryByText('성수 스타즈')).toBeNull();
  });
});

/**
 * §B-7 — "진출" 배지·강조는 그 조의 조별리그(phase==='group') 픽스처가 전부
 * completed/cancelled일 때만 뜬다. 예전엔 group.advanceCount만 있으면 1경기만
 * 끝나도 확정처럼 보였다(오너 지적의 핵심 리그레션).
 */
describe('BracketPageContent — 조별 진출 안내 문구 제거', () => {
  it('조별리그가 아직 안 끝났으면 "상위 N팀 진출" 배지와 대기 안내를 모두 숨긴다', () => {
    const tournament = makeTournament({
      id: 'tour-3',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({ id: 'fx-1', groupId: 'group-a', round: 'group', status: 'completed' }),
        makeFixture({ id: 'fx-2', groupId: 'group-a', round: 'group', status: 'scheduled' }),
      ],
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          advanceCount: 2,
          standings: [
            {
              registrationId: 'reg-1',
              teamId: 'team-1',
              teamName: '성수 FC',
              teamLogoUrl: null,
              position: 1,
              points: 3,
              wins: 1,
              draws: 0,
              losses: 0,
              goalsFor: 2,
              goalsAgainst: 0,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    expect(screen.queryByText(/상위 2팀 진출/)).not.toBeInTheDocument();
    expect(screen.queryByText('조별리그가 끝나면 진출 팀이 정해져요')).not.toBeInTheDocument();
  });

  it('조별리그의 모든 픽스처가 completed/cancelled여도 진출 안내 문구를 숨긴다', () => {
    const tournament = makeTournament({
      id: 'tour-4',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({ id: 'fx-1', groupId: 'group-a', round: 'group', status: 'completed' }),
        makeFixture({ id: 'fx-2', groupId: 'group-a', round: 'group', status: 'cancelled' }),
      ],
      groups: [
        makeGroup({
          id: 'group-a',
          phase: 'group',
          name: 'A조',
          advanceCount: 2,
          standings: [
            {
              registrationId: 'reg-1',
              teamId: 'team-1',
              teamName: '성수 FC',
              teamLogoUrl: null,
              position: 1,
              points: 3,
              wins: 1,
              draws: 0,
              losses: 0,
              goalsFor: 2,
              goalsAgainst: 0,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    expect(screen.queryByText(/상위 2팀 진출/)).not.toBeInTheDocument();
    expect(screen.queryByText('조별리그가 끝나면 진출 팀이 정해져요')).not.toBeInTheDocument();
  });

  /* A안 — 진출 색·배지는 position 이 아니라 서버가 결선 대진 기준으로 알려 준 qualification 을 따른다.
     완전 동률이면 position 은 임의 순서라, 어드민이 결선에 넣은 팀과 갈린다. */
  const COMPLETE_FIXTURES = [
    makeFixture({ id: 'fx-1', groupId: 'group-a', round: 'group', status: 'completed' }),
    makeFixture({ id: 'fx-2', groupId: 'group-a', round: 'group', status: 'cancelled' }),
  ];
  const highlightedTeams = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('.tm-standings-row-highlight')).map(
      (tr) => tr.querySelector('td:nth-child(2) span[style*="font-weight"]')?.textContent?.trim(),
    );
  const tiedGroup = (qualification: V1TournamentGroup['qualification']) =>
    makeGroup({
      id: 'group-a',
      phase: 'group',
      name: 'A조',
      advanceCount: 2,
      qualification,
      standings: [
        makeStanding('reg-3', '03팀', 1, { sharedRank: 1, points: 1, wins: 0, draws: 1, goalsFor: 0 }),
        makeStanding('reg-4', '04팀', 2, { sharedRank: 1, points: 1, wins: 0, draws: 1, goalsFor: 0 }),
        makeStanding('reg-6', '06팀', 3, { sharedRank: 1, points: 1, wins: 0, draws: 1, goalsFor: 0 }),
      ],
    });
  const controlGroup = makeGroup({
    id: 'group-b',
    phase: 'group',
    name: 'B조',
    advanceCount: 2,
    qualification: { advancingRegistrationIds: ['reg-b1', 'reg-b2'], undecided: false },
    standings: [
      makeStanding('reg-b1', '대조1팀', 1, { points: 9 }),
      makeStanding('reg-b2', '대조2팀', 2, { points: 6 }),
      makeStanding('reg-b3', '대조3팀', 3, { points: 3 }),
    ],
  });
  const completeFixturesBoth = [
    ...COMPLETE_FIXTURES,
    makeFixture({ id: 'fx-3', groupId: 'group-b', round: 'group', status: 'completed' }),
  ];

  it('완전 동률 조: position 1·2 가 아니라 qualification 의 팀(04·06)이 진출로 칠해지고, 동률 팀은 공동 배지를 단다', () => {
    const tournament = makeTournament({
      id: 'tour-tie',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: completeFixturesBoth,
      groups: [tiedGroup({ advancingRegistrationIds: ['reg-4', 'reg-6'], undecided: false }), controlGroup],
    });

    renderBracketStandingsTab(tournament);

    const tiedTable = screen.getByRole('table', { name: 'A조 순위표' });
    expect(highlightedTeams(tiedTable)).toEqual(['04팀', '06팀']);
    expect(within(tiedTable).getAllByText('공동 1', { selector: '.tm-badge-orange' })).toHaveLength(3);
    expect(within(tiedTable).getAllByText('진출')).toHaveLength(2);
    expect(screen.queryByText('동률 — 운영자가 진출 팀을 정해요')).not.toBeInTheDocument();
    // 대조군: 동률 없는 B조는 상위 N팀이 그대로 칠해지고 공동 배지가 없다
    const controlTable = screen.getByRole('table', { name: 'B조 순위표' });
    expect(highlightedTeams(controlTable)).toEqual(['대조1팀', '대조2팀']);
    expect(within(controlTable).queryByText(/공동/)).toBeNull();
  });

  it('분리 결선은 상·하위 qualification 을 합쳐 각 팀에 올바른 범위 배지를 표시한다', () => {
    const tournament = makeTournament({
      id: 'tour-split-qualification',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: COMPLETE_FIXTURES,
      groups: [
        {
          ...tiedGroup(null),
          qualificationByTrack: {
            upper: { advancingRegistrationIds: ['reg-3'], undecided: false },
            lower: { advancingRegistrationIds: ['reg-6'], undecided: false },
          },
        },
      ],
    });

    renderBracketStandingsTab(tournament);

    const table = screen.getByRole('table', { name: 'A조 순위표' });
    expect(highlightedTeams(table)).toEqual([]);
    expect(within(table).getByText('상위 진출')).toHaveClass('tm-final-color-0');
    expect(within(table).getByText('하위 진출')).toHaveClass('tm-final-color-1');
    expect(within(table).getByText('상위 진출')).toBeInTheDocument();
    expect(within(table).getByText('하위 진출')).toBeInTheDocument();
  });

  it('split qualification 값이 null이어도 완료된 조에서 일반 상위 진출 규칙을 잘못 보여주지 않는다', () => {
    const tournament = makeTournament({
      id: 'tour-null-track-qualification',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: COMPLETE_FIXTURES,
      groups: [{ ...tiedGroup(null), qualificationByTrack: { upper: null, lower: null } }],
    });

    renderBracketStandingsTab(tournament);

    const table = screen.getByRole('table', { name: 'A조 순위표' });
    expect(highlightedTeams(table)).toEqual([]);
    expect(within(table).queryByText(/상위 진출|하위 진출/)).not.toBeInTheDocument();
    expect(screen.getByText('각 조 1·2위는 상위 결선, 3·4위는 하위 결선에 참가해요.')).toBeInTheDocument();
    expect(screen.queryByText('상위 2팀 진출')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('결선 진출 팀을 확인 중이에요.');
  });

  it('조별 경기가 끝나기 전에는 track qualification 이 와도 실제 진출 라벨을 보여주지 않는다', () => {
    const tournament = makeTournament({
      id: 'tour-incomplete-track-qualification',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({ id: 'fx-1', groupId: 'group-a', round: 'group', status: 'completed' }),
        makeFixture({ id: 'fx-2', groupId: 'group-a', round: 'group', status: 'scheduled' }),
      ],
      groups: [{
        ...tiedGroup(null),
        qualificationByTrack: {
          upper: { advancingRegistrationIds: ['reg-3'], undecided: false },
          lower: { advancingRegistrationIds: ['reg-6'], undecided: false },
        },
      }],
    });

    renderBracketStandingsTab(tournament);

    const table = screen.getByRole('table', { name: 'A조 순위표' });
    expect(highlightedTeams(table)).toEqual([]);
    expect(within(table).queryByText(/상위 진출|하위 진출/)).not.toBeInTheDocument();
    expect(screen.getByText('각 조 1·2위는 상위 결선, 3·4위는 하위 결선에 참가해요.')).toBeInTheDocument();
    expect(screen.queryByText('상위 2팀 진출')).not.toBeInTheDocument();
  });

  it('동률 때문에 진출 팀이 덜 정해졌으면 정해진 팀만 칠하고 안내 캡션을 보여 준다', () => {
    const tournament = makeTournament({
      id: 'tour-undecided',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: completeFixturesBoth,
      groups: [tiedGroup({ advancingRegistrationIds: ['reg-3'], undecided: true }), controlGroup],
    });

    renderBracketStandingsTab(tournament);

    expect(highlightedTeams(screen.getByRole('table', { name: 'A조 순위표' }))).toEqual(['03팀']);
    // 안내 캡션은 undecided 인 조에만 한 번 나온다
    expect(screen.getAllByText('동률 — 운영자가 진출 팀을 정해요')).toHaveLength(1);
  });

  it('qualification 이 null 이면 조별리그가 끝났어도 position 으로 추정해 칠하지 않는다', () => {
    const tournament = makeTournament({
      id: 'tour-no-qualification',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: COMPLETE_FIXTURES,
      groups: [tiedGroup(null)],
    });

    renderBracketStandingsTab(tournament);

    const table = screen.getByRole('table', { name: 'A조 순위표' });
    expect(highlightedTeams(table)).toEqual([]);
    expect(within(table).queryByText('진출')).toBeNull();
    expect(screen.queryByText('동률 — 운영자가 진출 팀을 정해요')).not.toBeInTheDocument();
  });

  it('진출 수가 없는 수동 조도 서버가 확인한 실제 결선 배정 팀을 파란 진출 행으로 표시한다', () => {
    renderBracketStandingsTab(makeTournament({
      id: 'manual-qualified', status: 'in_progress', format: 'group_knockout', fixtures: COMPLETE_FIXTURES,
      groups: [{ ...tiedGroup({ advancingRegistrationIds: ['reg-6'], undecided: false }), advanceCount: null }],
    }));
    const table = screen.getByRole('table', { name: 'A조 순위표' });
    expect(highlightedTeams(table)).toEqual(['06팀']);
    expect(within(table).getAllByText('진출')).toHaveLength(1);
  });

  it('조별리그가 아직 안 끝났으면 qualification 이 와도 칠하지 않고 캡션도 없다 — 기존 안내만 남는다', () => {
    const tournament = makeTournament({
      id: 'tour-incomplete-with-qualification',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({ id: 'fx-1', groupId: 'group-a', round: 'group', status: 'completed' }),
        makeFixture({ id: 'fx-2', groupId: 'group-a', round: 'group', status: 'scheduled' }),
      ],
      groups: [tiedGroup({ advancingRegistrationIds: ['reg-4'], undecided: true })],
    });

    renderBracketStandingsTab(tournament);

    expect(highlightedTeams(screen.getByRole('table', { name: 'A조 순위표' }))).toEqual([]);
    expect(screen.queryByText('동률 — 운영자가 진출 팀을 정해요')).not.toBeInTheDocument();
    expect(screen.queryByText('조별리그가 끝나면 진출 팀이 정해져요')).not.toBeInTheDocument();
  });
});

describe('BracketPageContent — 생성된 결선 fixture는 조별리그 중에도 공개', () => {
  it('filters individual groups and every knockout stage using configured names', () => {
    const tournament = makeTournament({
      id: 'group-name-filter-tournament',
      format: 'group_knockout', status: 'in_progress',
      groups: [
        makeGroup({ id: 'a', phase: 'group', name: 'A조' }),
        makeGroup({ id: 'b', phase: 'group', name: 'B조' }),
        makeGroup({ id: 's', phase: 'semi', name: '준결승' }),
        makeGroup({ id: 'f', phase: 'final', name: '최종 결승' }),
        makeGroup({ id: 't', phase: 'third_place', name: '순위 결정전' }),
      ],
      fixtures: [
        makeFixture({ id: 'a1', groupId: 'a', round: 'group', status: 'scheduled' }),
        makeFixture({ id: 'b1', groupId: 'b', round: 'group', status: 'scheduled' }),
        makeFixture({ id: 's1', groupId: 's', round: '3팀 첫 라운드', status: 'scheduled', homeTeamName: '준결승 참가팀' }),
        makeFixture({ id: 'f1', groupId: 'f', round: 'final', status: 'scheduled', homeTeamName: '결승 참가팀' }),
        makeFixture({ id: 't1', groupId: 't', round: 'third_place', status: 'scheduled', homeTeamName: '순위전 참가팀' }),
      ],
    });
    renderBracketStandingsTab(tournament);
    const groupFilter = within(screen.getByRole('navigation', { name: '조 선택' }));
    fireEvent.click(groupFilter.getByRole('button', { name: 'B조' }));
    expect(screen.queryByRole('region', { name: 'A조 순위' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'B조 순위' })).toBeInTheDocument();
    fireEvent.click(groupFilter.getByRole('button', { name: '전체' }));
    expect(screen.getByRole('region', { name: 'A조 순위' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    const knockoutFilter = within(screen.getByRole('navigation', { name: '결선 단계 선택' }));
    expect(knockoutFilter.getAllByRole('button').map(button => button.textContent)).toEqual(['전체', '준결승', '순위 결정전', '최종 결승']);
    expect(within(screen.getByRole('navigation', { name: '대진 단계 이동' })).getByRole('button', { name: '준결승' })).toBeInTheDocument();
    fireEvent.click(knockoutFilter.getByRole('button', { name: '최종 결승' }));
    expect(screen.getByText('결승 참가팀')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '결선 대진표' })).toHaveTextContent('최종 결승');
    expect(screen.queryByText('준결승 참가팀')).not.toBeInTheDocument();
    fireEvent.click(knockoutFilter.getByRole('button', { name: '순위 결정전' }));
    expect(screen.getByText('순위전 참가팀')).toBeInTheDocument();
    expect(screen.queryByText('결승 참가팀')).not.toBeInTheDocument();
    fireEvent.click(knockoutFilter.getByRole('button', { name: '전체' }));
    expect(screen.getByText('준결승 참가팀')).toBeInTheDocument();
    expect(screen.getByText('결승 참가팀')).toBeInTheDocument();
    const stages = screen.getByRole('list', { name: '대회 진행 단계' });
    expect(stages).toHaveTextContent('준결승');
    expect(stages).toHaveTextContent('최종 결승');
    expect(stages).not.toHaveTextContent('3팀 첫 라운드');
  });
  it('group_knockout: 조별리그 미완료여도 미배정 결선 슬롯을 미정으로 보여준다', () => {
    const tournament = makeTournament({
      id: 'tour-5',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({ id: 'fx-group', groupId: 'group-a', round: 'group', status: 'scheduled' }),
        makeFixture({
          id: 'fx-final',
          groupId: null,
          round: 'final',
          status: 'scheduled',
          homeTeamName: 'TBD',
          awayTeamName: 'TBD',
        }),
      ],
      groups: [makeGroup({ id: 'group-a', phase: 'group', name: 'A조', advanceCount: 1 })],
    });

    renderBracketStandingsTab(tournament);

    expect(screen.queryByText(/대진표는 조별리그가 끝난 후/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    expect(screen.getAllByText('미정')).toHaveLength(3);
  });

  it('group_knockout: 조별리그가 모두 끝나면 결선 대진표를 보여준다', () => {
    const tournament = makeTournament({
      id: 'tour-6',
      status: 'in_progress',
      format: 'group_knockout',
      fixtures: [
        makeFixture({ id: 'fx-group', groupId: 'group-a', round: 'group', status: 'completed' }),
        makeFixture({
          id: 'fx-final',
          groupId: null,
          round: 'final',
          status: 'scheduled',
          homeTeamName: '결승 홈팀',
          awayTeamName: '결승 원정팀',
        }),
      ],
      groups: [makeGroup({ id: 'group-a', phase: 'group', name: 'A조', advanceCount: 1 })],
    });

    renderBracketStandingsTab(tournament);

    expect(screen.queryByText(/대진표는 조별리그가 끝난 후/)).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '조별리그' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('heading', { name: '조별 순위' })).not.toBeInTheDocument();
    expect(screen.queryByText('결승 홈팀')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    expect(screen.getByText('결승 홈팀')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '결선' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: '조별리그' }));
    expect(screen.queryByText('결승 홈팀')).not.toBeInTheDocument();
  });

  it('knockout 포맷은 조별리그 자체가 없으므로 처음부터 대진표를 보여준다', () => {
    const tournament = makeTournament({
      id: 'tour-7',
      status: 'in_progress',
      format: 'knockout',
      groups: [],
      fixtures: [
        makeFixture({
          id: 'fx-final',
          groupId: null,
          round: 'final',
          status: 'scheduled',
          homeTeamName: '결승 홈팀',
          awayTeamName: '결승 원정팀',
        }),
      ],
    });

    renderBracketStandingsTab(tournament);

    expect(screen.getByText('결승 홈팀')).toBeInTheDocument();
  });
});

/**
 * §데스크탑 폭 배분 — 대진표에 넓은 칼럼(0.72:1.28)을 주는 기본 배분은 라운드가 여러
 * 개일 때의 전제다. 결승 하나뿐인 대회에서는 그 폭을 커넥터만 가로지르고 순위표는
 * 366px로 눌렸다(1440 실측). 폭 배분을 뒤집는 근거가 "결선 라운드 수"라는 데이터이므로,
 * CSS가 아니라 이 판정 로직을 테스트한다 — 라운드가 3개 이상인 대회까지 좁은 대진표로
 * 바뀌면 8강 대진이 잘린다.
 */
describe('BracketPageContent — 결선 라운드 수에 따른 칼럼 배분 클래스', () => {
  const groupsDone = [makeGroup({ id: 'group-a', phase: 'group', name: 'A조', advanceCount: 2 })];
  const groupFixture = makeFixture({ id: 'fx-group', groupId: 'group-a', round: 'group', status: 'completed' });

  it('단계별 보기는 순위표와 결선을 한 칼럼씩 표시한다', () => {
    const { container } = renderBracketStandingsTab(
      makeTournament({
        id: 'tour-slim',
        status: 'in_progress',
        format: 'group_knockout',
        groups: groupsDone,
        fixtures: [groupFixture, makeFixture({ id: 'fx-final', groupId: null, round: 'final', status: 'scheduled' })],
      }),
    );

    expect(container.querySelector('.tm-bracket-page-grid-slim-bracket')).not.toBeInTheDocument();
    expect(container.querySelectorAll('.tm-tourn-sub-col')).toHaveLength(1);
    fireEvent.click(screen.getByRole('tab', { name: '결선' }));
    expect(container.querySelectorAll('.tm-tourn-sub-col')).toHaveLength(1);
  });

  // 4강+결승은 대진표 최소 폭이 2×216+120 = 552px라 좁힌 칼럼(460px)에 안 들어간다.
  it('4강+결승이면 대진표 폭을 그대로 둔다', () => {
    const { container } = renderBracketStandingsTab(
      makeTournament({
        id: 'tour-wide',
        status: 'in_progress',
        format: 'group_knockout',
        groups: groupsDone,
        fixtures: [
          groupFixture,
          makeFixture({ id: 'fx-semi', groupId: null, round: 'semi', status: 'scheduled' }),
          makeFixture({ id: 'fx-final', groupId: null, round: 'final', status: 'scheduled' }),
        ],
      }),
    );

    expect(container.querySelector('.tm-bracket-page-grid-slim-bracket')).not.toBeInTheDocument();
  });
});

/**
 * 오너 지적(2026-08-18) — 순위표도 대진표도 아직 없는 대회의 "순위 · 대진표" 탭이,
 * 왼쪽 절반을 빈 채로 넓게 잡고 오른쪽에 빈 상태만 치우쳐 붙어 있었다. 2열 폭 배분을
 * **두 칼럼이 다 있는지 따지지 않고** 항상 걸었기 때문이다. 칼럼이 하나뿐이면 그리드를
 * 1열로 접어 그 칼럼이 폭을 온전히 쓰게 한다.
 */
describe('BracketPageContent — 한쪽 칼럼만 있을 때는 2열로 펴지 않는다', () => {
  it('조별 순위가 아직 없으면 빈 순위 칼럼을 만들지 않고 1열로 접는다', () => {
    const { container } = renderBracketStandingsTab(
      makeTournament({
        id: 'tour-no-standings',
        status: 'in_progress',
        format: 'group_knockout',
        // 조 편성 자체가 아직 없는 상태 = 좌측에 그릴 게 없다. (조가 하나라도 있으면
        // 순위 행이 없어도 `toGroupStandingsRows` 가 편성 팀을 0값 기준선으로 내주므로
        // 좌측이 비지 않는다 — #374. alpha 실측 케이스가 바로 이 "조 0개" 쪽이었다.)
        groups: [],
        fixtures: [],
      }),
    );

    const grid = container.querySelector('.tm-bracket-page-grid');
    expect(grid).toBeInTheDocument();
    // 2열 배분 클래스가 하나도 붙지 않아야 한다 — 붙으면 빈 칼럼이 폭을 가져간다.
    expect(grid).not.toHaveClass('tm-tourn-sub-grid-6040');
    expect(grid).not.toHaveClass('tm-tourn-sub-grid-2col');
    expect(grid).not.toHaveClass('tm-bracket-page-grid-empty');
    // 칼럼 자체도 하나뿐이어야 한다(빈 div 를 남기지 않는다).
    expect(container.querySelectorAll('.tm-tourn-sub-col')).toHaveLength(1);
    expect(screen.getByText('대진표가 아직 공개되지 않았어요')).toBeInTheDocument();
  });

  it('리그 포맷은 대진표 칼럼이 없으므로 순위표만 1열로 놓는다', () => {
    const { container } = renderBracketStandingsTab(
      makeTournament({
        id: 'tour-league',
        status: 'in_progress',
        format: 'league',
        groups: [],
        fixtures: [],
      }),
    );

    const grid = container.querySelector('.tm-bracket-page-grid');
    expect(grid).not.toHaveClass('tm-tourn-sub-grid-2col');
    expect(container.querySelectorAll('.tm-tourn-sub-col')).toHaveLength(1);
  });

  it('리그 포맷: 조 편성·순위가 비어 있어도 경기가 있으면 탭이 비지 않고 순위 집계 전 안내를 보여 준다', () => {
    const { container } = renderBracketStandingsTab(
      makeTournament({
        id: 'tour-league-unassigned',
        status: 'in_progress',
        format: 'league',
        groups: [makeGroup({ id: 'group-1', phase: 'group', name: 'BUFF 리그', groupTeams: [], standings: [] })],
        fixtures: [makeFixture({ id: 'fx-1', status: 'scheduled', groupId: 'group-1' })],
      }),
    );

    expect(screen.getByText('순위 집계 전이에요')).toBeInTheDocument();
    expect(container.querySelectorAll('.tm-tourn-sub-col')).toHaveLength(1);
  });

  it('리그 포맷: 조 편성이 있으면 경기가 있어도 안내 대신 팀 순위 행을 그린다', () => {
    renderBracketStandingsTab(
      makeTournament({
        id: 'tour-league-assigned',
        status: 'in_progress',
        format: 'league',
        groups: [
          makeGroup({
            id: 'group-1',
            phase: 'group',
            name: 'BUFF 리그',
            groupTeams: [
              { id: 'gt-1', registrationId: 'reg-1', teamId: 'team-1', teamName: '성수 FC', teamLogoUrl: null, sortOrder: 0 },
            ],
          }),
        ],
        fixtures: [makeFixture({ id: 'fx-1', status: 'scheduled', groupId: 'group-1' })],
      }),
    );

    expect(screen.getByRole('link', { name: /성수 FC/ })).toBeInTheDocument();
    expect(screen.queryByText('순위 집계 전이에요')).not.toBeInTheDocument();
  });
});


/**
 * 통합 거울 행(정규 리그 시즌)이 이 화면에 도착했을 때.
 *
 * **`format: 'group_knockout'` 인 것이 이 describe 의 전부다.** 백필·dual-write 가 `format` 을
 * 안 채워 스키마 기본값이 남는 것이 거울 행의 실제 모양이고, 그래서 `format` 만 보는 코드는
 * 리그에서 ① 리그 순위를 안 그리고 ② 없는 대진표 칼럼을 그리고 ③ "조별리그 + 토너먼트"라고
 * 적었다.
 *
 * `format: 'league'` 로 픽스처를 만들면 `isLeagueCompetition` 의 `||` 앞쪽이 참이라 `kind` 를
 * 안 탄다 — `|| kind === 'regular_league'` 를 지워도 통과하는 vacuous 테스트가 된다.
 */
describe('BracketPageContent — 정규 리그 거울 행(format=group_knockout, kind=regular_league)', () => {
  function mirrorLeague(): V1TournamentDetail {
    return makeTournament({
      id: 'league-1',
      status: 'in_progress',
      format: 'group_knockout',
      kind: 'regular_league',
      groups: [
        makeGroup({
          id: 'group-1',
          phase: 'league',
          standings: [
            {
              registrationId: 'reg-1',
              teamId: 'team-42',
              teamName: '성수 FC',
              teamLogoUrl: null,
              position: 1,
              points: 9,
              wins: 3,
              draws: 0,
              losses: 0,
              goalsFor: 10,
              goalsAgainst: 2,
              recalculatedAt: null,
              sharedRank: null,
            },
          ],
        }),
      ],
    });
  }

  it('진행 방식 배지를 "리그 방식"으로 적는다 — format 을 그대로 읽으면 "조별리그 + 토너먼트"가 된다', () => {
    const { container } = renderBracketPage(mirrorLeague());

    expect(container.querySelector('.tm-bracket-page-format')).toHaveTextContent('리그 방식');
    // 단계 표시기 칸은 "풀리그"다 — 배지와 같은 말이 헤더에 두 번 나오지 않는다(2026-10 알파 실측).
    expect(screen.getAllByText('리그 방식')).toHaveLength(1);
    expect(screen.queryByText('조별리그 + 토너먼트')).not.toBeInTheDocument();
  });

  it('리그 순위를 그리고, 조별 순위는 그리지 않는다', () => {
    renderBracketStandingsTab(mirrorLeague());

    expect(screen.queryByRole('heading', { name: '리그 순위' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '리그 순위' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('heading', { name: '조별 순위' })).not.toBeInTheDocument();
  });

  // 이 화면이 리그에서 가장 크게 틀어지는 자리 — hasBracketColumn 이 format 만 보면
  // group_knockout 에서 참이 되어 **빈 토너먼트 대진 칼럼**이 생긴다.
  it('토너먼트 대진 칼럼을 만들지 않는다', () => {
    renderBracketStandingsTab(mirrorLeague());

    expect(screen.queryByRole('heading', { name: '토너먼트 대진' })).not.toBeInTheDocument();
  });

  /**
   * 탭 이름을 여기서 직접 단언한다 — `renderBracketStandingsTab` 헬퍼가 종류별 이름을
   * 알아서 고르므로, 헬퍼에만 의존하면 라벨이 바뀌어도 아무 테스트도 안 깨진다.
   */
  it('순위 탭을 "리그 순위" 로 부른다 — 리그엔 대진표가 없다', () => {
    renderBracketPage(mirrorLeague());

    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['경기 일정', '리그 순위']);
  });

  /**
   * **alpha 실측으로 잡힌 결함(2026-09-01).** `/schedule` 은 리그 순위를 정상으로 주는데
   * 이 탭만 "순위 집계 전이에요" 를 그렸다 — 거울 행에는 대회 축 `groups` 가 **하나도 없어서**
   * 상세에서 파생하던 `allLeagueRows` 가 항상 빈 배열이었기 때문이다.
   *
   * 서버는 맞았고 **화면이 다른 소스를 보고 있었다.** 그래서 소스만 갈랐다.
   *
   * 아래 두 테스트가 짝이다 — 앞은 *"주면 그린다"*, 뒤는 *"안 주면 못 그린다"*.
   * 뒤가 없으면 이 테스트는 **원래 통과했을 수도 있는지** 알 수 없다.
   */
  const leagueSchedule = () => ({
    tournamentId: 'league-1',
    tournamentTitle: '테스트 리그',
    bracketPublished: true,
    items: [],
    unscheduled: [],
    standings: [
      {
        groupId: 'league-1',
        groupName: '리그 순위',
        teamId: 'team-42',
        teamName: '성수 FC',
        teamLogoUrl: null,
        position: 1,
        sharedRank: null,
        points: 9,
        wins: 3,
        draws: 0,
        losses: 0,
        goalsFor: 10,
        goalsAgainst: 2,
      },
    ],
    nextCursor: null,
  });

  it('리그 순위의 전적 버튼으로 해당 팀 경기를 행 아래 펼치고 다시 접는다', async () => {
    const match: PublicScheduleEntry = {
      fixtureId: 'fixture-expand', round: '1주차', fixtureNumber: 1, legNumber: 1,
      groupId: null, groupName: null, scheduledAt: '2026-10-01T10:00:00.000Z',
      venue: null, fieldId: null, fieldName: null,
      home: { registrationId: 'r-home', teamId: 'team-42', teamName: '성수 FC' },
      away: { registrationId: 'r-away', teamId: 'team-away', teamName: '전적 상대 FC' },
      homeSlotLabel: null, awaySlotLabel: null,
      visibilityMode: 'live', status: 'ended', resultState: 'official', scoreStatus: 'official',
      score: { home: 2, away: 1, penalties: null }, clock: null, periodBreak: null,
      scorers: [], cards: [], outcome: null, hasVideo: false,
    };
    const { container } = renderBracketStandingsTab(mirrorLeague(), { ...leagueSchedule(), items: [match] });
    expect(screen.queryByText('전적 상대 FC')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '성수 FC 경기 전적 펼치기' }));
    const detail = container.querySelector('.tm-standings-detail-row');
    expect(detail).toHaveTextContent('홈전적 상대 FC 승 2-1');
    expect(screen.getByRole('button', { name: '성수 FC 경기 전적 접기' })).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(screen.getByRole('button', { name: '성수 FC 경기 전적 접기' }));
    expect(container.querySelector('.tm-standings-detail-row')).not.toBeInTheDocument();
  });

  it('리그 순위 카드 상단에 상세 API의 전체 일정 퍼센트 바를 표시한다', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    server.use(http.get('*/api/v1/tournaments/league-1/standings/overall', () => HttpResponse.json({
      status: 'success', timestamp: '', data: {
        standings: [], progress: { total: 3, played: 2, remaining: 1, percent: 67 },
        magicNumber: null, recalculatedAt: null, champions: [], tieBreakGroups: [],
      },
    })));
    server.listen({ onUnhandledRequest: 'bypass' });
    try {
      renderBracketStandingsTab(mirrorLeague(), leagueSchedule());
      const bar = await screen.findByRole('progressbar', { name: '전체 일정 진행률 2 / 3경기, 67%' });
      expect(bar).toHaveAttribute('aria-valuenow', '67');
      const card = bar.closest('.tm-card');
      expect(card).not.toBeNull();
      expect(within(card as HTMLElement).getByRole('table', { name: '리그 순위표' })).toBeInTheDocument();
    } finally {
      server.close(); server.resetHandlers(); vi.unstubAllEnvs();
    }
  });

  it('전적 다음 페이지 실패에도 순위와 펼친 행을 유지하고 그 자리에서 재시도한다', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    server.use(
      http.get('*/api/v1/tournaments/league-1/standings/overall', () => HttpResponse.json({ status: 'success', data: {
        standings: [], progress: { total: 3, played: 2, remaining: 1, percent: 67 }, magicNumber: null, recalculatedAt: null, champions: [], tieBreakGroups: [],
      } })),
      http.get('*/api/v1/tournaments/league-1/schedule', () => new HttpResponse(null, { status: 500 })),
    );
    server.listen({ onUnhandledRequest: 'bypass' });
    try {
      setMockSearchParams(new URLSearchParams({ tab: 'standings' }));
      const { container } = renderBracketStandingsTab(mirrorLeague(), { ...leagueSchedule(), nextCursor: 'next' });
      await userEvent.click(screen.getByRole('button', { name: '성수 FC 경기 전적 펼치기' }));
      await userEvent.click(screen.getByRole('button', { name: '경기 전적 더 보기' }));
      expect(await screen.findByText('다음 경기 전적을 불러오지 못했어요.')).toBeInTheDocument();
      expect(screen.getByRole('table', { name: '리그 순위표' })).toBeVisible();
      expect(screen.queryByText('순위를 불러오지 못했어요.')).not.toBeInTheDocument();
      server.use(http.get('*/api/v1/tournaments/league-1/schedule', () => HttpResponse.json({ status: 'success', data: leagueSchedule() })));
      const detail = container.querySelector('.tm-standings-detail-row');
      expect(detail).not.toBeNull();
      await userEvent.click(within(detail as HTMLElement).getByRole('button', { name: '다시 시도하기' }));
      expect(await screen.findByText('배정된 경기가 아직 없어요')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '성수 FC 경기 전적 접기' })).toHaveAttribute('aria-expanded', 'true');
    } finally {
      server.close(); server.resetHandlers(); vi.unstubAllEnvs();
    }
  });

  it('리그 순위의 팀 전적에서 화면 뒤로가기를 누르면 선택한 탭과 순위표를 복원한다', async () => {
    const tournament = { ...mirrorLeague(), id: 'tour-1', groups: [] };
    const schedule = { ...leagueSchedule(), tournamentId: 'tour-1' };
    // 대회 상세에서 들어온 대진표 화면 — 필터 쿼리와 앵커가 이미 주소에 있다.
    const bracketUrl = '/tournaments/tour-1/bracket?schedulePhase=knockout&q=one%3Ftwo+words&tag=a&tag=b#standings';
    enterFrom('/tournaments/tour-1', bracketUrl);
    setMockSearchParams(new URL(bracketUrl, window.location.origin).searchParams);

    const bracket = renderBracketPage(tournament, schedule);
    await userEvent.click(screen.getByRole('tab', { name: '리그 순위' }));
    expect(screen.getByRole('table', { name: '리그 순위표' })).toBeVisible();

    // 팀 전적 화면으로 이동한다 — 링크 주소에는 출처가 없다.
    const recordsHref = screen.getByRole('link', { name: /성수 FC/ }).getAttribute('href');
    expect(recordsHref).toBe('/teams/team-42/records');
    window.history.pushState({}, '', recordsHref);
    bracket.unmount();
    setMockPathname('/teams/team-42/records');
    setMockSearchParams(new URLSearchParams());

    const recordsBack = render(<AppBackLink fallbackHref="/teams/team-42">뒤로가기</AppBackLink>);
    const returnHref = screen.getByRole('link', { name: '뒤로가기' }).getAttribute('href');
    if (returnHref === null) throw new TypeError('화면 뒤로가기의 복귀 경로가 없어요.');
    const returnUrl = new URL(returnHref, window.location.origin);
    expect(returnUrl.pathname).toBe('/tournaments/tour-1/bracket');
    expect(returnUrl.searchParams.get('tab')).toBe('standings');
    expect(returnUrl.searchParams.get('schedulePhase')).toBe('knockout');
    expect(returnUrl.searchParams.get('q')).toBe('one?two words');
    expect(returnUrl.searchParams.getAll('tag')).toEqual(['a', 'b']);
    expect(returnUrl.hash).toBe('#standings');
    recordsBack.unmount();

    // 돌아온 대진표 화면 — 같은 탭이 열리고, 이 화면의 뒤로가기는 여전히 대회 상세다.
    setMockPathname(returnUrl.pathname);
    setMockSearchParams(returnUrl.searchParams);
    window.history.replaceState(null, '', returnHref);
    const restored = renderBracketPage(tournament, schedule);

    expect(screen.getByRole('tab', { name: '리그 순위' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '경기 일정' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('table', { name: '리그 순위표' })).toBeVisible();
    expect(screen.getByRole('link', { name: /성수 FC/ })).toBeVisible();
    restored.unmount();
    render(<AppBackLink fallbackHref="/tournaments">뒤로가기</AppBackLink>);
    expect(screen.getByRole('link', { name: '뒤로가기' })).toHaveAttribute('href', '/tournaments/tour-1');
  });

  it('복원된 순위에서 일정으로 바꾼 뒤 정규 라운드 경기를 보고 돌아오면 일정과 단계 필터를 복원한다', async () => {
    const tournament = { ...mirrorLeague(), id: 'tour-1', groups: [] };
    const entry: PublicScheduleEntry = {
      fixtureId: 'fixture-1', round: '1주차', fixtureNumber: 1, legNumber: 1,
      groupId: null, groupName: null, scheduledAt: '2026-01-01T10:00:00.000Z',
      venue: null, fieldId: null, fieldName: null,
      home: { registrationId: 'reg-home', teamId: 'team-42', teamName: '성수 FC' },
      away: { registrationId: 'reg-away', teamId: 'team-away', teamName: '마포 FC' },
      homeSlotLabel: null,
      awaySlotLabel: null,
      visibilityMode: 'live', status: 'ended', resultState: 'official', scoreStatus: 'official',
      score: { home: 1, away: 0, penalties: null }, clock: null, periodBreak: null,
      scorers: [], cards: [], outcome: null, hasVideo: false,
    };
    const schedule = { ...leagueSchedule(), tournamentId: 'tour-1', items: [entry] };
    enterFrom('/tournaments/tour-1', '/tournaments/tour-1/bracket?tab=standings');
    setMockSearchParams(new URLSearchParams({ tab: 'standings' }));
    const bracket = renderBracketPage(tournament, schedule);
    expect(screen.getByRole('tab', { name: '리그 순위' })).toHaveAttribute('aria-selected', 'true');

    await userEvent.click(screen.getByRole('tab', { name: '경기 일정' }));
    await userEvent.click(screen.getByRole('tab', { name: '정규 라운드' }));
    // 고른 탭과 단계 필터는 주소에 남고, 경기 링크에는 출처가 실리지 않는다.
    const bracketUrl = new URL(window.location.href);
    expect(bracketUrl.searchParams.has('tab')).toBe(false);
    expect(bracketUrl.searchParams.get('schedulePhase')).toBe('knockout');
    const fixtureLink = bracket.container.querySelector<HTMLAnchorElement>('a[href^="/league-matches/tour-1/fixtures/fixture-1"]');
    if (!fixtureLink) throw new TypeError('선택한 정규 라운드의 경기 링크가 없어요.');
    const fixtureHref = fixtureLink.getAttribute('href');
    expect(fixtureHref).toBe('/league-matches/tour-1/fixtures/fixture-1');
    window.history.pushState({}, '', fixtureHref);
    bracket.unmount();
    setMockPathname('/league-matches/tour-1/fixtures/fixture-1');
    setMockSearchParams(new URLSearchParams());

    const fixtureBack = render(<AppBackLink fallbackHref="/tournaments/tour-1/bracket">뒤로가기</AppBackLink>);
    const returnHref = screen.getByRole('link', { name: '뒤로가기' }).getAttribute('href');
    if (returnHref === null) throw new TypeError('경기 화면의 복귀 경로가 없어요.');
    expect(returnHref).toBe(`${bracketUrl.pathname}${bracketUrl.search}${bracketUrl.hash}`);
    const returnUrl = new URL(returnHref, window.location.origin);
    fixtureBack.unmount();
    setMockPathname(returnUrl.pathname);
    setMockSearchParams(returnUrl.searchParams);
    window.history.replaceState(null, '', returnHref);
    renderBracketPage(tournament, schedule);

    expect(screen.getByRole('tab', { name: '경기 일정' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: '정규 라운드' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('table', { name: '리그 순위표' })).not.toBeInTheDocument();
  });

  it('같은 화면에서 순위 query로 진입했다가 원래 URL로 돌아오면 일정 탭도 복원한다', () => {
    const tournament = mirrorLeague();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    queryClient.setQueryData(publicGameRecordsKeys.schedule(tournament.id, {}), {
      pages: [leagueSchedule()], pageParams: [null],
    });
    const view = () => (
      <QueryClientProvider client={queryClient}>
        <BracketPageContent tournament={tournament} />
      </QueryClientProvider>
    );
    const page = render(view());
    expect(screen.getByRole('tab', { name: '경기 일정' })).toHaveAttribute('aria-selected', 'true');

    setMockSearchParams(new URLSearchParams({ tab: 'standings' }));
    page.rerender(view());
    expect(screen.getByRole('tab', { name: '리그 순위' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('table', { name: '리그 순위표' })).toBeVisible();

    setMockSearchParams(new URLSearchParams());
    page.rerender(view());
    expect(screen.getByRole('tab', { name: '경기 일정' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('table', { name: '리그 순위표' })).not.toBeInTheDocument();
  });

  it.each(['schedule', 'unknown', 'https://external.invalid'])('허용되지 않은 순위 탭 값 %s는 경기 일정으로 직접 진입한다', (tab) => {
    setMockSearchParams(new URLSearchParams({ tab }));
    renderBracketPage(mirrorLeague(), leagueSchedule());
    expect(screen.getByRole('tab', { name: '경기 일정' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('table', { name: '리그 순위표' })).not.toBeInTheDocument();
  });

  it('순위 탭이 /schedule 의 리그 순위를 그린다 — 상세의 groups 는 리그에서 늘 비어 있다', () => {
    renderBracketStandingsTab(mirrorLeague(), leagueSchedule() as never);

    expect(screen.getByText('성수 FC')).toBeInTheDocument();
    expect(screen.queryByText('순위 집계 전이에요')).not.toBeInTheDocument();
  });

  it('대조군: 그 응답이 없으면 여전히 못 그린다 — 위 테스트가 소스 전환을 실제로 재고 있다', () => {
    renderBracketStandingsTab(mirrorLeague());

    expect(screen.queryByText('성수 FC')).not.toBeInTheDocument();
  });

  /**
   * **못 불러온 것을 "없다" 로 말하면 안 된다.** 순위를 `/schedule` 에 의존하게 만들면서
   * 그 쿼리의 로딩·에러를 안 가르면, 빈 배열이 그대로 *"순위 집계 전이에요"* 로 읽힌다 —
   * 이 PR 이 고치려던 바로 그 증상이 원인만 바뀌어 되살아난다. 에러일 때 특히 나쁘다:
   * 사용자가 다시 시도할 이유를 못 찾는다.
   *
   * 이 테스트 환경은 네트워크를 안 태우므로 캐시를 안 넣으면 쿼리가 **에러**로 정착한다.
   */
  it('순위를 못 불러왔으면 "없다" 가 아니라 못 불러왔다고 말한다', async () => {
    renderBracketStandingsTab(mirrorLeague());

    expect(await screen.findByText('순위를 불러오지 못했어요.')).toBeInTheDocument();
    // 거짓 빈 상태를 함께 막는다 — 둘 다 안 떠야 고쳐진 것이다.
    expect(screen.queryByText('순위 집계 전이에요')).not.toBeInTheDocument();
    expect(screen.queryByText('경기 일정이 아직 없어요.')).not.toBeInTheDocument();
  });

  /**
   * 사용자 확정값은 *"tierLabel(1부/2부)을 쓰고 없으면 '리그 순위'"* 인데 이 화면은
   * `'리그 순위'` 를 박아 두고 있었다 — **alpha 실측 55/88건이 티어 리그**이고 그 전부에서
   * `'1부'`·`'2부'` 가 안 보였다. 같은 리그가 `/schedule` 에선 보이고 여기선 안 보였다.
   */
  it('티어가 있으면 순위 제목이 "2부" 다 — 사용자 확정값을 이 화면에도 적용한다', async () => {
    const tiered = { ...leagueSchedule(), standings: [{ ...leagueSchedule().standings[0], groupName: '2부' }] };
    renderBracketStandingsTab(mirrorLeague(), tiered as never);

    expect(await screen.findByRole('heading', { name: '2부' })).toBeInTheDocument();
  });

  it('서버에 순위 캐시가 없고 브라우저에 티어 순위 캐시가 있어도 첫 HTML은 일치한다', () => {
    setMockSearchParams(new URLSearchParams({ tab: 'standings' }));
    const tournament = mirrorLeague();
    const fresh = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const cached = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    const tiered = { ...leagueSchedule(), standings: [{ ...leagueSchedule().standings[0], groupName: '2부' }] };
    cached.setQueryData(publicGameRecordsKeys.schedule(tournament.id, {}), { pages: [tiered], pageParams: [null] });
    const initialHtml = (client: QueryClient) => renderToString(
      <QueryClientProvider client={client}><BracketPageContent tournament={tournament} /></QueryClientProvider>,
    );
    try {
      expect(initialHtml(cached)).toBe(initialHtml(fresh));
    } finally {
      fresh.clear();
      cached.clear();
    }
  });
  it('티어가 없으면 탭과 중복되는 리그 순위 제목 없이 표를 표시한다', async () => {
    renderBracketStandingsTab(mirrorLeague(), leagueSchedule() as never);

    expect(await screen.findByRole('table', { name: '리그 순위표' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '리그 순위' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '2부' })).not.toBeInTheDocument();
  });

  it('안내 문구에서 조별리그·결선을 말하지 않는다', () => {
    renderBracketPage(mirrorLeague());

    expect(screen.getByText('경기 일정과 순위를 확인하세요.')).toBeInTheDocument();
  });
});

describe('BracketPageContent — 안내 문구(비리그)', () => {
  // 리그의 「경기 일정과 순위를 확인하세요.」 와 짝을 이루는 대조군 — 소개 줄을 공용 함수로 옮겨도 글자가 같다.
  it('조별+토너먼트 대회는 조별 순위와 결선을 말한다', () => {
    renderBracketPage(makeTournament({ id: 'tour-intro', status: 'in_progress', format: 'group_knockout' }));

    expect(screen.getByText('경기 일정과 조별 순위, 결선 진행 상황을 확인하세요.')).toBeInTheDocument();
    expect(screen.queryByText('경기 일정과 순위를 확인하세요.')).not.toBeInTheDocument();
  });
});

// 대회 상세로 되돌아가는 in-page 링크(flownav 이전 pill · 빈 대진표 CTA)는 출처 꼬리 없이 상세 경로만 쓴다.
describe('BracketPageContent — 대회 상세로 돌아가는 링크는 상세 경로만 쓴다', () => {
  afterEach(() => {
    setMockSearchParams(new URLSearchParams());
  });

  function emptyBracketTournament(): V1TournamentDetail {
    return makeTournament({
      id: 'tour-1',
      status: 'in_progress',
      format: 'group_knockout',
      groups: [],
      fixtures: [],
    });
  }

  it('주소에 옛 from 이 남아 있어도 상세 경로만 쓴다', () => {
    setMockSearchParams(new URLSearchParams({ from: `/tournaments/tour-1?from=${encodeURIComponent('/home')}` }));

    renderBracketStandingsTab(emptyBracketTournament());

    expect(screen.getByRole('link', { name: '대회 정보 보기' })).toHaveAttribute('href', '/tournaments/tour-1');
    expect(screen.getByRole('link', { name: '대회 정보로 이동' })).toHaveAttribute('href', '/tournaments/tour-1');
  });
});


describe('BracketPageContent — 소속 팀 조 우선 표시', () => {
  const server = setupServer(
    http.get('*/api/v1/me/teams', () => HttpResponse.json({ status: 'success', data: { items: [{ teamId: 'my-team' }] } })),
  );
  afterEach(() => {
    server.close();
    vi.unstubAllEnvs();
  });

  it.each([true, false])('소속 팀이 있는 조만 상단에 모으고 표시한다 (로그인=%s)', async (loggedIn) => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    server.listen({ onUnhandledRequest: 'bypass' });
    if (loggedIn) saveStoredV1Session({ userId: 'bracket-member' });
    const groups = ['A조', 'B조', 'C조'].map((name, index) => makeGroup({
      id: `group-${index}`, name, phase: 'group', sortOrder: index,
      groupTeams: [{ id: `gt-${index}`, registrationId: `r-${index}`, teamId: index > 0 ? 'my-team' : 'other', teamName: name, teamLogoUrl: null, sortOrder: 0 }],
    }));
    renderBracketStandingsTab(makeTournament({ id: 'mine', status: 'in_progress', format: 'group_knockout', groups }));
    if (loggedIn) {
      const labels = await screen.findAllByText('우리 팀이 속한 조예요');
      expect(labels).toHaveLength(2);
      // 경고처럼 읽히는 빨강이 아니라 '내 것' 표시의 파랑이다.
      for (const label of labels) expect(label).toHaveStyle({ color: 'var(--blue700)' });
    } else expect(screen.queryByText('우리 팀이 속한 조예요')).not.toBeInTheDocument();
    const sections = screen.getAllByRole('region', { name: /^[ABC]조 순위$/ });
    expect(sections.map((section) => section.getAttribute('aria-label'))).toEqual(loggedIn ? ['B조 순위', 'C조 순위', 'A조 순위'] : ['A조 순위', 'B조 순위', 'C조 순위']);
    window.localStorage.removeItem('teameet.v1.session');
  });

  it('순위표에서 소속 팀 행에만 우리 팀 배지를 달고, 로그아웃이면 어느 행에도 달지 않는다', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    server.listen({ onUnhandledRequest: 'bypass' });
    saveStoredV1Session({ userId: 'bracket-member' });
    const groups = ['A조', 'B조'].map((name, index) => makeGroup({
      id: `group-${index}`, name, phase: 'group', sortOrder: index,
      groupTeams: [
        { id: `gt-${index}-a`, registrationId: `r-${index}-a`, teamId: index === 1 ? 'my-team' : 'other-a', teamName: `${name} 첫팀`, teamLogoUrl: null, sortOrder: 0 },
        { id: `gt-${index}-b`, registrationId: `r-${index}-b`, teamId: `other-b-${index}`, teamName: `${name} 둘째팀`, teamLogoUrl: null, sortOrder: 1 },
      ],
    }));
    renderBracketStandingsTab(makeTournament({ id: 'mine-row', status: 'in_progress', format: 'group_knockout', groups }));

    const mineSection = await screen.findByRole('region', { name: 'B조 순위' });
    await within(mineSection).findByText('우리 팀');
    const rowOf = (section: HTMLElement, teamName: string) => within(section).getByText(teamName).closest('tr') as HTMLElement;
    expect(within(rowOf(mineSection, 'B조 첫팀')).getByText('우리 팀')).toBeInTheDocument();
    expect(within(rowOf(mineSection, 'B조 둘째팀')).queryByText('우리 팀')).not.toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'A조 순위' })).queryByText('우리 팀')).not.toBeInTheDocument();
    window.localStorage.removeItem('teameet.v1.session');
  });
});

describe('BracketPageContent — 전광판 전체 화면 보기 입구', () => {
  it('진행 중·공개 대진 + 일정이 있으면 헤더에 전체 화면 보기 버튼을 보이고, 초안·미공개에는 숨긴다', () => {
    const ready = makeTournament({
      id: 'tour-sb',
      status: 'in_progress',
      format: 'knockout',
      bracketPublishedAt: '2026-01-01T00:00:00.000Z',
      fixtures: [makeFixture({ id: 'f1', round: 'final', scheduledAt: '2026-12-20T09:00:00+09:00', status: 'scheduled' })],
    });
    const { unmount } = renderBracketPage(ready);
    expect(screen.getByRole('button', { name: '전체 화면 보기' })).toBeInTheDocument();
    unmount();

    renderBracketPage(makeTournament({ ...ready, status: 'open' }));
    expect(screen.queryByRole('button', { name: '전체 화면 보기' })).not.toBeInTheDocument();
  });
});
