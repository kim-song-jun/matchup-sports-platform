import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentOpsRoleProvider } from '@/components/tournament-ops/role-context';
import type { GameResultRevision, GameResultRevisionState, TournamentGameDetail } from '@/hooks/use-tournament-result-review';
import { v1Keys } from '@/lib/query-keys';
import type { V1TournamentOperationsBoardItem, V1TournamentOperationsLiveWarning } from '@/types/api';
import { ConsoleResultReview } from './console-result-review';

const mocks = vi.hoisted(() => ({ push: vi.fn(), detail: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push, replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/tournament-ops/tournaments/t-1/fixtures/f-1/operate',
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
  currentOfficialRevisionId: null,
  sides: [
    { id: 'side-home', gameId: 'game-1', sideKey: 'HOME', teamId: 'team-home', displayNameSnapshot: '강화 FC' },
    { id: 'side-away', gameId: 'game-1', sideKey: 'AWAY', teamId: 'team-away', displayNameSnapshot: '마포 FC' },
  ],
  periods: [{ number: 1 }, { number: 2 }],
  actorRole: 'platform_ops',
  isKnockoutFixture: false,
};

function revision(state: GameResultRevisionState): GameResultRevision {
  return {
    id: 'rev-1',
    gameId: 'game-1',
    revision: 1,
    state,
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
    officialAt: state === 'OFFICIAL' ? '2026-12-19T02:00:00.000Z' : null,
    createdAt: '2026-12-19T01:00:00.000Z',
    updatedAt: '2026-12-19T01:00:00.000Z',
    resultParticipants: [],
  };
}

function boardItem(fixtureId: string, over: Partial<V1TournamentOperationsBoardItem>): V1TournamentOperationsBoardItem {
  return {
    fixtureId,
    tournamentId: 't-1',
    round: 'QUARTER',
    fixtureNumber: 1,
    legNumber: 1,
    groupName: null,
    displayTitle: null,
    gameId: `g-${fixtureId}`,
    gameState: 'SCHEDULED',
    fieldId: 'field-a',
    fieldName: 'A구장',
    homeTeamName: null,
    awayTeamName: null,
    homeRegistrationId: null,
    awayRegistrationId: null,
    scheduledAt: null,
    currentScore: null,
    currentRevisionState: null,
    warnings: [],
    version: 1,
    revisionId: null,
    stableRevision: 'r1',
    ...over,
  };
}

const BOARD = {
  items: [
    boardItem('f-1', { scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED' }),
    boardItem('f-2', { scheduledAt: '2026-12-20T02:00:00Z', homeTeamName: '한강 FC', awayTeamName: '서촌 SC' }),
  ],
  liveWarnings: [],
};

type Board = { items: V1TournamentOperationsBoardItem[]; liveWarnings: V1TournamentOperationsLiveWarning[] };

let currentState: GameResultRevisionState;
let serverBoard: Board = BOARD;
const server = setupServer(
  http.get(GAME_URL, () => ok({ ...GAME, currentOfficialRevisionId: currentState === 'OFFICIAL' ? 'rev-1' : null })),
  http.get(`${GAME_URL}/result-revisions`, () => ok([revision(currentState)])),
  http.get(`${GAME_URL}/lineups`, () => ok([])),
  http.get('*/api/v1/tournament-ops/tournaments/t-1/operations', () => ok({ ...serverBoard, nextCursor: null })),
  http.get(`${GAME_URL}/events`, () => ok({ events: [], lastSequence: 0, gap: null })),
  http.post(`${GAME_URL}/result-revisions/rev-1/officialize`, () => {
    currentState = 'OFFICIAL';
    return ok({ version: 5 });
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
});
afterAll(() => server.close());
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
  mocks.detail.mockReturnValue({ isSuccess: true, isError: false, error: null, data: { kind: 'regular_tournament' } });
  serverBoard = BOARD;
});

/** `staleBoard` 는 확정 전에 이미 받아 둔 운영 보드 캐시다. 시간이 지나 저절로 낡지 않게 해서, 확정이 그 캐시를 무효화하는지만 본다. */
function renderReview(staleBoard?: Board) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  if (staleBoard) queryClient.setQueryData([...v1Keys.tournamentOperationsBoardAll('t-1'), 'all'], staleBoard);
  render(
    <QueryClientProvider client={queryClient}>
      <TournamentOpsRoleProvider role="PLATFORM_OPS">
        <ConsoleResultReview gameId="game-1" tournamentId="t-1" fixtureId="f-1" />
      </TournamentOpsRoleProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

async function confirmResult() {
  await userEvent.click(await screen.findByRole('button', { name: '2 : 1 결과 확정' }));
  const dialog = await screen.findByRole('dialog', { name: '결과를 확정할까요?' });
  await userEvent.click(within(dialog).getByRole('button', { name: '결과 확정' }));
}

describe('ConsoleResultReview', () => {
  it('이 화면에서 결과를 확정하면 5초 뒤 같은 구장의 다음 경기 콘솔로 넘어간다', async () => {
    currentState = 'SUBMITTED';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderReview();

    await confirmResult();

    expect(await screen.findByText(/곧 같은 A구장의/)).toHaveTextContent('한강 FC vs 서촌 SC로 넘어가요');
    expect(mocks.push).not.toHaveBeenCalled();
    for (let second = 0; second < 5; second += 1) await act(async () => void vi.advanceTimersByTime(1000));

    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/tournament-ops/tournaments/t-1/fixtures/f-2/operate');
  });

  it('확정한 뒤 다시 고쳐 확정해 결과 카드가 다시 떠도 자동 이동이 되살아나지 않는다', async () => {
    currentState = 'SUBMITTED';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const queryClient = renderReview();
    await confirmResult();
    await userEvent.click(await screen.findByRole('button', { name: '여기 있기' }));

    // 고친 결과가 확정을 기다리는 동안 카드가 사라졌다가, 다시 확정되면 확정 카드가 새로 뜬다.
    currentState = 'SUBMITTED';
    await act(async () => void (await queryClient.invalidateQueries()));
    await screen.findByRole('button', { name: '2 : 1 결과 확정' });
    currentState = 'OFFICIAL';
    await act(async () => void (await queryClient.invalidateQueries()));
    expect(await screen.findByText('2 : 1 공식 결과로 확정했어요.')).toBeInTheDocument();
    for (let second = 0; second < 10; second += 1) await act(async () => void vi.advanceTimersByTime(1000));

    expect(screen.queryByText(/곧 .*넘어가요/)).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('확정 전에 받아 둔 옛 일정이 아니라 확정 뒤에 새로 받은 일정의 다음 경기로 간다', async () => {
    currentState = 'SUBMITTED';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // 캐시: f-2 가 같은 구장의 다음 경기. 확정 사이에 일정이 바뀌어 서버에는 더 이른 f-1b 가 끼어 있다.
    serverBoard = {
      items: [...BOARD.items, boardItem('f-1b', { scheduledAt: '2026-12-20T01:30:00Z', homeTeamName: '새 팀', awayTeamName: '다른 팀' })],
      liveWarnings: [],
    };
    renderReview(BOARD);

    await confirmResult();

    expect(await screen.findByText(/곧 같은 A구장의/)).toHaveTextContent('새 팀 vs 다른 팀으로 넘어가요');
    for (let second = 0; second < 5; second += 1) await act(async () => void vi.advanceTimersByTime(1000));

    expect(mocks.push).toHaveBeenCalledTimes(1);
    expect(mocks.push).toHaveBeenCalledWith('/tournament-ops/tournaments/t-1/fixtures/f-1b/operate');
  });

  it('이미 확정돼 있던 경기를 열었을 때는 저절로 넘어가지 않는다', async () => {
    currentState = 'OFFICIAL';
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderReview();

    expect(await screen.findByText('2 : 1 공식 결과로 확정했어요.')).toBeInTheDocument();
    for (let second = 0; second < 10; second += 1) await act(async () => void vi.advanceTimersByTime(1000));

    expect(screen.queryByText(/곧 .*넘어가요/)).toBeNull();
    expect(mocks.push).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /다음 경기 · 한강 FC vs 서촌 SC/ })).toBeInTheDocument();
  });

  describe('결과 고치기는 콘솔 안에서 연다', () => {
    it('결과 화면으로 가지 않고 콘솔 위에 고치기 창을 연다', async () => {
      currentState = 'OFFICIAL';
      renderReview();

      await userEvent.click(await screen.findByRole('button', { name: '결과 고치기' }));

      expect(await screen.findByRole('dialog', { name: '결과를 고칠까요?' })).toBeInTheDocument();
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('창을 닫은 뒤 「결과 고치기」를 다시 누르면 창이 다시 열린다', async () => {
      currentState = 'OFFICIAL';
      renderReview();
      await userEvent.click(await screen.findByRole('button', { name: '결과 고치기' }));
      const first = await screen.findByRole('dialog', { name: '결과를 고칠까요?' });
      await userEvent.click(within(first).getByRole('button', { name: '닫기' }));
      expect(screen.queryByRole('dialog')).toBeNull();

      // 고치기 영역 안에도 같은 이름의 버튼이 있다 — 확정 카드 쪽(맨 위)을 누른다.
      await userEvent.click(screen.getAllByRole('button', { name: '결과 고치기' })[0]);

      expect(await screen.findByRole('dialog', { name: '결과를 고칠까요?' })).toBeInTheDocument();
    });

    it('「접기」로 고치기 영역을 닫으면 포커스가 「결과 고치기」 버튼으로 돌아온다', async () => {
      currentState = 'OFFICIAL';
      renderReview();
      await userEvent.click(await screen.findByRole('button', { name: '결과 고치기' }));
      const dialog = await screen.findByRole('dialog', { name: '결과를 고칠까요?' });
      await userEvent.click(within(dialog).getByRole('button', { name: '닫기' }));

      await userEvent.click(screen.getByRole('button', { name: '접기' }));

      expect(screen.queryByRole('region', { name: '결과 고치기' })).toBeNull();
      expect(screen.getByRole('button', { name: '결과 고치기' })).toHaveFocus();
    });
  });
});
