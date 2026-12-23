import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  team: vi.fn(),
  members: vi.fn(),
  preview: vi.fn(),
  create: vi.fn(),
  openVote: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace, push: vi.fn(), back: vi.fn() }) }));
vi.mock('@/hooks/use-v1-api', () => ({ useV1TeamDetail: mocks.team, useV1TeamMembers: mocks.members }));
// 장소 검색은 자체 테스트가 있다 — 여기서는 자리만 둔다.
vi.mock('@/components/v1-ui/place-picker', () => ({ PlacePicker: () => null }));
vi.mock('@/hooks/use-team-internal-matches', () => ({
  internalMatchErrorMessageUnlessGated: (_err: unknown, fallback: string) => fallback,
  usePreviewInternalMatch: () => ({ mutate: mocks.preview, isPending: false }),
  useCreateInternalMatch: () => ({ mutate: mocks.create, isPending: false }),
  useOpenInternalMatchVote: () => ({ mutate: mocks.openVote, isPending: false }),
}));

import { TeamInternalMatchFormPageClient } from './team-internal-match-form';

const members = ['가', '나', '다', '라'].map((name, i) => ({ userId: `u${i}`, displayName: name, status: 'active' }));
const previewResult = {
  seed: 0,
  sides: [
    { sideNumber: 1, name: '1팀', players: [{ userId: 'u0', name: '가' }, { userId: 'u1', name: '나' }] },
    { sideNumber: 2, name: '2팀', players: [{ userId: 'u2', name: '다' }, { userId: 'u3', name: '라' }] },
  ],
};

describe('TeamInternalMatchFormPageClient', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.team.mockReturnValue({ data: { viewer: { role: 'manager' } }, isError: false });
    mocks.members.mockReturnValue({ data: { items: members, pageInfo: { hasNext: false } }, isLoading: false, isError: false });
  });

  it('일반 팀원에게는 만들 권한이 없다고 안내한다', () => {
    mocks.team.mockReturnValue({ data: { viewer: { role: 'member' } }, isError: false });
    render(<TeamInternalMatchFormPageClient teamId="t1" />);
    expect(screen.getByText('팀 내 경기를 만들 권한이 없어요')).toBeTruthy();
    expect(screen.queryByText('자동 편성하기')).toBeNull();
  });

  it('팀 수보다 적게 고르면 편성 버튼이 막히고, 전체 선택 뒤 편성 → 옮기기 → 저장 순서로 간다', async () => {
    mocks.preview.mockImplementation((_body, options) => options.onSuccess(previewResult));
    render(<TeamInternalMatchFormPageClient teamId="t1" />);
    fireEvent.click(screen.getByRole('button', { name: /^투표 없이 바로 짜기/ }));
    const run = screen.getByRole('button', { name: '자동 편성하기' }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '전체 선택' }));
    expect(run.disabled).toBe(false);
    fireEvent.click(run);
    expect(mocks.preview).toHaveBeenCalledWith({ userIds: ['u0', 'u1', 'u2', 'u3'], teamCount: 2, seed: 0 }, expect.anything());

    fireEvent.change(screen.getByLabelText('나 팀 옮기기'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: '확정하고 저장' }));
    fireEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalled());
    const [body] = mocks.create.mock.calls[0];
    expect(body.sides).toEqual([{ userIds: ['u0'] }, { userIds: ['u2', 'u3', 'u1'] }]);
  });

  it('한 팀을 비워 두면 저장하지 않고 안내한다', () => {
    mocks.preview.mockImplementation((_body, options) => options.onSuccess(previewResult));
    render(<TeamInternalMatchFormPageClient teamId="t1" />);
    fireEvent.click(screen.getByRole('button', { name: /^투표 없이 바로 짜기/ }));
    fireEvent.click(screen.getByRole('button', { name: '전체 선택' }));
    fireEvent.click(screen.getByRole('button', { name: '자동 편성하기' }));
    fireEvent.change(screen.getByLabelText('다 팀 옮기기'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('라 팀 옮기기'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '확정하고 저장' }));
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.getByText('모든 팀에 선수가 1명 이상 있어야 해요.')).toBeTruthy();
  });
});

describe('TeamInternalMatchFormPageClient — 참석 투표 열기', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.team.mockReturnValue({ data: { viewer: { role: 'manager' } }, isError: false });
    mocks.members.mockReturnValue({ data: { items: members, pageInfo: { hasNext: false } }, isLoading: false, isError: false });
  });

  it('기본은 투표 열기이고, 팀 수·팀원 선택 없이 경기 일시와 응답 마감만 묻는다', () => {
    render(<TeamInternalMatchFormPageClient teamId="t1" />);
    expect(screen.getByRole('button', { name: '참석 투표 열기' })).toBeTruthy();
    expect(screen.getByLabelText('참석 응답 마감')).toBeTruthy();
    expect(screen.getByText('몇 팀으로 나눌지는 마감하고 팀을 짤 때 정해요.')).toBeTruthy();
    expect(screen.getByText('팀 일정에 올라가고 팀원에게 알려요')).toBeTruthy();
    expect(screen.getByText('마감 3시간 전에 아직 응답하지 않은 팀원에게 자동으로 한 번 더 알려요.')).toBeTruthy();
    expect(screen.queryByText('몇 팀으로 나눌까요?')).toBeNull();
    expect(screen.queryByRole('button', { name: '전체 선택' })).toBeNull();
  });

  it('응답 마감이 경기 시작보다 늦으면 열지 않고 안내한다', () => {
    render(<TeamInternalMatchFormPageClient teamId="t1" />);
    fireEvent.change(screen.getByLabelText('경기 일시'), { target: { value: '2099-01-02T19:00' } });
    fireEvent.change(screen.getByLabelText('참석 응답 마감'), { target: { value: '2099-01-03T19:00' } });
    fireEvent.click(screen.getByRole('button', { name: '참석 투표 열기' }));
    expect(mocks.openVote).not.toHaveBeenCalled();
    expect(screen.getByText('응답 마감은 경기 시작보다 앞이어야 해요.')).toBeTruthy();
  });

  it('올바른 일시·마감이면 투표를 열고 그 경기 화면으로 간다', async () => {
    mocks.openVote.mockImplementation((_body, options) => options.onSuccess({ id: 'm9' }));
    render(<TeamInternalMatchFormPageClient teamId="t1" />);
    fireEvent.change(screen.getByLabelText('경기 일시'), { target: { value: '2099-01-02T19:00' } });
    fireEvent.change(screen.getByLabelText('참석 응답 마감'), { target: { value: '2099-01-01T13:00' } });
    fireEvent.click(screen.getByRole('button', { name: '참석 투표 열기' }));
    fireEvent.click(await screen.findByRole('button', { name: '미정으로 만들기' }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalled());
    expect(mocks.openVote).toHaveBeenCalledWith(
      { playedAt: '2099-01-02T10:00:00.000Z', rsvpDeadlineAt: '2099-01-01T04:00:00.000Z', placeName: null },
      expect.anything(),
    );
    expect(mocks.replace).toHaveBeenCalledWith('/teams/t1/internal-matches/m9');
  });
});
