'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment, useEffect, useMemo, useRef, useState, useCallback, type ReactNode } from 'react';
import { useAdminPushCampaignSummary } from '@/hooks/use-admin-push-campaigns';
import { useV1AdminRegistrationsPendingCount } from '@/hooks/admin/use-v1-admin-tournaments';
import { useV1AdminInquiriesPendingCount, useV1AdminTeamMatchPendingApplicationCount } from '@/hooks/admin/use-v1-admin-moderation';
import { useOverlayHistory } from '@/components/v1-ui/use-overlay-history';
import { useTopmostEscape } from '@/components/v1-ui/use-topmost-escape';
import { overlayLinkClick } from '@/lib/overlay-history';
import { CommandPalette, type CommandPaletteMenuItem } from './command-palette';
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
  CalendarCheck,
  ClipboardCheck,
  Flag,
  Star,
} from 'lucide-react';
import { lockBodyScroll } from '@/lib/body-scroll-lock';
import './admin-density.css';
import { OverlayScopeContext } from '@/components/v1-ui/overlay-scope';

// ── KRDS 5-Group Top GNB + Contextual 224px LNB IA (Task 206 Level 2) ─────

interface NavItem {
  label: string;
  href: string;
  icon: ReactNode;
  exact?: boolean;
  /** 추가 active 경로 접두사 (예: 정규 리그가 /admin/league-series/* 포함) */
  matchPrefixes?: ReadonlyArray<string>;
  /** active 제외 접두사 (예: 구장이 /admin/venues/bookings 제외) */
  excludePrefixes?: ReadonlyArray<string>;
  badgeCount?: number;
  badgeAriaLabel?: string;
  subgroup?: string;
  tone?: 'control';
  keywords?: string;
}

interface NavCategory {
  id: 'home' | 'competitions' | 'intake' | 'entities' | 'ops';
  label: string;
  defaultHref: string;
  items: NavItem[];
}

const BASE_NAV_CATEGORIES: NavCategory[] = [
  {
    id: 'home',
    label: '업무 홈',
    defaultHref: '/admin',
    items: [
      { label: '대시보드', href: '/admin', icon: <LayoutDashboard size={17} />, exact: true, keywords: '오늘 할 일 요약' },
      { label: '지표', href: '/admin/metrics', icon: <BarChart3 size={17} />, keywords: '통계 가입 활성 지표' },
    ],
  },
  {
    id: 'competitions',
    label: '대회·리그',
    defaultHref: '/admin/tournaments',
    items: [
      { label: '대회', href: '/admin/tournaments', icon: <Medal size={17} />, keywords: '토너먼트 대진 시상' },
      {
        label: '정규 리그',
        href: '/admin/league-matches',
        matchPrefixes: ['/admin/league-series'],
        icon: <ListOrdered size={17} />,
        keywords: 'TWL 리그 체계 승강 시즌',
      },
      { label: '대회·리그 현장 운영', href: '/admin/ops/tournaments', icon: <Activity size={17} />, keywords: '라이브 현장 보드 스태프' },
      {
        label: '구장',
        href: '/admin/venues',
        excludePrefixes: ['/admin/venues/bookings'],
        icon: <MapPin size={17} />,
        keywords: '풋살장 코트 구장주 등록',
      },
    ],
  },
  {
    id: 'intake',
    label: '신청·예약',
    defaultHref: '/admin/registrations',
    items: [
      {
        label: '신청·입금 심사',
        href: '/admin/registrations',
        icon: <ClipboardCheck size={17} />,
        keywords: '입금 확인 참가 확정 명단 심사 취소 요청',
      },
      { label: '대관 예약', href: '/admin/venues/bookings', icon: <CalendarCheck size={17} />, keywords: '대관 승인 거절 취소 예약' },
      { label: '팀매치', href: '/admin/team-matches', icon: <Trophy size={17} />, keywords: '팀 매칭 신청 대기' },
    ],
  },
  {
    id: 'entities',
    label: '회원·팀·경기',
    defaultHref: '/admin/users',
    items: [
      { label: '회원', href: '/admin/users', icon: <Users size={17} />, keywords: '유저 계정 정지 차단' },
      { label: '팀', href: '/admin/teams', icon: <UsersRound size={17} />, keywords: '구단 보관 복구 팀장' },
      { label: '신고 누적 팀', href: '/admin/reports/teams', icon: <Flag size={17} />, keywords: '신고 비매너 제재' },
      { label: '매치', href: '/admin/matches', icon: <Swords size={17} />, keywords: '개인 매치 용병 경기' },
    ],
  },
  {
    id: 'ops',
    label: '민원·관제·설정',
    defaultHref: '/admin/inquiries',
    items: [
      { label: '문의', href: '/admin/inquiries', icon: <MessageSquareText size={17} />, keywords: 'CS 답변 신고 비회원' },
      { label: '콘텐츠', href: '/admin/content', icon: <Megaphone size={17} />, keywords: '공지 팝업 약관 광고' },
      { label: '모니터링', href: '/admin/monitoring', icon: <Gauge size={17} />, keywords: '에러 로그 푸시 SMS 실패 감사' },
      { label: '푸시 발송', href: '/admin/ops/push-send', icon: <Send size={17} />, subgroup: '제어 · 발송', tone: 'control', keywords: '알림 캠페인 승인' },
      { label: '경기 운영 플래그', href: '/admin/ops/operation-flags', icon: <Radio size={17} />, subgroup: '제어 · 발송', tone: 'control', keywords: '킬스위치 전광판 플래그' },
      { label: '설정', href: '/admin/settings', icon: <Settings size={17} />, subgroup: '시스템', keywords: '연동 후기 정책 사이트 정보' },
    ],
  },
];

