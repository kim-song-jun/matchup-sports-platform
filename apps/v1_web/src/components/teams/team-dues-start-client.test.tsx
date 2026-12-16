/**
 * 회비 관리 시작 화면(회비 관리 PR①) — 팀장만 네 칸을 채워 시작한다. 금액은 팀 정보의 월 회비가 미리 채워지고,
 * 총무를 고르면 권한 안내가 그 이름으로 바뀐다.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1TeamDuesOverview } from '@/types/api';
import { TeamDuesStartPageClient, buildStartDuesPayload } from './team-dues-start-client';

const state = vi.hoisted(() => ({
  dues: null as unknown,
  mutate: vi.fn(),
  replace: vi.fn(),
  isPending: false,
}));

vi.mock('@/hooks/use-v1-api', () => ({
  useV1TeamDues: () => state.dues,
  useV1StartTeamDues: () => ({ mutate: state.mutate, isPending: state.isPending }),
  useV1TeamMembers: () => ({
    isPending: false,
    isError: false,
    data: {
      items: [
        { userId: 'owner-1', displayName: '팀장', role: 'owner' },
        { userId: 'user-7', displayName: '수용1팀원7', role: 'member' },
        { userId: 'user-8', displayName: '매니저8', role: 'manager' },
      ],
    },
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: state.replace, push: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

function overview(partial: Partial<V1TeamDuesOverview> = {}): V1TeamDuesOverview {
  return {
    teamId: 'team-1',
    started: false,
    membershipFee: 20000,
    setting: null,
    me: null,
    board: null,
    viewer: { role: 'owner', isTreasurer: false, canStart: true, canManage: false },
    ...partial,
  };
}

const validDraft = {
  monthlyAmount: '20000',
  dueDay: 10,
  bankName: ' 카카오뱅크 ',
  accountNumber: '3333-01-2345678',
  accountHolder: '김총무',
  openingBalance: '',
  treasurerUserId: '',
};

beforeEach(() => {
  state.mutate = vi.fn();
  state.replace = vi.fn();
  state.isPending = false;
  state.dues = { isPending: false, isError: false, data: overview() };
});

describe('buildStartDuesPayload', () => {
  it('글자 앞뒤 빈칸을 지우고, 비운 잔액은 0원·총무 없음은 null 로 보낸다', () => {
    expect(buildStartDuesPayload(validDraft)).toEqual({
      payload: {
        monthlyAmount: 20000,
        dueDay: 10,
        bankName: '카카오뱅크',
        accountNumber: '3333-01-2345678',
        accountHolder: '김총무',
        openingBalance: 0,
        treasurerUserId: null,
      },
    });
  });

  it('빈 칸·틀린 계좌번호·한도 넘는 금액은 칸별로 알린다', () => {
    expect(buildStartDuesPayload({ ...validDraft, monthlyAmount: '', bankName: ' ', accountNumber: '12', accountHolder: '' })).toEqual({
      errors: {
        monthlyAmount: '월 회비를 적어 주세요.',
        bankName: '은행을 적어 주세요.',
        accountNumber: '계좌번호는 숫자와 -만 적어 주세요.',
        accountHolder: '예금주를 적어 주세요.',
      },
    });
    expect(buildStartDuesPayload({ ...validDraft, monthlyAmount: '10000001', openingBalance: '1000000001' })).toEqual({
      errors: {
        monthlyAmount: '월 회비는 1,000만 원까지 적을 수 있어요.',
        openingBalance: '잔액은 10억 원까지 적을 수 있어요.',
      },
    });
  });
});

describe('회비 관리 시작 화면', () => {
  it('월 회비가 미리 채워지고, 총무 후보에서 팀장은 빠진다', () => {
    render(<TeamDuesStartPageClient teamId="team-1" />);
    expect(screen.getByLabelText('월 회비(원)')).toHaveValue('20,000');
    const treasurer = screen.getByLabelText('총무');
    const options = Array.from((treasurer as HTMLSelectElement).options).map((option) => option.text);
    expect(options).toEqual(['없어요, 제가 할게요', '수용1팀원7', '매니저8']);
    expect(screen.getByText('팀장만 입금 확인·장부 쓰기를 할 수 있어요. 매니저와 다른 회원은 보기만 해요.')).toBeInTheDocument();
  });

  it('총무를 고르면 그 사람과 팀장만 관리한다고 알린다', () => {
    render(<TeamDuesStartPageClient teamId="team-1" />);
    fireEvent.change(screen.getByLabelText('총무'), { target: { value: 'user-7' } });
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('수용1팀원7님과 팀장만 입금 확인·장부 쓰기를 할 수 있어요.');
  });

  it('납부일은 1~28일과 말일만 고른다', () => {
    render(<TeamDuesStartPageClient teamId="team-1" />);
    const options = Array.from((screen.getByLabelText('납부일') as HTMLSelectElement).options);
    expect(options).toHaveLength(29);
    expect(options.at(-1)).toMatchObject({ value: '31', text: '매달 말일까지' });
  });

  it('빈 칸이 있으면 보내지 않고 칸 아래에 알린다', async () => {
    render(<TeamDuesStartPageClient teamId="team-1" />);
    await userEvent.setup().click(screen.getByRole('button', { name: '시작하기' }));
    expect(state.mutate).not.toHaveBeenCalled();
    expect(screen.getByText('은행을 적어 주세요.')).toBeInTheDocument();
    expect(screen.getByText('계좌번호를 적어 주세요.')).toBeInTheDocument();
    expect(screen.getByText('예금주를 적어 주세요.')).toBeInTheDocument();
  });

  it('네 칸을 채워 시작하면 서버에 보내고 회비 탭으로 돌아간다', async () => {
    state.mutate = vi.fn((_body, options: { onSuccess: () => void }) => options.onSuccess());
    const user = userEvent.setup();
    render(<TeamDuesStartPageClient teamId="team-1" />);
    await user.type(screen.getByLabelText('은행'), '카카오뱅크');
    await user.type(screen.getByLabelText('계좌번호'), '3333-01-2345678');
    await user.type(screen.getByLabelText('예금주'), '김총무');
    await user.type(screen.getByLabelText('지금 통장 잔액(원)'), '350000');
    fireEvent.change(screen.getByLabelText('총무'), { target: { value: 'user-7' } });
    await user.click(screen.getByRole('button', { name: '시작하기' }));
    expect(state.mutate).toHaveBeenCalledWith(
      {
        monthlyAmount: 20000,
        dueDay: 10,
        bankName: '카카오뱅크',
        accountNumber: '3333-01-2345678',
        accountHolder: '김총무',
        openingBalance: 350000,
        treasurerUserId: 'user-7',
      },
      expect.any(Object),
    );
    expect(screen.getByLabelText('지금 통장 잔액(원)')).toHaveValue('350,000');
    expect(state.replace).toHaveBeenCalledWith('/teams/team-1?tab=fee');
  });

  it('팀장이 아니면 폼 없이 안내만 보인다', () => {
    state.dues = { isPending: false, isError: false, data: overview({ viewer: { role: 'manager', isTreasurer: false, canStart: false, canManage: false } }) };
    render(<TeamDuesStartPageClient teamId="team-1" />);
    expect(screen.getByText('팀장만 회비 관리를 시작할 수 있어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '시작하기' })).toBeNull();
  });

  it('이미 시작했으면 회비 탭으로 안내한다', () => {
    state.dues = { isPending: false, isError: false, data: overview({ started: true }) };
    render(<TeamDuesStartPageClient teamId="team-1" />);
    expect(screen.getByText('이미 회비 관리를 시작했어요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '회비 탭으로' })).toHaveAttribute('href', '/teams/team-1?tab=fee');
  });
});
