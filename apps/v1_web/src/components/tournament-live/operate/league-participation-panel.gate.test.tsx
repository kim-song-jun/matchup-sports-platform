/**
 * 리그 경기의 출전 선수 바꾸기가 휴대폰 인증·활동 정보 게이트(403)에 막혔을 때 — 실제 훅이 MSW 서버에 보낸 요청의 결과로
 * 전역 안내 창만 뜨고, 콘솔 알림(onError)에는 같은 뜻이 겹쳐 가지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { createV1GameRosterMswHandlers, GAME_ROSTER_MSW } from '@/test/msw/game-roster-handlers';
import type { GameSide } from '@/types/game-operations';
import { LeagueParticipationPanel } from './league-participation-panel';

const [game] = GAME_ROSTER_MSW.games;
const side: GameSide = { id: game.sideId, gameId: game.gameId, teamId: GAME_ROSTER_MSW.teamId, sideKey: 'HOME', displayNameSnapshot: '우리팀', createdAt: '', updatedAt: '' };
const ROSTER_ADJUSTMENTS = '*/api/v1/games/:gameId/sides/:sideId/roster-adjustments';
const onError = vi.fn();
let server: ReturnType<typeof setupServer>;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  const mock = createV1GameRosterMswHandlers();
  mock.setViewerRole('ADMIN');
  mock.setCompetitionKind('LEAGUE');
  server = setupServer(...mock.handlers, http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  server.listen({ onUnhandledRequest: 'error' });
  onError.mockReset();
});
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <LeagueParticipationPanel gameId={game.gameId} sides={[side]} onError={onError} />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

describe.each(GATES)('출전 선수 빼기가 $code 에 막히면', ({ code, message, details, modalTitle, dismiss }) => {
  it('전역 안내 창만 뜨고 콘솔 알림은 보내지 않으며, 선수는 출전 그대로 다시 누를 수 있다', async () => {
    const user = userEvent.setup();
    server.use(http.post(ROSTER_ADJUSTMENTS, () =>
      HttpResponse.json({ status: 'error', statusCode: 403, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' }, { status: 403 })));
    renderPanel();

    const toggle = await screen.findByRole('switch', { name: /김민재/ });
    await user.click(toggle);

    expect(await screen.findByText(modalTitle)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('switch', { name: /김민재/ })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByText(modalTitle)).not.toBeInTheDocument());

    expect(onError).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: /김민재/ })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('게이트가 아닌 실패는 그대로 알린다', () => {
  it.each([
    { label: '서버 오류', respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.' }, { status: 500 }), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '출전 선수를 바꾸지 못했어요.' },
  ])('출전 선수 빼기가 $label 로 실패하면 콘솔 알림을 보낸다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    server.use(http.post(ROSTER_ADJUSTMENTS, respond));
    renderPanel();

    await user.click(await screen.findByRole('switch', { name: /김민재/ }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith(shown));
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
  });
});
