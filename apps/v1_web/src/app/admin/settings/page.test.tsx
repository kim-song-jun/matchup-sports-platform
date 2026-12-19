import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import AdminSettingsHubPage from './page';

// 탭 본문 2개는 각자 자기 페이지였던 완결 폼(각자 훅 보유)이라 스텁으로 대체한다 —
// 이 테스트의 계약은 "허브가 올바른 본문을 갈아끼우고 URL 을 따라가는가"다.
vi.mock('./integrations-view', () => ({ IntegrationsView: () => <div>stub-integrations</div> }));
vi.mock('./reviews-view', () => ({ ReviewPolicyView: () => <div>stub-reviews</div> }));
vi.mock('./site-info-view', () => ({ SiteInfoView: () => <div>stub-site-info</div> }));

const replaceMock = vi.fn();
let searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/admin/settings',
  useRouter: () => ({ replace: replaceMock }),
  useSearchParams: () => searchParams,
}));

describe('AdminSettingsHubPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchParams = new URLSearchParams();
  });

  it('starts on the integrations tab and switches to review policy with a URL mirror', async () => {
    const user = userEvent.setup();
    render(<AdminSettingsHubPage />);

    expect(screen.getByText('stub-integrations')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '연동' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getByRole('tab', { name: '후기 정책' }));

    expect(screen.getByText('stub-reviews')).toBeInTheDocument();
    expect(screen.queryByText('stub-integrations')).toBeNull();
    expect(replaceMock).toHaveBeenCalledWith('/admin/settings?tab=reviews', { scroll: false });
  });

  it('제목 아래 설명은 연동·후기 정책 탭에만 한 줄씩 있고 사업자 정보 탭에는 없다', async () => {
    const user = userEvent.setup();
    render(<AdminSettingsHubPage />);

    expect(screen.getByText('등록하면 대회 현장 안내에 지도와 길찾기가 보여요.')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '후기 정책' }));
    expect(screen.getByText('결과 확정 뒤 후기를 쓸 수 있는 기간이에요. 대회·팀매치 모두에 적용돼요.')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: '사업자 정보' }));
    expect(screen.queryByText(/푸터 사업자 정보와 문의 페이지/)).not.toBeInTheDocument();
  });

  it('lands on the review policy tab when ?tab=reviews (구 URL 리다이렉트 착지)', () => {
    searchParams = new URLSearchParams('tab=reviews');
    render(<AdminSettingsHubPage />);

    expect(screen.getByText('stub-reviews')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '후기 정책' })).toHaveAttribute('aria-selected', 'true');
  });

  it('사업자 정보 탭으로 바꾸면 URL 이 ?tab=site-info 를 따라가고, 그 주소로 들어와도 같은 탭이 열린다', async () => {
    const user = userEvent.setup();
    render(<AdminSettingsHubPage />);
    await user.click(screen.getByRole('tab', { name: '사업자 정보' }));
    expect(screen.getByText('stub-site-info')).toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledWith('/admin/settings?tab=site-info', { scroll: false });

    await user.click(screen.getByRole('tab', { name: '연동' }));
    expect(replaceMock).toHaveBeenLastCalledWith('/admin/settings', { scroll: false });
  });

  it('?tab=site-info 로 들어오면 사업자 정보 탭이 열리고, 모르는 탭 값은 연동으로 간다', () => {
    searchParams = new URLSearchParams('tab=site-info');
    const { unmount } = render(<AdminSettingsHubPage />);
    expect(screen.getByRole('tab', { name: '사업자 정보' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('stub-site-info')).toBeInTheDocument();
    unmount();

    searchParams = new URLSearchParams('tab=unknown');
    render(<AdminSettingsHubPage />);
    expect(screen.getByText('stub-integrations')).toBeInTheDocument();
  });
});
