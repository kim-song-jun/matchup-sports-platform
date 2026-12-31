'use client';

import Link from 'next/link';
import { useState } from 'react';
import { DateStrip } from '@/components/browse/date-strip';
import { BrowseFilters, type BrowseFilterValue } from '@/components/browse/browse-filters';
import { useMyRegion } from '@/components/browse/use-my-region';
import { FilterIcon, SearchIcon } from '@/components/v1-ui/icons';
import { MatchTypeSegment } from '@/components/v1-ui/match-type-segment';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';
import { useV1MasterRegions } from '@/hooks/use-v1-api';
import { useV1AuthMe } from '@/hooks/use-v1-app-shell';
import { useMyHomeVenues, useOwnerVenues, useRentalFreeSlots } from '@/hooks/use-v1-rental';
import { retryTransientFailure } from '@/lib/api-client';
import { optimizedCssUrl } from '@/lib/assets';
import { toKstDateString } from '@/lib/kst-calendar';
import { clock, won } from './rental-format';
import { EVENING_HOUR, venueCards } from './rental-list-model';
import { RentalMap } from './rental-map';
import { VenueBadges } from './venue-extras';
import styles from './rentals.module.css';

export function RentalListClient() {
  const [today] = useState(() => toKstDateString(new Date()));
  const [date, setDate] = useState(today);
  const [query, setQuery] = useState('');
  const [fromHour, setFromHour] = useState<number | null>(null);
  const [showHours, setShowHours] = useState(false);
  const [discountOnly, setDiscountOnly] = useState(false);
  const [mapView, setMapView] = useState(false);
  // null = 아직 안 고름(내 지역), '' = 전체를 직접 고름.
  const [chosenRegion, setChosenRegion] = useState<string | null>(null);
  const myRegion = useMyRegion();
  const regions = useV1MasterRegions();
  const regionId = chosenRegion ?? myRegion.regionId ?? '';
  const regionName = (regions.data ?? []).find((region) => region.id === regionId)?.name ?? null;

  const me = useV1AuthMe({ enabled: true, retry: retryTransientFailure });
  const signedIn = Boolean(me.data?.user?.id) && !me.isError;
  const owned = useOwnerVenues(signedIn);
  const slots = useRentalFreeSlots(date);
  const homes = useMyHomeVenues(signedIn);
  const homeVenueIds = new Set((homes.data?.items ?? []).flatMap((item) => (item.homeVenueId ? [item.homeVenueId] : [])));
  // 내 지역을 읽기 전에 전체 목록이 먼저 번쩍이지 않게 기다린다.
  const loading = slots.isPending || (chosenRegion === null && myRegion.pending);
  const cards = venueCards(slots.data?.items ?? [], { region: regionName, fromHour, discountOnly, query }, homeVenueIds);
  const venueHref = (venueId: string) => `/rentals/${venueId}?date=${date}`;

  const chip = (label: string, active: boolean, onClick: () => void, className = '') => (
    <button type="button" className={`tm-chip${active ? ' tm-chip-active' : ''}${className ? ` ${className}` : ''}`} aria-pressed={active} onClick={onClick}>
      {label}
    </button>
  );

  return (
    <div className={styles.find}>
      <h1 className="sr-only">대관</h1>
      {/* 시안의 날짜 줄은 검색창 바로 아래다. 내 예약·구장 관리는 탭 줄 오른쪽에 둔다. */}
      <div className={`tm-browse-tabs-row ${styles.tabsRow}`}>
        <MatchTypeSegment active="rental" />
        {signedIn ? (
          <div className={styles.links}>
            <Link href="/rentals/bookings">내 예약</Link>
            {owned.data?.items.length ? <Link href="/rentals/owner">구장 관리</Link> : null}
          </div>
        ) : null}
      </div>
      <div className={styles.search}>
        <form className="tm-list-search-form" onSubmit={(event) => event.preventDefault()}>
          <div className="tm-list-search-input tm-list-search-input-field">
            <input type="search" className="tm-list-search-field" aria-label="대관 검색어" placeholder="지역, 구장 이름, 시설 검색" value={query} onChange={(event) => setQuery(event.target.value)} />
            <button className="tm-list-search-submit" type="submit" aria-label="검색"><SearchIcon size={19} strokeWidth={2} /></button>
          </div>
        </form>
        <button type="button" className={`${styles.filterToggle} ${styles.mobileOnly}`} aria-label={`시간 조건 ${showHours ? '닫기' : '열기'}`} aria-expanded={showHours} onClick={() => setShowHours((on) => !on)}>
          <FilterIcon size={22} strokeWidth={2} />
        </button>
      </div>
      <DateStrip value={date} onChange={(next) => setDate(next ?? today)} />
      {showHours ? (
        <div className={`${styles.chips} ${styles.mobileOnly}`}>
          {[18, 20, 22].map((hour) => <span key={hour}>{chip(`${hour}시 이후`, fromHour === hour, () => setFromHour(fromHour === hour ? null : hour))}</span>)}
        </div>
      ) : null}
      <div className="tm-browse-layout">
        <BrowseFilters
          kind="rental"
          value={{ regionId, fromHour, fixedOnly: false, womenOnly: false } satisfies BrowseFilterValue}
          onChange={(patch) => {
            if (patch.regionId !== undefined) setChosenRegion(patch.regionId);
            if (patch.fromHour !== undefined) setFromHour(patch.fromHour);
          }}
          conditions={
            <>
              {chip('지도로 보기', mapView, () => setMapView((on) => !on))}
              {chip('할인 중', discountOnly, () => setDiscountOnly((on) => !on))}
              {chip(`${EVENING_HOUR}시 이후`, fromHour === EVENING_HOUR, () => setFromHour(fromHour === EVENING_HOUR ? null : EVENING_HOUR), styles.mobileOnly)}
            </>
          }
        />
        <div className={`tm-browse-list ${styles.bare}`}>
          {slots.isError ? (
            <ErrorState title="빈 시간을 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void slots.refetch()} retryLabel="다시 불러오기" />
          ) : loading ? (
            <div className={styles.venList} aria-busy="true">
              {[0, 1, 2].map((i) => <div key={i} className="tm-skeleton" style={{ height: 176 }} aria-hidden="true" />)}
            </div>
          ) : mapView ? (
            <RentalMap cards={cards} hrefOf={venueHref} />
          ) : cards.length === 0 ? (
            <EmptyState title="조건에 맞는 구장이 없어요" sub="날짜나 검색어, 조건을 바꿔 보세요." />
          ) : (
            <ul className={styles.venList}>
              {cards.map((card) => (
                <li key={card.venue.id} className={styles.ven}>
                  <Link className={styles.venPhoto} href={venueHref(card.venue.id)} aria-label={`${card.venue.name} 보기`} style={card.venue.photoUrl ? { backgroundImage: optimizedCssUrl(card.venue.photoUrl, 720) } : undefined}>
                    {card.venue.photoUrl ? null : <SportIllustration sport="풋살" sizes="160px" />}
                  </Link>
                  <div className={styles.venInfo}>
                    <h2><VenueBadges isAd={card.isAd} isHome={card.isHome} /><Link href={venueHref(card.venue.id)}>{card.venue.name}</Link></h2>
                    <p className={styles.note}>{[...card.formats, ...card.traits].join(' · ')}</p>
                    <p className={styles.note}>{card.venue.address.split(' ').slice(0, 3).join(' ')}</p>
                    <div className={styles.slots}>
                      {card.slots.map((slot) => (
                        <Link key={slot.startsAt} className={styles.slot} href={`${venueHref(card.venue.id)}&court=${slot.court.id}&start=${encodeURIComponent(slot.startsAt)}`}>
                          <span>{clock(slot.startsAt)}</span>
                          <small>
                            {slot.discountPercent ? <em className={styles.discount}>{slot.discountPercent}% 할인 </em> : null}
                            {won(slot.amountWon)}
                          </small>
                        </Link>
                      ))}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
