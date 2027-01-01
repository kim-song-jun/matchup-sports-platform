import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminShell } from './admin-shell';
import { AdminDialog } from './admin-dialog';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { AdminTabNav } from '@/components/admin/admin-tab-nav';
import { TAB_CONTAINER_SELECTOR, TAB_LINK_SELECTOR } from '@/components/v1-ui/navigation-tab-selectors';

const pathnameState = vi.hoisted(() => ({ current: '/admin' }));
const themeState = vi.hoisted(() => ({
  enabled: false,
  effectiveTheme: 'light' as 'light' | 'dark',
  setPreference: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => pathnameState.current,
  // CommandPalette(전역 검색)가 셸에 포함되면서 useRouter도 필요해졌다
  useRouter: () => ({ push: vi.fn() }),
}));

vi.mock('@/components/providers/theme-provider', () => ({
  useOptionalTheme: () =>
    themeState.enabled
      ? {
          preference: themeState.effectiveTheme,
          effectiveTheme: themeState.effectiveTheme,
          setPreference: themeState.setPreference,
          isSaving: false,
          saveError: false,
        }
      : null,
}));

const badgeCounts = vi.hoisted(() => ({ registrations: 0, inquiries: 0, teamMatches: 0, pushApprovals: 0 }));

vi.mock('@/hooks/use-v1-api', () => ({}));
vi.mock('@/hooks/admin/use-v1-admin-console', () => ({
  // CommandPalette(전역 검색)가 셸에 포함되면서 필요해졌다
  useV1AdminGlobalSearch: () => ({ data: undefined, isFetching: false }),
}));
vi.mock('@/hooks/admin/use-v1-admin-tournaments', () => ({
  useV1AdminRegistrationsPendingCount: () => ({ data: { count: badgeCounts.registrations } }),
}));
vi.mock('@/hooks/admin/use-v1-admin-moderation', () => ({
  useV1AdminInquiriesPendingCount: () => ({ data: { count: badgeCounts.inquiries } }),
  useV1AdminTeamMatchPendingApplicationCount: () => ({ data: { count: badgeCounts.teamMatches } }),
}));

vi.mock('@/hooks/use-admin-push-campaigns', () => ({
  useAdminPushCampaignSummary: () => ({ data: { awaitingMyApproval: badgeCounts.pushApprovals } }),
}));

