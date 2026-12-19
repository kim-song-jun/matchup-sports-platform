/**
 * 컨택 상태 카드의 수락·거절·철회·차단이 휴대폰 인증·활동 정보 게이트에 막히면 전역 안내 창만 뜨고,
 * 카드 안에는 같은 뜻의 오류 안내를 겹쳐 그리지 않는다. 서버·네트워크 실패는 카드 안에 그대로 보인다.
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
import type { V1ChatRoomTeamContact } from '@/types/api';
import { TeamContactStatusCard } from './team-contact-status-card';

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

const contact = (overrides: Partial<V1ChatRoomTeamContact> = {}): V1ChatRoomTeamContact => ({
  contactId: 'contact-1',
  status: 'requested',
  expiresAt: new Date(Date.now() + 2 * 86400000).toISOString(),
  declineReason: null,
  mySide: 'to',
  fromTeam: { id: 'team-a', name: '가팀' },
  toTeam: { id: 'team-b', name: '나팀' },
  ...overrides,
});

const server = setupServer(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => server.close());

function renderCard(c: V1ChatRoomTeamContact) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamContactStatusCard contact={c} />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

async function dismissGateModal(gate: (typeof GATES)[number]) {
  const user = userEvent.setup();
  expect(await screen.findByText(gate.modalTitle)).toBeInTheDocument();
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: gate.dismiss }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

const ACTIONS = [
  {
    label: '수락',
    path: '*/api/v1/team-contacts/contact-1/accept',
    method: 'patch' as const,
    contactOverride: {},
    fallback: '수락하지 못했어요. 잠시 후 다시 시도해 주세요.',
    press: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: '수락' }));
      await user.click(within(await screen.findByRole('dialog', { name: '가팀의 컨택을 수락할까요?' })).getByRole('button', { name: '수락하기' }));
    },
  },
  {
    label: '거절',
    path: '*/api/v1/team-contacts/contact-1/decline',
    method: 'patch' as const,
    contactOverride: {},
    fallback: '거절하지 못했어요. 잠시 후 다시 시도해 주세요.',
    press: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: '거절' }));
      await user.click(screen.getByRole('button', { name: '거절하기' }));
    },
  },
  {
    label: '컨택 철회',
    path: '*/api/v1/team-contacts/contact-1/withdraw',
    method: 'post' as const,
    contactOverride: { mySide: 'from' as const },
    fallback: '철회하지 못했어요. 잠시 후 다시 시도해 주세요.',
    press: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: '컨택 철회' }));
    },
  },
  {
    label: '팀 차단',
    path: '*/api/v1/teams/team-b/contact-blocks',
    method: 'post' as const,
    contactOverride: {},
    fallback: '차단하지 못했어요. 잠시 후 다시 시도해 주세요.',
    press: async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: '차단하기' }));
      await user.click(screen.getByRole('button', { name: '차단하기' }));
    },
  },
];

describe('컨택 상태 카드의 게이트 안내', () => {
  describe.each(ACTIONS)('$label', (action) => {
    it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 카드에 오류 안내를 겹쳐 그리지 않는다', async (gate) => {
      const user = userEvent.setup();
      server.use(http[action.method](action.path, gated(gate)));
      renderCard(contact(action.contactOverride));

      await action.press(user);
      await dismissGateModal(gate);

      expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
      expect(screen.queryByText(action.fallback)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it.each([
      { label: '서버 오류', respond: serverError, shown: '서버에서 문제가 생겼어요.' },
      { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: action.fallback },
    ])('$label 로 실패하면 창 없이 카드 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
      const user = userEvent.setup();
      server.use(http[action.method](action.path, respond));
      renderCard(contact(action.contactOverride));

      await action.press(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(shown);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
