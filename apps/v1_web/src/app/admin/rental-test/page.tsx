'use client';

import { useState } from 'react';
import { AdminButton, AdminPageHeader } from '@/components/admin';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useV1AdminMe } from '@/hooks/admin/use-v1-admin-console';
import {
  useCancelSeries, useCreateBooking, useCreateOpenTime, useCreatePhoneBooking, useDeleteBooking, useDeleteOpenTime, useRentalBookings,
  useRentalSlots, useRentalVenue, useRentalVenues, useUpdateBooking,
} from '@/hooks/use-v1-rental';
import { BOOKING_NEXT, BOOKING_STATUS_LABEL, type RentalBookingStatus } from '@/types/rental';

const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
/** 여는 시간은 요일마다 한 건이다. 평일·주말을 고르면 요일 수만큼 나눠 저장한다. */
const DAY_GROUPS: Record<string, number[]> = { 평일: [1, 2, 3, 4, 5], 주말: [6, 0] };
const INPUT = 'h-9 rounded border border-[var(--list-row-border)] bg-[var(--card-surface)] px-2 text-[length:var(--font-size-input)] md:text-[length:var(--font-size-label)]';
const fmtMinute = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMinute = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const kstTime = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3_600_000).toISOString().slice(5, 16).replace('T', ' ');
const todayKst = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

/**
 * 대관 API 를 눌러 보는 임시 화면. 디자인 없이 조회·저장·수정·삭제만 되고, 서버가 준 응답(오류 포함)을 그대로 보여 준다.
 * 이용자 화면이 만들어지면 이 화면은 없앤다.
 */
