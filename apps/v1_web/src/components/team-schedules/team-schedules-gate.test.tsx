/**
 * 팀 일정 쓰기(참석 응답·대신 표시·취소·완료·용병 모집·신청 승인·일정 만들기/수정) — 실제 훅이 MSW 서버에 보내는 요청이
 * 활동 정보·휴대폰 인증 게이트에 막힐 때, 전역 안내 창만 뜨고 화면 안에는 같은 뜻의 오류가 겹치지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import type { V1TeamDetail, V1TeamScheduleDetail } from '@/types/api';
import { TeamScheduleDetailPageClient, TeamScheduleFormPageClient } from './team-schedules-client';

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/teams/gate-team/schedules/gate-schedule',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ ...nav, prefetch: vi.fn() }),
}));

const TEAM_ID = 'gate-team';
const SCHEDULE_ID = 'gate-schedule';
const SCHEDULE_API = `*/api/v1/teams/${TEAM_ID}/schedules/${SCHEDULE_ID}`;
const NOW = '2026-10-01T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

type Role = 'none' | 'member' | 'manager';

function teamDetail(role: Role): V1TeamDetail {
  return {
    teamId: TEAM_ID, name: '게이트 시험 팀', status: 'active', visibility: 'public',
    sport: { sportId: 'sport-futsal', name: '풋살' }, region: { regionId: 'region-seoul', name: '서울', parentName: null },
    joinPolicy: 'approval_required', membersVisibilityEnabled: true, canViewMembers: true,
    profile: {
      logoUrl: null, coverImageUrl: null, introduction: '', activityAreaText: null,
      activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [], activityMemo: null,
      activitySummary: null, skillLevelText: null, genderRule: '성별 무관', joinPolicy: 'approval_required', memberGoalCount: 20,
    },
    owner: { userId: 'user-owner', displayName: '합성 팀장', profileImageUrl: null },
    membersPreview: [], memberCount: 7, managerCount: 1, trust: { trustState: 'sample', score: null },
    viewer: { role, membershipId: role === 'none' ? null : 'membership-me', joinState: role === 'none' ? 'none' : 'active', canRequestJoin: false, disabledReason: null, manageRoute: null },
  } as unknown as V1TeamDetail;
}

const recruitment = (state: 'OPEN' | 'CLOSED' = 'OPEN') => ({
  id: 'recruitment-1', scheduleId: SCHEDULE_ID, slots: 2, closesAt: '2030-01-09T01:00:00Z', note: null,
  visibility: 'PUBLIC' as const, state, version: 1, applicantCount: 1, approvedCount: 0,
});

function scheduleDetail(overrides: Partial<V1TeamScheduleDetail> = {}): V1TeamScheduleDetail {
  return {
    id: SCHEDULE_ID, title: '게이트 시험 훈련', type: 'TRAINING',
    startAt: '2030-01-10T01:00:00Z', endAt: '2030-01-10T02:00:00Z', timezone: 'Asia/Seoul',
    capacity: null, rsvpDeadlineAt: null, visibility: 'TEAM', state: 'SCHEDULED', version: 1,
    teamMatchId: null, linkedMatch: null, matchConfirmed: null, goingCount: 0, waitlistedCount: 0,
    cancelReason: null, cancelledAt: null, guestRecruitment: null, myAttendance: null, attendees: null,
    ...overrides,
  };
}

type Scenario = {
  name: string;
  role: Role;
  schedule?: Partial<V1TeamScheduleDetail>;
  page: 'detail' | 'create' | 'edit';
  method: 'post' | 'put' | 'patch';
  path: string;
  /** 쓰기 요청 직전까지 화면을 이끈다. 마지막 클릭은 `fire` 가 한다. */
  prepare?: () => Promise<void>;
  fire: () => unknown;
  /** 요청이 끝난 뒤에도 다시 누를 수 있어야 하는 컨트롤. */
  retry: () => HTMLElement;
  networkError: string;
};

const SCENARIOS: Scenario[] = [
  {
    name: '내 참석 응답', role: 'member', page: 'detail', method: 'put', path: `${SCHEDULE_API}/attendance/me`,
    fire: () => fireEvent.click(screen.getByRole('button', { name: '참석' })),
    retry: () => screen.getByRole('button', { name: '참석' }),
    networkError: '참석 여부를 바꾸지 못했어요.',
  },
  {
    name: '팀원 대신 참석 표시', role: 'manager', page: 'detail', method: 'put', path: `${SCHEDULE_API}/attendance/user-other`,
    schedule: {
      attendees: [
        { userId: 'user-me', nickname: '나', profileImageUrl: null, status: 'GOING', waitlistPosition: null },
        { userId: 'user-other', nickname: '다른팀원', profileImageUrl: null, status: 'NO_RESPONSE', waitlistPosition: null },
      ],
    },
    fire: () => fireEvent.click(screen.getByRole('button', { name: /다른팀원.*대신 표시/ })),
    retry: () => screen.getByRole('button', { name: /다른팀원.*대신 표시/ }),
    networkError: '참석을 대신 표시하지 못했어요.',
  },
  {
    name: '일정 취소', role: 'manager', page: 'detail', method: 'post', path: `${SCHEDULE_API}/cancel`,
    prepare: async () => {
      fireEvent.click(await screen.findByRole('button', { name: '일정 취소' }));
      fireEvent.change(await screen.findByRole('textbox', { name: /취소 사유/ }), { target: { value: '우천 취소' } });
    },
    fire: () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '일정 취소' })),
    retry: () => within(screen.getByRole('dialog')).getByRole('button', { name: '일정 취소' }),
    networkError: '일정을 취소하지 못했어요.',
  },
  {
    name: '일정 완료 처리', role: 'manager', page: 'detail', method: 'post', path: `${SCHEDULE_API}/complete`,
    schedule: { startAt: '2020-01-10T01:00:00Z', endAt: '2020-01-10T02:00:00Z' },
    fire: () => fireEvent.click(screen.getByRole('button', { name: '완료 처리' })),
    retry: () => screen.getByRole('button', { name: '완료 처리' }),
    networkError: '일정을 완료 처리하지 못했어요.',
  },
  {
    name: '용병 모집 열기', role: 'manager', page: 'detail', method: 'post', path: `${SCHEDULE_API}/guest-recruitment`,
    fire: () => fireEvent.click(screen.getByRole('button', { name: '용병 모집 열기' })),
    retry: () => screen.getByRole('button', { name: '용병 모집 열기' }),
    networkError: '용병 모집을 열지 못했어요.',
  },
  {
    name: '용병 모집 마감', role: 'manager', page: 'detail', method: 'patch', path: `${SCHEDULE_API}/guest-recruitment`,
    schedule: { guestRecruitment: recruitment() },
    fire: () => fireEvent.click(screen.getByRole('button', { name: '모집 마감' })),
    retry: () => screen.getByRole('button', { name: '모집 마감' }),
    networkError: '모집 상태를 바꾸지 못했어요.',
  },
  {
    name: '용병 모집 정보 저장', role: 'manager', page: 'detail', method: 'patch', path: `${SCHEDULE_API}/guest-recruitment`,
    schedule: { guestRecruitment: recruitment() },
    prepare: async () => {
      fireEvent.click(await screen.findByRole('button', { name: '모집 정보 수정' }));
    },
    fire: () => fireEvent.click(screen.getByRole('button', { name: '저장' })),
    retry: () => screen.getByRole('button', { name: '저장' }),
    networkError: '모집 정보를 저장하지 못했어요.',
  },
  {
    name: '용병 신청 승인', role: 'manager', page: 'detail', method: 'patch', path: `${SCHEDULE_API}/guest-recruitment/applications/application-1`,
    schedule: { guestRecruitment: recruitment() },
    prepare: async () => {
      await screen.findByRole('button', { name: '지원자님 신청 승인' });
    },
    fire: () => fireEvent.click(screen.getByRole('button', { name: '지원자님 신청 승인' })),
    retry: () => screen.getByRole('button', { name: '지원자님 신청 승인' }),
    networkError: '승인하지 못했어요.',
  },
  {
    name: '용병으로 신청', role: 'none', page: 'detail', method: 'post', path: `${SCHEDULE_API}/guest-recruitment/applications`,
    schedule: { visibility: 'PUBLIC', guestRecruitment: recruitment() },
    prepare: async () => {
      fireEvent.change(await screen.findByRole('textbox', { name: /표시 이름/ }), { target: { value: '용병 지원' } });
    },
    fire: () => fireEvent.click(screen.getByRole('button', { name: '신청하기' })),
    retry: () => screen.getByRole('button', { name: '신청하기' }),
    networkError: '신청하지 못했어요.',
  },
  {
    name: '일정 만들기', role: 'manager', page: 'create', method: 'post', path: `*/api/v1/teams/${TEAM_ID}/schedules`,
    prepare: async () => {
      fireEvent.change(await screen.findByRole('textbox', { name: '제목' }), { target: { value: '새 훈련' } });
      fireEvent.change(screen.getByLabelText('시작 시각'), { target: { value: '2030-01-10T10:00' } });
      fireEvent.change(screen.getByLabelText('종료 시각'), { target: { value: '2030-01-10T11:00' } });
    },
    fire: async () => {
      fireEvent.click(screen.getByRole('button', { name: '일정 만들기' }));
      fireEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));
    },
    retry: () => screen.getByRole('button', { name: '일정 만들기' }),
    networkError: '일정을 만들지 못했어요.',
  },
  {
    name: '일정 수정 저장', role: 'manager', page: 'edit', method: 'patch', path: SCHEDULE_API,
    prepare: async () => {
      await waitFor(() => expect(screen.getByRole('textbox', { name: '제목' })).toHaveValue('게이트 시험 훈련'));
    },
    fire: () => fireEvent.click(screen.getByRole('button', { name: '저장' })),
    retry: () => screen.getByRole('button', { name: '저장' }),
    networkError: '일정을 저장하지 못했어요.',
  },
];

let server: ReturnType<typeof setupServer>;

function start(scenario: Scenario, writeResponse: Parameters<typeof http.post>[1]) {
  server = setupServer(
    http.get(`*/api/v1/teams/${TEAM_ID}`, () => ok(teamDetail(scenario.role))),
    http.get(SCHEDULE_API, () => ok(scheduleDetail(scenario.schedule))),
    http.get(`${SCHEDULE_API}/guest-recruitment/applications`, () =>
      ok({ items: [{ applicationId: 'application-1', displayName: '지원자', note: null, state: 'PENDING' }] })),
    http.get('*/api/v1/auth/me', () => ok({ user: { id: 'user-me', displayName: '나' } })),
    http[scenario.method](scenario.path, writeResponse),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

async function open(scenario: Scenario) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      {scenario.page === 'detail' ? <TeamScheduleDetailPageClient teamId={TEAM_ID} scheduleId={SCHEDULE_ID} /> : null}
      {scenario.page === 'create' ? <TeamScheduleFormPageClient teamId={TEAM_ID} /> : null}
      {scenario.page === 'edit' ? <TeamScheduleFormPageClient teamId={TEAM_ID} scheduleId={SCHEDULE_ID} /> : null}
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(screen.queryByText('불러오는 중…')).not.toBeInTheDocument());
  if (scenario.page === 'detail') await screen.findByText('게이트 시험 훈련', { selector: 'div' });
  await scenario.prepare?.();
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  cleanup();
  server.close();
  vi.unstubAllEnvs();
  nav.push.mockClear();
});

describe.each(SCENARIOS)('$name — 요청이 막힐 때', (scenario) => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 화면은 오류 없이 다시 누를 수 있다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(scenario, () => failure(403, code, message, details));
    await open(scenario);
    await scenario.fire();

    const title = await screen.findByText(modalTitle);
    const modal = title.closest<HTMLElement>('[role="dialog"]');
    expect(modal).not.toBeNull();
    fireEvent.click(within(modal!).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByText(modalTitle)).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByText(scenario.networkError)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(scenario.retry()).toBeEnabled();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: scenario.networkError },
  ])('$label 로 실패하면 창은 뜨지 않고 화면 안에 오류를 보여 준다', async ({ respond, shown }) => {
    start(scenario, respond);
    await open(scenario);
    await scenario.fire();

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
    expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument();
  });
});
