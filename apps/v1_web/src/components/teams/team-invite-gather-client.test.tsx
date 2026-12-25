/**
 * 멤버 모으기(Task 180 G12 B-2) — 실제 훅이 MSW 상태형 서버에 보내는 요청과 그 결과 화면을 본다.
 * 링크가 없으면 한 번만 만들고, 재발급은 확인 창을 거치며, 여러 명 초대는 못 찾은 사람만 다시 고치게 남긴다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import type { V1TeamInviteLink } from '@/types/api';
import { createV1TeamInviteLinkMswHandlers, inviteLinkToken, TEAM_INVITE_LINK_MSW } from '@/test/msw/team-invite-link-handlers';
import { TeamInviteGatherPageClient } from './team-invite-gather-client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => `/teams/${TEAM_INVITE_LINK_MSW.teamId}/invite`,
}));

const { teamId, teamName } = TEAM_INVITE_LINK_MSW;
const LINK = `/api/v1/teams/${teamId}/invite-link`;

let server: ReturnType<typeof setupServer>;
let mock: ReturnType<typeof createV1TeamInviteLinkMswHandlers>;
/** 보낸 초대·지난 초대 목록 — 테스트마다 start() 가 비운다. */
let invitationList: { items: unknown[]; pastItems: unknown[] } = { items: [], pastItems: [] };
const invitation = (id: string, name: string) => ({
  invitationId: id, teamId, invitedUserId: `u-${id}`, status: 'pending', message: null, createdAt: '2026-10-01T06:24:58.000Z',
  invitedUser: { userId: `u-${id}`, displayName: name, profileImageUrl: null },
});

/** true 면 멤버 수가 정원(24)과 같아진다. 테스트마다 start() 가 되돌린다. */
let teamFull = false;

function teamDetail(role: string) {
  return {
    teamId,
    name: teamName,
    memberCount: teamFull ? 24 : 1,
    profile: { memberGoalCount: 24, logoUrl: null },
    viewer: { role, membershipId: 'mem-me', joinState: role === 'none' ? 'none' : 'member', canRequestJoin: false, disabledReason: null, manageRoute: null },
  };
}

function start(role: string, init: Parameters<typeof createV1TeamInviteLinkMswHandlers>[0] = {}, invitations: typeof invitationList = { items: [], pastItems: [] }) {
  invitationList = invitations;
  teamFull = false;
  mock = createV1TeamInviteLinkMswHandlers(init);
  server = setupServer(
    http.get(`*/api/v1/teams/${teamId}`, () => HttpResponse.json({ status: 'success', data: teamDetail(role) })),
    ...mock.handlers,
    http.get(`*/api/v1/teams/${teamId}/invitations`, () =>
      HttpResponse.json({ status: 'success', data: { teamId, ...invitationList }, timestamp: '2026-10-01T00:00:00.000Z' }),
    ),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

// jsdom 에는 scrollIntoView 가 없다 — 호출 대상과 인자만 본다.
const scrollIntoView = vi.fn();
const originalScrollIntoView = Element.prototype.scrollIntoView;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  scrollIntoView.mockClear();
  Element.prototype.scrollIntoView = scrollIntoView;
});
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Element.prototype.scrollIntoView = originalScrollIntoView;
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <TeamInviteGatherPageClient teamId={teamId} />
    </QueryClientProvider>,
  );
}

const linkPosts = () => mock.state.requests.filter((r) => r.method === 'POST' && r.path.startsWith(LINK));
const expectedUrl = (n: number) => `${window.location.origin}/invite/${inviteLinkToken(n)}`;

