import { transferableAbortController } from 'node:util';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { JOINKFA_CERTIFICATE_GUIDE } from '@/components/tournaments/player-eligibility';
import { useV1TournamentPlayers } from '@/hooks/use-v1-api';
import {
  createV1PlayerEligibilityMswHandlers,
  playerEligibilityRosterPlayer,
} from '@/test/msw/player-eligibility-handlers';
import { PlayerSelfDeclarationCard } from './player-self-declaration-card';

/** MD-QA #192 ③ — 선수 본인 선출 여부 신고. 실제 훅 + HTTP 계약(MSW)으로 본다. */
const server = setupServer();
let mock: ReturnType<typeof createV1PlayerEligibilityMswHandlers>;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());
afterEach(() => {
  cleanup();
  server.resetHandlers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function setup(overrides: Parameters<typeof playerEligibilityRosterPlayer>[0] = {}) {
  mock = createV1PlayerEligibilityMswHandlers({
    tournamentId: 't-1',
    registrationId: 'reg-1',
    viewerUserId: 'user-me',
    players: [playerEligibilityRosterPlayer(overrides)],
  });
  server.use(
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
    ...mock.handlers,
  );
}

function Harness() {
  const roster = useV1TournamentPlayers('t-1', 'reg-1');
  const me = roster.data?.players.find((player) => player.isViewer);
  if (!me) return null;
  return <PlayerSelfDeclarationCard tournamentId="t-1" registrationId="reg-1" player={me} />;
}

function mount(extra?: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><Harness />{extra}</QueryClientProvider>);
}

beforeEach(() => {
  vi.stubGlobal('AbortController', function NativeAbortController() {
    return transferableAbortController();
  });
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
});

describe('PlayerSelfDeclarationCard', () => {
  it('허위 신고 안내에 동의하지 않으면 보내지 않고, 동의하면 본인 신고를 저장한다', async () => {
    setup();
    const user = userEvent.setup();
    mount();

    await user.click(await screen.findByRole('radio', { name: '선출' }));
    await user.click(screen.getByRole('button', { name: '선출 여부 신고하기' }));
    expect(screen.getByRole('alert')).toHaveTextContent('허위 신고 안내를 확인하고 동의해 주세요.');
    expect(mock.requests).toEqual([]);

    await user.click(screen.getByRole('checkbox', { name: '허위로 신고하면 대회 규정에 따라 출전 제한·실격이 될 수 있어요.' }));
    await user.click(screen.getByRole('button', { name: '선출 여부 신고하기' }));

    await waitFor(() => expect(mock.requests).toEqual([
      { method: 'PATCH', path: 'self-declaration/player-me', body: { selfDeclaredStatus: 'pro', consent: true } },
    ]));
    expect(await screen.findByText(/선출로 신고했어요/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 신고하기' })).toBeInTheDocument();
  });

  it('선출 기준 문장과 JoinKFA 링크를 함께 보여 준다', async () => {
    setup();
    mount();

    expect(await screen.findByText(/KFA 등록 이력\(JoinKFA\)으로 확인하고, 세부 기준은 대회 요강을 따라요\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /JoinKFA에서 등록 이력 보기/ })).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText(JOINKFA_CERTIFICATE_GUIDE)).toBeInTheDocument();
  });

  it('운영진이 판정한 뒤에는 신고 폼 대신 잠금 표시만 보인다', async () => {
    setup({ eligibilityAdminReviewed: true, eligibilityStatus: 'non_pro', eligibilityVerificationMethod: null });
    mount();

    expect(await screen.findByText('운영진 확인 완료')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /신고하기/ })).not.toBeInTheDocument();
  });

  it('서버가 거절하면(이미 판정됨) 이유를 보여 준다', async () => {
    setup();
    const user = userEvent.setup();
    mount();
    await user.click(await screen.findByRole('radio', { name: '아마추어' }));
    await user.click(screen.getByRole('checkbox'));
    // 그 사이 운영진이 판정했다.
    mock.players[0].eligibilityAdminReviewed = true;
    await user.click(screen.getByRole('button', { name: '선출 여부 신고하기' }));

    expect(await screen.findByText('운영진이 확정한 선출 여부예요. 변경이 필요하면 운영진에게 문의해 주세요.')).toBeInTheDocument();
  });

  describe('활동 정보·휴대폰 인증 게이트', () => {
    const SELF_DECLARATION = '*/api/v1/tournaments/t-1/registrations/reg-1/players/player-me/self-declaration';
    const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
      HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: '2026-11-11T00:00:00.000Z' }, { status: statusCode });
    const modals = (<><ActivityProfileRequiredModal /><PhoneVerificationRequiredModal /></>);

    async function submitDeclaration(user: ReturnType<typeof userEvent.setup>) {
      await user.click(await screen.findByRole('radio', { name: '아마추어' }));
      await user.click(screen.getByRole('checkbox'));
      await user.click(screen.getByRole('button', { name: '선출 여부 신고하기' }));
    }

    it.each([
      { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
      { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
    ])('신고가 $code 에 막히면 안내 창만 뜨고, 창을 닫은 카드에는 오류 배너가 남지 않는다', async ({ code, message, details, modalTitle, dismiss }) => {
      setup();
      server.use(http.patch(SELF_DECLARATION, () => failure(403, code, message, details)));
      const user = userEvent.setup();
      mount(modals);
      await submitDeclaration(user);

      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: dismiss }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

      expect(screen.queryByText(modalTitle)).not.toBeInTheDocument();
      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '선출 여부 신고하기' })).toBeEnabled();
    });

    it.each([
      { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
      { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '선출 여부를 신고하지 못했어요. 잠시 후 다시 시도해 주세요.' },
    ])('신고가 $label 로 실패하면 창은 뜨지 않고 카드 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
      setup();
      server.use(http.patch(SELF_DECLARATION, respond));
      const user = userEvent.setup();
      mount(modals);
      await submitDeclaration(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(shown);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
