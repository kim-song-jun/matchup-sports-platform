'use client';

import { AdminButton, AdminStatusPill } from '@/components/admin';
import { useVenueAdAction } from '@/hooks/use-v1-rental';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { AD_DAYS, type RentalVenue } from '@/types/rental';

const STATE = { none: '광고 안 함', requested: '구장주가 신청했어요', active: '광고 중' } as const;
const STATE_STATUS = { none: 'draft', requested: 'requested', active: 'active' } as const;
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '');

/** 대관 목록 맨 위 광고. 구장주가 신청하면 여기서 승인·반려하고, 광고 중에는 멈출 수 있다. */
export function VenueAdPanel({
  venue,
  canWrite,
  onDone,
  embedded = false,
}: {
  venue: RentalVenue;
  canWrite: boolean;
  onDone: (message: string, tone?: 'error') => void;
  embedded?: boolean;
}) {
  const act = useVenueAdAction();
  const { ad } = venue;
  const run = (action: 'approve' | 'reject' | 'stop', days: number | undefined, done: string) =>
    act.mutate({ id: venue.id, action, days }, { onSuccess: () => onDone(done), onError: (error) => onDone(extractOperatorErrorMessage(error, '처리하지 못했어요.'), 'error') });
  const disabled = !canWrite || act.isPending;

  return (
    <section className={embedded ? 'flex flex-col gap-2' : 'rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] p-4 md:p-5'}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[length:var(--font-size-label)] font-bold text-[var(--text-strong)]">대관 목록 광고</h2>
        <AdminStatusPill status={STATE_STATUS[ad.state]} label={STATE[ad.state]} />
      </div>
      {ad.state === 'requested' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[length:var(--font-size-label)] text-[var(--text-body)]">{ad.requestedDays}일 · {day(ad.requestedAt)} 신청</span>
          <AdminButton size="sm" variant="primary" disabled={disabled} onClick={() => run('approve', undefined, `${ad.requestedDays}일 광고를 승인했어요.`)}>승인</AdminButton>
          <AdminButton size="sm" variant="subtle" disabled={disabled} onClick={() => run('reject', undefined, '신청을 반려했어요.')}>반려</AdminButton>
        </div>
      ) : null}
      {ad.state === 'active' ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[length:var(--font-size-label)] text-[var(--text-body)]">{day(ad.startsAt)} ~ {day(ad.endsAt)}</span>
          <AdminButton size="sm" variant="subtle" disabled={disabled} onClick={() => run('stop', undefined, '광고를 멈췄어요.')}>광고 멈추기</AdminButton>
        </div>
      ) : null}
      {ad.state === 'none' ? (
        venue.status === 'published' ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[length:var(--font-size-label)] text-[var(--text-body)]">신청 없이 바로 시작하려면</span>
            {AD_DAYS.map((days) => <AdminButton key={days} size="sm" variant="secondary" disabled={disabled} onClick={() => run('approve', days, `${days}일 광고를 시작했어요.`)}>{days}일</AdminButton>)}
          </div>
        ) : <p className="text-[length:var(--font-size-label)] text-[var(--text-muted)]">구장을 공개한 뒤에 광고할 수 있어요.</p>
      ) : null}
    </section>
  );
}
