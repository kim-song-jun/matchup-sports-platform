/**
 * 옛 컨택 주소가 방을 찾는 요청이 휴대폰 인증·활동 정보 게이트에 막히면 전역 안내 창이 뜨고,
 * 창을 닫은 화면은 「권한이 없거나 삭제된 컨택」 같은 틀린 원인 없이 다시 시도·목록 길만 남긴다.
 * 서버·네트워크 실패는 화면 안에 그대로 보인다. 실제 훅이 MSW 서버에 보내는 요청의 응답으로 확인한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamContactRedirectClient } from './team-contact-redirect-client';

vi.setConfig({ testTimeout: 30_000 });

const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/my/team-contacts/contact-1',
  useSearchParams: () => new URLSearchParams(),
}));

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
] as const;

const RESOLVE = '*/api/v1/chat/rooms/resolve';
const WRONG_CAUSE = '권한이 없거나 삭제된 컨택일 수 있어요';

const server = setupServer(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
afterAll(() => server.close());

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamContactRedirectClient contactId="contact-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

describe('컨택 바로가기의 게이트 안내', () => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면은 틀린 원인 없이 다시 시도와 목록 링크를 보여 준다', async (gate) => {
    const user = userEvent.setup();
    server.use(
      http.post(RESOLVE, () =>
        HttpResponse.json(
          { status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 403 },
        ),
      ),
    );
    renderPage();

    expect(await screen.findByText(gate.modalTitle)).toBeInTheDocument();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(WRONG_CAUSE))).not.toBeInTheDocument();
    expect(screen.getByText('컨택 대화방을 열지 못했어요')).toBeInTheDocument();
    expect(screen.getByText('다시 시도하거나 채팅 목록에서 확인해 주세요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeEnabled();
    expect(screen.getByRole('link', { name: '채팅 목록으로' })).toHaveAttribute('href', '/chat?category=team_contact');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: '서버 오류',
      respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' }, { status: 500 }),
      shown: '서버에서 문제가 생겼어요.',
    },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: `컨택 대화방을 열지 못했어요. ${WRONG_CAUSE}.` },
  ])('$label 로 실패하면 창 없이 화면 안에 그 오류를 보여 준다', async ({ respond, shown }) => {
    server.use(http.post(RESOLVE, respond));
    renderPage();

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeEnabled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
