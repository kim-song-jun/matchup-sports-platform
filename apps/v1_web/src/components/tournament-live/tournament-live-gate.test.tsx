import { render, screen } from '@testing-library/react';
import { useContext } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import { TournamentLiveGate } from './tournament-live-gate';
import { PublicDetailAccessContext } from './result-public-view';

const mocks = vi.hoisted(() => ({
  useV1AuthMe: vi.fn(),
  useV1Tournament: vi.fn(),
  useV1TournamentStaffAssignments: vi.fn(),
  useV1MyStaffAssignments: vi.fn(),
  useSearchParams: vi.fn(),
  usePathname: vi.fn(),
}));

// 내 배정 조회(useV1MyTournamentStaffAssignments)만 대체한다. 판정 헬퍼(coversFixture)는
// 실제 구현을 그대로 쓴다 — "이 경기를 담당하는가" 판정 자체가 이 게이트 테스트의 검증 대상이다.
vi.mock('@/hooks/use-v1-api', () => ({
  useV1Tournament: (...args: unknown[]) => mocks.useV1Tournament(...args),
  useV1TournamentStaffAssignments: (...args: unknown[]) => mocks.useV1TournamentStaffAssignments(...args),
  useV1MyTournamentStaffAssignments: (...args: unknown[]) => mocks.useV1MyStaffAssignments(...args),
}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1AuthMe: (...args: unknown[]) => mocks.useV1AuthMe(...args),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mocks.useSearchParams(),
  usePathname: () => mocks.usePathname(),
}));

// 셸 자체의 반응형/드로어 로직은 이 게이트 테스트의 관심사가 아니다 — 게이트가 도출한
// role/origin/children을 정확히 전달하는지만 확인할 수 있게 얇게 대체한다.
vi.mock('@/components/tournament-ops/tournament-ops-shell', () => ({
  TournamentOpsShell: ({ children, role, origin, tournamentKind, tournamentTitle }: { children: React.ReactNode; role: string; origin: string; tournamentKind?: string | null; tournamentTitle?: string }) => (
    <div data-testid="shell" data-role={role} data-origin={origin} data-kind={String(tournamentKind)} data-title={tournamentTitle}>
      {children}
    </div>
  ),
}));

const AUTH_ME = { user: { id: 'user-me' } } as const;

function apiError(statusCode: number, code: string, reason?: string) {
  return new V1ApiError({
    status: 'error',
    statusCode,
    code,
    message: 'denied',
    details: reason ? { reason } : undefined,
    timestamp: '2026-08-03T00:00:00.000Z',
  });
}

