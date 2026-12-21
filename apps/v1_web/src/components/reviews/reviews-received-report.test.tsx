/**
 * 받은 후기 한 줄의 ⋯ 신고 메뉴. 후기는 별점·태그뿐이라 신고 대상은 그 후기를 남긴 쪽(화면에 이름이 나오는 쪽)이다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMatchMedia } from '@/test/match-media';
import type { V1ReceivedReviewDetail } from '@/types/api';
import { ReviewsPageView } from './reviews-page';
import type { ReviewsPageModel, ReviewsReceivedPageModel } from './reviews.types';

vi.mock('next/navigation', () => ({
  usePathname: () => '/my/reviews',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const authMe = vi.hoisted(() => ({ value: { data: { user: { id: 'me' } } } as { data?: { user: { id: string } } } }));
vi.mock('@/hooks/use-v1-app-shell', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-v1-app-shell')>()),
  useV1AuthMe: () => authMe.value,
}));

function review(overrides: Partial<V1ReceivedReviewDetail>): V1ReceivedReviewDetail {
  return {
    reviewId: 'r-1',
    sourceType: 'match',
    sourceId: 'm-1',
    targetType: 'user',
    targetUser: { userId: 'me', name: '나', imageUrl: null },
    targetTeam: null,
    reviewerUser: { userId: 'u-9', name: '민수', imageUrl: null },
    reviewerTeam: null,
    rating: 5,
    tags: [],
    status: 'submitted',
    submittedAt: '2026-12-01T00:00:00.000Z',
    anonymous: false,
    source: null,
    ...overrides,
  };
}

function receivedWith(reviews: V1ReceivedReviewDetail[]): ReviewsReceivedPageModel {
  return {
    stats: [],
    teamGroups: [],
    userGroups: [{ sourceType: 'match', sourceId: 'm-1', title: '일요 풋살', meta: '12월 1일', average: '5.0', reviews }],
  };
}

function renderReceived(reviews: V1ReceivedReviewDetail[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return rtlRender(
    <QueryClientProvider client={queryClient}>
      <ReviewsPageView
        errorMessage={null}
        hasManagedTeam={false}
        loading={false}
        model={{ cards: [], emptyTitle: '', emptySub: '', tab: 'received' } as unknown as ReviewsPageModel}
        onPeriodChange={vi.fn()}
        onRetry={vi.fn()}
        onTabChange={vi.fn()}
        onTeamPeriodChange={vi.fn()}
        period={null}
        receivedModel={receivedWith(reviews)}
        summary={{ bySport: [], availableMonths: [], highlight: null }}
        summaryLoading={false}
        teamPeriod={null}
        teamSummary={undefined}
        teamSummaryLoading={false}
      />
    </QueryClientProvider>,
  );
}

let media: ReturnType<typeof installMatchMedia>;
beforeEach(() => {
  media = installMatchMedia(390);
  authMe.value = { data: { user: { id: 'me' } } };
});
afterEach(() => media.restore());

const reportHref = (menuName: string) => {
  fireEvent.click(screen.getByRole('button', { name: menuName }));
  return within(screen.getByRole('menu', { name: menuName })).getByRole('menuitem', { name: '이 후기 신고하기' }).getAttribute('href');
};

describe('받은 후기 신고', () => {
  it('작성자가 사용자면 그 사용자를 후기에서 신고하는 양식으로 간다', () => {
    renderReceived([review({})]);

    expect(reportHref('민수 후기 더보기')).toBe('/my/inquiries/new?category=report&relatedType=user&relatedId=u-9&from=review&reviewId=r-1');
  });

  it('팀 이름으로 보이는 후기는 보낸 팀을 신고한다', () => {
    renderReceived([review({ reviewerTeam: { teamId: 't-4', name: '성수 FC' } })]);

    expect(screen.getByText('성수 FC')).toBeInTheDocument();
    expect(reportHref('성수 FC 후기 더보기')).toBe('/my/inquiries/new?category=report&relatedType=team&relatedId=t-4&from=review&reviewId=r-1');
  });

  it('작성자를 알 수 없으면 신고할 대상이 없어 메뉴를 그리지 않는다', () => {
    renderReceived([review({ reviewerUser: { userId: null, name: '탈퇴한 사용자', imageUrl: null } })]);

    expect(screen.queryByRole('button', { name: /후기 더보기$/ })).not.toBeInTheDocument();
  });

  it('후기마다 자기 작성자를 가리키고, 메뉴 이름도 작성자별로 달라 스크린리더가 구분한다', () => {
    renderReceived([
      review({ reviewId: 'r-1', reviewerUser: { userId: 'u-1', name: '가영', imageUrl: null } }),
      review({ reviewId: 'r-2', reviewerUser: { userId: 'u-2', name: '나래', imageUrl: null } }),
    ]);

    expect(screen.getAllByRole('button', { name: /후기 더보기$/ }).map((button) => button.getAttribute('aria-label'))).toEqual(['가영 후기 더보기', '나래 후기 더보기']);
    fireEvent.click(screen.getByRole('button', { name: '나래 후기 더보기' }));
    expect(screen.getByRole('menu', { name: '나래 후기 더보기' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '이 후기 신고하기' })).toHaveAttribute('href', expect.stringContaining('relatedId=u-2&from=review&reviewId=r-2'));
  });
});
