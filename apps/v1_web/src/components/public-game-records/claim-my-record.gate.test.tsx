/**
 * 「이 선수가 저예요」 신청이 휴대폰 인증·활동 정보 게이트에 막히면 전역 안내 창만 뜨고,
 * 명단 대화상자 안에는 같은 뜻의 오류 안내를 겹쳐 그리지 않는다. 서버·네트워크 실패는 그대로 보인다.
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
import { ClaimMyRecordSection } from './claim-my-record';

vi.setConfig({ testTimeout: 30_000 });

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
] as const;

const CLAIM = '*/api/v1/games/g-1/participants/p-1/identity-link-requests';
const FALLBACK = '신청하지 못했어요. 잠시 후 다시 시도해 주세요.';

const server = setupServer(
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  http.get('*/api/v1/auth/me', () => HttpResponse.json({ status: 'success', data: { user: { id: 'u-1' } } })),
  http.get('*/api/v1/tournaments/t-1/fixtures/f-1/claimable-participants', () =>
    HttpResponse.json({
      status: 'success',
      data: {
        gameId: 'g-1',
        version: 3,
        rosterCount: 2,
        rosterSubmitted: true,
        participants: [{ participantId: 'p-1', sideId: 's-1', sideKey: 'HOME', sideLabel: '블루팀', displayName: '홍길동', jerseyNumber: 7 }],
      },
    }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => server.close());

async function pickParticipantAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '명단에서 나 찾기' }));
  await user.click(await screen.findByRole('button', { name: /홍길동/ }));
  await user.click(screen.getByRole('button', { name: '이 선수가 저예요' }));
}

function renderSection() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ClaimMyRecordSection tournamentId="t-1" fixtureId="f-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

describe('내 기록 연결 신청의 게이트 안내', () => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 명단 대화상자에 오류 안내를 겹쳐 그리지 않는다', async (gate) => {
    const user = userEvent.setup();
    server.use(
      http.post(CLAIM, () =>
        HttpResponse.json(
          { status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 403 },
        ),
      ),
    );
    renderSection();

    await pickParticipantAndSubmit(user);
    const modal = await screen.findByRole('dialog', { name: gate.modalTitle });
    await user.click(within(modal).getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: gate.modalTitle })).not.toBeInTheDocument());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText(FALLBACK)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '명단에서 본인을 골라 주세요' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '이 선수가 저예요' })).toBeEnabled());
  });

  it.each([
    {
      label: '서버 오류',
      respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' }, { status: 500 }),
      shown: '서버에서 문제가 생겼어요.',
    },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: FALLBACK },
  ])('$label 로 실패하면 창 없이 대화상자 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    server.use(http.post(CLAIM, respond));
    renderSection();

    await pickParticipantAndSubmit(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
  });
});
