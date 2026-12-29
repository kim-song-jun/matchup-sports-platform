'use client';

import Link from 'next/link';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { PlaceCard } from '@/components/v1-ui/place-card';
import { EmptyState, ErrorState } from '@/components/v1-ui/primitives';
import { useShellOverride } from '@/components/v1-ui/shell-override';
import { SportIllustration } from '@/components/v1-ui/sport-illustration';
import { useToast } from '@/components/v1-ui/toast';
import { teamMatchFromBookingHref } from '@/components/team-matches/requested-booking';
import { useCancelRental, useMyRentalBooking, usePayRental } from '@/hooks/use-v1-rental';
import { optimizedCssUrl } from '@/lib/assets';
import { extractErrorMessage } from '@/lib/error-message';
import type { RentalUserBooking } from '@/types/rental';
import { clock, dayLabel, useCountdown, won } from './rental-format';
import styles from './rentals.module.css';

/** 머리줄 제목은 시안처럼 예약 상태를 따라간다. 끝난 예약은 「예약」. */
const HEADER_TITLE: Partial<Record<RentalUserBooking['status'], string>> = {
  waiting: '구장 확인 중',
  requested: '구장 확인 중',
  awaiting_payment: '대관 결제',
  confirmed: '예약 확정',
};

const QUEUE_NOTE = '먼저 신청한 팀이 있으면 여기에 대기 순번이 보여요. 앞 팀이 제때 결제하지 않으면 차례가 넘어와요.';

export function RentalBookingClient({ bookingId }: { bookingId: string }) {
  const query = useMyRentalBooking(bookingId);
  if (query.isError) {
    return query.data ? null : <ErrorState title="예약을 불러오지 못했어요" message="잠시 후 다시 시도해 주세요." onRetry={() => void query.refetch()} retryLabel="다시 불러오기" />;
  }
  if (!query.data) return <div className="tm-skeleton" style={{ height: 320, margin: 20 }} aria-hidden="true" />;
  return <BookingView booking={query.data.booking} />;
}

