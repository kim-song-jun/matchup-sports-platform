/**
 * 회비 탭(회비 관리 PR①) — 시작 전엔 팀장에게만 시작 안내, 나머지는 월 회비 한 줄 + 「아직 회비 관리 전이에요」.
 * 시작 뒤엔 회비 정보 카드(월 회비·납부일·팀 계좌 복사·총무)를 보인다.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { V1TeamDuesOverview } from '@/types/api';
import { TeamDuesTab, formatDuesDueDay, formatDuesFee } from './team-dues-tab';

const duesQuery = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/hooks/use-v1-api', () => ({ useV1TeamDues: () => duesQuery.current }));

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
});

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

  it('시작 뒤엔 회비 정보와 팀 계좌를 보이고, 복사하면 은행과 번호를 함께 넣는다', async () => {
    duesQuery.current = { isPending: false, isError: false, data: overview({ started: true, setting: startedSetting }) };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('30,000원')).toBeInTheDocument();
    expect(screen.getByText('매달 10일까지')).toBeInTheDocument();
    expect(screen.getByText('3333-01-2345678')).toBeInTheDocument();
    expect(screen.getByText('카카오뱅크 · 예금주 김총무')).toBeInTheDocument();
    expect(screen.getByText('수용1팀원7')).toBeInTheDocument();
    expect(screen.queryByText('아직 회비 관리 전이에요')).toBeNull();

    await userEvent.setup().click(screen.getByRole('button', { name: '계좌번호 복사' }));
    expect(clipboard.calls).toEqual(['카카오뱅크 3333-01-2345678']);
    expect(await screen.findByText('계좌번호를 복사했어요')).toBeInTheDocument();
  });

  it('복사하지 못하면 직접 복사하라고 알린다', async () => {
    clipboard.ok = false;
    duesQuery.current = { isPending: false, isError: false, data: overview({ started: true, setting: startedSetting }) };
    render(<TeamDuesTab teamId="team-1" />);
    await userEvent.setup().click(screen.getByRole('button', { name: '계좌번호 복사' }));
    expect(await screen.findByText(/복사하지 못했어요/)).toBeInTheDocument();
  });

  it('총무가 없으면 팀장이 맡는다고 보인다', () => {
    duesQuery.current = { isPending: false, isError: false, data: overview({ started: true, setting: { ...startedSetting, treasurer: null, dueDay: 31 } }) };
    render(<TeamDuesTab teamId="team-1" />);
    expect(screen.getByText('팀장이 맡아요')).toBeInTheDocument();
    expect(screen.getByText('매달 말일까지')).toBeInTheDocument();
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
