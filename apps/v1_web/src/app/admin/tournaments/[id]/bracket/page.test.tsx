import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewport } from '@/test/viewport';
import AdminTournamentBracketPage from './page';
import type { ReactNode } from 'react';
import type { UseBracketToolsInput } from '@/components/admin/bracket-canvas/use-bracket-tools';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
  tournament: { data: undefined as unknown },
  registrations: { data: undefined as unknown, isError: false, error: null as unknown, refetch: vi.fn() },
  admin: { tournamentId: 't-1', role: 'PLATFORM_OPS', canWrite: true, showToast: vi.fn(), basePath: undefined as string | undefined },
  tools: { isEmpty: false, create: null as null | { key: string; label: string } },
  openCreate: vi.fn(),
  openStagePool: vi.fn(),
  toolsInput: null as null | UseBracketToolsInput,
  stageView: { data: undefined as unknown },
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/tournaments/t-1/bracket',
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => mocks.searchParams,
}));
vi.mock('../tournament-admin-context', () => ({ useTournamentAdmin: () => mocks.admin }));
vi.mock('@/hooks/use-stage-plan', () => ({ useStagePlanView: (_id: string, options?: { enabled?: boolean }) => (options?.enabled === false ? { data: undefined } : mocks.stageView) }));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1AdminTournament: () => mocks.tournament,
  useV1AdminTournamentRegistrations: () => mocks.registrations,
  useSwitchV1AdminTournamentFormat: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
// 도구 줄의 계산과 그림은 각자의 시험이 있다 — 여기서는 페이지가 무엇을 어디에 엮는지만 본다.
vi.mock('@/components/admin/bracket-canvas/use-bracket-tools', () => ({
  useBracketTools: (input: UseBracketToolsInput) => {
    mocks.toolsInput = input;
    return { loading: false, isEmpty: mocks.tools.isEmpty, hasGroups: true, summary: '', unscheduledCount: 0, menus: { teamFill: [], match: [], timeVenue: [] }, create: mocks.tools.create, openCreate: mocks.openCreate, openStagePool: mocks.openStagePool, resetError: null, dialogs: null };
  },
}));
vi.mock('@/components/admin/bracket-canvas/bracket-tools-bar', () => ({
  BracketToolsBar: (props: { view: string; staged?: boolean; onViewChange: (view: 'canvas' | 'list' | 'stages') => void; children: ReactNode }) => (
    <div data-testid="tools-bar" data-view={props.view}>
      <div role="tablist" aria-label="대진 보기 방식">
        <button role="tab" aria-selected={props.view === 'canvas'} onClick={() => props.onViewChange('canvas')}>그림</button>
        <button role="tab" aria-selected={props.view === 'list'} onClick={() => props.onViewChange('list')}>목록</button>
        {props.staged ? (
          <button role="tab" aria-selected={props.view === 'stages'} onClick={() => props.onViewChange('stages')}>단계·편성</button>
        ) : null}
      </div>
      {props.children}
    </div>
  ),
}));
vi.mock('@/components/admin/stages/stage-plan-manager', () => ({
  StagePlanManager: (props: { compactNavigation?: boolean; initialPoolKey?: string | null }) => (
    <div data-testid="stage-plan-manager-inline" data-compact={String(Boolean(props.compactNavigation))} data-pool-key={props.initialPoolKey ?? ''} />
  ),
}));
vi.mock('@/components/admin/bracket-canvas/fixture-assignment-workspace', () => ({
  FixtureAssignmentWorkspace: ({ mode, onModeChange, children }: { mode: string | null; onModeChange: (next: null) => void; children: ReactNode }) => (
    <div data-testid="assignment-workspace" data-mode={mode ?? ''}><button type="button" onClick={() => onModeChange(null)}>패널 닫기</button>{children}</div>
  ),
}));
vi.mock('@/components/admin/bracket-canvas/bracket-canvas-workspace', () => ({
  BracketCanvasWorkspace: (props: { pool?: { key: string }; tiedRegistrationIds?: ReadonlySet<string>; tournamentId: string; format: string | undefined; canWrite: boolean; registrations: unknown[]; registrationsState: { status: string; truncated: boolean; refetchFailed: boolean; onRetry: () => void }; controls: object }) => (
 <div data-testid="workspace" data-pool={props.pool?.key} data-tied={[...(props.tiedRegistrationIds ?? [])].sort().join(',')} data-format={props.format ?? ''} data-can-write={String(props.canWrite)} data-registrations={props.registrations.length} data-reg-status={props.registrationsState.status} data-reg-truncated={String(props.registrationsState.truncated)} data-has-controls={String(typeof props.controls === 'object')}>
      <button type="button" onClick={props.registrationsState.onRetry}>재시도</button>
    </div>
  ),
}));
vi.mock('@/components/admin/bracket-canvas/bracket-canvas-mobile-screen', () => ({
  BracketCanvasMobileScreen: (props: { controls: object }) => <div data-testid="mobile-screen" data-has-controls={String(typeof props.controls === 'object')} />,
}));
vi.mock('../bracket-tab', () => ({
  BracketTab: (props: { tournamentId: string; canWrite: boolean; unscheduledOnly: boolean; registrations: unknown[] }) => (
    <div data-testid="list" data-unscheduled={String(props.unscheduledOnly)} data-registrations={props.registrations.length}>{props.tournamentId}</div>
  ),
}));

