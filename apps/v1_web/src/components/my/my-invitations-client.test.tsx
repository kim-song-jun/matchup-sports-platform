import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { V1ApiError } from '@/lib/api-client';
import { MyInvitationsPageClient } from './my-invitations-page-client';

const apiMocks = vi.hoisted(() => ({
  useV1ReceivedInvitations: vi.fn(),
  useV1AcceptTeamInvitation: vi.fn(),
  useV1DeclineTeamInvitation: vi.fn(),
}));

vi.mock('@/hooks/use-v1-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-api')>()),
  ...apiMocks,
}));

vi.mock('@/components/v1-ui/confirm-modal', () => ({
  useConfirm: () => ({ confirm: () => Promise.resolve(true), ConfirmModal: null }),
}));

const routerPush = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/my/invitations',
  useRouter: () => ({ push: routerPush, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function render(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return rtlRender(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

function invitation(id: string, teamId: string, teamName: string) {
  return {
    invitationId: id,
    teamId,
    status: 'pending',
    message: null,
    createdAt: '2026-07-20T00:00:00.000Z',
    team: { teamId, name: teamName, sportId: 'sport-1', logoUrl: null, introductionPreview: null },
    invitedBy: { userId: 'user-1', displayName: '김도윤', profileImageUrl: null },
  };
}

describe('MyInvitationsPageClient — 동시 처리 시 아이템별 pending 추적', () => {
  it('두 초대를 연달아 거절해도 먼저 시작한 카드의 pending이 풀리지 않는다', async () => {
    apiMocks.useV1ReceivedInvitations.mockReturnValue({
      data: {
        items: [
          invitation('inv-a', 'team-a', '성수 러너스 FC'),
          invitation('inv-b', 'team-b', '마포 농구 클럽'),
        ],
      },
      isError: false,
      refetch: vi.fn(),
    });
    apiMocks.useV1AcceptTeamInvitation.mockReturnValue({ mutate: vi.fn() });
    // onSettled를 부르지 않아 두 요청 모두 "진행 중"인 상태를 만든다.
    const decline = vi.fn();
    apiMocks.useV1DeclineTeamInvitation.mockReturnValue({ mutate: decline });

    render(<MyInvitationsPageClient />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '성수 러너스 FC 초대 거절' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '마포 농구 클럽 초대 거절' }));
    });

    // 단일 id 추적이면 B가 A의 pending을 덮어써 A가 다시 눌리게 된다(중복 거절 요청).
    expect(screen.getByRole('button', { name: '성수 러너스 FC 초대 수락' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '마포 농구 클럽 초대 수락' })).toBeDisabled();
    expect(decline).toHaveBeenCalledTimes(2);
  });

  it('처리가 끝난 초대만 pending에서 빠진다', async () => {
    apiMocks.useV1ReceivedInvitations.mockReturnValue({
      data: {
        items: [
          invitation('inv-a', 'team-a', '성수 러너스 FC'),
          invitation('inv-b', 'team-b', '마포 농구 클럽'),
        ],
      },
      isError: false,
      refetch: vi.fn(),
    });
    apiMocks.useV1AcceptTeamInvitation.mockReturnValue({ mutate: vi.fn() });
    // A만 즉시 완료, B는 진행 중으로 남긴다.
    const decline = vi.fn((variables, options) => {
      if (variables.invitationId === 'inv-a') options?.onSettled?.();
    });
    apiMocks.useV1DeclineTeamInvitation.mockReturnValue({ mutate: decline });

    render(<MyInvitationsPageClient />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '마포 농구 클럽 초대 거절' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '성수 러너스 FC 초대 거절' }));
    });

    expect(screen.getByRole('button', { name: '성수 러너스 FC 초대 수락' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: '마포 농구 클럽 초대 수락' })).toBeDisabled();
  });

  it('초대 수락 후 꼬리 없는 팀 상세 주소로 이동한다', async () => {
    routerPush.mockClear();
    apiMocks.useV1ReceivedInvitations.mockReturnValue({
      data: { items: [invitation('inv-a', 'team-a', '성수 러너스 FC')] },
      isError: false,
      refetch: vi.fn(),
    });
    const accept = vi.fn((_vars, options) => options?.onSuccess?.({ teamId: 'team-a' }));
    apiMocks.useV1AcceptTeamInvitation.mockReturnValue({ mutate: accept });
    apiMocks.useV1DeclineTeamInvitation.mockReturnValue({ mutate: vi.fn() });

    render(<MyInvitationsPageClient />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '성수 러너스 FC 초대 수락' }));
    });

    expect(routerPush).toHaveBeenCalledWith('/teams/team-a');
  });
});

