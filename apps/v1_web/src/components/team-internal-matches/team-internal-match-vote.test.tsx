import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  answer: vi.fn(),
  preview: vi.fn(),
  form: vi.fn(),
  update: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace, push: vi.fn(), back: vi.fn() }) }));
// 장소 검색은 자체 테스트가 있다 — 여기서는 자리만 둔다.
vi.mock('@/components/v1-ui/place-picker', () => ({ PlacePicker: () => null }));
vi.mock('@/hooks/use-team-internal-matches', () => ({
  internalMatchErrorMessageUnlessGated: (_err: unknown, fallback: string) => fallback,
  useTeamInternalMatch: mocks.query,
  useDeleteInternalMatch: () => ({ mutate: vi.fn(), isPending: false }),
  useRecordInternalMatchResult: () => ({ mutate: vi.fn(), isPending: false }),
  useAnswerInternalMatchVote: () => ({ mutate: mocks.answer, isPending: false }),
  usePreviewInternalMatch: () => ({ mutate: mocks.preview, isPending: false }),
  useFormInternalMatch: () => ({ mutate: mocks.form, isPending: false }),
  useUpdateInternalMatchVote: () => ({ mutate: mocks.update, isPending: false }),
  useUpdateInternalMatchPlace: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { kstDatetimeLocalToIso } from '@/lib/kst-calendar';
import { TeamInternalMatchDetailPageClient } from './team-internal-match-detail';
import { TeamInternalMatchFormationPageClient } from './team-internal-match-formation';

const attendees = [
  { userId: 'a', name: '가', status: 'GOING' },
  { userId: 'b', name: '나', status: 'GOING' },
  { userId: 'c', name: '다', status: 'NOT_GOING' },
  { userId: 'd', name: '라', status: 'NO_RESPONSE' },
  { userId: 'e', name: '마', status: 'NO_RESPONSE' },
];
const voting = (over: Record<string, unknown> = {}, voteOver: Record<string, unknown> = {}) => ({
  id: 'm1', teamId: 't1', playedAt: '2099-01-02T10:00:00.000Z', status: 'voting', scheduleId: 's1',
  resultRecorded: false, canManage: true, sides: [], goals: [],
  vote: {
    scheduleId: 's1', rsvpDeadlineAt: '2099-01-01T04:00:00.000Z', closed: false,
    counts: { going: 2, notGoing: 1, noResponse: 2 }, myStatus: null, myVersion: 0, attendees, ...voteOver,
  },
  ...over,
});

describe('팀 내 경기 상세 — 참석 투표 중', () => {
  beforeEach(() => vi.clearAllMocks());

  it('팀장·매니저는 숫자를 눌러 누가 답했는지 보고, 응답 시각은 보이지 않는다', () => {
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting() });
    render(<TeamInternalMatchDetailPageClient teamId="t1" matchId="m1" />);
    expect(screen.getByText('참석 투표 중')).toBeTruthy();
    expect(screen.getByText('숫자를 누르면 누가 답했는지 볼 수 있어요 · 마감 3시간 전에 미응답자에게 자동으로 알려요')).toBeTruthy();
    expect(screen.queryByText('팀장·매니저만 볼 수 있어요')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^2\s*미응답$/ }));
    expect(screen.getByText('팀장·매니저만 볼 수 있어요')).toBeTruthy();
    const list = screen.getAllByRole('list')[0];
    expect(within(list).getByText('라')).toBeTruthy();
    expect(within(list).getByText('마')).toBeTruthy();
    expect(within(list).queryByText('가')).toBeNull();
    expect(list.textContent).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('일반 팀원에게는 숫자만 보이고 눌리지 않으며 명단·운영 버튼이 없다', () => {
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting({ canManage: false }, { attendees: null }) });
    render(<TeamInternalMatchDetailPageClient teamId="t1" matchId="m1" />);
    expect(screen.queryByRole('button', { name: /^2\s*미응답$/ })).toBeNull();
    expect(screen.getByText('미응답')).toBeTruthy();
    expect(screen.queryByText(/마감하고 팀 짜기/)).toBeNull();
    expect(screen.queryByText(/누가 답했는지/)).toBeNull();
  });

  it('참석/불참 버튼: 답한 쪽만 눌린 상태이고, 마감되면 비활성이다', () => {
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting({ canManage: false }, { attendees: null, myVersion: 3 }) });
    const { unmount } = render(<TeamInternalMatchDetailPageClient teamId="t1" matchId="m1" />);
    const going = screen.getByRole('button', { name: '참석' });
    const notGoing = screen.getByRole('button', { name: '불참' });
    expect(going.getAttribute('aria-pressed')).toBe('false');
    expect(notGoing.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(notGoing);
    expect(mocks.answer).toHaveBeenCalledWith({ scheduleId: 's1', status: 'NOT_GOING', expectedVersion: 3 }, expect.anything());
    unmount();

    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting({ canManage: false }, { attendees: null, myStatus: 'GOING', closed: true }) });
    render(<TeamInternalMatchDetailPageClient teamId="t1" matchId="m1" />);
    expect(screen.getByRole('button', { name: '참석' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('button', { name: '불참' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('응답이 마감됐어요. 더는 바꿀 수 없어요.')).toBeTruthy();
  });

  it('투표 중에는 결과 기록 버튼이 없고 「마감하고 팀 짜기」로 이어진다', () => {
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting() });
    render(<TeamInternalMatchDetailPageClient teamId="t1" matchId="m1" />);
    expect(screen.queryByRole('button', { name: '결과 기록하기' })).toBeNull();
    const link = screen.getByRole('link', { name: /마감하고 팀 짜기/ });
    expect(link.getAttribute('href')).toBe('/teams/t1/internal-matches/m1/formation');
    expect(link.textContent).toContain('참석 2명');
  });
});