export function BookingView({ booking }: { booking: RentalUserBooking }) {
  const pay = usePayRental();
  const cancel = useCancelRental();
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  const deadline = booking.status === 'requested' ? booking.respondByAt : booking.status === 'awaiting_payment' ? booking.payByAt : null;
  const left = useCountdown(deadline);
  // 만료 작업은 1분마다 돈다. 화면은 기한이 지난 순간부터 만료로 보여 준다.
  const status = left === '00:00' ? 'expired' : booking.status;
  const venueHref = `/rentals/${booking.venue.id}`;
  const started = Date.parse(booking.startsAt) <= Date.now();
  const venueName = `${booking.venue.name} ${booking.court.name}`;
  useShellOverride({ title: HEADER_TITLE[status] ?? '예약' });

  const askCancel = async (title: string) => {
    if (!(await confirm({ title, message: `${venueName} · ${dayLabel(booking.startsAt)} ${clock(booking.startsAt)} 예약을 취소해요. 되돌릴 수 없어요.`, confirmLabel: '예약 취소', cancelLabel: '닫기', tone: 'danger' }))) return;
    cancel.mutate(booking.id, { onError: (error) => showToast(extractErrorMessage(error, '취소하지 못했어요.'), 'info') });
  };

  const place = (
    <div className={styles.place}>
      <span className={styles.thumbSmall} style={booking.venue.photoUrl ? { backgroundImage: optimizedCssUrl(booking.venue.photoUrl, 128) } : undefined}>
        {booking.venue.photoUrl ? null : <SportIllustration sport="풋살" sizes="64px" />}
      </span>
      <span>
        <b>{venueName}</b>
        <small>{dayLabel(booking.startsAt)}</small>
        <small>{clock(booking.startsAt)}~{clock(booking.endsAt)}{booking.team ? ` · ${booking.team.name}` : ''}</small>
      </span>
    </div>
  );
  const summary = (
    <div>
      <div className={styles.kv}><span>대관료</span><span>{won(booking.baseAmountWon)}</span></div>
      {booking.discountPercent ? <div className={styles.kv}><span>빈 시간 할인 {booking.discountPercent}%</span><span>-{won(booking.baseAmountWon - booking.amountWon)}</span></div> : null}
      <div className={`${styles.kv} ${styles.total}`}><span>결제 금액</span><span>{won(booking.amountWon)}</span></div>
    </div>
  );
  const highlight = (title: string, sub: string) => (
    <div className={styles.highlight} role="status">
      <div><b>{title}</b><p>{sub}</p></div>
      {left ? <strong className={styles.countdown}>{left}</strong> : null}
    </div>
  );
  const cancelButton = (label: string) => (
    <button type="button" className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" disabled={cancel.isPending} onClick={() => void askCancel(`${label}할까요?`)}>{label}</button>
  );

  const body = () => {
    if (status === 'waiting') {
      return (
        <>
          {highlight('앞 팀 차례를 기다리고 있어요', booking.waitingAhead ? `앞에 ${booking.waitingAhead}팀이 있어요. 아직 결제 전이에요.` : '차례가 오면 알려 드려요. 아직 결제 전이에요.')}
          {place}
          <div className={styles.bookingSide}>
            {summary}
            <p className={styles.note}>{QUEUE_NOTE}</p>
            {cancelButton('신청 취소')}
          </div>
        </>
      );
    }
    if (status === 'requested') {
      return (
        <>
          {highlight('구장이 확인하고 있어요', '15분 안에 알려 드려요. 아직 결제 전이에요.')}
          {place}
          <div className={styles.bookingSide}>
            {summary}
            <p className={styles.note}>{QUEUE_NOTE}</p>
            {cancelButton('신청 취소')}
          </div>
        </>
      );
    }
    if (status === 'awaiting_payment') {
      return (
        <>
          {highlight(booking.court.bookingMode === 'instant' ? '지금 결제하면 바로 확정돼요' : '구장이 확인했어요', '10분 안에 결제해 주세요.')}
          {place}
          <div className={styles.bookingSide}>
            {summary}
            <p className={styles.note}>시간이 지나면 신청이 끝나고 다음 팀에 차례가 넘어가요.</p>
            <button
              type="button"
              className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block"
              disabled={pay.isPending}
              onClick={() => pay.mutate(booking.id, { onError: (error) => showToast(extractErrorMessage(error, '결제하지 못했어요.'), 'info') })}
            >
              {won(booking.amountWon)} 결제하기
            </button>
            {cancelButton('신청 취소')}
          </div>
        </>
      );
    }
    if (status === 'confirmed' && booking.overlapNotifiedAt) {
      return (
        <>
          <h1 className={styles.title}>구장의 다른 예약과 겹쳤어요</h1>
          <p className={styles.note}>{booking.venue.name}에서 알려 왔어요. 구장과 이야기한 뒤, 대관한 본인이 취소할 수 있어요.</p>
          {place}
          <div className={styles.two}>
            {booking.venue.phone ? <a className="tm-btn tm-btn-md tm-btn-neutral" href={`tel:${booking.venue.phone}`}>구장에 전화하기</a> : <span />}
            <Link className="tm-btn tm-btn-md tm-btn-neutral" href={venueHref}>다른 시간 보기</Link>
          </div>
          {started ? null : cancelButton('예약 취소')}
        </>
      );
    }
    if (status === 'confirmed') {
      return (
        <>
          <h1 className={styles.title}>예약이 확정됐어요</h1>
          {place}
          <div>
            <div className={styles.kv}><span>결제 금액</span><span>{won(booking.amountWon)}</span></div>
            <div className={styles.kv}><span>예약 번호</span><span>{booking.bookingNo}</span></div>
          </div>
          <PlaceCard place={{ name: booking.venue.name, address: booking.venue.address, latitude: booking.venue.latitude, longitude: booking.venue.longitude, provider: null, providerPlaceId: null }} />
          {started ? null : (
            <div className={styles.highlight} style={{ display: 'grid' }}>
              <div>
                <b>상대 팀도 구할까요?</b>
                <p>두 팀이 나누면 팀당 {won(Math.ceil(booking.amountWon / 2))}이에요. 구장 정보는 그대로 들어가요.</p>
              </div>
              <Link className="tm-btn tm-btn-md tm-btn-primary tm-btn-block" href={teamMatchFromBookingHref({ venue: venueName, address: booking.venue.address, startsAt: booking.startsAt, endsAt: booking.endsAt })}>팀매치 열기</Link>
            </div>
          )}
          {started ? null : cancelButton('예약 취소')}
        </>
      );
    }
    const done = status === 'cancelled'
      ? { title: '예약을 취소했어요', sub: '다른 시간을 다시 찾아볼 수 있어요.' }
      : status === 'rejected'
        ? { title: '구장에서 예약을 받지 못했어요', sub: '결제한 금액은 없어요. 다른 시간을 골라 주세요.' }
        : { title: '신청 시간이 지났어요', sub: '기한 안에 진행되지 않아 신청이 끝났어요. 결제한 금액은 없어요.' };
    return (
      <>
        <EmptyState title={done.title} sub={done.sub} cta="다른 시간 보기" ctaHref={venueHref} />
        {place}
      </>
    );
  };

  return (
    <div className={`${styles.page} ${styles.narrow}${status === 'waiting' || status === 'requested' || status === 'awaiting_payment' ? ` ${styles.booking}` : ''}`}>
      {body()}
      {ConfirmModal}
      {toast}
    </div>
  );
}
