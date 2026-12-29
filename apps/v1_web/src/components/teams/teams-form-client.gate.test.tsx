/**
 * 팀 만들기·수정 저장 — 실제 훅이 MSW 서버에 보내는 쓰기가 활동 정보·휴대폰 인증 게이트에 막힐 때,
 * 전역 안내 창만 뜨고 폼 위의 오류 카드에는 같은 뜻이 겹치지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { __resetNavigationHistoryForTests, installNavigationHistory } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { walkToLastStep } from '@/test/team-create-wizard';
import { TeamCreatePageClient, TeamEditPageClient } from './teams-form-client';

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ ...nav, prefetch: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const NOW = '2026-10-01T00:00:00.000Z';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

const teamDetail = {
  teamId: 'gate-team', name: '게이트 시험 팀', sport: { sportId: 'sport-futsal', name: '풋살' },
  region: { regionId: 'region-seoul', name: '서울', parentName: null },
  profile: {
    logoUrl: null, coverImageUrl: null, introduction: '원래 소개', activityAreaText: null,
    activityDays: [], activityFrequency: null, activityTimeSlots: [], activityTypes: [], activityMemo: null,
    genderRule: '성별 무관', memberGoalCount: 20, joinPolicy: 'approval_required',
    levelLabel: null, skillLevelText: null, minLevel: null, maxLevel: null,
  },
  memberCount: 3, membersVisibilityEnabled: false, version: 'version-1', viewer: { role: 'owner' },
};

type Surface = {
  name: string;
  url: string;
  method: 'post' | 'patch';
  path: string;
  open: () => Promise<void>;
  submit: string;
  /** 저장이 거절됐을 때 폼 위에 뜨는 오류 카드의 제목. */
  cardTitle: string;
  networkError: string;
};

const SURFACES: Surface[] = [
  {
    name: '팀 만들기', url: '/teams/new', method: 'post', path: '*/api/v1/teams', submit: '팀 만들기', cardTitle: '만들 수 없어요',
    networkError: '팀을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
    // 4단계 화면이라 마지막 단계까지 필수 항목을 채워 간다.
    open: () => walkToLastStep({ name: '게이트 새 팀' }),
  },
  {
    name: '팀 수정', url: '/teams/gate-team/edit', method: 'patch', path: '*/api/v1/teams/gate-team', submit: '저장', cardTitle: '저장할 수 없어요',
    networkError: '팀 정보를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.',
    open: async () => {
      const introduction = await screen.findByRole('textbox', { name: '팀 소개' });
      await waitFor(() => expect(introduction).toHaveValue('원래 소개'));
      // 바꾼 것이 있어야 저장이 눌린다.
      fireEvent.change(introduction, { target: { value: '고친 소개' } });
    },
  },
];

let server: ReturnType<typeof setupServer>;

function start(surface: Surface, writeResponse: Parameters<typeof http.post>[1]) {
  server = setupServer(
    http.get('*/api/v1/master/sports', () => ok([{ id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] }])),
    http.get('*/api/v1/master/regions', () => ok([{ id: 'region-seoul', name: '서울', parentId: null, level: 1 }])),
    http.get('*/api/v1/me/profile', () => ok({ regions: [] })),
    http.get('*/api/v1/teams/name-availability', () => ok({ available: true })),
    http.get('*/api/v1/teams/gate-team', () => ok(teamDetail)),
    http[surface.method](surface.path, writeResponse),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

async function openForm(surface: Surface) {
  __resetNavigationHistoryForTests();
  window.history.replaceState({}, '', surface.url);
  installNavigationHistory();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      {surface.method === 'post' ? <TeamCreatePageClient /> : <TeamEditPageClient teamId="gate-team" />}
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  await surface.open();
}

function submit(surface: Surface) {
  fireEvent.click(screen.getAllByRole('button', { name: surface.submit })[0]);
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  cleanup();
  server.close();
  vi.unstubAllEnvs();
  __resetNavigationHistoryForTests();
  __resetOverlayHistoryForTests();
  nav.push.mockClear();
});

describe.each(SURFACES)('$name — 저장 요청이 막힐 때', (surface) => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 폼은 오류 카드 없이 버튼을 다시 보여 준다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(surface, () => failure(403, code, message, details));
    await openForm(surface);
    submit(surface);

    expect(await screen.findByText(modalTitle)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByText(surface.cardTitle)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: surface.submit })[0]).toBeEnabled();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: surface.networkError },
  ])('$label 로 실패하면 창은 뜨지 않고 폼 위에 오류 카드를 보여 준다', async ({ respond, shown }) => {
    start(surface, respond);
    await openForm(surface);
    submit(surface);

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.getByText(surface.cardTitle)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
