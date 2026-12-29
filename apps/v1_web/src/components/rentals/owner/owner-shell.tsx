'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useOwnerVenues } from '@/hooks/use-v1-rental';
import type { RentalOwnerVenue } from '@/types/rental';
import { dayLabel } from '../rental-format';
import styles from '../rentals.module.css';
import { toKstDateString } from '@/lib/kst-calendar';

const TABS = [
  { href: '/rentals/owner', label: '예약 현황' },
  { href: '/rentals/owner/times', label: '시간표·가격' },
  { href: '/rentals/owner/discount', label: '빈 시간 할인' },
] as const;

/** 구장주 화면의 공통 틀. 구장이 여럿이면 `?venue=` 로 고르고 탭을 옮겨도 유지한다. */
export function OwnerShell({ path, title, children }: { path: (typeof TABS)[number]['href']; title: string; children: (venue: RentalOwnerVenue) => ReactNode }) {
  const venues = useOwnerVenues();
  const asked = useSearchParams().get('venue');
  if (venues.isError) return <ErrorState title="구장을 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void venues.refetch()} retryLabel="다시 불러오기" />;
  if (!venues.data) return <div className="tm-skeleton" style={{ height: 320, margin: 20 }} aria-hidden="true" />;
  const venue = venues.data.items.find((v) => v.id === asked) ?? venues.data.items[0];
  if (!venue) return <EmptyState title="관리하는 구장이 없어요" sub="구장 등록은 팀밋에 문의해 주세요." cta="구장 찾기" ctaHref="/rentals" />;
  const hrefFor = (href: string, venueId: string) => (venues.data.items.length > 1 ? `${href}?venue=${venueId}` : href);

  return (
    <div className={`${styles.page} ${styles.erp}`}>
      <nav className={styles.tabs} aria-label="구장 관리">
        {TABS.map((tab) => (
          <Link key={tab.href} href={hrefFor(tab.href, venue.id)} aria-current={tab.href === path ? 'page' : undefined}>{tab.label}</Link>
        ))}
      </nav>
      <header className={styles.ownerHead}>
        <h1 className={styles.title}>{title}</h1>
        <span className="tm-text-caption">{venue.name} · {dayLabel(toKstDateString(new Date()))} 기준</span>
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
    </div>
  );
}