describe('AdminShell pending badges & notification popover', () => {
  afterEach(() => {
    badgeCounts.registrations = 0;
    badgeCounts.inquiries = 0;
    badgeCounts.teamMatches = 0;
    badgeCounts.pushApprovals = 0;
    pathnameState.current = '/admin';
  });

  it('attaches each count to its sidebar item and aggregates all pending counts into topbar 운영 알림 popover', () => {
    badgeCounts.registrations = 4;
    badgeCounts.inquiries = 2;
    badgeCounts.teamMatches = 5;
    render(<AdminShell canViewMetrics><div>content</div></AdminShell>);

    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    expect(within(sidebar).getByRole('link', { name: '신청·입금 심사 (미승인 신청 4건)' })).toHaveAttribute('href', '/admin/registrations');
    expect(within(sidebar).getByRole('link', { name: '팀매치 (대기 신청 5건)' })).toHaveAttribute('href', '/admin/team-matches');
    expect(within(sidebar).getByRole('link', { name: '문의 (미확인 문의 2건)' })).toHaveAttribute('href', '/admin/inquiries');

    const bellBtn = screen.getByRole('button', { name: '운영 알림 (대기 11건)' });
    fireEvent.click(bellBtn);
    const popover = screen.getByRole('dialog', { name: '운영 알림' });
    expect(within(popover).getByRole('link', { name: /신청·입금 심사 대기/ })).toHaveAttribute('href', '/admin/registrations');
    expect(within(popover).getByRole('link', { name: /미답변 문의/ })).toHaveAttribute('href', '/admin/inquiries');
    expect(within(popover).getByRole('link', { name: /팀매치 대기 신청/ })).toHaveAttribute('href', '/admin/team-matches');
    expect(within(popover).getByRole('link', { name: /푸시 발송 승인 대기/ })).toHaveAttribute('href', '/admin/ops/push-send');
    expect(within(popover).getByRole('link', { name: '모니터링·장애 로그 보기' })).toHaveAttribute('href', '/admin/monitoring');

    // ESC 로 팝오버가 닫히고 포커스가 벨 버튼으로 복원된다
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: '운영 알림' })).toBeNull();
    expect(document.activeElement).toBe(bellBtn);
  });

  it('keeps zero-count queue links reachable inside 운영 알림 and hides pushApprovals when canViewMetrics is false', () => {
    badgeCounts.pushApprovals = 3;
    render(<AdminShell canViewMetrics={false}><div>content</div></AdminShell>);

    // support 에게는 pushApprovals 3건이 합산되지 않고 총 0건으로 표시된다
    const bellBtn = screen.getByRole('button', { name: '운영 알림' });
    fireEvent.click(bellBtn);
    const popover = screen.getByRole('dialog', { name: '운영 알림' });
    expect(within(popover).getByText('지금 바로 처리할 대기 알림이 없어요.')).toBeInTheDocument();
    expect(within(popover).getByRole('link', { name: /미답변 문의/ })).toHaveAttribute('href', '/admin/inquiries');
    expect(within(popover).queryByRole('link', { name: /푸시 발송 승인 대기/ })).toBeNull();
  });

  it('shows how many sends wait for this admin on the push menu item, and nothing at zero', () => {
    pathnameState.current = '/admin/ops/push-send';
    badgeCounts.pushApprovals = 2;
    const { unmount } = render(<AdminShell canViewMetrics><div>content</div></AdminShell>);
    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    expect(within(sidebar).getByRole('link', { name: '푸시 발송 (내 승인 대기 2건)' })).toHaveAttribute('href', '/admin/ops/push-send');
    unmount();

    badgeCounts.pushApprovals = 0;
    render(<AdminShell canViewMetrics><div>content</div></AdminShell>);
    expect(screen.queryByRole('link', { name: /내 승인 대기/ })).toBeNull();
    expect(screen.getAllByRole('link', { name: '푸시 발송' }).length).toBeGreaterThan(0);
  });

  it('hides a badge whose count is 0 without hiding the other', () => {
    pathnameState.current = '/admin/team-matches';
    badgeCounts.teamMatches = 3;
    render(<AdminShell><div>content</div></AdminShell>);

    expect(screen.getAllByRole('link', { name: '팀매치 (대기 신청 3건)' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /미확인 문의/ })).toBeNull();
  });
});

