import { render, screen, waitFor } from '@testing-library/react';
import { HomePageView } from '@/components/home/home-page';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getHomeViewModel } from '@/components/home/home.view-model';
import { Providers } from '../providers';
import HomePage from './page';

// 날짜별 목록은 자기 테스트(home-match-feed)에서 본다 — 여기서는 홈의 나머지 블록만 확인한다.
vi.mock('@/components/home/home-match-feed', () => ({ HomeMatchFeed: () => null }));
const analytics = vi.hoisted(() => ({
  trackEvent: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/home',
  // 홈 배너(PendingReviewsCard)와 하위 컴포넌트들이 next/navigation 훅을 사용한다
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/analytics', () => ({
  trackEvent: analytics.trackEvent,
  getGaMeasurementId: () => undefined,
}));

describe('HomePage', () => {
  beforeEach(() => {
    analytics.trackEvent.mockClear();
  });

  it('tracks a home_view event on mount', async () => {
    render(
      <Providers>
        <HomePage />
      </Providers>,
    );

    await waitFor(() => expect(analytics.trackEvent).toHaveBeenCalledWith('home_view', {}));
  });

  it('renders a signed-out home shell without sample identity or content while API data is empty', () => {
    const fallback = getHomeViewModel();

    render(
      <Providers>
        <HomePage />
      </Providers>,
    );

    expect(screen.getAllByText('teameet').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Teameet 홈' })).toBeInTheDocument();
    expect(screen.getByLabelText('채팅')).toBeInTheDocument();
    // 답이 오기 전에는 「없어요」라고 단정하지 않는다.
    expect(screen.queryByText(/공지사항이 없어요/)).not.toBeInTheDocument();

    for (const notice of fallback.notices) {
      expect(screen.queryByText(notice.title)).not.toBeInTheDocument();
    }
  });

  it('anchors the unread badge to the floating chat button instead of the page corner', () => {
    const model = getHomeViewModel();

    render(
      <Providers>
        <HomePageView model={model} />
      </Providers>,
    );

    const chatButton = screen.getByLabelText('채팅');
    expect(chatButton).toBeInTheDocument();
    expect(chatButton.querySelector('.tm-floating-count')).toHaveTextContent(String(model.chatUnreadCount));
  });

  it('shows only notice titles in the home notice panel', () => {
    const model = {
      ...getHomeViewModel(),
      notices: [
        {
          id: 'notice-long-body',
          title: '홈 노출 공지 제목',
          summary: '홈에서는 이 긴 공지 본문이 그대로 보이면 안 됩니다.',
          trailing: '오늘',
        },
      ],
    };

    render(
      <Providers>
        <HomePageView model={model} />
      </Providers>,
    );

    expect(screen.getAllByText('홈 노출 공지 제목').length).toBeGreaterThan(0);
    expect(screen.queryByText('홈에서는 이 긴 공지 본문이 그대로 보이면 안 됩니다.')).not.toBeInTheDocument();
  });

  it('does not render a second push opt-in action on home', () => {
    render(
      <Providers>
        <HomePageView model={getHomeViewModel()} />
      </Providers>,
    );

    expect(screen.queryByRole('button', { name: '알림 받기' })).not.toBeInTheDocument();
  });
});
