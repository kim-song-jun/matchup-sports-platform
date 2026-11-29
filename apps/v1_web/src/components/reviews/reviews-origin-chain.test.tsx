/**
 * 후기 목록 → 작성 화면 → 완료·확인 이동. 이 화면들의 링크와 이동은 출처 꼬리 없는 주소만 쓴다 —
 * 뒤로가기 목적지(홈에서 들어왔으면 홈)는 추적기가 들어온 화면으로 기록한다.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import type { V1ReviewSourceResponse } from '@/types/api';
import { ReviewSourcePageClient } from './reviews-api-clients';
import { ReviewsPageView } from './reviews-page';
import type { ReviewsPageModel, ReviewsReceivedPageModel } from './reviews.types';

const routerReplace = vi.fn();
let pathname = '/my/reviews';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: routerReplace, back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function renderWithClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

const emptyReceived: ReviewsReceivedPageModel = { stats: [], userGroups: [], teamGroups: [] };

function renderList(tab: ReviewsPageModel['tab'] = 'pending') {
  const model: ReviewsPageModel = {
    tab,
    stats: [],
    cards: [
      {
        sourceType: 'match', sourceId: 'm1', title: '리뷰를 기다리는 경기', completedAt: '2026-10-01T10:00:00Z',
        targetType: 'user', targetCount: 2, reviewedCount: 0, remainingCount: 2, state: 'ready',
        href: '/my/reviews/match/m1', badgeLabel: '작성 전', kindLabel: '매치', meta: '', ctaLabel: '리뷰',
      } as ReviewsPageModel['cards'][number],
    ],
    emptyTitle: '',
    emptySub: '',
  };
  return renderWithClient(
    <ReviewsPageView
      errorMessage={null}
      hasManagedTeam={false}
      loading={false}
      model={model}
      onPeriodChange={vi.fn()}
      onRetry={vi.fn()}
      onTabChange={vi.fn()}
      onTeamPeriodChange={vi.fn()}
      period={null}
      receivedModel={emptyReceived}
      summary={{ bySport: [], availableMonths: [], highlight: null }}
      summaryLoading={false}
      teamPeriod={null}
      teamSummary={undefined}
      teamSummaryLoading={false}
    />,
  );
}

beforeEach(() => {
  pathname = '/my/reviews';
  routerReplace.mockClear();
  openColdTab('/my/reviews');
});

afterEach(() => {
  __resetNavigationHistoryForTests();
});

describe('후기 목록 — 링크는 어디서 들어왔든 꼬리 없는 주소다', () => {
  it.each([['새 탭', null], ['홈에서 들어옴', '/home']])('후기 카드와 탭 링크에 출처 꼬리가 붙지 않는다 (%s)', (_name, origin) => {
    if (origin) enterFrom(origin, '/my/reviews');
    renderList();

    expect(screen.getByRole('link', { name: /리뷰를 기다리는 경기/ })).toHaveAttribute('href', '/my/reviews/match/m1');
    const tabs = within(screen.getByRole('navigation', { name: '리뷰 탭' }));
    expect(tabs.getByRole('link', { name: '작성할 리뷰' })).toHaveAttribute('href', '/my/reviews?tab=pending');
    expect(tabs.getByRole('link', { name: '작성된 리뷰' })).toHaveAttribute('href', '/my/reviews?tab=written');
    expect(tabs.getByRole('link', { name: '받은 리뷰' })).toHaveAttribute('href', '/my/reviews?tab=received');
  });
});

describe('후기 작성 화면 — 제출 완료·확인 이동', () => {
  const reviewerTeam = { teamId: 'team-mine', name: '우리팀', role: 'member' as const };
  const source: V1ReviewSourceResponse = {
    source: { sourceType: 'team_match', sourceId: 'tm-1', title: '우리팀 vs 상대팀', completedAt: '2026-08-18T00:00:00.000Z' },
    reviewerTeam,
    targets: [
      {
        targetType: 'team', targetUserId: null, targetTeamId: 'opp', name: '상대팀', subtitle: '상대 팀',
        imageUrl: null, alreadySubmitted: false, review: null, locked: false, lockReason: null, reviewerTeam,
      },
    ],
  };
  let server: ReturnType<typeof setupServer>;

  beforeEach(() => {
    pathname = '/my/reviews/team_match/tm-1';
    enterFrom('/my/reviews', '/my/reviews/team_match/tm-1');
    vi.stubEnv('NEXT_PUBLIC_API_URL', 'http://localhost/api/v1');
    server = setupServer(
      http.get('*/api/v1/reviews/sources/:sourceType/:sourceId', () =>
        HttpResponse.json({ status: 'success', data: source, timestamp: '2026-08-18T00:00:00.000Z' }),
      ),
      http.post('*/api/v1/reviews', () =>
        HttpResponse.json({ status: 'success', data: { review: { reviewId: 'r1' }, alreadySubmitted: false }, timestamp: '2026-08-18T00:00:00.000Z' }),
      ),
      http.post('*/api/v1/logs/client-error', () => new HttpResponse(null, { status: 204 })),
    );
    server.listen({ onUnhandledRequest: 'error' });
  });

  afterEach(() => {
    server.close();
    vi.unstubAllEnvs();
  });

  it('리뷰를 보내면 꼬리 없는 완료 화면 주소로 바꾼다', async () => {
    const user = userEvent.setup();
    renderWithClient(<ReviewSourcePageClient complete={false} sourceId="tm-1" sourceType="team_match" />);

    const total = await screen.findByRole('radiogroup', { name: '상대팀 총점' });
    await user.click(within(total).getByRole('radio', { name: '4점' }));
    await user.click(within(total.closest('.tm-card') as HTMLElement).getByRole('button', { name: '매너가 좋아요' }));
    await user.click(screen.getByRole('button', { name: /리뷰 1건 보내기/ }));

    await waitFor(() => expect(routerReplace).toHaveBeenCalledTimes(1));
    expect(routerReplace).toHaveBeenCalledWith('/my/reviews/team_match/tm-1?complete=1');
  });

  it('완료 화면의 확인은 꼬리 없는 작성된 리뷰 탭 주소로 간다', async () => {
    const user = userEvent.setup();
    renderWithClient(<ReviewSourcePageClient complete sourceId="tm-1" sourceType="team_match" />);

    await user.click(await screen.findByRole('button', { name: '확인' }));

    expect(routerReplace).toHaveBeenCalledWith('/my/reviews?tab=written');
  });
});
