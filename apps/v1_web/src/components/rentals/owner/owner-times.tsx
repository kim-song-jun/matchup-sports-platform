'use client';

import { useState } from 'react';
import { ChevronLeftIcon } from 'lucide-react';
import { DateStrip } from '@/components/browse/date-strip';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useToast } from '@/components/v1-ui/toast';
import { useCopyPrices, useOpenRange, useOwnerBookings, useOwnerCourt, useOwnerWeek, useRulePrice, useToggleSlot } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import { toKstDateString } from '@/lib/kst-calendar';
import type { RentalOwnerCourt, RentalOwnerVenue, RentalPriceRule, RentalWeek, RentalWeekCell } from '@/types/rental';
import { dayLabel, lengthLabel, minuteLabel, WEEKDAYS, won } from '../rental-format';
import styles from '../rentals.module.css';
import { PhoneBookingDetail, PhoneBookingForm, type PhoneSlot } from './phone-booking';
import { basisDate } from './owner-shell';
import { groupPriceRules, shiftDate } from './price-rules';

type Mode = 'weekly' | 'date' | 'phone';
type Fail = (fallback: string) => (error: unknown) => void;

const PRICE_STEP = 5000;
const MODES: [Mode, string, string][] = [
  ['weekly', '매주 여는 시간', '대관을 받을 시간을 눌러요. 매주 똑같이 열려요.'],
  ['date', '이 날만 더 열기', '매주 여는 시간 말고, 이 날짜에만 더 열 시간을 눌러요.'],
  ['phone', '전화 예약 넣기', '전화로 받은 시간을 눌러요. 이용자에게는 예약됨으로만 보여요.'],
];