const OWNER_NAV_ITEM: NavItem = {
  label: '관리자',
  href: '/admin/admins',
  icon: <ShieldCheck size={17} />,
  subgroup: '시스템',
  keywords: '권한 부여 회수 운영자',
};

const OPS_ONLY_HREFS = new Set(['/admin/metrics', '/admin/ops/operation-flags']);
const DEFAULT_PINNED_HREFS = ['/admin/registrations', '/admin/tournaments', '/admin/venues/bookings', '/admin/inquiries'];
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'teameet.admin.sidebarCollapsed';
const PINNED_NAV_STORAGE_KEY = 'teameet.admin.pinnedNav';

// ── Props ─────────────────────────────────────────────────────────────────
interface AdminShellProps {
  children: ReactNode;
  /** Admin display name shown in topbar identity pill & mobile drawer */
  adminName?: string;
  /** Role label shown next to brand e.g. "최고관리자" | "운영" | "지원" */
  adminRoleLabel?: string;
  /** When true the "관리자" nav item (/admin/admins) is rendered (owner only). */
  canManageAdmins?: boolean;
  /** false 이면 support 접근 불가 항목("지표" · "경기 운영 플래그")을 숨긴다. */
  canViewMetrics?: boolean;
  /** 표가 넓은 화면(대진 관리 등)에서 본문 폭 상한을 푼다. */
  wide?: boolean;
}

type NavBadgeCounts = {
  registrations?: number;
  inquiries?: number;
  teamMatchApplications?: number;
  pushApprovals?: number;
};
type NavAccess = { canManageAdmins: boolean; canViewMetrics: boolean };

// ── Helpers ───────────────────────────────────────────────────────────────
function matchesNavItem(pathname: string, item: NavItem): boolean {
  if (item.excludePrefixes?.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return false;
  }
  if (item.exact) return pathname === item.href;
  if (pathname === item.href || pathname.startsWith(`${item.href}/`)) return true;
  if (item.matchPrefixes?.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    return true;
  }
  return false;
}

function buildNavCategories({ canManageAdmins, canViewMetrics }: NavAccess, counts: NavBadgeCounts = {}): NavCategory[] {
  const badges: Record<string, { count?: number; label: (count: number) => string }> = {
    '/admin/registrations': { count: counts.registrations, label: (n) => `미승인 신청 ${n}건` },
    '/admin/inquiries': { count: counts.inquiries, label: (n) => `미확인 문의 ${n}건` },
    '/admin/team-matches': { count: counts.teamMatchApplications, label: (n) => `대기 신청 ${n}건` },
    '/admin/ops/push-send': { count: counts.pushApprovals, label: (n) => `내 승인 대기 ${n}건` },
  };
  return BASE_NAV_CATEGORIES.map((category) => {
    const items = category.items
      .filter((item) => canViewMetrics || !OPS_ONLY_HREFS.has(item.href))
      .map((item) => {
        const badge = badges[item.href];
        return badge && typeof badge.count === 'number' && badge.count > 0
          ? { ...item, badgeCount: badge.count, badgeAriaLabel: badge.label(badge.count) }
          : item;
      });
    return category.id === 'ops' && canManageAdmins
      ? { ...category, items: [...items, OWNER_NAV_ITEM] }
      : { ...category, items };
  });
}