function apiError(statusCode: number, code: string, message: string) {
  return new V1ApiError({ status: 'error', statusCode, code, message, timestamp: '2026-12-20T00:00:00.000Z' });
}

describe('MyInvitationsPageClient — 수락·거절 실패 안내', () => {
  function setup(options: { acceptError?: unknown; declineError?: unknown }) {
    const refetch = vi.fn();
    apiMocks.useV1ReceivedInvitations.mockReturnValue({
      data: {
        items: [
          invitation('inv-a', 'team-a', '성수 러너스 FC'),
          invitation('inv-b', 'team-b', '마포 농구 클럽'),
        ],
      },
      isError: false,
      refetch,
    });
    apiMocks.useV1AcceptTeamInvitation.mockReturnValue({
      mutate: vi.fn((_vars, callbacks) => {
        callbacks?.onError?.(options.acceptError);
        callbacks?.onSettled?.();
      }),
    });
    apiMocks.useV1DeclineTeamInvitation.mockReturnValue({
      mutate: vi.fn((_vars, callbacks) => {
        callbacks?.onError?.(options.declineError);
        callbacks?.onSettled?.();
      }),
    });
    return { refetch };
  }

  it('정원이 찬 팀의 수락 실패는 서버 문구를 그 카드 아래에만 보여 주고 목록은 그대로 둔다', async () => {
    const { refetch } = setup({ acceptError: apiError(409, 'TEAM_FULL', '정원이 다 찬 팀이에요.') });
    render(<MyInvitationsPageClient />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '성수 러너스 FC 초대 수락' }));
    });

    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent('정원이 다 찬 팀이에요.');
    // 알림이 붙은 카드가 첫 번째 카드인지 확인 — 다른 카드에 새지 않는다.
    expect(alerts[0].closest('.tm-invitation-card')).toHaveTextContent('성수 러너스 FC');
    expect(alerts[0].closest('.tm-invitation-card')).not.toHaveTextContent('마포 농구 클럽');
    expect(refetch).not.toHaveBeenCalled();
    // 실패했으니 다시 누를 수 있어야 한다.
    expect(screen.getByRole('button', { name: '성수 러너스 FC 초대 수락' })).not.toBeDisabled();
  });

  it('서버가 영어로 준 STATE_CONFLICT 는 한국어 안내로 바꾸고 목록을 다시 불러온다', async () => {
    const { refetch } = setup({ acceptError: apiError(409, 'STATE_CONFLICT', "Invitation in status 'cancelled' cannot be accepted") });
    render(<MyInvitationsPageClient />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '성수 러너스 FC 초대 수락' }));
    });

    expect(screen.getByText('이미 처리됐거나 취소된 초대예요. 목록을 새로 불러왔어요.')).toBeInTheDocument();
    expect(screen.queryByText(/cannot be accepted/)).toBeNull();
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('거절 실패도 같은 방식으로 안내하고, 다시 시도하면 이전 안내를 지운다', async () => {
    setup({});
    let declineFails = true;
    apiMocks.useV1DeclineTeamInvitation.mockReturnValue({
      mutate: vi.fn((_vars, callbacks) => {
        if (declineFails) callbacks?.onError?.(apiError(500, 'INTERNAL_ERROR', 'Internal server error'));
        callbacks?.onSettled?.();
      }),
    });
    render(<MyInvitationsPageClient />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '마포 농구 클럽 초대 거절' }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('초대를 거절하지 못했어요. 잠시 후 다시 시도해 주세요.');

    declineFails = false;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '마포 농구 클럽 초대 거절' }));
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