export default function RentalTestPage() {
  const canWrite = useAdminCanWrite();
  const { data: me } = useV1AdminMe();
  const venues = useRentalVenues();
  const [venueId, setVenueId] = useState<string | null>(null);
  const [courtId, setCourtId] = useState<string | null>(null);
  const [date, setDate] = useState(todayKst());
  const [statusFilter, setStatusFilter] = useState('');
  const [result, setResult] = useState<unknown>(null);
  const [weekday, setWeekday] = useState('3');
  const [from, setFrom] = useState('18:00');
  const [to, setTo] = useState('24:00');
  const [price, setPrice] = useState('');
  const [bookerId, setBookerId] = useState('');
  const [phoneAt, setPhoneAt] = useState('20:00');
  const [guest, setGuest] = useState({ name: '', phone: '', memo: '', weeks: '1' });

  const venue = useRentalVenue(venueId ?? venues.data?.items[0]?.id ?? null).data?.venue;
  const court = venue?.courts.find((c) => c.id === courtId) ?? venue?.courts[0];
  const slots = useRentalSlots(court?.id ?? null, date);
  const bookings = useRentalBookings({ venueId: venue?.id, status: statusFilter });
  const addOpen = useCreateOpenTime();
  const delOpen = useDeleteOpenTime();
  const addBooking = useCreateBooking();
  const setBooking = useUpdateBooking();
  const delBooking = useDeleteBooking();
  const addPhone = useCreatePhoneBooking();
  const cancelSeries = useCancelSeries();

  const run = async (call: () => Promise<unknown>) => {
    try { setResult(await call()); } catch (error) { setResult({ error: (error as { code?: string; message?: string }).code, message: (error as Error).message }); }
  };
  const booker = bookerId || me?.userId || '';

  return (
    <div className="flex flex-col gap-5 text-[length:var(--font-size-label)]">
      <AdminPageHeader title="대관 테스트" description="디자인 없는 임시 화면이에요. 서버 응답을 아래에 그대로 보여 줘요." />
      <section className="flex flex-wrap items-center gap-2">
        <select className={INPUT} aria-label="구장" value={venue?.id ?? ''} onChange={(e) => { setVenueId(e.target.value); setCourtId(null); }}>
          {venues.data?.items.map((v) => <option key={v.id} value={v.id}>{v.name} ({v.status === 'published' ? '공개' : '준비 중'})</option>)}
        </select>
        <select className={INPUT} aria-label="코트" value={court?.id ?? ''} onChange={(e) => setCourtId(e.target.value)}>
          {venue?.courts.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.slotMinutes}분 · {c.priceWon.toLocaleString()}원 · {c.bookingMode === 'instant' ? '바로 예약' : '구장 확인'}</option>)}
        </select>
        {!venues.data?.items.length && <span className="text-[var(--text-muted)]">구장이 없어요. 먼저 구장을 등록하세요.</span>}
      </section>

      {court && (
        <section>
          <h2 className="mb-2 font-bold">여는 시간</h2>
          <ul className="mb-2 flex flex-col gap-1">
            {court.openTimes.map((t) => (
              <li key={t.id} className="flex items-center gap-2">
                <span>{t.kind === 'weekly' ? `매주 ${DAYS[t.weekday ?? 0]}요일` : t.date} {fmtMinute(t.startMinute)}~{fmtMinute(t.endMinute)} · {t.priceWon === null ? `기본 ${court.priceWon.toLocaleString()}원` : `${t.priceWon.toLocaleString()}원`}</span>
                {canWrite && <AdminButton size="sm" variant="ghost" onClick={() => void run(() => delOpen.mutateAsync(t.id))}>삭제</AdminButton>}
              </li>
            ))}
            {court.openTimes.length === 0 && <li className="text-[var(--text-muted)]">아직 없어요.</li>}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <select className={INPUT} aria-label="요일" value={weekday} onChange={(e) => setWeekday(e.target.value)}>{DAYS.map((d, i) => <option key={d} value={i}>{d}요일</option>)}{Object.keys(DAY_GROUPS).map((g) => <option key={g} value={g}>{g}</option>)}</select>
            <input className={INPUT} aria-label="시작" value={from} onChange={(e) => setFrom(e.target.value)} size={6} />~
            <input className={INPUT} aria-label="끝" value={to} onChange={(e) => setTo(e.target.value)} size={6} />
            <input className={INPUT} aria-label="이 시간대 가격" inputMode="numeric" placeholder="가격 (비우면 기본)" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} size={16} />
            <AdminButton size="sm" variant="accent" disabled={!canWrite} onClick={() => void run(async () => {
              const saved = [];
              for (const day of DAY_GROUPS[weekday] ?? [Number(weekday)]) {
                try {
                  saved.push(await addOpen.mutateAsync({ courtId: court.id, body: { kind: 'weekly', weekday: day, startMinute: toMinute(from), endMinute: toMinute(to), priceWon: price ? Number(price) : null } }));
                } catch (error) {
                  // 요일마다 따로 저장하므로, 중간에 실패하면 어디까지 저장됐는지 알려 준다.
                  throw Object.assign(new Error(`${saved.length}개 저장 후 ${DAYS[day]}요일에서 실패: ${(error as Error).message}`), { code: (error as { code?: string }).code });
                }
              }
              return saved;
            })}>매주 열기 추가</AdminButton>
          </div>
        </section>
      )}

      {court && (
        <section>
          <h2 className="mb-2 font-bold">빈 시간과 가격</h2>
          <input type="date" className={`${INPUT} mb-2`} value={date} onChange={(e) => setDate(e.target.value)} aria-label="날짜" />
          <input className={`${INPUT} mb-2 ml-2 w-[22rem]`} placeholder="대관한 회원 ID (비우면 내 계정)" value={bookerId} onChange={(e) => setBookerId(e.target.value)} />
          <ul className="flex flex-col gap-1">
            {slots.data?.slots.map((s) => (
              <li key={s.startsAt} className="flex flex-wrap items-center gap-2">
                <span className="w-24">{kstTime(s.startsAt).slice(6)}~{kstTime(s.endsAt).slice(6)}</span>
                <span className="w-16">{s.state === 'free' ? '비어 있음' : s.state === 'booked' ? '예약됨' : '지남'}</span>
                <span>{s.amountWon.toLocaleString()}원{s.discountPercent > 0 && ` (정가 ${s.baseAmountWon.toLocaleString()}원, ${s.discountPercent}% 할인)`}</span>
                {canWrite && s.state === 'free' && <AdminButton size="sm" variant="accent" onClick={() => void run(() => addBooking.mutateAsync({ courtId: court.id, bookerUserId: booker, startsAt: s.startsAt }))}>예약 넣기</AdminButton>}
              </li>
            ))}
            {slots.data && slots.data.slots.length === 0 && <li className="text-[var(--text-muted)]">이 날은 여는 시간이 없어요.</li>}
          </ul>
        </section>
      )}

      {court && (
        <section>
          <h2 className="mb-2 font-bold">전화 예약 넣기</h2>
          <p className="mb-2 text-[var(--text-muted)]">위에서 고른 날짜({date})에 넣어요. 열지 않은 시간에도 넣을 수 있고, 앱 예약이 있는 시간에는 넣을 수 없어요.</p>
          <div className="flex flex-wrap items-center gap-2">
            <input className={INPUT} aria-label="시작 시각" value={phoneAt} onChange={(e) => setPhoneAt(e.target.value)} size={6} />
            <input className={INPUT} aria-label="예약자 이름" placeholder="예약자 이름" value={guest.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} size={12} />
            <input className={INPUT} aria-label="연락처" placeholder="연락처 (선택)" value={guest.phone} onChange={(e) => setGuest({ ...guest, phone: e.target.value })} size={14} />
            <input className={INPUT} aria-label="메모" placeholder="메모 (선택)" value={guest.memo} onChange={(e) => setGuest({ ...guest, memo: e.target.value })} size={16} />
            <select className={INPUT} aria-label="반복" value={guest.weeks} onChange={(e) => setGuest({ ...guest, weeks: e.target.value })}>
              <option value="1">이번만</option>
              {[4, 8, 12, 26, 52].map((n) => <option key={n} value={n}>매주 {n}번</option>)}
            </select>
            <AdminButton size="sm" variant="accent" disabled={!canWrite || !guest.name.trim()} onClick={() => void run(() => addPhone.mutateAsync({ courtId: court.id, startsAt: `${date}T${phoneAt}:00+09:00`, guestName: guest.name, guestPhone: guest.phone || undefined, memo: guest.memo || undefined, repeatWeeks: Number(guest.weeks) }))}>전화 예약 넣기</AdminButton>
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-2 font-bold">예약</h2>
        <select className={`${INPUT} mb-2`} aria-label="상태" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">전체 상태</option>
          {Object.entries(BOOKING_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <ul className="flex flex-col gap-2">
          {bookings.data?.items.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--list-row-border)] p-2">
              <b>{b.bookingNo}</b>
              <span>{b.court.name} {kstTime(b.startsAt)}~{kstTime(b.endsAt).slice(6)}</span>
              <span>{b.guest ? `전화 예약 · ${b.guest.name}${b.guest.memo ? ` · ${b.guest.memo}` : ''}` : `${b.amountWon.toLocaleString()}원`}</span>
              <span className="rounded bg-[var(--surface-soft)] px-1.5">{BOOKING_STATUS_LABEL[b.status]}</span>
              {canWrite && BOOKING_NEXT[b.status].map((next: RentalBookingStatus) => (
                <AdminButton key={next} size="sm" variant="ghost" onClick={() => void run(() => setBooking.mutateAsync({ id: b.id, body: { status: next } }))}>→ {BOOKING_STATUS_LABEL[next]}</AdminButton>
              ))}
              {canWrite && b.seriesId && b.status === 'confirmed' && <AdminButton size="sm" variant="ghost" onClick={() => void run(() => cancelSeries.mutateAsync(b.id))}>이 날부터 모두 취소</AdminButton>}
              {canWrite && ['waiting', 'rejected', 'expired', 'cancelled'].includes(b.status) && <AdminButton size="sm" variant="ghost" onClick={() => void run(() => delBooking.mutateAsync(b.id))}>지우기</AdminButton>}
            </li>
          ))}
          {bookings.data?.items.length === 0 && <li className="text-[var(--text-muted)]">예약이 없어요.</li>}
        </ul>
      </section>

      <section>
        <h2 className="mb-2 font-bold">마지막 응답</h2>
        <pre className="max-h-64 overflow-auto rounded-lg bg-[var(--surface-soft)] p-3 text-[length:var(--font-size-caption)]">{result === null ? '—' : JSON.stringify(result, null, 2)}</pre>
      </section>
    </div>
  );
}
