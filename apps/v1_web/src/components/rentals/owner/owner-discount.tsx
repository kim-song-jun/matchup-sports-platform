'use client';

import { useState } from 'react';
import { useToast } from '@/components/v1-ui/toast';
import { useOwnerCourt, useOwnerDiscount } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import type { RentalOwnerVenue } from '@/types/rental';
import { lengthLabel, won } from '../rental-format';
import styles from '../rentals.module.css';
import { Stepper } from './owner-times';
import { discountedPrice } from './discount-price';

const HOURS = Array.from({ length: 18 }, (_, i) => i + 6);

export function OwnerDiscount({ venue }: { venue: RentalOwnerVenue }) {
  const [d24, setD24] = useState(venue.discount24hPercent);
  const [d6, setD6] = useState(venue.discount6hPercent);
  const [min, setMin] = useState(venue.minPriceWon ?? 0);
  const [excluded, setExcluded] = useState(venue.discountExcludedHours);
  const save = useOwnerDiscount();
  const court = useOwnerCourt();
  const { showToast, toast } = useToast();
  const fail = (error: unknown) => showToast(extractErrorMessage(error, '저장하지 못했어요.'), 'info');
  // 여는 시간이 아직 없으면 전체 시각을 보여 준다. 빼 둔 시각은 다시 켤 수 있게 남긴다.
  const hours = venue.openHours.length ? [...new Set([...venue.openHours, ...excluded])].sort((a, b) => a - b) : HOURS;

  return (
    <>
      <section className={styles.panel}>
        <header>할인 설정<span>안 팔린 시간에만 적용</span></header>
        <table className={`${styles.table} ${styles.form}`}>
          <tbody>
            <tr><th scope="row">24시간 전부터</th><td><Stepper value={d24} label="24시간 전 할인" format={(v) => `${v}%`} step={5} max={90} onChange={setD24} /></td></tr>
            <tr><th scope="row">6시간 전부터</th><td><Stepper value={d6} label="6시간 전 할인" format={(v) => `${v}%`} step={5} max={90} onChange={setD6} /></td></tr>
            <tr><th scope="row">가장 낮은 가격</th><td><Stepper value={min} label="가장 낮은 가격" format={(v) => (v ? won(v) : '없음')} step={5000} onChange={setMin} /></td></tr>
            <tr>
              <th scope="row">할인할 코트</th>
              <td>
                <div className={styles.actions}>
                  {venue.courts.map((c) => (
                    <button key={c.id} type="button" className={`tm-chip${c.discountEnabled ? ' tm-chip-active' : ''}`} aria-pressed={c.discountEnabled} disabled={court.isPending} onClick={() => court.mutate({ id: c.id, body: { discountEnabled: !c.discountEnabled } }, { onError: fail })}>{c.name}</button>
                  ))}
                </div>
              </td>
            </tr>
            <tr>
              <th scope="row">할인할 시간</th>
              <td>
                <div className={styles.actions}>
                  {hours.map((hour) => {
                    const on = !excluded.includes(hour);
                    return <button key={hour} type="button" className={`tm-chip${on ? ' tm-chip-active' : ''}`} aria-pressed={on} onClick={() => setExcluded((now) => (on ? [...now, hour] : now.filter((h) => h !== hour)))}>{hour}시</button>;
                  })}
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <div className={styles.formActions}>
          <button
            type="button"
            className="tm-btn tm-btn-lg tm-btn-primary"
            disabled={save.isPending}
            onClick={() => save.mutate({ venueId: venue.id, body: { discount24hPercent: d24, discount6hPercent: d6, minPriceWon: min || null, discountExcludedHours: excluded } }, { onSuccess: () => showToast('할인 설정을 저장했어요.'), onError: fail })}
          >
            저장
          </button>
        </div>
      </section>
      <section className={styles.panel}>
        <header>적용 결과<span>{venue.courts.every((c) => c.slotMinutes === venue.courts[0]?.slotMinutes) && venue.courts[0] ? `${lengthLabel(venue.courts[0].slotMinutes)} ` : ''}기본 가격 기준</span></header>
        <div className={styles.scroll}>
          <table className={styles.table}>
            <thead><tr><th>남은 시간</th><th className={styles.num}>할인율</th>{venue.courts.map((c) => <th key={c.id} className={styles.num}>{c.name}</th>)}</tr></thead>
            <tbody>
              {([['24시간 넘게', 0], ['24시간 안', d24], ['6시간 안', d6]] as const).map(([label, percent]) => (
                <tr key={label}>
                  <td><b>{label}</b></td>
                  <td className={styles.num}>{percent ? `${percent}%` : '-'}</td>
                  {venue.courts.map((c) => {
                    const { amount, floored } = discountedPrice(c.priceWon, c.discountEnabled ? percent : 0, min);
                    return <td key={c.id} className={styles.num}>{won(amount)}{floored ? <small>가장 낮은 가격</small> : null}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {toast}
    </>
  );
}