describe('TournamentLiveGate', () => {
  beforeEach(() => {
    mocks.useV1AuthMe.mockReset();
    mocks.useV1Tournament.mockReset();
    mocks.useV1TournamentStaffAssignments.mockReset();
    mocks.useV1MyStaffAssignments.mockReset();
    mocks.useSearchParams.mockReset();
    mocks.usePathname.mockReset();
    mocks.useV1AuthMe.mockReturnValue({ isPending: false, isError: false, data: AUTH_ME, refetch: vi.fn() });
    mocks.useV1Tournament.mockReturnValue({ data: { title: '가을 풋살 대회' } });
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/operations');
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: false, isError: false, data: { platformRole: null, items: [] } });
  });

  it('shows a loading screen while auth/staff queries are pending', () => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({ isPending: true });
    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드</div>
      </TournamentLiveGate>,
    );
    expect(screen.queryByText('보드')).not.toBeInTheDocument();
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
  });

  it('derives TOURNAMENT_DIRECTOR from my own active assignment row and renders the shell', () => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        items: [
          { userId: 'user-me', role: 'TOURNAMENT_DIRECTOR', revokedAt: null, expiresAt: null },
          { userId: 'someone-else', role: 'SUPPORT_READONLY', revokedAt: null, expiresAt: null },
        ],
      },
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드 콘텐츠</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByTestId('shell')).toHaveAttribute('data-role', 'TOURNAMENT_DIRECTOR');
    expect(screen.getByText('보드 콘텐츠')).toBeInTheDocument();
  });

  it('uses the authoritative platform role from my assignments response', () => {
    mocks.useV1MyStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        platformRole: 'PLATFORM_OPS',
        items: [{
          tournamentId: 't-1',
          tournamentTitle: '가을 풋살 대회',
          tournamentStatus: 'open',
          tournamentPublic: true,
          assignments: [{
            id: 'support-1',
            role: 'SUPPORT_READONLY',
            fieldId: null,
            fieldName: null,
            version: 1,
            expiresAt: null,
            fixtureIds: [],
          }],
        }],
      },
    });
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: { items: [{ userId: 'someone-else', role: 'TOURNAMENT_DIRECTOR', revokedAt: null, expiresAt: null }] },
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드 콘텐츠</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByTestId('shell')).toHaveAttribute('data-role', 'PLATFORM_OPS');
  });

  it('내가 활성 배정 행을 여러 개 가지면(예: 옛 SUPPORT_READONLY를 해제하지 않은 채 TOURNAMENT_DIRECTOR로 추가 배정) 최고 권한 행을 role로 선택한다 — 서버 createdAt asc 순서상 가장 먼저 생성된(옛/낮은 권한) 행이 아니다', () => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        // 서버가 createdAt asc로 정렬해 돌려준다 — 옛 SUPPORT_READONLY 행이 먼저,
        // 나중에 승격된 TOURNAMENT_DIRECTOR 행이 뒤에 온다. `find`로 첫 행을 집으면
        // 강등된 권한(SUPPORT_READONLY)이 선택된다.
        items: [
          { userId: 'user-me', role: 'SUPPORT_READONLY', revokedAt: null, expiresAt: null },
          { userId: 'user-me', role: 'TOURNAMENT_DIRECTOR', revokedAt: null, expiresAt: null },
        ],
      },
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드 콘텐츠</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByTestId('shell')).toHaveAttribute('data-role', 'TOURNAMENT_DIRECTOR');
  });

  it('does not infer platform access from a revoked staff row', () => {
    mocks.useV1MyStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: { platformRole: null, items: [] },
    });
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        items: [
          {
            userId: 'user-me',
            role: 'FIELD_OPERATOR',
            revokedAt: '2026-08-01T00:00:00.000Z',
            expiresAt: null,
          },
        ],
      },
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드 콘텐츠</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByText('대회 운영자 권한이 필요해요')).toBeInTheDocument();
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
  });

  it('shows an access-denied screen (not a crash) when the caller is not staff for this tournament', () => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: true,
      error: apiError(403, 'STAFF_SCOPE_DENIED', 'ASSIGNMENT_REQUIRED'),
      refetch: vi.fn(),
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드 콘텐츠</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByText('대회 운영자 권한이 필요해요')).toBeInTheDocument();
    expect(screen.queryByText('보드 콘텐츠')).not.toBeInTheDocument();
  });

  it('대회 전역 화면에 온 필드 담당자에게는 담당 범위 밖임을 알리고 담당 대회 운영으로 보낸다', () => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: true,
      error: apiError(403, 'STAFF_SCOPE_DENIED', 'FIXTURE_SCOPE_REQUIRED'),
      refetch: vi.fn(),
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드 콘텐츠</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByText('담당 범위 밖의 화면이에요')).toBeInTheDocument();
    // 예전 계약은 '/tournament-ops' 였는데 그 라우트엔 page.tsx 가 없어서 404 였다 —
    // 막힌 담당자가 갈 곳이 없는 막다른 길을 테스트가 그대로 고정하고 있었다.
    expect(screen.getByRole('link', { name: '담당 대회 운영으로 가기' })).toHaveAttribute(
      'href',
      '/my/tournament-staff',
    );
    expect(screen.queryByText('보드 콘텐츠')).not.toBeInTheDocument();
  });

  it('shows a retryable transient-error screen (not access-denied) for a 5xx failure', () => {
    const refetch = vi.fn();
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: true,
      error: apiError(503, 'SERVICE_UNAVAILABLE'),
      refetch,
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>보드 콘텐츠</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByText('잠시 문제가 생겼어요')).toBeInTheDocument();
    expect(screen.queryByText('대회 운영자 권한이 필요해요')).not.toBeInTheDocument();
  });
});

