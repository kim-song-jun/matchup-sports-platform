/**
 * 참석명단 화면의 쓰기(저장·제출·팀 번호·프리셋)가 휴대폰 인증·활동 정보 게이트에 막히면 안내 창만 뜨고,
 * 화면 안에는 같은 뜻의 오류 문구를 겹쳐 그리지 않는다. 서버·네트워크 오류는 그대로 그린다.
 * 실제 훅과 api-client 를 MSW 서버에 물려 전역 안내 창까지 함께 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TeamMatchLineupPageClient } from './lineup-client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/team-matches/tm-1/lineup',
}));

// 화면 전체를 실제 훅과 MSW 로 그려 첫 렌더가 느리다.
vi.setConfig({ testTimeout: 20_000 });

const STAMP = '2026-10-01T00:00:00.000Z';
const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];
const SERVER_ERROR_MESSAGE = '서버에서 문제가 생겼어요.';

const gated = (gate: (typeof GATES)[number]) => () =>
  HttpResponse.json({ status: 'error', statusCode: 403, code: gate.code, message: gate.message, details: gate.details, timestamp: STAMP }, { status: 403 });
const serverError = () =>
  HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: SERVER_ERROR_MESSAGE, details: null, timestamp: STAMP }, { status: 500 });
const networkDown = () => HttpResponse.error();

const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: STAMP });

const starter = (userId: string | null, displayName: string, jerseyNumber: number | null) => ({
  id: `p-${displayName}`, userId, displayName, jerseyNumber, position: null, goalkeeper: false, positionX: null, positionY: null,
});

function lineupBody(starters: ReturnType<typeof starter>[]) {
  return {
    teamMatchId: 'tm-1',
    gameId: 'game-1',
    sideId: 'side-host',
    role: 'team_manager',
    lineupId: 'lineup-1',
    revision: 2,
    state: 'DRAFT',
    editable: true,
    lockReason: null,
    version: 2,
    publicLineupAt: null,
    formation: null,
    starters,
    bench: [],
  };
}

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.resetHandlers();
  vi.unstubAllEnvs();
});
afterAll(() => server.close());

function useBaseHandlers(starters: ReturnType<typeof starter>[]) {
  server.use(
    http.get('*/api/v1/team-matches/tm-1', () =>
      ok({
        id: 'tm-1',
        teamMatchId: 'tm-1',
        title: '주말 친선 팀매치',
        sport: { sportId: 'sport-futsal', name: '풋살' },
        startsAt: new Date(Date.now() + 180 * 60_000).toISOString(),
        status: 'open',
        hostTeamId: 'team-host',
        approvedOpponentTeam: { teamId: 'team-away', name: '상대팀', applicationId: 'app-1' },
      }),
    ),
    http.get('*/api/v1/me/teams', () => ok({ items: [{ teamId: 'team-host', role: 'manager' }] })),
    http.get('*/api/v1/team-matches/tm-1/lineup', () => ok(lineupBody(starters))),
    http.get('*/api/v1/teams/team-host/members', () =>
      ok({
        items: [
          { membershipId: 'm-1', userId: 'user-1', displayName: '홍길동', role: 'member', status: 'active', jerseyNumber: 7 },
          { membershipId: 'm-2', userId: 'user-2', displayName: '김철수', role: 'member', status: 'active', jerseyNumber: 9 },
        ],
      }),
    ),
    http.get('*/api/v1/teams/team-host/unavailability', () => ok({ items: [] })),
    http.get('*/api/v1/teams/team-host/lineup-presets', () => ok({ items: [] })),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
}

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamMatchLineupPageClient teamMatchId="tm-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

async function dismissGateModal(user: ReturnType<typeof userEvent.setup>, gate: (typeof GATES)[number]) {
  expect(await screen.findByText(gate.modalTitle)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: gate.dismiss }));
  await waitFor(() => expect(screen.queryByText(gate.modalTitle)).not.toBeInTheDocument());
}

describe('참석명단 저장', () => {
  async function pressSave(user: ReturnType<typeof userEvent.setup>) {
    useBaseHandlers([starter(null, '용병', 50)]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '김철수 참석명단에 추가' }));
    await user.click(screen.getByRole('button', { name: '저장' }));
  }

  it.each(GATES)('직접 누른 [저장]이 $code 에 막히면 창만 뜨고, 창을 닫은 화면에 저장 오류 문구가 없고 다시 저장할 수 있다', async (gate) => {
    const user = userEvent.setup();
    server.use(http.put('*/api/v1/team-matches/tm-1/lineup', gated(gate)));
    await pressSave(user);
    await dismissGateModal(user, gate);

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText('변경사항을 저장하지 못했어요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('저장하지 않은 변경사항이 있어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled();
  });

  it.each([
    { label: '서버 오류', respond: serverError, shown: SERVER_ERROR_MESSAGE },
    { label: '네트워크 끊김', respond: networkDown, shown: '변경사항을 저장하지 못했어요.' },
  ])('$label 로 실패하면 창은 뜨지 않고 저장 오류 문구를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    server.use(http.put('*/api/v1/team-matches/tm-1/lineup', respond));
    await pressSave(user);

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
    expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument();
  });
});

