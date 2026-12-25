/**
 * 팀 상세 히어로 버튼 — 실제 훅이 MSW 서버에 보내는 쓰기(가입 신청·신청 취소·팀 채팅)가
 * 활동 정보·휴대폰 인증 게이트에 막힐 때, 전역 안내 창만 뜨고 히어로에는 같은 뜻의 안내가 겹치지 않는지 본다.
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
import { TeamDetailPageClient } from './teams-client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/teams/team-1',
}));

const NOW = '2026-10-01T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

type Scenario = {
  name: string;
  role: 'none' | 'member';
  joinState: 'none' | 'requested';
  eligibility: Record<string, unknown>;
  path: string;
  button: string;
  confirm?: string;
  networkError: string;
};

const SCENARIOS: Scenario[] = [
  {
    name: '가입 신청', role: 'none', joinState: 'none',
    eligibility: { eligible: true, joinState: 'none', message: '' },
    path: '*/api/v1/teams/team-1/join-applications', button: '가입 신청', confirm: '신청하기',
    networkError: '가입 신청을 보내지 못했어요. 잠시 후 다시 시도해 주세요.',
  },
  {
    name: '신청 취소', role: 'none', joinState: 'requested',
    eligibility: { eligible: false, joinState: 'requested', applicationId: 'application-7', message: '승인을 기다리고 있어요.', requestedAt: null },
    path: '*/api/v1/team-join-applications/application-7/withdraw', button: '신청 취소',
    networkError: '가입 신청을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.',
  },
  {
    name: '팀 채팅', role: 'member', joinState: 'none',
    eligibility: { eligible: false, joinState: 'member', message: '' },
    path: '*/api/v1/chat/rooms/resolve', button: '팀 채팅',
    networkError: '팀 채팅을 열지 못했어요. 잠시 후 다시 시도해 주세요.',
  },
];

/** 팀 상세 응답에 덧붙일 값(모집 띠 테스트가 recruitment 를 싣는다). */
let detailExtra: Record<string, unknown> = {};

function teamDetail(scenario: Scenario) {
  return {
    ...detailExtra,
    teamId: 'team-1', name: '성수 풋살 크루', status: 'active', visibility: 'public',
    sport: { sportId: 'sport-futsal', name: '풋살', code: 'futsal' },
    region: { regionId: 'region-seoul', name: '서울', parentName: null },
    joinPolicy: 'approval_required', membersVisibilityEnabled: true, canViewMembers: true,
    profile: {
      logoUrl: null, coverImageUrl: null, introduction: '', activityAreaText: null, activityDays: [], activityFrequency: null,
      activityTimeSlots: [], activityTypes: [], activityMemo: null, activitySummary: null, skillLevelText: null,
      genderRule: '성별 무관', joinPolicy: 'approval_required', memberGoalCount: 20,
    },
    owner: { userId: 'user-owner', displayName: '김도윤', profileImageUrl: null },
    membersPreview: [], memberCount: 7, managerCount: 1, trust: { trustState: 'none', score: null },
    createdAt: '2025-01-01T00:00:00.000Z',
    viewer: {
      role: scenario.role, membershipId: scenario.role === 'member' ? 'm-me' : null, joinState: scenario.joinState,
      canRequestJoin: scenario.role === 'none', disabledReason: null, manageRoute: null,
    },
  };
}

let server: ReturnType<typeof setupServer>;

/** 팀 채팅은 열자마자 자동으로 한 번 더 같은 경로를 부른다 — 첫 요청만 통과시켜 눌러서 보낸 요청만 막는다. */
function start(scenario: Scenario, respond: Parameters<typeof http.post>[1]) {
  let writes = 0;
  const write = scenario.path.endsWith('/chat/rooms/resolve')
    ? http.post(scenario.path, (info) => {
        writes += 1;
        return writes === 1 ? ok({ roomId: 'room-1', route: '/chat/room-1' }) : respond(info);
      })
    : http.post(scenario.path, respond);
  server = setupServer(
    http.get('*/api/v1/auth/me', () => ok({ user: { id: 'u-me', onboardingStatus: 'completed', authProviders: ['email'] }, verification: { phoneVerified: true } })),
    http.get('*/api/v1/teams/team-1', () => ok(teamDetail(scenario))),
    http.get('*/api/v1/teams/team-1/join-eligibility', () => ok(scenario.eligibility)),
    http.get('*/api/v1/teams/team-1/competition-entries', () => ok({ teamId: 'team-1', items: [] })),
    http.get('*/api/v1/team-matches', () => ok({ items: [], pageInfo: { nextCursor: null, hasNext: false } })),
    http.get('*/api/v1/league-matches', () => ok({ items: [], pageInfo: { nextCursor: null, hasNext: false } })),
    http.get('*/api/v1/tournaments', () => ok({ items: [], pageInfo: { nextCursor: null, hasNext: false } })),
    http.get('*/api/v1/me/teams', () => ok([])),
    http.get('*/api/v1/teams/team-1/reviews', () => ok({ bySport: [] })),
    http.get('*/api/v1/teams/team-1/upcoming-games', () => ok({ items: [] })),
    http.get('*/api/v1/teams/team-1/internal-matches', () => ok({ items: [], hasMore: false })),
    http.get('*/api/v1/teams/team-1/schedules', () => ok({ items: [], pageInfo: { nextCursor: null, hasNext: false } })),
    write,
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  Element.prototype.scrollIntoView = vi.fn();
  window.history.replaceState(null, '', '/teams/team-1');
});