describe('초대 링크', () => {
  it('링크가 없으면 한 번만 만들어 보여 주고, 복사하면 클립보드에 그 주소가 들어간다', async () => {
    const user = userEvent.setup();
    start('owner');
    renderPage();

    expect(await screen.findByRole('textbox', { name: '초대 링크' })).toHaveValue(expectedUrl(1));
    expect(linkPosts().map((r) => r.path)).toEqual([LINK]);
    expect(screen.getByText(/가입 신청으로 접수돼요 · 새 링크로 바꾸기 전까지 계속 쓸 수 있어요/)).toBeInTheDocument();
    expect(screen.queryByText(/까지 쓸 수 있어요/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '복사' }));
    await expect(navigator.clipboard.readText()).resolves.toBe(expectedUrl(1));
    expect(await screen.findByText('초대 링크를 복사했어요.')).toBeInTheDocument();
  });

  it('클립보드가 거절하면 링크 글자를 선택해 두고 직접 복사하라고 알린다', async () => {
    const user = userEvent.setup();
    start('manager');
    renderPage();
    const input = (await screen.findByRole('textbox', { name: '초대 링크' })) as HTMLInputElement;
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'));

    await user.click(screen.getByRole('button', { name: '복사' }));
    expect(await screen.findByText('복사하지 못했어요. 링크를 선택해 두었으니 직접 복사해 주세요.')).toBeInTheDocument();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, expectedUrl(1).length]);
  });

  it('살아 있는 링크가 있으면 새로 만들지 않고, 재발급은 확인 창에서 동의해야 바뀐다', async () => {
    const user = userEvent.setup();
    const active: V1TeamInviteLink = { teamId, status: 'active', token: inviteLinkToken(7), expiresAt: '2026-10-08T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' };
    start('owner', { link: active });
    renderPage();
    expect(await screen.findByRole('textbox', { name: '초대 링크' })).toHaveValue(`${window.location.origin}/invite/${inviteLinkToken(7)}`);
    expect(linkPosts()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: '새 링크로 바꾸기' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('이미 보낸 링크로는 더 이상 가입 신청을 받지 못해요.');
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(linkPosts()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: '새 링크로 바꾸기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '새 링크 만들기' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: '초대 링크' })).toHaveValue(expectedUrl(1)));
    expect(linkPosts().map((r) => r.path)).toEqual([`${LINK}/reissue`]);
  });

  it('만료를 없애기 전의 옛 링크가 남아 있어도 만료 안내 없이 없는 링크처럼 한 번만 새로 만든다', async () => {
    const expired: V1TeamInviteLink = { teamId, status: 'expired', token: null, expiresAt: '2026-09-30T03:00:00.000Z', createdAt: '2026-09-23T03:00:00.000Z' };
    start('owner', { link: expired });
    renderPage();

    expect(await screen.findByRole('textbox', { name: '초대 링크' })).toHaveValue(expectedUrl(1));
    expect(screen.queryByText(/만료됐어요/)).not.toBeInTheDocument();
    expect(linkPosts().map((r) => r.path)).toEqual([LINK]);
  });

  it.each([
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요' },
  ])('자동으로 만드는 요청이 $code 에 막히면 오류 안내도 창도 없이 「아직 링크가 없어요」만 보여 주고, 직접 누른 「새 링크 만들기」가 막히면 창을 띄운다', async ({ code, message, details, modalTitle }) => {
    const user = userEvent.setup();
    start('owner');
    let attempts = 0;
    server.use(
      http.post(`*/api/v1/teams/${teamId}/invite-link`, () => {
        attempts += 1;
        return HttpResponse.json(
          { status: 'error', statusCode: 403, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 403 },
        );
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamInviteGatherPageClient teamId={teamId} />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </QueryClientProvider>,
    );

    expect(await screen.findByText('아직 초대 링크가 없어요.')).toBeInTheDocument();
    expect(attempts).toBe(1);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByText('링크를 준비하고 있어요…')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '새 링크 만들기' }));

    expect(await screen.findByText(modalTitle)).toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it.each([
    { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
    { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
  ])('직접 누른 「새 링크 만들기」가 $code 에 막히면 창만 뜨고, 창을 닫은 카드는 오류 안내 없이 「아직 링크가 없어요」와 버튼만 남는다', async ({ code, message, details, modalTitle, dismiss }) => {
    const user = userEvent.setup();
    start('owner');
    server.use(
      http.post(`*/api/v1/teams/${teamId}/invite-link`, () =>
        HttpResponse.json(
          { status: 'error', statusCode: 403, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 403 },
        ),
      ),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamInviteGatherPageClient teamId={teamId} />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole('button', { name: '새 링크 만들기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: '새 링크 만들기' })).toBeEnabled());

    expect(screen.queryByText(modalTitle)).not.toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('아직 초대 링크가 없어요.')).toBeInTheDocument();
  });

  it('자동 만들기가 서버 오류로 실패한 뒤 다시 누른 「새 링크 만들기」가 게이트에 막혀도 「링크를 준비하고 있어요」에 갇히지 않고 안내 한 줄과 버튼을 보여 준다', async () => {
    const user = userEvent.setup();
    start('owner');
    let attempts = 0;
    server.use(
      http.post(`*/api/v1/teams/${teamId}/invite-link`, () => {
        attempts += 1;
        return attempts === 1
          ? HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' }, { status: 500 })
          : HttpResponse.json(
              { status: 'error', statusCode: 403, code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, timestamp: '2026-10-01T00:00:00.000Z' },
              { status: 403 },
            );
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamInviteGatherPageClient teamId={teamId} />
        <ActivityProfileRequiredModal />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('서버에서 문제가 생겼어요.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '새 링크 만들기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '다음에 할게요' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(await screen.findByText('아직 초대 링크가 없어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '새 링크 만들기' })).toBeEnabled();
    expect(screen.queryByText('링크를 준비하고 있어요…')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it('살아 있는 링크를 새로 바꾸려다 게이트에 막혀도 오류 안내를 겹쳐 그리지 않고 지금 링크를 그대로 보여 준다', async () => {
    const user = userEvent.setup();
    const active: V1TeamInviteLink = { teamId, status: 'active', token: inviteLinkToken(7), expiresAt: '2026-10-08T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' };
    start('owner', { link: active });
    server.use(
      http.post(`*/api/v1/teams/${teamId}/invite-link/reissue`, () =>
        HttpResponse.json(
          { status: 'error', statusCode: 403, code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 403 },
        ),
      ),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamInviteGatherPageClient teamId={teamId} />
        <ActivityProfileRequiredModal />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole('button', { name: '새 링크로 바꾸기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '새 링크 만들기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '다음에 할게요' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: '새 링크로 바꾸기' })).toBeEnabled());

    expect(screen.queryByText('활동하려면 정보를 먼저 입력해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '초대 링크' })).toHaveValue(`${window.location.origin}/invite/${inviteLinkToken(7)}`);
  });

  it.each([
    { label: '서버 오류', respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' }, { status: 500 }), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '초대 링크를 만들지 못했어요.' },
  ])('직접 누른 「새 링크 만들기」가 $label 로 실패하면 창은 뜨지 않고 카드 안에 오류 안내를 보여 준다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start('owner');
    server.use(http.post(`*/api/v1/teams/${teamId}/invite-link`, respond));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamInviteGatherPageClient teamId={teamId} />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </QueryClientProvider>,
    );
    await user.click(await screen.findByRole('button', { name: '새 링크 만들기' }));

    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('자동으로 만드는 요청이 게이트가 아닌 다른 이유로 실패하면 오류 안내를 보여 주고 다시 만들 수 있게 한다', async () => {
    const user = userEvent.setup();
    start('owner');
    let attempts = 0;
    server.use(
      http.post(`*/api/v1/teams/${teamId}/invite-link`, () => {
        attempts += 1;
        return HttpResponse.json(
          { status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 500 },
        );
      }),
    );
    renderPage();

    expect(await screen.findByText('서버에서 문제가 생겼어요.')).toBeInTheDocument();
    expect(attempts).toBe(1);
    expect(screen.getByRole('button', { name: '새 링크 만들기' })).toBeInTheDocument();
  });

  it('멤버에게는 화면을 열지 않고 링크도 요청하지 않는다', async () => {
    start('member');
    renderPage();

    expect(await screen.findByText('팀장·매니저만 멤버를 초대할 수 있어요')).toBeInTheDocument();
    expect(mock.state.requests).toHaveLength(0);
  });
});

describe('여러 명 초대', () => {
  it('Enter·쉼표로 담아 한 번에 보내고, 못 찾은 사람만 칩에 남긴다', async () => {
    const user = userEvent.setup();
    start('owner', {
      link: { teamId, status: 'active', token: inviteLinkToken(3), expiresAt: '2026-10-08T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' },
      people: [
        { email: 'kim@example.com', nickname: '김선수' },
        { email: 'lee@example.com', nickname: '이선수', member: true },
      ],
    });
    renderPage();
    const input = await screen.findByRole('textbox', { name: '초대할 사람 추가' });

    await user.type(input, '김선수{Enter}');
    await user.type(input, '이선수, ghost@example.com,');
    expect(screen.getByRole('button', { name: '김선수 빼기' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ghost@example.com 빼기' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '3명에게 초대 보내기' }));

    expect(await screen.findByText('1명에게 초대를 보냈어요. 이미 멤버이거나 초대한 1명은 건너뛰었어요.')).toBeInTheDocument();
    const batch = mock.state.requests.find((r) => r.path.endsWith('/invitations/batch'));
    expect(batch?.body).toEqual({ recipients: ['김선수', '이선수', 'ghost@example.com'] });
    expect(screen.queryByRole('button', { name: '김선수 빼기' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ghost@example.com 빼기' })).toBeInTheDocument();
    expect(screen.getByText('ghost@example.com — 가입한 사람을 찾지 못했어요')).toBeInTheDocument();
  });

  it('여러 명 초대 보내기가 활동 정보 게이트에 막히면 창만 뜨고, 창을 닫아도 오류 안내 없이 담아 둔 사람이 그대로 남는다', async () => {
    const user = userEvent.setup();
    start('owner', {
      link: { teamId, status: 'active', token: inviteLinkToken(3), expiresAt: '2026-10-08T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' },
    });
    server.use(
      http.post(`*/api/v1/teams/${teamId}/invitations/batch`, () =>
        HttpResponse.json(
          { status: 'error', statusCode: 403, code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 403 },
        ),
      ),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamInviteGatherPageClient teamId={teamId} />
        <ActivityProfileRequiredModal />
      </QueryClientProvider>,
    );
    await user.type(await screen.findByRole('textbox', { name: '초대할 사람 추가' }), '김선수{Enter}');
    await user.click(screen.getByRole('button', { name: '1명에게 초대 보내기' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '다음에 할게요' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: '1명에게 초대 보내기' })).toBeEnabled());

    expect(screen.queryByText('활동하려면 정보를 먼저 입력해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '김선수 빼기' })).toBeInTheDocument();
  });

  it('여러 명 초대 보내기가 서버 오류로 실패하면 카드 안에 오류 안내를 보여 준다', async () => {
    const user = userEvent.setup();
    start('owner', {
      link: { teamId, status: 'active', token: inviteLinkToken(3), expiresAt: '2026-10-08T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' },
    });
    server.use(
      http.post(`*/api/v1/teams/${teamId}/invitations/batch`, () =>
        HttpResponse.json(
          { status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' },
          { status: 500 },
        ),
      ),
    );
    renderPage();
    await user.type(await screen.findByRole('textbox', { name: '초대할 사람 추가' }), '김선수{Enter}');
    await user.click(screen.getByRole('button', { name: '1명에게 초대 보내기' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('서버에서 문제가 생겼어요.');
    expect(screen.getByRole('button', { name: '김선수 빼기' })).toBeInTheDocument();
  });

  describe('실패 안내가 하단 고정 「팀 홈으로」 줄에 가려지지 않게 한다', () => {
    const activeLink: V1TeamInviteLink = { teamId, status: 'active', token: inviteLinkToken(3), expiresAt: '2026-10-08T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' };

    async function sendOne() {
      const user = userEvent.setup();
      renderPage();
      await user.type(await screen.findByRole('textbox', { name: '초대할 사람 추가' }), '김선수{Enter}');
      await user.click(screen.getByRole('button', { name: '1명에게 초대 보내기' }));
    }

    function failBatch() {
      server.use(
        http.post(`*/api/v1/teams/${teamId}/invitations/batch`, () =>
          HttpResponse.json(
            { status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null, timestamp: '2026-10-01T00:00:00.000Z' },
            { status: 500 },
          ),
        ),
      );
    }

    it('실패 안내가 생기면 그 안내를 고정 줄 높이만큼 비워 두고 부드럽게 스크롤한다', async () => {
      start('owner', { link: activeLink });
      failBatch();
      await sendOne();

      const alert = await screen.findByRole('alert');
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
      const target = scrollIntoView.mock.contexts[0] as HTMLElement;
      expect(target).toContainElement(alert);
      expect(target).toHaveClass('tm-scroll-above-fixed-cta');
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    });

    it('움직임 줄이기 설정이면 즉시 이동한다', async () => {
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query) => ({ matches: query === '(prefers-reduced-motion: reduce)', media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
      );
      start('owner', { link: activeLink });
      failBatch();
      await sendOne();

      await screen.findByRole('alert');
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'auto' }));
    });

    it('실패가 반복되면 안내가 새로 생길 때마다 다시 스크롤한다', async () => {
      const user = userEvent.setup();
      start('owner', { link: activeLink });
      failBatch();
      await sendOne();
      await screen.findByRole('alert');
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));

      await user.click(screen.getByRole('button', { name: '1명에게 초대 보내기' }));
      await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
    });

    it('대조군 - 보내기가 성공하면 스크롤하지 않는다', async () => {
      start('owner', { link: activeLink, people: [{ email: 'kim@example.com', nickname: '김선수' }] });
      await sendOne();

      expect(await screen.findByText('1명에게 초대를 보냈어요.')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it('고정 줄은 늦게 그려져도 그 높이를 스크롤 영역에 알려 준다', async () => {
      // jsdom 에는 레이아웃이 없다 — 고정 줄만 position:fixed·높이 89px 로 보이게 한다.
      const style = document.head.appendChild(document.createElement('style'));
      style.textContent = '.tm-fixed-cta { position: fixed; }';
      const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
        configurable: true,
        get(this: HTMLElement) {
          return this.classList.contains('tm-fixed-cta') ? 89 : 0;
        },
      });
      try {
        start('owner', { link: activeLink });
        const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
        const { container } = render(
          <QueryClientProvider client={queryClient}>
            <div className="tm-scroll-area">
              <TeamInviteGatherPageClient teamId={teamId} />
            </div>
          </QueryClientProvider>,
        );

        await screen.findByRole('link', { name: '팀 홈으로' });
        const scrollArea = container.querySelector<HTMLElement>('.tm-scroll-area');
        expect(scrollArea?.style.getPropertyValue('--tm-create-cta-height')).toBe('89px');
      } finally {
        style.remove();
        if (offsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight);
      }
    });
  });
});

describe('보낸 초대', () => {
  it('보낸 초대가 없으면 빈 안내를, 있으면 「초대 중」 카드와 지난 초대(끝난 이유)를 링크·여러 명 초대 아래에 보여 준다', async () => {
    start('owner');
    const { unmount } = renderPage();
    expect(await screen.findByText('보낸 초대가 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: '지난 초대' })).toBeNull();
    unmount();
    server.close();

    start('owner', undefined, {
      items: [invitation('inv-a', '김도윤')],
      pastItems: [
        { ...invitation('inv-d', '선수17'), status: 'declined', closedAt: '2026-09-29T15:00:00Z' },
        { ...invitation('inv-c', '선수18'), status: 'cancelled', closedAt: '2026-09-28T15:00:00Z' },
      ],
    });
    renderPage();

    const card = (await screen.findByRole('button', { name: '김도윤님 초대 취소' })).closest('.tm-invitation-card') as HTMLElement;
    expect(within(card).getByText('초대 중')).toBeInTheDocument();
    expect(within(card).getByText('10/1 (목) 15:24 초대')).toBeInTheDocument();
    const past = screen.getByRole('list', { name: '지난 초대' });
    expect(within(past).getByText('선수17')).toBeInTheDocument();
    expect(within(past).getByText('거절')).toBeInTheDocument();
    expect(within(past).getByText('취소')).toBeInTheDocument();
    // 끝난 초대는 되돌릴 수 없다 — 취소 버튼이 없다.
    expect(within(past).queryByRole('button')).toBeNull();
  });

  it('초대 취소는 확인 창에서 동의해야 서버로 가고, 이미 눌린 카드만 잠기며 성공하면 안내를 띄운다', async () => {
    const user = userEvent.setup();
    const cancelled: string[] = [];
    start('owner', undefined, { items: [invitation('inv-a', '김도윤'), invitation('inv-b', '박서준')], pastItems: [] });
    server.use(http.post(`*/api/v1/teams/${teamId}/invitations/:invitationId/cancel`, ({ params }) => {
      cancelled.push(String(params.invitationId));
      return HttpResponse.json({ status: 'success', data: { invitationId: params.invitationId, status: 'cancelled' } });
    }));
    renderPage();

    await user.click(await screen.findByRole('button', { name: '김도윤님 초대 취소' }));
    let dialog = await screen.findByRole('dialog', { name: '초대 취소' });
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '초대 취소' })).not.toBeInTheDocument());
    expect(cancelled).toEqual([]);

    await user.click(screen.getByRole('button', { name: '김도윤님 초대 취소' }));
    dialog = await screen.findByRole('dialog', { name: '초대 취소' });
    await user.click(within(dialog).getByRole('button', { name: '초대 취소' }));
    await waitFor(() => expect(cancelled).toEqual(['inv-a']));
    expect(await screen.findByText('김도윤님에 대한 초대를 취소했어요')).toBeInTheDocument();
  });

  it.each([
    { label: '서버 오류', respond: () => HttpResponse.json({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR', message: '서버에서 문제가 생겼어요.', details: null }, { status: 500 }) },
    { label: '네트워크 끊김', respond: () => HttpResponse.error() },
  ])('초대 취소가 $label 로 실패하면 오류 줄을 보여 주고 다시 누를 수 있다', async ({ respond }) => {
    const user = userEvent.setup();
    start('owner', undefined, { items: [invitation('inv-a', '김도윤')], pastItems: [] });
    server.use(http.post(`*/api/v1/teams/${teamId}/invitations/inv-a/cancel`, respond));
    renderPage();

    await user.click(await screen.findByRole('button', { name: '김도윤님 초대 취소' }));
    await user.click(within(await screen.findByRole('dialog', { name: '초대 취소' })).getByRole('button', { name: '초대 취소' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '김도윤님 초대 취소' })).toBeEnabled());
  });

  it('초대 취소가 활동 정보 게이트에 막히면 창만 뜨고, 창을 닫은 화면에는 오류 줄이 없다', async () => {
    const user = userEvent.setup();
    start('owner', undefined, { items: [invitation('inv-a', '김도윤')], pastItems: [] });
    server.use(http.post(`*/api/v1/teams/${teamId}/invitations/inv-a/cancel`, () =>
      HttpResponse.json({ status: 'error', statusCode: 403, code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] } }, { status: 403 })));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamInviteGatherPageClient teamId={teamId} />
        <ActivityProfileRequiredModal />
        <PhoneVerificationRequiredModal />
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: '김도윤님 초대 취소' }));
    await user.click(within(await screen.findByRole('dialog', { name: '초대 취소' })).getByRole('button', { name: '초대 취소' }));
    const gate = await screen.findByRole('dialog', { name: '1가지가 더 필요해요' });
    await user.click(within(gate).getByRole('button', { name: '다음에 할게요' }));

    expect(screen.queryByText('활동하려면 정보를 먼저 입력해 주세요.')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '김도윤님 초대 취소' })).toBeEnabled());
  });
});

describe('정원이 다 찬 팀', () => {
  it('배너와 함께 링크·여러 명 초대를 잠그고, 링크는 만들지 않는다', async () => {
    start('owner', { link: { teamId, status: 'none', token: null, expiresAt: null, createdAt: null } });
    teamFull = true;
    renderPage();

    expect(await screen.findByText('정원 24/24명이 다 찼어요. 정원을 늘리면 다시 초대할 수 있어요.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '정원 바꾸기' })).toHaveAttribute('href', `/teams/${teamId}/edit`);
    // 두 카드 모두 같은 이유를 보여 준다.
    expect(screen.getAllByText('정원이 다 차서 지금은 쓸 수 없어요. 정원을 늘리면 다시 쓸 수 있어요.')).toHaveLength(2);
    expect(screen.queryByRole('textbox', { name: '초대 링크' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '새 링크 만들기' })).not.toBeInTheDocument();

    const input = screen.getByPlaceholderText('닉네임 또는 이메일 추가');
    expect(input).toBeDisabled();
    expect(input).toHaveAccessibleDescription(/정원이 다 차서 지금은 쓸 수 없어요/);
    expect(screen.getByRole('button', { name: '초대 보내기' })).toBeDisabled();
    // 잠긴 링크 카드는 링크를 새로 만들려고 서버를 부르지 않는다.
    expect(linkPosts()).toHaveLength(0);
  });

  it('정원에 여유가 있으면 잠그지 않는다', async () => {
    start('owner');
    renderPage();

    expect(await screen.findByRole('textbox', { name: '초대 링크' })).toBeInTheDocument();
    expect(screen.queryByText(/정원이 다 차서 지금은 쓸 수 없어요/)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('닉네임 또는 이메일 추가')).toBeEnabled();
  });
});
