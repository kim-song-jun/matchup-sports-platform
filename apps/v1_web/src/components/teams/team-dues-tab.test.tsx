/**
 * 회비 탭 — 시작 전엔 팀장에게만 시작 안내, 나머지는 월 회비 한 줄 + 「아직 회비 관리 전이에요」(PR①).
 * 시작 뒤엔 월 회비 납부(PR② A안): 회원은 내 납부 기록 → 내 회비 → 회비 정보, 팀장·총무는 내 회비 한 줄 →
 * 회비 관리(입금 확인) → 회비 정보.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1TeamDuesOverview } from '@/types/api';
import { TeamDuesTab, formatDuesDueDay, formatDuesFee } from './team-dues-tab';

const duesQuery = vi.hoisted(() => ({ current: null as unknown }));
const billAction = vi.hoisted(() => ({ calls: [] as Array<{ billId: string; action: string }>, fail: false, isPending: false }));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1TeamDues: () => duesQuery.current,
  useV1TeamDuesBillAction: () => ({
    isPending: billAction.isPending,
    mutateAsync: async (vars: { billId: string; action: string }) => {
      billAction.calls.push(vars);
      if (billAction.fail) throw new Error('그 사이 납부 상태가 바뀌었어요. 화면을 새로 보고 다시 해 주세요.');
      return {};
    },
  }),
}));

const clipboard = vi.hoisted(() => ({ ok: true, calls: [] as string[] }));
vi.mock('@/lib/clipboard', () => ({
  writeClipboard: async (text: string) => {
    clipboard.calls.push(text);
    return clipboard.ok;
  },
}));

type OverviewInput = Partial<Omit<V1TeamDuesOverview, 'viewer'>> & { viewer?: Partial<V1TeamDuesOverview['viewer']> };

function overview(partial: OverviewInput = {}): V1TeamDuesOverview {
  const { viewer, ...rest } = partial;
  return {
    teamId: 'team-1',
    started: false,
    membershipFee: 20000,
    setting: null,
    me: null,
    board: null,
    ...rest,
    viewer: { role: 'member', isTreasurer: false, canStart: false, canManage: false, ...viewer },
  };
}

const startedSetting: NonNullable<V1TeamDuesOverview['setting']> = {
  monthlyAmount: 30000,
  dueDay: 10,
  bankName: '카카오뱅크',
  accountNumber: '3333-01-2345678',
  accountHolder: '김총무',
  openingBalance: 350000,
  treasurer: { userId: 'user-7', displayName: '수용1팀원7' },
  firstPeriod: '2026-12',
  startedAt: '2026-12-07T01:00:00.000Z',
};

beforeEach(() => {
  clipboard.ok = true;
  clipboard.calls = [];
  billAction.calls = [];
  billAction.fail = false;
  billAction.isPending = false;
});

type Mine = NonNullable<V1TeamDuesOverview['me']>;
type BoardBill = NonNullable<V1TeamDuesOverview['board']>['bills'][number];

const history: Mine['history'] = [
  { period: '2026-07', status: 'none' },
  { period: '2026-08', status: 'none' },
  { period: '2026-09', status: 'none' },
  { period: '2026-10', status: 'none' },
  { period: '2026-11', status: 'paid' },
  { period: '2026-12', status: 'unpaid' },
];

function myBill(partial: Partial<NonNullable<Mine['current']>> = {}): Mine {
  return {
    current: {
      billId: 'bill-me',
      period: '2026-12',
      amount: 30000,
      dueDate: '2026-12-10',
      status: 'unpaid',
      reportedAt: null,
      paidAt: null,
      ...partial,
    },
    history,
  };
}

function boardBill(partial: Partial<BoardBill> & Pick<BoardBill, 'billId' | 'displayName' | 'status'>): BoardBill {
  return {
    userId: `u-${partial.billId}`,
    profileImageUrl: null,
    reportedAt: null,
    paidAt: null,
    confirmedByName: null,
    isViewer: false,
    ...partial,
  };
}

const board: NonNullable<V1TeamDuesOverview['board']> = {
  period: '2026-12',
  amount: 30000,
  dueDate: '2026-12-10',
  counts: { unpaid: 5, reported: 1, paid: 1 },
  collected: 30000,
  expected: 210000,
  bills: [
    boardBill({ billId: 'b-r', displayName: '이체한사람', status: 'reported', reportedAt: '2026-12-06T05:02:00.000Z' }),
    boardBill({ billId: 'b-me', displayName: '팀장', status: 'unpaid', isViewer: true }),
    boardBill({ billId: 'b-u1', displayName: '미납1', status: 'unpaid' }),
    boardBill({ billId: 'b-u2', displayName: '미납2', status: 'unpaid' }),
    boardBill({ billId: 'b-u3', displayName: '미납3', status: 'unpaid' }),
    boardBill({ billId: 'b-u4', displayName: '미납4', status: 'unpaid' }),
    boardBill({ billId: 'b-p', displayName: '낸사람', status: 'paid', reportedAt: '2026-12-05T00:00:00.000Z', paidAt: '2026-12-07T01:00:00.000Z', confirmedByName: '팀장' }),
  ],
};

function memberStarted(me: Mine | null = myBill()) {
  return overview({ started: true, setting: startedSetting, me });
}

function managerStarted(me: Mine | null = myBill({ billId: 'b-me' })) {
  return overview({ started: true, setting: startedSetting, me, board, viewer: { role: 'owner', canManage: true } });
}

describe('회비 탭 표시 문구', () => {
  it.each([
    [20000, '20,000원'],
    [0, '회비가 없어요'],
    [null, '아직 안 정했어요'],
  ])('월 회비 %s 는 %s', (fee, label) => {
    expect(formatDuesFee(fee)).toBe(label);
  });

  it('납부일 31 은 말일로 읽는다', () => {
    expect(formatDuesDueDay(10)).toBe('매달 10일까지');
    expect(formatDuesDueDay(31)).toBe('매달 말일까지');
  });
});

describe('회비 탭', () => {
  it('시작 전 회원에게는 월 회비 한 줄과 시작 전 안내만 보이고 시작 버튼은 없다', () => {
    duesQuery.current = { isPending: false, isError: false, data: overview() };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('월 회비')).toBeInTheDocument();
    expect(screen.getByText('20,000원')).toBeInTheDocument();
    expect(screen.getByText('아직 회비 관리 전이에요')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '회비 관리 시작하기' })).toBeNull();
    expect(screen.queryByText('팀 계좌')).toBeNull();
  });

  it('시작 전 매니저도 회원과 같은 화면이다', () => {
    duesQuery.current = { isPending: false, isError: false, data: overview({ membershipFee: null, viewer: { role: 'manager' } }) };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('아직 안 정했어요')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '회비 관리 시작하기' })).toBeNull();
  });

  it('시작 전 팀장에게는 좋아지는 점과 시작 화면으로 가는 버튼이 보인다', () => {
    duesQuery.current = { isPending: false, isError: false, data: overview({ viewer: { role: 'owner', canStart: true } }) };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByRole('heading', { name: /이제 여기서 관리해요/ })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('link', { name: '회비 관리 시작하기' })).toHaveAttribute('href', '/teams/team-1/dues/start');
  });

  it('회원: 내 납부 기록(6달) → 내 회비 → 회비 정보 순서, 계좌 복사는 은행과 번호를 함께', async () => {
    duesQuery.current = { isPending: false, isError: false, data: memberStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    const headings = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(headings).toEqual(['내 납부 기록', '내 회비', '회비 정보']);
    expect(screen.getByRole('img', { name: '11월 납부 완료' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '12월 미납' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '7월 회비 관리 전' })).toBeInTheDocument();
    expect(screen.getByText('12월 회비 · 10일까지')).toBeInTheDocument();
    expect(screen.getByText('미납', { selector: '.tm-badge' })).toBeInTheDocument();
    expect(screen.getByText('수용1팀원7')).toBeInTheDocument();
    expect(screen.queryByText('회비 관리')).toBeNull();
    expect(screen.queryByText('이체한사람')).toBeNull();

    await userEvent.setup().click(screen.getByRole('button', { name: '계좌번호 복사' }));
    expect(clipboard.calls).toEqual(['카카오뱅크 3333-01-2345678']);
    expect(await screen.findByText('계좌번호를 복사했어요')).toBeInTheDocument();
  });

  it('복사하지 못하면 직접 복사하라고 알린다', async () => {
    clipboard.ok = false;
    duesQuery.current = { isPending: false, isError: false, data: memberStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    await userEvent.setup().click(screen.getByRole('button', { name: '계좌번호 복사' }));
    expect(await screen.findByText(/복사하지 못했어요/)).toBeInTheDocument();
  });

  it('이체했어요는 한 번 더 묻고, 「아직이요」면 보내지 않는다', async () => {
    duesQuery.current = { isPending: false, isError: false, data: memberStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '이체했어요' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('12월 회비 30,000원을 이체했나요?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '아직이요' }));
    expect(billAction.calls).toEqual([]);

    await user.click(screen.getByRole('button', { name: '이체했어요' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '네, 이체했어요' }));
    expect(billAction.calls).toEqual([{ billId: 'bill-me', action: 'report' }]);
    expect(await screen.findByText('이체했다고 알렸어요')).toBeInTheDocument();
  });

  it('입금 확인 대기면 알린 시각과 취소 버튼', async () => {
    duesQuery.current = {
      isPending: false,
      isError: false,
      data: memberStarted(myBill({ status: 'reported', reportedAt: '2026-12-07T05:02:00.000Z' })),
    };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('입금 확인 대기', { selector: '.tm-badge' })).toBeInTheDocument();
    expect(screen.getByText(/12월 7일 오후 2:02에 이체했다고 알렸어요\. 팀장·총무가 확인하면/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '이체했어요' })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: '취소' }));
    expect(billAction.calls).toEqual([{ billId: 'bill-me', action: 'cancel-report' }]);
  });

  it('납부 완료면 완료 줄과 다음 기한(31일 납부일은 그 달 말일)', () => {
    duesQuery.current = {
      isPending: false,
      isError: false,
      data: overview({
        started: true,
        setting: { ...startedSetting, dueDay: 31, treasurer: null },
        me: myBill({ period: '2027-01', dueDate: '2027-01-31', status: 'paid', paidAt: '2027-01-07T01:00:00.000Z' }),
      }),
    };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('1월 회비 납부 완료')).toBeInTheDocument();
    expect(screen.getByText('1월 7일에 확인됐어요 · 다음은 2월 28일까지')).toBeInTheDocument();
    expect(screen.getByText('팀장이 맡아요')).toBeInTheDocument();
    expect(screen.getByText('매달 말일까지')).toBeInTheDocument();
  });

  it('처리하지 못하면 이유를 알린다', async () => {
    billAction.fail = true;
    duesQuery.current = { isPending: false, isError: false, data: memberStarted(myBill({ status: 'reported', reportedAt: '2026-12-07T05:02:00.000Z' })) };
    render(<TeamDuesTab teamId="team-1" />);
    await userEvent.setup().click(screen.getByRole('button', { name: '취소' }));
    expect(await screen.findByText('그 사이 납부 상태가 바뀌었어요. 화면을 새로 보고 다시 해 주세요.')).toBeInTheDocument();
  });

  it('팀장·총무: 맨 위 내 회비 한 줄 → 회비 관리 요약 → 확인 대기·미납·납부 완료', () => {
    duesQuery.current = { isPending: false, isError: false, data: managerStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('내 12월 회비')).toBeInTheDocument();
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([
      '회비 관리',
      '입금 확인 대기 1',
      '미납 5',
      '납부 완료 1',
      '회비 정보',
    ]);
    expect(screen.getByRole('img', { name: '7명 중 납부 완료 1명, 확인 대기 1명, 미납 5명' })).toBeInTheDocument();
    expect(screen.getByText('걷힌 돈 30,000원 / 걷을 돈 210,000원')).toBeInTheDocument();
    expect(screen.getByText('12월 6일 오후 2:02 이체')).toBeInTheDocument();
    expect(screen.getByText('팀장 (나)')).toBeInTheDocument();
    // 미납은 3명까지 보이고 나머지는 펼친다. 납부 완료는 접혀 있다.
    expect(screen.queryByText('미납3')).toBeNull();
    expect(screen.queryByText('낸사람')).toBeNull();
    expect(screen.queryByText('내 납부 기록')).toBeNull();
    expect(screen.getByRole('button', { name: '계좌번호 복사' })).toBeInTheDocument();
  });

  it('팀장·총무: 입금 확인은 한 번 더 묻고 보낸다 — 미납 줄에서도 바로', async () => {
    duesQuery.current = { isPending: false, isError: false, data: managerStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    const user = userEvent.setup();
    const buttons = screen.getAllByRole('button', { name: '입금 확인' });
    await user.click(buttons[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('이체한사람 · 12월 회비')).toBeInTheDocument();
    expect(within(dialog).getByText(/회원에게 알려요/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '들어왔어요' }));
    expect(billAction.calls).toEqual([{ billId: 'b-r', action: 'confirm' }]);

    await user.click(screen.getByRole('button', { name: '2명 더 보기' }));
    expect(screen.getByText('미납4')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: '입금 확인' })[1]);
    const own = await screen.findByRole('dialog');
    expect(within(own).queryByText(/회원에게 알려요/)).toBeNull();
    expect(within(own).getByText(/확인하면 납부 완료가 돼요./)).toBeInTheDocument();
  });

  it('팀장·총무: 납부 완료를 펼쳐 확인한 사람을 보고 되돌린다', async () => {
    duesQuery.current = { isPending: false, isError: false, data: managerStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: '1명 펼치기' }));
    expect(screen.getByText('12월 7일 팀장 확인')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '되돌리기' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/다시 「입금 확인 대기」으로 바뀌어요/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '되돌리기' }));
    expect(billAction.calls).toEqual([{ billId: 'b-p', action: 'undo-confirm' }]);
  });

  it('팀장의 내 회비 한 줄: 미납이면 이체했어요, 확인 대기면 취소, 납부 완료면 버튼 없음', () => {
    duesQuery.current = { isPending: false, isError: false, data: managerStarted(myBill({ billId: 'b-me', status: 'paid', paidAt: '2026-12-07T01:00:00.000Z' })) };
    const { unmount } = render(<TeamDuesTab teamId="team-1" />);
    expect(screen.queryByRole('button', { name: '이체했어요' })).toBeNull();
    expect(screen.getAllByText('납부 완료').length).toBeGreaterThan(0);
    unmount();
    duesQuery.current = { isPending: false, isError: false, data: managerStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByRole('button', { name: '이체했어요' })).toBeInTheDocument();
  });

  it('처리 중엔 버튼을 잠근다', () => {
    billAction.isPending = true;
    duesQuery.current = { isPending: false, isError: false, data: memberStarted() };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByRole('button', { name: '이체했어요' })).toBeDisabled();
  });

  it('불러오지 못하면 다시 시도할 수 있다', async () => {
    const refetch = vi.fn();
    duesQuery.current = { isPending: false, isError: true, isFetching: false, error: new Error('x'), refetch };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('회비 정보를 불러오지 못했어요')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: '다시 시도하기' }));
    expect(refetch).toHaveBeenCalledOnce();
  });
});
