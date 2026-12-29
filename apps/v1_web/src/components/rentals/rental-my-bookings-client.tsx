'use client';

import Link from 'next/link';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useMyRentalBookings } from '@/hooks/use-v1-rental';
import { BOOKING_STATUS_LABEL } from '@/types/rental';
import { BOOKING_TONE, whenLabel, won } from './rental-format';
import styles from './rentals.module.css';

export function RentalMyBookingsClient() {
  const bookings = useMyRentalBookings();
  if (bookings.isError) return <ErrorState title="예약을 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void bookings.refetch()} retryLabel="다시 불러오기" />;
  if (!bookings.data) return <div className="tm-skeleton" style={{ height: 240, margin: 20 }} aria-hidden="true" />;
  if (!bookings.data.items.length) return <EmptyState title="아직 예약이 없어요" sub="빈 시간이 있는 구장을 찾아보세요." cta="구장 찾기" ctaHref="/rentals" />;
  return (
    <div className={styles.page}>
      <ul className={styles.list}>
        {bookings.data.items.map((booking) => (
          <li key={booking.id}>
            <Link className={`${styles.card} tm-pressable`} href={`/rentals/bookings/${booking.id}`}>
              <span className={styles.head}>
                <span className={`tm-badge tm-badge-${BOOKING_TONE[booking.status]}`}>{BOOKING_STATUS_LABEL[booking.status]}</span>
                {booking.overlapNotifiedAt && booking.status === 'confirmed' ? <span className="tm-badge tm-badge-red">확인 필요</span> : null}
              </span>
              <strong className="tm-text-body-lg">{booking.venue.name} {booking.court.name}</strong>
              <span className="tm-text-caption">{whenLabel(booking.startsAt, booking.endsAt)}</span>
              <span className="tm-text-label">{won(booking.amountWon)}{booking.team ? ` · ${booking.team.name}` : ''}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