describe('AdminShell single-axis sidebar & action-only topbar', () => {
  afterEach(() => {
    pathnameState.current = '/admin';
    themeState.enabled = false;
    themeState.effectiveTheme = 'light';
    themeState.setPreference.mockReset();
    window.localStorage.removeItem('teameet.admin.sidebarCollapsed');
  });

  it('places all 5 domain groups inside the left sidebar and keeps the topbar free of duplicate category nav', () => {
    pathnameState.current = '/admin/tournaments';
    render(<AdminShell canViewMetrics><div>content</div></AdminShell>);

    expect(screen.queryByRole('navigation', { name: '업무 대분류' })).toBeNull();
    const header = screen.getByRole('banner');
    expect(header.className).toContain('z-30');
    expect(within(header).getByRole('button', { name: '전역 검색 열기 (Cmd+K)' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: '빠른 작업' })).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: '운영 알림' })).toBeInTheDocument();

    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    for (const label of ['업무 홈', '대회·리그', '신청·예약', '회원·팀·경기', '민원·관제·설정']) {
      expect(within(sidebar).getByRole('group', { name: label })).toBeInTheDocument();
    }
    expect(within(sidebar).getByRole('link', { name: '대회' })).toHaveAttribute('aria-current', 'page');
  });

  it('opens quick actions menu for write-capable admins, supports keyboard ESC/arrows, and hides it for support', () => {
    const { unmount } = render(<AdminShell canViewMetrics={false}><div>content</div></AdminShell>);
    expect(screen.queryByRole('button', { name: '빠른 작업' })).toBeNull();
    unmount();

    render(<AdminShell canViewMetrics><div>content</div></AdminShell>);
    const trigger = screen.getByRole('button', { name: '빠른 작업' });
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: '빠른 작업' });
    const first = within(menu).getByRole('menuitem', { name: /새 대회 만들기/ });
    expect(first).toHaveAttribute('href', '/admin/tournaments/new');
    expect(within(menu).getByRole('menuitem', { name: /새 정규 리그 만들기/ })).toHaveAttribute('href', '/admin/league-matches/new');
    expect(within(menu).getByRole('menuitem', { name: /새 구장 등록/ })).toHaveAttribute('href', '/admin/venues/new');

    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: '빠른 작업' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes topbar popover on outside pointerdown without touching other overlays', () => {
    render(<AdminShell canViewMetrics><div>content</div></AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: '빠른 작업' }));
    expect(screen.getByRole('menu', { name: '빠른 작업' })).toBeInTheDocument();

    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu', { name: '빠른 작업' })).toBeNull();
  });

  it('toggles light ↔ dark theme from the topbar when ThemeProvider context is available', () => {
    themeState.enabled = true;
    themeState.effectiveTheme = 'light';
    const { unmount } = render(<AdminShell><div>content</div></AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: '다크 모드로 전환' }));
    expect(themeState.setPreference).toHaveBeenCalledWith('dark');
    unmount();

    themeState.effectiveTheme = 'dark';
    render(<AdminShell><div>content</div></AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: '라이트 모드로 전환' }));
    expect(themeState.setPreference).toHaveBeenCalledWith('light');
  });

  it('resolves desktop breadcrumb accurately even when support directly visits an ops-only route', () => {
    pathnameState.current = '/admin/ops/operation-flags';
    render(<AdminShell canViewMetrics={false}><div>content</div></AdminShell>);
    const header = screen.getByRole('banner');
    expect(within(header).getByText('민원·관제·설정')).toBeInTheDocument();
    expect(within(header).getAllByText('경기 운영 플래그').length).toBeGreaterThan(0);
  });

  it('promotes /admin/reports/teams in 회원·팀·경기 and highlights 정규 리그 on /admin/league-series/*', () => {
    pathnameState.current = '/admin/users';
    const { unmount } = render(<AdminShell><div>content</div></AdminShell>);
    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    expect(within(sidebar).getByRole('link', { name: '신고 누적 팀' })).toHaveAttribute('href', '/admin/reports/teams');
    unmount();

    pathnameState.current = '/admin/league-series/series-1';
    render(<AdminShell><div>content</div></AdminShell>);
    const nextSidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    expect(within(nextSidebar).getByRole('link', { name: '정규 리그' })).toHaveAttribute('aria-current', 'page');
  });

  it('does not highlight 구장 when visiting /admin/venues/bookings (belongs to 신청·예약)', () => {
    pathnameState.current = '/admin/venues/bookings';
    render(<AdminShell><div>content</div></AdminShell>);

    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    const intakeGroup = within(sidebar).getByRole('group', { name: '신청·예약' });
    const compGroup = within(sidebar).getByRole('group', { name: '대회·리그' });
    expect(within(intakeGroup).getByRole('link', { name: '대관 예약' })).toHaveAttribute('aria-current', 'page');
    expect(within(compGroup).getByRole('link', { name: '구장' })).not.toHaveAttribute('aria-current');
  });

  it('renders a reachable sidebar link to the monitoring hub and keeps retired links out', () => {
    pathnameState.current = '/admin/monitoring';
    render(<AdminShell><div>content</div></AdminShell>);

    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    expect(within(sidebar).getByRole('group', { name: '민원·관제·설정' })).toBeInTheDocument();
    expect(within(sidebar).getByRole('link', { name: /^모니터링$/ })).toHaveAttribute('href', '/admin/monitoring');

    fireEvent.click(screen.getByRole('button', { name: '메뉴 열기' }));
    for (const name of [/에러 로그/, /웹 푸시 실패/, /SMS · 인증 실패/, /감사 로그/, /리그 체계/, /연동 설정/, /후기 정책/, /공지사항/, /^팝업$/, /^약관$/]) {
      expect(screen.queryByRole('link', { name })).toBeNull();
    }
  });

  it('groups all 5 categories inside the mobile drawer', () => {
    render(<AdminShell><div>content</div></AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: '메뉴 열기' }));
    const drawer = screen.getByRole('dialog', { name: '관리자 메뉴' });

    for (const label of ['업무 홈', '대회·리그', '신청·예약', '회원·팀·경기', '민원·관제·설정']) {
      expect(within(drawer).getByRole('group', { name: label })).toBeInTheDocument();
    }
  });

  it('keeps the owner-only 관리자 item out of the nav when canManageAdmins is false, and shows it in 민원·관제·설정 when true', () => {
    pathnameState.current = '/admin/settings';
    const { unmount } = render(<AdminShell canManageAdmins={false}><div>content</div></AdminShell>);
    expect(screen.queryByRole('link', { name: '관리자' })).toBeNull();
    unmount();

    render(<AdminShell canManageAdmins><div>content</div></AdminShell>);
    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    const group = within(sidebar).getByRole('group', { name: '민원·관제·설정' });
    expect(within(group).getByRole('link', { name: '관리자' })).toHaveAttribute('href', '/admin/admins');
  });

  it('keeps 지표 and 경기 운영 플래그 out of the nav unless canViewMetrics is set (support 는 접근 불가)', () => {
    render(<AdminShell canViewMetrics={false}><div>content</div></AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: '메뉴 열기' }));
    expect(screen.queryByRole('link', { name: '지표' })).toBeNull();
    expect(screen.queryByRole('link', { name: '경기 운영 플래그' })).toBeNull();
  });

  it('shows 지표 in 업무 홈 when canViewMetrics is true and separates 제어 · 발송 in 민원·관제·설정', () => {
    pathnameState.current = '/admin';
    render(<AdminShell canViewMetrics><div>content</div></AdminShell>);

    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    const homeGroup = within(sidebar).getByRole('group', { name: '업무 홈' });
    expect(within(homeGroup).getByRole('link', { name: '지표' })).toHaveAttribute('href', '/admin/metrics');

    const opsGroup = within(sidebar).getByRole('group', { name: '민원·관제·설정' });
    expect(within(opsGroup).getByText('제어 · 발송')).toBeInTheDocument();
    const texts = Array.from(opsGroup.querySelectorAll('a, p')).map((el) => el.textContent?.trim());
    const boundary = texts.indexOf('제어 · 발송');
    expect(boundary).toBeGreaterThan(-1);
    expect(texts.indexOf('모니터링')).toBeLessThan(boundary);
    expect(texts.indexOf('푸시 발송')).toBeGreaterThan(boundary);
    expect(texts.indexOf('경기 운영 플래그')).toBeGreaterThan(boundary);
  });

  it('keeps the 지표 title in the mobile appbar when someone opens /admin/metrics without the menu item', () => {
    pathnameState.current = '/admin/metrics';
    render(<AdminShell canViewMetrics={false}><div>content</div></AdminShell>);
    expect(screen.getAllByText('지표').length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: '지표' })).toBeNull();
  });

  it('사이드바 내비게이션은 tab 그룹으로 등록돼 있다(MOTION-2)', () => {
    const { container } = render(<AdminShell><div>content</div></AdminShell>);

    const navs = container.querySelectorAll(TAB_CONTAINER_SELECTOR);
    expect(navs.length).toBeGreaterThanOrEqual(1);
    for (const nav of navs) {
      expect(nav.getAttribute('aria-label')).toBe('주 메뉴');
    }

    const dashboardLinks = screen.getAllByRole('link', { name: '대시보드' });
    expect(dashboardLinks.length).toBeGreaterThan(0);
    for (const link of dashboardLinks) {
      expect(link.matches(TAB_LINK_SELECTOR)).toBe(true);
      expect(link.closest(TAB_CONTAINER_SELECTOR)).not.toBeNull();
    }
  });
});

