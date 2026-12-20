import { fireEvent, render, screen, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import AdminUsersPage from './page';

const usersQueryMock = vi.fn();

// 딥링크 값을 테스트마다 바꿔야 해서 변수로 뺀다(기본값은 기존과 동일).
const search = vi.hoisted(() => ({ query: 'status=active' }));
const listItems = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/users',
  useSearchParams: () => new URLSearchParams(search.query),
  useRouter: () => ({ push: vi.fn() }),
}));

const changeUserStatusMutateMock = vi.fn();

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: ['status:write'] } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1ChangeUserStatus: () => ({ mutate: changeUserStatusMutateMock, isPending: false }),
  useV1AdminUsers: (filters: unknown) => {
    usersQueryMock(filters);
    return {
      data: {
        items: listItems.rows,
        pageInfo: { page: 2, totalPages: 3, total: 50, limit: 20 },
        summary: { total: 50, byStatus: {} },
      },
      isPending: false,
      isFetching: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
  },
}));

describe('AdminUsersPage — useAdminListQuery 배선', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usersQueryMock.mockClear();
    search.query = 'status=active';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads ?status= from the URL and forwards debounced search into the list query', () => {
    render(<AdminUsersPage />);

    // URL의 status=active가 초기 필터로 전달된다
    expect(usersQueryMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'active', page: 1, limit: 20 }),
    );

    fireEvent.change(screen.getByLabelText('닉네임·이메일·전화번호 검색'), {
      target: { value: '  kim ' },
    });
    // debounce(300ms) 전에는 q가 나가지 않는다
    expect(usersQueryMock).not.toHaveBeenCalledWith(expect.objectContaining({ q: 'kim' }));

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(usersQueryMock).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'kim', status: 'active', page: 1 }),
    );
  });
});

describe('AdminUsersPage — status 딥링크 검증', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    usersQueryMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('허용 목록에 없는 status 는 서버로 보내지 않고 전체로 떨어뜨린다', () => {
    // 오타난 북마크(`?status=banned`, 실제 값은 'blocked')를 그대로 실으면 서버가 400 을
    // 내고 목록이 통째로 에러 화면이 된다 — "다시 시도"를 눌러도 같은 값으로 재요청하므로
    // 운영자가 스스로 회복할 방법을 알아내야 했다.
    search.query = 'status=banned';

    render(<AdminUsersPage />);

    expect(usersQueryMock).toHaveBeenCalled();
    const filters = usersQueryMock.mock.calls[0][0] as { status?: string };
    expect(filters.status ?? '').toBe('');
  });

  it('허용 목록에 있는 status 는 그대로 실어 보낸다', () => {
    search.query = 'status=blocked';

    render(<AdminUsersPage />);

    const filters = usersQueryMock.mock.calls[0][0] as { status?: string };
    expect(filters.status).toBe('blocked');
  });
});

