import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '@/test/match-media';
import AdminTournamentsPage from './page';

const listMock = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: { capabilities: ['status:write'] } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1MockSeedAvailability: () => ({ data: { enabled: false } }),
  useV1CreateMockTournament: () => ({ mutate: vi.fn(), isPending: false }),
  useV1UpdateTournamentVisibility: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useV1AdminTournaments: (params: unknown) => listMock(params),
}));

let media: ReturnType<typeof installMatchMedia>;

beforeEach(() => {
  media = installMatchMedia(390);
  window.history.replaceState(null, '', '/admin/tournaments');
  listMock.mockReturnValue({
    data: {
      items: [],
      pageInfo: { page: 1, limit: 20, totalPages: 5, total: 100 },
      summary: { total: 100, byStatus: { open: 7 } },
    },
    isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  media.restore();
});

const lastParams = () => listMock.mock.lastCall?.[0] as Record<string, unknown>;

describe('대회 목록 — 폰(768 미만)', () => {
  it('만들기 버튼 하나·검색·상태 칩·「상세 필터」 만 보인다', () => {
    render(<AdminTournamentsPage />);
    expect(screen.getByRole('link', { name: '새 대회 만들기' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '정규 리그 만들기' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('대회명 검색')).toBeInTheDocument();
    const chips = screen.getByRole('group', { name: '상태 필터' });
    expect(within(chips).getByRole('button', { name: '접수 중 7' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '상세 필터' })).toBeInTheDocument();
    expect(screen.queryByLabelText('공개 여부')).not.toBeInTheDocument();
  });

  it('「상세 필터」 안에서 공개 여부를 고르면 조회 파라미터·URL 이 바뀌고 페이지는 1 로 돌아가며 숫자가 붙는다', async () => {
    window.history.replaceState(null, '', '/admin/tournaments?page=3');
    const user = userEvent.setup();
    render(<AdminTournamentsPage />);
    expect(lastParams()).toMatchObject({ page: 3 });
    expect(lastParams()).not.toHaveProperty('visibility');

    await user.click(screen.getByRole('button', { name: '상세 필터' }));
    await user.selectOptions(within(screen.getByRole('region', { name: '대회 상세 필터' })).getByLabelText('공개 여부'), 'hidden');

    expect(lastParams()).toMatchObject({ visibility: 'hidden', page: 1 });
    expect(window.location.search).toBe('?visibility=hidden');
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '공개 여부: 숨김 해제' })).toBeInTheDocument();
  });

  it('주소의 공개 여부가 닫힌 채로도 버튼 숫자·태그로 보이고, 태그를 누르면 그 조건만 풀린다', async () => {
    window.history.replaceState(null, '', '/admin/tournaments?status=open&visibility=public');
    const user = userEvent.setup();
    render(<AdminTournamentsPage />);
    expect(lastParams()).toMatchObject({ status: 'open', visibility: 'public' });
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toHaveAttribute('aria-expanded', 'false');

    await user.click(screen.getByRole('button', { name: '공개 여부: 공개 해제' }));
    expect(lastParams()).not.toHaveProperty('visibility');
    expect(lastParams()).toMatchObject({ status: 'open' });
    expect(window.location.search).toBe('?status=open');
  });

  it('필터 초기화는 검색어·상태·공개 여부를 모두 비우고 조건이 없으면 보이지 않는다', async () => {
    window.history.replaceState(null, '', '/admin/tournaments?q=가을&status=open&visibility=hidden&page=2');
    const user = userEvent.setup();
    render(<AdminTournamentsPage />);

    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    // 검색어만 API 쪽에서 0.3초 늦게 비워진다(기존 debounce).
    await waitFor(() => expect(lastParams()).toEqual({ page: 1, limit: 20 }));
    expect(window.location.search).toBe('');
    expect(screen.getByLabelText('대회명 검색')).toHaveValue('');
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '상세 필터' })).toBeInTheDocument();
  });
});

describe('대회 목록 — 768px 이상은 그대로', () => {
  it('정규 리그 만들기와 칩 줄 옆 공개 여부가 펼쳐져 있고 「상세 필터」 는 없다', () => {
    media.setWidth(1280);
    render(<AdminTournamentsPage />);
    expect(screen.getByRole('link', { name: '새 대회 만들기' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '정규 리그 만들기' })).toBeInTheDocument();
    expect(screen.getByLabelText('공개 여부')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /상세 필터/ })).not.toBeInTheDocument();
  });
});
