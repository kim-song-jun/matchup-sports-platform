import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppShellFrame } from './app-shell-frame';
import { AppChrome } from './shell';
import { useShellOverride } from './shell-override';

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/use-v1-app-shell', () => ({
  useV1NotificationUnreadSummary: vi.fn(() => ({ data: { unreadCount: 0 } })),
}));

// AppShellFrame이 route-chrome.ts의 실제 테이블 내용에 의존하지 않도록 두 라우트만
// 고정 목킹한다 — 테이블 자체의 정확성은 route-chrome.test.ts(§3.5)가 따로 검증한다.
// '/campaign-fixture'는 backHref 우선순위 테스트 전용 — 테이블에 backHref가 있는 라우트를
// 하나 목킹해야 override가 그 값을 실제로 이기는지 검증할 수 있다.
vi.mock('@/lib/route-chrome', () => ({
  resolveRouteChrome: (pathname: string) => {
    if (pathname === '/home') return { chrome: { title: 'teameet', activeTab: 'home' as const }, params: {} };
    if (pathname === '/tournaments') return { chrome: { title: '대회', activeTab: 'tournaments' as const }, params: {} };
    if (pathname === '/campaign-fixture') {
      return { chrome: { title: '캠페인', activeTab: 'tournaments' as const, backHref: '/tournaments' }, params: {} };
    }
    if (pathname === '/head-fixture') {
      return { chrome: { title: '프로필', activeTab: 'home' as const, desktopHead: true, backHref: '/home' }, params: {} };
    }
    return null;
  },
}));

let mockPathname = '/home';
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

