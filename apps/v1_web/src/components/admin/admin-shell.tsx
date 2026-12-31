'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, useCallback, type ReactNode } from 'react';
import { useAdminPushCampaignSummary } from '@/hooks/use-admin-push-campaigns';
import { useV1AdminInquiriesPendingCount, useV1AdminTeamMatchPendingApplicationCount } from '@/hooks/admin/use-v1-admin-moderation';
import { useOverlayHistory } from '@/components/v1-ui/use-overlay-history';
import { useTopmostEscape } from '@/components/v1-ui/use-topmost-escape';
import { overlayLinkClick } from '@/lib/overlay-history';
import { CommandPalette } from './command-palette';
import {
  LayoutDashboard,
  Search,
  Users,
  Swords,
  UsersRound,
  Trophy,
  ListOrdered,
  Medal,
  Activity,
  Megaphone,
  MessageSquareText,
  ShieldCheck,
  Settings,
  Send,
  ChevronLeft,
  ChevronRight,
  Menu,
  X,
  Radio,
  Gauge,
  MapPin,
  BarChart3,
} from 'lucide-react';
import { lockBodyScroll } from '@/lib/body-scroll-lock';
import './admin-density.css';
import { OverlayScopeContext } from '@/components/v1-ui/overlay-scope';

// ── Nav items (reviews/notifications removed per task-97 IA) ───────────────
interface NavItem {
  label: string;
  href: string;
  icon: ReactNode;
  exact?: boolean;
  /** Numeric pill badge rendered at the end of the link (e.g. pending inquiry count). Hidden when 0/undefined. */
  badgeCount?: number;
  /** Accessible description appended to the link's aria-label when badgeCount > 0, e.g. "미확인 문의 3건" */
  badgeAriaLabel?: string;
  /**
   * 같은 구획 안의 소구획 라벨. 값이 바뀌는 지점에 얇은 구분선과 캡션을 그린다.
   *
   * 구획을 하나 더 만들지 않고 소구획으로 나눈 이유: 사이드바는 이미 20개 넘는 항목 + 4구획
   * 헤더라 헤더를 늘리면 1080p 에서 첫 화면에 보이는 항목이 더 줄어든다. '운영' 이라는
   * 목적지 이름은 유지한 채 그 안에서 읽기와 쓰기를 가른다.
   */
  subgroup?: string;
  /**
   * 누르면 사용자에게 즉시 영향이 가는 항목(발송·킬스위치). 색만으로 알리지 않는다 —
   * 소구획 캡션('제어 · 발송')이 글자로 같은 사실을 말하고, 톤은 그 위에 얹는 강조다.
   */
  tone?: 'control';
}

/**
 * 사이드바 구획. `label`이 없는 그룹은 구획 헤더 없이 항목만 렌더된다(최상단 "개요").
 *
 * 19개 항목을 평면으로 나열하던 구조를 4구획으로 묶는다 — 성격이 다른 목적지(플랫폼 데이터
 * 관리 / 콘텐츠 / 운영 도구 / 설정)가 같은 시각적 무게로 붙어 있어 운영자가 목적지를 기억으로
 * 찾아야 했다. 항목 자체와 경로는 그대로라 이동 동선은 바뀌지 않는다.
 */
interface NavGroup {
  /** 구획 헤더 텍스트. 없으면 헤더를 그리지 않는다. */
  label?: string;
  items: NavItem[];
}

