/**
 * 경기 결과 제출·승인·정정 요청을 직접 눌렀다가 활동 정보·휴대폰 인증 게이트에 막히면 전역 안내 창만 뜨고,
 * 화면 안 오류 배너에는 같은 뜻을 겹쳐 그리지 않는다. 그 밖의 실패는 그대로 안내한다.
 * 결과 제출·승인 훅은 실제로 두고(MSW 로 응답), 경기·명단 조회만 대신한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import type { V1GameResultRevision } from '@/types/api';
import { TeamMatchResultApprovalPageClient, TeamMatchResultPageClient } from './team-match-result-client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/team-matches/tm-1/result',
}));

const scenario = vi.hoisted(() => ({
  teamMatch: undefined as Record<string, unknown> | undefined,
  revisions: [] as unknown[],
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1TeamMatch: () => ({ data: scenario.teamMatch, isError: false, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useV1Game: () => ({ data: game, isError: false, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useV1GameResultRevisions: () => ({ data: scenario.revisions, isError: false, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useV1TeamMatchLineup: () => ({ data: lineup, isError: false, isLoading: false, isFetching: false, refetch: vi.fn() }),
  useV1GameLineups: () => ({ data: [], isError: false, isLoading: false, isFetching: false, refetch: vi.fn() }),
}));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  useV1NotificationUnreadSummary: () => ({ data: undefined, isPending: false }),
}));

const NOW = '2026-11-01T00:00:00.000Z';

const game = {
  id: 'game-1',
  sourceType: 'TEAM_MATCH',
  state: 'ENDED',
  version: 3,
  lastSequence: 0,
  competitionConfigVersionId: 'config-1',
  currentOfficialRevisionId: null,
  sides: [
    { id: 'side-home', gameId: 'game-1', sideKey: 'HOME', teamId: 'team-host', displayNameSnapshot: '호스트팀' },
    { id: 'side-away', gameId: 'game-1', sideKey: 'AWAY', teamId: 'team-away', displayNameSnapshot: '상대팀' },
  ],
  periods: [],
  lineups: [],
  actorRole: 'team_owner',
};

const lineup = {
  teamMatchId: 'tm-1',
  gameId: 'game-1',
  sideId: 'side-home',
  role: 'team_owner',
  lineupId: 'lineup-1',
  revision: 1,
  state: 'SUBMITTED',
  version: 1,
  publicLineupAt: null,
  starters: [{ id: 'p-1', displayName: '김민준', jerseyNumber: 7, position: null, goalkeeper: false }],
  bench: [],
};

function teamMatch(viewer: Record<string, unknown>) {
  return {
    id: 'tm-1',
    teamMatchId: 'tm-1',
    gameId: 'game-1',
    title: '풋살 팀매치',
    sportName: '풋살',
    placeName: '잠실 풋살장',
    startsAt: '2026-08-01T10:00:00.000Z',
    status: 'matched',
    displayState: 'matched',
    hostTeam: { teamId: 'team-host', name: '호스트팀' },
    approvedOpponentTeam: { teamId: 'team-away', name: '상대팀', applicationId: 'app-1' },
    viewer,
  };
}

function revision(state: V1GameResultRevision['state']): V1GameResultRevision {
  return {
    id: 'rev-1',
    gameId: 'game-1',
    revision: 1,
    state,
    score: { regulation: { home: 2, away: 1 }, penalty: null, goals: [], incomplete: false },
    eventsHash: 'hash',
    missingScorer: false,
    mvpParticipantId: null,
    reason: null,
    outcomeReason: 'NORMAL',
    outcomeNote: null,
    createdByActorType: 'USER',
    createdByUserId: 'user-host',
    createdByName: null,
    officializedByName: null,
    createdBySystemActor: null,
    supersedesId: null,
    submittedAt: NOW,
    officialAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    resultParticipants: [],
  };
}

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, dismiss: '나중에' },
];

function errorResponse(status: number, code: string, message: string, details: unknown = null) {
  return HttpResponse.json({ status: 'error', statusCode: status, code, message, details, timestamp: NOW }, { status });
}

const FAILURES = [
  { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
  { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '처리하지 못했어요. 잠시 후 다시 시도해 주세요.' },
];

let server: ReturnType<typeof setupServer>;

function start(handlers: Parameters<typeof server.use>) {
  server = setupServer(...handlers, http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  server.listen({ onUnhandledRequest: 'error' });
}

function renderPage(ui: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      {ui}
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  scenario.teamMatch = teamMatch({ state: 'host_team', manageableHostTeam: true });
  scenario.revisions = [];
});
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

const CREATE = '*/api/v1/games/game-1/result-revisions';
const SUBMIT = '*/api/v1/games/game-1/result-revisions/rev-1/submit';
const DECISION = '*/api/v1/games/game-1/result-revisions/rev-1/decision';