/**
 * 필드 담당자 딥링크 (트랙 D) — 양방향으로 확인한다: 담당인 사람은 열리고, 담당이 아닌
 * 사람/역할/대회는 막힌다. 권한 게이트라 한쪽만 검증하면 과다 노출로 이어진다.
 */
describe('TournamentLiveGate 필드 담당자 딥링크', () => {
  const CONSOLE_PATH = '/tournament-ops/tournaments/t-1/fixtures/fx-1/operate';

  function scopeDeniedShell() {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: true,
      error: apiError(403, 'STAFF_SCOPE_DENIED', 'FIXTURE_SCOPE_REQUIRED'),
      refetch: vi.fn(),
    });
  }

  function myAssignments(items: unknown[]) {
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: false, isError: false, data: { items } });
  }

  /**
   * `GET /me/tournament-staff` 응답의 items[] 한 칸 — 대회 단위로 묶인 그룹이다.
   * `fixtureIds` 가 비고 `fieldId` 만 있으면 필드 단위 배정이라 화면이 담당 여부를 판정할 수
   * 없고, 그때는 막지 않고 서버 판정에 맡긴다(coversFixture 참조).
   */
  const fieldOperatorAssignment = (overrides: Record<string, unknown> = {}) => {
    const { tournamentId = 't-1', fixtureIds = ['fx-1'], fieldId = null, ...rest } = overrides;
    return {
      tournamentId,
      tournamentTitle: '가을 풋살 대회',
      tournamentStatus: 'in_progress',
      tournamentPublic: true,
      assignments: [
        {
          id: 'a-1',
          role: 'FIELD_OPERATOR',
          fieldId,
          fieldName: null,
          version: 1,
          expiresAt: null,
          fixtureIds,
          ...rest,
        },
      ],
    };
  };

  beforeEach(() => {
    mocks.useV1AuthMe.mockReturnValue({ isPending: false, isError: false, data: AUTH_ME, refetch: vi.fn() });
    mocks.useV1Tournament.mockReturnValue({ data: { title: '가을 풋살 대회' } });
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    mocks.usePathname.mockReturnValue(CONSOLE_PATH);
  });

  it('담당 경기라면 셸 없이 경기 콘솔을 연다', () => {
    scopeDeniedShell();
    myAssignments([fieldOperatorAssignment()]);

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByText('경기 콘솔')).toBeInTheDocument();
    // 대회 전역 내비(셸)는 이 역할에게 열리지 않는다 — 누르면 403 나는 링크를 만들지 않는다.
    expect(screen.queryByTestId('shell')).not.toBeInTheDocument();
    // 예전 계약은 '/tournament-ops' 였는데 그 라우트엔 page.tsx 가 없어 404 였다 — 셸이
    // "누르면 막히는 링크를 만들지 않는다"고 선언해 놓고 정작 자기 뒤로가기가 그랬다.
    // 왔던 담당 경기 목록으로 돌린다.
    expect(screen.getByRole('link', { name: '담당 경기 목록으로 돌아가기' })).toHaveAttribute(
      'href',
      '/my/tournament-staff/t-1',
    );
  });

  it('만료된 cached field assignment는 fixture coverage로 재사용하지 않고 전역 staff 조회도 하지 않는다', () => {
    myAssignments([fieldOperatorAssignment({ expiresAt: '2020-01-01T00:00:00.000Z' })]);

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.queryByText('경기 콘솔')).not.toBeInTheDocument();
    expect(screen.getByText('담당 경기 범위 밖의 화면이에요')).toBeInTheDocument();
    expect(mocks.useV1TournamentStaffAssignments).toHaveBeenLastCalledWith('t-1', { enabled: false });
  });

  it('배정에 없는 경기는 딥링크로도 열리지 않는다', () => {
    scopeDeniedShell();
    myAssignments([fieldOperatorAssignment({ fixtureIds: ['fx-other'] })]);

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.queryByText('경기 콘솔')).not.toBeInTheDocument();
    expect(screen.getByText('담당 경기 범위 밖의 화면이에요')).toBeInTheDocument();
  });

  it('다른 대회의 같은 경기 id를 담당해도 이 대회 콘솔은 열리지 않는다', () => {
    scopeDeniedShell();
    myAssignments([fieldOperatorAssignment({ tournamentId: 't-2' })]);

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.queryByText('경기 콘솔')).not.toBeInTheDocument();
    expect(screen.getByText('담당 경기 범위 밖의 화면이에요')).toBeInTheDocument();
  });

  it('배정이 아예 없으면(스태프가 아닌 사용자) 딥링크가 열리지 않는다', () => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: true,
      error: apiError(403, 'STAFF_SCOPE_DENIED', 'ASSIGNMENT_REQUIRED'),
      refetch: vi.fn(),
    });
    myAssignments([]);

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.queryByText('경기 콘솔')).not.toBeInTheDocument();
    expect(screen.getByText('담당 경기 범위 밖의 화면이에요')).toBeInTheDocument();
    expect(mocks.useV1TournamentStaffAssignments).toHaveBeenCalledWith('t-1', { enabled: false });
  });

  it('내 배정 조회가 끝나기 전에는 콘솔도 거부 화면도 보여주지 않는다', () => {
    scopeDeniedShell();
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: true });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.queryByText('경기 콘솔')).not.toBeInTheDocument();
    expect(screen.queryByText('담당 범위 밖의 화면이에요')).not.toBeInTheDocument();
  });

  it('내 배정 조회가 실패하면(5xx) 권한 안내가 아니라 재시도 화면을 보여준다', () => {
    scopeDeniedShell();
    mocks.useV1MyStaffAssignments.mockReturnValue({
      isPending: false,
      isError: true,
      error: apiError(503, 'SERVICE_UNAVAILABLE'),
      refetch: vi.fn(),
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByText('잠시 문제가 생겼어요')).toBeInTheDocument();
    expect(screen.queryByText('경기 콘솔')).not.toBeInTheDocument();
    expect(screen.queryByText('담당 범위 밖의 화면이에요')).not.toBeInTheDocument();
  });

  it('셸 진입이 가능한 역할(디렉터)은 종전대로 셸 안에서 콘솔을 연다 — 진입 판정을 바꾸지 않았다', () => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: { items: [{ userId: 'user-me', role: 'TOURNAMENT_DIRECTOR', revokedAt: null, expiresAt: null }] },
    });
    mocks.useV1MyStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: {
        platformRole: null,
        items: [{
          tournamentId: 't-1',
          tournamentTitle: '가을 풋살 대회',
          tournamentStatus: 'open',
          tournamentPublic: true,
          assignments: [{
            id: 'director-1',
            role: 'TOURNAMENT_DIRECTOR',
            fieldId: null,
            fieldName: null,
            version: 1,
            expiresAt: null,
            fixtureIds: [],
          }],
        }],
      },
    });

    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>경기 콘솔</div>
      </TournamentLiveGate>,
    );

    expect(screen.getByTestId('shell')).toHaveAttribute('data-role', 'TOURNAMENT_DIRECTOR');
    expect(screen.getByText('경기 콘솔')).toBeInTheDocument();
    // 전역 역할과 platformRole을 구분하기 위해 자기 배정 조회는 모든 인증 경로에서 수행한다.
    expect(mocks.useV1MyStaffAssignments).toHaveBeenCalledWith({ enabled: true });
  });
});