const BASE_NAV_GROUPS: NavGroup[] = [
  {
    items: [
      // '할 일'은 2026-08-25 대시보드(B안)로 흡수 — /admin 최상단 섹션. /admin/hub 는 리다이렉트.
      { label: '대시보드', href: '/admin', icon: <LayoutDashboard size={18} />, exact: true },
    ],
  },
  {
    label: '플랫폼',
    items: [
      { label: '회원', href: '/admin/users', icon: <Users size={18} /> },
      { label: '매치', href: '/admin/matches', icon: <Swords size={18} /> },
      { label: '팀', href: '/admin/teams', icon: <UsersRound size={18} /> },
      { label: '팀매치', href: '/admin/team-matches', icon: <Trophy size={18} /> },
      // '리그 체계'는 2026-08-25 리그 허브(B안)로 흡수 — /admin/league-matches?tab=series.
      { label: '정규 리그', href: '/admin/league-matches', icon: <ListOrdered size={18} /> },
      { label: '대회', href: '/admin/tournaments', icon: <Medal size={18} /> },
      { label: '구장', href: '/admin/venues', icon: <MapPin size={18} /> },
    ],
  },
  {
    label: '콘텐츠',
    items: [
      // 공지·팝업·약관은 2026-08-25 콘텐츠 허브(A안)로 흡수 — /admin/content 탭.
      // 문의는 인박스 성격(미확인 뱃지·딥링크 필터)이라 독립 유지.
      { label: '콘텐츠', href: '/admin/content', icon: <Megaphone size={18} /> },
      { label: '문의', href: '/admin/inquiries', icon: <MessageSquareText size={18} /> },
    ],
  },
  {
    label: '운영',
    items: [
      // 살펴보는 화면(위)과 누르면 사용자에게 즉시 영향이 가는 화면(아래 '제어 · 발송')을
      // 분리한다. 감시 4화면(에러·푸시 실패·SMS 실패·감사)은 2026-08-25 모니터링 허브
      // (/admin/monitoring 탭)로 통합됐고 구 URL 은 리다이렉트로 보존된다.
      { label: '대회·리그 현장 운영', href: '/admin/ops/tournaments', icon: <Activity size={18} /> },
      { label: '지표', href: '/admin/metrics', icon: <BarChart3 size={18} /> },
      { label: '모니터링', href: '/admin/monitoring', icon: <Gauge size={18} /> },
      { label: '푸시 발송', href: '/admin/ops/push-send', icon: <Send size={18} />, subgroup: '제어 · 발송', tone: 'control' },
      { label: '경기 운영 플래그', href: '/admin/ops/operation-flags', icon: <Radio size={18} />, subgroup: '제어 · 발송', tone: 'control' },
    ],
  },
  {
    label: '설정',
    items: [
      // 연동 설정·후기 정책은 2026-08-25 설정 허브(A안)로 흡수 — /admin/settings 탭.
      { label: '설정', href: '/admin/settings', icon: <Settings size={18} /> },
    ],
  },
];

const OWNER_NAV_ITEM: NavItem = {
  label: '관리자',
  href: '/admin/admins',
  icon: <ShieldCheck size={18} />,
};

// ── Props ─────────────────────────────────────────────────────────────────
interface AdminShellProps {
  children: ReactNode;
  /** Admin display name shown in footer identity slot */
  adminName?: string;
  /** Role label shown next to brand e.g. "owner" | "ops" | "support" */
  adminRoleLabel?: string;
  /**
   * When true the "관리자" nav item (/admin/admins) is rendered.
   * Should be set to `true` only for `adminRole === 'owner'`.
   */
  canManageAdmins?: boolean;
  /** false 이면 "지표" 항목을 숨긴다. 지표는 owner·ops 만 볼 수 있다(support 제외). */
  canViewMetrics?: boolean;
  /**
   * 표가 넓은 화면(대진 관리 등)에서 본문 폭 상한을 푼다.
   * 기본값을 넓히지 않는 이유: 대부분의 어드민 화면은 텍스트 문단·폼이라 한 줄이 길어지면
   * 오히려 읽기 어려워진다. 넓힐 이유가 있는 화면만 켠다.
   */
  wide?: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────
function useIsActive(pathname: string) {
  return (item: NavItem) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href);
}

/**
 * Builds the grouped nav, appending the owner-only "관리자" item to the 설정 group, dropping
 * "지표" for roles that cannot read it, and injecting pending-count badges ("문의", "팀매치", "푸시 발송").
 */
type NavBadgeCounts = { inquiries?: number; teamMatchApplications?: number; pushApprovals?: number };
type NavAccess = { canManageAdmins: boolean; canViewMetrics: boolean };
const OPS_ONLY_HREFS = new Set(['/admin/metrics', '/admin/ops/operation-flags']);

