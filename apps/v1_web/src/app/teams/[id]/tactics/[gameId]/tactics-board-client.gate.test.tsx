/**
 * 전술보드 저장 — 실제 훅이 MSW 서버에 보내는 저장이 활동 정보·휴대폰 인증 게이트에 막힐 때,
 * 전역 안내 창만 뜨고 화면 안에는 같은 뜻의 오류 배너가 겹치지 않으며 편집 중인 배치가 남는지 본다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityProfileRequiredModal } from '@/components/auth/activity-profile-required-modal';
import { PhoneVerificationRequiredModal } from '@/components/auth/phone-verification/phone-verification-required-modal';
import { TacticsBoardClient } from './tactics-board-client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/teams/team-1/tactics/game-1',
}));

const NOW = '2026-10-01T00:00:00.000Z';
const BOARD_PATH = '*/api/v1/teams/team-1/games/game-1/tactics-board';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: NOW });
const failure = (statusCode: number, code: string, message: string, details: unknown = null) =>
  HttpResponse.json({ status: 'error', statusCode, code, message, details, timestamp: NOW }, { status: statusCode });

const FUTSAL_CONFIG = {
  positions: [
    { code: 'GOLEIRO', label: '골레이로', short: 'GK', goalkeeper: true },
    { code: 'FIXO', label: '픽소', short: 'FX' },
  ],
  formations: [
    { code: '1-2-1', label: '다이아몬드', outfield: 4, slots: [
      { position: 'FIXO', x: 50, y: 35 }, { position: 'FIXO', x: 20, y: 58 },
      { position: 'FIXO', x: 80, y: 58 }, { position: 'FIXO', x: 50, y: 83 },
    ] },
  ],
  minPlayers: 3,
  maxPlayers: 6,
};

const BOARD = {
  gameSideId: 'side-1', sideKey: 'HOME', teamNameSnapshot: '성수 FC', formation: null, version: 0,
  updatedAt: null, updatedByUserId: null, starterCount: 0, benchCount: 0, entries: [],
  sportCode: 'futsal', playersPerSide: 5, lineupConfig: FUTSAL_CONFIG,
};

const MEMBERS = {
  items: [{ userId: 'u1', displayName: '선수01', jerseyNumber: 1, role: 'member', status: 'active' }],
  viewerRole: 'manager',
  summary: { ownerCount: 1, managerCount: 1, memberCount: 2 },
  pageInfo: { nextCursor: null, hasNext: false },
};

const GATES = [
  { code: 'ACTIVITY_PROFILE_REQUIRED', message: '활동하려면 정보를 먼저 입력해 주세요.', details: { missing: ['interestSport'] }, modalTitle: '1가지가 더 필요해요', dismiss: '다음에 할게요' },
  { code: 'PHONE_VERIFICATION_REQUIRED', message: '휴대폰 본인인증을 완료해야 이용할 수 있어요.', details: null, modalTitle: '휴대폰 본인인증이 필요해요', dismiss: '나중에' },
];

let server: ReturnType<typeof setupServer>;

function start(save: Parameters<typeof http.put>[1]) {
  server = setupServer(
    http.get(BOARD_PATH, () => ok(BOARD)),
    http.get('*/api/v1/teams/team-1/members', () => ok(MEMBERS)),
    http.get('*/api/v1/teams/team-1/games/game-1/roster', () => ok({ participants: [{ userId: 'u1', displayName: '선수01' }] })),
    http.put(BOARD_PATH, save),
    http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
  );
  server.listen({ onUnhandledRequest: 'error' });
}

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1'));
afterEach(() => {
  server.close();
  vi.unstubAllEnvs();
});

async function saveEditedBoard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <TacticsBoardClient teamId="team-1" gameId="game-1" />
      <ActivityProfileRequiredModal />
      <PhoneVerificationRequiredModal />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: '선수01(1번) 코트에 놓기' }));
  fireEvent.click(screen.getByRole('button', { name: '전술 저장' }));
}

describe('전술보드 — 저장이 막힐 때', () => {
  it.each(GATES)('$code 에 막히면 창만 뜨고, 창을 닫아도 오류 배너 없이 편집한 배치가 남아 다시 저장할 수 있다', async ({ code, message, details, modalTitle, dismiss }) => {
    start(() => failure(403, code, message, details));
    await saveEditedBoard();

    expect(await screen.findByText(modalTitle)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: dismiss }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '선수01 (골키퍼), 등번호 1' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: '전술 저장' })).toBeEnabled());
  });

  it.each([
    { label: '서버 오류', respond: () => failure(500, 'INTERNAL_ERROR', '서버에서 문제가 생겼어요.'), shown: '서버에서 문제가 생겼어요.' },
    { label: '네트워크 끊김', respond: () => HttpResponse.error(), shown: '전술을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.' },
  ])('$label 로 실패하면 창은 뜨지 않고 화면 안에 오류 배너를 보여 준다', async ({ respond, shown }) => {
    start(respond);
    await saveEditedBoard();

    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