describe('TournamentLiveGate 진입 출처 (T6-2)', () => {
  beforeEach(() => {
    mocks.useV1TournamentStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: { items: [{ userId: 'user-me', role: 'PLATFORM_OPS', revokedAt: null, expiresAt: null }] },
    });
    mocks.useV1MyStaffAssignments.mockReturnValue({
      isPending: false,
      isError: false,
      data: { platformRole: 'PLATFORM_OPS', items: [] },
    });
    window.sessionStorage.clear();
  });

  it('담당 경기 진입은 이전 admin 출처를 덮어쓰고 nav 이동 뒤에도 유지된다', () => {
    window.sessionStorage.setItem('teameet.v1.tournamentOpsOrigin.t-1', 'admin');
    mocks.useSearchParams.mockReturnValue(new URLSearchParams('from=staff'));
    const { rerender } = render(<TournamentLiveGate tournamentId="t-1"><div>x</div></TournamentLiveGate>);
    expect(screen.getByTestId('shell')).toHaveAttribute('data-origin', 'staff');
    expect(window.sessionStorage.getItem('teameet.v1.tournamentOpsOrigin.t-1')).toBe('staff');
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    rerender(<TournamentLiveGate tournamentId="t-1"><div>x</div></TournamentLiveGate>);
    expect(screen.getByTestId('shell')).toHaveAttribute('data-origin', 'staff');
  });

  it('운영 보드에서 연 콘솔(?from=board)은 이전 담당 경기 진입(staff) 기록을 덮어쓰고 유지된다 — 마지막 진입 경로가 이긴다', () => {
    window.sessionStorage.setItem('teameet.v1.tournamentOpsOrigin.t-1', 'staff');
    mocks.useSearchParams.mockReturnValue(new URLSearchParams('from=board'));
    const { rerender } = render(<TournamentLiveGate tournamentId="t-1"><div>x</div></TournamentLiveGate>);
    expect(screen.getByTestId('shell')).toHaveAttribute('data-origin', 'board');
    expect(window.sessionStorage.getItem('teameet.v1.tournamentOpsOrigin.t-1')).toBe('board');
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    rerender(<TournamentLiveGate tournamentId="t-1"><div>x</div></TournamentLiveGate>);
    expect(screen.getByTestId('shell')).toHaveAttribute('data-origin', 'board');
  });

  it('?from=admin이면 origin="admin"으로 셸에 전달하고 sessionStorage에 기록한다', () => {
    mocks.useSearchParams.mockReturnValue(new URLSearchParams('from=admin'));
    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>x</div>
      </TournamentLiveGate>,
    );
    expect(screen.getByTestId('shell')).toHaveAttribute('data-origin', 'admin');
    expect(window.sessionStorage.getItem('teameet.v1.tournamentOpsOrigin.t-1')).toBe('admin');
  });

  it('쿼리 없이 다시 렌더돼도(nav 안에서 딴 화면으로 이동) sessionStorage 기록으로 origin이 유지된다', () => {
    window.sessionStorage.setItem('teameet.v1.tournamentOpsOrigin.t-1', 'admin');
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>x</div>
      </TournamentLiveGate>,
    );
    expect(screen.getByTestId('shell')).toHaveAttribute('data-origin', 'admin');
  });

  it('한 번도 admin에서 온 적 없으면 origin="home"이다', () => {
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>x</div>
      </TournamentLiveGate>,
    );
    expect(screen.getByTestId('shell')).toHaveAttribute('data-origin', 'home');
  });

  it('공개 상세의 종류(리그)를 셸에 넘긴다 — 셸이 복귀 목적지를 리그 관리로 고른다', () => {
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    mocks.useV1Tournament.mockReturnValue({ data: { title: '가을 리그', kind: 'regular_league' } });
    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>x</div>
      </TournamentLiveGate>,
    );
    expect(screen.getByTestId('shell')).toHaveAttribute('data-kind', 'regular_league');
  });

  it('공개 상세 조회 중이면 종류를 undefined 로, 실패하면 null(대회 관리로 복귀)로 넘긴다', () => {
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    mocks.useV1Tournament.mockReturnValue({ data: undefined, isPending: true });
    const { unmount } = render(
      <TournamentLiveGate tournamentId="t-1">
        <div>x</div>
      </TournamentLiveGate>,
    );
    expect(screen.getByTestId('shell')).toHaveAttribute('data-kind', 'undefined');
    unmount();

    mocks.useV1Tournament.mockReturnValue({ data: undefined, isPending: false, isError: true });
    render(
      <TournamentLiveGate tournamentId="t-1">
        <div>x</div>
      </TournamentLiveGate>,
    );
    expect(screen.getByTestId('shell')).toHaveAttribute('data-kind', 'null');
  });
});


