import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { configure, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { openColdTab } from '@/test/back-origin';
import { MatchApplicationsPageClient } from './client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const API = '*/api/v1';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-10-01T00:00:00.000Z' });

const pendingApplication = {
  applicationId: 'a2', participantId: null, applicantUserId: 'u2', displayName: '대기자', status: 'requested',
  participantStatus: null, mannerScore: null, reviewCount: 0, canCancelApproval: false, canMarkCancelled: false,
};
const approvedApplication = {
  applicationId: 'a1', participantId: 'p1', applicantUserId: 'u1', displayName: '참가자', status: 'approved',
  participantStatus: 'active', mannerScore: null, reviewCount: 0, canCancelApproval: true, canMarkCancelled: false,
};

const server = setupServer(
  http.post(`${API}/logs/client-error`, () => new HttpResponse(null, { status: 204 })),
  http.get(`${API}/matches/m1`, () => ok({
    title: '매치', viewer: { state: 'host' }, participantCount: 1, capacity: 10, canComplete: true,
    host: { displayName: '방장' }, hostParticipates: true,
  })),
  http.get(`${API}/matches/m1/application-eligibility`, () => ok({ requiresApproval: true })),
  http.get(`${API}/matches/m1/applications`, ({ request }) => {
    const status = new URL(request.url).searchParams.get('status');
    const items = status === 'approved' ? [approvedApplication] : [pendingApplication];
    return ok({ items, pageInfo: { hasNext: false, nextCursor: null } });
  }),
);

// 한 시험이 화면 진입부터 확인 창·요청까지 여러 단계를 밟아 부하가 있는 호스트에서는 기본 대기(1초)를 넘기기 쉽다.
const TEST_TIMEOUT = 30_000;
beforeAll(() => {
  configure({ asyncUtilTimeout: 10_000 });
  server.listen({ onUnhandledRequest: 'error' });
});
afterAll(() => {
  configure({ asyncUtilTimeout: 1000 });
  server.close();
});
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  openColdTab('/matches/m1/applications');
});
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});

type User = ReturnType<typeof userEvent.setup>;

async function openApprovedTab(user: User) {
  await user.click(await screen.findByRole('button', { name: '확정 명단' }));
}

const ACTIONS = [
  {
    name: '신청 승인',
    url: `${API}/match-applications/a2/approve`,
    fallback: '승인하지 못했어요. 잠시 후 다시 시도해 주세요.',
    run: async (user: User) => {
      await user.click(await screen.findByRole('button', { name: '대기자 신청 관리' }));
      await user.click(screen.getByRole('button', { name: '대기자 승인' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '승인' }));
    },
  },
  {
    name: '신청 거절',
    url: `${API}/match-applications/a2/reject`,
    fallback: '거절하지 못했어요. 잠시 후 다시 시도해 주세요.',
    run: async (user: User) => {
      await user.click(await screen.findByRole('button', { name: '대기자 신청 관리' }));
      await user.click(screen.getByRole('button', { name: '대기자 거절' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '거절' }));
    },
  },
  {
    name: '승인 취소',
    url: `${API}/match-participants/p1/cancel-approval`,
    fallback: '승인 취소하지 못했어요. 상태를 확인하고 다시 시도해 주세요.',
    run: async (user: User) => {
      await openApprovedTab(user);
      await user.click(await screen.findByRole('button', { name: '참가자 참가자 관리' }));
      await user.type(screen.getByLabelText('처리 사유 (필수)'), '참가자 요청');
      await user.click(screen.getByRole('button', { name: '승인 취소' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '승인 취소' }));
    },
  },
  {
    name: '경기 완료 확정',
    url: `${API}/matches/m1/complete`,
    fallback: '경기 완료를 확정하지 못했어요.',
    run: async (user: User) => {
      await openApprovedTab(user);
      await user.click(await screen.findByRole('button', { name: '참여 여부 확인하고 경기 완료' }));
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '완료 확정' }));
    },
  },
];

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MatchApplicationsPageClient matchId="m1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요' },
];

describe('개인 매치 신청 관리 — 휴대폰 인증·활동 정보 게이트', () => {
  describe.each(ACTIONS)('$name', ({ url, fallback, run }) => {
    it.each(GATES)('$code 에 막히면 안내 창만 뜨고 화면 안에는 같은 오류를 겹쳐 그리지 않는다', async ({ code, message, details, modalTitle }) => {
      const user = userEvent.setup();
      server.use(http.post(url, () => HttpResponse.json({ status: 'error', statusCode: 403, code, message, details }, { status: 403 })));
      renderPage();
      await run(user);

      expect(await screen.findByText(modalTitle)).toBeInTheDocument();
      expect(screen.queryByText(message)).not.toBeInTheDocument();
      expect(screen.queryByText(fallback)).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    }, TEST_TIMEOUT);

    it('서버 500 은 안내 창 없이 서버 문구를 배너에 그린다', async () => {
      const user = userEvent.setup();
      server.use(http.post(url, () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.' }, { status: 500 })));
      renderPage();
      await run(user);

      expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
      expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
      expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument();
    }, TEST_TIMEOUT);

    it('네트워크 실패는 안내 창 없이 일반 실패 문구를 배너에 그린다', async () => {
      const user = userEvent.setup();
      server.use(http.post(url, () => HttpResponse.error()));
      renderPage();
      await run(user);

      expect(await screen.findByRole('alert')).toHaveTextContent(fallback);
      expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
    }, TEST_TIMEOUT);
  });
});
