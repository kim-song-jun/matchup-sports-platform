import type { ReactElement, ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { __resetNavigationHistoryForTests, installNavigationHistory } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { createHistoryRouter, currentPath, settleHistory } from '@/test/history-router';
import { V1ApiError } from '@/lib/api-client';
import { TacticsBoardClient } from './tactics-board-client';

/**
 * Task 180 H7 A안 — 전술보드는 팀 내부 도구다(정본 §3). 선수 풀은 팀원 전체, 번호는 팀 등번호다.
 * 대회·리그 경기는 이번 경기 출전 명단으로 대기 칸만 「출전 / 출전 안 함」으로 가르고, 명단이 없는
 * 경기(친선)는 기존처럼 한 묶음이다. 편집기는 실물을 쓴다 — "칩 한 번 → 코트" 가 화면 끝까지 이어지는지가 계약이다.
 */

const apiMocks = vi.hoisted(() => ({
  useV1TacticsBoard: vi.fn(),
  useV1TeamMembers: vi.fn(),
  useV1SaveTacticsBoard: vi.fn(),
  useV1TeamGameRoster: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  useV1TacticsBoard: apiMocks.useV1TacticsBoard,
  useV1TeamMembers: apiMocks.useV1TeamMembers,
  useV1SaveTacticsBoard: apiMocks.useV1SaveTacticsBoard,
}));
vi.mock('@/hooks/use-v1-game-roster', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-game-roster')>()),
  useV1TeamGameRoster: apiMocks.useV1TeamGameRoster,
}));