describe('AppShellFrame — 셸 지속성 (진단 #1의 반증)', () => {
  it('페이지의 비동기 제목 변경을 렌더 중 조상 갱신 없이 셸에 반영한다', () => {
    mockPathname = '/home';
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function AsyncTitlePage() {
      const [title, setTitle] = useState('채팅 로딩');
      useShellOverride({ title });
      return <button onClick={() => setTitle('실제 채팅방')}>채팅방 로드</button>;
    }
    try {
      render(<AppShellFrame><AsyncTitlePage /></AppShellFrame>);
      const header = screen.getByRole('banner');
      fireEvent.click(screen.getByRole('button', { name: '채팅방 로드' }));
      expect(within(header).getByText('실제 채팅방')).toBeInTheDocument();
      expect(screen.getByRole('banner')).toBe(header);
      expect(errors.mock.calls.filter(([message]) => String(message).includes('Cannot update a component'))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('pathname이 바뀌어도 topbar/bottomnav/스크롤 컨테이너 DOM은 리마운트되지 않는다', () => {
    mockPathname = '/home';
    const { rerender } = render(
      <AppShellFrame><div data-testid="page-content">홈 콘텐츠</div></AppShellFrame>,
    );

    const topbarBefore = screen.getByRole('banner');                                  // <header class="tm-topbar">
    const bottomNavBefore = screen.getByRole('navigation', { name: '주요 메뉴' });      // <nav class="tm-bottom-nav">
    const scrollAreaBefore = screen.getByRole('main');                                 // <main class="tm-scroll-area">

    // 라우트 전환 시뮬레이션: 같은 AppShellFrame 인스턴스 아래에서 pathname과 children만
    // 바뀐다 — Next 라우터가 layout을 유지한 채 페이지 세그먼트만 바꾸는 상황과 동형이다.
    mockPathname = '/tournaments';
    rerender(<AppShellFrame><div data-testid="page-content">대회 콘텐츠</div></AppShellFrame>);

    expect(screen.getByRole('banner')).toBe(topbarBefore);
    expect(screen.getByRole('navigation', { name: '주요 메뉴' })).toBe(bottomNavBefore);
    expect(screen.getByRole('main')).toBe(scrollAreaBefore);
    // "셸이 안 바뀜"과 "아무것도 리렌더 안 됨"을 구분 — 콘텐츠는 실제로 갱신됐는지도 확인.
    expect(screen.getByTestId('page-content')).toHaveTextContent('대회 콘텐츠');
  });

  it('제목/활성 탭은 라우트 전환에 맞춰 실제로 바뀐다 (셸이 얼어붙은 게 아님을 확인)', () => {
    // 제목 텍스트는 topbar(role="banner") 안에서만 찾는다 — "teameet"/"대회"는
    // DesktopNav 브랜드 링크·탭 라벨·DesktopFooter 워드마크에도 항상(라우트 무관) 등장하는
    // 문자열이라 screen 전체를 getByText로 찾으면 여러 매치로 거짓 실패한다.
    mockPathname = '/home';
    const { rerender } = render(<AppShellFrame><div /></AppShellFrame>);
    expect(within(screen.getByRole('banner')).getByText('teameet')).toBeInTheDocument();

    mockPathname = '/tournaments';
    rerender(<AppShellFrame><div /></AppShellFrame>);
    expect(within(screen.getByRole('banner')).getByText('대회')).toBeInTheDocument();
    const tournamentsTab = screen
      .getByRole('navigation', { name: '주요 메뉴' })
      .querySelector('[href="/tournaments"]');
    expect(tournamentsTab).toHaveAttribute('aria-current', 'page');
  });

  it('override의 backHref가 route-chrome 테이블의 backHref를 이긴다', () => {
    mockPathname = '/campaign-fixture';
    function PageWithBackHrefOverride() {
      useShellOverride({ backHref: '/custom-back' });
      return <div>캠페인 콘텐츠</div>;
    }
    render(
      <AppShellFrame>
        <PageWithBackHrefOverride />
      </AppShellFrame>,
    );

    // 테이블 값('/tournaments')이 아니라 override 값('/custom-back')이 실제 링크에
    // 반영돼야 한다 — app-shell-frame.tsx의 `override.backHref ?? chrome.backHref` 배선을
    // 지우면(예: chrome.backHref만 쓰도록 되돌리면) 이 assertion이 '/tournaments'를 보고
    // red가 된다.
    const backLink = within(screen.getByRole('banner')).getByRole('link', { name: '뒤로가기' });
    expect(backLink).toHaveAttribute('href', '/custom-back');
  });

  // 대조군 — 이 기법이 실제로 변별력이 있는지 확인한다(§3.3).
  it('[대조군] 페이지가 각자 AppChrome을 직접 렌더하던 예전 방식은 이 성질을 만족하지 못한다', () => {
    function OldStyleHomePage() {
      return <AppChrome title="teameet" activeTab="home"><div>홈</div></AppChrome>;
    }
    function OldStyleTournamentsPage() {
      return <AppChrome title="대회" activeTab="tournaments"><div>대회</div></AppChrome>;
    }

    const { rerender } = render(<OldStyleHomePage />);
    const bottomNavBefore = screen.getByRole('navigation', { name: '주요 메뉴' });

    // 컴포넌트 함수 자체가 바뀐다 — 오늘 실제로 라우트가 바뀔 때 Next가 하는 일과 같다
    // (HomePage와 TournamentsPage는 서로 다른 모듈의 서로 다른 함수다).
    rerender(<OldStyleTournamentsPage />);
    const bottomNavAfter = screen.getByRole('navigation', { name: '주요 메뉴' });

    expect(bottomNavAfter).not.toBe(bottomNavBefore);
  });
});

describe('AppShellFrame — 앱 설치 안내 배너 자리', () => {
  const originalUa = window.navigator.userAgent;
  const setUa = (value: string) =>
    Object.defineProperty(window.navigator, 'userAgent', { value, configurable: true });

  beforeEach(() => {
    window.localStorage.clear();
    setUa(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    );
  });

  afterEach(() => setUa(originalUa));

  it('셸이 있는 화면에서는 스크롤 영역의 첫 직계 자식으로 하나만 그린다 — 배너 CSS 가 그 관계에 기대고 있다', () => {
    mockPathname = '/home';
    render(<AppShellFrame><div data-testid="page-content">홈 콘텐츠</div></AppShellFrame>);

    const banners = screen.getAllByRole('region', { name: '팀밋 앱으로 열기' });
    expect(banners).toHaveLength(1);
    const main = screen.getByRole('main');
    expect(main.firstElementChild).toBe(banners[0]);
    expect(banners[0]).toHaveAttribute('data-placement', 'shell');
    expect(banners[0].nextElementSibling).toContainElement(screen.getByTestId('page-content'));
  });

  it('셸이 없는 문서형 페이지에서는 본문 앞에 문서 맨 위 배치로 그린다', () => {
    mockPathname = '/landing';
    const { container } = render(<AppShellFrame><div data-testid="page-content">랜딩</div></AppShellFrame>);

    const banner = screen.getByRole('region', { name: '팀밋 앱으로 열기' });
    expect(banner).toHaveAttribute('data-placement', 'page');
    expect(container.firstElementChild).toBe(banner);
    expect(banner.nextElementSibling).toBe(screen.getByTestId('page-content'));
    expect(screen.queryByRole('main')).toBeNull();
  });
});

describe('AppShellFrame — 데스크톱 제목 줄 오른쪽 액션', () => {
  it('desktopHead 화면이 게시한 desktopHeadAction 은 제목 줄 안에 그려진다', () => {
    mockPathname = '/head-fixture';
    function Page() {
      useShellOverride({ desktopHeadAction: <button type="button">제목 줄 액션</button> });
      return <div>본문</div>;
    }
    const { container } = render(<AppShellFrame><Page /></AppShellFrame>);

    const head = container.querySelector('.tm-desktop-page-head') as HTMLElement;
    expect(within(head).getByRole('heading', { name: '프로필' })).toBeInTheDocument();
    expect(within(head).getByRole('button', { name: '제목 줄 액션' }).closest('.tm-desktop-page-head-action')).not.toBeNull();
  });

  it('제목 줄이 없는 화면에서는 desktopHeadAction 을 어디에도 그리지 않는다', () => {
    mockPathname = '/home';
    function Page() {
      useShellOverride({ desktopHeadAction: <button type="button">제목 줄 액션</button> });
      return <div>본문</div>;
    }
    render(<AppShellFrame><Page /></AppShellFrame>);

    expect(screen.queryByRole('button', { name: '제목 줄 액션' })).not.toBeInTheDocument();
  });
});

describe('AppShellFrame — activeTab override', () => {
  it('페이지가 게시한 activeTab 이 라우트 기본 탭보다 우선한다', () => {
    mockPathname = '/home';
    function Page() {
      useShellOverride({ activeTab: 'my' });
      return <div>본문</div>;
    }
    const { container } = render(<AppShellFrame><Page /></AppShellFrame>);

    const myLinks = [...container.querySelectorAll('a[href="/my"]')];
    expect(myLinks.some((link) => link.getAttribute('aria-current') === 'page')).toBe(true);
    const homeLinks = [...container.querySelectorAll('a[href="/home"]')];
    expect(homeLinks.every((link) => link.getAttribute('aria-current') !== 'page')).toBe(true);
  });
});
