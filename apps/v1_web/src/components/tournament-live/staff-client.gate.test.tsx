/**
 * 스태프 배정·해제가 휴대폰 인증·활동 정보 게이트(403)에 막혔을 때 — 실제 훅이 MSW 서버에 보낸 요청의 결과로
 * 전역 안내 창만 뜨고, 배정·해제 창 안에는 같은 뜻의 오류가 겹쳐 그려지지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import type { V1TournamentStaffAssignment } from '@/types/api';
import { StaffClient } from './staff-client';

vi.mock('@/components/tournament-ops/role-context', () => ({
  useTournamentOpsRole: () => 'TOURNAMENT_DIRECTOR',
}));

const TIMESTAMP = '2026-10-01T00:00:00.000Z';
const FIELD_OPERATOR_ROW: V1TournamentStaffAssignment = {
  id: 'assignment-field-op',
  tournamentId: 't-1',
  userId: 'field-op-user-id',
  role: 'FIELD_OPERATOR',
  fieldId: 'field-1',
  fixtureIds: [],
  version: 2,
  expiresAt: null,
  revokedAt: null,
  grantedByUserId: 'director-user-id',
  createdAt: '2026-08-01T00:00:00.000Z',
  nickname: '구장담당',
};

// 검색 디바운스와 MSW 왕복을 거치는 여러 단계 흐름이라 기본 5초·1초 제한은 느린 환경에서 모자란다.
vi.setConfig({ testTimeout: 40_000 });
const WAIT = { timeout: 15_000 };

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

function errorResponse(statusCode: number, code: string, message: string, details: unknown = null) {
  return HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: TIMESTAMP }, { status: statusCode });
}

function ok<T>(data: T) {
  return HttpResponse.json({ status: 'success', timestamp: TIMESTAMP, data });
}

let server: ReturnType<typeof setupServer>;

function start(writes: { grant?: () => Response; revoke?: () => Response }) {
  server = setupServer(
    http.get('*/api/v1/tournaments/t-1', () => ok({ id: 't-1', title: '가을 풋살 대회', kind: 'regular_tournament' })),
    http.get('*/api/v1/tournament-ops/tournaments/t-1/staff', () => ok({ items: [FIELD_OPERATOR_ROW] })),
    http.get('*/api/v1/tournament-ops/tournaments/t-1/fields', () => ok({ items: [{ id: 'field-1', tournamentId: 't-1', scopeKey: 'f1', name: '1번 코트', sortOrder: 0, active: true, version: 1 }] })),
    http.get('*/api/v1/tournament-ops/tournaments/t-1/staff/user-search', () => ok({ items: [{ id: 'user-seungmin', nickname: '이승민', displayName: null, maskedEmail: 'se***@example.com' }] })),
    http.post('*/api/v1/tournament-ops/tournaments/t-1/staff', () => (writes.grant ?? (() => ok({})))()),
    http.post('*/api/v1/tournament-ops/tournaments/t-1/staff/:assignmentId/revoke', () => (writes.revoke ?? (() => ok({})))()),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <StaffClient tournamentId="t-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

async function submitGrant(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '스태프 배정' }, WAIT));
  await user.type(screen.getByLabelText(/배정할 사람/), '이승');
  await user.click(await screen.findByRole('button', { name: /이승민/ }, WAIT));
  await user.selectOptions(screen.getByLabelText('역할'), '지원(보기만)');
  await user.click(screen.getByRole('button', { name: '배정하기' }));
}

async function submitRevoke(user: ReturnType<typeof userEvent.setup>) {
  await user.click((await screen.findAllByRole('button', { name: '해제' }, WAIT))[0]);
  const modal = await screen.findByRole('alertdialog', undefined, WAIT);
  await user.type(within(modal).getByLabelText(/사유/), '현장 이탈로 인한 배정 해제');
  await user.click(within(modal).getByRole('button', { name: '배정 해제' }));
}

describe.each(GATES)('스태프 배정이 $code 에 막히면', ({ code, message, details, modalTitle, dismiss }) => {
  it('전역 안내 창만 뜨고, 배정 창에는 오류 안내를 겹쳐 그리지 않는다', async () => {
    const user = userEvent.setup();
    start({ grant: () => errorResponse(403, code, message, details) });
    renderPage();

    await submitGrant(user);
    expect(await screen.findByText(modalTitle, undefined, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByText(modalTitle)).not.toBeInTheDocument(), WAIT);

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByText('스태프 배정에 실패했어요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '배정하기' })).toBeEnabled();
  });
});

describe.each(GATES)('스태프 배정 해제가 $code 에 막히면', ({ code, message, details, modalTitle, dismiss }) => {
  it('전역 안내 창만 뜨고, 해제 창에는 오류 안내를 겹쳐 그리지 않는다', async () => {
    const user = userEvent.setup();
    start({ revoke: () => errorResponse(403, code, message, details) });
    renderPage();

    await submitRevoke(user);
    expect(await screen.findByText(modalTitle, undefined, WAIT)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByText(modalTitle)).not.toBeInTheDocument(), WAIT);

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByText('배정 해제에 실패했어요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('게이트가 아닌 실패는 그대로 안내한다', () => {
  it.each([
    { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '스태프 배정에 실패했어요.' },
  ])('스태프 배정이 $label 로 실패하면 배정 창 안에 오류 안내를 보여 주고 전역 창은 뜨지 않는다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start({ grant: respond });
    renderPage();

    await submitGrant(user);

    expect(await screen.findByRole('alert', undefined, WAIT)).toHaveTextContent(shown);
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
    expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument();
  });

  it.each([
    { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '배정 해제에 실패했어요.' },
  ])('스태프 배정 해제가 $label 로 실패하면 해제 창 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start({ revoke: respond });
    renderPage();

    await submitRevoke(user);

    expect(await screen.findByRole('alert', undefined, WAIT)).toHaveTextContent(shown);
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
  });
});