afterEach(() => {
  detailExtra = {};
  cleanup();
  server.close();
  vi.unstubAllEnvs();
  __resetNavigationHistoryForTests();
  __resetOverlayHistoryForTests();
});

async function pressHeroButton(scenario: Scenario) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TeamDetailPageClient teamId="team-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  const [button] = await screen.findAllByRole('button', { name: scenario.button });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  if (scenario.confirm) fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: scenario.confirm }));
}

const heroMessage = () => document.querySelector('.tm-team-hero-message');

describe.each(SCENARIOS)('팀 상세 — $name 이 막힐 때', (scenario) => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 히어로는 안내 없이 버튼을 다시 보여 준다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(scenario, () => failure(403, code, message, details));
    await pressHeroButton(scenario);

    const gateDialog = await screen.findByRole('dialog', { name: modalTitle });
    fireEvent.click(within(gateDialog).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: modalTitle })).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(heroMessage()).toBeNull();
    await waitFor(() => expect(screen.getAllByRole('button', { name: scenario.button })[0]).toBeEnabled());
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: scenario.networkError },
  ])('$label 로 실패하면 창은 뜨지 않고 히어로에 안내를 보여 준다', async ({ respond, shown }) => {
    start(scenario, respond);
    await pressHeroButton(scenario);

    await waitFor(() => expect(heroMessage()).toHaveTextContent(shown));
    expect(screen.queryByRole('dialog', { name: '1가지가 더 필요해요' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '휴대폰 본인인증이 필요해요' })).not.toBeInTheDocument();
  });
});

// The join funnel's start event must only sit on the button while it actually starts a join.
describe('팀 상세 — 히어로 버튼의 클릭 이름표', () => {
  it.each([
    { scenario: SCENARIOS[0], ga: 'team_join_start', option: 'signed_in' },
    { scenario: SCENARIOS[1], ga: null, option: null },
    { scenario: SCENARIOS[2], ga: 'detail_chat', option: null },
  ])('$scenario.name 버튼은 data-ga=$ga', async ({ scenario, ga, option }) => {
    start(scenario, () => ok({}));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamDetailPageClient teamId="team-1" />
      </QueryClientProvider>,
    );
    const buttons = await screen.findAllByRole('button', { name: scenario.button });
    await waitFor(() => expect(buttons[0]).toBeEnabled());
    for (const button of buttons) {
      expect(button.getAttribute('data-ga')).toBe(ga);
      expect(button.getAttribute('data-ga-option')).toBe(option);
    }
  });
});

// 팀원 모집 띠는 가입하지 않은 사람에게만 보이고, 목록 타일에서 잘린 한 줄 소개 전문과 나이대를 담는다(2026-12-21 사용자 결정).
describe('팀 상세 — 팀원 모집 띠', () => {
  const message = '주말 아침 강서구에서 같이 뛸 아라 피보 한 분씩 구해요 초보도 환영이에요';
  const renderDetail = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamDetailPageClient teamId="team-1" />
      </QueryClientProvider>,
    );
  };
  beforeEach(() => {
    detailExtra = { recruitment: { positions: [], ageGroups: ['20s', '30s'], message, startedAt: '2026-12-01T03:00:00.000Z', endsAt: '2026-12-30T03:00:00.000Z', applicantCount: 2 } };
  });

  it('가입하지 않은 사람은 나이대·지원 수와 한 줄 소개 전문을 본다', async () => {
    start(SCENARIOS[0], () => ok({}));
    renderDetail();
    const [strip] = await screen.findAllByRole('region', { name: '팀원 모집' });
    expect(strip).toHaveTextContent('포지션 무관 · 20~30대 · 2명 지원');
    expect(within(strip).getByText(message)).toHaveClass('tm-team-recruit-strip-message');
  });

  it('팀장·매니저는 예전처럼 한 줄만 보고, 누르면 가입 신청 관리로 간다', async () => {
    start({ ...SCENARIOS[2], role: 'manager' as Scenario['role'] }, () => ok({}));
    renderDetail();
    const link = await screen.findAllByRole('link', { name: /가입 신청 관리로 가기/ });
    expect(link[0]).toHaveAttribute('href', '/teams/team-1/members?tab=requests');
    const strip = screen.getAllByRole('region', { name: '팀원 모집' })[0];
    expect(strip).toHaveTextContent('포지션 무관 · 2명 지원');
    expect(strip).not.toHaveTextContent('20~30대');
    expect(strip).not.toHaveTextContent(message);
  });

  it('팀원에게는 띠가 없다', async () => {
    start(SCENARIOS[2], () => ok({}));
    renderDetail();
    await screen.findAllByRole('button', { name: SCENARIOS[2].button });
    expect(screen.queryByRole('region', { name: '팀원 모집' })).not.toBeInTheDocument();
  });
});