const router = createHistoryRouter();
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  useRouter: () => router,
  usePathname: () => '/teams/team-1/tactics/game-1',
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return rtlRender(ui, {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
}

const TEAM_ID = 'team-1';
const GAME_ID = 'game-1';

const FUTSAL_CONFIG = {
  positions: [
    { code: 'GOLEIRO', label: '골레이로', short: 'GK', goalkeeper: true },
    { code: 'FIXO', label: '픽소', short: 'FX' },
    { code: 'ALA', label: '아라', short: 'AL' },
    { code: 'PIVO', label: '피보', short: 'PV' },
  ],
  formations: [
    { code: '1-2-1', label: '다이아몬드', outfield: 4, slots: [
      { position: 'FIXO', x: 50, y: 35 }, { position: 'ALA', x: 20, y: 58 },
      { position: 'ALA', x: 80, y: 58 }, { position: 'PIVO', x: 50, y: 83 },
    ] },
    { code: '2-2', label: '박스', outfield: 4, slots: [
      { position: 'FIXO', x: 28, y: 38 }, { position: 'FIXO', x: 72, y: 38 },
      { position: 'PIVO', x: 28, y: 76 }, { position: 'PIVO', x: 72, y: 76 },
    ] },
    { code: '2-2-1', label: '박스 + 피보', outfield: 5, slots: [
      { position: 'FIXO', x: 27, y: 33 }, { position: 'FIXO', x: 73, y: 33 }, { position: 'ALA', x: 22, y: 59 },
      { position: 'ALA', x: 78, y: 59 }, { position: 'PIVO', x: 50, y: 85 },
    ] },
  ],
  minPlayers: 3,
  maxPlayers: 6,
};

function member(userId: string, displayName: string, jerseyNumber: number | null) {
  return { userId, displayName, jerseyNumber, role: 'member', status: 'active' };
}

function boardEntry(overrides: Record<string, unknown> = {}) {
  return {
    userId: 'u1', displayName: '김선발', jerseyNumber: 7, position: null,
    positionX: 50, positionY: 40, started: true, goalkeeper: false, ...overrides,
  };
}

function boardData(overrides: Record<string, unknown> = {}) {
  return {
    gameSideId: 'side-1', sideKey: 'HOME', teamNameSnapshot: '성수 FC', formation: null, version: 1,
    updatedAt: null, updatedByUserId: null, starterCount: 0, benchCount: 0, entries: [],
    sportCode: 'futsal', playersPerSide: 5, lineupConfig: FUTSAL_CONFIG, ...overrides,
  };
}

function mockBoard(data: Record<string, unknown>) {
  apiMocks.useV1TacticsBoard.mockReturnValue({ isLoading: false, isError: false, error: null, refetch: vi.fn(), data });
}

function mockMembers(items: unknown[], viewerRole = 'manager') {
  apiMocks.useV1TeamMembers.mockReturnValue({ isLoading: false, isError: false, data: { items, viewerRole } });
}

const apiError = (statusCode: number, code: string) =>
  new V1ApiError({ status: 'error', timestamp: '2026-09-19T00:00:00Z', statusCode, code, message: '조회 실패' });

/** 이 경기에 출전 명단이 없다 — 친선은 404 GAME_ROSTER_NOT_AVAILABLE, 삭제된 팀매치 등은 404 GAME_NOT_FOUND. */
function mockNoRoster(code = 'GAME_ROSTER_NOT_AVAILABLE') {
  apiMocks.useV1TeamGameRoster.mockReturnValue({
    isLoading: false, isPending: false, isError: true, data: undefined, refetch: vi.fn(),
    error: apiError(404, code),
  });
}

function mockRoster(playingUserIds: string[]) {
  apiMocks.useV1TeamGameRoster.mockReturnValue({
    isLoading: false, isPending: false, isError: false, error: null, refetch: vi.fn(),
    data: { participants: playingUserIds.map((userId) => ({ userId })) },
  });
}

let mutateAsync: ReturnType<typeof vi.fn>;
type SavedEntry = { userId: string | null; displayName: string; jerseyNumber: number | null; started: boolean; positionX: number | null; position: string | null; goalkeeper: boolean };
function savedInput() {
  return mutateAsync.mock.calls[0][0] as { formation: string | null; entries: SavedEntry[] };
}

beforeEach(() => {
  mutateAsync = vi.fn().mockResolvedValue({ version: 2 });
  apiMocks.useV1SaveTacticsBoard.mockReturnValue({ mutateAsync, isPending: false });
  mockMembers([]);
  mockBoard(boardData());
  mockNoRoster();
});

describe('TacticsBoardClient — 처음 여는 풋살 보드', () => {
  const roster = [member('u1', '선수01', 1), member('u2', '선수02', 2), member('u10', '팀장1', 10)];

  it('풋살 코트와 5:5 대형(필드 4명)만 보이고, 저장 전 판은 첫 대형으로 연다', () => {
    mockMembers(roster);
    mockBoard(boardData({ version: 0 }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(screen.getByRole('application', { name: '코트 배치 보드' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^1-2-1\s/ })[0]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: /^2-2\s/ })[0]).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^2-2-1\s/ })).not.toBeInTheDocument();
    expect(screen.getAllByText('5:5 경기예요. 필드 4명 대형만 보여요.')[0]).toBeInTheDocument();
    // 정본 "선후발 없음" — 안내 띠가 선발·후보를 말하지 않는다(W3-V5).
    const banner = screen.getByText(/팀원만 볼 수 있는 배치예요/);
    expect(banner).toHaveTextContent('성수 FC 팀원만 볼 수 있는 배치예요. 상대 팀과 관중에게는 등번호와 이름만 공개돼요.');
    expect(banner.textContent).not.toMatch(/선발|후보/);
  });

  it('팀원 전원이 대기 칩(등번호 순)이고, 한 번씩 누르면 GK → FX 순서로 코트에 앉아 그대로 저장된다', async () => {
    mockMembers([member('u10', '팀장1', 10), ...roster.slice(0, 2)]);
    mockBoard(boardData({ version: 0 }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    const chips = within(screen.getByRole('list', { name: '대기 3명' })).getAllByRole('button');
    expect(chips.map((chip) => chip.getAttribute('aria-label'))).toEqual([
      '선수01(1번) 코트에 놓기', '선수02(2번) 코트에 놓기', '팀장1(10번) 코트에 놓기',
    ]);

    fireEvent.click(screen.getByRole('button', { name: '선수01(1번) 코트에 놓기' }));
    fireEvent.click(screen.getByRole('button', { name: '선수02(2번) 코트에 놓기' }));
    expect(screen.getByRole('button', { name: '선수01 (골키퍼), 등번호 1' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: '대기 1명' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'AL 자리, 비어 있음 — 다음에 놓일 자리' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '전술 저장' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    const input = savedInput();
    expect(input.formation).toBe('1-2-1');
    // 코트 밖 팀원(팀장1)은 싣지 않는다 — 팀원 목록에서 늘 다시 만들어진다.
    expect(input.entries.map((entry) => [entry.displayName, entry.started, entry.goalkeeper, entry.position])).toEqual([
      ['선수01', true, true, null],
      ['선수02', true, false, 'FIXO'],
    ]);
  });
});

describe('TacticsBoardClient — 이번 경기 출전 명단', () => {
  const team = [member('u1', '선수01', 1), member('u2', '선수02', 2), member('u3', '선수03', 3), member('u4', '선수04', 4), member('u5', '선수05', 5)];
  const chipLabels = (list: HTMLElement) => within(list).getAllByRole('button').map((chip) => chip.getAttribute('aria-label'));

  it('대기 칸을 출전 명단과 같은 사람끼리 「출전 대기」, 나머지는 「출전 안 함」 묶음으로 가른다', () => {
    mockMembers(team);
    mockRoster(['u1', 'u2', 'u3']);
    mockBoard(boardData({ version: 0 }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(chipLabels(screen.getByRole('list', { name: '출전 대기 3명' }))).toEqual([
      '선수01(1번) 코트에 놓기', '선수02(2번) 코트에 놓기', '선수03(3번) 코트에 놓기',
    ]);
    // 글자(묶음 이름·칩 이름)로도 구분된다 — 점선·회색만이 아니다.
    expect(chipLabels(screen.getByRole('list', { name: '출전 안 함 2명' }))).toEqual([
      '선수04(4번) 코트에 놓기, 이번 경기 명단에 없어요', '선수05(5번) 코트에 놓기, 이번 경기 명단에 없어요',
    ]);
    expect(screen.queryByRole('list', { name: /^대기 / })).not.toBeInTheDocument();
  });

  it('명단 밖 선수를 코트에 놓으면 안내가 뜨고, 놓은 배치는 막지 않고 그대로 저장된다', async () => {
    mockMembers(team);
    mockRoster(['u1', 'u2', 'u3']);
    mockBoard(boardData({ version: 0 }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    fireEvent.click(screen.getByRole('button', { name: '선수01(1번) 코트에 놓기' }));
    expect(screen.queryByText(/이번 경기 명단에 없는 선수예요/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '선수04(4번) 코트에 놓기, 이번 경기 명단에 없어요' }));
    expect(screen.getByText('선수04: 이번 경기 명단에 없는 선수예요.')).toBeInTheDocument();
    // 놓인 선수는 묶음에서 빠지고 남은 묶음 수가 따라온다.
    expect(screen.getByRole('list', { name: '출전 대기 2명' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: '출전 안 함 1명' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '전술 저장' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(savedInput().entries.map((entry) => entry.displayName)).toEqual(['선수01', '선수04']);
  });

  it('명단 밖 선수가 코트에 셋 이상이면 둘까지만 적고 나머지는 수로 말한다', () => {
    mockMembers(team);
    mockRoster(['u1']);
    mockBoard(boardData({ version: 0 }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    for (const [name, number] of [['선수02', 2], ['선수03', 3], ['선수04', 4]] as const) {
      fireEvent.click(screen.getByRole('button', { name: `${name}(${number}번) 코트에 놓기, 이번 경기 명단에 없어요` }));
    }
    expect(screen.getByText('선수02, 선수03 외 1명: 이번 경기 명단에 없는 선수예요.')).toBeInTheDocument();
  });

  it('저장해 둔 배치에 명단 밖 선수가 코트에 있으면 열 때부터 안내한다 — 보는 팀원에게도', () => {
    mockMembers(team, 'member');
    mockRoster(['u1']);
    mockBoard(boardData({ entries: [boardEntry({ userId: 'u4', displayName: '선수04', jerseyNumber: 4 })] }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(screen.getByText('선수04: 이번 경기 명단에 없는 선수예요.')).toBeInTheDocument();
    // 읽기 전용에서도 묶음 이름이 말한다. 눌리는 칩은 없다.
    expect(screen.getByRole('list', { name: '출전 안 함 3명' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /코트에 놓기/ })).not.toBeInTheDocument();
  });

  it.each(['GAME_ROSTER_NOT_AVAILABLE', 'GAME_NOT_FOUND'])(
    '명단이 없는 경기(%s)는 지금처럼 팀원 전체가 한 묶음이고 안내도 없다',
    (code) => {
      mockMembers(team);
      mockNoRoster(code);
      mockBoard(boardData({ version: 0 }));
      render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

      expect(chipLabels(screen.getByRole('list', { name: '대기 5명' }))).toHaveLength(5);
      expect(screen.queryByRole('list', { name: /출전 안 함/ })).not.toBeInTheDocument();
      expect(screen.queryByText('이번 경기 출전 명단을 불러오지 못했어요')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '선수04(4번) 코트에 놓기' }));
      expect(screen.queryByText(/이번 경기 명단에 없는 선수예요/)).not.toBeInTheDocument();
    },
  );

  it('명단 조회가 다른 404 코드로 실패하면 명단 없음으로 읽지 않고 오류를 보인다', () => {
    mockMembers(team);
    mockNoRoster('SOMETHING_ELSE');
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    expect(screen.getByText('이번 경기 출전 명단을 불러오지 못했어요')).toBeInTheDocument();
  });

  it('명단 응답이 아직 오지 않았으면(오프라인으로 멈춘 경우 포함) 팀원 전체를 먼저 그리지 않고 로딩을 보인다', () => {
    mockMembers(team);
    // 오프라인이면 isLoading 은 false 인 채 isPending 만 true 로 남는다.
    apiMocks.useV1TeamGameRoster.mockReturnValue({
      isLoading: false, isPending: true, isError: false, error: null, data: undefined, refetch: vi.fn(),
    });
    mockBoard(boardData({ version: 0 }));
    const { container } = render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(container.querySelector('.tm-skeleton')).not.toBeNull();
    expect(screen.queryByRole('list', { name: /대기/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('application')).not.toBeInTheDocument();
  });

  it('안내 영역은 안내가 없을 때도 마운트돼 있고, 명단 밖 선수가 생기면 같은 영역의 글자만 바뀐다', () => {
    // 보는 팀원 + 대기 0명 — 예전에는 이 조합에서 안내가 생기는 순간 영역이 새로 마운트됐다.
    mockMembers([member('u4', '선수04', 4)], 'member');
    mockRoster(['u4']);
    mockBoard(boardData({ entries: [boardEntry({ userId: 'u4', displayName: '선수04', jerseyNumber: 4 })] }));
    const view = render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    const region = screen.getAllByRole('status').find((node) => node.classList.contains('sr-only'));
    expect(region).toBeDefined();
    expect(region).toHaveTextContent('');

    mockRoster(['u1']);
    view.rerender(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    expect(region).toBeInTheDocument();
    expect(region).toHaveTextContent('선수04: 이번 경기 명단에 없는 선수예요.');
    expect(region).not.toHaveClass('sr-only');
  });

  it('명단 조회가 그 밖의 이유로 실패하면 팀원 전체로 둘러대지 않고 재시도를 준다', () => {
    const refetch = vi.fn();
    apiMocks.useV1TeamGameRoster.mockReturnValue({
      isLoading: false, isError: true, data: undefined, refetch, error: apiError(500, 'INTERNAL_ERROR'),
    });
    mockMembers(team);
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(screen.getByText('이번 경기 출전 명단을 불러오지 못했어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(screen.queryByRole('application')).not.toBeInTheDocument();
  });

  it('이미 받은 명단이 있으면 갱신 실패가 편집 중인 보드를 가리지 않는다', () => {
    mockMembers(team);
    apiMocks.useV1TeamGameRoster.mockReturnValue({
      isLoading: false, isError: true, refetch: vi.fn(), error: apiError(500, 'INTERNAL_ERROR'),
      data: { participants: [{ userId: 'u1' }] },
    });
    mockBoard(boardData({ version: 0 }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(screen.getByRole('application', { name: '코트 배치 보드' })).toBeInTheDocument();
    expect(screen.getByRole('list', { name: '출전 안 함 4명' })).toBeInTheDocument();
  });

  it('고른 대형에 나오는 자리만 서버 자리 이름으로 코트 아래에 풀어 쓴다', () => {
    mockMembers(team);
    mockRoster(['u1']);
    mockBoard(boardData({ version: 0, formation: null }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    // 저장 전 판은 첫 대형(1-2-1: FIXO·ALA·PIVO)으로 열린다.
    expect(screen.getByText('자리 · GK 골레이로 · FX 픽소 · AL 아라 · PV 피보')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /^2-2\s/ })[0]);
    // 2-2 는 FIXO·PIVO 만 쓴다.
    expect(screen.getByText('자리 · GK 골레이로 · FX 픽소 · PV 피보')).toBeInTheDocument();
  });
});

describe('TacticsBoardClient — 페이지 여백', () => {
  it('좌우는 셸 표준 여백이다 — 390 에서 대기 칩이 화면 끝에 붙지 않게 (W3-V4)', () => {
    mockMembers([member('u1', '선수01', 1)]);
    const { container } = render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    const page = container.firstElementChild as HTMLElement;
    expect(page).toContainElement(screen.getByRole('application', { name: '코트 배치 보드' }));
    expect(page.style.paddingLeft).toBe('var(--v1-shell-page-x)');
    expect(page.style.paddingRight).toBe('var(--v1-shell-page-x)');
  });
});

describe('TacticsBoardClient — 번호는 팀 등번호', () => {
  it('저장 당시 번호(7)가 아니라 지금 팀 등번호(10)를 보이고, 그 번호로 저장한다', async () => {
    mockMembers([member('u1', '김선발', 10)]);
    mockBoard(boardData({ entries: [boardEntry()] }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    const token = screen.getByRole('button', { name: '김선발, 등번호 10' });
    expect(token).toHaveTextContent(/^10$/);

    // 대형을 고르면 코트 위 선수가 자리로 옮겨진다(확인 후) — 저장할 변경을 만든다.
    fireEvent.click(screen.getAllByRole('button', { name: /^1-2-1\s/ })[0]);
    fireEvent.click(screen.getByRole('button', { name: '포메이션 바꾸기' }));
    fireEvent.click(screen.getByRole('button', { name: '전술 저장' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(savedInput().entries).toEqual([expect.objectContaining({ userId: 'u1', jerseyNumber: 10 })]);
  });
});

describe('TacticsBoardClient — 옛 저장 데이터 읽기', () => {
  // H7 이전 판: 대형 없음(자유 배치), 선발·배치됨 / 선발·배치 전 / 후보 세 가지가 섞여 있다.
  const legacy = boardData({
    sportCode: 'football', playersPerSide: 11,
    lineupConfig: { positions: [], formations: [], minPlayers: 7, maxPlayers: 11 },
    entries: [
      boardEntry(),
      boardEntry({ userId: 'u2', displayName: '박배치전', jerseyNumber: 8, positionX: null, positionY: null }),
      boardEntry({ userId: 'u3', displayName: '이후보', jerseyNumber: 9, started: false, positionX: null, positionY: null }),
    ],
  });

  it('자유 배치 좌표는 그대로 코트에, 나머지는 대기로 읽고 아무도 잃지 않는다', () => {
    mockMembers([member('u1', '김선발', 7), member('u2', '박배치전', 8), member('u3', '이후보', 9)]);
    mockBoard(legacy);
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(screen.getByRole('application', { name: '피치 배치 보드' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '김선발, 등번호 7' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: '대기 2명' })).getAllByRole('button').map((chip) => chip.getAttribute('aria-label')))
      .toEqual(['박배치전(8번) 피치에 놓기', '이후보(9번) 피치에 놓기']);
    expect(within(screen.getByRole('button', { name: /^포메이션 .*변경하기$/ })).getByText('자유 배치')).toBeInTheDocument();
  });

  it('저장하면 코트 위 선수만 선발로 남고, 옛 "배치 전" 선발은 대기(저장 안 함)가 된다', async () => {
    mockMembers([member('u1', '김선발', 7), member('u2', '박배치전', 8), member('u3', '이후보', 9)]);
    mockBoard(legacy);
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    fireEvent.click(screen.getByRole('button', { name: '김선발 배치 취소' }));
    fireEvent.click(screen.getByRole('button', { name: '전술 저장' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
    expect(savedInput()).toMatchObject({ formation: null, entries: [] });
  });
});

describe('TacticsBoardClient — 보는 사람', () => {
  it('일반 팀원은 코트와 대기 명단을 보기만 한다 — 놓기·빼기·저장이 없다', () => {
    mockMembers([member('u1', '김선발', 7), member('u2', '한대기', 3)], 'member');
    mockBoard(boardData({ entries: [boardEntry()] }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);

    expect(screen.getByRole('button', { name: '김선발, 등번호 7' })).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: '대기 1명' })).getByText('한대기')).toBeInTheDocument();
    expect(screen.getByText('코트 1명 · 대기 1명.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /코트에 놓기$|배치 취소$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '전술 저장' })).not.toBeInTheDocument();
    // 왜 못 누르는지 한 줄로 말한다(W3-V3).
    expect(screen.getByText('보기 전용이에요. 배치는 팀장·매니저가 정해요.')).toBeInTheDocument();
  });

  it('팀장·매니저에게는 보기 전용 안내가 없다 (대조군)', () => {
    mockMembers([member('u1', '김선발', 7), member('u2', '한대기', 3)], 'owner');
    mockBoard(boardData({ entries: [boardEntry()] }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    expect(screen.queryByText(/보기 전용/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '한대기(3번) 코트에 놓기' })).toBeInTheDocument();
  });

  it('보드에 게스트(userId 없음)로 있는 사람은 같은 이름의 팀원 칩을 또 만들지 않는다', () => {
    mockMembers([member('u1', '김선발', 7), member('u9', '한대기', 3)]);
    mockBoard(boardData({ entries: [boardEntry({ userId: null })] }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    expect(screen.queryByRole('button', { name: /^김선발\(/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '한대기(3번) 코트에 놓기' })).toBeInTheDocument();
  });

  it('보드에 있는 사람과 이름만 같은 다른 팀원은 대기에 남는다', () => {
    mockMembers([member('u1', '김선발', 7), member('u2', '김선발', 11)]);
    mockBoard(boardData({ entries: [boardEntry()] }));
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    expect(screen.getByRole('button', { name: '김선발(11번) 코트에 놓기' })).toBeInTheDocument();
  });
});

describe('전술 조회 실패', () => {
  it.each([403, 404, 500])('첫 조회 %i 오류를 로딩 화면에 숨기지 않는다', (statusCode) => {
    apiMocks.useV1TacticsBoard.mockReturnValue({
      isLoading: false, isError: true, data: undefined, refetch: vi.fn(),
      error: new V1ApiError({ status: 'error', timestamp: '2026-09-19T00:00:00Z', statusCode, code: 'TACTICS_ERROR', message: '조회 실패' }),
    });
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    expect(screen.getByText(statusCode === 403 ? '이 팀의 전술은 볼 수 없어요' : '전술을 불러오지 못했어요')).toBeInTheDocument();
    if (statusCode === 403) expect(screen.getByText('전술보드는 그 팀의 팀원만 볼 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '전술 저장' })).not.toBeInTheDocument();
    if (statusCode === 500) expect(screen.getByRole('button', { name: /다시 시도/ })).toBeInTheDocument();
  });

  it('팀원 조회 실패를 빈 명단으로 표시하지 않고 재시도할 수 있다', () => {
    const refetch = vi.fn();
    apiMocks.useV1TeamMembers.mockReturnValue({ isLoading: false, isError: true, data: undefined, error: new Error('연결 실패'), refetch });
    render(<TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />);
    expect(screen.getByText('팀원을 불러오지 못했어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /다시 시도/ }));
    expect(refetch).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: '전술 저장' })).not.toBeInTheDocument();
  });
});

describe('#1540 전술보드 실제 편집기와 Back 이탈', () => {
  const TEAM_RETURN = '/teams/team-1?tab=members';
  const BOARD_URL = '/teams/team-1/tactics/game-1';
  const TITLE = '작성 중인 내용이 사라져요. 나갈까요?';
  const step = async (action: () => void, ticks = 10) => {
    await act(async () => { action(); await settleHistory(ticks); });
  };
  const boardWithBack = () => <>
    <AppBackLink fallbackHref="/teams/team-1">뒤로</AppBackLink>
    <TacticsBoardClient teamId={TEAM_ID} gameId={GAME_ID} />
  </>;
  const renderWithBack = () => render(boardWithBack());
  const place = () => fireEvent.click(screen.getByRole('button', { name: '선수01(1번) 코트에 놓기' }));
  const back = () => fireEvent.click(screen.getByRole('link', { name: '뒤로가기' }));
  const placed = () => {
    expect(screen.getByRole('button', { name: '선수01 (골키퍼), 등번호 1' })).toBeInTheDocument();
    expect(screen.getByText('코트 1명 · 대기 0명. 저장하지 않은 변경이 있어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '전술 저장' })).toBeEnabled();
  };

  beforeEach(() => {
    __resetOverlayHistoryForTests();
    __resetNavigationHistoryForTests();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/home');
    installNavigationHistory();
    window.history.pushState({}, '', TEAM_RETURN);
    window.history.pushState({}, '', BOARD_URL);
    vi.clearAllMocks();
    mockMembers([member('u1', '선수01', 1)], 'owner');
    mockBoard(boardData({ version: 0 }));
  });
  afterEach(async () => {
    cleanup();
    await settleHistory(10);
    __resetOverlayHistoryForTests();
    __resetNavigationHistoryForTests();
    vi.clearAllMocks();
  });

  it.each(['계속 작성', 'Escape'])('dirty page Back 후 %s는 배치를 유지하고 반복 Back에도 한 번씩 확인한다', async (cancel) => {
    renderWithBack();
    place();
    await step(back);
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
    expect(currentPath()).toBe(BOARD_URL);
    expect(mutateAsync).not.toHaveBeenCalled();
    await step(() => cancel === 'Escape'
      ? fireEvent.keyDown(document, { key: 'Escape' })
      : fireEvent.click(screen.getByRole('button', { name: '계속 작성' })));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(currentPath()).toBe(BOARD_URL);
    placed();
    await step(back);
    expect(screen.getAllByRole('dialog', { name: TITLE })).toHaveLength(1);
    await step(() => fireEvent.click(screen.getByRole('button', { name: '계속 작성' })));
    placed();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('나가기를 선택한 뒤에만 실제 Back 목적지로 이동하고 재진입은 서버 baseline이다', async () => {
    const mounted = renderWithBack();
    place();
    await step(back);
    expect(currentPath()).toBe(BOARD_URL);
    await step(() => fireEvent.click(screen.getByRole('button', { name: '나가기' })));
    expect(currentPath()).toBe(TEAM_RETURN);
    expect(mutateAsync).not.toHaveBeenCalled();
    mounted.unmount();
    await step(() => window.history.pushState({}, '', BOARD_URL));
    renderWithBack();
    expect(screen.getByRole('list', { name: '대기 1명' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '선수01 (골키퍼), 등번호 1' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장됨' })).toBeDisabled();
  });

  it('browser Back 경계도 제자리에 확인하고 계속 작성 또는 나가기를 따른다', async () => {
    renderWithBack();
    place();
    await step(() => window.history.back());
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
    expect(currentPath()).toBe(BOARD_URL);
    await step(() => fireEvent.click(screen.getByRole('button', { name: '계속 작성' })));
    placed();
    await step(() => window.history.back());
    await step(() => fireEvent.click(screen.getByRole('button', { name: '나가기' })));
    expect(currentPath()).toBe(TEAM_RETURN);
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it.each(['owner', 'member'])('clean %s는 page Back에서 불필요한 확인 없이 기존 목적지로 간다', async (role) => {
    mockMembers([member('u1', '선수01', 1)], role);
    renderWithBack();
    await step(back);
    expect(currentPath()).toBe(TEAM_RETURN);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('실제 편집 결과 저장 성공 뒤에는 clean으로 Back한다', async () => {
    renderWithBack();
    place();
    await step(() => fireEvent.click(screen.getByRole('button', { name: '전술 저장' })));
    expect(savedInput()).toMatchObject({ formation: '1-2-1', entries: [expect.objectContaining({ userId: 'u1', started: true, goalkeeper: true })] });
    expect(await screen.findByText('전술을 저장했어요.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '저장됨' })).toBeDisabled();
    await step(back);
    expect(currentPath()).toBe(TEAM_RETURN);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mutateAsync).toHaveBeenCalledOnce();
  });

  it.each([new Error('연결 실패'), new V1ApiError({ status: 'error', timestamp: '2026-10-02T00:00:00Z', statusCode: 409, code: 'TACTICS_CONFLICT', message: '충돌' })])('저장 실패 %s는 배치와 실제 오류를 유지하고 Back을 계속 보호한다', async (caught) => {
    mutateAsync.mockRejectedValueOnce(caught);
    renderWithBack();
    place();
    await step(() => fireEvent.click(screen.getByRole('button', { name: '전술 저장' })));
    expect(screen.getByText(caught instanceof V1ApiError
      ? '다른 팀장·매니저가 먼저 저장했어요. 새로고침해서 최신 배치를 불러온 뒤 다시 저장해 주세요.'
      : '연결 실패')).toBeInTheDocument();
    placed();
    await step(back);
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
    expect(currentPath()).toBe(BOARD_URL);
    await step(() => fireEvent.click(screen.getByRole('button', { name: '계속 작성' })));
    placed();
    expect(mutateAsync).toHaveBeenCalledOnce();
  });

  it('dirty beforeunload는 취소 가능하며 저장 성공 후에는 남은 경고가 없다', async () => {
    renderWithBack();
    place();
    const dirtyUnload = new Event('beforeunload', { cancelable: true });
    expect(window.dispatchEvent(dirtyUnload)).toBe(false);
    expect(dirtyUnload.defaultPrevented).toBe(true);
    await step(() => fireEvent.click(screen.getByRole('button', { name: '전술 저장' })));
    const cleanUnload = new Event('beforeunload', { cancelable: true });
    expect(window.dispatchEvent(cleanUnload)).toBe(true);
    expect(cleanUnload.defaultPrevented).toBe(false);
  });

  it.each(['board', 'members', 'loading'])('편집 중 %s 조회 상태로 바뀌어도 이탈 확인을 렌더하고 복구 뒤 작성분을 유지한다', async (state) => {
    const mounted = renderWithBack();
    place();
    if (state === 'board') {
      apiMocks.useV1TacticsBoard.mockReturnValue({ isError: true, isLoading: false, error: new Error('보드 연결 실패'), data: undefined });
    } else if (state === 'members') {
      apiMocks.useV1TeamMembers.mockReturnValue({ isError: true, isLoading: false, error: new Error('명단 연결 실패'), data: undefined });
    } else {
      apiMocks.useV1TacticsBoard.mockReturnValue({ isError: false, isLoading: true, data: undefined });
    }
    mounted.rerender(boardWithBack());
    expect(screen.queryByRole('application', { name: '코트 배치 보드' })).not.toBeInTheDocument();
    await step(back);
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
    expect(currentPath()).toBe(BOARD_URL);
    await step(() => fireEvent.click(screen.getByRole('button', { name: '계속 작성' })));
    mockBoard(boardData({ version: 0 }));
    mockMembers([member('u1', '선수01', 1)], 'owner');
    mounted.rerender(boardWithBack());
    placed();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