export function Stepper({ value, label, format, step, min = 0, max = 10_000_000, onChange }: { value: number; label: string; format: (v: number) => string; step: number; min?: number; max?: number; onChange: (v: number) => void }) {
  return (
    <span className={styles.stepper}>
      <button type="button" aria-label={`${label} 줄이기`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>−</button>
      <b>{format(value)}</b>
      <button type="button" aria-label={`${label} 늘리기`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>+</button>
    </span>
  );
}

export function OwnerTimes({ venue }: { venue: RentalOwnerVenue }) {
  const [courtId, setCourtId] = useState('');
  const court = venue.courts.find((c) => c.id === courtId) ?? venue.courts[0];
  if (!court) return <p className={styles.note}>등록된 코트가 없어요. 팀밋에 문의해 주세요.</p>;
  return (
    <>
      <div className={`${styles.tabs} ${styles.courtTabs}`} role="group" aria-label="코트">
        {venue.courts.map((c) => (
          <button key={c.id} type="button" aria-pressed={c.id === court.id} onClick={() => setCourtId(c.id)}>{c.name}</button>
        ))}
      </div>
      <CourtTimes key={court.id} venue={venue} court={court} />
    </>
  );
}

function CourtTimes({ venue, court }: { venue: RentalOwnerVenue; court: RentalOwnerCourt }) {
  const [today] = useState(() => toKstDateString(new Date()));
  const [from, setFrom] = useState(today);
  const [day, setDay] = useState(today);
  const [mode, setMode] = useState<Mode>('weekly');
  const [form, setForm] = useState<PhoneSlot | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const week = useOwnerWeek(court.id, from);
  const bookings = useOwnerBookings(venue.id);
  const toggle = useToggleSlot();
  const { showToast, toast } = useToast();
  const fail: Fail = (fallback) => (error) => showToast(extractErrorMessage(error, fallback), 'info');
  const detail = bookings.data?.items.find((b) => b.id === detailId) ?? null;

  const move = (days: number) => {
    const next = shiftDate(from, days);
    setFrom(next < today ? today : next);
    setDay(next < today ? today : next);
  };

  // 폰 날짜 줄에서 보이는 주를 벗어난 날을 고르면 그날부터 다시 읽는다.
  const pick = (next: string) => {
    setDay(next);
    if (next < from || next > shiftDate(from, 6)) setFrom(next);
  };

  const press = (date: string, weekday: number, cell: RentalWeekCell) => {
    setForm(null);
    setDetailId(null);
    if (cell.state === 'phone') return setDetailId(cell.bookingId);
    if (cell.state === 'booked') return showToast(mode === 'phone' ? '이미 앱 예약이 있는 시간이에요.' : '예약이 있는 시간은 닫을 수 없어요.', 'info');
    if (mode === 'phone') return setForm({ courtId: court.id, courtName: court.name, date, weekday, startMinute: cell.startMinute, slotMinutes: court.slotMinutes });
    toggle.mutate({ courtId: court.id, date, startMinute: cell.startMinute, repeat: mode }, { onError: fail('시간을 바꾸지 못했어요.') });
  };

  const cellButton = (data: RentalWeek, date: string, weekday: number, cell: RentalWeekCell) => {
    const open = cell.state === 'open';
    const label = cell.state === 'phone' ? `전화 예약 ${cell.guestName ?? ''}` : cell.state === 'booked' ? '예약됨' : open ? `열림 ${won(cell.priceWon ?? 0)}` : '닫힘';
    return (
      <button
        type="button"
        className={`${styles.cell}${open ? ` ${styles.cellOpen}` : ''}${cell.state === 'booked' ? ` ${styles.cellBooked}` : ''}${cell.state === 'phone' ? ` ${styles.cellPhone}` : ''}`}
        aria-label={`${dayLabel(date)} ${minuteLabel(cell.startMinute)} ${label}`}
        // 「이 날만」에서는 매주 열리는 칸을 닫을 수 없다.
        disabled={toggle.isPending || (mode === 'date' && open && !cell.fromDate)}
        onClick={() => press(date, weekday, cell)}
      >
        {cell.state === 'phone' ? <>전화 예약<small>{cell.guestName}</small></> : cell.state === 'booked' ? '예약됨' : open ? <>열림<small>{((cell.priceWon ?? 0) / 10_000).toLocaleString('ko-KR')}만</small></> : mode === 'phone' ? '넣기' : '열기'}
      </button>
    );
  };

  const data = week.data;
  const shown = data?.days.find((d) => d.date === day) ?? data?.days[0];

  // 시안: 전화 예약은 시간표 아래에 덧붙이지 않고 따로 보여 준다.
  if (form || detail) {
    const close = () => { setForm(null); setDetailId(null); };
    return (
      <div className={styles.phoneView}>
        <button type="button" className={styles.back} onClick={close}><ChevronLeftIcon size={18} strokeWidth={2.2} aria-hidden="true" />시간표</button>
        <header className={styles.ownerHead}>
          <h1 className={styles.title}>전화 예약</h1>
          <span className="tm-text-caption">{venue.name} · {basisDate()} 기준</span>
        </header>
        {form ? (
          <PhoneBookingForm key={`${form.date}-${form.startMinute}`} slot={form} onDone={() => { close(); showToast('전화 예약을 넣었어요.'); }} />
        ) : (
          <>
            <section className={styles.panel}>
              <header>{detail!.guest?.name ?? '전화 예약'}</header>
              <PhoneBookingDetail booking={detail!} onDone={() => { close(); showToast('전화 예약을 취소했어요.'); }} />
            </section>
            <p className={styles.note}>이용자에게는 이름 없이 예약됨으로만 보여요.</p>
          </>
        )}
        {toast}
      </div>
    );
  }

  return (
    <div className={styles.columns}>
      <div className={styles.box}>
        <div className={styles.modes}>
          {MODES.map(([value, label]) => (
            <button key={value} type="button" className={styles.choice} aria-pressed={mode === value} onClick={() => { setMode(value); setForm(null); setDetailId(null); }}>{label}</button>
          ))}
        </div>
        <p className={styles.note}>{MODES.find(([value]) => value === mode)![2]}</p>
        <div className={styles.weekNarrow}>
          <DateStrip value={day} onChange={(next) => pick(next ?? today)} />
        </div>
        {!data || !shown ? (
          week.isError ? <p className={styles.note}>시간표를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.</p> : <div className="tm-skeleton" style={{ height: 320 }} aria-hidden="true" />
        ) : (
          <>
            <div className={styles.weekWide}>
              <div className={styles.line}>
                <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" disabled={from <= today} onClick={() => move(-7)}>이전 주</button>
                <b className="tm-text-label">{dayLabel(from)} ~ {dayLabel(shiftDate(from, 6))}</b>
                <button type="button" className="tm-btn tm-btn-sm tm-btn-neutral" onClick={() => move(7)}>다음 주</button>
              </div>
              <table className={styles.week}>
                <thead>
                  <tr>
                    <td style={{ width: 56 }} />
                    {data.days.map((d) => <th key={d.date} scope="col" className={d.weekday === 6 ? styles.sat : d.weekday === 0 ? styles.sun : undefined}>{WEEKDAYS[d.weekday]}<b>{Number(d.date.slice(8))}</b></th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((startMinute, row) => (
                    <tr key={startMinute}>
                      <th scope="row">{minuteLabel(startMinute)}</th>
                      {data.days.map((d) => <td key={d.date}>{cellButton(data, d.date, d.weekday, d.cells[row])}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={styles.weekNarrow}>
              {shown.cells.map((cell) => (
                <div key={cell.startMinute} className={styles.hourRow}>
                  <b>{minuteLabel(cell.startMinute)} ~ {minuteLabel(cell.startMinute + court.slotMinutes)}</b>
                  {cellButton(data, shown.date, shown.weekday, cell)}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      <PriceSettings court={court} fail={fail} done={showToast} courtCount={venue.courts.length} />
      {toast}
    </div>
  );
}

function PriceSettings({ court, courtCount, fail, done }: { court: RentalOwnerCourt; courtCount: number; fail: Fail; done: (text: string) => void }) {
  const update = useOwnerCourt();
  const rulePrice = useRulePrice();
  const openRange = useOpenRange();
  const copy = useCopyPrices();
  const { confirm, ConfirmModal } = useConfirm();
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [start, setStart] = useState(18 * 60);
  const [end, setEnd] = useState(22 * 60);
  const [price, setPrice] = useState(court.priceWon);
  const [allCourts, setAllCourts] = useState(false);
  const setCourt = (body: { bookingMode?: 'instant' | 'approval'; priceWon?: number }) => update.mutate({ id: court.id, body }, { onError: fail('바꾸지 못했어요.') });
  const setRule = (rules: RentalPriceRule[], priceWon: number | null) => rulePrice.mutate({ openTimeIds: rules.map((r) => r.id), priceWon }, { onError: fail('가격을 바꾸지 못했어요.') });
  const flip = (days: number[]) => setWeekdays((now) => (days.every((d) => now.includes(d)) ? now.filter((d) => !days.includes(d)) : [...new Set([...now, ...days])]));
  const hours = Array.from({ length: 25 }, (_, h) => h * 60);

  const copyAll = async () => {
    if (!(await confirm({ title: '다른 코트에 복사할까요?', message: '다른 코트의 매주 여는 시간과 가격이 이 코트와 똑같아져요. 이미 확정된 예약의 가격은 바뀌지 않아요.', confirmLabel: '복사', cancelLabel: '닫기' }))) return;
    copy.mutate(court.id, { onSuccess: () => done('다른 코트에 복사했어요.'), onError: fail('복사하지 못했어요.') });
  };

  return (
    <aside className={styles.section}>
      <section className={styles.box}>
          <h2 className={styles.boxTitle}>예약 받는 방식</h2>
          <div className={styles.two}>
            {([['instant', '바로 결제'], ['approval', '확인 후 결제']] as const).map(([value, label]) => (
              <button key={value} type="button" className={styles.choice} aria-pressed={court.bookingMode === value} disabled={update.isPending} onClick={() => setCourt({ bookingMode: value })}>{label}</button>
            ))}
          </div>
          <p className={styles.note}>{court.bookingMode === 'instant' ? '먼저 신청한 팀이 승인 없이 바로 결제해요.' : '요청을 보고 승인하면 그 팀에 결제 창이 열려요.'}</p>
      </section>
      <section className={styles.box}>
          <h2 className={styles.boxTitle}>{lengthLabel(court.slotMinutes)} 대관료</h2>
          <div className={styles.priceRow}>
            <b>기본 가격</b>
            <Stepper value={court.priceWon} label="기본 가격" format={won} step={PRICE_STEP} onChange={(v) => setCourt({ priceWon: v })} />
          </div>
          {groupPriceRules(court.priceRules).map((group) => (
            <div key={group.key} className={styles.priceRow}>
              <span className={styles.line}>
                <b>{group.label}</b>
                <button type="button" className="tm-btn tm-btn-sm tm-btn-ghost" disabled={rulePrice.isPending} onClick={() => setRule(group.rules, null)}>빼기</button>
              </span>
              <Stepper value={group.priceWon} label={`${group.label} 가격`} format={won} step={PRICE_STEP} onChange={(v) => setRule(group.rules, v)} />
            </div>
          ))}
          <h2 className={styles.boxTitle}>가격 한 번에 넣기</h2>
          <div className={styles.actions} role="group" aria-label="요일">
            {([['평일', [1, 2, 3, 4, 5]], ['주말', [6, 0]]] as const).map(([label, days]) => (
              <button key={label} type="button" className={`tm-chip${days.every((d) => weekdays.includes(d)) ? ' tm-chip-active' : ''}`} onClick={() => flip([...days])}>{label}</button>
            ))}
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button key={d} type="button" className={`tm-chip${weekdays.includes(d) ? ' tm-chip-active' : ''}`} aria-pressed={weekdays.includes(d)} onClick={() => flip([d])}>{WEEKDAYS[d]}</button>
            ))}
          </div>
          <div className={styles.two}>
            <label className={styles.field}>시작
              <select className="tm-input tm-input-select" value={start} onChange={(e) => setStart(Number(e.target.value))}>{hours.slice(0, 24).map((m) => <option key={m} value={m}>{minuteLabel(m)}</option>)}</select>
            </label>
            <label className={styles.field}>끝
              <select className="tm-input tm-input-select" value={end} onChange={(e) => setEnd(Number(e.target.value))}>{hours.slice(1).map((m) => <option key={m} value={m}>{minuteLabel(m)}</option>)}</select>
            </label>
          </div>
          <div className={styles.priceRow}>
            <b>고른 요일에 넣을 가격</b>
            <Stepper value={price} label="일괄 가격" format={won} step={PRICE_STEP} onChange={setPrice} />
          </div>
          {courtCount > 1 ? (
            <div className={styles.actions}>
              <button type="button" className={`tm-chip${allCourts ? ' tm-chip-active' : ''}`} aria-pressed={allCourts} onClick={() => setAllCourts((on) => !on)}>모든 코트에 같이</button>
            </div>
          ) : null}
          <button
            type="button"
            className={`tm-btn tm-btn-md tm-btn-neutral tm-btn-block ${styles.fullButton}`}
            disabled={!weekdays.length || end <= start || openRange.isPending}
            onClick={() => openRange.mutate({ courtId: court.id, weekdays, startMinute: start, endMinute: end, priceWon: price, allCourts }, { onSuccess: () => { done('넣었어요.'); setWeekdays([]); }, onError: fail('넣지 못했어요.') })}
          >
            {weekdays.length ? `${weekdays.length}개 요일에 ${won(price)} 넣기` : '요일을 골라 주세요'}
          </button>
          {courtCount > 1 ? <button type="button" className={`tm-btn tm-btn-md tm-btn-neutral tm-btn-block ${styles.fullButton}`} disabled={copy.isPending} onClick={() => void copyAll()}>이 코트 가격표를 다른 코트에 복사</button> : null}
          <p className={styles.note}>이미 열린 칸은 그대로 두고, 시작 시각이 고른 시간 안에 있는 칸에만 가격을 넣어요. 닫혀 있던 시간은 새로 열려요. 이미 확정된 예약의 가격은 바뀌지 않아요.</p>
      </section>
      {ConfirmModal}
    </aside>
  );
}
