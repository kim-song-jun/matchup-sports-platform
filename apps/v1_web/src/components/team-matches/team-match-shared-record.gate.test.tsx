/**
 * 함께 쓰는 경기 기록에서 직접 누른 저장(종료 확인)이 활동 정보·휴대폰 인증 게이트에 막히면 전역 안내 창만 뜨고,
 * 화면 안 저장 오류 안내에는 같은 뜻을 겹쳐 그리지 않는다. 그 밖의 실패는 그대로 안내한다.
 * 기록 조회와 저장 훅은 실제로 두고 MSW 서버가 응답한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamMatchSharedRecord } from './team-match-shared-record';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/team-matches/tm-1/record',
}));

const NOW = '2026-11-01T00:00:00.000Z';

const liveRecord = {
  leagueId: null,
  tournamentId: null,
  teamMatchId: 'tm-1',
  title: '한강 vs 마포',
  startsAt: NOW,
  phase: 'live',
  version: 3,
  serverTime: NOW,
  canEdit: true,
  participant: true,
  operator: false,
  ownSideId: 'home',
  lineupReady: true,
  missingSides: [],
  sides: [
    { id: 'home', key: 'HOME', name: '한강', score: 0 },
    { id: 'away', key: 'AWAY', name: '마포', score: 0 },
  ],
  participants: [
    { id: 'h1', sideId: 'home', name: '김민수', jerseyNumber: 7, profileImageUrl: null },
    { id: 'a1', sideId: 'away', name: '박지훈', jerseyNumber: 10, profileImageUrl: null },
  ],
  subMatches: [],
  goals: [],
  confirmations: [],
  history: [],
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
  { label: '버전 충돌', respond: () => errorResponse(409, 'VERSION_CONFLICT', '다른 참가자가 기록을 바꿨어요.'), shown: '다른 참가자가 기록을 바꿨어요.' },
  { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
  { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '저장하지 못했어요.' },
];

let server: ReturnType<typeof setupServer>;

function start(save: () => Response) {
  server = setupServer(
    http.get('*/api/v1/team-matches/tm-1/record', () => HttpResponse.json({ status: 'success', data: liveRecord })),
    http.get('*/api/v1/team-matches/tm-1', () =>
      HttpResponse.json({ status: 'success', data: { id: 'tm-1', teamMatchId: 'tm-1', viewer: { state: 'none' } } }),
    ),
    http.post('*/api/v1/team-matches/tm-1/record', save),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

function renderPage() {
  // 저장 훅은 서버 오류·끊김을 두 번 다시 보내는데(재시도 횟수는 훅이 정한다), 기다리는 시간만 없앤다.
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retryDelay: 0 } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamMatchSharedRecord teamMatchId="tm-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

async function pressEndConfirm(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '우리 팀 종료 확인' }));
  await user.click(await screen.findByRole('button', { name: '이 기록으로 종료 확인' }));
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

describe('함께 쓰는 경기 기록 — 종료 확인 저장', () => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면에는 저장 오류 안내 없이 다시 확인할 수 있다', async ({ code, message, details, dismiss }) => {
    const user = userEvent.setup();
    start(() => errorResponse(403, code, message, details));
    renderPage();
    await pressEndConfirm(user);
    await user.click(await screen.findByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이 기록으로 종료 확인' })).toBeEnabled();
  });

  it.each(FAILURES)('$label 로 실패하면 창은 뜨지 않고 화면 안에 저장 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start(respond);
    renderPage();
    await pressEndConfirm(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
