/**
 * 멤버 관리 — 실제 훅이 MSW 서버에 보내는 쓰기(역할 변경·내보내기·가입 승인/거절·초대·등번호·나가기)가
 * 활동 정보·휴대폰 인증 게이트에 막힐 때, 전역 안내 창만 뜨고 화면 안에는 같은 뜻의 오류 줄이 겹치지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { TeamMembersPageClient } from './teams-client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/teams/team-1/members',
}));

const NOW = '2026-10-01T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

type Viewer = 'owner' | 'member';
type Scenario = {
  name: string;
  viewer: Viewer;
  method: 'post' | 'patch';
  path: string;
  act: () => Promise<void>;
  /** 게이트가 아닌 실패(서버 오류·네트워크 끊김)가 화면에 남기는 문구. */
  serverError: string;
  networkError: string;
  /** 쓰기가 끝난 뒤에도 눌러 다시 시도할 수 있어야 하는 버튼. */
  retryButton: string;
};

const sheetOf = (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: `${name} 관리` }));
  return within(screen.getByRole('dialog', { name }));
};
const confirmIn = async (title: string, label: string) => {
  fireEvent.click(within(await screen.findByRole('dialog', { name: title })).getByRole('button', { name: label }));
};

const SCENARIOS: Scenario[] = [
  {
    name: '역할 바꾸기', viewer: 'owner', method: 'patch', path: '*/api/v1/team-memberships/m-member/role',
    act: async () => { fireEvent.click(sheetOf('이멤버').getByRole('button', { name: /^매니저로 지정/ })); await confirmIn('매니저로 지정', '매니저로 지정'); },
    serverError: '서버에서 문제가 생겼어요.', networkError: '역할을 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.', retryButton: '이멤버 관리',
  },
  {
    name: '내보내기', viewer: 'owner', method: 'post', path: '*/api/v1/team-memberships/m-member/remove',
    act: async () => { fireEvent.click(sheetOf('이멤버').getByRole('button', { name: '팀에서 내보내기' })); await confirmIn('팀에서 내보내기', '내보내기'); },
    serverError: '서버에서 문제가 생겼어요.', networkError: '멤버를 내보내지 못했어요. 잠시 후 다시 시도해 주세요.', retryButton: '이멤버 관리',
  },
  {
    name: '가입 신청 승인', viewer: 'owner', method: 'post', path: '*/api/v1/team-join-applications/app-1/approve',
    act: async () => { fireEvent.click(screen.getByRole('tab', { name: /^가입 신청/ })); fireEvent.click(await screen.findByRole('button', { name: '이서준 가입 신청 승인' })); },
    serverError: '서버에서 문제가 생겼어요.', networkError: '가입 신청을 승인하지 못했어요. 잠시 후 다시 시도해 주세요.', retryButton: '이서준 가입 신청 승인',
  },
  {
    name: '가입 신청 모두 승인', viewer: 'owner', method: 'post', path: '*/api/v1/team-join-applications/:applicationId/approve',
    act: async () => { fireEvent.click(screen.getByRole('tab', { name: /^가입 신청/ })); fireEvent.click(await screen.findByRole('button', { name: '모두 승인' })); await confirmIn('2명을 모두 승인할까요?', '2명 승인'); },
    serverError: '2명은 승인하지 못했어요. 서버에서 문제가 생겼어요.', networkError: '2명은 승인하지 못했어요. 잠시 후 다시 시도해 주세요.', retryButton: '모두 승인',
  },
  {
    name: '가입 신청 거절', viewer: 'owner', method: 'post', path: '*/api/v1/team-join-applications/app-1/reject',
    act: async () => { fireEvent.click(screen.getByRole('tab', { name: /^가입 신청/ })); fireEvent.click(await screen.findByRole('button', { name: '이서준 가입 신청 거절' })); await confirmIn('가입 신청 거절', '거절'); },
    serverError: '서버에서 문제가 생겼어요.', networkError: '가입 신청을 거절하지 못했어요. 잠시 후 다시 시도해 주세요.', retryButton: '이서준 가입 신청 거절',
  },
  {
    name: '초대 보내기', viewer: 'owner', method: 'post', path: '*/api/v1/teams/team-1/invitations',
    act: async () => {
      fireEvent.click(screen.getByRole('tab', { name: /^초대/ }));
      fireEvent.change(await screen.findByLabelText('이메일'), { target: { value: 'friend@example.com' } });
      fireEvent.click(screen.getByRole('button', { name: '초대 보내기' }));
    },
    serverError: '서버에서 문제가 생겼어요.', networkError: '초대를 보내지 못했어요. 다시 시도해 주세요.', retryButton: '초대 보내기',
  },
  {
    name: '초대 취소', viewer: 'owner', method: 'post', path: '*/api/v1/teams/team-1/invitations/inv-1/cancel',
    act: async () => { fireEvent.click(screen.getByRole('tab', { name: /^초대/ })); fireEvent.click(await screen.findByRole('button', { name: '김초대님 초대 취소' })); await confirmIn('초대 취소', '초대 취소'); },
    serverError: '서버에서 문제가 생겼어요.', networkError: '초대를 취소하지 못했어요. 잠시 후 다시 시도해 주세요.', retryButton: '김초대님 초대 취소',
  },
  {
    name: '등번호 저장', viewer: 'owner', method: 'patch', path: '*/api/v1/team-memberships/m-member/jersey',
    act: async () => {
      fireEvent.click(sheetOf('이멤버').getByRole('button', { name: /^등번호 지정/ }));
      fireEvent.change(await screen.findByLabelText('등번호 (비우면 해제)'), { target: { value: '7' } });
      fireEvent.click(screen.getByRole('button', { name: '저장' }));
    },
    serverError: '서버에서 문제가 생겼어요.', networkError: '등번호를 저장하지 못했어요.', retryButton: '저장',
  },
  {
    name: '팀 나가기', viewer: 'member', method: 'post', path: '*/api/v1/teams/team-1/leave',
    act: async () => { fireEvent.click(sheetOf('이멤버').getByRole('button', { name: '팀 나가기' })); await confirmIn('팀 나가기', '나가기'); },
    serverError: '서버에서 문제가 생겼어요.', networkError: '팀을 나가지 못했어요. 다시 시도해 주세요.', retryButton: '이멤버 관리',
  },
];

