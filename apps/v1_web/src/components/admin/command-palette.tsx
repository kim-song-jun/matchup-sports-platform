'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  CalendarCheck,
  CalendarDays,
  Compass,
  ListOrdered,
  MapPin,
  Medal,
  MessageSquareText,
  Search,
  Shield,
  Trophy,
  User,
} from 'lucide-react';
import { useV1AdminGlobalSearch } from '@/hooks/admin/use-v1-admin-console';
import { useModalA11y } from '@/components/v1-ui/use-modal-a11y';
import { closeOverlayThenNavigate } from '@/lib/overlay-history';
import { tournamentStatusLabel } from '@/lib/v1-status-labels';
import { BOOKING_STATUS_LABEL, type RentalBookingStatus } from '@/types/rental';
import { AdminInquiryStatusPill, AdminLeagueStatePill, AdminStatusPill } from './admin-status-pill';
import type { V1InquiryCategory, V1InquiryStatus } from '@/types/api';

/**
 * 어드민 전역 검색 팔레트 (⌘K / Ctrl+K) —
 * 메뉴 바로가기(즉시 필터) + 회원·팀·대회·리그·매치·팀매치·구장·대관 예약·문의를 한 입력에서 찾는다.
 */

export interface CommandPaletteMenuItem {
  label: string;
  href: string;
  category: string;
  keywords?: string;
}

/** 어드민 셸 밖(`/admin/live/*` 현장 브리지 등)에서도 ⌘K 메뉴 이동을 공유하는 기본 목록. */
export const DEFAULT_ADMIN_COMMAND_MENU_ITEMS: ReadonlyArray<CommandPaletteMenuItem> = [
  { label: '대시보드', href: '/admin', category: '업무 홈', keywords: '오늘 할 일 요약' },
  { label: '지표', href: '/admin/metrics', category: '업무 홈', keywords: '통계 가입 활성 지표' },
  { label: '대회', href: '/admin/tournaments', category: '대회·리그', keywords: '토너먼트 대진 시상' },
  { label: '정규 리그', href: '/admin/league-matches', category: '대회·리그', keywords: 'TWL 리그 체계 승강 시즌' },
  { label: '대회·리그 현장 운영', href: '/admin/ops/tournaments', category: '대회·리그', keywords: '라이브 현장 보드 스태프' },
  { label: '구장', href: '/admin/venues', category: '대회·리그', keywords: '풋살장 코트 구장주 등록' },
  { label: '신청·입금 심사', href: '/admin/registrations', category: '신청·예약', keywords: '입금 확인 참가 확정 명단 심사' },
  { label: '대관 예약', href: '/admin/venues/bookings', category: '신청·예약', keywords: '대관 승인 거절 취소 예약' },
  { label: '팀매치', href: '/admin/team-matches', category: '신청·예약', keywords: '팀 매칭 신청 대기' },
  { label: '회원', href: '/admin/users', category: '회원·팀·경기', keywords: '유저 계정 정지 차단' },
  { label: '팀', href: '/admin/teams', category: '회원·팀·경기', keywords: '구단 보관 복구 팀장' },
  { label: '신고 누적 팀', href: '/admin/reports/teams', category: '회원·팀·경기', keywords: '신고 비매너 제재' },
  { label: '매치', href: '/admin/matches', category: '회원·팀·경기', keywords: '개인 매치 용병 경기' },
  { label: '문의', href: '/admin/inquiries', category: '민원·관제·설정', keywords: 'CS 답변 신고 비회원' },
  { label: '콘텐츠', href: '/admin/content', category: '민원·관제·설정', keywords: '공지 팝업 약관 광고' },
  { label: '모니터링', href: '/admin/monitoring', category: '민원·관제·설정', keywords: '에러 로그 푸시 SMS 실패 감사' },
  { label: '푸시 발송', href: '/admin/ops/push-send', category: '민원·관제·설정', keywords: '알림 캠페인 승인' },
  { label: '경기 운영 플래그', href: '/admin/ops/operation-flags', category: '민원·관제·설정', keywords: '킬스위치 전광판 플래그' },
  { label: '설정', href: '/admin/settings', category: '민원·관제·설정', keywords: '연동 후기 정책 사이트 정보' },
];

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  menuItems?: ReadonlyArray<CommandPaletteMenuItem>;
}