describe('private assigned tournament metadata', () => {
  it.each(['regular_tournament', 'regular_league'])('retains authenticated assignment metadata for %s when public detail is unavailable', (kind) => {
    mocks.useV1AuthMe.mockReturnValue({ isPending: false, isError: false, data: AUTH_ME });
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/operations');
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: false, isError: false, data: { platformRole: null, items: [{
      tournamentId: 't-1', tournamentTitle: '비공개 담당 대회', tournamentKind: kind, tournamentPublic: false,
      assignments: [{ role: 'TOURNAMENT_DIRECTOR', expiresAt: null }],
    }] } });
    mocks.useV1TournamentStaffAssignments.mockReturnValue({ isPending: false, isError: false, data: { items: [
      { userId: 'user-me', role: 'TOURNAMENT_DIRECTOR', revokedAt: null, expiresAt: null },
    ] } });
    mocks.useV1Tournament.mockReturnValue({ isPending: true, isError: false, data: undefined });
    render(<TournamentLiveGate tournamentId="t-1"><div>비공개 보드</div></TournamentLiveGate>);
    expect(screen.getByTestId('shell')).toHaveAttribute('data-title', '비공개 담당 대회');
    expect(screen.getByTestId('shell')).toHaveAttribute('data-kind', kind);
    // 배정 응답이 공개 상세가 닫힌 대회라고 알려 주므로 공개 상세는 묻지 않는다.
    expect(mocks.useV1Tournament).toHaveBeenLastCalledWith('t-1', { enabled: false, expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] });
  });
});