function findActiveCategory(pathname: string, categories: NavCategory[]): NavCategory {
  const matched = categories.find((cat) => cat.items.some((item) => matchesNavItem(pathname, item)));
  return matched ?? categories[0];
}

function categoryBadgeCount(category: NavCategory): number {
  return category.items.reduce((sum, item) => sum + (item.badgeCount ?? 0), 0);
}

function useSectionLabel(pathname: string, access: NavAccess): string {
  const categories = buildNavCategories(access);
  for (const cat of categories) {
    const match = cat.items.find((item) => matchesNavItem(pathname, item));
    if (match) return match.label;
  }
  return '관리';
}

function NavGroupLabel({ label }: { label: string }) {
  return (
    <p className="px-4 pt-3 pb-1.5 leading-none text-[length:var(--font-size-caption)] font-bold tracking-wide text-[var(--text-caption)]">
      {label}
    </p>
  );
}

function NavSubgroupLabel({ label }: { label: string }) {
  return (
    <p className="mt-2 border-t border-[var(--border)] px-4 pt-2.5 pb-1 leading-none text-[length:var(--font-size-micro)] font-semibold text-[var(--text-caption)]">
      {label}
    </p>
  );
}

function NavBadge({ count }: { count: number }) {
  return (
    <span
      aria-hidden="true"
      className="ml-auto inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[var(--static-blue)] px-1.5 text-[length:var(--font-size-micro)] font-semibold leading-none text-white tabular-nums"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function sidebarLinkClass(active: boolean, collapsed = false): string {
  return [
    'tm-admin-sidebar-link mx-2 flex min-h-[38px] items-center rounded-lg py-1.5 text-[length:var(--font-size-body-sm)] transition-colors',
    collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5',
    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
    active
      ? 'bg-[var(--blue50)] text-[var(--blue700)] font-semibold'
      : 'text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)]',
  ].join(' ');
}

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
      {!collapsed && <span className="truncate">{item.label}</span>}
      {!collapsed && hasBadge && <NavBadge count={item.badgeCount!} />}
    </Link>
  );
}

