/**
 * 리그 경기 상세의 「상대팀과 채팅」 — 실제 훅이 MSW 로 보내는 요청과 그 결과 화면을 본다.
 * 읽기 훅만 목이고, 채팅방 열기(쓰기)는 실제 훅·api-client 를 거쳐 전역 안내 창까지 닿는다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { usePublicLeagueFixtureRecord } from '@/components/public-game-records/use-public-game-records';
import { useMyMatchRosterTeam } from '@/components/game-roster/use-my-match-roster-team';
import { useV1LeagueMatch, useV1LeagueMatchStandings, useV1TeamMatch } from '@/hooks/use-v1-api';
import { V1ApiError } from '@/lib/api-client';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { openColdTab } from '@/test/back-origin';
import LeagueFixtureDetailClient from './league-fixture-detail-client';

vi.setConfig({ testTimeout: 20_000 });

const FIXTURE_PATH = '/league-matches/lg-1/fixtures/fx-1';
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
  usePathname: () => '/league-matches/lg-1/fixtures/fx-1',
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1LeagueMatch: vi.fn(),
  useV1LeagueMatchStandings: vi.fn(),
  useV1TeamMatch: vi.fn(),
  useV1PublicKakaoMapsKey: () => ({ data: { kakaoMapsJsKey: null }, isLoading: false }),
}));
vi.mock('@/components/public-game-records/use-public-game-records', () => ({ usePublicLeagueFixtureRecord: vi.fn() }));
vi.mock('@/components/game-roster/use-my-match-roster-team', () => ({ useMyMatchRosterTeam: vi.fn() }));
vi.mock('@/components/game-roster/match-team-roster-card', () => ({ MatchTeamRosterCard: () => <div data-testid="roster-card" /> }));

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];
const errorBody = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' }, { status: statusCode });

let server: ReturnType<typeof setupServer>;

function start(respond: () => Response) {
  server = setupServer(
    http.post('*/api/v1/chat/rooms/resolve', respond),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
  vi.mocked(useV1LeagueMatch, { partial: true }).mockReturnValue({
    data: {
      leagueId: 'lg-1', title: '가을 리그', state: 'active', startsOn: '2026-09-01T00:00:00.000Z', endsOn: '2026-10-20T00:00:00.000Z',
      teamIds: ['t1', 't2'], seriesSiblings: [], defaultPlace: null,
      fixtures: [{ teamMatchId: 'fx-1', title: '2주차', homeTeamId: 't1', awayTeamId: 't2', startAt: '2026-09-08T10:00:00.000Z', placeName: '검증장', status: 'matched', homeScore: null, awayScore: null }],
    },
    isError: false,
  } as never);
  vi.mocked(useV1LeagueMatchStandings, { partial: true }).mockReturnValue({
    data: {
      leagueId: 'lg-1', tieBreakOrder: ['points'], pendingFixtures: [],
      standings: [
        { teamId: 't1', teamName: '성수 FC', teamLogoUrl: null, position: 1, played: 1, wins: 1, draws: 0, losses: 0, goalsFor: 2, goalsAgainst: 1, points: 3 },
        { teamId: 't2', teamName: '왕십리 유나이티드', teamLogoUrl: null, position: 2, played: 1, wins: 0, draws: 0, losses: 1, goalsFor: 1, goalsAgainst: 2, points: 0 },
      ],
    },
  } as never);
  vi.mocked(useV1TeamMatch, { partial: true }).mockReturnValue({ data: { id: 'fx-1', viewer: { state: 'approved', manageableOpponentTeam: true } } } as never);
  vi.mocked(usePublicLeagueFixtureRecord, { partial: true }).mockReturnValue({
    data: undefined, isPending: false, isError: true, refetch: vi.fn(),
    error: new V1ApiError({ status: 'error', timestamp: '', statusCode: 404, code: 'LEAGUE_FIXTURE_NOT_FOUND', message: '경기 정보를 찾을 수 없어요.', details: null }),
  } as never);
  vi.mocked(useMyMatchRosterTeam).mockReturnValue({ status: 'none' });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <LeagueFixtureDetailClient leagueId="lg-1" fixtureId="fx-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  openColdTab(FIXTURE_PATH);
});
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
  push.mockClear();
  __resetNavigationHistoryForTests();
});

describe('리그 경기 상세 「상대팀과 채팅」', () => {
  it.each(GATES)('직접 누른 버튼이 $code 에 막히면 창만 뜨고, 버튼 아래에 같은 뜻의 오류 안내를 그리지 않는다', async (gate) => {
    const user = userEvent.setup();
    start(() => errorBody(403, gate.code, gate.message, gate.details));
    await user.click(screen.getByRole('button', { name: '상대팀과 채팅' }));
    await user.click(within(await screen.findByRole('dialog', { name: gate.modalTitle })).getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: '상대팀과 채팅' })).toBeEnabled());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it.each([
    { label: '서버 오류', respond: () => errorBody(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '채팅방을 열지 못했어요. 다시 시도해 주세요.' },
  ])('직접 누른 버튼이 $label 로 실패하면 창은 뜨지 않고 버튼 아래에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start(respond);
    await user.click(screen.getByRole('button', { name: '상대팀과 채팅' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });
});