describe('호스트 결과 제출', () => {
  async function pressSubmitFromReview(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: '결과 작성 완료' }));
    await user.click(await screen.findByRole('button', { name: '제출하기' }));
  }

  it.each(GATES)('제출이 $code 에 막히면 창만 뜨고, 창을 닫은 화면에는 오류 배너 없이 검토 단계에서 다시 제출할 수 있다', async ({ code, message, details, dismiss }) => {
    const user = userEvent.setup();
    start([http.post(CREATE, () => errorResponse(403, code, message, details))]);
    renderPage(<TeamMatchResultPageClient teamMatchId="tm-1" />);
    await pressSubmitFromReview(user);
    await user.click(await screen.findByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('작성한 결과를 확인해 주세요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '제출하기' })).toBeEnabled();
  });

  it.each(FAILURES)('제출이 $label 로 실패하면 창은 뜨지 않고 화면 안에 오류 배너를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start([http.post(CREATE, respond)]);
    renderPage(<TeamMatchResultPageClient teamMatchId="tm-1" />);
    await pressSubmitFromReview(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  describe('서버에 초안이 이미 있을 때의 다시 제출', () => {
    beforeEach(() => {
      scenario.revisions = [revision('DRAFT')];
    });

    it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면에는 오류 배너 없이 제출 버튼이 남는다', async ({ code, message, details, dismiss }) => {
      const user = userEvent.setup();
      start([http.post(SUBMIT, () => errorResponse(403, code, message, details))]);
      renderPage(<TeamMatchResultPageClient teamMatchId="tm-1" />);
      await user.click(await screen.findByRole('button', { name: '결과 제출하기' }));
      await user.click(await screen.findByRole('button', { name: dismiss }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '결과 제출하기' })).toBeEnabled();
    });

    it('서버 오류로 실패하면 창은 뜨지 않고 화면 안에 오류 배너를 보여 준다', async () => {
      const user = userEvent.setup();
      start([http.post(SUBMIT, FAILURES[0].respond)]);
      renderPage(<TeamMatchResultPageClient teamMatchId="tm-1" />);
      await user.click(await screen.findByRole('button', { name: '결과 제출하기' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});

describe('상대팀 결과 승인·정정 요청', () => {
  beforeEach(() => {
    scenario.teamMatch = teamMatch({ state: 'approved', manageableHostTeam: false, manageableOpponentTeam: true });
    scenario.revisions = [revision('SUBMITTED')];
  });

  const ACTIONS = [
    {
      action: '승인',
      press: async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(await screen.findByRole('button', { name: '승인하기' }));
        await user.click(await screen.findByRole('button', { name: '승인 확정' }));
      },
      stays: '승인 확정',
    },
    {
      action: '정정 요청',
      press: async (user: ReturnType<typeof userEvent.setup>) => {
        await user.click(await screen.findByRole('button', { name: '정정 요청' }));
        await user.type(await screen.findByRole('textbox', { name: '정정 요청 사유' }), '점수가 달라요');
        await user.click(screen.getByRole('button', { name: '정정 요청 보내기' }));
      },
      stays: '정정 요청 보내기',
    },
  ];

  it.each(GATES.flatMap((gate) => ACTIONS.map((action) => ({ ...gate, ...action }))))(
    '$action 이 $code 에 막히면 창만 뜨고, 창을 닫은 화면에는 오류 배너 없이 버튼이 남는다',
    async ({ code, message, details, dismiss, press, stays }) => {
      const user = userEvent.setup();
      start([http.post(DECISION, () => errorResponse(403, code, message, details))]);
      renderPage(<TeamMatchResultApprovalPageClient teamMatchId="tm-1" />);
      await press(user);
      await user.click(await screen.findByRole('button', { name: dismiss }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(within(document.body).getByRole('button', { name: stays })).toBeEnabled();
    },
  );

  it.each(FAILURES.flatMap((failure) => ACTIONS.map((action) => ({ ...failure, ...action }))))(
    '$action 이 $label 로 실패하면 창은 뜨지 않고 화면 안에 오류 배너를 보여 준다',
    async ({ respond, shown, press }) => {
      const user = userEvent.setup();
      start([http.post(DECISION, respond)]);
      renderPage(<TeamMatchResultApprovalPageClient teamMatchId="tm-1" />);
      await press(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(shown);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    },
  );
});
