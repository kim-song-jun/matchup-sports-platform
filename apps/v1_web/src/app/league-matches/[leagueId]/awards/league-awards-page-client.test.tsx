import { render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Providers } from '@/app/providers';
import { useV1LeagueMatch, useV1LeagueMatchPlayerRecords, useV1LeagueMatchStandings } from '@/hooks/use-v1-api';
import { useV1ActivePopup } from '@/hooks/use-v1-app-shell';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import { LeagueAwardsPageClient } from './league-awards-page-client';

const AWARDS_PATH = '/league-matches/league-1/awards';

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => '/league-matches/league-1/awards',
  // AppBackLink 가 클릭 때 router.back/replace 를 쓴다 — 렌더만 하는 테스트라 빈 라우터면 된다.
  useRouter: () => ({ back: vi.fn(), forward: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock('@/components/auth/pending-social-signup-gate', () => ({
  PendingSocialSignupGate: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1LeagueMatch: vi.fn(),
  useV1LeagueMatchStandings: vi.fn(),
  useV1LeagueMatchPlayerRecords: vi.fn(),
}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1ActivePopup: vi.fn(),
  // GlobalPopup in Providers also asks whether the privacy policy change notice is due.
  useV1AuthMe: vi.fn(() => ({ data: undefined })),
  useV1PrivacyNotice: vi.fn(() => ({ data: undefined })),
  // Providers 안의 ThemeProvider가 전역으로 호출한다(<Providers>로 렌더하는 모든 테스트가 이 두 훅을 mocking해야 한다).
  useV1Settings: vi.fn(() => ({ data: undefined, isError: false, refetch: vi.fn() })),
  useV1UpdateSettings: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  // 경로가 있으면 Providers 안의 알림 배지가 이 훅을 부른다.
  useV1NotificationUnreadSummary: vi.fn(() => ({ data: undefined })),
}));

const useV1ActivePopupMock = vi.mocked(useV1ActivePopup, { partial: true });
const useV1LeagueMatchMock = vi.mocked(useV1LeagueMatch, { partial: true });
const useV1LeagueMatchStandingsMock = vi.mocked(useV1LeagueMatchStandings, { partial: true });
const useV1LeagueMatchPlayerRecordsMock = vi.mocked(useV1LeagueMatchPlayerRecords, { partial: true });

function renderAwards(leagueId = 'league-1') {
  return render(
    <Providers>
      <LeagueAwardsPageClient leagueId={leagueId} />
    </Providers>,
  );
}

// 기본은 새 탭(들어온 화면 없음) — 들어온 화면이 필요한 시험만 enterFrom 으로 만든다.
beforeEach(() => {
  openColdTab(AWARDS_PATH);
});
afterEach(() => {
  __resetNavigationHistoryForTests();
});

describe('LeagueAwardsPageClient', () => {
  it('종료되지 않은 리그로 들어오면 빈 화면 대신 안내와 순위표로 돌아가는 링크를 보여준다', async () => {
    enterFrom('/home', AWARDS_PATH);
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    useV1LeagueMatchMock.mockReturnValue({
      data: {
        leagueId: 'league-1', title: '가을 리그', state: 'active',
        startsOn: '2026-09-01T00:00:00.000Z', endsOn: '2026-10-20T00:00:00.000Z',
        teamIds: ['t1'], fixtures: [],
      },
    } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({ data: undefined } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({ data: undefined } as never);

    const { container } = renderAwards();

    expect(await screen.findByText(/리그가 진행 중이에요/)).toBeInTheDocument();
    // 종료 전이므로 우승·순위 콘텐츠는 전혀 그려지지 않는다.
    expect(screen.queryByText('시상 결과')).not.toBeInTheDocument();
    // 들어온 화면(홈)이 리그 상세가 아니므로 꼬리 없이 리그 상세 기본 주소로 돌아간다.
    expect([...container.querySelectorAll('a')].some((a) => a.getAttribute('href') === '/tournaments/league-1')).toBe(true);
  });

  it('준비 중(draft) 리그도 종료 전과 같은 안내로 처리한다', async () => {
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    useV1LeagueMatchMock.mockReturnValue({
      data: {
        leagueId: 'league-1', title: '겨울 리그', state: 'draft',
        startsOn: '2026-12-01T00:00:00.000Z', endsOn: '2027-02-01T00:00:00.000Z',
        teamIds: [], fixtures: [],
      },
    } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({ data: undefined } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({ data: undefined } as never);

    renderAwards();

    expect(await screen.findByText(/리그가 아직 시작되지 않았어요/)).toBeInTheDocument();
  });

  it('종료된 리그는 공동 우승 팀 둘 다 보여주고 최종 순위에 트로피로 표시한다', async () => {
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    useV1LeagueMatchMock.mockReturnValue({
      data: {
        leagueId: 'league-1', title: '가을 리그', state: 'completed',
        startsOn: '2026-09-01T00:00:00.000Z', endsOn: '2026-10-20T00:00:00.000Z',
        teamIds: ['t1', 't2', 't3'], fixtures: [],
      },
    } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({
      data: {
        leagueId: 'league-1', tieBreakOrder: ['points'],
        standings: [
          { teamId: 't1', teamName: '성수 FC', teamLogoUrl: null, position: 1, played: 3, wins: 3, draws: 0, losses: 0, goalsFor: 9, goalsAgainst: 0, points: 9, promotionKind: 'promoted', promotionToTierLabel: '1부' },
          { teamId: 't2', teamName: '망원 FC', teamLogoUrl: null, position: 1, played: 3, wins: 3, draws: 0, losses: 0, goalsFor: 9, goalsAgainst: 0, points: 9, promotionKind: 'promoted', promotionToTierLabel: '1부' },
          { teamId: 't3', teamName: '연남 FC', teamLogoUrl: null, position: 3, played: 3, wins: 0, draws: 0, losses: 3, goalsFor: 0, goalsAgainst: 9, points: 0, promotionKind: 'relegated', promotionToTierLabel: '3부' },
        ],
        pendingFixtures: [],
        champions: [
          { teamId: 't1', teamName: '성수 FC', teamLogoUrl: null },
          { teamId: 't2', teamName: '망원 FC', teamLogoUrl: null },
        ],
        promotionDecided: true,
      },
    } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({
      data: {
        leagueId: 'league-1',
        goals: [
          { userId: 'u1', nickname: '김민준', goals: 5 },
          { userId: 'u2', nickname: '이서준', goals: 5 },
        ],
        assists: [{ userId: 'u3', nickname: '박도윤', assists: 4 }],
      },
    } as never);

    renderAwards();

    // 히어로 캡션 + 아바타 캡션 양쪽에 두 우승팀 이름이 모두 보인다(팀명이 두 자리에서
    // 반복되므로 getByText 단수 매처 대신 textContent로 존재 여부만 확인한다).
    expect(await screen.findByText(/공동 우승을 축하드려요/)).toBeInTheDocument();
    const heroSection = screen.getByText('시상 결과').closest('section');
    expect(heroSection).not.toBeNull();
    expect(heroSection?.textContent).toContain('성수 FC');
    expect(heroSection?.textContent).toContain('망원 FC');

    // 최종 순위에도 세 팀이 전부 나오고, 강등팀은 강등 뱃지를 단다.
    const standingsSection = screen.getByText('최종 순위').closest('section');
    expect(within(standingsSection as HTMLElement).getByText('연남 FC')).toBeInTheDocument();
    expect(within(standingsSection as HTMLElement).getByText('강등')).toBeInTheDocument();

    // 공동 득점왕도 둘 다 보인다.
    const scorerSection = screen.getByText('득점왕').closest('section');
    expect(within(scorerSection as HTMLElement).getByText(/김민준/)).toBeInTheDocument();
    expect(within(scorerSection as HTMLElement).getByText(/이서준/)).toBeInTheDocument();

    // 우승팀·최종 순위의 팀 링크는 출처 꼬리 없이 팀 상세 주소 그대로다.
    const teamHrefs = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => href.startsWith('/teams/'));
    expect(teamHrefs).toEqual(expect.arrayContaining(['/teams/t1', '/teams/t3']));
    expect(teamHrefs.every((href) => /^\/teams\/[^/?#]+$/.test(href))).toBe(true);
  });

  it('리그 조회가 실패하면 에러 상태와 재시도 버튼을 보여준다', async () => {
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    const refetch = vi.fn();
    useV1LeagueMatchMock.mockReturnValue({ data: undefined, isError: true, error: new Error('boom'), refetch } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({ data: undefined } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({ data: undefined } as never);

    renderAwards('bad-id');

    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    screen.getByRole('button', { name: '다시 시도하기' }).click();
    await waitFor(() => expect(refetch).toHaveBeenCalled());
  });

  it('들어온 화면이 리그 상세가 아니면(홈 등) 하단 "리그 상세로" 링크는 꼬리 없이 리그 상세 기본 주소로 간다', async () => {
    enterFrom('/home', AWARDS_PATH);
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    useV1LeagueMatchMock.mockReturnValue({
      data: {
        leagueId: 'league-1', title: '가을 리그', state: 'completed',
        startsOn: '2026-09-01T00:00:00.000Z', endsOn: '2026-10-20T00:00:00.000Z',
        teamIds: ['t1'], fixtures: [],
      },
    } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({
      data: { leagueId: 'league-1', tieBreakOrder: ['points'], standings: [], pendingFixtures: [], champions: [], promotionDecided: false },
    } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({ data: { leagueId: 'league-1', goals: [], assists: [] } } as never);

    renderAwards();

    expect(await screen.findByRole('link', { name: /리그 상세로/ })).toHaveAttribute('href', '/tournaments/league-1');
  });

  it.each([
    ['일정 필터와 hash', '/tournaments/league-1?schedule=upcoming#league-schedule', '/tournaments/league-1?schedule=upcoming#league-schedule'],
    ['옛 /league-matches 주소', '/league-matches/league-1?schedule=upcoming#league-schedule', '/tournaments/league-1?schedule=upcoming#league-schedule'],
  ])('같은 리그에서 들어온 화면의 %s 를 리그 상세 링크가 그대로 돌려준다', async (_label, origin, expected) => {
    enterFrom(origin, AWARDS_PATH);
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    useV1LeagueMatchMock.mockReturnValue({
      data: {
        leagueId: 'league-1', title: '가을 리그', state: 'completed',
        startsOn: '2026-09-01T00:00:00.000Z', endsOn: '2026-10-20T00:00:00.000Z',
        teamIds: ['t1'], fixtures: [],
      },
    } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({
      data: { leagueId: 'league-1', tieBreakOrder: ['points'], standings: [], pendingFixtures: [], champions: [], promotionDecided: false },
    } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({ data: { leagueId: 'league-1', goals: [], assists: [] } } as never);

    renderAwards();

    expect(await screen.findByRole('link', { name: /리그 상세로/ })).toHaveAttribute('href', expected);
  });

  it('종료 전 리그도 같은 리그 화면에서 들어왔으면 "리그 순위표 보러가기" CTA 가 그 화면(필터·hash 그대로)으로 돌아간다', async () => {
    enterFrom('/league-matches/league-1?schedule=upcoming#league-schedule', AWARDS_PATH);
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    useV1LeagueMatchMock.mockReturnValue({
      data: {
        leagueId: 'league-1', title: '가을 리그', state: 'active',
        startsOn: '2026-09-01T00:00:00.000Z', endsOn: '2026-10-20T00:00:00.000Z',
        teamIds: ['t1'], fixtures: [],
      },
    } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({ data: undefined } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({ data: undefined } as never);

    renderAwards();

    expect(await screen.findByRole('link', { name: '리그 순위표 보러가기' })).toHaveAttribute(
      'href',
      '/tournaments/league-1?schedule=upcoming#league-schedule',
    );
  });

  // 득점·도움이 비는 이유가 둘이라 제목도 갈라야 한다 — 가려진 기록을 "기록이 없어요"로 말하면 방금 입력한 기록이 사라진 것처럼 읽힌다.
  it.each([
    { hidden: true, title: '아직 공개할 수 있는 기록이 없어요', other: '아직 기록이 없어요' },
    { hidden: false, title: '아직 기록이 없어요', other: '아직 공개할 수 있는 기록이 없어요' },
  ])('득점왕·도움왕이 비면 hiddenByEligibility=$hidden 에 맞는 제목을 보여준다', async ({ hidden, title, other }) => {
    useV1ActivePopupMock.mockReturnValue({ data: undefined, isPending: false } as never);
    useV1LeagueMatchMock.mockReturnValue({
      data: {
        leagueId: 'league-1', title: '가을 리그', state: 'completed',
        startsOn: '2026-09-01T00:00:00.000Z', endsOn: '2026-10-20T00:00:00.000Z',
        teamIds: ['t1'], fixtures: [],
      },
    } as never);
    useV1LeagueMatchStandingsMock.mockReturnValue({
      data: { leagueId: 'league-1', tieBreakOrder: ['points'], standings: [], pendingFixtures: [], champions: [], promotionDecided: true },
    } as never);
    useV1LeagueMatchPlayerRecordsMock.mockReturnValue({
      data: { leagueId: 'league-1', goals: [], assists: [], hiddenByEligibility: hidden },
    } as never);

    renderAwards();

    expect(await screen.findAllByText(title)).toHaveLength(2);
    expect(screen.queryByText(other)).not.toBeInTheDocument();
  });
});
