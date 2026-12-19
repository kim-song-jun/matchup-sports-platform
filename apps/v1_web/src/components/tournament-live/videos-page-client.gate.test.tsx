/**
 * 경기 영상 등록·삭제가 휴대폰 인증·활동 정보 게이트(403)에 막혔을 때 — 실제 훅이 MSW 서버에 보낸 요청의 결과로
 * 전역 안내 창만 뜨고, 같은 뜻의 토스트는 겹쳐 뜨지 않는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import type { TournamentVideoFixture } from '@/hooks/use-v1-fixture-videos';
import { VideosPageClient } from './videos-page-client';

vi.mock('@/components/tournament-ops/role-context', () => ({
  useTournamentOpsRole: () => 'TOURNAMENT_DIRECTOR',
}));

// 여러 단계 사용자 흐름이 MSW 왕복을 거치므로 기본 5초·1초 제한은 느린 환경에서 모자란다.
vi.setConfig({ testTimeout: 40_000 });
const WAIT = { timeout: 15_000 };

const TIMESTAMP = '2026-10-01T00:00:00.000Z';
const FIXTURE: TournamentVideoFixture = {
  fixtureId: 'fixture-1',
  round: 'final',
  fixtureNumber: 1,
  legNumber: 1,
  scheduledAt: '2026-08-20T10:00:00.000Z',
  status: 'completed',
  homeTeamName: '서울FC',
  awayTeamName: '부산FC',
  videos: [{ id: 'video-1', title: '결승골', url: 'https://youtu.be/abcdefghijk', sortOrder: 0, source: 'external', createdAt: '2026-08-20T12:00:00.000Z' }],
};

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

function errorResponse(statusCode: number, code: string, message: string, details: unknown = null) {
  return HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: TIMESTAMP }, { status: statusCode });
}

type Writes = { link?: () => Response; upload?: () => Response; remove?: () => Response };

let server: ReturnType<typeof setupServer>;

function start(writes: Writes) {
  server = setupServer(
    http.get('*/api/v1/tournaments/t-1', () => HttpResponse.json({ status: 'success', timestamp: TIMESTAMP, data: { id: 't-1', title: '가을 풋살 대회' } })),
    http.get('*/api/v1/tournament-ops/tournaments/t-1/videos', () => HttpResponse.json({ status: 'success', timestamp: TIMESTAMP, data: { items: [FIXTURE] } })),
    http.post('*/api/v1/tournament-ops/tournaments/t-1/fixtures/fixture-1/videos', () => (writes.link ?? (() => HttpResponse.json({ status: 'success', timestamp: TIMESTAMP, data: {} })))()),
    http.post('*/api/v1/tournament-ops/tournaments/t-1/fixtures/fixture-1/videos/upload', () => (writes.upload ?? (() => HttpResponse.json({ status: 'success', timestamp: TIMESTAMP, data: {} })))()),
    http.delete('*/api/v1/tournament-ops/tournaments/t-1/fixtures/fixture-1/videos/video-1', () => (writes.remove ?? (() => HttpResponse.json({ status: 'success', timestamp: TIMESTAMP, data: { deleted: true } })))()),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

let queryClient: QueryClient;

function renderPage() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <VideosPageClient tournamentId="t-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
}

type User = ReturnType<typeof userEvent.setup>;

async function submitLink(user: User) {
  await user.click(await screen.findByRole('button', { name: '영상 추가' }, WAIT));
  await user.type(screen.getByLabelText('영상 주소'), 'https://youtu.be/zzzzzzzzzzz');
  await user.click(screen.getByRole('button', { name: '영상 등록' }));
}

async function submitFile(user: User) {
  await user.click(await screen.findByRole('button', { name: '영상 추가' }, WAIT));
  await user.click(screen.getByRole('button', { name: '파일 업로드' }));
  await user.upload(screen.getByLabelText('영상 파일'), new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
  await user.click(screen.getByRole('button', { name: '영상 등록' }));
}

async function submitDelete(user: User) {
  await user.click(await screen.findByRole('button', { name: '결승골 삭제' }, WAIT));
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '영상 삭제' }));
}

describe.each(GATES)('영상 등록·삭제가 $code 에 막히면', ({ code, message, details, modalTitle, dismiss }) => {
  const gated = () => errorResponse(403, code, message, details);

  async function expectOnlyGlobalModal(user: User) {
    expect(await screen.findByText(modalTitle, undefined, WAIT)).toBeInTheDocument();
    // 요청이 끝난 뒤에도 토스트가 안 생기는지 보려는 것이라, 진행 중인 요청이 없어질 때까지 기다린다.
    await waitFor(() => expect(queryClient.isMutating()).toBe(0), WAIT);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByText(modalTitle)).not.toBeInTheDocument(), WAIT);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  }

  it('링크 등록은 전역 안내 창만 뜨고 토스트는 뜨지 않으며, 입력한 주소는 그대로 남는다', async () => {
    const user = userEvent.setup();
    start({ link: gated });
    renderPage();

    await submitLink(user);
    await expectOnlyGlobalModal(user);

    expect(screen.queryByText('영상을 등록하지 못했어요.')).not.toBeInTheDocument();
    expect(screen.getByLabelText('영상 주소')).toHaveValue('https://youtu.be/zzzzzzzzzzz');
  });

  it('영상 삭제는 전역 안내 창만 뜨고 토스트는 뜨지 않으며, 영상은 목록에 남는다', async () => {
    const user = userEvent.setup();
    start({ remove: gated });
    renderPage();

    await submitDelete(user);
    await expectOnlyGlobalModal(user);

    expect(screen.queryByText('영상을 삭제하지 못했어요.')).not.toBeInTheDocument();
    expect(screen.getByText('결승골')).toBeInTheDocument();
  });

  // 업로드 요청은 전역 안내 신호를 보내지 않는다 — 화면 안 알림이 사용자가 받는 유일한 설명이다.
  it('파일 업로드는 전역 안내 창이 뜨지 않으므로 같은 뜻을 토스트로 알린다', async () => {
    const user = userEvent.setup();
    start({ upload: gated });
    renderPage();

    await submitFile(user);

    expect(await screen.findByText(message, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText(modalTitle)).not.toBeInTheDocument();
  });
});

describe('게이트가 아닌 실패는 그대로 알린다', () => {
  it.each([
    { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '영상을 등록하지 못했어요.' },
  ])('링크 등록이 $label 로 실패하면 토스트로 알리고 전역 창은 뜨지 않는다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start({ link: respond });
    renderPage();

    await submitLink(user);

    expect(await screen.findByText(shown, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
    expect(screen.queryByText('휴대폰 본인인증이 필요해요')).not.toBeInTheDocument();
  });

  it.each([
    { label: '서버 오류', respond: () => errorResponse(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '영상을 삭제하지 못했어요.' },
  ])('영상 삭제가 $label 로 실패하면 토스트로 알린다', async ({ respond, shown }) => {
    const user = userEvent.setup();
    start({ remove: respond });
    renderPage();

    await submitDelete(user);

    expect(await screen.findByText(shown, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByText('1가지가 더 필요해요')).not.toBeInTheDocument();
  });
});
