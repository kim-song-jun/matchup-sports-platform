/**
 * 후기 시트에서 「후기 등록」이 게이트 403(활동 정보·휴대폰 인증 필요)에 막히면 전역 안내 창이 시트 위에 뜬다.
 * 같은 뜻의 「리뷰 작성 중 오류가 발생했어요」를 시트 안에 한 번 더 그리지 않고, 서버·네트워크 오류는 그대로 그린다.
 * 실제 훅과 MSW 서버로 요청·응답·화면을 끝까지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { ReviewFormModal } from './awards-page-client';

const GENERIC_ERROR = '리뷰 작성 중 오류가 발생했어요. 다시 시도해 주세요.';

let server: ReturnType<typeof setupServer>;
let attempts = 0;

function start(respond: () => Response) {
  attempts = 0;
  server = setupServer(
    http.post('*/api/v1/tournaments/tournament-1/reviews', () => {
      attempts += 1;
      return respond();
    }),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

function renderSheet() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ReviewFormModal tournamentId="tournament-1" onClose={vi.fn()} />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

function gateResponse(code: string, message: string, details: unknown) {
  return () =>
    HttpResponse.json(
      { status: 'error', statusCode: 403, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' },
      { status: 403 },
    );
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  const sheet = screen.getByRole('dialog', { name: '리뷰 작성' });
  await user.click(within(sheet).getByRole('radio', { name: '4점' }));
  await user.type(within(sheet).getByRole('textbox', { name: '후기 내용' }), '운영이 매끄러웠어요');
  const submit = within(sheet).getByRole('button', { name: '후기 등록' });
  await user.click(submit);
  return { sheet, submit };
}

describe('후기 시트 — 게이트 403 과 안내 창', () => {
  it.each([
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ])('$code 에 막히면 시트 위에 안내 창이 뜨고 시트 안에는 오류 문구가 없으며, 창을 닫으면 입력이 남은 채 다시 등록할 수 있다', async ({ code, message, details, modalTitle, dismiss }) => {
    const user = userEvent.setup();
    start(gateResponse(code, message, details));
    renderSheet();

    const { sheet, submit } = await fillAndSubmit(user);
    const gateDialog = await screen.findByRole('dialog', { name: modalTitle });
    await waitFor(() => expect(submit).toHaveTextContent('후기 등록'));

    // 안내 창은 시트와 같은 층(--z-top)이고 DOM 뒤에 붙어 시트 위에 보인다.
    const gateBackdrop = gateDialog.parentElement as HTMLElement;
    const sheetBackdrop = sheet.parentElement as HTMLElement;
    expect(gateBackdrop.style.zIndex).toBe('var(--z-top)');
    expect(sheetBackdrop.compareDocumentPosition(gateBackdrop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect(screen.queryByText(GENERIC_ERROR)).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();

    await user.click(within(gateDialog).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: modalTitle })).not.toBeInTheDocument());

    expect(screen.getByRole('dialog', { name: '리뷰 작성' })).toBeInTheDocument();
    expect(within(sheet).getByRole('radio', { name: '4점' })).toHaveAttribute('aria-checked', 'true');
    expect(within(sheet).getByRole('textbox', { name: '후기 내용' })).toHaveValue('운영이 매끄러웠어요');
    expect(submit).toBeEnabled();

    await user.click(submit);
    expect(await screen.findByRole('dialog', { name: modalTitle })).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it.each([
    {
      label: '500(서버 메시지 있음)',
      respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에 문제가 생겼어요.', timestamp: '2026-10-01T00:00:00.000Z' }, { status: 500 }),
    },
    { label: '네트워크 실패', respond: () => HttpResponse.error() },
  ])('$label 이면 안내 창 없이 시트 안에 오류 문구가 그대로 보인다', async ({ respond }) => {
    const user = userEvent.setup();
    start(respond);
    renderSheet();

    const { sheet, submit } = await fillAndSubmit(user);

    expect(await within(sheet).findByText(GENERIC_ERROR)).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
    expect(submit).toBeEnabled();
    expect(attempts).toBe(1);
  });
});