function memberRow(membershipId: string, userId: string, displayName: string, role: string, isOwnerViewer: boolean) {
  return {
    membershipId, userId, displayName, realName: null, phone: null, birthDate: null, gender: null, profileImageUrl: null,
    role, status: 'active', joinedAt: '2026-01-01T00:00:00.000Z', jerseyNumber: null,
    canChangeRole: isOwnerViewer && role !== 'owner', canRemove: isOwnerViewer && role !== 'owner', canEditJersey: isOwnerViewer,
  };
}

let server: ReturnType<typeof setupServer>;

function start(scenario: Scenario, respond: Parameters<typeof http.post>[1]) {
  const viewerIsOwner = scenario.viewer === 'owner';
  const viewerMembershipId = viewerIsOwner ? 'm-owner' : 'm-member';
  server = setupServer(
    http.get('*/api/v1/teams/team-1', () =>
      ok({
        teamId: 'team-1', name: '성수 풋살 크루', canViewMembers: true, profile: { memberGoalCount: null }, membersVisibilityEnabled: true, managerCount: 0, memberCount: 2,
        viewer: { role: scenario.viewer, membershipId: viewerMembershipId },
      }),
    ),
    http.get('*/api/v1/teams/team-1/members', () =>
      ok({
        items: [memberRow('m-owner', 'u-owner', '김팀장', 'owner', viewerIsOwner), memberRow('m-member', 'u-member', '이멤버', 'member', viewerIsOwner)],
        summary: { ownerCount: 1, managerCount: 0, memberCount: 2 },
        viewerRole: scenario.viewer,
        pageInfo: { nextCursor: null, hasNext: false },
      }),
    ),
    http.get('*/api/v1/teams/team-1/join-applications', () =>
      ok({
        teamId: 'team-1', reviewerRole: 'owner', pageInfo: { nextCursor: null, hasNext: false },
        items: [
          { applicationId: 'app-1', status: 'requested', message: null, createdAt: NOW, applicant: { userId: 'u-a', displayName: '이서준', profileImageUrl: null, trustState: 'sample' } },
          { applicationId: 'app-2', status: 'requested', message: null, createdAt: NOW, applicant: { userId: 'u-b', displayName: '최민준', profileImageUrl: null, trustState: 'sample' } },
        ],
      }),
    ),
    http.get('*/api/v1/teams/team-1/invitations', () =>
      ok({
        teamId: 'team-1', pastItems: [],
        items: [{ invitationId: 'inv-1', teamId: 'team-1', invitedUserId: 'u-c', status: 'pending', message: null, createdAt: NOW, invitedUser: { userId: 'u-c', displayName: '김초대', profileImageUrl: null } }],
      }),
    ),
    http[scenario.method](scenario.path, respond),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  server.close();
  vi.unstubAllEnvs();
  __resetNavigationHistoryForTests();
  __resetOverlayHistoryForTests();
});

async function renderMembers() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TeamMembersPageClient teamId="team-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  expect(await screen.findByRole('button', { name: '이멤버 관리' })).toBeInTheDocument();
}

describe.each(SCENARIOS)('멤버 관리 — $name 이 막힐 때', (scenario) => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면은 오류 줄 없이 다시 누를 수 있다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(scenario, () => failure(403, code, message, details));
    await renderMembers();

    await scenario.act();
    const gateDialog = await screen.findByRole('dialog', { name: modalTitle });
    fireEvent.click(within(gateDialog).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: modalTitle })).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: scenario.retryButton })).toBeEnabled());
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: scenario.serverError },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: scenario.networkError },
  ])('$label 로 실패하면 창은 뜨지 않고 화면 안에 오류 줄을 보여 준다', async ({ respond, shown }) => {
    start(scenario, respond);
    await renderMembers();

    await scenario.act();

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
  });
});
