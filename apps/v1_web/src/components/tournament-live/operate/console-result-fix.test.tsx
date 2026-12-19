import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameResultRevision, TournamentGameDetail } from '@/hooks/use-tournament-result-review';
import { ConsoleResultFix } from './console-result-fix';

const mocks = vi.hoisted(() => ({ detail: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/admin/live/t-1/fixtures/f-1/operate',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../result-public-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../result-public-view')>()),
  useOperationsTournamentDetail: () => mocks.detail(),
}));

const GAME_URL = '*/api/v1/games/game-1';
const ok = (data: unknown) => HttpResponse.json({ status: 'success', data, timestamp: '2026-12-19T01:00:00Z' });

const GAME: TournamentGameDetail = {
  id: 'game-1',
  sourceType: 'TOURNAMENT_FIXTURE',
  state: 'ENDED',
  version: 4,
  lastSequence: 10,
  competitionConfigVersionId: 'config-1',
  currentOfficialRevisionId: 'rev-1',
  sides: [
    { id: 'side-home', gameId: 'game-1', sideKey: 'HOME', teamId: 'team-home', displayNameSnapshot: '강화 FC' },
    { id: 'side-away', gameId: 'game-1', sideKey: 'AWAY', teamId: 'team-away', displayNameSnapshot: '마포 FC' },
  ],
  periods: [{ number: 1 }, { number: 2 }],
  actorRole: 'platform_ops',
  isKnockoutFixture: false,
};

const OFFICIAL: GameResultRevision = {
  id: 'rev-1',
  gameId: 'game-1',
  revision: 1,
  state: 'OFFICIAL',
  score: { home: 2, away: 1 },
  goalEvents: [],
  eventsHash: 'hash-1',
  missingScorer: false,
  mvpParticipantId: null,
  reason: null,
  outcomeReason: 'NORMAL',
  outcomeNote: null,
  createdByActorType: 'SYSTEM',
  createdByUserId: null,
  createdByName: null,
  officializedByName: null,
  createdBySystemActor: 'GAME_END_DERIVER',
  supersedesId: null,
  submittedAt: '2026-12-19T01:00:00.000Z',
  officialAt: '2026-12-19T02:00:00.000Z',
  createdAt: '2026-12-19T01:00:00.000Z',
  updatedAt: '2026-12-19T01:00:00.000Z',
  resultParticipants: [],
};

const server = setupServer(
  http.get(GAME_URL, () => ok(GAME)),
  http.get(`${GAME_URL}/result-revisions`, () => ok([OFFICIAL])),
  http.get(`${GAME_URL}/lineups`, () => ok([])),
  http.get(`${GAME_URL}/events`, () => ok({ events: [], lastSequence: 0, gap: null })),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  mocks.detail.mockReturnValue({ isSuccess: true, isError: false, error: null, data: { kind: 'regular_league' } });
});

function renderFix(onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ConsoleResultFix gameId="game-1" tournamentId="t-1" onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

describe('ConsoleResultFix', () => {
  it('콘솔 위에 고치기 창이 바로 열리고, 창을 닫아도 이 영역에서 다시 고칠 수 있다', async () => {
    renderFix();

    // 별도 화면으로 이동하지 않는다 — 같은 페이지 위에 모달이 뜬다.
    const dialog = await screen.findByRole('dialog', { name: '결과를 고칠까요?' });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '결과 고치기' })).toBeInTheDocument();

    await userEvent.click(within(dialog).getByRole('button', { name: '닫기' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: '결과 고치기' }));
    expect(await screen.findByRole('dialog', { name: '결과를 고칠까요?' })).toBeInTheDocument();
  });

  it('열리면 이 영역이 포커스를 받아, 화면 아래에 있어도 시선이 닿는다', () => {
    renderFix();

    expect(screen.getByRole('region', { name: '결과 고치기' })).toHaveFocus();
  });

  it('리그 대회면 무효화 안내가 리그 집계 문구로 나온다', async () => {
    renderFix();

    expect(await screen.findByText(/리그 순위·전적 집계에서 빠져요/)).toBeInTheDocument();
  });

  it('영역의 「접기」는 고치기 영역을 접는 콜백을 부른다', async () => {
    const onClose = renderFix();
    await screen.findByRole('dialog', { name: '결과를 고칠까요?' });

    await userEvent.click(screen.getByRole('button', { name: '접기' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