describe('AdminShell 사이드바 선택 표시', () => {
  const borderClasses = (className: string) => className.split(/\s+/).filter((token) => token.startsWith('border'));

  it('선택된 항목과 나머지 모두 왼쪽 색 띠 클래스가 없고, 선택은 aria-current 와 옅은 배경으로 표시한다', () => {
    render(<AdminShell><div>content</div></AdminShell>);
    fireEvent.click(screen.getByRole('button', { name: '메뉴 열기' }));

    const selected = screen.getAllByRole('link', { name: '대시보드' });
    expect(selected.length).toBeGreaterThanOrEqual(2);
    for (const link of selected) {
      expect(link).toHaveAttribute('aria-current', 'page');
      expect(borderClasses(link.className)).toEqual([]);
      expect(link.className).toContain('bg-[var(--blue50)]');
    }

    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    const other = within(sidebar).getByRole('link', { name: '모니터링' });
    expect(other).not.toHaveAttribute('aria-current');
    expect(borderClasses(other.className)).toEqual([]);
    expect(other.className).not.toContain('bg-[var(--blue50)]');
  });
});

describe('AdminShell 가 하위 탭 줄에 내려 주는 고정 기준', () => {
  afterEach(() => {
    pathnameState.current = '/admin';
    badgeCounts.inquiries = 0;
    window.localStorage.removeItem('teameet.admin.sidebarCollapsed');
  });

  const ancestorClasses = (element: HTMLElement) => {
    const classes: string[] = [];
    for (let node = element.parentElement; node; node = node.parentElement) classes.push(node.className);
    return classes.join(' ');
  };

  it('상단 액션 바 높이와 224px 사이드바 폭 토큰을 내려 준다', () => {
    render(
      <AdminShell>
        <AdminTabNav ariaLabel="섹션" tabs={[{ slug: 'overview', label: '개요' }]} basePath="/admin/things/1" pathname="/admin/things/1/overview" />
      </AdminShell>,
    );

    const hosts = ancestorClasses(screen.getByRole('navigation', { name: '섹션' }));
    expect(hosts).toContain('[--admin-sticky-top:var(--admin-topbar-h)]');
    expect(hosts).not.toContain('lg:[--admin-sticky-top:0px]');
    expect(hosts).toContain('[--admin-sidebar-width:224px]');
    expect(hosts).toContain('[--admin-gutter:1.25rem]');
    expect(hosts).toContain('xl:[--admin-gutter:1.5rem]');
    expect(screen.getByRole('banner').className).toContain('h-[var(--admin-topbar-h)]');
    expect(screen.getByRole('button', { name: '전역 검색 열기 (Cmd+K)' })).toBeInTheDocument();
  });

  it('사이드바 접기 버튼을 누르면 데스크톱 사이드바 폭 토큰이 64px 아이콘 레일로 줄어들고 툴팁에 배지 설명을 포함한다', () => {
    badgeCounts.inquiries = 3;
    render(<AdminShell><div>content</div></AdminShell>);

    const collapseBtn = screen.getByRole('button', { name: '사이드바 접기' });
    fireEvent.click(collapseBtn);

    const expandBtn = screen.getByRole('button', { name: '사이드바 펼치기' });
    expect(expandBtn).not.toHaveAttribute('aria-pressed');
    expect(ancestorClasses(expandBtn)).toContain('[--admin-sidebar-width:64px]');
    expect(window.localStorage.getItem('teameet.admin.sidebarCollapsed')).toBe('1');

    const sidebar = screen.getByRole('complementary', { name: '관리자 사이드바' });
    expect(within(sidebar).getByRole('link', { name: '문의 (미확인 문의 3건)' })).toHaveAttribute(
      'title',
      '문의 (미확인 문의 3건)',
    );
  });

  it('셸 안에서 연 모달은 포털로 셸 밖에 그려져도 어드민 크기 범위를 이어받는다', () => {
    render(
      <AdminShell>
        <AdminDialog open title="포털 확인" onClose={() => {}}>내용</AdminDialog>
      </AdminShell>,
    );

    const dialog = screen.getByRole('dialog', { name: '포털 확인' });
    expect(dialog.closest('.tm-admin-shell')).toBeNull();
    expect(dialog.parentElement).toHaveClass('tm-admin-scope');
  });

  it('셸 안의 공용 확인 모달도 어드민 크기 범위를 받고, 셸 밖의 같은 모달은 받지 않는다', () => {
    const confirm = <ConfirmModal open title="삭제할까요?" message="되돌릴 수 없어요." onConfirm={() => {}} onCancel={() => {}} />;
    const { unmount } = render(<AdminShell>{confirm}</AdminShell>);
    expect(screen.getByRole('dialog', { name: '삭제할까요?' }).parentElement).toHaveClass('tm-admin-scope');
    unmount();

    render(confirm);
    expect(screen.getByRole('dialog', { name: '삭제할까요?' }).parentElement).not.toHaveClass('tm-admin-scope');
  });

  it('/admin/reports/teams 경로에서는 섹션 라벨이 "신고 누적 팀"으로 표시된다', () => {
    pathnameState.current = '/admin/reports/teams';
    render(<AdminShell><div>content</div></AdminShell>);

    expect(screen.getAllByText('신고 누적 팀').length).toBeGreaterThan(0);
    expect(screen.queryByText('관리')).toBeNull();
  });
});
