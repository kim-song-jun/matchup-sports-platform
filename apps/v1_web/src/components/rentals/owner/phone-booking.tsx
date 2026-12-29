'use client';

import { useState } from 'react';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useToast } from '@/components/v1-ui/toast';
import { useOwnerAction, useOwnerPhoneBooking } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import type { RentalOwnerBooking } from '@/types/rental';
import { clock, dayLabel, minuteLabel, WEEKDAYS } from '../rental-format';
import styles from '../rentals.module.css';

export interface PhoneSlot {
  courtId: string;
  courtName: string;
  date: string;
  weekday: number;
  startMinute: number;
}

/** 넣은 전화 예약. 구장이 직접 취소할 수 있는 건 이것뿐이다. */
export function PhoneBookingDetail({ booking, onDone }: { booking: RentalOwnerBooking; onDone: () => void }) {
  const action = useOwnerAction();
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  const cancel = async (series: boolean) => {
    const title = series ? '이 날부터 모두 취소할까요?' : '전화 예약을 취소할까요?';
    if (!(await confirm({ title, message: `${booking.guest?.name ?? ''} · ${dayLabel(booking.startsAt)} ${clock(booking.startsAt)}`, confirmLabel: '예약 취소', cancelLabel: '닫기', tone: 'danger' }))) return;
    action.mutate({ id: booking.id, action: series ? 'cancel-series' : 'cancel' }, { onSuccess: onDone, onError: (error) => showToast(extractErrorMessage(error, '취소하지 못했어요.'), 'info') });
  };
  return (
    <div className={styles.section}>
      <div>
        <div className={styles.kv}><span>예약자</span><span>{booking.guest?.name}</span></div>
        <div className={styles.kv}><span>코트</span><span>{booking.court.name}</span></div>
        <div className={styles.kv}><span>시간</span><span>{dayLabel(booking.startsAt)} {clock(booking.startsAt)}~{clock(booking.endsAt)}</span></div>
        {booking.guest?.phone ? <div className={styles.kv}><span>연락처</span><span>{booking.guest.phone}</span></div> : null}
        {booking.guest?.memo ? <div className={styles.kv}><span>메모</span><span>{booking.guest.memo}</span></div> : null}
      </div>
      <div className={styles.actions}>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={action.isPending} onClick={() => void cancel(false)}>전화 예약 취소하기</button>
        {booking.seriesId ? <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={action.isPending} onClick={() => void cancel(true)}>이 날부터 모두 취소</button> : null}
      </div>
      {ConfirmModal}
      {toast}
    </div>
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
      <div>
        <div className={styles.kv}><span>코트</span><span>{slot.courtName}</span></div>
        <div className={styles.kv}><span>날짜</span><span>{dayLabel(slot.date)}</span></div>
        <div className={styles.kv}><span>시간</span><span>{minuteLabel(slot.startMinute)}</span></div>
      </div>
      <label className={styles.field}>예약자 이름
        <input className="tm-input" value={name} maxLength={30} placeholder="예: 김예시" onChange={(event) => setName(event.target.value)} />
      </label>
      {more ? (
        <>
          <label className={styles.field}>연락처
            <input className="tm-input" type="tel" value={phone} maxLength={30} placeholder="예: 010-0000-0000" onChange={(event) => setPhone(event.target.value)} />
          </label>
          <label className={styles.field}>메모
            <input className="tm-input" value={memo} maxLength={200} placeholder="예: 월 대관, 현장에서 결제" onChange={(event) => setMemo(event.target.value)} />
          </label>
        </>
      ) : (
        <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={() => setMore(true)}>연락처·메모 더하기</button>
      )}
      <div className={styles.actions} role="group" aria-label="반복">
        <button type="button" className={`tm-chip${weekly ? '' : ' tm-chip-active'}`} aria-pressed={!weekly} onClick={() => setWeekly(false)}>이번만</button>
        <button type="button" className={`tm-chip${weekly ? ' tm-chip-active' : ''}`} aria-pressed={weekly} onClick={() => setWeekly(true)}>매주 {WEEKDAYS[slot.weekday]}요일</button>
      </div>
      {weekly ? (
        <div className={styles.line}>
          <span className={styles.stepper}>
            <button type="button" aria-label="반복 횟수 줄이기" onClick={() => setWeeks((n) => Math.max(2, n - 1))}>−</button>
            <b>{weeks}번</b>
            <button type="button" aria-label="반복 횟수 늘리기" onClick={() => setWeeks((n) => Math.min(52, n + 1))}>+</button>
          </span>
          <span className={styles.note}>{dayLabel(slot.date)}부터 {weeks}주 동안</span>
        </div>
      ) : null}
      <button type="submit" className="tm-btn tm-btn-md tm-btn-primary tm-btn-block" disabled={!name.trim() || create.isPending}>전화 예약 넣기</button>
      <p className={styles.note}>돈은 구장에서 직접 받아요. 팀밋 결제에는 들어가지 않아요. 이용자에게는 이름 없이 예약됨으로만 보여요.</p>
      {toast}
    </form>
  );
}