let restoreViewport: (() => void) | null = null;

beforeEach(() => {
  restoreViewport = installViewport(1280);
  vi.clearAllMocks();
  mocks.searchParams = new URLSearchParams();
  mocks.tournament.data = { format: 'knockout', registrationDeadlineAt: null, bracketPublishedAt: '2026-10-01T00:00:00.000Z', bracketPublishScheduledAt: null };
  mocks.registrations.data = { items: [{ id: 'r1' }, { id: 'r2' }], truncated: false };
  mocks.registrations.isError = false;
  mocks.registrations.error = null;
  mocks.tools.isEmpty = false;
  mocks.tools.create = { key: 'template', label: '템플릿으로 대진 만들기' };
  mocks.admin.canWrite = true;
  mocks.admin.basePath = undefined;
  mocks.stageView.data = undefined;
});

afterEach(() => {
  cleanup();
  restoreViewport?.();
  restoreViewport = null;
});

describe('AdminTournamentBracketPage — 도구 줄과 [그림 | 목록]', () => {
  it.each(['league', 'knockout', 'group_knockout', 'league_knockouts'])('%s 대진: 배정 패널 안에 도구 줄이 한 번만 나오고 그 아래에 그림이 있다', format => {
    mocks.tournament.data = { format };
    render(<AdminTournamentBracketPage />);
    expect(screen.getAllByTestId('tools-bar')).toHaveLength(1);
    expect(screen.getByTestId('assignment-workspace')).toContainElement(screen.getByTestId('tools-bar'));
    expect(screen.getByTestId('tools-bar')).toContainElement(screen.getByTestId('workspace'));
  });

  it('기본은 그림이다: 작업 영역에 대회 방식·쓰기 권한·참가팀·보기 컨트롤을 넘기고 목록은 그리지 않는다', () => {
    render(<AdminTournamentBracketPage />);
    expect(screen.getByRole('tab', { name: '그림' })).toHaveAttribute('aria-selected', 'true');
    const workspace = screen.getByTestId('workspace');
    expect(workspace).toHaveAttribute('data-format', 'knockout');
    expect(workspace).toHaveAttribute('data-can-write', 'true');
    expect(workspace).toHaveAttribute('data-registrations', '2');
    expect(workspace).toHaveAttribute('data-has-controls', 'true');
    expect(screen.queryByTestId('list')).not.toBeInTheDocument();
  });

  it('?view=list 이면 목록 화면(BracketTab)을 그대로 보여 주고, 공개·확정 팀 수 props 는 넘기지 않는다', () => {
    mocks.searchParams = new URLSearchParams('view=list');
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('tools-bar')).toHaveAttribute('data-view', 'list');
    expect(screen.getByRole('tab', { name: '목록' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('list')).toHaveTextContent('t-1');
    expect(screen.getByTestId('list')).toHaveAttribute('data-unscheduled', 'false');
    expect(screen.queryByTestId('workspace')).not.toBeInTheDocument();
  });

  it('알 수 없는 view 값은 그림으로 본다', () => {
    mocks.searchParams = new URLSearchParams('view=foo');
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('workspace')).toBeInTheDocument();
  });

  it('목록 탭을 누르면 주소에 view=list 를 남기고, 그림 탭은 view 만 지운다(다른 쿼리는 유지)', () => {
    const first = render(<AdminTournamentBracketPage />);
    fireEvent.click(screen.getByRole('tab', { name: '목록' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/admin/tournaments/t-1/bracket?view=list', { scroll: false });
    first.unmount();

    mocks.searchParams = new URLSearchParams('view=list&highlight=f1');
    render(<AdminTournamentBracketPage />);
    fireEvent.click(screen.getByRole('tab', { name: '그림' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/admin/tournaments/t-1/bracket?highlight=f1', { scroll: false });
  });

  it('그림에서 쿼리가 비면 경로만 남긴다', () => {
    mocks.searchParams = new URLSearchParams('view=list');
    render(<AdminTournamentBracketPage />);
    fireEvent.click(screen.getByRole('tab', { name: '그림' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/admin/tournaments/t-1/bracket', { scroll: false });
  });

  it('도구 줄의 시간 미정만 보기는 목록 화면에 그대로 전달된다', () => {
    mocks.searchParams = new URLSearchParams('view=list');
    render(<AdminTournamentBracketPage />);
    act(() => mocks.toolsInput!.controls.setUnscheduledOnly(true));
    expect(screen.getByTestId('list')).toHaveAttribute('data-unscheduled', 'true');
  });

  it('대회 정보를 아직 못 받았으면 방식을 모른 채로 넘기고 참가팀은 빈 목록이며 배정 패널 없이 그린다', () => {
    mocks.tournament.data = undefined;
    mocks.registrations.data = undefined;
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-format', '');
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-registrations', '0');
    expect(screen.queryByTestId('assignment-workspace')).not.toBeInTheDocument();
  });

  it('도구가 요청한 경기 열기는 보기를 바꾸면 비워진다 — 나중에 그림으로 돌아와도 패널이 뜻밖에 열리지 않는다', () => {
    mocks.searchParams = new URLSearchParams('view=list');
    const view = render(<AdminTournamentBracketPage />);
    act(() => mocks.toolsInput!.controls.requestFocus('fx-new'));
    expect(mocks.toolsInput!.controls.focusRequest).toEqual({ fixtureId: 'fx-new', nonce: 1 });
    // 같은 보기에서 다시 그려도 요청은 그대로다(대조군).
    view.rerender(<AdminTournamentBracketPage />);
    expect(mocks.toolsInput!.controls.focusRequest).not.toBeNull();
    mocks.searchParams = new URLSearchParams();
    view.rerender(<AdminTournamentBracketPage />);
    expect(mocks.toolsInput!.controls.focusRequest).toBeNull();
  });

  it('시간·구장 일괄 배정 패널은 도구 줄이 정하고(onAssignmentModeChange) 패널 닫기가 비운다', () => {
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('assignment-workspace')).toHaveAttribute('data-mode', '');
    act(() => mocks.toolsInput!.onAssignmentModeChange('court'));
    expect(screen.getByTestId('assignment-workspace')).toHaveAttribute('data-mode', 'court');
    act(() => mocks.toolsInput!.onAssignmentModeChange('time'));
    expect(screen.getByTestId('assignment-workspace')).toHaveAttribute('data-mode', 'time');
    fireEvent.click(screen.getByRole('button', { name: '패널 닫기' }));
    expect(screen.getByTestId('assignment-workspace')).toHaveAttribute('data-mode', '');
  });

  it('도구 줄에 대회·권한·역할과 같은 보기 컨트롤을 넘긴다', () => {
    render(<AdminTournamentBracketPage />);
    expect(mocks.toolsInput).toMatchObject({ tournamentId: 't-1', canWrite: true, role: 'PLATFORM_OPS' });
    expect(mocks.toolsInput!.registrations).toHaveLength(2);
  });
});

describe('AdminTournamentBracketPage — 폰(390)', () => {
  beforeEach(() => {
    restoreViewport?.();
    restoreViewport = installViewport(390);
  });

  it('기본은 폰 그림 화면이다', () => {
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('mobile-screen')).toHaveAttribute('data-has-controls', 'true');
    expect(screen.getByTestId('tools-bar')).toHaveAttribute('data-view', 'canvas');
    expect(screen.queryByTestId('list')).not.toBeInTheDocument();
  });

  it('?view=list 이면 폰에서도 목록 화면을 열고 폰 그림은 그리지 않는다', () => {
    mocks.searchParams = new URLSearchParams('view=list');
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('tools-bar')).toHaveAttribute('data-view', 'list');
    expect(screen.getByTestId('list')).toHaveTextContent('t-1');
    expect(screen.queryByTestId('mobile-screen')).not.toBeInTheDocument();
    expect(screen.queryByTestId('workspace')).not.toBeInTheDocument();
  });

  it('폰에서 목록 탭을 누르면 주소에 view=list 를 남기고, 그림 탭은 view 만 지운다', () => {
    const first = render(<AdminTournamentBracketPage />);
    fireEvent.click(screen.getByRole('tab', { name: '목록' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/admin/tournaments/t-1/bracket?view=list', { scroll: false });
    first.unmount();

    mocks.searchParams = new URLSearchParams('view=list');
    render(<AdminTournamentBracketPage />);
    fireEvent.click(screen.getByRole('tab', { name: '그림' }));
    expect(mocks.replace).toHaveBeenLastCalledWith('/admin/tournaments/t-1/bracket', { scroll: false });
  });
});

describe('AdminTournamentBracketPage — 빈 대진', () => {
  beforeEach(() => { mocks.tools.isEmpty = true; });

  it('그림 보기에서는 그림 대신 빈 상태와 「템플릿으로 대진 만들기」 하나가 나온다', () => {
    render(<AdminTournamentBracketPage />);
    expect(screen.queryByTestId('workspace')).not.toBeInTheDocument();
    expect(screen.getByText('아직 대진이 없어요')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '템플릿으로 대진 만들기' }));
    expect(mocks.openCreate).toHaveBeenCalledTimes(1);
  });

  it('?view=list 는 목록을 그대로 보여 준다(빈 상태로 가로채지 않는다)', () => {
    mocks.searchParams = new URLSearchParams('view=list');
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('list')).toBeInTheDocument();
    expect(screen.queryByText('아직 대진이 없어요')).not.toBeInTheDocument();
  });

  it('「직접 조 만들기」는 ?view=list 로 가는 링크다(다른 쿼리는 유지, 조별 목록이 없는 league_knockouts 는 없다)', () => {
    mocks.searchParams = new URLSearchParams('highlight=f1');
    render(<AdminTournamentBracketPage />);
    expect(screen.getByRole('link', { name: '직접 조 만들기' })).toHaveAttribute('href', '/admin/tournaments/t-1/bracket?highlight=f1&view=list');
    expect(screen.queryByRole('button', { name: '직접 조 만들기' })).not.toBeInTheDocument();
    cleanup();
    mocks.tournament.data = { format: 'league_knockouts' };
    render(<AdminTournamentBracketPage />);
    expect(screen.queryByRole('link', { name: '직접 조 만들기' })).not.toBeInTheDocument();
  });

  it('폰의 빈 상태에도 「직접 조 만들기」가 ?view=list 로 가는 링크로 있다(조별 목록이 없는 league_knockouts 는 없다)', () => {
    restoreViewport?.();
    restoreViewport = installViewport(390);
    render(<AdminTournamentBracketPage />);
    expect(screen.getByText('아직 대진이 없어요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '직접 조 만들기' })).toHaveAttribute('href', '/admin/tournaments/t-1/bracket?view=list');
    cleanup();
    mocks.tournament.data = { format: 'league_knockouts' };
    render(<AdminTournamentBracketPage />);
    expect(screen.queryByRole('link', { name: '직접 조 만들기' })).not.toBeInTheDocument();
  });

  it('읽기 전용에는 만들기 버튼이 없다', () => {
    mocks.admin.canWrite = false;
    mocks.tools.create = null;
    render(<AdminTournamentBracketPage />);
    expect(screen.getByText('아직 만들어진 대진이 없어요.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /대진 만들기/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '직접 조 만들기' })).not.toBeInTheDocument();
  });

  it.each([
    ['6팀 일반 토너먼트', { format: 'knockout', teamCount: 6 }, true],
    ['7팀 토너먼트', { format: 'knockout', teamCount: 7 }, false],
    ['이미 6강 방식', { format: 'knockout', teamCount: 6, sixTeamMode: true }, false],
    ['6팀이어도 리그', { format: 'league', teamCount: 6 }, false],
  ] as const)('%s: 「6강 방식을 먼저 정해요」 링크 = %s', (_name, tournament, shown) => {
    mocks.tournament.data = tournament;
    render(<AdminTournamentBracketPage />);
    const link = screen.queryByRole('link', { name: '6강 방식을 먼저 정해요' });
    if (shown) expect(link).toHaveAttribute('href', '/admin/tournaments/t-1/info?edit=rules');
    else expect(link).not.toBeInTheDocument();
  });
});

describe('AdminTournamentBracketPage — 빈 대진의 6강 안내는 같은 면의 대회 정보로 간다', () => {
  beforeEach(() => {
    mocks.tools.isEmpty = true;
    mocks.tournament.data = { format: 'knockout', teamCount: 6 };
  });

  it('대회 운영자 면(basePath 있음)에서는 /tournament-management 의 대회 정보로 간다', () => {
    mocks.admin.basePath = '/tournament-management/tournaments/t-1';
    render(<AdminTournamentBracketPage />);
    expect(screen.getByRole('link', { name: '6강 방식을 먼저 정해요' })).toHaveAttribute('href', '/tournament-management/tournaments/t-1/info?edit=rules');
  });

  it('플랫폼 어드민 면(basePath 없음)에서는 /admin 의 대회 정보로 간다', () => {
    render(<AdminTournamentBracketPage />);
    expect(screen.getByRole('link', { name: '6강 방식을 먼저 정해요' })).toHaveAttribute('href', '/admin/tournaments/t-1/info?edit=rules');
  });
});

describe('AdminTournamentBracketPage — 신청 목록 조회 상태를 그림 화면에 넘긴다', () => {
  it('그림에서 단계를 바꾸면 해당 단계의 첫 편성을 열고 편성을 따로 고를 수 있다', () => {
    mocks.tournament.data = { format: 'league_knockouts', stagePlan: { stages: [
      { key: 'pre', name: '예선', pools: [{ key: 'a', name: 'A조', format: 'league' }] },
      { key: 'finals', name: '본선', pools: [
        { key: 'upper', name: '상위', format: 'knockout' }, { key: 'lower', name: '하위', format: 'knockout' },
      ] },
    ] } };
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-pool', 'a');
    fireEvent.change(screen.getByRole('combobox', { name: '단계' }), { target: { value: 'finals' } });
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-pool', 'upper');
    fireEvent.change(screen.getByRole('combobox', { name: '편성' }), { target: { value: 'lower' } });
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-pool', 'lower');
  });

  it('데이터가 없고 에러도 없으면 pending, 에러면 error(빈 목록으로 숨기지 않는다)', () => {
    mocks.registrations.data = undefined;
    const { unmount } = render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-reg-status', 'pending');
    unmount();
    mocks.registrations.isError = true;
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-reg-status', 'error');
  });

  it('성공이면 success 이고 잘림 여부와 재시도(refetch)를 그대로 전달한다', () => {
    mocks.registrations.data = { items: [{ id: 'r1' }], truncated: true };
    render(<AdminTournamentBracketPage />);
    const workspace = screen.getByTestId('workspace');
    expect(workspace).toHaveAttribute('data-reg-status', 'success');
    expect(workspace).toHaveAttribute('data-reg-truncated', 'true');
    fireEvent.click(screen.getByRole('button', { name: '재시도' }));
    expect(mocks.registrations.refetch).toHaveBeenCalledTimes(1);
  });

  it('캐시된 참가 목록이 있으면 재조회 오류 중에도 목록 화면에 참가팀을 그대로 넘긴다', () => {
    mocks.searchParams = new URLSearchParams('view=list');
    mocks.registrations.data = { items: Array.from({ length: 12 }, (_, index) => ({ id: `r${index + 1}`, status: 'confirmed' })), truncated: false };
    mocks.registrations.isError = true;
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('list')).toHaveAttribute('data-registrations', '12');
  });
});

describe('AdminTournamentBracketPage — 자동 진출 완전 동률', () => {
  const plan = { version: 1, autoAdvance: true, stages: [
    { key: 'pre', name: '예선', pools: [{ key: 'pre-e', name: 'E조', format: 'league', capacity: 4, legs: 1, sources: [] }, { key: 'pre-a', name: 'A조', format: 'league', capacity: 4, legs: 1, sources: [] }] },
    { key: 'main', name: '본선', pools: [{ key: 'main-2', name: '2위 리그', format: 'league', capacity: 2, legs: 1, sources: [{ poolKey: 'pre-a', rank: 2 }, { poolKey: 'pre-e', rank: 2 }] }] },
  ] };
  function tiedView(assigned = false) {
    const base = { format: 'league', capacity: 2, legs: 1, generated: true, complete: true, stale: false, started: false, sourceVersion: 'v', fixtureIds: [], slots: [], standings: [] };
    return { revision: 5, config: plan, registrations: [], pools: [
      { ...base, key: 'pre-e', name: 'E조', stageKey: 'pre', stageName: '예선', stageIndex: 0, sources: [], assigned: true, candidates: [], registrationIds: ['e1', 'e2', 'e3', 'e4'] },
      { ...base, key: 'pre-a', name: 'A조', stageKey: 'pre', stageName: '예선', stageIndex: 0, sources: [], assigned: true, candidates: [], registrationIds: ['a1', 'a2', 'a3', 'a4'] },
      { ...base, key: 'main-2', name: '2위 리그', stageKey: 'main', stageName: '본선', stageIndex: 1, sources: plan.stages[1].pools[0].sources, assigned, candidates: [['a2'], ['e2', 'e3']], registrationIds: [null, null] },
    ] };
  }
  beforeEach(() => { mocks.tournament.data = { format: 'league_knockouts', stagePlan: plan, status: 'in_progress' }; });

  it('대진 탭 위에 동률 한 줄을 두고 「정하기」가 그 편성으로 단계 관리를 연다', () => {
    mocks.stageView.data = tiedView();
    render(<AdminTournamentBracketPage />);

    const notice = screen.getByRole('list', { name: '동률 결정' });
    expect(notice.compareDocumentPosition(screen.getByTestId('tools-bar')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(notice).getByRole('button', { name: '2위 리그 동률 정하기' }));
    expect(mocks.openStagePool).toHaveBeenCalledWith('main-2');
  });

  it('개요·운영 보드의 ?tie= 링크로 들어오면 그 편성으로 바로 열고 주소에서 tie 만 지운다', () => {
    mocks.stageView.data = tiedView();
    mocks.searchParams = new URLSearchParams('tie=main-2&view=list');
    render(<AdminTournamentBracketPage />);

    expect(mocks.openStagePool).toHaveBeenCalledTimes(1);
    expect(mocks.openStagePool).toHaveBeenCalledWith('main-2');
    expect(mocks.replace).toHaveBeenCalledWith('/admin/tournaments/t-1/bracket?view=list', { scroll: false });
  });

  it('순위표에는 사유로 정하기 전의 동률 팀을 편성별로 넘긴다(그 팀들의 조만)', () => {
    mocks.stageView.data = tiedView();
    render(<AdminTournamentBracketPage />);

    expect(screen.getByTestId('workspace')).toHaveAttribute('data-pool', 'pre-e');
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-tied', 'e2,e3');
  });

  it('대조군: 확정한 뒤에는 한 줄도 동률 표시도 없다', () => {
    mocks.stageView.data = tiedView(true);
    render(<AdminTournamentBracketPage />);

    expect(screen.queryByRole('list', { name: '동률 결정' })).not.toBeInTheDocument();
    expect(screen.getByTestId('workspace')).toHaveAttribute('data-tied', '');
  });

  it('다단계 대회에서 ?view=stages 로 열면 모달이 아닌 인라인 단계·편성 작업 공간을 렌더링한다', () => {
    mocks.stageView.data = tiedView();
    mocks.searchParams = new URLSearchParams('view=stages');
    render(<AdminTournamentBracketPage />);

    const inlineManager = screen.getByTestId('stage-plan-manager-inline');
    expect(inlineManager).toHaveAttribute('data-compact', 'true');
    expect(screen.queryByTestId('workspace')).not.toBeInTheDocument();

    expect(typeof mocks.toolsInput?.onOpenStagePool).toBe('function');
    act(() => {
      mocks.toolsInput?.onOpenStagePool?.('main-2');
    });
    expect(mocks.replace).toHaveBeenCalledWith('/admin/tournaments/t-1/bracket?view=stages', { scroll: false });

    fireEvent.click(screen.getByRole('button', { name: '대진표로 돌아가기' }));
    expect(mocks.replace).toHaveBeenCalledWith('/admin/tournaments/t-1/bracket', { scroll: false });
  });
});
