'use client';

import { Fragment, useState } from 'react';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useToast } from '@/components/v1-ui/toast';
import { useOwnerAction, useOwnerBookings } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import { toKstDateString } from '@/lib/kst-calendar';
import type { RentalOwnerBooking, RentalOwnerVenue } from '@/types/rental';
import { clock, dayLabel, useCountdown, WEEKDAYS, won } from '../rental-format';
import styles from '../rentals.module.css';
import { PhoneBookingDetail } from './phone-booking';

const bookerName = (b: RentalOwnerBooking) => (b.source === 'phone' ? (b.guest?.name ?? '전화 예약') : (b.teamName ?? b.bookerName ?? '이용자'));
const kindLabel = (b: RentalOwnerBooking) => (b.source === 'phone' ? '전화' : b.teamName ? '팀' : '개인');

function Deadline({ until }: { until: string | null }) {
  const left = useCountdown(until);
  if (!left) return <>-</>;
  return <><b>{left}</b><small>{left === '00:00' ? '시간이 지났어요' : '안에 답하기'}</small></>;
}

export function OwnerBookings({ venue }: { venue: RentalOwnerVenue }) {
  const bookings = useOwnerBookings(venue.id);
  const action = useOwnerAction();
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  const [openId, setOpenId] = useState<string | null>(null);

  if (!bookings.data) {
    return bookings.isError ? <p className={styles.note}>예약을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</p> : <div className="tm-skeleton" style={{ height: 240 }} aria-hidden="true" />;
  }
  const { items, weekdayRates } = bookings.data;
  const today = toKstDateString(new Date());
  const onDay = (b: RentalOwnerBooking) => toKstDateString(new Date(b.startsAt));
  const requests = items.filter((b) => b.status === 'requested' || (b.status === 'awaiting_payment' && b.source === 'app'));
  const asking = requests.filter((b) => b.status === 'requested').length;
  const confirmed = items.filter((b) => b.status === 'confirmed');
  const todays = confirmed.filter((b) => onDay(b) === today);
  const later = confirmed.filter((b) => onDay(b) > today);
  const average = weekdayRates.length ? Math.round(weekdayRates.reduce((sum, r) => sum + r.percent, 0) / weekdayRates.length) : 0;
  const best = weekdayRates.reduce<(typeof weekdayRates)[number] | null>((top, r) => (r.percent > (top?.percent ?? 0) ? r : top), null);

  const run = (id: string, kind: 'approve' | 'reject' | 'overlap', done: string) =>
    action.mutate({ id, action: kind }, { onSuccess: () => showToast(done), onError: (error) => showToast(extractErrorMessage(error, '처리하지 못했어요.'), 'info') });
  const reject = async (b: RentalOwnerBooking) => {
    if (await confirm({ title: '이 요청을 거절할까요?', message: `${bookerName(b)} · ${dayLabel(b.startsAt)} ${clock(b.startsAt)}`, confirmLabel: '거절하기', cancelLabel: '닫기', tone: 'danger' })) run(b.id, 'reject', '거절했어요.');
  };
  const overlap = async (b: RentalOwnerBooking) => {
    if (await confirm({ title: '겹쳤다고 알릴까요?', message: `${bookerName(b)}님에게 알림이 가요. 예약은 그대로이고, 취소는 대관한 본인이 해요.`, confirmLabel: '알리기', cancelLabel: '닫기' })) run(b.id, 'overlap', '알림을 보냈어요.');
  };

  const confirmedTable = (rows: RentalOwnerBooking[], withDate: boolean) => (
    <div className={styles.scroll}>
      <table className={styles.table}>
        <thead><tr><th>시간</th><th>예약자</th><th>처리</th></tr></thead>
        <tbody>
          {rows.map((b) => (
            <Fragment key={b.id}>
              <tr>
                <td>{withDate ? <small>{dayLabel(b.startsAt)}</small> : null}<b>{clock(b.startsAt)}</b></td>
                <td>
                  {bookerName(b)}
                  <small>{b.court.name} · {kindLabel(b)}</small>
                  <span className={`tm-badge ${b.overlapNotifiedAt ? 'tm-badge-red' : b.source === 'phone' ? 'tm-badge-green' : 'tm-badge-blue'}`}>{b.overlapNotifiedAt ? '겹쳤다고 알림' : b.source === 'phone' ? '전화 예약' : '확정'}</span>
                </td>
                <td>
                  {b.source === 'phone' ? (
                    <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" aria-expanded={openId === b.id} onClick={() => setOpenId(openId === b.id ? null : b.id)}>자세히</button>
                  ) : (
                    <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={Boolean(b.overlapNotifiedAt) || Date.parse(b.startsAt) <= Date.now() || action.isPending} onClick={() => void overlap(b)}>{b.overlapNotifiedAt ? '알림 보냈어요' : '겹쳤다고 알리기'}</button>
                  )}
                </td>
              </tr>
              {openId === b.id && b.source === 'phone' ? <tr><td colSpan={3}><PhoneBookingDetail booking={b} onDone={() => setOpenId(null)} /></td></tr> : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <>
      <div className={styles.kpis}>
        <div><small>답 대기</small><b>{asking}건</b><i>{asking ? '기한 안에 답해 주세요' : '새 요청 없음'}</i></div>
        <div><small>오늘 예약</small><b>{todays.length}건</b><i>전화 예약 {todays.filter((b) => b.source === 'phone').length}건 포함</i></div>
        <div><small>지난주 예약률</small><b>{average}%</b><i>{best ? `${WEEKDAYS[best.weekday]}요일이 가장 높아요` : '지난주 예약이 없어요'}</i></div>
      </div>

      <section className={styles.panel}>
        <header>{asking ? `답을 기다리는 요청 ${asking}건` : '새 요청이 없어요'}</header>
        {requests.length ? (
          <div className={styles.scroll}>
            <table className={styles.table}>
              <thead><tr><th>팀 · 일시</th><th>금액</th><th>답 기한</th><th>처리</th></tr></thead>
              <tbody>
                {requests.map((b) => (
                  <tr key={b.id}>
                    <td><b>{bookerName(b)}</b><small>{dayLabel(b.startsAt)} {clock(b.startsAt)} · {b.court.name}</small>{b.waitingCount ? <small>대기 {b.waitingCount}팀</small> : null}</td>
                    <td className={styles.nowrap}>{won(b.amountWon)}</td>
                    <td>{b.status === 'requested' ? <Deadline until={b.respondByAt} /> : <span className="tm-badge tm-badge-blue">결제 대기 중</span>}</td>
                    <td>
                      {b.status === 'requested' ? (
                        <div className={styles.actions}>
                          <button type="button" className="tm-btn tm-btn-sm tm-btn-primary" disabled={action.isPending} onClick={() => run(b.id, 'approve', '승인했어요. 이용자에게 결제 안내가 갔어요.')}>승인하기</button>
                          <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={action.isPending} onClick={() => void reject(b)}>거절하기</button>
                        </div>
                      ) : <small>10분 안에 결제하면 확정</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <div className={styles.columns}>
        <div className={styles.section}>
          <section className={styles.panel}>
            <header>오늘 예약<span>{todays.length}건</span></header>
            {todays.length ? confirmedTable(todays, false) : <p className={`${styles.note} ${styles.panelBody}`}>오늘은 예약이 없어요.</p>}
          </section>
          {later.length ? (
            <section className={styles.panel}>
              <header>다가오는 예약<span>{later.length}건</span></header>
              {confirmedTable(later, true)}
            </section>
          ) : null}
        </div>
        <section className={styles.panel}>
          <header>요일별 예약률<span>지난주</span></header>
          <div className={styles.bars}>
            {weekdayRates.map((r) => (
              <div key={r.date}><b>{r.percent}%</b><i style={{ height: r.percent * 0.6 + 2 }} />{WEEKDAYS[r.weekday]}</div>
            ))}
          </div>
        </section>
      </div>
      <p className={styles.note}>승인한 예약은 구장에서 취소할 수 없어요. 겹치면 먼저 연락해 주세요. 취소는 대관한 본인이 해요.</p>
      {ConfirmModal}
      {toast}
    </>
  );
}
