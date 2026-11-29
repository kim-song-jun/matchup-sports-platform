import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewsTab } from './reviews-tab';
import type { V1AdminTournamentReview } from '@/types/api';

const hideMutate = vi.fn();
const unhideMutate = vi.fn();
const listHolder = vi.hoisted(() => ({ empty: false }));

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

vi.mock('@/hooks/use-v1-api', () => ({
  useV1AdminTournamentReviews: () => ({
    data: listHolder.empty ? { items: [], total: 0, page: 1, pageSize: 10 } : { items: [review], total: 1, page: 1, pageSize: 10 },
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
    isFetching: false,
  }),
  useV1HideReview: () => ({ mutate: hideMutate, isPending: false }),
  useV1UnhideReview: () => ({ mutate: unhideMutate, isPending: false }),
}));

describe('ReviewsTab permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    listHolder.empty = false;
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
});
