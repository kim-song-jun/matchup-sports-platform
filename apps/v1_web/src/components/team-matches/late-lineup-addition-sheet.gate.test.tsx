/**
 * 늦게 온 선수 추가가 휴대폰 인증·활동 정보 게이트에 막히면 안내 창만 뜨고, 시트 안에는 같은 뜻의 오류 배너를 겹쳐 그리지 않는다.
 * 서버·네트워크 오류는 그대로 그린다. 실제 훅과 api-client 를 MSW 서버에 물려 전역 안내 창까지 함께 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { LateLineupAdditionSheet } from './late-lineup-addition-sheet';

// 실제 훅과 MSW 로 그려 첫 렌더가 느리다.
vi.setConfig({ testTimeout: 20_000 });

const STAMP = '2026-10-01T00:00:00.000Z';
const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];
const SERVER_ERROR_MESSAGE = '서버에서 문제가 생겼어요.';
const ADD_PATH = '*/api/v1/team-matches/tm-1/lineup/late-additions';

const server = setupServer(http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => server.close());

function renderSheet() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <LateLineupAdditionSheet
        open
        onClose={vi.fn()}
        teamMatchId="tm-1"
        candidates={[{ userId: 'user-2', displayName: '김철수', jerseyNumber: 9 }]}
        takenNumbers={new Set()}
      />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

describe('늦게 온 선수 추가', () => {
  it.each(GATES)('직접 누른 [추가]가 $code 에 막히면 창만 뜨고, 창을 닫은 시트에 오류 배너가 없고 다시 추가할 수 있다', async (gate) => {
    const user = userEvent.setup();
    server.use(
      http.post(ADD_PATH, () =>
        HttpResponse.json({ status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp: STAMP }, { status: 403 }),
      ),
    );
    renderSheet();
    const sheet = screen.getByRole('dialog', { name: '늦게 온 선수 추가' });
    await user.click(within(sheet).getByRole('button', { name: '김철수 명단에 추가' }));
    expect(await screen.findByText(gate.modalTitle)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByText(gate.modalTitle)).not.toBeInTheDocument());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText('선수를 추가하지 못했어요. 잠시 후 다시 시도해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '김철수 명단에 추가' })).toBeEnabled();
  });

  it.each([
    {
      label: '서버 오류',
      respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: SERVER_ERROR_MESSAGE, details: null, timestamp: STAMP }, { status: 500 }),
      shown: SERVER_ERROR_MESSAGE,
    },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '선수를 추가하지 못했어요. 잠시 후 다시 시도해 주세요.' },
  ])('$label 로 실패하면 창은 뜨지 않고 시트 안에 오류 배너를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    server.use(http.post(ADD_PATH, respond));
    renderSheet();
    const sheet = screen.getByRole('dialog', { name: '늦게 온 선수 추가' });
    await user.click(within(sheet).getByRole('button', { name: '김철수 명단에 추가' }));

    expect(await within(sheet).findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
    expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument();
  });
});
