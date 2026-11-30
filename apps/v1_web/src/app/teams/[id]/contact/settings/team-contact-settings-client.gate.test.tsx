/**
 * 컨택 수신 설정 — 실제 훅이 MSW 서버에 보내는 쓰기(수신 설정 바꾸기·차단 해제)가 활동 정보·휴대폰 인증
 * 게이트에 막힐 때, 전역 안내 창만 뜨고 화면 안에는 같은 뜻의 오류 줄이 겹치지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamContactSettingsPageClient } from './team-contact-settings-client';

vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/team-1/contact/settings',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const NOW = '2026-10-01T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

const WRITES = [
  { target: '수신 설정 바꾸기', method: 'patch' as const, path: '*/api/v1/teams/team-1/contact-policy', act: () => fireEvent.click(screen.getByRole('radio', { name: /받지 않기/ })), fallback: '수신 설정을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.' },
  { target: '차단 해제', method: 'delete' as const, path: '*/api/v1/teams/team-1/contact-blocks/team-blocked', act: () => fireEvent.click(screen.getByRole('button', { name: '차단 해제' })), fallback: '차단을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.' },
];

let server: ReturnType<typeof setupServer>;

function start(write: (typeof WRITES)[number], respond: Parameters<typeof http.post>[1]) {
  server = setupServer(
    http.get('*/api/v1/teams/team-1', () => ok({ teamId: 'team-1', name: '우리 팀', contactPolicy: 'open' })),
    http.get('*/api/v1/teams/team-1/contact-blocks', () =>
      ok({
        items: [{ id: 'block-1', blockedTeamId: 'team-blocked', blockedTeam: { id: 'team-blocked', name: '차단한 팀' }, reason: null, createdAt: NOW }],
      }),
    ),
    http[write.method](write.path, respond),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

async function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TeamContactSettingsPageClient teamId="team-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  expect(await screen.findByText('차단한 팀', { selector: 'span' })).toBeInTheDocument();
}

describe('컨택 수신 설정 — 쓰기가 막힐 때', () => {
  describe.each(WRITES)('$target', (write) => {
    it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면은 오류 줄 없이 그대로 남는다', async ({ code, message, details, modalTitle, dismiss }) => {
      start(write, () => failure(403, code, message, details));
      await renderPage();

      write.act();
      expect(await screen.findByText(modalTitle)).toBeInTheDocument();
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: dismiss }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: '차단 해제' })).toBeEnabled());
      expect(screen.getByRole('radio', { name: /받지 않기/ })).toBeEnabled();
    });

    it.each([
      { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
      { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: write.fallback },
    ])('$label 로 실패하면 창은 뜨지 않고 화면 안에 오류 줄을 보여 준다', async ({ respond, shown }) => {
      start(write, respond);
      await renderPage();

      write.act();

      expect(await screen.findByRole('alert')).toHaveTextContent(shown);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
