import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewsTab } from './reviews-tab';
import type { V1AdminTournamentReview } from '@/types/api';

const hideMutate = vi.fn();
const unhideMutate = vi.fn();
const listHolder = vi.hoisted(() => ({
  empty: false,
  items: null as V1AdminTournamentReview[] | null,
  total: null as number | null,
  lastParams: undefined as { page?: number; pageSize?: number; search?: string; visibility?: 'all' | 'visible' | 'hidden' } | undefined,
}));

const review: V1AdminTournamentReview = {
  id: 'review-1',
  authorId: 'user-1',
  authorNickname: '테스트유저',
  authorProfileImageUrl: null,
  teamName: '테스트팀',
  rating: 5,
  comment: '즐거운 경기였어요.',
  photoUrls: [],
  createdAt: '2026-07-18T00:00:00.000Z',
  hiddenAt: null,
  hiddenReason: null,
};

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminTournamentReviews: (_id: string, params?: { page?: number; pageSize?: number; search?: string; visibility?: 'all' | 'visible' | 'hidden' }) => {
    listHolder.lastParams = params;
    const rawItems = listHolder.items ?? [review];
    const filtered = rawItems.filter((item) => {
      if (params?.visibility === 'visible') return !item.hiddenAt;
      if (params?.visibility === 'hidden') return Boolean(item.hiddenAt);
      return true;
    });
    return {
      data: listHolder.empty
        ? { items: [], total: 0, page: params?.page ?? 1, pageSize: 10 }
        : { items: filtered, total: listHolder.total ?? filtered.length, page: params?.page ?? 1, pageSize: 10 },
      isPending: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
      isFetching: false,
    };
  },
  useV1HideReview: () => ({ mutate: hideMutate, isPending: false }),
  useV1UnhideReview: () => ({ mutate: unhideMutate, isPending: false }),
}));

describe('ReviewsTab permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listHolder.empty = false;
    listHolder.items = null;
    listHolder.total = null;
    listHolder.lastParams = undefined;
  });

  it('shows review data without mutation affordances when the admin has read-only access', () => {
    render(<ReviewsTab tournamentId="tournament-1" canWrite={false} showToast={vi.fn()} />);

    expect(screen.getByText(review.authorNickname)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('조회 전용 권한');
    expect(screen.queryByRole('button', { name: '숨기기' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '공개로 전환' })).not.toBeInTheDocument();
  });

  it('keeps hide affordance for mutation-capable admins', () => {
    render(<ReviewsTab tournamentId="tournament-1" canWrite showToast={vi.fn()} />);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '숨기기' })).toBeEnabled();
  });

  it('숨기면 어떻게 되는지만 말하고, 버튼이 하는 말과 빈 상태의 당연한 말은 되풀이하지 않는다', () => {
    listHolder.empty = true;
    const { container } = render(<ReviewsTab tournamentId="tournament-1" canWrite showToast={vi.fn()} />);

    expect(screen.getByText('숨긴 리뷰는 사용자에게 안 보여요.')).toBeInTheDocument();
    expect(screen.getByText('등록된 리뷰가 없어요')).toBeInTheDocument();
    expect(container.textContent).not.toContain('부적절한 리뷰를 숨기거나');
    expect(container.textContent).not.toContain('후기가 등록되면');
  });

  it('공개 상태 필터 칩으로 숨김 리뷰만 걸러 보고, 공개로 전환 시 확인 모달을 거친다', async () => {
    const hiddenReview: V1AdminTournamentReview = {
      ...review,
      id: 'review-2',
      authorNickname: '숨김유저',
      comment: '숨겨진 리뷰',
      hiddenAt: '2026-07-19T00:00:00.000Z',
    };
    listHolder.items = [review, hiddenReview];
    const user = userEvent.setup();
    render(<ReviewsTab tournamentId="tournament-1" canWrite showToast={vi.fn()} />);

    const group = screen.getByRole('group', { name: '리뷰 공개 상태 필터' });
    await user.click(within(group).getByRole('button', { name: '숨김' }));
    expect(screen.getByText('숨김유저')).toBeInTheDocument();
    expect(screen.queryByText('테스트유저')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '공개로 전환' }));
    expect(unhideMutate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: '공개로 전환' }));
    expect(unhideMutate).toHaveBeenCalledWith({ reviewId: 'review-2' }, expect.any(Object));
  });

  it('공개 상태 필터를 바꾸면 1페이지로 초기화하고 서버 쿼리에 visibility 파라미터를 전달한다', async () => {
    listHolder.items = [review];
    listHolder.total = 15;
    const user = userEvent.setup();
    render(<ReviewsTab tournamentId="tournament-1" canWrite showToast={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: '2페이지' }));
    expect(listHolder.lastParams?.page).toBe(2);
    expect(listHolder.lastParams?.visibility).toBeUndefined();

    const group = screen.getByRole('group', { name: '리뷰 공개 상태 필터' });
    await user.click(within(group).getByRole('button', { name: '숨김' }));

    expect(listHolder.lastParams?.page).toBe(1);
    expect(listHolder.lastParams?.visibility).toBe('hidden');
    expect(screen.getByText('조건에 맞는 리뷰가 없어요')).toBeInTheDocument();
  });
});