function buildNavGroups({ canManageAdmins, canViewMetrics }: NavAccess, counts: NavBadgeCounts = {}): NavGroup[] {
  const badges: Record<string, { count?: number; label: (count: number) => string }> = {
    '/admin/inquiries': { count: counts.inquiries, label: (n) => `미확인 문의 ${n}건` },
    '/admin/team-matches': { count: counts.teamMatchApplications, label: (n) => `대기 신청 ${n}건` },
    '/admin/ops/push-send': { count: counts.pushApprovals, label: (n) => `내 승인 대기 ${n}건` },
  };
  return BASE_NAV_GROUPS.map((group) => {
    const items = group.items
      .filter((item) => canViewMetrics || !OPS_ONLY_HREFS.has(item.href))
      .map((item) => {
        const badge = badges[item.href];
        return badge && typeof badge.count === 'number' && badge.count > 0
          ? { ...item, badgeCount: badge.count, badgeAriaLabel: badge.label(badge.count) }
          : item;
      });
    return group.label === '설정' && canManageAdmins
      ? { ...group, items: [...items, OWNER_NAV_ITEM] }
      : { ...group, items };
  });
}

/** Flattens the grouped nav — used for pathname → label lookup. */
function buildNavItems(access: NavAccess, counts?: NavBadgeCounts): NavItem[] {
  return buildNavGroups(access, counts).flatMap((group) => group.items);
}

const SECTION_LABEL_OVERRIDES: ReadonlyArray<{ prefix: string; label: string }> = [
  { prefix: '/admin/reports/teams', label: '신고 누적 팀' },
];

/** Current section label derived from pathname (for mobile appbar title) */
function useSectionLabel(pathname: string, access: NavAccess): string {
  const override = SECTION_LABEL_OVERRIDES.find(
    ({ prefix }) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  if (override) return override.label;
  const items = buildNavItems(access);
  const match = items.find((item) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href),
  );
  return match?.label ?? '관리';
}

/**
 * Sidebar / drawer section heading. Purely visual — the list semantics stay on the links.
 *
 * 높이를 아끼는 이유: 사이드바는 항목 19개(19×44px)만으로도 이미 1080p 뷰포트를 넘긴다.
 * 구획 라벨을 44px(터치 타겟 크기)로 두면 4구획이 176px를 더해 넘침이 두 배가 된다 —
 * 라벨은 클릭 대상이 아니므로 44px 규칙 대상이 아니고, 읽히는 최소 높이만 준다.
 */
function NavGroupLabel({ label }: { label: string }) {
  return (
    <p className="px-4 pt-3 pb-1 leading-none text-[length:var(--font-size-caption)] font-bold tracking-wide text-[var(--text-caption)]">
      {label}
    </p>
  );
}

/** 구획 안의 소구획 캡션. 구획 헤더보다 한 단계 약하게 — 새 목적지가 아니라 경계 표시다. */
function NavSubgroupLabel({ label }: { label: string }) {
  return (
    <p className="mt-2 border-t border-[var(--border)] px-4 pt-2 pb-1 leading-none text-[length:var(--font-size-micro)] font-semibold text-[var(--text-caption)]">
      {label}
    </p>
  );
}

