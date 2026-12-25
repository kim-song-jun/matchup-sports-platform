import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import type { V1AdminTeamRow } from '@/types/api';
import AdminTeamsPage from './page';
import AdminTeamDetailPage from './[id]/page';

const hooks = vi.hoisted(() => ({
  teams: vi.fn(),
  mutate: vi.fn(),
  capabilities: [] as string[],
  push: vi.fn(),
  querySnapshot: null as string | null,
}));

vi.mock('@/components/admin/admin-entity-operations', () => ({ AdminEntityOperations: () => null }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/teams',
  useRouter: () => ({ push: hooks.push }),
  useParams: () => ({ id: 'team-1' }),
  useSearchParams: () => new URLSearchParams(hooks.querySnapshot ?? window.location.search),
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1MasterSports: () => ({ data: [], isPending: false }),
  useV1MasterRegions: () => ({ data: [], isPending: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: hooks.capabilities } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminTeams: (filters: unknown) => hooks.teams(filters),
  useV1ChangeTeamStatus: () => ({ mutate: hooks.mutate, isPending: false }),
  useV1RenameArchivedTeam: () => ({ mutate: vi.fn(), isPending: false }),
  useV1AdminTeam: () => ({
    data: {
      teamId: 'team-1', name: '마포 FC', status: 'active', sportName: '풋살', regionName: '서울 마포구',
      ownerName: '김팀장', ownerUserId: 'owner-1', memberCount: 5, managerCount: 1,
      createdAt: '2026-09-01T00:00:00.000Z', trustScore: null, recentHostedTeamMatches: [], members: [],
    },
    isPending: false, isError: false, error: null, refetch: vi.fn(),
  }),
}));

describe('AdminTeamsPage — 주소로 들어온 검색어', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hooks.teams.mockReturnValue({
      data: { items: [], pageInfo: { page: 1, totalPages: 1, total: 0, limit: 20 }, summary: { total: 0, byStatus: {} } },
      isPending: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, '', '/');
  });

  it('?q= 를 검색창에 채우고 debounce 뒤 목록 조회 필터로 보낸다', () => {
    window.history.replaceState(null, '', '/admin/teams?q=%EB%A7%88%ED%8F%AC');

    render(<AdminTeamsPage />);
    expect(screen.getByRole('searchbox', { name: '팀명·팀장 이름·이메일 검색' })).toHaveValue('마포');

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(hooks.teams).toHaveBeenLastCalledWith(expect.objectContaining({ q: '마포' }));
  });

  it('?q= 가 없으면 검색어 없이 조회한다', () => {
    window.history.replaceState(null, '', '/admin/teams');

    render(<AdminTeamsPage />);
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(screen.getByRole('searchbox', { name: '팀명·팀장 이름·이메일 검색' })).toHaveValue('');
    expect(hooks.teams).toHaveBeenLastCalledWith(expect.not.objectContaining({ q: expect.anything() }));
  });
});

describe('AdminTeamsPage — 제목 아래 소개', () => {
  it('제목이 말하는 「검색하고 관리해요」 소개 문장을 두지 않는다', () => {
    hooks.teams.mockReturnValue({
      data: { items: [], pageInfo: { page: 1, totalPages: 1, total: 0, limit: 20 }, summary: { total: 0, byStatus: {} } },
      isPending: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });

    render(<AdminTeamsPage />);

    expect(screen.getByRole('heading', { name: '팀 관리' })).toBeInTheDocument();
    expect(screen.queryByText(/검색하고 관리해요/)).not.toBeInTheDocument();
  });
});

