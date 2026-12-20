import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyMatchesPageClient } from './my-matches-client';
const mock = vi.hoisted(() => ({
  personalQuery: vi.fn(),
  teamQuery: vi.fn(),
  personalFetchNextPage: vi.fn(),
  teamFetchNextPage: vi.fn(),
  search: '',
}));
vi.mock('@/hooks/use-v1-api', () => ({
  useV1MyMatchesInfinite: mock.personalQuery,
  useV1MyTeamMatchesInfinite: mock.teamQuery,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/my/matches/joined',
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mock.search),
}));

function emptyQuery() {
  return {
    data: { pages: [{ items: [] }] },
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    isLoading: false,
    isError: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
  };
}

describe('내 개인·팀 매치 이력', () => {
  beforeEach(() => {
    mock.search = '';
    mock.personalFetchNextPage.mockReset();
    mock.teamFetchNextPage.mockReset();
    mock.personalQuery.mockReturnValue(emptyQuery());
    mock.teamQuery.mockReturnValue(emptyQuery());
  });

  it('취소된 팀매치는 이전 캐시에 있어도 내 목록에 노출하지 않는다', () => {
    mock.teamQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [{
      teamMatchId: 'cancelled-tm', title: '취소된 팀매치', sportName: '풋살', startsAt: '2026-10-18T01:00:00Z',
      status: 'cancelled', displayState: 'cancelled', relation: 'created_by_me', detailRoute: '/team-matches/cancelled-tm',
    }] }] } });
    render(<MyMatchesPageClient mode="created" />);
    expect(screen.queryByText('취소된 팀매치')).not.toBeInTheDocument();
  });

  it('더 보기로 다음 페이지를 요청하고 추가 기록을 상세 링크로 보여준다', () => {
    const item = { id: 'm1', title: '첫 매치', startsAt: '2026-09-18T01:00:00Z', status: 'completed', viewerState: 'participant' };
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [item] }] }, hasNextPage: true, fetchNextPage: mock.personalFetchNextPage });
    const { rerender } = render(<MyMatchesPageClient mode="joined" />);
    fireEvent.click(screen.getByRole('button', { name: '더 보기' }));
    expect(mock.personalFetchNextPage).toHaveBeenCalledOnce();
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [item] }, { items: [{ ...item, id: 'm51', title: '51번째 매치' }] }] }, hasNextPage: false });
    rerender(<MyMatchesPageClient mode="joined" />);
    expect(screen.getByText('51번째 매치')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '상세' }).at(-1)).toHaveAttribute('href', '/matches/m51');
    expect(screen.queryByRole('button', { name: '더 보기' })).not.toBeInTheDocument();
  });

  it('만든 매치의 참가 관리 링크는 쿼리 없는 관리 경로로 간다', () => {
    const item = { id: 'm1', title: '만든 매치', startsAt: '2026-09-18T01:00:00Z', status: 'recruiting', viewerState: 'host' };
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [item] }] } });
    render(<MyMatchesPageClient mode="created" />);
    expect(screen.getByRole('link', { name: '상세' })).toHaveAttribute('href', '/matches/m1');
    expect(screen.getByRole('link', { name: '참가 관리' })).toHaveAttribute('href', '/matches/m1/applications');
  });

  it.each([
    ['created', '', '개인 매치 만들기', '/matches/new/sport'],
    ['created', 'type=personal', '개인 매치 만들기', '/matches/new/sport'],
    ['created', 'type=team', '팀 매치 만들기', '/team-matches/new/team'],
    ['joined', '', '매치 둘러보기', '/matches'],
  ] as const)('빈 목록의 CTA는 꼬리 없는 주소로 간다 (%s %s)', (mode, search, label, href) => {
    mock.search = search;
    render(<MyMatchesPageClient mode={mode} />);
    expect(screen.getByRole('link', { name: label })).toHaveAttribute('href', href);
  });

  it('시작 후 개인매치는 모집 중이 아니라 진행중·종료 확인 상태로 보인다', () => {
    const items = [
      { id: 'm1', title: '모집 매치', startsAt: '2026-10-02T11:00:00Z', status: 'recruiting', displayState: 'recruiting', viewerState: 'host' },
      { id: 'm2', title: '진행 매치', startsAt: '2026-09-29T07:15:00Z', status: 'recruiting', displayState: 'in_progress', viewerState: 'host' },
      // 목록 응답 모양 그대로 — canComplete 는 상세에만 있다.
      { id: 'm3', title: '끝난 매치', startsAt: '2026-09-02T11:00:00Z', status: 'expired', displayState: 'completion_pending', viewerState: 'host' },
    ];
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items }] } });
    render(<MyMatchesPageClient mode="created" />);
    const badge = (title: string) => screen.getByText(title).closest('.tm-my-card-head')?.querySelector('.tm-my-card-status')?.textContent;
    expect(badge('모집 매치')).toBe('모집 중');
    expect(badge('진행 매치')).toBe('진행중');
    expect(badge('끝난 매치')).toBe('종료 확인 필요');
    expect(screen.getByRole('link', { name: '참여 확인' })).toHaveAttribute('href', '/matches/m3/applications?tab=approved');
  });

  it('참가자에게 종료 확인 대기 매치는 호스트 확인 중으로 보인다', () => {
    const item = { id: 'm4', title: '참가한 매치', startsAt: '2026-09-02T11:00:00Z', status: 'expired', displayState: 'completion_pending', viewerState: 'participant' };
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [item] }] } });
    render(<MyMatchesPageClient mode="joined" />);
    expect(screen.getByText('종료 확인 중')).toBeInTheDocument();
    expect(screen.getByText('호스트가 참여 여부를 확인하고 있어요.')).toBeInTheDocument();
  });

  it('참여 이력은 호스트가 승인을 취소한 매치까지 요청하고, 그 매치를 "승인 취소"로 보여 준다', () => {
    const item = { id: 'm6', title: '승인이 취소된 매치', startsAt: '2099-09-29T07:15:00Z', status: 'recruiting', displayState: 'recruiting', viewerState: 'cancelled_by_host' };
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [item] }] } });
    render(<MyMatchesPageClient mode="joined" />);

    expect(mock.personalQuery).toHaveBeenCalledWith('joined', expect.objectContaining({ includeRemoved: true }));
    const head = screen.getByText('승인이 취소된 매치').closest('.tm-my-card-head');
    expect(head?.querySelector('.tm-my-card-status')?.textContent).toBe('승인 취소');
    expect(screen.getByText('호스트가 참가 승인을 취소했어요. 이 경기에는 참가하지 않아요.')).toBeInTheDocument();
    expect(screen.queryByText('참가가 확정됐어요. 장소와 시간을 확인해 보세요.')).toBeNull();
  });

  it('매치가 끝난 뒤에도 승인이 취소된 신청자에게는 리뷰 링크를 주지 않는다', () => {
    const base = { startsAt: '2026-09-18T01:00:00Z', status: 'completed', displayState: 'completed' };
    const items = [
      { ...base, id: 'm-joined', title: '참여 완료 매치', viewerState: 'participant' },
      { ...base, id: 'm-removed', title: '승인이 취소된 매치', viewerState: 'cancelled_by_host' },
    ];
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items }] } });
    render(<MyMatchesPageClient mode="joined" />);

    const cardOf = (title: string) => screen.getByText(title).closest('.tm-my-card-head')!.parentElement!;
    // 대조군: 실제 참가자는 리뷰 링크가 있다.
    expect(within(cardOf('참여 완료 매치')).getByRole('link', { name: '리뷰' })).toHaveAttribute('href', '/my/reviews/match/m-joined');
    const removed = within(cardOf('승인이 취소된 매치'));
    expect(removed.queryByRole('link', { name: '리뷰' })).toBeNull();
    expect(removed.getByRole('button', { name: '리뷰 불가' })).toBeDisabled();
    expect(removed.getByText('승인 취소')).toBeInTheDocument();
    expect(removed.getByText('호스트가 참가 승인을 취소했어요. 이 경기에는 참가하지 않아요.')).toBeInTheDocument();
  });

  it('보류 중인 매치에서도 승인이 취소된 신청자는 종료 항목으로 보이고 진행 항목 뒤에 놓인다', () => {
    const items = [
      { id: 'm-removed', title: '보류된 승인 취소 매치', startsAt: '2099-09-01T01:00:00Z', status: 'recruiting', displayState: 'on_hold', viewerState: 'cancelled_by_host' },
      { id: 'm-active', title: '진행 중인 참가 매치', startsAt: '2099-10-01T01:00:00Z', status: 'recruiting', displayState: 'recruiting', viewerState: 'approved' },
    ];
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items }] } });
    render(<MyMatchesPageClient mode="joined" />);

    const head = screen.getByText('보류된 승인 취소 매치').closest('.tm-my-card-head')!;
    const badge = head.querySelector('.tm-my-card-status')!;
    expect(badge.textContent).toBe('승인 취소');
    expect(badge).toHaveClass('tm-badge-grey');
    const titles = Array.from(document.querySelectorAll('.tm-my-card-title')).map((node) => node.textContent);
    expect(titles).toEqual(['진행 중인 참가 매치', '보류된 승인 취소 매치']);
  });

  it('승인되지 않은 신청자에게는 시작 후에도 승인 대기로 보인다', () => {
    const item = { id: 'm5', title: '신청만 한 매치', startsAt: '2026-09-29T07:15:00Z', status: 'expired', displayState: 'in_progress', viewerState: 'requested' };
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [item] }] } });
    render(<MyMatchesPageClient mode="joined" />);
    expect(screen.getByText('신청만 한 매치').closest('.tm-my-card-head')?.querySelector('.tm-my-card-status')?.textContent).toBe('승인 대기');
    expect(screen.queryByText('경기가 진행 중이에요.')).toBeNull();
  });

  describe('팀 경기 카드 설명 줄', () => {
    const teamItem = (overrides: Record<string, unknown>) => ({
      teamMatchId: 'tm-note',
      title: '설명 줄 확인 경기',
      sportName: '풋살',
      startsAt: '2026-10-01T10:00:00Z',
      teamId: 'team-a',
      teamName: '성수 FC',
      detailRoute: '/team-matches/tm-note',
      manageRoute: null,
      ...overrides,
    });
    const renderTeamItem = (overrides: Record<string, unknown>) => {
      mock.teamQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [teamItem(overrides)] }] } });
      return render(<MyMatchesPageClient mode="joined" />);
    };

    it('상대 팀이 확정된 카드는 상태 칩만 말하고 설명 줄을 두지 않는다', () => {
      const { container } = renderTeamItem({ status: 'matched', displayState: 'matched', relation: 'approved' });

      expect(container.querySelector('.tm-my-card-status')?.textContent).toBe('상대팀 확정');
      expect(container.querySelector('.tm-my-card-note')).toBeNull();
    });

    it('끝난 카드는 상태 칩만 말하고 설명 줄을 두지 않는다', () => {
      const { container } = renderTeamItem({ status: 'completed', displayState: 'completed', relation: 'approved' });

      expect(container.querySelector('.tm-my-card-status')?.textContent).toBe('경기 완료');
      expect(container.querySelector('.tm-my-card-note')).toBeNull();
    });

    it('칩이 말하지 못하는 사정이 있는 카드는 설명 줄을 그대로 둔다', () => {
      const { container } = renderTeamItem({ status: 'recruiting', displayState: 'recruiting', relation: 'requested' });

      expect(container.querySelector('.tm-my-card-note')?.textContent).toBe('우리 팀의 참가 신청을 호스트 팀이 검토하고 있어요.');
    });
  });

  it('참여 완료한 개인 매치는 후기를 남길 수 있다는 한 줄만 말한다', () => {
    const item = { id: 'm-review', title: '후기 남길 매치', startsAt: '2026-09-18T01:00:00Z', status: 'completed', viewerState: 'participant' };
    mock.personalQuery.mockReturnValue({ ...emptyQuery(), data: { pages: [{ items: [item] }] } });
    const { container } = render(<MyMatchesPageClient mode="joined" />);

    expect(container.querySelector('.tm-my-card-note')?.textContent).toBe('후기를 남길 수 있어요.');
    expect(screen.queryByText(/참여한 경기로 기록됐어요/)).not.toBeInTheDocument();
  });

  it('전체 필터에서 개인매치와 우리 팀이 신청한 팀매치를 함께 보여준다', () => {
    mock.personalQuery.mockReturnValue({
      ...emptyQuery(),
      data: { pages: [{ items: [{ id: 'same-id', title: '개인 풋살', startsAt: '2026-10-02T10:00:00Z', status: 'approved', viewerState: 'approved' }] }] },
    });
    mock.teamQuery.mockReturnValue({
      ...emptyQuery(),
      data: { pages: [{ items: [{
        teamMatchId: 'same-id',
        title: '팀 대항전',
        sportName: '풋살',
        startsAt: '2026-10-01T10:00:00Z',
        status: 'matched',
        displayState: 'matched',
        relation: 'approved',
        teamId: 'team-a',
        teamName: '성수 FC',
        detailRoute: '/team-matches/same-id',
        manageRoute: null,
      }] }] },
    });

    render(<MyMatchesPageClient mode="joined" />);

    expect(screen.getByText('개인 풋살')).toBeInTheDocument();
    expect(screen.getByText('팀 대항전')).toBeInTheDocument();
    expect(screen.getByText('성수 FC · 우리 팀 확정')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '팀 매치' })).toHaveAttribute('href', '/my/matches/joined?type=team');
    expect(screen.getAllByRole('link', { name: '상세' }).map((link) => link.getAttribute('href'))).toContain(
      '/team-matches/same-id',
    );
  });

  it('팀 매치 필터는 개인 API를 비활성화하고 생성한 팀매치 관리 경로를 사용한다', () => {
    mock.search = 'type=team';
    mock.teamQuery.mockReturnValue({
      ...emptyQuery(),
      data: { pages: [{ items: [{
        teamMatchId: 'tm-1',
        title: '내가 만든 팀매치',
        sportName: '축구',
        startsAt: '2026-10-03T10:00:00Z',
        status: 'recruiting',
        relation: 'created_by_me',
        teamId: 'team-a',
        teamName: '성수 FC',
        detailRoute: '/team-matches/tm-1',
        manageRoute: '/team-matches/tm-1',
      }] }] },
    });

    render(<MyMatchesPageClient mode="created" />);

    expect(mock.personalQuery).toHaveBeenCalledWith('created', expect.objectContaining({ enabled: false }));
    expect(mock.teamQuery).toHaveBeenCalledWith('created', { enabled: true });
    expect(screen.getByRole('link', { name: '팀매치 관리' })).toHaveAttribute('href', '/team-matches/tm-1');
    expect(screen.getByRole('link', { name: '상세' })).toHaveAttribute(
      'href',
      '/team-matches/tm-1',
    );
  });

  it('팀매치 조회만 실패하면 개인 목록을 유지하고 부분 실패를 알린다', () => {
    mock.personalQuery.mockReturnValue({
      ...emptyQuery(),
      data: { pages: [{ items: [{ id: 'm1', title: '개인 매치', startsAt: '2026-10-02T10:00:00Z', status: 'recruiting', viewerState: 'none' }] }] },
    });
    mock.teamQuery.mockReturnValue({ ...emptyQuery(), data: undefined, isError: true });

    render(<MyMatchesPageClient mode="joined" />);

    expect(screen.getByText('개인 매치', { selector: '.tm-text-body-lg' })).toBeInTheDocument();
    expect(screen.getByText(/팀 매치 목록을 불러오지 못했어요/)).toBeInTheDocument();
  });
});
