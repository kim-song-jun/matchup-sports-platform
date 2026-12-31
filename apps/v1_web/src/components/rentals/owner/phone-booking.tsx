'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useToast } from '@/components/v1-ui/toast';
import { useOwnerAction, useOwnerPhoneBooking } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import type { RentalOwnerBooking } from '@/types/rental';
import { clock, dayLabel, minuteLabel, slotRange, WEEKDAYS } from '../rental-format';
import styles from '../rentals.module.css';

export interface PhoneSlot {
  courtId: string;
  courtName: string;
  date: string;
  weekday: number;
  startMinute: number;
  slotMinutes: number;
}

/** 넣은 전화 예약. 구장이 직접 취소할 수 있는 건 이것뿐이다. */
export function PhoneBookingDetail({ booking, named = false, onDone }: { booking: RentalOwnerBooking; named?: boolean; onDone: () => void }) {
  const action = useOwnerAction();
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  const cancel = async (series: boolean) => {
    const title = series ? '이 날부터 모두 취소할까요?' : '전화 예약을 취소할까요?';
    if (!(await confirm({ title, message: `${booking.guest?.name ?? ''} · ${dayLabel(booking.startsAt)} ${clock(booking.startsAt)}`, confirmLabel: '예약 취소', cancelLabel: '닫기', tone: 'danger' }))) return;
    action.mutate({ id: booking.id, action: series ? 'cancel-series' : 'cancel' }, { onSuccess: onDone, onError: (error) => showToast(extractErrorMessage(error, '취소하지 못했어요.'), 'info') });
  };
  return (
    <>
      <table className={`${styles.table} ${styles.form}`}>
        <tbody>
          {named ? <tr><th scope="row">예약자</th><td>{booking.guest?.name}</td></tr> : null}
          <tr><th scope="row">코트</th><td>{booking.court.name}</td></tr>
          <tr><th scope="row">날짜</th><td>{dayLabel(booking.startsAt)}</td></tr>
          <tr><th scope="row">시간</th><td>{slotRange(booking.startsAt, booking.endsAt)}</td></tr>
          {booking.guest?.phone ? <tr><th scope="row">연락처</th><td>{booking.guest.phone}</td></tr> : null}
          {booking.guest?.memo ? <tr><th scope="row">메모</th><td>{booking.guest.memo}</td></tr> : null}
        </tbody>
      </table>
      <div className={styles.formActions}>
        <button type="button" className="tm-btn tm-btn-md tm-btn-neutral" disabled={action.isPending} onClick={() => void cancel(false)}>전화 예약 취소하기</button>
        {booking.seriesId ? <button type="button" className="tm-btn tm-btn-md tm-btn-neutral" disabled={action.isPending} onClick={() => void cancel(true)}>이 날부터 모두 취소</button> : null}
      </div>
      {ConfirmModal}
      {toast}
    </>
  );
}

export function PhoneBookingForm({ slot, onDone }: { slot: PhoneSlot; onDone: () => void }) {
  const create = useOwnerPhoneBooking();
  const { showToast, toast } = useToast();
  const [name, setName] = useState('');
  const [more, setMore] = useState(false);
  const [phone, setPhone] = useState('');
  const [memo, setMemo] = useState('');
  const [weekly, setWeekly] = useState(false);
  const [weeks, setWeeks] = useState(4);
  const submit = () =>
    create.mutate(
      {
        courtId: slot.courtId,
        startsAt: `${slot.date}T${minuteLabel(slot.startMinute)}:00+09:00`,
        guestName: name.trim(),
        ...(phone.trim() ? { guestPhone: phone.trim() } : {}),
        ...(memo.trim() ? { memo: memo.trim() } : {}),
        ...(weekly ? { repeatWeeks: weeks } : {}),
      },
      { onSuccess: onDone, onError: (error) => showToast(extractErrorMessage(error, '전화 예약을 넣지 못했어요.'), 'info') },
    );
  return (
    <form className={styles.section} onSubmit={(event) => { event.preventDefault(); if (name.trim()) submit(); }}>
      <section className={styles.panel}>
      <header>전화로 받은 예약</header>
      <table className={`${styles.table} ${styles.form}`}>
        <tbody>
          <tr><th scope="row">코트</th><td>{slot.courtName}</td></tr>
          <tr><th scope="row">날짜</th><td>{dayLabel(slot.date)}</td></tr>
          <tr><th scope="row">시간</th><td>{minuteLabel(slot.startMinute)} ~ {minuteLabel(slot.startMinute + slot.slotMinutes)}</td></tr>
          <tr>
            <th scope="row">예약자 이름</th>
            <td><input className="tm-input" aria-label="예약자 이름" value={name} maxLength={30} placeholder="예: 김예시" onChange={(event) => setName(event.target.value)} /></td>
          </tr>
          <tr>
            <th scope="row">추가 정보</th>
            <td>
              {more ? (
                <div className={styles.stack}>
                  <input className="tm-input" type="tel" aria-label="연락처" value={phone} maxLength={30} placeholder="연락처" onChange={(event) => setPhone(event.target.value)} />
                  <input className="tm-input" aria-label="메모" value={memo} maxLength={200} placeholder="메모 (예: 월 대관)" onChange={(event) => setMemo(event.target.value)} />
                </div>
              ) : (
                <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={() => setMore(true)}>연락처·메모 더하기</button>
              )}
            </td>
          </tr>
          <tr>
            <th scope="row">반복</th>
            <td>
              <div className={styles.two} role="group" aria-label="반복">
                <button type="button" className={styles.choice} aria-pressed={!weekly} onClick={() => setWeekly(false)}>이번만</button>
                <button type="button" className={styles.choice} aria-pressed={weekly} onClick={() => setWeekly(true)}>매주 {WEEKDAYS[slot.weekday]}요일</button>
              </div>
            </td>
          </tr>
          {weekly ? (
            <tr>
              <th scope="row">반복 횟수</th>
              <td>
                <div className={styles.stack}>
                  <span className={styles.stepper}>
                    <button type="button" aria-label="반복 횟수 줄이기" onClick={() => setWeeks((n) => Math.max(2, n - 1))}>−</button>
                    <b>{weeks}번</b>
                    <button type="button" aria-label="반복 횟수 늘리기" onClick={() => setWeeks((n) => Math.min(52, n + 1))}>+</button>
                  </span>
                  <span className={styles.note}>{dayLabel(slot.date)}부터 {weeks}주 동안</span>
                </div>
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      <div className={styles.formActions}><button type="submit" className="tm-btn tm-btn-lg tm-btn-primary" disabled={!name.trim() || create.isPending}>전화 예약 넣기</button></div>
      </section>
      <p className={styles.note}>돈은 구장에서 직접 받아요. 팀밋 결제에는 들어가지 않아요.</p>
      {toast}
    </form>
  );
}
