'use client';

import { useState } from 'react';
import { AdminButton, AdminDataTable, AdminLinkButton, AdminPageHeader, AdminToasts, useAdminToast } from '@/components/admin';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useRentalBookings, useUpdateBooking } from '@/hooks/use-v1-rental';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { BOOKING_STATUS_LABEL, type RentalBooking, type RentalBookingStatus } from '@/types/rental';

const CHIPS: Array<'' | RentalBookingStatus> = ['', 'requested', 'awaiting_payment', 'confirmed', 'waiting', 'cancelled', 'rejected', 'expired'];
const OPEN: RentalBookingStatus[] = ['waiting', 'requested', 'awaiting_payment', 'confirmed'];
const when = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export default function RentalBookingsAdminPage() {
  const canWrite = useAdminCanWrite();
  const [status, setStatus] = useState<'' | RentalBookingStatus>('');
  const { data, isLoading, isError, refetch } = useRentalBookings({ status });
  const update = useUpdateBooking();
  const { toasts, showToast, dismiss } = useAdminToast();
  const [asked, setAsked] = useState<{ booking: RentalBooking; to: 'rejected' | 'cancelled' } | null>(null);
  const nameOf = (b: RentalBooking) => (b.source === 'phone' ? `${b.guest?.name ?? ''} (전화)` : [b.team?.name, b.booker?.name].filter(Boolean).join(' · '));
  const change = (id: string, to: RentalBookingStatus, done: string) =>
    update.mutate({ id, body: { status: to } }, { onSuccess: () => { setAsked(null); showToast(done); }, onError: (e) => { setAsked(null); showToast(extractOperatorErrorMessage(e, '바꾸지 못했어요.'), 'error'); } });

  return (
    <>
      <AdminPageHeader
        title="대관 예약"
        description="구장주가 답하기 어려울 때 대신 승인·거절·취소해요. 대관한 사람에게 알림이 가요."
        action={<AdminLinkButton href="/admin/venues" variant="secondary">구장 목록</AdminLinkButton>}
      />
      <div className="mb-3 flex flex-wrap gap-2">
        {CHIPS.map((value) => (
          <button key={value} type="button" aria-pressed={status === value} onClick={() => setStatus(value)}
            className={`h-9 rounded-full px-3.5 text-[length:var(--font-size-caption)] font-semibold ${status === value ? 'bg-[var(--blue500)] text-white' : 'bg-[var(--surface-soft)] text-[var(--text-body)]'}`}>
            {value ? BOOKING_STATUS_LABEL[value] : '전체'}
          </button>
        ))}
      </div>
      <AdminDataTable
        rows={data?.items ?? []}
        keyExtractor={(b) => b.id}
        loading={isLoading}
        error={isError ? '예약을 불러오지 못했어요.' : undefined}
        onRetry={() => void refetch()}
        columns={[
          { key: 'no', header: '번호', width: 'w-[96px]', render: (b) => b.bookingNo },
          { key: 'court', header: '구장·코트', render: (b) => `${b.venue.name} ${b.court.name}` },
          { key: 'when', header: '이용 일시', render: (b) => when.format(new Date(b.startsAt)) },
          { key: 'who', header: '예약자', render: (b) => nameOf(b) || '—' },
          { key: 'amount', header: '금액', width: 'w-[104px]', render: (b) => `${b.amountWon.toLocaleString('ko-KR')}원` },
          { key: 'status', header: '상태', width: 'w-[96px]', render: (b) => BOOKING_STATUS_LABEL[b.status] },
        ]}
        actionsHeader=""
        renderActions={(b) => !canWrite || !OPEN.includes(b.status) ? null : (
          <span className="flex justify-end gap-1">
            {b.status === 'requested' ? (
              <>
                <AdminButton size="sm" variant="accent" disabled={update.isPending} onClick={() => change(b.id, 'awaiting_payment', '승인했어요.')}>승인</AdminButton>
                <AdminButton size="sm" variant="ghost" onClick={() => setAsked({ booking: b, to: 'rejected' })}>거절</AdminButton>
              </>
            ) : null}
            <AdminButton size="sm" variant="ghost" onClick={() => setAsked({ booking: b, to: 'cancelled' })}>취소</AdminButton>
          </span>
        )}
      />
      <ConfirmModal
        open={Boolean(asked)}
        title={asked?.to === 'rejected' ? '이 요청을 거절할까요?' : '이 예약을 취소할까요?'}
        message={asked ? `${asked.booking.bookingNo} · ${asked.booking.venue.name} ${asked.booking.court.name} · ${when.format(new Date(asked.booking.startsAt))}. 되돌릴 수 없어요.` : ''}
        confirmLabel={asked?.to === 'rejected' ? '거절' : '예약 취소'}
        cancelLabel="닫기"
        busy={update.isPending}
        onCancel={() => setAsked(null)}
        onConfirm={() => asked && change(asked.booking.id, asked.to, asked.to === 'rejected' ? '거절했어요.' : '취소했어요.')}
      />
      <AdminToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
