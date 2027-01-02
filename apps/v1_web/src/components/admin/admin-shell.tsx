'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useAdminPushCampaignSummary } from '@/hooks/use-admin-push-campaigns';
import { useV1AdminRegistrationsPendingCount } from '@/hooks/admin/use-v1-admin-tournaments';
import { useV1AdminInquiriesPendingCount, useV1AdminTeamMatchPendingApplicationCount } from '@/hooks/admin/use-v1-admin-moderation';
import { useOptionalTheme } from '@/components/providers/theme-provider';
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
  Bell,
  Plus,
  Sun,
  Moon,
} from 'lucide-react';
import { lockBodyScroll } from '@/lib/body-scroll-lock';
import './admin-density.css';
import { OverlayScopeContext } from '@/components/v1-ui/overlay-scope';

// ── Single-Axis Left Sidebar (5 Groups) + Action-Only Top Utility Bar ─────

const noopSubscribe = () => () => {};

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
      { label: '대시보드', href: '/admin', icon: <LayoutDashboard size={16} />, exact: true, keywords: '오늘 할 일 요약' },
      { label: '지표', href: '/admin/metrics', icon: <BarChart3 size={16} />, keywords: '통계 가입 활성 지표' },
    ],
  },
  {
    id: 'competitions',
    label: '대회·리그',
    defaultHref: '/admin/tournaments',
    items: [
      { label: '대회', href: '/admin/tournaments', icon: <Medal size={16} />, keywords: '토너먼트 대진 시상' },
      {
        label: '정규 리그',
        href: '/admin/league-matches',
        matchPrefixes: ['/admin/league-series'],
        icon: <ListOrdered size={16} />,
        keywords: 'TWL 리그 체계 승강 시즌',
      },
      { label: '대회·리그 현장 운영', href: '/admin/ops/tournaments', icon: <Activity size={16} />, keywords: '라이브 현장 보드 스태프' },
      {
        label: '구장',
        href: '/admin/venues',
        excludePrefixes: ['/admin/venues/bookings'],
        icon: <MapPin size={16} />,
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
        icon: <ClipboardCheck size={16} />,
        keywords: '입금 확인 참가 확정 명단 심사 취소 요청',
      },
      { label: '대관 예약', href: '/admin/venues/bookings', icon: <CalendarCheck size={16} />, keywords: '대관 승인 거절 취소 예약' },
      { label: '팀매치', href: '/admin/team-matches', icon: <Trophy size={16} />, keywords: '팀 매칭 신청 대기' },
    ],
  },
  {
    id: 'entities',
    label: '회원·팀·경기',
    defaultHref: '/admin/users',
    items: [
      { label: '회원', href: '/admin/users', icon: <Users size={16} />, keywords: '유저 계정 정지 차단' },
      { label: '팀', href: '/admin/teams', icon: <UsersRound size={16} />, keywords: '구단 보관 복구 팀장' },
      { label: '신고 누적 팀', href: '/admin/reports/teams', icon: <Flag size={16} />, keywords: '신고 비매너 제재' },
      { label: '매치', href: '/admin/matches', icon: <Swords size={16} />, keywords: '개인 매치 용병 경기' },
    ],
  },
  {
    id: 'ops',
    label: '민원·관제·설정',
    defaultHref: '/admin/inquiries',
    items: [
      { label: '문의', href: '/admin/inquiries', icon: <MessageSquareText size={16} />, keywords: 'CS 답변 신고 비회원' },
      { label: '콘텐츠', href: '/admin/content', icon: <Megaphone size={16} />, keywords: '공지 팝업 약관 광고' },
      { label: '모니터링', href: '/admin/monitoring', icon: <Gauge size={16} />, keywords: '에러 로그 푸시 SMS 실패 감사' },
      { label: '푸시 발송', href: '/admin/ops/push-send', icon: <Send size={16} />, subgroup: '제어 · 발송', tone: 'control', keywords: '알림 캠페인 승인' },
      { label: '경기 운영 플래그', href: '/admin/ops/operation-flags', icon: <Radio size={16} />, subgroup: '제어 · 발송', tone: 'control', keywords: '킬스위치 전광판 플래그' },
      { label: '설정', href: '/admin/settings', icon: <Settings size={16} />, subgroup: '시스템', keywords: '연동 후기 정책 사이트 정보' },
    ],
  },
];

