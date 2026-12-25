import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { MatchParticipationActions } from './match-participation-actions';

const WITHDRAW = '*/api/v1/match-applications/app-1/withdraw';

const server = setupServer(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});

function renderActions() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MatchParticipationActions matchId="m1" applicationId="app-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

async function confirmWithdraw(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: '참가 취소' }));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '참가 취소' }));
}

describe('참가 취소 — 휴대폰 인증·활동 정보 게이트', () => {
  it.each([
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요' },
  ])('$code 에 막히면 안내 창만 뜨고 카드 안에는 같은 오류를 겹쳐 그리지 않는다', async ({ code, message, details, modalTitle }) => {
    const user = userEvent.setup();
    server.use(http.post(WITHDRAW, () => HttpResponse.json({ status: 'error', statusCode: 403, code, message, details }, { status: 403 })));
    renderActions();
    await confirmWithdraw(user);

    expect(await screen.findByText(modalTitle)).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByText('처리하지 못했어요. 다시 시도해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('서버 500 은 안내 창 없이 서버 문구를 카드 안에 그린다', async () => {
    const user = userEvent.setup();
    server.use(http.post(WITHDRAW, () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.' }, { status: 500 })));
    renderActions();
    await confirmWithdraw(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('네트워크 실패는 안내 창 없이 일반 실패 문구를 카드 안에 그린다', async () => {
    const user = userEvent.setup();
    server.use(http.post(WITHDRAW, () => HttpResponse.error()));
    renderActions();
    await confirmWithdraw(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('처리하지 못했어요. 다시 시도해 주세요.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('앞선 실패 문구가 떠 있어도 다시 누른 참가 취소가 게이트에 막히면 그 문구를 치운다', async () => {
    const user = userEvent.setup();
    let attempts = 0;
    server.use(http.post(WITHDRAW, () => {
      attempts += 1;
      return attempts === 1
        ? HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.' }, { status: 500 })
        : HttpResponse.json({ status: 'error', statusCode: 403, code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] } }, { status: 403 });
    }));
    renderActions();
    await confirmWithdraw(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await confirmWithdraw(user);

    expect(await screen.findByText('1가지가 더 필요해요')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(attempts).toBe(2);
  });
});