describe('공개 상세를 물어도 되는지', () => {
  function AccessProbe() {
    return <span data-testid="access">{useContext(PublicDetailAccessContext)}</span>;
  }

  function group(tournamentPublic: boolean | undefined) {
    return {
      tournamentId: 't-1', tournamentTitle: '담당 대회', tournamentKind: 'regular_tournament', tournamentPublic,
      assignments: [{ role: 'TOURNAMENT_DIRECTOR', expiresAt: null }],
    };
  }

  beforeEach(() => {
    mocks.useV1AuthMe.mockReturnValue({ isPending: false, isError: false, data: AUTH_ME });
    mocks.usePathname.mockReturnValue('/tournament-ops/tournaments/t-1/operations');
    mocks.useSearchParams.mockReturnValue(new URLSearchParams());
    mocks.useV1TournamentStaffAssignments.mockReturnValue({ isPending: false, isError: false, data: { items: [
      { userId: 'user-me', role: 'TOURNAMENT_DIRECTOR', revokedAt: null, expiresAt: null },
    ] } });
    mocks.useV1Tournament.mockReturnValue({ isPending: true, isError: false, data: undefined });
  });

  it.each([
    ['공개', true, 'open', true],
    ['비공개', false, 'closed', false],
  ] as const)('%s 대회: 하위 화면에 %s 를 내려보내고 공개 상세 조회를 그에 맞춘다', (_label, tournamentPublic, access, enabled) => {
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: false, isError: false, data: { platformRole: null, items: [group(tournamentPublic)] } });
    render(<TournamentLiveGate tournamentId="t-1"><AccessProbe /></TournamentLiveGate>);

    expect(screen.getByTestId('access')).toHaveTextContent(access);
    expect(mocks.useV1Tournament).toHaveBeenLastCalledWith('t-1', { enabled, expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] });
  });

  it('내 배정에 이 대회가 없으면(플랫폼 운영자 등) 알 수 없으니 묻는다', () => {
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: false, isError: false, data: { platformRole: 'PLATFORM_OPS', items: [] } });
    render(<TournamentLiveGate tournamentId="t-1"><AccessProbe /></TournamentLiveGate>);

    expect(screen.getByTestId('access')).toHaveTextContent('open');
    expect(mocks.useV1Tournament).toHaveBeenLastCalledWith('t-1', { enabled: true, expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] });
  });

  it('배정 응답을 기다리는 동안에는 묻지 않는다 — 비공개 대회가 먼저 404 를 맞지 않게', () => {
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: true, isError: false, data: undefined });
    render(<TournamentLiveGate tournamentId="t-1"><AccessProbe /></TournamentLiveGate>);

    expect(screen.queryByTestId('access')).not.toBeInTheDocument();
    expect(mocks.useV1Tournament).toHaveBeenLastCalledWith('t-1', { enabled: false, expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] });
  });

  it('배정 응답이 실패하면 알 수 없으니 묻는다', () => {
    mocks.useV1MyStaffAssignments.mockReturnValue({ isPending: false, isError: true, data: undefined });
    render(<TournamentLiveGate tournamentId="t-1"><AccessProbe /></TournamentLiveGate>);

    expect(mocks.useV1Tournament).toHaveBeenLastCalledWith('t-1', { enabled: true, expectedErrorCodes: ['TOURNAMENT_NOT_FOUND'] });
  });
});
