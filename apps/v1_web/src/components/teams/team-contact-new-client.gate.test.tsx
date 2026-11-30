/**
 * 컨택 보내기 — 실제 훅이 MSW 서버에 보내는 요청이 활동 정보·휴대폰 인증 게이트에 막힐 때,
 * 전역 안내 창만 뜨고 화면 안에는 같은 뜻의 오류 줄이 겹치지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamContactNewPageClient } from './team-contact-new-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-target/contact/new',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = '2026-10-01T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });

let server: ReturnType<typeof setupServer>;

function start(contactResponse: Parameters<typeof http.post>[1]) {
  server = setupServer(
    http.get('*/api/v1/teams/team-target', () => ok({ teamId: 'team-target', name: '상대팀' })),
    http.get('*/api/v1/me/teams', () => ok([{ teamId: 'team-mine', name: '우리 팀', role: 'owner' }])),
    http.post('*/api/v1/teams/team-target/contacts', contactResponse),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

async function sendContact() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TeamContactNewPageClient teamId="team-target" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('상대팀에 컨택 보내기')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByLabelText('메시지')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('메시지'), { target: { value: '경기해요' } });
  await waitFor(() => expect(screen.getByRole('button', { name: '컨택 보내기' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: '컨택 보내기' }));
}

describe('컨택 보내기 — 요청이 막힐 때', () => {
  it.each([
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ])('$code 에 막히면 창만 뜨고, 창을 닫은 폼은 오류 줄 없이 보내기 버튼을 다시 보여 준다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(() => failure(403, code, message, details));
    await sendContact();

    expect(await screen.findByText(modalTitle)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '컨택 보내기' })).toBeEnabled();
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '컨택을 보내지 못했어요. 잠시 후 다시 시도해 주세요.' },
  ])('$label 로 실패하면 창은 뜨지 않고 폼 안에 오류 줄을 보여 준다', async ({ respond, shown }) => {
    start(respond);
    await sendContact();

    expect(await screen.findByRole('status')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
