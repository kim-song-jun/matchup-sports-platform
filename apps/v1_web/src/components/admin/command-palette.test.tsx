import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { __resetOverlayHistoryForTests } from '@/lib/overlay-history';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from './command-palette';

const flushNavigation = () => act(async () => {
  await Promise.resolve();
});

const pushMock = vi.fn();
const searchMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
}));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminGlobalSearch: (q: string) => searchMock(q),
}));

const result = {
  users: [
    { userId: 'u-1', label: '호스트민', sublabel: 'host@teameet.v1', status: 'active' },
  ],
  teams: [{ teamId: 't-1', label: '민FC', status: 'active' }],
  tournaments: [
    { tournamentId: 'tour-1', label: '민 풋살 대회', sublabel: '서울 풋살장', status: 'closed' },
  ],
  leagues: [{ leagueId: 'lg-1', label: '민 정규 리그', sublabel: '민 리그 체계', status: 'on_hold' }],
  matches: [{ matchId: 'm-1', label: '민 매치', sublabel: '서울 풋살장', status: 'open' }],
};

function typeAndDebounce(value: string) {
  fireEvent.change(screen.getByRole('combobox', { name: '회원·팀·대회·리그·매치 전역 검색' }), {
    target: { value },
  });
  act(() => {
    vi.advanceTimersByTime(300);
  });
}

describe('CommandPalette', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pushMock.mockClear();
    searchMock.mockReset();
    searchMock.mockImplementation((q: string) => ({
      data: q ? result : undefined,
      isFetching: false,
    }));
  });

  afterEach(() => {
    cleanup();
    // 언마운트한 팔레트의 닫기 back 이 다음 테스트의 이동 대기에 남지 않게.
    __resetOverlayHistoryForTests();
    __resetNavigationHistoryForTests();
    vi.useRealTimers();
  });

  it('shows grouped hits after the debounce and deep-links a user on click', async () => {
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} />);

    // debounce 전에는 빈 질의어로만 호출된다
    expect(searchMock).toHaveBeenCalledWith('');
    typeAndDebounce('민');
    expect(searchMock).toHaveBeenCalledWith('민');

    expect(screen.getByText('회원')).toBeInTheDocument();
    expect(screen.getByText('팀')).toBeInTheDocument();
    expect(screen.getByText('매치')).toBeInTheDocument();
    expect(screen.queryByText('— 목록으로 이동')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('option', { name: /호스트민/ }));
    // 이동은 닫기(오버레이 항목 걷기)가 끝난 뒤에 한다.
    await flushNavigation();
    expect(pushMock).toHaveBeenCalledWith('/admin/users/u-1');
    expect(onClose).toHaveBeenCalled();
  });

  it('shows tournaments with their own status words and deep-links to the tournament', async () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeAndDebounce('민');

    expect(screen.getByText('대회')).toBeInTheDocument();
    const option = screen.getByRole('option', { name: /민 풋살 대회/ });
    // 매치의 '마감'이 아니라 대회 목록과 같은 말을 쓴다.
    expect(option).toHaveTextContent('접수 마감');

    fireEvent.click(option);
    await flushNavigation();
    expect(pushMock).toHaveBeenCalledWith('/admin/tournaments/tour-1');
  });

  it('lists regular leagues in their own group and deep-links to league admin', async () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeAndDebounce('민');

    expect(screen.getByText('리그')).toBeInTheDocument();
    const option = screen.getByRole('option', { name: /민 정규 리그/ });
    expect(option).toHaveTextContent('민 리그 체계');
    // 리그 관리 표와 같은 말을 쓴다(보류).
    expect(option).toHaveTextContent('보류');

    fireEvent.click(option);
    await flushNavigation();
    expect(pushMock).toHaveBeenCalledWith('/admin/league-matches/lg-1');
  });

  it('navigates with arrow keys and Enter, clamping at both ends', async () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeAndDebounce('민');

    const input = screen.getByRole('combobox', { name: '회원·팀·대회·리그·매치 전역 검색' });
    // 위로는 0에서 멈춘다
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await flushNavigation();
    // 두 번째 항목(팀 민FC)으로 이동
    expect(pushMock).toHaveBeenCalledWith('/admin/teams/t-1');

    // 아래로는 마지막 항목에서 멈춘다 (5개 항목에 ArrowDown 6회)
    pushMock.mockClear();
    for (let i = 0; i < 6; i += 1) fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    await flushNavigation();
    expect(pushMock).toHaveBeenCalledWith('/admin/matches/m-1');
  });

  it('does not hijack arrow keys when there are no results', () => {
    searchMock.mockImplementation((q: string) => ({
      data: q ? { users: [], teams: [], tournaments: [], leagues: [], matches: [] } : undefined,
      isFetching: false,
    }));
    render(<CommandPalette open onClose={vi.fn()} />);
    typeAndDebounce('없는검색어');

    const input = screen.getByRole('combobox', { name: '회원·팀·대회·리그·매치 전역 검색' });
    const arrowNotPrevented = fireEvent.keyDown(input, { key: 'ArrowDown' });
    // preventDefault가 호출되지 않아야 한다 (fireEvent는 defaultPrevented면 false 반환)
    expect(arrowNotPrevented).toBe(true);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('closes on Escape and renders nothing while closed', () => {
    const onClose = vi.fn();
    const { rerender } = render(<CommandPalette open onClose={onClose} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();

    rerender(<CommandPalette open={false} onClose={onClose} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('matches menuItems immediately without waiting for search debounce and renders extended domains', async () => {
    searchMock.mockImplementation((q: string) => ({
      data: q
        ? {
            users: [],
            teams: [],
            tournaments: [],
            leagues: [],
            matches: [],
            teamMatches: [{ teamMatchId: 'tm-9', label: '강서 팀매치', sublabel: '강서 구장', status: 'recruiting' }],
            venues: [{ venueId: 'v-9', label: '케이풋살파크', sublabel: '수원시', status: 'published' }],
            rentalBookings: [{ bookingId: 'b-9', bookingNo: 'TM-1015', label: 'TM-1015', sublabel: '케이풋살파크 · C코트', status: 'requested' }],
            inquiries: [{ inquiryId: 'inq-9', label: '대관 환불 문의', sublabel: 'payment_refund', status: 'received' }],
          }
        : undefined,
      isFetching: false,
    }));

    render(
      <CommandPalette
        open
        onClose={vi.fn()}
        menuItems={[
          { label: '대관 예약', href: '/admin/venues/bookings', category: '신청·예약' },
          { label: '문의', href: '/admin/inquiries', category: '민원·관제·설정' },
        ]}
      />,
    );

    // 디바운스 전에도 메뉴 바로가기가 즉시 표시된다.
    fireEvent.change(screen.getByRole('combobox', { name: '회원·팀·대회·리그·매치 전역 검색' }), {
      target: { value: '대관' },
    });
    expect(screen.getByRole('option', { name: /대관 예약/ })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('option', { name: /강서 팀매치/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /케이풋살파크.*수원시/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /TM-1015/ })).toBeInTheDocument();
    const inquiryOption = screen.getByRole('option', { name: /대관 환불 문의/ });
    expect(inquiryOption).toBeInTheDocument();
    expect(inquiryOption).toHaveTextContent('결제/환불');
    expect(inquiryOption).not.toHaveTextContent('payment_refund');
  });
});