describe('참석명단 제출', () => {
  describe('고친 내용이 있어 먼저 저장하다가 실패하면', () => {
    let submitPosts = 0;
    beforeEach(() => {
      submitPosts = 0;
      server.use(
        http.post('*/api/v1/team-matches/tm-1/lineup/submit', () => {
          submitPosts += 1;
          return ok({});
        }),
      );
    });

    async function pressSubmitWithEdit(user: ReturnType<typeof userEvent.setup>) {
      useBaseHandlers([starter('user-1', '홍길동', 7)]);
      renderPage();
      await user.click(await screen.findByRole('button', { name: '김철수 참석명단에 추가' }));
      await user.click(screen.getByRole('button', { name: '참석명단 제출하기' }));
    }

    it.each(GATES)('$code 에 막히면 창만 뜨고, 「저장 중」에 갇히지 않고 제출도 나가지 않는다', async (gate) => {
      const user = userEvent.setup();
      server.use(http.put('*/api/v1/team-matches/tm-1/lineup', gated(gate)));
      await pressSubmitWithEdit(user);
      await dismissGateModal(user, gate);

      expect(screen.queryByText('변경사항을 저장하지 못해 참석명단을 제출할 수 없어요. 다시 시도해 주세요.')).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '참석명단 제출하기' })).toBeEnabled();
      expect(submitPosts).toBe(0);
    });

    it('서버 오류로 실패하면 제출할 수 없다는 안내를 보여 주고 제출은 나가지 않는다', async () => {
      const user = userEvent.setup();
      server.use(http.put('*/api/v1/team-matches/tm-1/lineup', serverError));
      await pressSubmitWithEdit(user);

      expect(await screen.findByRole('alert')).toHaveTextContent('변경사항을 저장하지 못해 참석명단을 제출할 수 없어요. 다시 시도해 주세요.');
      expect(screen.getByRole('button', { name: '참석명단 제출하기' })).toBeEnabled();
      expect(submitPosts).toBe(0);
    });
  });
});

describe('팀 번호 바꾸기', () => {
  async function pressSaveTeamJersey(user: ReturnType<typeof userEvent.setup>) {
    useBaseHandlers([starter('user-1', '홍길동', 7)]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '홍길동 등번호 7번 바꾸기' }));
    const sheet = await screen.findByRole('dialog', { name: '홍길동 등번호' });
    await user.click(within(sheet).getByLabelText('팀 번호도 함께 바꿔요'));
    await user.clear(within(sheet).getByLabelText('등번호'));
    await user.type(within(sheet).getByLabelText('등번호'), '10');
    await user.click(within(sheet).getByRole('button', { name: '10번으로 저장' }));
    return sheet;
  }

  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 번호 시트에 오류 문구 없이 그대로 남아 다시 저장할 수 있다', async (gate) => {
    const user = userEvent.setup();
    server.use(http.patch('*/api/v1/team-memberships/m-1/jersey', gated(gate)));
    const sheet = await pressSaveTeamJersey(user);
    await dismissGateModal(user, gate);

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText('팀 번호를 바꾸지 못했어요. 이 경기만 바꾸거나 다시 시도해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: '10번으로 저장' })).toBeEnabled();
  });

  it.each([
    { label: '서버 오류', respond: serverError, shown: SERVER_ERROR_MESSAGE },
    { label: '네트워크 끊김', respond: networkDown, shown: '팀 번호를 바꾸지 못했어요. 이 경기만 바꾸거나 다시 시도해 주세요.' },
  ])('$label 로 실패하면 창은 뜨지 않고 번호 시트 안에 오류 문구를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    server.use(http.patch('*/api/v1/team-memberships/m-1/jersey', respond));
    const sheet = await pressSaveTeamJersey(user);

    expect(await within(sheet).findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
  });
});

describe('프리셋으로 저장', () => {
  async function pressSavePreset(user: ReturnType<typeof userEvent.setup>) {
    useBaseHandlers([starter('user-1', '홍길동', 7)]);
    renderPage();
    await user.click(await screen.findByRole('button', { name: '프리셋으로 저장' }));
    const dialog = await screen.findByRole('dialog', { name: '프리셋으로 저장' });
    await user.type(within(dialog).getByLabelText('프리셋 이름'), '평일 멤버');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    return dialog;
  }

  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫은 저장 창에 오류 문구 없이 다시 저장할 수 있다', async (gate) => {
    const user = userEvent.setup();
    server.use(http.post('*/api/v1/teams/team-host/lineup-presets', gated(gate)));
    const dialog = await pressSavePreset(user);
    await dismissGateModal(user, gate);

    expect(screen.queryByText(gate.message)).not.toBeInTheDocument();
    expect(screen.queryByText('프리셋을 저장하지 못했어요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '저장' })).toBeEnabled();
  });

  it.each([
    { label: '서버 오류', respond: serverError, shown: SERVER_ERROR_MESSAGE },
    { label: '네트워크 끊김', respond: networkDown, shown: '프리셋을 저장하지 못했어요.' },
  ])('$label 로 실패하면 창은 뜨지 않고 저장 창 안에 오류 문구를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    server.use(http.post('*/api/v1/teams/team-host/lineup-presets', respond));
    const dialog = await pressSavePreset(user);

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
  });
});
