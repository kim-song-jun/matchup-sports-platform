/**
 * 뷰포트 분기가 페이지에 실제로 걸려 있는지 — 768 미만은 모바일 컨테이너, 이상은 작업 영역.
 * 두 컴포넌트 자체는 각자의 테스트가 검증하므로 여기서는 stub 으로 바꾸고 "누가 어떤 props 로 마운트되는가"만 본다.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminActionsHost, AdminPageActions } from '@/components/admin';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { installViewport } from '@/test/viewport';
import AdminTournamentBracketPage from './page';

vi.mock('@/components/admin/bracket-canvas/use-bracket-tools', () => ({
  useBracketTools: () => ({ loading: false, isEmpty: false, hasGroups: true, summary: '', unscheduledCount: 0, menus: { teamFill: [], match: [], timeVenue: [] }, create: null, openCreate: vi.fn(), openStagePool: vi.fn(), resetError: null, dialogs: null }),
}));
vi.mock('@/components/admin/bracket-canvas/bracket-tools-bar', () => ({ BracketToolsBar: ({ children }: { children: React.ReactNode }) => <div data-testid="tools-bar">{children}</div> }));

const { adminState } = vi.hoisted(() => ({ adminState: { canWrite: true } }));

vi.mock('@/components/admin/bracket-canvas/fixture-assignment-workspace', () => ({
  FixtureAssignmentWorkspace: ({ children }: { children: React.ReactNode }) => <div data-testid="assignment-workspace">{children}</div>,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/admin/tournaments/t-1/bracket',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../tournament-admin-context', () => ({
  useTournamentAdmin: () => ({ tournamentId: 't-1', role: 'platform_ops', canWrite: adminState.canWrite, showToast: vi.fn() }),
}));
// 단계 구성(동률)은 page.test.tsx 가 본다 — 여기서는 단계형이 아니다.
vi.mock('@/hooks/use-stage-plan', () => ({ useStagePlanView: () => ({ data: undefined }) }));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournament: () => ({ data: { id: 't-1', format: 'knockout', bracketPublishedAt: null, bracketPublishScheduledAt: null, registrationDeadlineAt: null } }),
  useV1AdminTournamentRegistrations: () => ({
    data: { items: [{ id: 'r1', status: 'confirmed', teamName: 'A팀' }, { id: 'r2', status: 'waitlisted', teamName: 'B팀' }], truncated: false },
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useSwitchV1AdminTournamentFormat: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@/components/admin/bracket-canvas/bracket-canvas-workspace', () => ({
  BracketCanvasWorkspace: (props: { canWrite: boolean; registrations: unknown[] }) => (
    <div data-testid="desktop-workspace" data-can-write={String(props.canWrite)} data-registrations={props.registrations.length} />
  ),
}));
vi.mock('@/components/admin/bracket-canvas/bracket-canvas-mobile-screen', () => ({
  BracketCanvasMobileScreen: (props: { tournamentId: string; canWrite: boolean; registrations: unknown[]; registrationsState: { status: string } }) => (
    <div
      data-testid="mobile-screen"
      data-tournament-id={props.tournamentId}
      data-can-write={String(props.canWrite)}
      data-registrations={props.registrations.length}
      data-registrations-status={props.registrationsState.status}
    />
  ),
}));
vi.mock('../bracket-tab', () => ({ BracketTab: () => <div data-testid="list-tab" /> }));

let restoreViewport: (() => void) | null = null;
beforeEach(() => {
  adminState.canWrite = true;
});
afterEach(() => {
  restoreViewport?.();
  restoreViewport = null;
  __resetOverlayHistoryForTests();
});

describe('어드민 대진 페이지 — 뷰포트 분기', () => {
  it('390 에서는 모바일 컨테이너만 마운트되고 구조 편집 작업 영역은 마운트되지 않는다', () => {
    restoreViewport = installViewport(390);
    render(<AdminTournamentBracketPage />);
    const mobile = screen.getByTestId('mobile-screen');
    expect(mobile).toHaveAttribute('data-tournament-id', 't-1');
    expect(mobile).toHaveAttribute('data-can-write', 'true');
    expect(mobile).toHaveAttribute('data-registrations', '2');
    expect(mobile).toHaveAttribute('data-registrations-status', 'success');
    expect(screen.queryByTestId('desktop-workspace')).not.toBeInTheDocument();
  });

  it('1280 에서는 작업 영역만 마운트된다', () => {
    restoreViewport = installViewport(1280);
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('desktop-workspace')).toHaveAttribute('data-can-write', 'true');
    expect(screen.queryByTestId('mobile-screen')).not.toBeInTheDocument();
  });

  it('지원(읽기 전용) 어드민은 모바일에서도 canWrite=false 로 넘어간다', () => {
    adminState.canWrite = false;
    restoreViewport = installViewport(390);
    render(<AdminTournamentBracketPage />);
    expect(screen.getByTestId('mobile-screen')).toHaveAttribute('data-can-write', 'false');
  });
});

describe('어드민 대진 페이지 — 방식·팀 수 변경의 자리', () => {
  // 셸 머리의 「설정」 패널 자리에 같은 패널을 둔다.
  const renderInShell = () => render(<AdminActionsHost><AdminPageActions items={[]} /><AdminTournamentBracketPage /></AdminActionsHost>);

  it('390: 본문 띠에 버튼이 없고 「설정」 패널의 「대진 구성」 항목이 방식 변경 창을 연다', () => {
    restoreViewport = installViewport(390);
    renderInShell();
    expect(screen.queryByRole('button', { name: '방식·팀 수 변경' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '설정' }));
    const panel = screen.getByRole('dialog', { name: '설정·더보기' });
    expect(within(panel).getByText('대진 구성')).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: /방식·팀 수 변경/ }));
    expect(screen.getByRole('radiogroup', { name: '대회 진행 방식 선택' })).toBeInTheDocument();
  });

  it('1280: 본문 띠 버튼이 그대로 있고 패널에는 올라가지 않는다', () => {
    restoreViewport = installViewport(1280);
    renderInShell();
    fireEvent.click(screen.getByRole('button', { name: '방식·팀 수 변경' }));
    expect(screen.getByRole('radiogroup', { name: '대회 진행 방식 선택' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '설정·더보기' })).not.toBeInTheDocument();
  });

  it('조회 전용 어드민은 폰에서도 방식을 바꿀 길이 없다', () => {
    adminState.canWrite = false;
    restoreViewport = installViewport(390);
    renderInShell();
    expect(screen.queryByRole('button', { name: '설정' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '방식·팀 수 변경' })).not.toBeInTheDocument();
  });
});