type PaletteGroup =
  | '메뉴'
  | '회원'
  | '팀'
  | '대회'
  | '리그'
  | '매치'
  | '팀매치'
  | '구장'
  | '대관 예약'
  | '문의';

interface PaletteItem {
  key: string;
  group: PaletteGroup;
  label: string;
  sublabel: string | null;
  status?: string;
  /** 상태 알약 기본 말과 다를 때만(대회 `closed` = '접수 마감', 대관 예약 등) */
  statusLabel?: string;
  href: string;
}

const SEARCH_DEBOUNCE_MS = 300;

const INQUIRY_STATUS_LABELS: Record<V1InquiryStatus, string> = {
  received: '접수',
  reviewing: '검토 중',
  answered: '답변 완료',
  closed: '종결',
};

const INQUIRY_CATEGORY_LABELS: Record<V1InquiryCategory, string> = {
  account: '계정',
  match: '매치',
  team: '팀',
  tournament: '대회',
  payment_refund: '결제/환불',
  report: '신고',
  other: '기타',
  tournament_hosting: '대회 개설',
  partnership: '제휴',
};

const GROUP_ICON: Record<PaletteGroup, typeof User> = {
  메뉴: Compass,
  회원: User,
  팀: Shield,
  대회: Medal,
  리그: ListOrdered,
  매치: CalendarDays,
  팀매치: Trophy,
  구장: MapPin,
  '대관 예약': CalendarCheck,
  문의: MessageSquareText,
};

