/**
 * 팀 내 경기 상세 — 결과 저장·경기 지우기가 휴대폰 인증/활동 정보 게이트(403)에 막히면 안내 창만 뜨고, 같은 뜻의 오류 배너는 겹쳐 그리지 않는다.
 * 실제 훅이 MSW 서버에 보내는 요청과 그 결과 화면을 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, type RequestHandler } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamInternalMatchDetailPageClient } from './team-internal-match-detail';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/teams/t1/internal-matches/m1',
}));

const MATCH = '*/api/v1/teams/t1/internal-matches/m1';
const TIMESTAMP = '2026-11-20T00:00:00.000Z';
const detail = {
  id: 'm1', teamId: 't1', playedAt: '2026-11-20T01:00:00.000Z', resultRecorded: false, canManage: true,
  sides: [
    { sideNumber: 1, name: '1팀', score: null, players: [{ userId: 'a', name: '가', isMe: true }, { userId: 'b', name: '나' }] },
    { sideNumber: 2, name: '2팀', score: null, players: [{ userId: 'c', name: '다' }] },
  ],
  goals: [],
};

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

const gateResponse = ({ code, message, details }: (typeof GATES)[number]) =>
  HttpResponse.json({ status: 'error', statusCode: 403, code, message, details, timestamp: TIMESTAMP }, { status: 403 });
const serverError = () =>
  HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: TIMESTAMP }, { status: 500 });

let server: ReturnType<typeof setupServer>;

function start(overrides: RequestHandler[]) {
  server = setupServer(
    http.get(MATCH, () => HttpResponse.json({ status: 'success', data: detail })),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
    ...overrides,
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TeamInternalMatchDetailPageClient teamId="t1" matchId="m1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

async function openEditorAndSave(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '결과 기록하기' }));
  await user.click(screen.getByRole('button', { name: '저장' }));
}

async function confirmDelete(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '경기 지우기' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '지우기' }));
}

describe('팀 내 경기 상세 — 게이트 403', () => {
  it.each(GATES)('결과 저장이 $code 에 막히면 안내 창만 뜨고 오류 배너는 없으며, 입력 창은 그대로 남는다', async (gate) => {
    const user = userEvent.setup();
    start([http.put(`${MATCH}/result`, () => gateResponse(gate))]);
    renderPage();
    await openEditorAndSave(user);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(gate.modalTitle)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();
  });

  it.each(GATES)('경기 지우기가 $code 에 막히면 안내 창만 뜨고 오류 배너는 없으며, 지우기 버튼은 다시 누를 수 있다', async (gate) => {
    const user = userEvent.setup();
    start([http.delete(MATCH, () => gateResponse(gate))]);
    renderPage();
    await confirmDelete(user);

    expect(await screen.findByText(gate.modalTitle)).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '경기 지우기' })).toBeEnabled();
  });
});

describe('팀 내 경기 상세 — 게이트가 아닌 실패는 그대로 알린다', () => {
  it('결과 저장이 서버 오류면 서버가 준 문장을, 네트워크로 실패하면 「저장하지 못했어요」를 배너로 보여 준다', async () => {
    const user = userEvent.setup();
    let saves = 0;
    start([
      http.put(`${MATCH}/result`, () => {
        saves += 1;
        return saves === 1 ? serverError() : HttpResponse.error();
      }),
    ]);
    renderPage();
    await openEditorAndSave(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('저장하지 못했어요.'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('경기 지우기가 서버 오류면 서버가 준 문장을, 네트워크로 실패하면 「지우지 못했어요」를 배너로 보여 준다', async () => {
    const user = userEvent.setup();
    let deletes = 0;
    start([
      http.delete(MATCH, () => {
        deletes += 1;
        return deletes === 1 ? serverError() : HttpResponse.error();
      }),
    ]);
    renderPage();
    await confirmDelete(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');

    await confirmDelete(user);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('지우지 못했어요.'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
