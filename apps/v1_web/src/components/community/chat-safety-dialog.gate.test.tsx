/**
 * 채팅 신고·차단·차단 해제가 휴대폰 인증·활동 정보 게이트에 막히면 전역 안내 창만 뜨고,
 * 대화상자 안에는 같은 뜻의 오류 안내를 겹쳐 그리지 않는다. 서버·네트워크 실패는 그대로 보인다.
 * 실제 훅이 MSW 서버에 보내는 요청의 응답으로 확인한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { ChatSafetyDialog } from './chat-safety-dialog';

vi.setConfig({ testTimeout: 30_000 });

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
] as const;

const gated = (gate: (typeof GATES)[number]) => () =>
  HttpResponse.json(
    { status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp: '2026-10-01T00:00:00.000Z' },
    { status: 403 },
  );
const serverError = () =>
  HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' }, { status: 500 });

const REPORT = '*/api/v1/chat/rooms/room-1/messages/message-1/report';
const BLOCK = '*/api/v1/chat/rooms/room-1/messages/message-1/block';
const UNBLOCK = '*/api/v1/chat/blocked-users/other-user';
const FALLBACK = '처리하지 못했어요. 다시 시도해 주세요.';

const server = setupServer(
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  http.get('*/api/v1/chat/blocked-users', () =>
    HttpResponse.json({ status: 'success', data: { items: [{ userId: 'other-user', displayName: '상대' }] } }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => server.close());

function renderDialog(target: { id: string; label: string } | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ChatSafetyDialog roomId="room-1" target={target} onClose={() => {}} />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

const TARGET = { id: 'message-1', label: '상대' };
type User = ReturnType<typeof userEvent.setup>;

async function dismissGateModal(user: User, gate: (typeof GATES)[number]) {
  const modal = await screen.findByRole('dialog', { name: gate.modalTitle });
  await user.click(within(modal).getByRole('button', { name: gate.dismiss }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: gate.modalTitle })).not.toBeInTheDocument());
}

const ACTIONS = [
  {
    label: '메시지 신고',
    path: REPORT,
    method: 'post' as const,
    target: TARGET,
    press: async (user: User) => {
      await user.click(screen.getByRole('button', { name: '신고 접수' }));
    },
  },
  {
    label: '사용자 차단',
    path: BLOCK,
    method: 'post' as const,
    target: TARGET,
    press: async (user: User) => {
      await user.click(screen.getByRole('button', { name: '이 사용자 차단' }));
      await user.click(screen.getByRole('button', { name: '이 사용자 차단 확인' }));
    },
  },
  {
    label: '차단 해제',
    path: UNBLOCK,
    method: 'delete' as const,
    target: null,
    press: async (user: User) => {
      await user.click(await screen.findByRole('button', { name: '차단 해제' }));
    },
  },
];

describe('채팅 신고·차단 대화상자의 게이트 안내', () => {
  describe.each(ACTIONS)('$label', (action) => {
    it.each(GATES)('$code 에 막히면 창만 뜨고, 대화상자에는 오류 안내를 겹쳐 그리지 않는다', async (gate) => {
      const user = userEvent.setup();
      server.use(http[action.method](action.path, gated(gate)));
      renderDialog(action.target);

      await action.press(user);
      await dismissGateModal(user, gate);

      expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
      expect(screen.queryByText(FALLBACK)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: action.target ? '메시지 신고·사용자 차단' : '채팅 차단 관리' })).toBeInTheDocument();
    });

    it.each([
      { label: '서버 오류', respond: serverError, shown: '서버에서 문제가 생겼어요.' },
      { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: FALLBACK },
    ])('$label 로 실패하면 창 없이 대화상자 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
      const user = userEvent.setup();
      server.use(http[action.method](action.path, respond));
      renderDialog(action.target);

      await action.press(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(shown);
      expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
    });
  });

  it('게이트에 막힌 차단 뒤 신고가 서버 오류로 실패하면, 묵은 게이트 오류에 가려지지 않고 그 오류를 보여 준다', async () => {
    const user = userEvent.setup();
    server.use(http.post(BLOCK, gated(GATES[0])), http.post(REPORT, serverError));
    renderDialog(TARGET);

    await user.click(screen.getByRole('button', { name: '이 사용자 차단' }));
    await user.click(screen.getByRole('button', { name: '이 사용자 차단 확인' }));
    await dismissGateModal(user, GATES[0]);
    await user.click(screen.getByRole('button', { name: '신고 접수' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
  });
});
