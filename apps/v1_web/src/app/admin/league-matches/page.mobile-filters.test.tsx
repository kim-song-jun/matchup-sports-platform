import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '@/test/match-media';
import AdminLeagueHubPage from './page';

const leagueListMock = vi.fn();

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: ['status:write'] } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-leagues', () => ({
  useV1AdminLeagueMatchList: (...args: unknown[]) => leagueListMock(...args),
  useV1UpdateLeagueVisibility: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1AdminLeagueSeriesList: () => ({ data: { items: [] }, isPending: false, isError: false, refetch: vi.fn() }),
}));

let searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/league-matches',
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => searchParams,
}));

let media: ReturnType<typeof installMatchMedia>;

function openAt(search: string) {
  searchParams = new URLSearchParams(search);
  window.history.replaceState(null, '', `/admin/league-matches${search ? `?${search}` : ''}`);
}

beforeEach(() => {
  media = installMatchMedia(390);
  openAt('');
  leagueListMock.mockReturnValue({
    data: {
      items: [],
      summary: { total: 6, byStatus: { draft: 1, open: 2, closed: 0, in_progress: 2, completed: 1, on_hold: 0 } },
    },
    isPending: false, isError: false, refetch: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  media.restore();
});

describe('리그 목록 — 폰(768 미만)', () => {
  it('만들기 버튼 하나·검색·상태 칩·「상세 필터」 만 보인다', () => {
    render(<AdminLeagueHubPage />);
    expect(screen.getByRole('link', { name: '리그 만들기' })).toBeInTheDocument();
    expect(screen.getByLabelText('리그·체계 이름 검색')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '상태 필터' })).getByRole('button', { name: '접수 중 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '상세 필터' })).toBeInTheDocument();
    expect(screen.queryByLabelText('공개 여부')).not.toBeInTheDocument();
  });

  it('「상세 필터」 안에서 공개 여부를 고르면 목록 조회와 주소가 바뀌고 버튼에 숫자가 붙는다', async () => {
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);

    await user.click(screen.getByRole('button', { name: '상세 필터' }));
    await user.selectOptions(within(screen.getByRole('region', { name: '리그 상세 필터' })).getByLabelText('공개 여부'), 'hidden');

    expect(leagueListMock).toHaveBeenLastCalledWith({ visibility: 'hidden' });
    expect(window.location.search).toBe('?visibility=hidden');
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '공개 여부: 숨김 해제' }));
    expect(leagueListMock).toHaveBeenLastCalledWith({});
    expect(window.location.search).toBe('');
  });

  it('필터 초기화는 검색어·상태·공개 여부를 모두 비운다', async () => {
    openAt('q=서울&status=open&visibility=public');
    const user = userEvent.setup();
    render(<AdminLeagueHubPage />);
    expect(leagueListMock).toHaveBeenLastCalledWith({ visibility: 'public', q: '서울', status: 'open' });
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    await waitFor(() => expect(leagueListMock).toHaveBeenLastCalledWith({}));
    expect(window.location.search).toBe('');
    expect(screen.getByLabelText('리그·체계 이름 검색')).toHaveValue('');
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();
  });
});

describe('리그 목록 — 768px 이상은 그대로', () => {
  it('공개 여부가 칩 줄 옆에 펼쳐져 있고 「상세 필터」 는 없다', () => {
    media.setWidth(1280);
    render(<AdminLeagueHubPage />);
    expect(screen.getByLabelText('공개 여부')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /상세 필터/ })).not.toBeInTheDocument();
  });
});
