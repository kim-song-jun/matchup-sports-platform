import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShellFrame } from '@/components/v1-ui/app-shell-frame';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import LeagueFixtureNotFound from './not-found';

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1NotificationUnreadSummary: vi.fn(() => ({ data: { unreadCount: 0 } })),
}));

const FIXTURE_PATH = '/league-matches/gone-league/fixtures/fixture-1';

vi.mock('next/navigation', () => ({
  usePathname: () => FIXTURE_PATH,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const topbarBack = () => within(screen.getByRole('banner')).getByRole('link', { name: '뒤로가기' });

beforeEach(() => openColdTab(FIXTURE_PATH));
afterEach(() => __resetNavigationHistoryForTests());

describe('리그 경기 404 화면의 돌아가기', () => {
  it('들어온 화면이 없으면 없는 리그의 상위 주소 대신 리그 목록으로 간다', () => {
    render(<AppShellFrame><LeagueFixtureNotFound /></AppShellFrame>);

    expect(screen.getByRole('heading', { name: '페이지를 찾을 수 없어요' })).toBeInTheDocument();
    expect(screen.getByText('주소가 바뀌었거나 삭제된 페이지예요.')).toBeInTheDocument();
    expect(topbarBack()).toHaveAttribute('href', '/tournaments?kind=league');
  });

  it('들어온 화면이 있으면 그 화면으로 간다', () => {
    enterFrom('/notifications', FIXTURE_PATH);
    render(<AppShellFrame><LeagueFixtureNotFound /></AppShellFrame>);

    expect(topbarBack()).toHaveAttribute('href', '/notifications');
  });

  // 대조군: 404 화면이 아닌 같은 주소는 route-chrome 이 정한 상위(리그 상세)로 간다 — 정상 리그의 경기 화면은 그대로다.
  it('[대조군] 경기가 있는 정상 화면은 여전히 리그 상세로 돌아간다', () => {
    render(<AppShellFrame><div>경기 화면</div></AppShellFrame>);

    expect(topbarBack()).toHaveAttribute('href', '/tournaments/gone-league');
  });
});