export function CommandPalette({ open, onClose, menuItems = [] }: CommandPaletteProps) {
  const router = useRouter();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const listRef = useRef<HTMLUListElement>(null);

  const { data, isFetching } = useV1AdminGlobalSearch(query);

  // 포커스 저장/복원(WCAG 2.4.3) + 첫 포커스 이동 + ESC 닫기 + focus trap +
  // body 스크롤 잠금 + backdrop 클릭 닫기는 공용 훅에 위임한다.
  const { dialogRef, initialFocusRef: inputRef, onBackdropClick } = useModalA11y<
    HTMLInputElement,
    HTMLDivElement
  >({ open, onClose });

  // 열릴 때 입력 초기화 (포커스 자체는 훅이 처리)
  useEffect(() => {
    if (open) {
      setInput('');
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  // 검색 debounce
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setQuery(input.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input, open]);

  const trimmedInput = input.trim().toLowerCase();

  const items = useMemo<PaletteItem[]>(() => {
    const matchedMenus: PaletteItem[] =
      trimmedInput.length > 0
        ? menuItems
            .filter((item) => {
              const haystack = `${item.label} ${item.category} ${item.keywords ?? ''} ${item.href}`.toLowerCase();
              return haystack.includes(trimmedInput);
            })
            .slice(0, 6)
            .map((item) => ({
              key: `menu-${item.href}`,
              group: '메뉴',
              label: item.label,
              sublabel: item.category,
              href: item.href,
            }))
        : [];

    if (!data) return matchedMenus;

    return [
      ...matchedMenus,
      ...data.users.map((hit) => ({
        key: `user-${hit.userId}`,
        group: '회원' as const,
        label: hit.label,
        sublabel: hit.sublabel,
        status: hit.status,
        href: `/admin/users/${hit.userId}`,
      })),
      ...data.teams.map((hit) => ({
        key: `team-${hit.teamId}`,
        group: '팀' as const,
        label: hit.label,
        sublabel: null,
        status: hit.status,
        href: `/admin/teams/${hit.teamId}`,
      })),
      ...data.tournaments.map((hit) => ({
        key: `tournament-${hit.tournamentId}`,
        group: '대회' as const,
        label: hit.label,
        sublabel: hit.sublabel,
        status: hit.status,
        statusLabel: tournamentStatusLabel(hit.status),
        href: `/admin/tournaments/${encodeURIComponent(hit.tournamentId)}`,
      })),
      // 새 웹이 옛 API 응답을 잠깐 받는 배포 창을 위해 `?? []`.
      ...(data.leagues ?? []).map((hit) => ({
        key: `league-${hit.leagueId}`,
        group: '리그' as const,
        label: hit.label,
        sublabel: hit.sublabel,
        status: hit.status,
        href: `/admin/league-matches/${encodeURIComponent(hit.leagueId)}`,
      })),
      ...data.matches.map((hit) => ({
        key: `match-${hit.matchId}`,
        group: '매치' as const,
        label: hit.label,
        sublabel: hit.sublabel,
        status: hit.status,
        href: `/admin/matches/${encodeURIComponent(hit.matchId)}`,
      })),
      ...(data.teamMatches ?? []).map((hit) => ({
        key: `team-match-${hit.teamMatchId}`,
        group: '팀매치' as const,
        label: hit.label,
        sublabel: hit.sublabel,
        status: hit.status,
        href: `/admin/team-matches/${encodeURIComponent(hit.teamMatchId)}`,
      })),
      ...(data.venues ?? []).map((hit) => ({
        key: `venue-${hit.venueId}`,
        group: '구장' as const,
        label: hit.label,
        sublabel: hit.sublabel,
        status: hit.status,
        statusLabel: hit.status === 'published' ? '공개 중' : '준비 중',
        href: `/admin/venues/${encodeURIComponent(hit.venueId)}`,
      })),
      ...(data.rentalBookings ?? []).map((hit) => ({
        key: `booking-${hit.bookingId}`,
        group: '대관 예약' as const,
        label: hit.label,
        sublabel: hit.sublabel,
        status: hit.status,
        statusLabel: BOOKING_STATUS_LABEL[hit.status as RentalBookingStatus] ?? hit.status,
        href: `/admin/venues/bookings?q=${encodeURIComponent(hit.bookingNo)}`,
      })),
      ...(data.inquiries ?? []).map((hit) => ({
        key: `inquiry-${hit.inquiryId}`,
        group: '문의' as const,
        label: hit.label,
        sublabel: hit.sublabel ? (INQUIRY_CATEGORY_LABELS[hit.sublabel as V1InquiryCategory] ?? hit.sublabel) : null,
        status: hit.status,
        href: `/admin/inquiries/${encodeURIComponent(hit.inquiryId)}`,
      })),
    ];
  }, [data, menuItems, trimmedInput]);

  // 결과가 바뀌면 첫 항목으로
  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, query, trimmedInput]);

  const navigate = (item: PaletteItem) => {
    void closeOverlayThenNavigate(onClose, () => router.push(item.href));
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // 결과가 없으면 화살표 키를 가로채지 않는다 (입력 커서 이동 유지 + 인덱스 -1 방지)
    if (items.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      navigate(items[activeIndex]);
    }
  };

  // 활성 항목이 스크롤 밖으로 나가지 않게
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const activeEl = list.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    activeEl?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex]);

  if (!open) return null;

  const showEmpty = query.length > 0 && !isFetching && items.length === 0;

  let lastGroup: PaletteItem['group'] | null = null;

  return (
    <div
      className="fixed inset-0 z-[var(--z-modal-top)] flex items-start justify-center bg-[var(--scrim-dark-32)] backdrop-blur-[2px] p-4 pt-[12vh]"
      onClick={onBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="전역 검색"
        className="w-full max-w-[580px] rounded-2xl bg-[var(--card-surface)] border border-[var(--border)] shadow-xl overflow-hidden"
        onKeyDown={handleKeyDown}
      >
        {/* 입력 */}
        <div className="flex items-center gap-3 px-4 border-b border-[var(--border)]">
          <Search size={16} className="text-[var(--text-muted)] shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="메뉴, 회원·팀·대회·리그·매치·구장·예약·문의 검색"
            aria-label="회원·팀·대회·리그·매치 전역 검색"
            className="flex-1 min-h-[52px] bg-transparent text-[length:var(--font-size-input)] text-[var(--text-strong)] placeholder:text-[var(--text-muted)] outline-none"
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls="command-palette-results"
            aria-activedescendant={items[activeIndex] ? `palette-item-${activeIndex}` : undefined}
          />
          <kbd className="tm-on-tint hidden sm:inline-flex items-center rounded border border-[var(--border)] bg-[var(--surface-soft)] px-2 py-0.5 text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        {/* 결과 */}
        <div className="max-h-[52vh] overflow-y-auto overscroll-contain">
          {trimmedInput.length === 0 && (
            <p className="px-4 py-8 text-center text-[length:var(--font-size-label)] text-[var(--text-muted)]">
              검색어를 입력하면 메뉴·회원·팀·대회·리그·매치·구장·예약·문의를 한 번에 찾아요.
            </p>
          )}
          {isFetching && query.length > 0 && items.length === 0 && (
            <p className="px-4 py-8 text-center text-[length:var(--font-size-label)] text-[var(--text-muted)]" role="status">
              검색 중…
            </p>
          )}
          {showEmpty && (
            <p className="px-4 py-8 text-center text-[length:var(--font-size-label)] text-[var(--text-muted)]" role="status">
              &ldquo;{query}&rdquo;에 맞는 결과가 없어요.
            </p>
          )}
          {items.length > 0 && (
            <ul ref={listRef} id="command-palette-results" role="listbox" aria-label="검색 결과" className="py-2">
              {items.map((item, index) => {
                const showGroupHeader = item.group !== lastGroup;
                lastGroup = item.group;
                const GroupIcon = GROUP_ICON[item.group];
                return (
                  <li key={item.key}>
                    {showGroupHeader && (
                      <p className="flex items-center gap-2 px-4 pt-3 pb-1 text-[length:var(--font-size-micro)] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        <GroupIcon size={11} aria-hidden="true" />
                        {item.group}
                      </p>
                    )}
                    <button
                      type="button"
                      id={`palette-item-${index}`}
                      data-index={index}
                      role="option"
                      aria-selected={index === activeIndex}
                      onClick={() => navigate(item)}
                      onMouseEnter={() => setActiveIndex(index)}
                      className={[
                        'flex w-full items-center gap-3 px-4 min-h-[44px] text-left transition-colors',
                        index === activeIndex ? 'tm-on-tint bg-[var(--blue50)]' : 'hover:bg-[var(--surface-soft)]',
                      ].join(' ')}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[length:var(--font-size-label)] font-medium text-[var(--text-strong)]">
                          {item.label}
                        </span>
                        {item.sublabel && (
                          <span className="block truncate text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
                            {item.sublabel}
                          </span>
                        )}
                      </span>
                      {item.group === '메뉴' ? (
                        <span className="text-[length:var(--font-size-micro)] text-[var(--text-muted)]">이동</span>
                      ) : item.group === '리그' && item.status ? (
                        // state 는 저장 상태를 줄 때 쓰이지 않는다 — 글자·색은 status 가 정한다.
                        <AdminLeagueStatePill state="draft" status={item.status} />
                      ) : item.group === '문의' && item.status ? (
                        <AdminInquiryStatusPill
                          status={item.status as V1InquiryStatus}
                          label={INQUIRY_STATUS_LABELS[item.status as V1InquiryStatus] ?? item.status}
                        />
                      ) : item.status ? (
                        <AdminStatusPill status={item.status} label={item.statusLabel} />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* 하단 키보드 단축키 안내 */}
        <div className="hidden sm:flex items-center gap-4 px-4 py-2 border-t border-[var(--border)] bg-[var(--surface-soft)]/50 text-[length:var(--font-size-micro)] text-[var(--text-muted)]">
          <span>↑↓ 이동</span>
          <span>↵ 열기</span>
          <span>ESC 닫기</span>
        </div>
      </div>
    </div>
  );
}
