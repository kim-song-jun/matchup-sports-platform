/**
 * 상대 팀 참석명단을 기다리는 화면에서 직접 누른 「상대 팀장에게 채팅 보내기」가 활동 정보·휴대폰 인증 게이트에 막히면
 * 전역 안내 창만 뜨고, 화면 안에는 같은 뜻의 오류 문구를 겹쳐 그리지 않는다. 그 밖의 실패는 그대로 안내한다.
 * 기록·경기 조회와 채팅방 요청 모두 실제 훅이 MSW 서버에 보낸다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamMatchResultEntry } from './team-match-result-entry';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/team-matches/tm-1/result',
}));

const NOW = '2026-11-01T00:00:00.000Z';

const waitingRecord = {
  leagueId: null,
  tournamentId: null,
  teamMatchId: 'tm-1',
  title: '경기',
  startsAt: null,
  phase: 'live',
  version: 0,
  serverTime: NOW,
  canEdit: false,
  participant: true,
  operator: false,
  ownSideId: 'side-home',
  lineupReady: false,
  missingSides: [{ sideId: 'side-away', sideKey: 'AWAY', teamName: '합정 유나이티드' }],
  sides: [
    { id: 'side-home', key: 'HOME', name: '마포 FC', score: null },
    { id: 'side-away', key: 'AWAY', name: '합정 유나이티드', score: null },
  ],
  subMatches: [],
  participants: [],
  goals: [],
  history: [],
  confirmations: [],
  officialAt: null,
  officialCorrected: false,
};

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, dismiss: '나중에' },
];

function errorResponse(status: number, code: string, message: string, details: unknown = null) {
  return HttpResponse.json({ status: 'error', statusCode: status, code, message, details, timestamp: NOW }, { status });
}

const FAILURES = [
  { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
  { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '채팅방을 열지 못했어요. 다시 시도해 주세요.' },
];

let server: ReturnType<typeof setupServer>;

function start(chat: () => Response) {
  server = setupServer(
    http.get('*/api/v1/team-matches/tm-1/record', () => HttpResponse.json({ status: 'success', data: waitingRecord })),
    http.get('*/api/v1/team-matches/tm-1', () =>
      HttpResponse.json({ status: 'success', data: { id: 'tm-1', teamMatchId: 'tm-1', viewer: { state: 'host_team', manageableHostTeam: true } } }),
    ),
    http.post('*/api/v1/chat/rooms/resolve', chat),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamMatchResultEntry teamMatchId="tm-1" />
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

describe('상대 팀 참석명단을 기다릴 때 — 채팅 보내기', () => {
  const CHAT = '상대 팀장에게 채팅 보내기';

  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면에는 오류 문구 없이 버튼이 다시 눌린다', async ({ code, message, details, dismiss }) => {
    const user = userEvent.setup();
    start(() => errorResponse(403, code, message, details));
    renderPage();
    await user.click(await screen.findByRole('button', { name: CHAT }));
    await user.click(await screen.findByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: CHAT })).toBeEnabled();
  });

  it.each(FAILURES)('$label 로 실패하면 창은 뜨지 않고 화면 안에 오류 문구를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start(respond);
    renderPage();
    await user.click(await screen.findByRole('button', { name: CHAT }));

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
