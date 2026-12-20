import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import AdminAdminsPage from './page';

const updateRoleMutate = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/admins',
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { adminRole: 'owner', adminUserId: 'admin-me', capabilities: [] }, isPending: false }),
  useV1AdminAdmins: () => ({
    data: {
      items: [
        {
          adminUserId: 'admin-ops', userId: 'user-ops', nickname: '운영담당', displayName: null, email: 'ops@example.test',
          adminRole: 'ops', status: 'active', grantedByAdminUserId: null, grantedAt: '2026-12-01T00:00:00.000Z', revokedAt: null,
        },
      ],
      pageInfo: { page: 1, totalPages: 1, total: 1, limit: 20 },
      summary: { total: 1, byStatus: { active: 1 } },
    },
    isPending: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
  useV1GrantAdmin: () => ({ mutate: vi.fn(), isPending: false }),
  useV1UpdateAdminRole: () => ({ mutate: updateRoleMutate, isPending: false }),
  useV1RemoveAdminFromRoster: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminUsers: () => ({ data: undefined, isPending: false, isFetching: false, isError: false, error: null }),
}));

describe('AdminAdminsPage — 권한 변경이 거절되면 코드별 한국어 사유를 알린다', () => {
  afterEach(() => updateRoleMutate.mockReset());

  it.each([
    ['LAST_OWNER', 'Cannot remove access from the last active owner', '마지막 최고운영자는 변경할 수 없어요. 다른 최고운영자를 먼저 지정해 주세요.'],
    ['SELF_MODIFICATION', 'Cannot modify your own admin record', '본인 운영 권한은 직접 바꿀 수 없어요. 다른 최고운영자에게 요청해 주세요.'],
    ['ADMIN_ACCOUNT_INACTIVE', 'Admin access can only be activated for an active user account', '활성 상태가 아닌 회원 계정에는 운영자 권한을 줄 수 없어요.'],
  ])('%s 거절은 서버의 영어 문장 대신 한국어 사유로 보인다', (code, serverSentence, reason) => {
    updateRoleMutate.mockImplementation((_vars, options: { onError: (error: unknown) => void }) => {
      options.onError(new V1ApiError({ status: 'error', statusCode: 409, code, message: serverSentence, timestamp: '2026-12-21T00:00:00.000Z' }));
    });

    render(<AdminAdminsPage />);
    fireEvent.click(screen.getAllByRole('button', { name: '운영담당 더보기' })[0]);
    fireEvent.click(screen.getByRole('button', { name: '권한 회수' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(dialog.querySelector('textarea')!, { target: { value: '담당 변경' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(screen.getByText(reason)).toBeTruthy();
    expect(screen.queryByText(serverSentence)).toBeNull();
  });

  it('표에 없는 코드는 서버의 4xx 사유를 운영자에게 그대로 보인다', () => {
    updateRoleMutate.mockImplementation((_vars, options: { onError: (error: unknown) => void }) => {
      options.onError(new V1ApiError({ status: 'error', statusCode: 409, code: 'ROLE_FROZEN', message: 'Role changes are frozen', timestamp: '2026-12-21T00:00:00.000Z' }));
    });

    render(<AdminAdminsPage />);
    fireEvent.click(screen.getAllByRole('button', { name: '운영담당 더보기' })[0]);
    fireEvent.click(screen.getByRole('button', { name: '권한 회수' }));
    fireEvent.change(screen.getByRole('dialog').querySelector('textarea')!, { target: { value: '담당 변경' } });
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(screen.getByText('Role changes are frozen')).toBeTruthy();
  });
});
