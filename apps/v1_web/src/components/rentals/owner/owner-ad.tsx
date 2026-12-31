'use client';

import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { useToast } from '@/components/v1-ui/toast';
import { useRequestVenueAd, useStopVenueAd } from '@/hooks/use-v1-rental';
import { extractErrorMessage } from '@/lib/error-message';
import { AD_DAYS, type RentalOwnerVenue } from '@/types/rental';
import { dayLabel } from '../rental-format';
import styles from '../rentals.module.css';
import extra from '../venue-extras.module.css';

const STATE_LABEL = { none: '광고 안 함', requested: '팀밋이 확인 중', active: '광고 중' } as const;

/** 대관 목록 맨 위에 「광고」로 보이게 신청한다. 신청하면 팀밋이 확인한 뒤 승인하고, 승인한 때부터 기간이 시작된다. */
export function OwnerAd({ venue }: { venue: RentalOwnerVenue }) {
  const request = useRequestVenueAd();
  const stop = useStopVenueAd();
  const { confirm, ConfirmModal } = useConfirm();
  const { showToast, toast } = useToast();
  const { ad } = venue;
  const fail = (error: unknown) => showToast(extractErrorMessage(error, '처리하지 못했어요.'), 'info');

  const ask = async (days: number) => {
    if (!(await confirm({ title: `${days}일 광고를 신청할까요?`, message: '팀밋이 확인하고 승인하면 대관 목록 맨 위에 「광고」로 보여요. 승인한 때부터 기간이 시작돼요.', confirmLabel: '신청', cancelLabel: '닫기' }))) return;
    request.mutate({ venueId: venue.id, days }, { onSuccess: () => showToast('광고를 신청했어요. 팀밋이 확인할게요'), onError: fail });
  };
  const cancel = async () => {
    const message = ad.state === 'active' ? '지금 광고를 멈춰요. 남은 기간은 돌려받을 수 없어요.' : '신청을 거둬요. 언제든 다시 신청할 수 있어요.';
    if (!(await confirm({ title: ad.state === 'active' ? '광고를 멈출까요?' : '신청을 취소할까요?', message, confirmLabel: ad.state === 'active' ? '광고 멈추기' : '신청 취소', cancelLabel: '닫기', tone: 'danger' }))) return;
    stop.mutate(venue.id, { onSuccess: () => showToast(ad.state === 'active' ? '광고를 멈췄어요' : '신청을 취소했어요'), onError: fail });
  };

  return (
    <>
      <section className={styles.panel}>
        <header>목록 맨 위 광고<span>{STATE_LABEL[ad.state]}</span></header>
        <div className={`${styles.panelBody} ${extra.adPanel}`}>
          <p className={styles.note}>이용자가 대관 목록을 열면 광고 중인 구장이 가장 위에 「광고」 표시와 함께 나와요. 공개한 구장만 신청할 수 있어요.</p>
          {ad.state === 'active' && ad.endsAt ? (
            <div className={styles.kv}><span>광고 기간</span><span>{dayLabel(ad.startsAt ?? ad.endsAt)} ~ {dayLabel(ad.endsAt)}</span></div>
          ) : null}
          {ad.state === 'requested' ? <div className={styles.kv}><span>신청한 기간</span><span>{ad.requestedDays}일</span></div> : null}
          {ad.state === 'none' ? (
            venue.status === 'published' ? (
              <div className={extra.adChoices}>
                {AD_DAYS.map((days) => (
                  <button key={days} type="button" className="tm-btn tm-btn-md tm-btn-primary" disabled={request.isPending} onClick={() => void ask(days)}>{days}일 광고 신청</button>
                ))}
              </div>
            ) : (
              <p className={styles.note}>구장을 공개한 뒤에 신청할 수 있어요.</p>
            )
          ) : (
            <button type="button" className="tm-btn tm-btn-md tm-btn-neutral" disabled={stop.isPending} onClick={() => void cancel()}>{ad.state === 'active' ? '광고 멈추기' : '신청 취소'}</button>
          )}
        </div>
      </section>
      {ConfirmModal}
      {toast}
    </>
  );
}