// ── Off-canvas drawer (mobile < lg) ───────────────────────────────────────
interface DrawerProps {
  open: boolean;
  onClose: () => void;
  adminName?: string;
  adminRoleLabel?: string;
  pathname: string;
  categories: NavCategory[];
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

function Drawer({
  open,
  onClose,
  adminName,
  adminRoleLabel,
  pathname,
  categories,
  triggerRef,
}: DrawerProps) {
  useOverlayHistory({ open, onClose });
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      const id = setTimeout(() => closeButtonRef.current?.focus(), 50);
      return () => clearTimeout(id);
    }
    triggerRef.current?.focus();
  }, [open, triggerRef]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (open) panel.removeAttribute('inert');
    else panel.setAttribute('inert', '');
  }, [open]);

  useTopmostEscape({ open, onEscape: onClose });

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
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', trapFocus);
    return () => document.removeEventListener('keydown', trapFocus);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    return lockBodyScroll();
  }, [open]);

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className={[
          'fixed inset-0 z-40 bg-gray-900/40 backdrop-blur-[2px] transition-opacity',
          'motion-reduce:transition-none',
          open ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none',
        ].join(' ')}
      />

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
        <div className="flex items-center justify-between px-4 h-[52px] border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2">
            <LayoutDashboard size={17} className="text-blue-500" aria-hidden="true" />
            <span className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)]">Teameet 운영</span>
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

        <nav className="tm-admin-sidebar-nav flex-1 py-2 overflow-y-auto" aria-label="주 메뉴">
          {categories.map((category) => (
            <div key={category.id} role="group" aria-label={category.label}>
              <NavGroupLabel label={category.label} />
              {category.items.map((item, itemIndex) => {
                const active = matchesNavItem(pathname, item);
                const hasBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
                const subgroupStart =
                  item.subgroup && item.subgroup !== category.items[itemIndex - 1]?.subgroup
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

// ── Shell ─────────────────────────────────────────────────────────────────
export function AdminShell(props: AdminShellProps) {
  return (
    <OverlayScopeContext.Provider value="tm-admin-scope">
      <AdminShellFrame {...props} />
    </OverlayScopeContext.Provider>
  );
}

function AdminShellFrame({
  children,
  adminName,
  adminRoleLabel,
  canManageAdmins = false,
  canViewMetrics = false,
  wide = false,
}: AdminShellProps) {
  const pathname = usePathname();
  const { data: pendingRegistrations } = useV1AdminRegistrationsPendingCount();
  const { data: pendingInquiries } = useV1AdminInquiriesPendingCount();
  const { data: pendingTeamMatchApplications } = useV1AdminTeamMatchPendingApplicationCount();
  const { data: pushSummary } = useAdminPushCampaignSummary();
  const badgeCounts: NavBadgeCounts = {
    registrations: pendingRegistrations?.count,
    inquiries: pendingInquiries?.count,
    teamMatchApplications: pendingTeamMatchApplications?.count,
    pushApprovals: pushSummary?.awaitingMyApproval,
  };
  const categories = buildNavCategories({ canManageAdmins, canViewMetrics }, badgeCounts);
  const activeCategory = findActiveCategory(pathname, categories);
  // 제목은 메뉴 노출과 무관하게 찾는다 — 주소로 직접 들어온 support 도 화면 제목은 "지표"로 보인다.
  const sectionLabel = useSectionLabel(pathname, { canManageAdmins, canViewMetrics: true });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [pinnedHrefs, setPinnedHrefs] = useState<string[]>(DEFAULT_PINNED_HREFS);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1') {
        setSidebarCollapsed(true);
      }
      const rawPins = window.localStorage.getItem(PINNED_NAV_STORAGE_KEY);
      if (rawPins) {
        const parsed: unknown = JSON.parse(rawPins);
        if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) {
          setPinnedHrefs(parsed);
        }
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

  const allItems = useMemo(() => categories.flatMap((cat) => cat.items), [categories]);

  const pinnedItems = useMemo(
    () =>
      pinnedHrefs
        .map((href) => allItems.find((item) => item.href === href))
        .filter((item): item is NavItem => Boolean(item)),
    [allItems, pinnedHrefs],
  );

  const togglePin = useCallback(
    (href: string) => {
      const validHrefSet = new Set(allItems.map((item) => item.href));
      setPinnedHrefs((prev) => {
        const valid = prev.filter((item) => validHrefSet.has(item));
        const next = valid.includes(href)
          ? valid.filter((item) => item !== href)
          : [href, ...valid].slice(0, 6);
        try {
          window.localStorage.setItem(PINNED_NAV_STORAGE_KEY, JSON.stringify(next));
        } catch (err) {
          console.warn('[admin-shell] pinned nav storage failed:', err);
        }
        return next;
      });
    },
    [allItems],
  );

  const paletteMenuItems = useMemo<CommandPaletteMenuItem[]>(
    () =>
      categories.flatMap((cat) =>
        cat.items.map((item) => ({
          label: item.label,
          href: item.href,
          category: cat.label,
          keywords: item.keywords,
        })),
      ),
    [categories],
  );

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

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  const currentItem = allItems.find((item) => matchesNavItem(pathname, item));
  const currentPinned = currentItem ? pinnedHrefs.includes(currentItem.href) : false;

  return (
    <div
      className={`tm-admin-shell min-h-screen bg-[var(--admin-canvas)] flex flex-col ${
        sidebarCollapsed ? '[--admin-sidebar-width:64px]' : '[--admin-sidebar-width:224px]'
      } [--admin-sticky-top:var(--admin-topbar-h)] [--admin-gutter:1.25rem] xl:[--admin-gutter:1.5rem]`}
    >
      {/* ── Sticky Full-Width Top GNB (KRDS 5-Group Bar) ──────────────────── */}
      <header className="sticky top-0 z-30 h-[var(--admin-topbar-h)] bg-[var(--card-surface)] border-b border-[var(--border)] flex items-center px-2 lg:px-4 gap-2 lg:gap-4 shrink-0">
        {/* Mobile (<lg) hamburger + title + search */}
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

        {/* Desktop (lg+) Brand + Sidebar Toggle */}
        <div className="hidden lg:flex items-center justify-between gap-2 w-auto xl:w-[208px] shrink-0">
          <Link
            href="/admin"
            className="flex items-center gap-2 min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <LayoutDashboard size={18} className="text-blue-500 shrink-0" aria-hidden="true" />
            <span className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)] leading-tight whitespace-nowrap">
              Teameet 운영
            </span>
          </Link>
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

        {/* Desktop (lg+) 5-Category Top GNB */}
        <nav
          aria-label="업무 대분류"
          className="tm-admin-sidebar-nav hidden lg:flex items-stretch h-full gap-1 overflow-x-auto"
        >
          {categories.map((cat) => {
            const isCatActive = cat.id === activeCategory.id;
            const catCount = categoryBadgeCount(cat);
            return (
              <Link
                key={cat.id}
                href={cat.defaultHref}
                aria-current={isCatActive ? 'true' : undefined}
                aria-label={catCount > 0 ? `${cat.label} (${catCount}건)` : undefined}
                className={[
                  'tm-admin-sidebar-link relative inline-flex items-center gap-1.5 px-3 text-[length:var(--font-size-body-sm)] whitespace-nowrap transition-colors',
                  'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
                  isCatActive
                    ? 'font-bold text-[var(--blue700)] after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:bg-[var(--blue500)]'
                    : 'font-medium text-[var(--text-muted)] hover:text-[var(--text-strong)]',
                ].join(' ')}
              >
                <span>{cat.label}</span>
                {catCount > 0 ? (
                  <span
                    aria-hidden="true"
                    className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--static-blue)] px-1.5 text-[length:var(--font-size-micro)] font-bold leading-none text-white tabular-nums"
                  >
                    {catCount > 99 ? '99+' : catCount}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>

        {/* Desktop (lg+) Search + Inquiries + Real-Name Identity */}
        <div className="hidden lg:flex items-center gap-2 ml-auto shrink-0">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="전역 검색 열기 (Cmd+K)"
            className="group flex w-[152px] xl:w-[236px] 2xl:w-[280px] items-center gap-2 h-[34px] rounded-lg border border-[var(--border)] bg-[var(--surface-soft)]/70 px-2.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-body)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <Search size={14} className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--blue600)] transition-colors" aria-hidden="true" />
            <span className="flex-1 text-left truncate">메뉴·대회·회원·예약 검색</span>
            <kbd className="rounded bg-[var(--card-surface)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)] border border-[var(--border)]">
              ⌘K
            </kbd>
          </button>

          <Link
            href="/admin/inquiries"
            aria-label={
              badgeCounts.inquiries && badgeCounts.inquiries > 0
                ? `문의 인박스 (미답변 ${badgeCounts.inquiries}건)`
                : '문의 인박스'
            }
            title="문의 인박스"
            className="relative inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            <MessageSquareText size={16} aria-hidden="true" />
            {typeof badgeCounts.inquiries === 'number' && badgeCounts.inquiries > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--red500)] text-[var(--static-white)] text-[length:var(--font-size-micro)] font-bold tabular-nums flex items-center justify-center">
                {badgeCounts.inquiries > 99 ? '99+' : badgeCounts.inquiries}
              </span>
            )}
          </Link>

          {(adminName || adminRoleLabel) && (
            <div className="inline-flex items-center gap-2 h-[34px] rounded-full bg-[var(--surface-soft)] pl-1.5 pr-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--static-ink)] text-[var(--static-white)] text-[length:var(--font-size-micro)] font-bold">
                {(adminName || adminRoleLabel || 'A').slice(0, 1).toUpperCase()}
              </span>
              <span className="max-w-[150px] truncate">{adminName || adminRoleLabel}</span>
            </div>
          )}
        </div>
      </header>

      {/* ── Body Row: Contextual 224px LNB + Main Canvas ──────────────────── */}
      <div className="flex flex-1 min-w-0">
        {/* Desktop Contextual Sidebar (lg+) */}
        <aside
          className="hidden lg:flex w-[var(--admin-sidebar-width)] bg-[var(--card-surface)] border-r border-[var(--border)] flex-col fixed top-[var(--admin-topbar-h)] left-0 bottom-0 z-20 shrink-0 transition-[width] duration-150"
          aria-label="관리자 사이드바"
        >
          <nav className="tm-admin-sidebar-nav flex-1 overflow-y-auto py-3" aria-label="주 메뉴">
            <div role="group" aria-label={activeCategory.label}>
              {!sidebarCollapsed && <NavGroupLabel label={activeCategory.label} />}
              {activeCategory.items.map((item, itemIndex) => (
                <Fragment key={item.href}>
                  {!sidebarCollapsed && item.subgroup && item.subgroup !== activeCategory.items[itemIndex - 1]?.subgroup && (
                    <NavSubgroupLabel label={item.subgroup} />
                  )}
                  <SidebarLink item={item} active={matchesNavItem(pathname, item)} collapsed={sidebarCollapsed} />
                </Fragment>
              ))}
            </div>

            {!sidebarCollapsed && (pinnedItems.length > 0 || currentItem) && (
              <div className="mt-4 pt-3 border-t border-[var(--border)]" role="group" aria-label="자주 찾는 업무">
                <div className="flex items-center justify-between px-4 pb-1.5">
                  <p className="inline-flex items-center gap-1 leading-none text-[length:var(--font-size-caption)] font-bold text-[var(--text-caption)]">
                    <Star size={11} aria-hidden="true" />
                    자주 찾는 업무
                  </p>
                  {currentItem ? (
                    <button
                      type="button"
                      onClick={() => togglePin(currentItem.href)}
                      className="text-[length:var(--font-size-micro)] font-semibold text-[var(--blue700)] hover:underline"
                    >
                      {currentPinned ? '고정 해제' : '현재 고정'}
                    </button>
                  ) : null}
                </div>
                {pinnedItems.length === 0 ? (
                  <p className="px-4 py-1.5 text-[length:var(--font-size-micro)] text-[var(--text-caption)]">
                    고정한 업무가 없어요.
                  </p>
                ) : (
                  pinnedItems.map((item) => {
                    const hasBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
                    return (
                    <Link
                      key={`pin-${item.href}`}
                      href={item.href}
                      aria-label={hasBadge && item.badgeAriaLabel ? `${item.label} (${item.badgeAriaLabel})` : undefined}
                      className="tm-admin-sidebar-link mx-2 flex min-h-[34px] items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors"
                    >
                      <span className="truncate">{item.label}</span>
                      {hasBadge ? (
                        <span aria-hidden="true" className="text-[length:var(--font-size-micro)] font-bold text-[var(--blue700)] tabular-nums">
                          {item.badgeCount}
                        </span>
                      ) : (
                        <ChevronRight size={12} className="shrink-0 opacity-50" aria-hidden="true" />
                      )}
                    </Link>
                    );
                  })
                )}
              </div>
            )}
          </nav>

          {/* Footer back link */}
          <div className="px-4 py-3 border-t border-[var(--border)] shrink-0">
            <Link
              href="/home"
              aria-label={sidebarCollapsed ? '서비스로 돌아가기' : undefined}
              title={sidebarCollapsed ? '서비스로 돌아가기' : undefined}
              className={`flex items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-muted)] hover:text-[var(--text-strong)] transition-colors min-h-[38px] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded ${sidebarCollapsed ? 'justify-center' : ''}`}
            >
              <ChevronLeft size={14} aria-hidden="true" />
              {!sidebarCollapsed && '서비스로 돌아가기'}
            </Link>
          </div>
        </aside>

        {/* Mobile off-canvas drawer (<lg) */}
        <div className="lg:hidden">
          <Drawer
            open={drawerOpen}
            onClose={closeDrawer}
            adminName={adminName}
            adminRoleLabel={adminRoleLabel}
            pathname={pathname}
            categories={categories}
            triggerRef={hamburgerRef}
          />
        </div>

        {/* Main content column */}
        <div className="flex flex-col flex-1 min-w-0 lg:pl-[var(--admin-sidebar-width)] transition-[padding] duration-150">
          <main className="flex-1 px-[var(--admin-gutter)] py-5 md:py-6">
            <div className={`${wide ? 'max-w-[1440px]' : 'max-w-[1200px] xl:max-w-[1320px]'} mx-auto w-full`}>
              {children}
            </div>
          </main>
        </div>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} menuItems={paletteMenuItems} />
    </div>
  );
}
