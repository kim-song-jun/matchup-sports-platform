/**
 * 리뷰 보내기가 휴대폰 인증·활동 정보 게이트에 막히면 전역 안내 창만 뜨고,
 * 작성 화면에는 같은 뜻의 오류 안내를 겹쳐 그리지 않는다. 서버·네트워크 실패는 그대로 보인다.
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
import type { V1ReviewSourceResponse } from '@/types/api';
import { ReviewSourcePageClient } from './reviews-api-clients';

vi.setConfig({ testTimeout: 30_000 });

const routerReplace = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/my/reviews/team_match/tm-1',
  useRouter: () => ({ push: vi.fn(), replace: routerReplace, back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
] as const;

const FALLBACK = '리뷰 전송에 실패했어요. 다시 시도해 주세요.';
const RETRY_HINT = '선택 상태를 확인한 뒤 다시 시도해 주세요.';
const reviewerTeam = { teamId: 'team-mine', name: '우리팀', role: 'member' as const };
const source: V1ReviewSourceResponse = {
  source: { sourceType: 'team_match', sourceId: 'tm-1', title: '우리팀 vs 상대팀', completedAt: '2026-08-18T00:00:00.000Z' },
  reviewerTeam,
  targets: [
    {
      targetType: 'team', targetUserId: null, targetTeamId: 'opp', name: '상대팀', subtitle: '상대 팀',
      imageUrl: null, alreadySubmitted: false, review: null, locked: false, lockReason: null, reviewerTeam,
    },
  ],
};

const server = setupServer(
  http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  http.get('*/api/v1/reviews/sources/:sourceType/:sourceId', () =>
    HttpResponse.json({ status: 'success', data: source, timestamp: '2026-08-18T00:00:00.000Z' }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
  routerReplace.mockClear();
});
afterAll(() => server.close());

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>) {
  const total = await screen.findByRole('radiogroup', { name: '상대팀 총점' });
  await user.click(within(total).getByRole('radio', { name: '4점' }));
  await user.click(within(total.closest('.tm-card') as HTMLElement).getByRole('button', { name: '매너가 좋아요' }));
  await user.click(screen.getByRole('button', { name: /리뷰 1건 보내기/ }));
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ReviewSourcePageClient complete={false} sourceId="tm-1" sourceType="team_match" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

describe('리뷰 작성의 게이트 안내', () => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면에 오류 안내를 겹쳐 그리지 않고 다시 보낼 수 있다', async (gate) => {
    const user = userEvent.setup();
    server.use(
      http.post('*/api/v1/reviews', () =>
        HttpResponse.json(
          { status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 403 },
        ),
      ),
    );
    renderPage();

    await fillAndSubmit(user);
    const modal = await screen.findByRole('dialog', { name: gate.modalTitle });
    await user.click(within(modal).getByRole('button', { name: gate.dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText(FALLBACK)).not.toBeInTheDocument();
    expect(screen.queryByText(RETRY_HINT)).not.toBeInTheDocument();
    expect(screen.getByText('작성 중 1건 · 남은 대상 0건')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /리뷰 1건 보내기/ })).toBeEnabled());
    expect(routerReplace).not.toHaveBeenCalled();
  });

  it.each([
    {
      label: '서버 오류',
      respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' }, { status: 500 }),
      shown: '서버에서 문제가 생겼어요.',
    },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: FALLBACK },
  ])('$label 로 실패하면 창 없이 화면 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    server.use(http.post('*/api/v1/reviews', respond));
    renderPage();

    await fillAndSubmit(user);

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.getByText(RETRY_HINT)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(routerReplace).not.toHaveBeenCalled();
  });
});