describe('AdminUsersPage — 회원 칸 실명 표기', () => {
  const baseRow = {
    accountStatus: 'active',
    onboardingStatus: 'completed',
    authProviders: ['email'],
    gender: 'male',
    lastLoginAt: null,
    createdAt: '2026-11-16T00:00:00.000Z',
    hostedMatchCount: 0,
    ownedTeamCount: 0,
    membershipCount: 0,
    adminRole: null,
  };

  beforeEach(() => {
    search.query = 'status=active';
    listItems.rows = [
      { ...baseRow, userId: 'u-named', nickname: '닉네임A', displayName: '테스트회원', realName: '테스트회원', email: 'a@example.test' },
      { ...baseRow, userId: 'u-anon', nickname: '닉네임B', displayName: null, realName: null, email: 'b@example.test' },
    ];
  });

  afterEach(() => {
    listItems.rows = [];
  });

  it('실명이 있으면 닉네임 옆 괄호에 보여주고, 없으면 닉네임만 보여준다(이메일 줄은 그대로)', () => {
    render(<AdminUsersPage />);

    expect(screen.getAllByText('닉네임A (테스트회원)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('닉네임B').length).toBeGreaterThan(0);
    expect(screen.queryByText(/닉네임B \(/)).toBeNull();
    expect(screen.getAllByText('a@example.test').length).toBeGreaterThan(0);
  });

  it('검색창 placeholder 가 전화번호 검색을 안내한다', () => {
    render(<AdminUsersPage />);

    expect(screen.getAllByPlaceholderText('닉네임·이메일·전화번호 검색').length).toBeGreaterThan(0);
  });
});

describe('AdminUsersPage — 소개·필터 설명 정리', () => {
  beforeEach(() => {
    search.query = 'status=active';
  });

  it('제목 아래 소개 문장이 없고, 필터 설명은 상세 필터 안에 한 줄 + ⓘ 로 접혀 있다가 누르면 세 문단이 펼쳐진다', () => {
    render(<AdminUsersPage />);

    expect(screen.queryByText('플랫폼 전체 회원의 상태를 검색하고 관리해요.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /상세 필터/ }));
    expect(screen.getByText('여러 개 고를 수 있어요 · 숫자는 겹쳐서 더해도 전체와 달라요')).toBeTruthy();
    expect(screen.queryByText(/필수정보 완료는 가입 시 약관/)).toBeNull();

    const toggle = screen.getByRole('button', { name: '자세히 보기' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/필수정보 완료는 가입 시 약관·기본 프로필 기준이며/)).toBeTruthy();
    expect(screen.getByText(/같은 그룹은 하나라도, 다른 그룹은 모두 일치하는 회원을 표시해요/)).toBeTruthy();
    expect(screen.getByText(/숫자를 더한 값은 전체와 다를 수 있어요/)).toBeTruthy();
  });

  it('2페이지 이상에서 회원 상태를 바꿔도 1페이지로 되돌리지 않고 현재 페이지를 유지한다', () => {
    search.query = 'status=active&page=2';
    listItems.rows = [
      {
        userId: 'u-1',
        nickname: '닉네임A',
        displayName: '테스트회원',
        realName: '테스트회원',
        email: 'a@example.test',
        accountStatus: 'active',
        onboardingStatus: 'completed',
        authProviders: ['email'],
        gender: 'male',
        lastLoginAt: null,
        createdAt: '2026-11-16T00:00:00.000Z',
        hostedMatchCount: 0,
        ownedTeamCount: 0,
        membershipCount: 0,
        adminRole: null,
      },
    ];
    changeUserStatusMutateMock.mockImplementation((_vars, options: { onSuccess: () => void }) => {
      options.onSuccess();
    });

    render(<AdminUsersPage />);
    expect(usersQueryMock).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));

    fireEvent.click(screen.getAllByRole('button', { name: '상태 변경' })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(dialog.querySelector('select')!, { target: { value: 'suspended' } });
    fireEvent.change(dialog.querySelector('textarea')!, { target: { value: '운영 정지' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(usersQueryMock).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
    listItems.rows = [];
    changeUserStatusMutateMock.mockReset();
  });
});

describe('AdminUsersPage — 상태 변경이 거절되면 한국어 사유를 알린다', () => {
  beforeEach(() => {
    search.query = 'status=active';
    listItems.rows = [
      {
        userId: 'u-admin', nickname: '운영자A', displayName: null, realName: null, email: 'admin@example.test',
        accountStatus: 'active', onboardingStatus: 'completed', authProviders: ['email'], gender: 'male',
        lastLoginAt: null, createdAt: '2026-11-16T00:00:00.000Z', hostedMatchCount: 0, ownedTeamCount: 0, membershipCount: 0, adminRole: 'ops',
      },
    ];
  });

  afterEach(() => {
    listItems.rows = [];
    changeUserStatusMutateMock.mockReset();
  });

  it.each([
    ['SELF_LOCKOUT', 'Active admins cannot disable their own user account', '운영자 본인 계정은 직접 중지하거나 삭제할 수 없어요.'],
    ['ADMIN_ACCESS_ACTIVE', 'Revoke admin access before disabling the user account', '운영자 권한이 있는 계정이에요. 운영자 목록에서 권한을 먼저 회수해 주세요.'],
  ])('%s 로 거절되면 영어 서버 문장 대신 한국어 사유를 알린다', (code, serverSentence, reason) => {
    changeUserStatusMutateMock.mockImplementation((_vars, options: { onError: (error: unknown) => void }) => {
      options.onError(new V1ApiError({ status: 'error', statusCode: 409, code, message: serverSentence, timestamp: '2026-12-21T00:00:00.000Z' }));
    });

    render(<AdminUsersPage />);
    fireEvent.click(screen.getAllByRole('button', { name: '상태 변경' })[0]);
    const dialog = screen.getByRole('dialog');
    fireEvent.change(dialog.querySelector('select')!, { target: { value: 'suspended' } });
    fireEvent.change(dialog.querySelector('textarea')!, { target: { value: '운영 정지' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.queryByText(serverSentence)).toBeNull();
  });
});
