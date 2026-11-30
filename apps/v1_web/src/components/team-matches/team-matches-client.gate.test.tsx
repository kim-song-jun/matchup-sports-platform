/**
 * 팀 매치 상세에서 직접 누른 쓰기(채팅 열기·신청 승인·거절)가 활동 정보·휴대폰 인증 게이트에 막히면
 * 전역 안내 창만 뜨고 화면 안에는 같은 뜻의 오류 안내를 겹쳐 그리지 않는다. 그 밖의 실패는 그대로 안내한다.
 * 실제 훅과 화면을 MSW 서버 위에서 돌린다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamMatchDetailPageClient } from './team-matches-client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/team-matches/tm-1',
}));

// 상세 화면은 모바일·데스크톱 두 벌을 그려서 기본 제한(5초·1초)으로는 흔들린다.
vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 10_000 });

const NOW = '2026-11-01T00:00:00.000Z';
const FUTURE = '2026-12-24T10:00:00.000Z';

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

function errorResponse(status: number, code: string, message: string, details: unknown = null) {
  return HttpResponse.json({ status: 'error', statusCode: status, code, message, details, timestamp: NOW }, { status });
}

const FAILURES = [
  { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
  { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: null },
];

function hostMatch(overrides: Record<string, unknown>) {
  return {
    id: 'tm-1',
    teamMatchId: 'tm-1',
    title: '일요 풋살 팀매치',
    sportName: '풋살',
    sport: { sportId: 'sport-futsal', name: '풋살' },
    placeName: '서울 풋살장',
    startsAt: FUTURE,
    status: 'recruiting',
    viewerState: 'host_team',
    viewer: { state: 'host_team', manageableHostTeam: true, manageableOpponentTeam: false, participantMember: true, canChat: true, eligibleTeams: [] },
    hostTeam: { teamId: 'team-host', name: '호스트 팀' },
    ...overrides,
  };
}

const application = {
  applicationId: 'app-1',
  status: 'requested',
  message: null,
  createdAt: NOW,
  reviewedAt: null,
  applicantTeam: { teamId: 'team-away', name: '어웨이 팀', logoUrl: null, sportName: '풋살', levelLabel: '중급', trustState: 'verified', ratingScore: 4.5, ratingCount: 3, wins: 2, score: null, matchCount: 4 },
  appliedBy: { userId: 'user-away', displayName: '김팀장', profileImageUrl: null },
  canApprove: true,
  canReject: true,
};

let server: ReturnType<typeof setupServer>;

function start(match: Record<string, unknown>, handlers: Parameters<typeof server.use>) {
  server = setupServer(
    ...handlers,
    http.post('*/api/v1/chat/rooms/resolve', () => HttpResponse.json({ status: 'success', data: { roomId: 'room-1', route: null, created: false } })),
    http.get('*/api/v1/team-matches/tm-1', () => HttpResponse.json({ status: 'success', data: match })),
    http.get('*/api/v1/team-matches/tm-1/applications', () =>
      HttpResponse.json({ status: 'success', data: { teamMatchId: 'tm-1', items: [application], pageInfo: { nextCursor: null, hasNext: false } } }),
    ),
    http.get('*/api/v1/me/teams', () => HttpResponse.json({ status: 'success', data: [] })),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamMatchDetailPageClient teamMatchId="tm-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

describe('팀 매치 상세 — 채팅 열기', () => {
  const matched = hostMatch({
    status: 'matched',
    viewerState: 'host_team',
    approvedOpponentTeam: { teamId: 'team-away', name: '어웨이 팀', applicationId: 'app-1' },
  });

  // 진입하면 조용히 한 번 열어 두는 요청이 먼저 가고(automatic), 그다음이 사용자가 누른 요청이다.
  function chatHandler(manual: () => Response) {
    let calls = 0;
    return http.post('*/api/v1/chat/rooms/resolve', () => {
      calls += 1;
      return calls === 1 ? HttpResponse.json({ status: 'success', data: { roomId: 'room-1', route: null, created: false } }) : manual();
    });
  }

  async function pressChat(user: ReturnType<typeof userEvent.setup>) {
    // 진입 때의 조용한 요청이 끝난 뒤에 눌러야 두 번째 요청이 사용자 요청이 된다.
    const [button] = await screen.findAllByRole('button', { name: '채팅' });
    await waitFor(() => expect(button).toBeEnabled());
    await user.click(button);
  }

  it.each(GATES)('채팅 열기가 $code 에 막히면 창만 뜨고, 창을 닫은 화면에는 오류 안내가 없다', async ({ code, message, details, modalTitle, dismiss }) => {
    const user = userEvent.setup();
    start(matched, [chatHandler(() => errorResponse(403, code, message, details))]);
    renderPage();
    await pressChat(user);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryAllByText(modalTitle)).toEqual([]);
    expect(screen.queryAllByText(message)).toEqual([]);
    expect(screen.queryAllByRole('alert')).toEqual([]);
    for (const button of screen.getAllByRole('button', { name: '채팅' })) expect(button).toBeEnabled();
  });

  it.each(FAILURES)('채팅 열기가 $label 로 실패하면 창은 뜨지 않고 화면 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start(matched, [chatHandler(respond)]);
    renderPage();
    await pressChat(user);

    const [alert] = await screen.findAllByRole('alert');
    expect(alert).toHaveTextContent(shown ?? '채팅방을 열지 못했어요. 다시 시도해 주세요.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('팀 매치 상세 — 신청 승인·거절', () => {
  const recruiting = hostMatch({});

  it.each(GATES.flatMap((gate) => [
    { ...gate, action: '승인', name: '어웨이 팀 신청 승인', confirm: '승인하기', path: 'approve' },
    { ...gate, action: '거절', name: '어웨이 팀 신청 거절', confirm: '거절하기', path: 'reject' },
  ]))('신청 $action 이 $code 에 막히면 창만 뜨고, 창을 닫은 카드에는 오류 안내 없이 버튼이 남는다', async ({ code, message, details, dismiss, name, confirm, path }) => {
    const user = userEvent.setup();
    start(recruiting, [http.post(`*/api/v1/team-match-applications/app-1/${path}`, () => errorResponse(403, code, message, details))]);
    renderPage();
    await user.click((await screen.findAllByRole('button', { name }))[0]);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: confirm }));
    await user.click(await screen.findByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryAllByText(message)).toEqual([]);
    expect(screen.queryAllByRole('alert')).toEqual([]);
    for (const button of screen.getAllByRole('button', { name })) expect(button).toBeEnabled();
  });

  it.each(FAILURES.flatMap((failure) => [
    { ...failure, name: '어웨이 팀 신청 승인', confirm: '승인하기', path: 'approve', fallback: '승인 처리에 실패했어요. 다시 시도해 주세요.' },
    { ...failure, name: '어웨이 팀 신청 거절', confirm: '거절하기', path: 'reject', fallback: '거절 처리에 실패했어요. 다시 시도해 주세요.' },
  ]))('$path 가 $label 로 실패하면 창은 뜨지 않고 카드 안에 오류 안내를 보여 준다', async ({ respond, shown, name, confirm, path, fallback }) => {
    const user = userEvent.setup();
    start(recruiting, [http.post(`*/api/v1/team-match-applications/app-1/${path}`, respond)]);
    renderPage();
    await user.click((await screen.findAllByRole('button', { name }))[0]);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: confirm }));

    const [alert] = await screen.findAllByRole('alert');
    expect(alert).toHaveTextContent(shown ?? fallback);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
