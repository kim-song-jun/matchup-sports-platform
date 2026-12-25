import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShellFrame } from '@/components/v1-ui/app-shell-frame';
import { __resetNavigationHistoryForTests } from '@/lib/navigation-history';
import { enterFrom, openColdTab } from '@/test/back-origin';
import { CampaignChromeBridge } from './campaign-chrome-bridge';

const CAMPAIGN_PATH = '/tournaments/campaigns/seoul-futsal-open';

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1NotificationUnreadSummary: vi.fn(() => ({ data: { unreadCount: 0 } })),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => CAMPAIGN_PATH,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

function renderCampaign() {
  render(
    <AppShellFrame>
      <CampaignChromeBridge title="서울 풋살 오픈" backHref="/tournaments">
        <div>캠페인 본문</div>
      </CampaignChromeBridge>
    </AppShellFrame>,
  );
}

const backHrefs = () => screen.getAllByRole('link', { name: '뒤로가기' }).map((link) => link.getAttribute('href'));

beforeEach(() => openColdTab('/home'));
afterEach(() => __resetNavigationHistoryForTests());

describe('CampaignChromeBridge — 셸 뒤로가기', () => {
  it('이벤트 허브에서 종목 필터를 걸고 들어오면 그 주소로 돌아간다', () => {
    enterFrom('/events?sport=futsal', CAMPAIGN_PATH);
    renderCampaign();

    expect(backHrefs().length).toBeGreaterThan(0);
    expect(new Set(backHrefs())).toEqual(new Set(['/events?sport=futsal']));
  });

  it('공유 링크로 바로 열면 대회 목록으로 간다', () => {
    openColdTab(CAMPAIGN_PATH);
    renderCampaign();

    expect(backHrefs().length).toBeGreaterThan(0);
    expect(new Set(backHrefs())).toEqual(new Set(['/tournaments']));
  });
});
