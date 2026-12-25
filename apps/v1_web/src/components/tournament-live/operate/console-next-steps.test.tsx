import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1TournamentOperationsBoardItem } from '@/types/api';
import { PublicDetailAccessContext } from '../result-public-view';
import { ConsoleNextSteps } from './console-next-steps';

const mocks = vi.hoisted(() => ({
  useV1Tournament: vi.fn(),
  useOperationsBoardAll: vi.fn(),
  refetch: vi.fn(),
  usePathname: vi.fn(),
  useTournamentOpsRole: vi.fn(),
  push: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1Tournament: (...args: unknown[]) => mocks.useV1Tournament(...args),
}));
vi.mock('../use-operations-board-all', () => ({
  useOperationsBoardAll: (...args: unknown[]) => mocks.useOperationsBoardAll(...args),
}));
vi.mock('@/components/tournament-ops/role-context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/tournament-ops/role-context')>()),
  useTournamentOpsRole: () => mocks.useTournamentOpsRole(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.usePathname(),
  useRouter: () => ({ push: mocks.push }),
}));

function boardItem(fixtureId: string, over: Partial<V1TournamentOperationsBoardItem> = {}): V1TournamentOperationsBoardItem {
  return {
    fixtureId,
    tournamentId: 'league-1',
    round: null,
    fixtureNumber: null,
    legNumber: null,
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

// 훅이 돌려주는 값 중 이 카드가 읽는 것만. 기본은 "확정 뒤 새로 받아 와 쉬는 중"이다.
function boardOf(data: typeof BOARD | undefined, over: Record<string, unknown> = {}) {
  return { data, isFetching: false, isFetchedAfterMount: true, isError: false, refetch: mocks.refetch, ...over };
}

// m1(A구장·방금 끝남) → m2(B구장) → m3(A구장) 순서로 일정이 잡혀 있다 — m1 다음 "같은 구장" 경기는 m3 다.
const BOARD = {
  items: [
    boardItem('m1', { scheduledAt: '2026-12-20T01:00:00Z', gameState: 'ENDED', homeTeamName: '마포 레인저스', awayTeamName: '한강 로버스' }),
    boardItem('m2', { scheduledAt: '2026-12-20T01:30:00Z', fieldId: 'field-b', fieldName: 'B구장', homeTeamName: '서촌 SC', awayTeamName: '송파 유나이티드' }),
    boardItem('m3', { scheduledAt: '2026-12-20T02:00:00Z', homeTeamName: '한강 로버스', awayTeamName: '송파 유나이티드' }),
  ],
  liveWarnings: [],
};
const BOARD_LAST_ON_FIELD = { items: BOARD.items.filter((entry) => entry.fixtureId !== 'm3'), liveWarnings: [] };

const LEAGUE_DETAIL = { kind: 'regular_league', fixtures: [], leagueFixtures: [], participantTeams: [] };
const NEXT_LABEL = '한강 로버스 vs 송파 유나이티드';

function renderSteps(props: Partial<React.ComponentProps<typeof ConsoleNextSteps>> = {}) {
  const onOpenFix = vi.fn();
  const view = render(<ConsoleNextSteps tournamentId="league-1" fixtureId="m1" onOpenFix={onOpenFix} {...props} />);
  return { ...view, onOpenFix };
}

function tick(seconds: number) {
  for (let step = 0; step < seconds; step += 1) act(() => void vi.advanceTimersByTime(1000));
}

describe('ConsoleNextSteps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.usePathname.mockReturnValue('/admin/live/league-1/fixtures/m1/operate');
    mocks.useTournamentOpsRole.mockReturnValue('TOURNAMENT_DIRECTOR');
    mocks.useV1Tournament.mockReturnValue({ data: LEAGUE_DETAIL, isSuccess: true });
    mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD));
  });

  describe('이미 확정된 경기를 다시 연 경우 (자동 이동 없음)', () => {
    it('리그 순위표와, 같은 구장의 다음 경기 링크가 나오고 저절로 넘어가지 않는다', () => {
      vi.useFakeTimers();
      try {
        renderSteps();
        tick(10);

        expect(screen.getByRole('link', { name: '순위표 보기' })).toHaveAttribute('href', '/league-matches/league-1');
        // m2 는 일정상 m3 보다 앞서지만 다른 구장이라 건너뛴다.
        expect(screen.getByRole('link', { name: `다음 경기 · ${NEXT_LABEL}` })).toHaveAttribute(
          'href',
          '/admin/live/league-1/fixtures/m3/operate',
        );
        expect(screen.queryByText(/곧 .*넘어가요/)).toBeNull();
        expect(mocks.push).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('스태프 표면에서 열었으면 스태프 콘솔 경로로 이어진다', () => {
      mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/league-1/fixtures/m1/operate');
      renderSteps();

      expect(screen.getByRole('link', { name: /다음 경기/ })).toHaveAttribute('href', '/tournament-ops/tournaments/league-1/fixtures/m3/operate');
    });

    it('대회: 대회 결과 화면으로 이어지고, 같은 구장에 남은 경기가 없으면 다음 경기 링크가 없다', () => {
      mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/fixtures/m1/operate');
      mocks.useV1Tournament.mockReturnValue({ isSuccess: true, data: { ...LEAGUE_DETAIL, kind: 'regular_tournament' } });
      mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD_LAST_ON_FIELD));
      renderSteps({ tournamentId: 't-1' });

      expect(screen.getByRole('link', { name: '대회 결과 보기' })).toHaveAttribute('href', '/tournaments/t-1/results');
      expect(screen.queryByRole('link', { name: /다음 경기/ })).toBeNull();
      // 자동 이동으로 열린 화면이 아니므로 "이어서 넘어갈 경기가 없어요" 안내도 두지 않는다.
      expect(screen.queryByText(/넘어갈 경기가 없어요/)).toBeNull();
    });

    it('다음 경기의 팀이 아직 정해지지 않았으면 「다음 경기(팀 미정)」 링크로만 이어진다', () => {
      mocks.useOperationsBoardAll.mockReturnValue(
        boardOf({ items: [BOARD.items[0], boardItem('m5', { scheduledAt: '2026-12-20T02:00:00Z' })], liveWarnings: [] }),
      );
      renderSteps();

      expect(screen.getByRole('link', { name: '다음 경기(팀 미정)' })).toHaveAttribute('href', '/admin/live/league-1/fixtures/m5/operate');
    });

    it('보드를 아직 못 받았으면 다음 경기를 지어내지 않는다', () => {
      mocks.useOperationsBoardAll.mockReturnValue(boardOf(undefined, { isFetching: true, isFetchedAfterMount: false }));
      renderSteps();

      expect(screen.queryByRole('link', { name: /다음 경기/ })).toBeNull();
    });

    it('대회 상세를 아직 못 받았으면 공개 화면 링크도 이유도 두지 않는다', () => {
      mocks.useV1Tournament.mockReturnValue({ data: undefined, isSuccess: false, isError: false });
      renderSteps();

      expect(screen.queryByRole('link', { name: /대회 결과 보기|순위표 보기/ })).toBeNull();
      expect(screen.queryByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeNull();
    });

    it('공개 상세가 닫힌 대회(배정 응답이 알려 줌): 공개 상세를 묻지 않고 이유 한 줄을 둔다', () => {
      mocks.useV1Tournament.mockReturnValue({ data: undefined, isSuccess: false, isError: false, isPending: true });
      render(
        <PublicDetailAccessContext.Provider value="closed">
          <ConsoleNextSteps tournamentId="t-1" fixtureId="m1" onOpenFix={vi.fn()} />
        </PublicDetailAccessContext.Provider>,
      );

      expect(screen.getByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /대회 결과 보기|순위표 보기/ })).toBeNull();
      expect(mocks.useV1Tournament).toHaveBeenCalledWith('t-1', expect.objectContaining({ enabled: false }));
      // 비공개 대회여도 다음 경기는 담당자용 보드에서 읽는다.
      expect(screen.getByRole('link', { name: /다음 경기/ })).toBeInTheDocument();
    });

    it('비공개 대회: 404 가 될 「대회 결과 보기」 대신 이유 한 줄을 두고, 그 404 는 오류 로그로 보내지 않게 묻는다', () => {
      mocks.useV1Tournament.mockReturnValue({ data: undefined, isError: true, error: { code: 'TOURNAMENT_NOT_FOUND', message: '대회를 찾을 수 없어요.' } });
      renderSteps({ tournamentId: 't-1' });

      expect(screen.getByText('대회를 공개하면 참가자 화면에서 볼 수 있어요.')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /대회 결과 보기|순위표 보기/ })).toBeNull();
      expect(screen.getByRole('button', { name: '결과 고치기' })).toBeInTheDocument();
      expect(mocks.useV1Tournament).toHaveBeenCalledWith('t-1', expect.objectContaining({ expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] }));
    });
  });

  describe('결과 고치기는 콘솔 안에서 연다', () => {
    it('누르면 결과 화면으로 이동하지 않고 고치기를 여는 콜백을 부른다', () => {
      const { onOpenFix } = renderSteps();

      fireEvent.click(screen.getByRole('button', { name: '결과 고치기' }));

      expect(onOpenFix).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('link', { name: '결과 고치기' })).toBeNull();
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('플랫폼 운영자에게도 열린다', () => {
      mocks.useTournamentOpsRole.mockReturnValue('PLATFORM_OPS');
      renderSteps();

      expect(screen.getByRole('button', { name: '결과 고치기' })).toBeInTheDocument();
    });

    it.each(['FIELD_OPERATOR', 'SUPPORT_READONLY'] as const)('%s 는 고칠 권한이 없어 버튼을 보이지 않는다 (순위표는 그대로)', (role) => {
      mocks.useTournamentOpsRole.mockReturnValue(role);
      renderSteps();

      expect(screen.queryByRole('button', { name: '결과 고치기' })).toBeNull();
      expect(screen.getByRole('link', { name: '순위표 보기' })).toBeInTheDocument();
    });
  });

  describe('방금 확정한 경기: 같은 구장의 다음 경기로 자동 이동', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const NEXT_HREF = '/admin/live/league-1/fixtures/m3/operate';
    const armedUi = (props: Partial<React.ComponentProps<typeof ConsoleNextSteps>> = {}) => (
      <ConsoleNextSteps tournamentId="league-1" fixtureId="m1" autoAdvance onOpenFix={vi.fn()} {...props} />
    );

    it('5초 세고 나서 같은 구장의 다음 경기 콘솔로 넘어간다', () => {
      renderSteps({ autoAdvance: true });

      expect(screen.getByRole('status')).toHaveTextContent(`곧 같은 A구장의 ${NEXT_LABEL}로 넘어가요`);
      tick(4);
      expect(mocks.push).not.toHaveBeenCalled();
      tick(1);

      expect(mocks.push).toHaveBeenCalledTimes(1);
      expect(mocks.push).toHaveBeenCalledWith(NEXT_HREF);
    });

    it('이동을 시작하면 카운트다운이 내려가 다시 부르지도, 멈춤으로 바뀌지도 않는다', () => {
      renderSteps({ autoAdvance: true });
      tick(5);

      expect(screen.getByRole('status')).toHaveTextContent('다음 경기로 이동하고 있어요.');
      expect(screen.queryByRole('button', { name: '여기 있기' })).toBeNull();
      // 이동하는 동안 화면을 눌러도 "멈췄어요"로 뒤바뀌지 않고, 시간이 더 흘러도 한 번 더 이동시키지 않는다.
      fireEvent.pointerDown(document.body);
      tick(10);

      expect(screen.getByRole('status')).toHaveTextContent('다음 경기로 이동하고 있어요.');
      expect(mocks.push).toHaveBeenCalledTimes(1);
    });

    it('「지금 가기」는 같은 목적지로 가는 링크고, 누르면 세던 카운트가 같은 곳으로 한 번 더 보내지 않는다', () => {
      renderSteps({ autoAdvance: true });
      tick(2);

      const go = screen.getByRole('link', { name: '지금 가기' });
      expect(go).toHaveAttribute('href', NEXT_HREF);
      go.addEventListener('click', (event) => event.preventDefault()); // jsdom 은 실제 이동을 구현하지 않는다
      fireEvent.click(go);
      tick(10);

      // 이동은 링크가 한다 — 카운트다운이 살아 있으면 여기서 push 가 한 번 더 불린다.
      expect(mocks.push).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('다음 경기로 이동하고 있어요.');
    });

    it('「여기 있기」를 누르면 멈추고, 수동 이동 링크가 남는다', () => {
      renderSteps({ autoAdvance: true });
      tick(2);

      fireEvent.click(screen.getByRole('button', { name: '여기 있기' }));
      tick(10);

      expect(mocks.push).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('자동 이동을 멈췄어요');
      expect(screen.queryByRole('button', { name: '여기 있기' })).toBeNull();
      expect(screen.getByRole('link', { name: `다음 경기 · ${NEXT_LABEL}` })).toHaveAttribute('href', NEXT_HREF);
    });

    it('이 영역 밖을 누르거나 키를 치면(다른 일을 하려는 것) 멈춘다', () => {
      const { unmount } = renderSteps({ autoAdvance: true });
      tick(2);
      fireEvent.pointerDown(document.body);
      tick(10);
      expect(mocks.push).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('자동 이동을 멈췄어요');
      unmount();

      renderSteps({ autoAdvance: true });
      tick(2);
      fireEvent.keyDown(document.body, { key: 'Tab' });
      tick(10);
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('이 영역 안의 버튼을 누르는 것은 멈추지 않는다 — 카운트는 끝까지 센다', () => {
      renderSteps({ autoAdvance: true });

      fireEvent.pointerDown(screen.getByRole('link', { name: '지금 가기' }));
      tick(5);

      expect(mocks.push).toHaveBeenCalledTimes(1);
    });

    it('「결과 고치기」를 누르면 고치는 동안 자동으로 넘어가지 않는다', () => {
      const { onOpenFix } = renderSteps({ autoAdvance: true });
      tick(3);

      const fix = screen.getByRole('button', { name: '결과 고치기' });
      fireEvent.pointerDown(fix);
      fireEvent.click(fix);
      tick(10);

      expect(onOpenFix).toHaveBeenCalledTimes(1);
      expect(mocks.push).not.toHaveBeenCalled();
    });

    it('자동 이동을 한 번 읽어 간 뒤 부모가 값을 거둬도 세던 카운트는 이어진다', () => {
      const onConsumed = vi.fn();
      const { rerender } = renderSteps({ autoAdvance: true, onAutoAdvanceConsumed: onConsumed });
      expect(onConsumed).toHaveBeenCalledTimes(1);

      rerender(armedUi({ autoAdvance: false, onAutoAdvanceConsumed: onConsumed }));
      tick(5);

      expect(mocks.push).toHaveBeenCalledWith(NEXT_HREF);
    });

    describe('확정 이후에 새로 받은 보드로만 목적지를 정한다', () => {
      // 확정 전에 받아 둔 캐시에는 m3 가 같은 구장의 다음 경기였지만, 확정 뒤 새 보드에는 그 사이에 m4 가 끼어 있다.
      const FRESH = {
        items: [...BOARD.items, boardItem('m4', { scheduledAt: '2026-12-20T01:10:00Z', homeTeamName: '새 팀', awayTeamName: '다른 팀' })],
        liveWarnings: [],
      };

      it('새로 받는 동안은 캐시의 옛 일정으로 세지 않고 확인 중이라 알린다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD, { isFetching: true, isFetchedAfterMount: false }));
        renderSteps({ autoAdvance: true });
        tick(10);

        expect(screen.getByRole('status')).toHaveTextContent('다음 경기를 확인하고 있어요.');
        expect(screen.queryByText(/곧 .*넘어가요/)).toBeNull();
        expect(mocks.push).not.toHaveBeenCalled();
      });

      it('아직 받아 오기 시작하지 않은 캐시도 옛 것으로 보고 기다린다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD, { isFetching: false, isFetchedAfterMount: false }));
        renderSteps({ autoAdvance: true });
        tick(10);

        expect(screen.getByRole('status')).toHaveTextContent('다음 경기를 확인하고 있어요.');
        expect(mocks.push).not.toHaveBeenCalled();
      });

      it('새 보드가 오면 바뀐 일정의 다음 경기로 간다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD, { isFetching: true, isFetchedAfterMount: false }));
        const { rerender } = renderSteps({ autoAdvance: true });
        tick(3);

        mocks.useOperationsBoardAll.mockReturnValue(boardOf(FRESH));
        rerender(armedUi());
        expect(screen.getByRole('status')).toHaveTextContent('새 팀 vs 다른 팀으로 넘어가요');
        tick(5);

        expect(mocks.push).toHaveBeenCalledTimes(1);
        expect(mocks.push).toHaveBeenCalledWith('/admin/live/league-1/fixtures/m4/operate');
      });

      it('확인하는 동안 다른 곳을 눌렀으면 보드가 와도 세지 않고 수동 링크만 남긴다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD, { isFetching: true, isFetchedAfterMount: false }));
        const { rerender } = renderSteps({ autoAdvance: true });
        fireEvent.pointerDown(document.body);

        mocks.useOperationsBoardAll.mockReturnValue(boardOf(FRESH));
        rerender(armedUi());
        tick(10);

        expect(mocks.push).not.toHaveBeenCalled();
        expect(screen.queryByText(/곧 .*넘어가요/)).toBeNull();
        expect(screen.getByRole('link', { name: /다음 경기 · 새 팀 vs 다른 팀/ })).toBeInTheDocument();
      });

      it('세기 시작한 뒤에는 보드가 또 새로 와도(폴링) 처음 정한 목적지로 간다', () => {
        const { rerender } = renderSteps({ autoAdvance: true });
        tick(2);

        mocks.useOperationsBoardAll.mockReturnValue(boardOf(FRESH, { isFetching: true }));
        rerender(armedUi());
        tick(1);
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(FRESH));
        rerender(armedUi());
        tick(2);

        expect(mocks.push).toHaveBeenCalledTimes(1);
        expect(mocks.push).toHaveBeenCalledWith(NEXT_HREF);
      });
    });

    it('읽어 주는 영역(status)은 확인 중에서 세는 중으로 바뀌어도 같은 요소다', () => {
      mocks.useOperationsBoardAll.mockReturnValue(boardOf(undefined, { isFetching: true, isFetchedAfterMount: false }));
      const { rerender } = renderSteps({ autoAdvance: true });
      const region = screen.getByRole('status');
      expect(region).toHaveTextContent('다음 경기를 확인하고 있어요.');

      mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD));
      rerender(armedUi());

      expect(screen.getByRole('status')).toBe(region);
      expect(region).toHaveTextContent('넘어가요');
    });

    it('자동 이동을 켜지 않은 화면에도 읽어 주는 영역은 비어 있는 채로 있다', () => {
      renderSteps();

      expect(screen.getByRole('status')).toBeEmptyDOMElement();
    });

    describe('넘어갈 곳이 없거나 정할 수 없을 때', () => {
      it('같은 구장에 남은 경기가 없으면 넘어가지 않고 끝났다는 안내와 이동 링크를 보인다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD_LAST_ON_FIELD));
        renderSteps({ autoAdvance: true });
        tick(10);

        expect(mocks.push).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: '여기 있기' })).toBeNull();
        expect(screen.getByRole('status')).toHaveTextContent('A구장에서 이어서 넘어갈 경기가 없어요.');
        expect(screen.getByRole('link', { name: '운영 보드로' })).toHaveAttribute('href', '/admin/live/league-1/operations');
        expect(screen.getByRole('link', { name: '순위표 보기' })).toBeInTheDocument();
      });

      it('다음 경기의 팀이 정해지지 않았으면 넘어가지 않고 「다음 경기(팀 미정)」 링크만 보인다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(
          boardOf({ items: [BOARD.items[0], boardItem('m5', { scheduledAt: '2026-12-20T02:00:00Z' })], liveWarnings: [] }),
        );
        renderSteps({ autoAdvance: true });
        tick(10);

        expect(mocks.push).not.toHaveBeenCalled();
        expect(screen.queryByRole('button', { name: '여기 있기' })).toBeNull();
        expect(screen.getByRole('status')).toHaveTextContent('팀이 아직 정해지지 않아 자동으로 넘어가지 않아요');
        expect(screen.getByRole('link', { name: '다음 경기(팀 미정)' })).toHaveAttribute('href', '/admin/live/league-1/fixtures/m5/operate');
      });

      it('보드를 받지 못하면 넘어가지 않고 다시 시도와 운영 보드 링크를 보인다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(undefined, { isError: true }));
        renderSteps({ autoAdvance: true });
        tick(10);

        expect(mocks.push).not.toHaveBeenCalled();
        expect(screen.getByRole('status')).toHaveTextContent('다음 경기를 확인하지 못했어요.');
        expect(screen.getByRole('link', { name: '운영 보드로' })).toHaveAttribute('href', '/admin/live/league-1/operations');

        fireEvent.click(screen.getByRole('button', { name: '다시 시도' }));
        expect(mocks.refetch).toHaveBeenCalledTimes(1);
      });

      it('다시 시도해 받은 보드로는 이어서 센다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf(undefined, { isError: true }));
        const { rerender } = renderSteps({ autoAdvance: true });
        expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument();

        mocks.useOperationsBoardAll.mockReturnValue(boardOf(BOARD));
        rerender(armedUi());
        tick(5);

        expect(screen.queryByRole('button', { name: '다시 시도' })).toBeNull();
        expect(mocks.push).toHaveBeenCalledWith(NEXT_HREF);
      });

      it('보드에서 이 경기를 찾지 못하면 엉뚱한 곳으로 보내지 않고 같은 안내를 보인다', () => {
        mocks.useOperationsBoardAll.mockReturnValue(boardOf({ items: BOARD.items.slice(1), liveWarnings: [] }));
        renderSteps({ autoAdvance: true });
        tick(10);

        expect(mocks.push).not.toHaveBeenCalled();
        expect(screen.getByRole('status')).toHaveTextContent('다음 경기를 확인하지 못했어요.');
        expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument();
      });
    });

    it('화면을 떠나면(언마운트) 세던 카운트가 멈춰 이동하지 않는다', () => {
      const { unmount } = renderSteps({ autoAdvance: true });
      tick(2);

      unmount();
      tick(10);

      expect(mocks.push).not.toHaveBeenCalled();
    });
  });
});
