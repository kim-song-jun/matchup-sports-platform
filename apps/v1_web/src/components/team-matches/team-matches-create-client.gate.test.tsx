/**
 * 팀 매치 만들기·수정·취소를 직접 눌렀다가 활동 정보·휴대폰 인증 게이트에 막히면 전역 안내 창만 뜨고,
 * 화면 안 저장 오류 배너에는 같은 뜻을 겹쳐 그리지 않는다. 그 밖의 실패는 그대로 안내한다.
 * 저장·취소 훅은 실제로 두고(MSW 로 응답), 목록·마스터 조회와 큰 폼 화면만 대신한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { writeExpiringDraft } from '@/lib/expiring-draft';
import { toKstDateString } from '@/lib/kst-calendar';
import type { TeamMatchCreateViewModel } from './team-matches.types';
import { TeamMatchCreatePageClient, TeamMatchEditPageClient } from './team-matches-create-client';
import { getTeamMatchCreateViewModel } from './team-matches.view-model';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/team-matches/new/confirm',
}));

const { teamMatchEditData } = vi.hoisted(() => ({
  // 편집 조회 결과는 참조가 안정적이어야 effect 가 무한 반복하지 않는다.
  teamMatchEditData: {
    teamMatchId: 'team-match-edit-1',
    editable: true,
    lockedReason: null,
    rulesEditable: false,
    rulesLockedReason: 'COMPETITION_CONFIG_REQUIRED' as const,
    competitionConfigVersionId: null,
    form: {
      periods: null,
      hostTeamId: 'team-1',
      sportId: 'sport-futsal',
      regionId: 'region-gangnam',
      title: '수정 중인 팀매치',
      imageUrl: null,
      startsAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      manualPlaceName: '한강 풋살장',
    },
    status: 'recruiting',
    version: 'v1',
  },
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1MyTeams: () => ({
    data: [
      {
        teamId: 'team-1',
        membershipId: 'member-1',
        name: '다이나믹 FS',
        role: 'owner',
        status: 'active',
        logoUrl: null,
        sport: { sportId: 'sport-futsal', name: '풋살' },
        region: null,
        memberCount: 14,
        canManage: true,
        canCreateTeamMatch: true,
        detailRoute: '/teams/team-1',
        manageRoute: '/teams/team-1',
      },
    ],
  }),
  useV1MasterSports: () => ({ data: [{ id: 'sport-futsal', code: 'futsal', name: '풋살', levels: [] }] }),
  useV1MasterRegions: () => ({
    data: [{
      id: 'region-seoul',
      code: 'seoul',
      name: '서울',
      parentId: null,
      level: 1,
      children: [{ id: 'region-gangnam', code: 'gangnam', name: '강남구', parentId: 'region-seoul', level: 2 }],
    }],
  }),
  useV1TeamMatchRuleOptions: () => ({
    data: {
      hostTeamId: 'team-1',
      sportId: 'sport-futsal',
      competitionConfigVersionId: 'fixture-config',
      periods: [{ code: 'FIRST_HALF', label: '전반', durationMinutes: 17, extraTime: false }, { code: 'SECOND_HALF', label: '후반', durationMinutes: 19, extraTime: false }],
      twoPeriodDefaults: [{ code: 'FIRST_HALF', label: '전반', durationMinutes: 17, extraTime: false }, { code: 'SECOND_HALF', label: '후반', durationMinutes: 19, extraTime: false }],
    },
    isLoading: false,
    isFetching: false,
    isError: false,
    isSuccess: true,
    refetch: vi.fn(),
  }),
  useV1TeamRecentVenues: () => ({ data: undefined }),
  useV1PlaceSearch: () => ({ data: undefined, error: null, isFetching: false, isError: false, refetch: vi.fn() }),
  useV1PublicKakaoMapsKey: () => ({ data: undefined }),
  useV1TeamMatchEdit: () => ({ data: teamMatchEditData, isError: false, isLoading: false }),
}));

vi.mock('./team-matches-page', () => ({
  TeamMatchCreatePageView: ({ model }: { model: TeamMatchCreateViewModel }) => {
    const form = model.form;
    if (!form) return null;
    return (
      <div>
        <button type="button" disabled={form.submitting} onClick={form.onSubmit}>{form.submitLabel ?? '팀매치 만들기'}</button>
        {form.onCancel ? <button type="button" onClick={form.onCancel}>팀매치 취소</button> : null}
        {form.error ? <p role="alert">{form.error}</p> : null}
      </div>
    );
  },
}));

const NOW = '2026-11-01T00:00:00.000Z';

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, dismiss: '나중에' },
];
const [, PHONE_GATE] = GATES;

function errorResponse(status: number, code: string, message: string, details: unknown = null) {
  return HttpResponse.json({ status: 'error', statusCode: status, code, message, details, timestamp: NOW }, { status });
}

const FAILURES = [
  { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
  { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: null },
];

let server: ReturnType<typeof setupServer>;

function start(handlers: Parameters<typeof server.use>) {
  server = setupServer(...handlers, http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })));
  server.listen({ onUnhandledRequest: 'error' });
}

function renderPage(ui: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      {ui}
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  window.localStorage.clear();
  writeExpiringDraft('teameet:v1:team-match-draft:v3', {
    ...getTeamMatchCreateViewModel('confirm').draft,
    title: '주말 팀매치',
    place: { kind: 'manual', name: '한강 풋살장' },
    date: toKstDateString(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)),
    startTime: '18:00',
    rules: { hostTeamId: 'team-1', sportId: 'sport-futsal', competitionConfigVersionId: 'fixture-config', mode: 'custom', periods: [{ durationMinutes: 17 }, { durationMinutes: 19 }], confirmed: true },
  });
});
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

describe('팀 매치 만들기', () => {
  // 활동 정보 게이트는 만들기 화면이 폼을 그리기 전에 먼저 막는다(RequireActivityProfile) — 폼까지 올 수 있는 건 휴대폰 인증 게이트다.
  it('만들기가 휴대폰 인증 게이트에 막히면 창만 뜨고, 창을 닫은 화면에는 저장 오류 안내 없이 다시 누를 수 있다', async () => {
    const user = userEvent.setup();
    start([http.post('*/api/v1/team-matches', () => errorResponse(403, PHONE_GATE.code, PHONE_GATE.message))]);
    renderPage(<TeamMatchCreatePageClient step="confirm" />);
    await user.click(await screen.findByRole('button', { name: '팀매치 만들기' }));
    await user.click(await screen.findByRole('button', { name: PHONE_GATE.dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(PHONE_GATE.message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '팀매치 만들기' })).toBeEnabled();
  });

  it.each(FAILURES)('만들기가 $label 로 실패하면 창은 뜨지 않고 화면 안에 저장 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start([http.post('*/api/v1/team-matches', respond)]);
    renderPage(<TeamMatchCreatePageClient step="confirm" />);
    await user.click(await screen.findByRole('button', { name: '팀매치 만들기' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(shown ?? '팀매치를 만들 수 없어요. 다시 시도해 주세요.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('팀 매치 수정', () => {
  it.each(GATES)('변경사항 저장이 $code 에 막히면 창만 뜨고, 창을 닫은 화면에는 저장 오류 안내 없이 다시 누를 수 있다', async ({ code, message, details, dismiss }) => {
    const user = userEvent.setup();
    start([http.patch('*/api/v1/team-matches/team-match-edit-1', () => errorResponse(403, code, message, details))]);
    renderPage(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);
    await user.click(await screen.findByRole('button', { name: '변경사항 저장' }));
    await user.click(await screen.findByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '변경사항 저장' })).toBeEnabled();
  });

  it.each(FAILURES)('변경사항 저장이 $label 로 실패하면 창은 뜨지 않고 화면 안에 저장 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start([http.patch('*/api/v1/team-matches/team-match-edit-1', respond)]);
    renderPage(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);
    await user.click(await screen.findByRole('button', { name: '변경사항 저장' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(shown ?? '팀매치를 수정할 수 없어요. 다시 시도해 주세요.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('팀 매치 취소', () => {
  async function pressCancel(user: ReturnType<typeof userEvent.setup>) {
    await user.click(await screen.findByRole('button', { name: '팀매치 취소' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '팀매치 취소' }));
  }

  it.each(GATES)('취소가 $code 에 막히면 창만 뜨고, 창을 닫은 화면에는 저장 오류 안내가 없다', async ({ code, message, details, dismiss }) => {
    const user = userEvent.setup();
    start([http.post('*/api/v1/team-matches/team-match-edit-1/cancel', () => errorResponse(403, code, message, details))]);
    renderPage(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);
    await pressCancel(user);
    await user.click(await screen.findByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each(FAILURES)('취소가 $label 로 실패하면 창은 뜨지 않고 화면 안에 저장 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start([http.post('*/api/v1/team-matches/team-match-edit-1/cancel', respond)]);
    renderPage(<TeamMatchEditPageClient teamMatchId="team-match-edit-1" />);
    await pressCancel(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(shown ?? '팀매치를 취소할 수 없어요. 다시 시도해 주세요.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
