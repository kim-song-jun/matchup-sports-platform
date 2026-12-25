import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '@/test/match-media';
import type { AdminListFilters } from '@/types/api';
import AdminInquiriesPage from './page';

const inquiriesMock = vi.fn<(filters?: AdminListFilters) => unknown>();
let searchParamsValue = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/admin/inquiries',
  useSearchParams: () => searchParamsValue,
}));
vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  useV1AdminMe: () => ({ data: undefined }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminInquiries: (filters?: AdminListFilters) => inquiriesMock(filters),
  useV1AdminGuestInquiryPurgeCandidates: () => ({ data: { retentionDays: 365, total: 0, items: [] }, isError: false }),
  useV1PurgeGuestInquiries: () => ({ mutate: vi.fn(), isPending: false }),
}));

let media: ReturnType<typeof installMatchMedia>;

function openAt(search: string) {
  searchParamsValue = new URLSearchParams(search);
  window.history.replaceState(null, '', `/admin/inquiries${search ? `?${search}` : ''}`);
}

beforeEach(() => {
  media = installMatchMedia(390);
  openAt('');
  inquiriesMock.mockReset();
  inquiriesMock.mockReturnValue({
    data: {
      items: [],
      pageInfo: { page: 1, limit: 20, totalPages: 1, total: 0 },
      summary: {
        total: 18,
        byStatus: { received: 15, reviewing: 0, answered: 1, closed: 2 },
        byCategory: { account: 0, match: 0, team: 0, tournament: 0, payment_refund: 0, report: 9, other: 9 },
        byReportReason: { spam: 4, harassment: 5, impersonation: 0, inappropriate: 0, other: 0 },
        reportReasonTotal: 9,
      },
    },
    isPending: false, isFetching: false, isError: false, error: null, refetch: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  media.restore();
});

const lastFilters = () => inquiriesMock.mock.lastCall?.[0];

describe('문의 목록 — 폰(768 미만)', () => {
  it('신고 누적 팀 랭킹 링크 하나·검색·상태 칩·「상세 필터」 만 보인다', () => {
    render(<AdminInquiriesPage />);
    expect(screen.getByRole('link', { name: '신고 누적 팀 랭킹' })).toBeInTheDocument();
    expect(screen.getByLabelText('문의 검색')).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '상태 필터' })).getByRole('button', { name: '접수 15' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '상세 필터' })).toBeInTheDocument();
    expect(screen.queryByLabelText('문의 분류 필터')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('신고 사유 필터')).not.toBeInTheDocument();
  });

  it('「상세 필터」 안에서 분류를 고르면 조회가 바뀌고, 신고일 때만 사유 줄이 생기며 숫자가 조건 수만큼 늘어난다', async () => {
    const user = userEvent.setup();
    render(<AdminInquiriesPage />);

    await user.click(screen.getByRole('button', { name: '상세 필터' }));
    const panel = screen.getByRole('region', { name: '문의 상세 필터' });
    expect(within(panel).queryByLabelText('신고 사유 필터')).not.toBeInTheDocument();

    await user.selectOptions(within(panel).getByLabelText('문의 분류 필터'), 'account');
    expect(lastFilters()).toMatchObject({ category: 'account' });
    expect(screen.getByRole('button', { name: '상세 필터 1' })).toBeInTheDocument();
    expect(within(panel).queryByLabelText('신고 사유 필터')).not.toBeInTheDocument();

    await user.selectOptions(within(panel).getByLabelText('문의 분류 필터'), 'report');
    await user.selectOptions(within(panel).getByLabelText('신고 사유 필터'), 'spam');
    expect(lastFilters()).toMatchObject({ category: 'report', reportReason: 'spam' });
    expect(window.location.search).toBe('?category=report&reportReason=spam');
    expect(screen.getByRole('button', { name: '상세 필터 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '분류: 신고 해제' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '신고 사유: 스팸·광고 해제' })).toBeInTheDocument();
  });

  it('분류 태그를 풀면 따라붙은 신고 사유도 함께 풀린다', async () => {
    openAt('category=report&reportReason=spam');
    const user = userEvent.setup();
    render(<AdminInquiriesPage />);
    expect(screen.getByRole('button', { name: '상세 필터 2' })).toHaveAttribute('aria-expanded', 'false');

    await user.click(screen.getByRole('button', { name: '분류: 신고 해제' }));
    expect(lastFilters()).not.toHaveProperty('category');
    expect(lastFilters()).not.toHaveProperty('reportReason');
    expect(window.location.search).toBe('');
    expect(screen.getByRole('button', { name: '상세 필터' })).toBeInTheDocument();
  });

  it('필터 초기화는 검색어·상태·분류·사유와 신고 누적 팀 보기까지 모두 푼다', async () => {
    openAt('q=환불&status=received&category=report&reportReason=spam&reportedTeamId=team-7');
    const user = userEvent.setup();
    render(<AdminInquiriesPage />);
    expect(screen.getByText(/이 팀의 신고만 보는 중이에요/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '필터 초기화' }));
    await waitFor(() => expect(lastFilters()).toEqual({ page: 1, limit: 20 }));
    expect(window.location.search).toBe('');
    expect(screen.queryByText(/이 팀의 신고만 보는 중이에요/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('문의 검색')).toHaveValue('');
  });
});

describe('문의 목록 — 768px 이상은 그대로', () => {
  it('분류 셀렉트가 칩 줄 옆에 펼쳐져 있고 「상세 필터」 는 없다', () => {
    media.setWidth(1280);
    render(<AdminInquiriesPage />);
    expect(screen.getByLabelText('문의 분류 필터')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /상세 필터/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '필터 초기화' })).not.toBeInTheDocument();
  });
});