const OWNER_NAV_ITEM: NavItem = {
  label: '관리자',
  href: '/admin/admins',
  icon: <ShieldCheck size={16} />,
  subgroup: '시스템',
  keywords: '권한 부여 회수 운영자',
};

const QUICK_ACTION_ITEMS: ReadonlyArray<{ label: string; description: string; href: string; icon: ReactNode }> = [
  { label: '새 대회 만들기', description: '토너먼트·단계형 대회 개설', href: '/admin/tournaments/new', icon: <Medal size={15} /> },
  { label: '새 정규 리그 만들기', description: '정규 리그·시즌 생성', href: '/admin/league-matches/new', icon: <ListOrdered size={15} /> },
  { label: '새 구장 등록', description: '대관 구장·코트 등록', href: '/admin/venues/new', icon: <MapPin size={15} /> },
  { label: '푸시 발송 작성', description: '운영 공지·대상 알림 발송', href: '/admin/ops/push-send', icon: <Send size={15} /> },
  { label: '공지·팝업 작성', description: '공지사항·홍보 팝업 관리', href: '/admin/content', icon: <Megaphone size={15} /> },
];

const OPS_ONLY_HREFS = new Set(['/admin/metrics', '/admin/ops/operation-flags']);
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'teameet.admin.sidebarCollapsed';

