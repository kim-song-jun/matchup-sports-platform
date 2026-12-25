/**
 * 결장 기간 시트 — 등록·취소가 휴대폰 인증·활동 정보 게이트에 막혔을 때. 안내 창이 따로 뜨므로
 * 시트 안에는 같은 뜻의 오류 안내를 겹쳐 그리지 않고, 서버·네트워크 실패는 그대로 보여 준다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { createV1GameRosterMswHandlers, GAME_ROSTER_MSW } from '@/test/msw/game-roster-handlers';
import { pickPeriod } from '@/test/pick-period';
import { MemberUnavailabilitySheet } from './member-unavailability-sheet';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/teams/team-1/game-rosters',
}));

const { teamId } = GAME_ROSTER_MSW;
const [kim] = GAME_ROSTER_MSW.players;
const REGISTER = '*/api/v1/teams/:teamId/members/:userId/unavailability';
const REVOKE = '*/api/v1/teams/:teamId/members/:userId/unavailability/:unavailabilityId';

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];
const errorBody = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' }, { status: statusCode });

const WRITES = [
  {
    name: '결장 등록',
    fallback: '결장 기간을 등록하지 못했어요. 잠시 후 다시 시도해 주세요.',
    reject: (respond: () => Response) => http.post(REGISTER, respond),
    act: async () => {
      await screen.findByRole('button', { name: '결장 등록' });
      const [today] = new Date(Date.now() + 9 * 3_600_000).toISOString().split('T');
      pickPeriod(screen, '결장 기간', [today, today]);
      fireEvent.click(screen.getByRole('button', { name: '결장 등록' }));
    },
    kept: () => expect(screen.getByRole('button', { name: '결장 등록' })).toBeEnabled(),
  },
  {
    name: '결장 취소',
    fallback: '결장 기간을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.',
    reject: (respond: () => Response) => http.delete(REVOKE, respond),
    act: async () => {
      fireEvent.click(await screen.findByRole('button', { name: /결장 취소$/ }));
    },
    kept: () => expect(screen.getByRole('button', { name: /결장 취소$/ })).toBeEnabled(),
  },
];

let mock: ReturnType<typeof createV1GameRosterMswHandlers>;
let server: ReturnType<typeof setupServer>;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  mock = createV1GameRosterMswHandlers();
  mock.markUnavailable(kim.userId, '2099-01-01T00:00:00.000Z', '2099-01-08T00:00:00.000Z', 'INJURY');
  server = setupServer(
    ...mock.handlers,
    http.get('*/api/v1/teams/:id/schedules', () => HttpResponse.json({ status: 'success', data: { items: [], nextCursor: null }, timestamp: '2026-10-01T00:00:00.000Z' })),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  server.listen({ onUnhandledRequest: 'error' });
});

afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

function renderSheet() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemberUnavailabilitySheet open teamId={teamId} userId={kim.userId} displayName={kim.displayName} onClose={vi.fn()} />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

describe.each(WRITES)('$name', (write) => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 시트 안에는 같은 뜻의 오류 안내를 그리지 않은 채 버튼이 다시 눌린다', async (gate) => {
    server.use(write.reject(() => errorBody(403, gate.code, gate.message, gate.details)));
    renderSheet();
    await write.act();
    fireEvent.click(within(await screen.findByRole('dialog', { name: gate.modalTitle })).getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByText(gate.modalTitle)).not.toBeInTheDocument());

    const sheet = screen.getByRole('dialog', { name: /결장 기간/ });
    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(within(sheet).queryByRole('alert')).not.toBeInTheDocument();
    write.kept();
  });

  it.each([
    { label: '서버 오류', respond: () => errorBody(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: write.fallback },
  ])('$label 로 실패하면 창은 뜨지 않고 시트 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    server.use(write.reject(respond));
    renderSheet();
    await write.act();

    const sheet = screen.getByRole('dialog', { name: /결장 기간/ });
    expect(await within(sheet).findByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(/가지가 더 필요해요|본인인증이 필요해요/)).not.toBeInTheDocument();
  });
});