describe('AdminTeamsPage — query snapshot 갱신 전 상세 왕복', () => {
  afterEach(() => {
    hooks.querySnapshot = null;
    hooks.push.mockReset();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('검색 변경 직후 실제 행과 상세 목록 링크로 왕복해도 최신 조건을 복원한다', () => {
    const row: V1AdminTeamRow = {
      teamId: 'team-1', name: '마포 FC', sportId: 'sport-1', sportName: '풋살', ownerUserId: 'owner-1', ownerName: '김팀장',
      memberCount: 5, managerCount: 1, status: 'active', createdAt: '2026-09-01T00:00:00.000Z',
    };
    hooks.teams.mockReturnValue({
      data: { items: [row], pageInfo: { page: 1, totalPages: 1, total: 1, limit: 20 }, summary: { total: 1, byStatus: { active: 1 } } },
      isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(),
    });
    window.history.replaceState(null, '', '/admin/teams?q=old');
    hooks.querySnapshot = window.location.search;
    const list = render(<AdminTeamsPage />);
    fireEvent.change(screen.getByRole('searchbox', { name: '팀명·팀장 이름·이메일 검색' }), { target: { value: '마포' } });
    expect(hooks.querySnapshot).toBe('?q=old');
    fireEvent.click(screen.getAllByRole('button', { name: '마포 FC 상세 보기' })[0]);
    expect(hooks.push).toHaveBeenCalledWith('/admin/teams/team-1');
    list.unmount();

    window.history.replaceState(null, '', '/admin/teams/team-1');
    const detail = render(<AdminTeamDetailPage />);
    const back = screen.getByRole('link', { name: '목록' });
    const href = back.getAttribute('href')!;
    expect(new URL(href, window.location.origin).searchParams.get('q')).toBe('마포');
    back.addEventListener('click', event => event.preventDefault());
    fireEvent.click(back);
    detail.unmount();

    window.history.replaceState(null, '', href);
    hooks.querySnapshot = null;
    render(<AdminTeamsPage />);
    expect(screen.getByRole('searchbox', { name: '팀명·팀장 이름·이메일 검색' })).toHaveValue('마포');
  });
});

describe('AdminTeamsPage — 보관(archived)이 막히면', () => {
  const row: V1AdminTeamRow = {
    teamId: 'team-1', name: '마포 FC', sportId: 'sport-1', sportName: '풋살', ownerUserId: 'owner-1', ownerName: '김팀장',
    memberCount: 5, managerCount: 1, status: 'active', createdAt: '2026-09-01T00:00:00.000Z',
  };
  const serverError = (code: string, message: string, details: unknown) =>
    new V1ApiError({ status: 'error', statusCode: code.startsWith('TEAM_') ? 409 : 403, code, message, details, timestamp: '2026-10-01T00:00:00.000Z' });

  beforeEach(() => {
    hooks.capabilities = ['status:write'];
    hooks.mutate.mockReset();
    hooks.teams.mockReturnValue({
      data: { items: [row], pageInfo: { page: 1, totalPages: 1, total: 1, limit: 20 }, summary: { total: 1, byStatus: { active: 1 } } },
      isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(),
    });
  });

  afterEach(() => {
    hooks.capabilities = [];
  });

  function submitArchive() {
    render(<AdminTeamsPage />);
    // 표는 넓은 화면용 행과 좁은 화면용 카드를 함께 그린다 — 같은 버튼이 둘이다.
    fireEvent.click(screen.getAllByRole('button', { name: '상태 변경' })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('변경할 상태'), { target: { value: 'archived' } });
    fireEvent.change(within(dialog).getByLabelText(/사유/), { target: { value: '정책 위반' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '확인' }));
    return dialog;
  }

  it('409 TEAM_DISSOLVE_BLOCKED 의 details.blockers 를 모달 안에 항목별로 읽히게 보여 주고 모달을 닫지 않는다', () => {
    hooks.mutate.mockImplementation((_vars, options: { onError: (err: unknown) => void }) =>
      options.onError(serverError('TEAM_DISSOLVE_BLOCKED', '끝나지 않은 경기나 대회·리그 참가가 남아 있어 지금은 해체할 수 없어요.', {
        blockers: [
          { kind: 'matched_team_match', items: [{ id: 'tm-1', title: '주말 친선', opponentName: '합정 FC', startAt: null, placeName: '망원 유수지', registrationStatus: null, route: '/team-matches/tm-1' }] },
          { kind: 'league_entry', items: [{ id: 'reg-1', title: '마포 리그', opponentName: null, startAt: null, placeName: null, registrationStatus: 'cancel_requested', route: null }] },
        ],
      })),
    );
    const dialog = submitArchive();

    expect(hooks.mutate).toHaveBeenCalledWith({ id: 'team-1', status: 'archived', reason: '정책 위반' }, expect.anything());
    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent('끝나지 않은 경기나 대회·리그 참가가 남아 있어 지금은 해체할 수 없어요.');
    const list = within(alert).getByRole('list', { name: '보관을 막는 항목' });
    expect(within(list).getByText('상대가 정해진 팀매치 1건')).toBeInTheDocument();
    expect(within(list).getByText('주말 친선 · vs 합정 FC · 망원 유수지')).toBeInTheDocument();
    expect(within(list).getByText('참가 중인 리그 1건')).toBeInTheDocument();
    expect(within(list).getByText('마포 리그 · 취소 요청 중')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBe(dialog);
  });

  it('보관을 풀 때 409 TEAM_RESTORE_NAME_TAKEN 이면 창 안에 이유와 팀 상세(이름 바꾸기)로 가는 길을 남긴다', () => {
    hooks.teams.mockReturnValue({
      data: { items: [{ ...row, status: 'archived' }], pageInfo: { page: 1, totalPages: 1, total: 1, limit: 20 }, summary: { total: 1, byStatus: { archived: 1 } } },
      isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(),
    });
    hooks.mutate.mockImplementation((_vars, options: { onError: (err: unknown) => void }) =>
      options.onError(serverError('TEAM_RESTORE_NAME_TAKEN', '같은 종목·지역에 같은 이름의 팀이 있어 복구할 수 없어요.', null)),
    );
    render(<AdminTeamsPage />);
    fireEvent.click(screen.getAllByRole('button', { name: '상태 변경' })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('변경할 상태'), { target: { value: 'active' } });
    fireEvent.change(within(dialog).getByLabelText(/사유/), { target: { value: '복구 요청' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '확인' }));

    const alert = within(dialog).getByRole('alert');
    expect(alert).toHaveTextContent('같은 종목·지역에 같은 이름의 팀이 있어 복구할 수 없어요.');
    expect(within(alert).getByRole('link', { name: '팀 상세에서 이름 바꾸기' })).toHaveAttribute('href', '/admin/teams/team-1');
    expect(screen.getByRole('dialog')).toBe(dialog);
  });

  it('다른 거절은 지금처럼 토스트로만 알리고 모달에 목록을 남기지 않는다', () => {
    hooks.mutate.mockImplementation((_vars, options: { onError: (err: unknown) => void }) =>
      options.onError(serverError('PERMISSION_DENIED', '권한이 없어요.', null)),
    );
    const dialog = submitArchive();

    expect(within(dialog).queryByRole('list', { name: '보관을 막는 항목' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('link', { name: '팀 상세에서 이름 바꾸기' })).not.toBeInTheDocument();
    expect(screen.getByText('권한이 없어요.')).toBeInTheDocument();
  });

  it('2페이지 이상에서 팀 상태를 바꿔도 1페이지로 되돌리지 않고 현재 페이지를 유지한다', () => {
    window.history.replaceState(null, '', '/admin/teams?page=2');
    hooks.teams.mockReturnValue({
      data: { items: [row], pageInfo: { page: 2, totalPages: 3, total: 50, limit: 20 }, summary: { total: 50, byStatus: { active: 50 } } },
      isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(),
    });
    hooks.mutate.mockImplementation((_vars, options: { onSuccess: () => void }) => options.onSuccess());

    submitArchive();

    expect(hooks.teams).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    window.history.replaceState(null, '', '/');
  });
});