// ── Props ─────────────────────────────────────────────────────────────────
interface AdminShellProps {
  children: ReactNode;
  /** Admin display name shown in topbar identity pill & mobile drawer */
  adminName?: string;
  /** Role label shown next to brand e.g. "최고운영자" | "운영" | "지원" */
  adminRoleLabel?: string;
  /** When true the "관리자" nav item (/admin/admins) is rendered (owner only). */
  canManageAdmins?: boolean;
  /** false 이면 support 접근 불가 항목("지표" · "경기 운영 플래그")과 쓰기 빠른 작업을 숨긴다. */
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

function findSectionLabel(pathname: string, categories: NavCategory[]): string {
  for (const cat of categories) {
    const match = cat.items.find((item) => matchesNavItem(pathname, item));
    if (match) return match.label;
  }
  return '관리';
}

function NavGroupLabel({ label, first = false }: { label: string; first?: boolean }) {
  return (
    <p
      className={[
        'px-4 pb-1 leading-none text-[length:var(--font-size-micro)] font-bold tracking-wide text-[var(--text-caption)]',
        first ? 'pt-2' : 'mt-2.5 border-t border-[var(--border)] pt-3',
      ].join(' ')}
    >
      {label}
    </p>
  );
}

function NavSubgroupLabel({ label }: { label: string }) {
  return (
    <p className="mt-1.5 px-4 pt-1.5 pb-1 leading-none text-[length:var(--font-size-micro)] font-semibold text-[var(--text-caption)]">
      {label}
    </p>
  );
}

function NavBadge({ count }: { count: number }) {
  return (
    <span
      aria-hidden="true"
      className="ml-auto inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-[var(--static-blue)] px-1.5 text-[length:var(--font-size-micro)] font-semibold leading-none text-white tabular-nums"
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}

function sidebarLinkClass(active: boolean, collapsed = false, touch = false): string {
  return [
    'tm-admin-sidebar-link mx-2 flex items-center rounded-lg text-[length:var(--font-size-body-sm)] transition-colors',
    touch ? 'min-h-[44px] py-2' : 'min-h-[34px] py-1',
    collapsed ? 'justify-center px-2' : 'gap-2.5 px-2.5',
    'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]',
    active
      ? 'bg-[var(--blue50)] text-[var(--blue700)] font-semibold'
      : 'text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)]',
  ].join(' ');
}

function SidebarLink({ item, active, collapsed = false }: { item: NavItem; active: boolean; collapsed?: boolean }) {
  const hasBadge = typeof item.badgeCount === 'number' && item.badgeCount > 0;
  const accessibleName = hasBadge && item.badgeAriaLabel ? `${item.label} (${item.badgeAriaLabel})` : item.label;
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      aria-label={hasBadge && item.badgeAriaLabel ? accessibleName : collapsed ? item.label : undefined}
      title={collapsed ? accessibleName : undefined}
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
  isDark?: boolean;
  onToggleTheme?: () => void;
}

function Drawer({
  open,
  onClose,
  adminName,
  adminRoleLabel,
  pathname,
  categories,
  triggerRef,
  isDark = false,
  onToggleTheme,
}: DrawerProps) {
  useOverlayHistory({ open, onClose });
  const panelRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (open) {
      const rafId = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
      return () => window.cancelAnimationFrame(rafId);
    }
    if (wasOpen) {
      triggerRef.current?.focus();
    }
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
          {categories.map((category, catIdx) => (
            <div key={category.id} role="group" aria-label={category.label}>
              <NavGroupLabel label={category.label} first={catIdx === 0} />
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
                      className={sidebarLinkClass(active, false, true)}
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

        <div className="px-4 py-3 border-t border-[var(--border)] shrink-0 space-y-1">
          {adminName && (
            <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] mb-1 truncate">{adminName}</p>
          )}
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              className="flex w-full items-center gap-2 text-[length:var(--font-size-label)] text-[var(--text-muted)] hover:text-[var(--text-strong)] transition-colors min-h-[44px] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 rounded"
            >
              {isDark ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
              {isDark ? '라이트 모드로 전환' : '다크 모드로 전환'}
            </button>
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
  const theme = useOptionalTheme();
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const isDark = hydrated && theme?.effectiveTheme === 'dark';

  const { data: pendingRegistrations } = useV1AdminRegistrationsPendingCount();
  const { data: pendingInquiries } = useV1AdminInquiriesPendingCount();
  const { data: pendingTeamMatchApplications } = useV1AdminTeamMatchPendingApplicationCount();
  const { data: pushSummary } = useAdminPushCampaignSummary({ enabled: canViewMetrics });
  const pendingRegCount = pendingRegistrations?.count;
  const pendingInqCount = pendingInquiries?.count;
  const pendingTmCount = pendingTeamMatchApplications?.count;
  const pushApprovalsCount = canViewMetrics ? pushSummary?.awaitingMyApproval : 0;

  const categories = useMemo(
    () =>
      buildNavCategories(
        { canManageAdmins, canViewMetrics },
        {
          registrations: pendingRegCount,
          inquiries: pendingInqCount,
          teamMatchApplications: pendingTmCount,
          pushApprovals: pushApprovalsCount,
        },
      ),
    [canManageAdmins, canViewMetrics, pendingRegCount, pendingInqCount, pendingTmCount, pushApprovalsCount],
  );
  // 브레드크럼과 모바일 제목은 메뉴 권한 노출과 무관하게 전체 트리에서 찾는다(support 직접 접속 시 오표시 방지).
  const fullCategories = useMemo(
    () => buildNavCategories({ canManageAdmins: true, canViewMetrics: true }),
    [],
  );
  const activeCategory = findActiveCategory(pathname, fullCategories);
  const sectionLabel = findSectionLabel(pathname, fullCategories);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const quickMenuRef = useRef<HTMLDivElement>(null);
  const quickTriggerRef = useRef<HTMLButtonElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const notifTriggerRef = useRef<HTMLButtonElement>(null);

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
        setQuickMenuOpen(false);
        setNotifOpen(false);
        setPaletteOpen(true);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  // 공용 ESC 스택에 등록해 모달·드로어·검색 팔레트와 겹쳐 닫히지 않게 하고 트리거로 포커스를 복원한다.
  useTopmostEscape({
    open: quickMenuOpen,
    onEscape: () => {
      setQuickMenuOpen(false);
      quickTriggerRef.current?.focus();
    },
  });
  useTopmostEscape({
    open: notifOpen,
    onEscape: () => {
      setNotifOpen(false);
      notifTriggerRef.current?.focus();
    },
  });

  // 바깥 클릭(캡처 단계)으로 상단 액션 팝오버 닫기
  useEffect(() => {
    if (!quickMenuOpen && !notifOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (quickMenuOpen && quickMenuRef.current && target && !quickMenuRef.current.contains(target)) {
        setQuickMenuOpen(false);
      }
      if (notifOpen && notifRef.current && target && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    return () => document.removeEventListener('pointerdown', handlePointerDown, true);
  }, [quickMenuOpen, notifOpen]);

  const handleQuickMenuKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    if (items.length === 0) return;
    e.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? items.length - 1
          : index < 0
            ? 0
            : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next].focus();
  }, []);

  const openDrawer = useCallback(() => {
    setQuickMenuOpen(false);
    setNotifOpen(false);
    setDrawerOpen(true);
  }, []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  const openPalette = useCallback(() => {
    setQuickMenuOpen(false);
    setNotifOpen(false);
    setPaletteOpen(true);
  }, []);

  const toggleTheme = useCallback(() => {
    if (!theme) return;
    theme.setPreference(theme.effectiveTheme === 'dark' ? 'light' : 'dark');
  }, [theme]);

  useEffect(() => {
    setDrawerOpen(false);
    setQuickMenuOpen(false);
    setNotifOpen(false);
  }, [pathname]);

  const notificationItems = useMemo(() => {
    const list = [
      { label: '신청·입금 심사 대기', href: '/admin/registrations', count: badgeCounts.registrations ?? 0 },
      { label: '미답변 문의', href: '/admin/inquiries', count: badgeCounts.inquiries ?? 0 },
      { label: '팀매치 대기 신청', href: '/admin/team-matches', count: badgeCounts.teamMatchApplications ?? 0 },
    ];
    if (canViewMetrics) {
      list.push({ label: '푸시 발송 승인 대기', href: '/admin/ops/push-send', count: badgeCounts.pushApprovals ?? 0 });
    }
    return list;
  }, [
    canViewMetrics,
    badgeCounts.registrations,
    badgeCounts.inquiries,
    badgeCounts.teamMatchApplications,
    badgeCounts.pushApprovals,
  ]);
  const totalNotifications = notificationItems.reduce((sum, item) => sum + item.count, 0);

  return (
    <div
      className={`tm-admin-shell min-h-screen bg-[var(--admin-canvas)] flex flex-col ${
        sidebarCollapsed ? '[--admin-sidebar-width:64px]' : '[--admin-sidebar-width:224px]'
      } [--admin-sticky-top:var(--admin-topbar-h)] [--admin-gutter:1.25rem] xl:[--admin-gutter:1.5rem]`}
    >
      {/* ── Full-Height Desktop Left Sidebar (All 5 Domain Groups) ─────────── */}
      <aside
        className="hidden lg:flex w-[var(--admin-sidebar-width)] bg-[var(--card-surface)] border-r border-[var(--border)] flex-col fixed inset-y-0 left-0 z-30 shrink-0 transition-[width] duration-150"
        aria-label="관리자 사이드바"
      >
        {/* Sidebar Brand + Collapse Toggle */}
        <div
          className={`flex items-center h-[var(--admin-topbar-h)] border-b border-[var(--border)] shrink-0 ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3.5 gap-2'
          }`}
        >
          {!sidebarCollapsed && (
            <Link
              href="/admin"
              className="flex items-center gap-2 min-w-0 rounded-lg focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <LayoutDashboard size={18} className="text-blue-500 shrink-0" aria-hidden="true" />
              <span className="text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)] leading-tight whitespace-nowrap">
                Teameet 운영
              </span>
            </Link>
          )}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? '사이드바 펼치기' : '사이드바 접기'}
            title={sidebarCollapsed ? '사이드바 펼치기' : '사이드바 접기'}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-strong)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            {sidebarCollapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
          </button>
        </div>

        {/* All 5 Navigation Categories */}
        <nav className="tm-admin-sidebar-nav flex-1 overflow-y-auto py-2" aria-label="주 메뉴">
          {categories.map((category, catIdx) => (
            <div
              key={category.id}
              role="group"
              aria-label={category.label}
              className={sidebarCollapsed && catIdx > 0 ? 'mt-2 border-t border-[var(--border)] pt-2' : undefined}
            >
              {!sidebarCollapsed && <NavGroupLabel label={category.label} first={catIdx === 0} />}
              {category.items.map((item, itemIndex) => (
                <Fragment key={item.href}>
                  {!sidebarCollapsed && item.subgroup && item.subgroup !== category.items[itemIndex - 1]?.subgroup && (
                    <NavSubgroupLabel label={item.subgroup} />
                  )}
                  <SidebarLink item={item} active={matchesNavItem(pathname, item)} collapsed={sidebarCollapsed} />
                </Fragment>
              ))}
            </div>
          ))}
        </nav>

        {/* Footer back link */}
        <div className="px-3 py-2.5 border-t border-[var(--border)] shrink-0">
          <Link
            href="/home"
            aria-label={sidebarCollapsed ? '서비스로 돌아가기' : undefined}
            title={sidebarCollapsed ? '서비스로 돌아가기' : undefined}
            className={`flex items-center gap-2 text-[length:var(--font-size-caption)] text-[var(--text-muted)] hover:text-[var(--text-strong)] transition-colors min-h-[36px] px-1.5 rounded-lg focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2 ${sidebarCollapsed ? 'justify-center' : ''}`}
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
          isDark={isDark}
          onToggleTheme={theme ? toggleTheme : undefined}
        />
      </div>

      {/* ── Right Column: Action-Only Sticky Top Bar + Main Canvas ─────────── */}
      <div className="flex flex-col flex-1 min-w-0 lg:pl-[var(--admin-sidebar-width)]">
        <header className="sticky top-0 z-30 h-[var(--admin-topbar-h)] bg-[var(--card-surface)] border-b border-[var(--border)] flex items-center px-2 lg:px-5 gap-2 lg:gap-3 shrink-0">
          {/* Mobile (<lg): Hamburger + Left-aligned Section Title */}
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
          <span className="lg:hidden flex-1 pl-1 text-left text-[length:var(--font-size-body)] font-bold text-[var(--text-strong)] truncate">
            {sectionLabel}
          </span>

          {/* Desktop (lg+): Current Context Breadcrumb (Orientation Only — Not Nav Tabs) */}
          <div className="hidden lg:flex items-center gap-1.5 min-w-0 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            <span className="truncate">{activeCategory.label}</span>
            <ChevronRight size={13} className="shrink-0 opacity-60" aria-hidden="true" />
            <span className="font-semibold text-[var(--text-strong)] truncate">{sectionLabel}</span>
          </div>

          {/* Right Action Cluster: Search · Quick Create · Notifications · Theme · Profile */}
          <div className="flex items-center gap-1.5 lg:gap-2 lg:ml-auto shrink-0">
            {/* Mobile Search Icon */}
            <button
              type="button"
              onClick={openPalette}
              aria-label="전역 검색 열기"
              className="lg:hidden flex items-center justify-center w-[44px] h-[44px] rounded-lg text-[var(--text-muted)] hover:text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <Search size={19} aria-hidden="true" />
            </button>

            {/* Desktop Global Search (⌘K) */}
            <button
              type="button"
              onClick={openPalette}
              aria-label="전역 검색 열기 (Cmd+K)"
              className="hidden lg:flex group w-[220px] xl:w-[300px] items-center gap-2 h-[34px] rounded-lg border border-[var(--border)] bg-[var(--surface-soft)]/70 px-3 text-[length:var(--font-size-caption)] text-[var(--text-muted)] hover:bg-[var(--surface-soft)] hover:text-[var(--text-body)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
            >
              <Search size={14} className="shrink-0 text-[var(--text-muted)] group-hover:text-[var(--blue600)] transition-colors" aria-hidden="true" />
              <span className="flex-1 text-left truncate">메뉴·대회·리그·회원·예약 검색</span>
              <kbd className="rounded bg-[var(--card-surface)] px-1.5 py-0.5 text-[length:var(--font-size-micro)] font-semibold text-[var(--text-muted)] border border-[var(--border)]">
                ⌘K
              </kbd>
            </button>

            {/* Desktop Quick Actions (+ 빠른 작업, write-capable roles only) */}
            {canViewMetrics && (
              <div
                ref={quickMenuRef}
                className="relative hidden lg:block"
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setQuickMenuOpen(false);
                  }
                }}
              >
                <button
                  ref={quickTriggerRef}
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    setQuickMenuOpen((prev) => !prev);
                  }}
                  aria-expanded={quickMenuOpen}
                  aria-haspopup="menu"
                  className="inline-flex h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card-surface)] px-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
                >
                  <Plus size={14} aria-hidden="true" />
                  <span>빠른 작업</span>
                </button>
                {quickMenuOpen && (
                  <div
                    role="menu"
                    aria-label="빠른 작업"
                    onKeyDown={handleQuickMenuKeyDown}
                    className="absolute right-0 mt-1.5 w-[240px] rounded-xl border border-[var(--border)] bg-[var(--card-surface)] py-1.5 shadow-[var(--shadow-dropdown)] z-40"
                  >
                    {QUICK_ACTION_ITEMS.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        role="menuitem"
                        onClick={() => setQuickMenuOpen(false)}
                        className="flex items-start gap-2.5 px-3 py-2 text-left hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]"
                      >
                        <span className="mt-0.5 text-[var(--text-muted)] shrink-0" aria-hidden="true">
                          {item.icon}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]">
                            {item.label}
                          </span>
                          <span className="block text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                            {item.description}
                          </span>
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Notifications / Pending Action Queue Popover */}
            <div
              ref={notifRef}
              className="relative"
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setNotifOpen(false);
                }
              }}
            >
              <button
                ref={notifTriggerRef}
                type="button"
                onClick={() => {
                  setQuickMenuOpen(false);
                  setNotifOpen((prev) => !prev);
                }}
                aria-expanded={notifOpen}
                aria-haspopup="dialog"
                aria-label={totalNotifications > 0 ? `운영 알림 (대기 ${totalNotifications}건)` : '운영 알림'}
                title="운영 알림"
                className="relative inline-flex h-[44px] w-[44px] lg:h-[34px] lg:w-[34px] items-center justify-center rounded-lg text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                <Bell size={17} aria-hidden="true" />
                {totalNotifications > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-1 lg:-top-0.5 lg:-right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[var(--static-red)] text-[var(--static-white)] text-[length:var(--font-size-micro)] font-bold tabular-nums flex items-center justify-center"
                  >
                    {totalNotifications > 99 ? '99+' : totalNotifications}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  role="dialog"
                  aria-label="운영 알림"
                  className="absolute right-0 mt-1.5 w-[296px] max-w-[calc(100vw-16px)] rounded-xl border border-[var(--border)] bg-[var(--card-surface)] shadow-[var(--shadow-dropdown)] z-40 overflow-hidden"
                >
                  <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border)]">
                    <span className="text-[length:var(--font-size-caption)] font-bold text-[var(--text-strong)]">
                      처리 대기 알림
                    </span>
                    <span className="text-[length:var(--font-size-micro)] font-semibold tabular-nums text-[var(--text-muted)]">
                      {totalNotifications === 0 ? '모두 처리됨' : `총 ${totalNotifications}건`}
                    </span>
                  </div>
                  {totalNotifications === 0 && (
                    <p className="border-b border-[var(--border)] px-3.5 py-2 text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                      지금 바로 처리할 대기 알림이 없어요.
                    </p>
                  )}
                  <ul className="divide-y divide-[var(--border)]">
                    {notificationItems.map((item) => (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setNotifOpen(false)}
                          className="flex min-h-[44px] lg:min-h-0 items-center justify-between gap-2 px-3.5 py-2.5 text-[length:var(--font-size-caption)] text-[var(--text-strong)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]"
                        >
                          <span>{item.label}</span>
                          {item.count > 0 ? (
                            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[var(--blue50)] px-1.5 text-[length:var(--font-size-micro)] font-bold text-[var(--blue700)] tabular-nums">
                              {item.count > 99 ? '99+' : item.count}
                            </span>
                          ) : (
                            <span className="text-[length:var(--font-size-micro)] tabular-nums text-[var(--text-caption)]">
                              0건
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                  <div className="border-t border-[var(--border)]">
                    <Link
                      href="/admin/monitoring"
                      onClick={() => setNotifOpen(false)}
                      className="flex min-h-[44px] lg:min-h-0 items-center justify-between px-3.5 py-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--blue700)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-[-2px]"
                    >
                      <span>모니터링·장애 로그 보기</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              )}
            </div>

            {/* Theme Toggle (Light / Dark, hydration-safe) */}
            {theme && (
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={isDark ? '라이트 모드로 전환' : '다크 모드로 전환'}
                title={isDark ? '라이트 모드로 전환' : '다크 모드로 전환'}
                className="hidden lg:inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg text-[var(--text-body)] hover:bg-[var(--surface-soft)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
              >
                {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              </button>
            )}

            {/* Real-Name Identity Pill */}
            {(adminName || adminRoleLabel) && (
              <div
                title={adminName || adminRoleLabel}
                className="hidden lg:inline-flex items-center gap-2 h-[34px] rounded-full bg-[var(--surface-soft)] pl-1.5 pr-3 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--static-ink)] ring-1 ring-[var(--border)] text-[var(--static-white)] text-[length:var(--font-size-micro)] font-bold">
                  {(adminName || adminRoleLabel || 'A').slice(0, 1).toUpperCase()}
                </span>
                <span className="max-w-[150px] truncate">{adminName || adminRoleLabel}</span>
              </div>
            )}
          </div>
        </header>

        {/* Main content */}
        <main className="flex-1 px-[var(--admin-gutter)] py-5 md:py-6">
          <div className={`${wide ? 'max-w-[1440px]' : 'max-w-[1200px] xl:max-w-[1320px]'} mx-auto w-full`}>
            {children}
          </div>
        </main>
      </div>

      {paletteOpen ? (
        <CommandPalette open onClose={() => setPaletteOpen(false)} menuItems={paletteMenuItems} />
      ) : null}
    </div>
  );
}