/** Numeric pill badge shown at the end of a nav link. Caps the visible number at 99+. */
function NavBadge({ count }: { count: number }) {
  return (
    <span
      aria-hidden="true"
      /* 배지는 버튼이 아니라 정보 표시라 a11y-decisions.md 1번(solid-fill 버튼 흰 글씨
         현행 유지)의 적용 대상이 아니다. blue-500 위 흰 글씨는 3.71:1.
         --blue700 은 다크에서 #6ba8ff(밝은 파랑)로 뒤집혀 흰 글씨가 2.42:1 이 되므로
         쓸 수 없다 — 테마와 무관하게 고정인 --static-blue(#1b64da)로 5.41:1 을 얻는다. */
      className="ml-auto inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[var(--static-blue)] px-2 text-[length:var(--font-size-caption)] font-semibold leading-none text-white tabular-nums"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** 데스크톱 사이드바와 모바일 서랍이 같이 쓴다. 선택은 한쪽 색 띠가 아니라 옅은 배경으로 표시한다. */
function sidebarLinkClass(active: boolean, collapsed = false): string {
  return [
    'tm-admin-sidebar-link mx-2 flex min-h-[44px] items-center rounded-lg py-2 text-[length:var(--font-size-body-sm)] transition-colors',
    collapsed ? 'justify-center px-2' : 'gap-3 px-2',
    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
    active
      ? 'bg-[var(--blue50)] text-[var(--blue700)] font-semibold'
      : 'text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)]',
  ].join(' ');
}

// ── Sidebar nav link (desktop) ────────────────────────────────────────────
function SidebarLink({ item, active, collapsed = false }: { item: NavItem; active: boolean; collapsed?: boolean }) {
  const hasBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      aria-label={
        hasBadge && item.badgeAriaLabel
          ? `${item.label} (${item.badgeAriaLabel})`
          : collapsed
            ? item.label
            : undefined
      }
      title={collapsed ? item.label : undefined}
      className={sidebarLinkClass(active, collapsed)}
    >
      <span
        className={`relative shrink-0 ${active ? 'text-blue-500' : item.tone === 'control' ? 'text-[var(--orange700)]' : 'text-[var(--text-muted)]'}`}
        aria-hidden="true"
      >
        {item.icon}
        {collapsed && hasBadge && (
          <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-[var(--static-blue)]" />
        )}
      </span>
      {!collapsed && <span>{item.label}</span>}
      {!collapsed && hasBadge && <NavBadge count={item.badgeCount!} />}
    </Link>
  );
}

// ── Off-canvas drawer (mobile) ────────────────────────────────────────────
interface DrawerProps {
  open: boolean;
  onClose: () => void;
  adminName?: string;
  adminRoleLabel?: string;
  pathname: string;
  canManageAdmins: boolean;
  canViewMetrics: boolean;
  /** Pending counts shown as badges next to their nav items */
  badgeCounts?: NavBadgeCounts;
  /** Ref to the hamburger button — focus is restored here when the drawer closes (WCAG 2.4.3) */
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

function Drawer({
  open,
  onClose,
  adminName,
  adminRoleLabel,
  pathname,
  canManageAdmins,
  canViewMetrics,
  badgeCounts,
  triggerRef,
}: DrawerProps) {
  useOverlayHistory({ open, onClose });
  const isActive = useIsActive(pathname);
  const navGroups = buildNavGroups({ canManageAdmins, canViewMetrics }, badgeCounts);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  // Focus the close button when the drawer opens; restore focus to the trigger when it closes (WCAG 2.4.3)
  useEffect(() => {
    if (open) {
      // Slight delay to ensure CSS transition has started
      const id = setTimeout(() => closeButtonRef.current?.focus(), 50);
      return () => clearTimeout(id);
    } else {
      // Return focus to the element that opened the drawer
      triggerRef.current?.focus();
    }
  }, [open, triggerRef]);

  // Apply/remove the `inert` attribute via DOM ref to avoid JSX type conflicts (WCAG 2.1.1)
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (open) {
      panel.removeAttribute('inert');
    } else {
      panel.setAttribute('inert', '');
    }
  }, [open]);

  useTopmostEscape({ open, onEscape: onClose });

  // Focus trap
  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    if (!panel) return;

    const focusableSelectors =
      'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

    const trapFocus = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const focusable = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelectors));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) {
          e.preventDefault();
          last.focus();
        }
      } else {
        if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', trapFocus);
    return () => document.removeEventListener('keydown', trapFocus);
  }, [open]);

  // Prevent body scroll while drawer is open
  useEffect(() => {
    if (!open) return;
    return lockBodyScroll();
  }, [open]);

  return (
    <>
      {/* Backdrop */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className={[
          'fixed inset-0 z-40 bg-gray-900/40 backdrop-blur-[2px] transition-opacity',
          'motion-reduce:transition-none',
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none',
        ].join(' ')}
      />

      {/* Panel — hidden from AT and keyboard when closed (WCAG 2.1.1 / 2.4.3) */}
      <div
        ref={panelRef}
        id="admin-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="관리자 메뉴"
        aria-hidden={!open}
        className={[
          'fixed inset-y-0 left-0 z-50 w-[280px] bg-[var(--card-surface)] flex flex-col',
          'shadow-[var(--shadow-drawer)]',
          'transition-transform motion-reduce:transition-none',
          open ? 'translate-x-0 visible' : '-translate-x-full invisible',
        ].join(' ')}
      >
        {/* Drawer header */}
        <div className="flex items-center justify-between px-4 h-[52px] border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2">
            <LayoutDashboard size={17} className="text-blue-500" aria-hidden="true" />
            <span className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">Teameet 운영</span>
            {/* [알파 감사 C] ops shell 역할 배지 — 알파 실측 지적(10px → 12px). */}
            {adminRoleLabel && (
              <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)] bg-[var(--blue50)] rounded-full px-2 py-0.5">
                {adminRoleLabel}
              </span>
            )}
          </div>
          <button
            ref={closeButtonRef}
            onClick={onClose}
            aria-label="메뉴 닫기"
            className="flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {/* Nav */}
        <nav className="tm-admin-sidebar-nav flex-1 py-2 overflow-y-auto" aria-label="주 메뉴">
          {navGroups.map((group, index) => (
            <div
              key={group.label ?? `nav-group-${index}`}
              role={group.label ? 'group' : undefined}
              aria-label={group.label}
            >
              {group.label && <NavGroupLabel label={group.label} />}
              {group.items.map((item, itemIndex) => {
                const active = isActive(item);
                const hasBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
                const subgroupStart =
                  item.subgroup && item.subgroup !== group.items[itemIndex - 1]?.subgroup
                    ? item.subgroup
                    : null;
                return (
                  <Fragment key={item.href}>
                  {subgroupStart && <NavSubgroupLabel label={subgroupStart} />}
                  <Link
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    aria-label={hasBadge && item.badgeAriaLabel ? `${item.label} (${item.badgeAriaLabel})` : undefined}
                    onClick={overlayLinkClick(item.href, pathname, onClose)}
                    className={sidebarLinkClass(active)}
                  >
                    <span
                      className={active ? 'text-blue-500' : item.tone === 'control' ? 'text-[var(--orange700)]' : 'text-[var(--text-muted)]'}
                      aria-hidden="true"
                    >
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                    {hasBadge && <NavBadge count={item.badgeCount!} />}
                  </Link>
                  </Fragment>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Footer */}
        <div className="px-4 py-4 border-t border-[var(--border)] shrink-0">
          {adminName && (
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-2 truncate">{adminName}</p>
          )}
          <Link
            href="/home"
            className="flex items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-muted)] hover:text-[var(--text-strong)] transition-colors min-h-[44px] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
          >
            <ChevronLeft size={14} aria-hidden="true" />
            서비스로 돌아가기
          </Link>
        </div>
      </div>
    </>
  );
}

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'teameet.admin.sidebarCollapsed';

// ── Shell ─────────────────────────────────────────────────────────────────
export function AdminShell(props: AdminShellProps) {
  return (
    <OverlayScopeContext.Provider value="tm-admin-scope">
      <AdminShellFrame {...props} />
    </OverlayScopeContext.Provider>
  );
}

function AdminShellFrame({ children, adminName, adminRoleLabel, canManageAdmins = false, canViewMetrics = false, wide = false }: AdminShellProps) {
  const pathname = usePathname();
  const isActive = useIsActive(pathname);
  const { data: pendingInquiries } = useV1AdminInquiriesPendingCount();
  const { data: pendingTeamMatchApplications } = useV1AdminTeamMatchPendingApplicationCount();
  const { data: pushSummary } = useAdminPushCampaignSummary();
  const badgeCounts: NavBadgeCounts = {
    inquiries: pendingInquiries?.count,
    teamMatchApplications: pendingTeamMatchApplications?.count,
    pushApprovals: pushSummary?.awaitingMyApproval,
  };
  const navGroups = buildNavGroups({ canManageAdmins, canViewMetrics }, badgeCounts);
  // 제목은 메뉴 노출과 무관하게 찾는다 — 주소로 직접 들어온 support 도 화면 제목은 "지표"로 보인다.
  const sectionLabel = useSectionLabel(pathname, { canManageAdmins, canViewMetrics: true });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  /** Ref for the hamburger button so focus can be restored when the drawer closes (WCAG 2.4.3) */
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1') {
        setSidebarCollapsed(true);
      }
    } catch (err) {
      console.warn('[admin-shell] sidebar state storage failed:', err);
    }
  }, []);

  const toggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? '1' : '0');
      } catch (err) {
        console.warn('[admin-shell] sidebar state storage failed:', err);
      }
      return next;
    });
  }, []);

  // ⌘K / Ctrl+K — 어드민 어디서든 전역 검색 팔레트를 연다
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  const openDrawer = useCallback(() => setDrawerOpen(true), []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  // Close drawer on route change
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  return (
    <div
      className={`tm-admin-shell min-h-screen bg-[var(--admin-canvas)] flex ${
        sidebarCollapsed ? '[--admin-sidebar-width:64px]' : '[--admin-sidebar-width:208px]'
      }`}
    >
      {/* ── Desktop sidebar (lg+) ─────────────────────────────────────────── */}
      <aside
        className="hidden lg:flex w-[var(--admin-sidebar-width)] min-h-screen bg-[var(--card-surface-muted)] border-r border-[var(--list-row-border)] flex-col fixed top-0 left-0 h-screen z-30 shrink-0 transition-[width] duration-150"
        aria-label="관리자 사이드바"
      >
        {/* Brand + collapse toggle (topbar와 하단 보더 높이 정렬) */}
        <div className={`border-b border-[var(--list-row-border)] flex items-center h-[var(--admin-topbar-h)] shrink-0 ${sidebarCollapsed ? 'justify-center px-2' : 'justify-between gap-2 px-4'}`}>
          <div className={`flex items-center gap-2 min-w-0 ${sidebarCollapsed ? 'hidden' : ''}`}>
            <LayoutDashboard size={18} className="text-blue-500 shrink-0" aria-hidden="true" />
            <span className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)] leading-tight whitespace-nowrap">Teameet 운영</span>
          </div>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? '사이드바 펼치기' : '사이드바 접기'}
            aria-pressed={sidebarCollapsed}
            title={sidebarCollapsed ? '사이드바 펼치기' : '사이드바 접기'}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            {sidebarCollapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
          </button>
        </div>

        {/* Nav (순수 내비 집중 — 전역 검색은 상단 Topbar로 이동) */}
        <nav className="tm-admin-sidebar-nav flex-1 overflow-y-auto py-2.5" aria-label="주 메뉴">
          {navGroups.map((group, index) => (
            <div
              key={group.label ?? `nav-group-${index}`}
              role={group.label ? 'group' : undefined}
              aria-label={group.label}
            >
              {!sidebarCollapsed && group.label && <NavGroupLabel label={group.label} />}
              {sidebarCollapsed && index > 0 && <div className="mx-3 my-2 border-t border-[var(--border)]" aria-hidden="true" />}
              {group.items.map((item, itemIndex) => (
                <Fragment key={item.href}>
                  {!sidebarCollapsed && item.subgroup && item.subgroup !== group.items[itemIndex - 1]?.subgroup && (
                    <NavSubgroupLabel label={item.subgroup} />
                  )}
                  <SidebarLink item={item} active={isActive(item)} collapsed={sidebarCollapsed} />
                </Fragment>
              ))}
            </div>
          ))}
        </nav>

        {/* Footer identity + back link */}
        <div className="px-4 py-3 border-t border-[var(--border)] shrink-0">
          {!sidebarCollapsed && adminName && (
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-1.5 truncate">{adminName}</p>
          )}
          <Link
            href="/home"
            aria-label={sidebarCollapsed ? '서비스로 돌아가기' : undefined}
            title={sidebarCollapsed ? '서비스로 돌아가기' : undefined}
            className={`flex items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-muted)] hover:text-[var(--text-strong)] transition-colors min-h-[40px] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded ${sidebarCollapsed ? 'justify-center' : ''}`}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            {!sidebarCollapsed && '서비스로 돌아가기'}
          </Link>
        </div>
      </aside>

      {/* ── Mobile off-canvas drawer (<lg) ────────────────────────────────── */}
      <div className="lg:hidden">
        <Drawer
          open={drawerOpen}
          onClose={closeDrawer}
          adminName={adminName}
          adminRoleLabel={adminRoleLabel}
          pathname={pathname}
          canManageAdmins={canManageAdmins}
          canViewMetrics={canViewMetrics}
          badgeCounts={badgeCounts}
          triggerRef={hamburgerRef}
        />
      </div>

      {/* ── Right column: sticky topbar + main ────────────────────────────── */}
      <div className="flex flex-col flex-1 min-w-0 lg:pl-[var(--admin-sidebar-width)] [--admin-sticky-top:var(--admin-topbar-h)] [--admin-gutter:1.25rem] xl:[--admin-gutter:1.5rem] transition-[padding] duration-150">
        {/* Sticky Topbar (<lg & lg+ 단일 landmark) */}
        <header className="sticky top-0 z-20 bg-[var(--card-surface)] border-b border-[var(--list-row-border)] h-[var(--admin-topbar-h)] flex items-center px-2 lg:px-[var(--admin-gutter)] gap-3">
          {/* Mobile (<lg) left/center/right */}
          <button
            ref={hamburgerRef}
            onClick={openDrawer}
            aria-label="메뉴 열기"
            aria-expanded={drawerOpen}
            aria-controls="admin-drawer"
            className="lg:hidden flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <Menu size={20} aria-hidden="true" />
          </button>
          <span className="lg:hidden flex-1 text-center text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">
            {sectionLabel}
          </span>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="전역 검색 열기"
            className="lg:hidden flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <Search size={19} aria-hidden="true" />
          </button>

          {/* Desktop (lg+) breadcrumb + centered ⌘K search + inquiries/identity */}
          <div className="hidden lg:flex items-center gap-2 min-w-0 shrink-0 text-[length:var(--font-size-label)]">
            <span className="text-[var(--text-muted)] font-medium">운영</span>
            <span className="text-[var(--border-strong)]" aria-hidden="true">/</span>
            <span className="font-semibold text-[var(--text-strong)] truncate">{sectionLabel}</span>
          </div>

          <div className="hidden lg:flex flex-1 justify-center min-w-0">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="전역 검색 열기 (Cmd+K)"
              className="group flex w-full max-w-[360px] items-center gap-2.5 h-[36px] rounded-xl border border-transparent bg-[var(--surface-soft)] px-3 text-[length:var(--font-size-label)] text-[var(--text-muted)] hover:bg-[var(--grey200)]/70 hover:text-[var(--text-body)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <Search size={14} className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--blue600)] transition-colors" aria-hidden="true" />
              <span className="flex-1 text-left truncate">회원·팀·대회·리그·매치 검색</span>
              <kbd className="rounded-md bg-[var(--card-surface)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)]">⌘K</kbd>
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-2 shrink-0">
            <Link
              href="/admin/inquiries"
              aria-label={
                badgeCounts.inquiries && badgeCounts.inquiries > 0
                  ? `문의 인박스 (미답변 ${badgeCounts.inquiries}건)`
                  : '문의 인박스'
              }
              title="문의 인박스"
              className="relative inline-flex h-[36px] w-[36px] items-center justify-center rounded-xl text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <MessageSquareText size={16} aria-hidden="true" />
              {typeof badgeCounts.inquiries === 'number' && badgeCounts.inquiries > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--red500)] text-[var(--static-white)] text-[length:var(--font-size-micro)] font-bold tabular-nums flex items-center justify-center">
                  {badgeCounts.inquiries > 99 ? '99+' : badgeCounts.inquiries}
                </span>
              )}
            </Link>
            {(adminName || adminRoleLabel) && (
              <div className="inline-flex items-center gap-2 h-[36px] rounded-full bg-[var(--surface-soft)]/70 pl-1.5 pr-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]">
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--grey900)] text-[var(--static-white)] text-[length:var(--font-size-micro)] font-bold">
                  {(adminName || adminRoleLabel || 'A').slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[140px] truncate">{adminName || adminRoleLabel}</span>
              </div>
            )}
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 px-[var(--admin-gutter)] py-5 md:py-6">
          <div className={`${wide ? 'max-w-[1440px]' : 'max-w-[1200px] xl:max-w-[1320px]'} mx-auto w-full`}>{children}</div>
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