describe('마감하고 팀 짜기', () => {
  beforeEach(() => vi.clearAllMocks());

  it('참석자가 선택돼 있고, 불참은 막히고, 미응답을 더하면 선택에 들어간 채 편성한다', () => {
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting() });
    mocks.preview.mockImplementation((_body, options) => options.onSuccess({ seed: 0, sides: [
      { sideNumber: 1, name: '1팀', players: [{ userId: 'a', name: '가' }, { userId: 'd', name: '라' }] },
      { sideNumber: 2, name: '2팀', players: [{ userId: 'b', name: '나' }, { userId: 'e', name: '마' }] },
    ] }));
    render(<TeamInternalMatchFormationPageClient teamId="t1" matchId="m1" />);
    expect(screen.getByRole('button', { name: '가' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: /^라/ }).getAttribute('aria-pressed')).toBe('false');
    expect((screen.getByRole('button', { name: '다 불참' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '미응답 2명 더하기' }));
    expect(screen.getByRole('button', { name: /^라/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '자동 편성하기' }));
    expect(mocks.preview).toHaveBeenCalledWith({ userIds: ['a', 'b', 'd', 'e'], teamCount: 2, seed: 0 }, expect.anything());

    mocks.form.mockImplementation((_body, options) => options.onSuccess({}));
    fireEvent.click(screen.getByRole('button', { name: '확정하고 저장' }));
    expect(mocks.form.mock.calls[0][0]).toEqual({ sides: [{ userIds: ['a', 'd'] }, { userIds: ['b', 'e'] }] });
    expect(mocks.replace).toHaveBeenCalledWith('/teams/t1/internal-matches/m1');
  });

  it('이미 팀을 짠 경기이거나 운영진이 아니면 짤 수 없다', () => {
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting({ status: 'formed' }) });
    const { unmount } = render(<TeamInternalMatchFormationPageClient teamId="t1" matchId="m1" />);
    expect(screen.getByText('이미 팀을 짠 경기예요')).toBeTruthy();
    unmount();
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting({ canManage: false }, { attendees: null }) });
    render(<TeamInternalMatchFormationPageClient teamId="t1" matchId="m1" />);
    expect(screen.getByText('팀을 짤 권한이 없어요')).toBeTruthy();
  });
});

describe('팀 내 경기 상세 — 투표 시작·마감 수정', () => {
  beforeEach(() => vi.clearAllMocks());
  const open = (over: Record<string, unknown> = {}) => {
    mocks.query.mockReturnValue({ isLoading: false, isError: false, data: voting(over) });
    render(<TeamInternalMatchDetailPageClient teamId="t1" matchId="m1" />);
  };

  it('경기 시작·응답 마감을 보여 주고, 팀장·매니저에게만 「수정」 버튼이 있다', () => {
    open();
    expect(screen.getByText('경기 시작')).toBeTruthy();
    expect(screen.getByText('응답 마감')).toBeTruthy();
    expect(screen.getByRole('button', { name: '수정' })).toBeTruthy();
  });

  it('일반 팀원에게는 수정 버튼이 없다', () => {
    open({ canManage: false });
    expect(screen.getByText('응답 마감')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '수정' })).toBeNull();
  });

  it('수정을 누르면 입력칸이 열리고, 바꾸기 전에는 저장이 꺼져 있으며, 바꾼 값만 보낸다', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: '수정' }));
    const save = screen.getByRole('button', { name: '저장' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect((screen.getByLabelText('경기 시작') as HTMLInputElement).value).toBe('2099-01-02T19:00');
    expect((screen.getByLabelText('참석 응답 마감') as HTMLInputElement).value).toBe('2099-01-01T13:00');
    expect(screen.getByText('저장하면 팀원에게 바뀐 내용이 알림으로 가요. 이미 낸 응답은 그대로 남아요.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('참석 응답 마감'), { target: { value: '2099-01-01T15:00' } });
    expect((screen.getByRole('button', { name: '저장' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(mocks.update).toHaveBeenCalledTimes(1);
    expect(mocks.update.mock.calls[0][0]).toEqual({ rsvpDeadlineAt: kstDatetimeLocalToIso('2099-01-01T15:00') });
  });

  it('마감이 시작보다 뒤면 서버로 보내지 않고 안내한다', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: '수정' }));
    fireEvent.change(screen.getByLabelText('참석 응답 마감'), { target: { value: '2099-01-02T20:00' } });
    fireEvent.click(screen.getByRole('button', { name: '저장' }));
    expect(screen.getByText('응답 마감은 경기 시작보다 앞이어야 해요.')).toBeTruthy();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('취소하면 바꾼 값을 버리고 글자 화면으로 돌아간다', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: '수정' }));
    fireEvent.change(screen.getByLabelText('참석 응답 마감'), { target: { value: '2099-01-01T15:00' } });
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(screen.queryByLabelText('참석 응답 마감')).toBeNull();
    expect(screen.getByRole('button', { name: '수정' })).toBeTruthy();
  });
});
