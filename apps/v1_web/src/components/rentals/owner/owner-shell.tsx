'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { CalendarIcon, ClockIcon, MegaphoneIcon, PercentIcon } from 'lucide-react';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { useOwnerVenues } from '@/hooks/use-v1-rental';
import type { RentalOwnerVenue } from '@/types/rental';
import { WEEKDAYS } from '../rental-format';
import styles from '../rentals.module.css';
import { toKstDateString } from '@/lib/kst-calendar';

const TABS = [
  { href: '/rentals/owner', label: '예약 현황', short: '예약', Icon: CalendarIcon },
  { href: '/rentals/owner/times', label: '시간표·가격', short: '시간표', Icon: ClockIcon },
  { href: '/rentals/owner/discount', label: '빈 시간 할인', short: '할인', Icon: PercentIcon },
  { href: '/rentals/owner/ad', label: '광고', short: '광고', Icon: MegaphoneIcon },
] as const;

/** 「2026.12.31 (목)」 */
export const basisDate = (date = toKstDateString(new Date())) => `${date.replaceAll('-', '.')} (${WEEKDAYS[new Date(`${date}T12:00:00+09:00`).getDay()]})`;

/** 구장주 화면의 공통 틀. 구장이 여럿이면 `?venue=` 로 고르고 탭을 옮겨도 유지한다. */
export function OwnerShell({ path, title, children }: { path: (typeof TABS)[number]['href']; title: string; children: (venue: RentalOwnerVenue) => ReactNode }) {
  const venues = useOwnerVenues();
  const asked = useSearchParams().get('venue');
  const venue = venues.data?.items.find((v) => v.id === asked) ?? venues.data?.items[0];
  // 시안의 머리줄은 구장 이름이다.
  useShellOverride(venue ? { title: venue.name } : {});
  if (venues.isError) return <ErrorState title="구장을 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void venues.refetch()} retryLabel="다시 불러오기" />;
  if (!venues.data) return <div className="tm-skeleton" style={{ height: 320, margin: 20 }} aria-hidden="true" />;
  if (!venue) return <EmptyState title="관리하는 구장이 없어요" sub="구장 등록은 팀밋에 문의해 주세요." cta="구장 찾기" ctaHref="/rentals" />;
  const hrefFor = (href: string, venueId: string) => (venues.data.items.length > 1 ? `${href}?venue=${venueId}` : href);

  return (
    <div className={`${styles.page} ${styles.erp}`}>
      <nav className={`${styles.tabs} ${styles.ownerTabs}`} aria-label="구장 관리">
        {TABS.map((tab) => (
          <Link key={tab.href} href={hrefFor(tab.href, venue.id)} aria-current={tab.href === path ? 'page' : undefined}>{tab.label}</Link>
        ))}
      </nav>
      <header className={styles.ownerHead}>
        <h1 className={styles.title}>{title}</h1>
        <span className="tm-text-caption">{venue.name} · {basisDate()} 기준</span>
      </header>
      {venues.data.items.length > 1 ? (
        <div className={styles.actions}>
          {venues.data.items.map((v) => (
            <Link key={v.id} className={`tm-chip${v.id === venue.id ? ' tm-chip-active' : ''}`} href={`${path}?venue=${v.id}`} aria-current={v.id === venue.id ? 'true' : undefined}>{v.name}</Link>
          ))}
        </div>
      ) : null}
      {venue.status === 'draft' ? <p className={styles.note}>아직 공개 전이라 이용자에게는 보이지 않아요.</p> : null}
      {children(venue)}
      <nav className={`tm-bottom-nav ${styles.ownerNav}`} aria-label="구장 관리 메뉴" style={{ gridTemplateColumns: `repeat(${TABS.length}, 1fr)` }}>
        <div className="tm-bottom-nav-pill-slot" aria-hidden="true" style={{ width: `calc(100% / ${TABS.length})`, transform: `translateX(${TABS.findIndex((tab) => tab.href === path) * 100}%)` }}>
          <span className="tm-bottom-nav-pill" />
        </div>
        {TABS.map(({ href, short, Icon }) => (
          <Link key={href} className="tm-bottom-tab" href={hrefFor(href, venue.id)} aria-current={href === path ? 'page' : undefined} data-active={href === path}>
            <Icon size={23} strokeWidth={href === path ? 2.2 : 1.7} aria-hidden="true" />
            <span>{short}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
