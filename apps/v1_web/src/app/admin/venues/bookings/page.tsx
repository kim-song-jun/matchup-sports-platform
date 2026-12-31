'use client';

import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AdminButton,
  AdminDataTable,
  AdminDetailRow,
  AdminFilterBar,
  AdminLinkButton,
  AdminPageHeader,
  AdminSlideDrawer,
  AdminStatusPill,
  AdminToasts,
  useAdminToast,
} from '@/components/admin';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useRentalBookings, useUpdateBooking } from '@/hooks/use-v1-rental';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { BOOKING_STATUS_LABEL, type RentalBooking, type RentalBookingStatus } from '@/types/rental';

const CHIPS: Array<'' | RentalBookingStatus> = [
  '',
  'requested',
  'awaiting_payment',
  'confirmed',
  'waiting',
  'cancelled',
  'rejected',
  'expired',
];
const OPEN: RentalBookingStatus[] = ['waiting', 'requested', 'awaiting_payment', 'confirmed'];
const when = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const timeOnly = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const PAYMENT_METHOD_LABEL: Record<'virtual_account' | 'card', string> = {
  virtual_account: '가상계좌',
  card: '카드 결제',
};

function nameOf(b: RentalBooking): string {
  return b.source === 'phone'
    ? `${b.guest?.name ?? ''} (전화)`.trim()
    : [b.team?.name, b.booker?.name].filter(Boolean).join(' · ');
}

function RentalBookingsAdminContent() {
  const searchParams = useSearchParams();
  const urlQ = searchParams.get('q') ?? '';
  const canWrite = useAdminCanWrite();
  const [status, setStatus] = useState<'' | RentalBookingStatus>('');
  const [query, setQuery] = useState(urlQ);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const lastSelectedRef = useRef<RentalBooking | null>(null);
  const { data, isLoading, isError, refetch } = useRentalBookings({ status });
  const update = useUpdateBooking();
  const { toasts, showToast, dismiss } = useAdminToast();
  const [asked, setAsked] = useState<{ booking: RentalBooking; to: 'rejected' | 'cancelled' } | null>(null);

  useEffect(() => {
    setQuery(urlQ);
  }, [urlQ]);

  useEffect(() => {
    setDrawerError(null);
  }, [selectedId]);

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((b) =>
      [
        b.bookingNo,
        b.venue.name,
        b.court.name,
        b.booker?.name ?? '',
        b.team?.name ?? '',
        b.guest?.name ?? '',
        b.guest?.phone ?? '',
      ].some((field) => field.toLowerCase().includes(q)),
    );
  }, [items, query]);

  const selected = useMemo(
    () => (selectedId ? items.find((b) => b.id === selectedId) ?? null : null),
    [items, selectedId],
  );
  if (selected) lastSelectedRef.current = selected;
  const drawerBooking = selected ?? lastSelectedRef.current;

  const statusOptions = useMemo(
    () =>
      CHIPS.map((value) => ({
        value,
        label: value ? BOOKING_STATUS_LABEL[value] : '전체',
      })),
    [],
  );

  const change = (id: string, to: RentalBookingStatus, done: string) => {
    setDrawerError(null);
    update.mutate(
      { id, body: { status: to } },
      {
        onSuccess: () => {
          setAsked(null);
          setDrawerError(null);
          if (selectedId === id) setSelectedId(null);
          showToast(done);
        },
        onError: (e) => {
          const message = extractOperatorErrorMessage(e, '바꾸지 못했어요.');
          setAsked(null);
          if (selectedId === id) setDrawerError(message);
          showToast(message, 'error');
        },
      },
    );
  };

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="대관 예약"
        description="구장주가 답하기 어려울 때 대신 승인·거절·취소해요. 대관한 사람에게 알림이 가요."
        action={<AdminLinkButton href="/admin/venues" variant="secondary">구장 목록</AdminLinkButton>}
      />
      <AdminFilterBar
        searchLabel="대관 예약 검색"
        searchPlaceholder="예약 번호(TM-)·구장·코트·예약자 검색"
        searchValue={query}
        onSearchChange={setQuery}
        statusOptions={statusOptions}
        statusGroupLabel="대관 예약 상태 필터"
        activeStatus={status}
        onStatusChange={(next) => setStatus(next as '' | RentalBookingStatus)}
      />
      <AdminDataTable
        rows={rows}
        keyExtractor={(b) => b.id}
        loading={isLoading}
        error={isError ? '예약을 불러오지 못했어요.' : undefined}
        onRetry={() => void refetch()}
        fitContainer
        stickyActions
        onRowClick={(b) => setSelectedId(b.id)}
        rowClickLabel={(b) => `${b.bookingNo} 예약 상세 열기`}
        columns={[
          {
            key: 'no',
            header: '번호',
            width: 'w-[104px]',
            render: (b) => <span className="font-semibold text-[var(--text-strong)]">{b.bookingNo}</span>,
          },
          {
            key: 'court',
            header: '구장·코트',
            className: 'min-w-[180px]',
            render: (b) => `${b.venue.name} ${b.court.name}`,
          },
          {
            key: 'when',
            header: '이용 일시',
            className: 'min-w-[140px]',
            render: (b) => when.format(new Date(b.startsAt)),
          },
          {
            key: 'who',
            header: '예약자',
            className: 'min-w-[120px]',
            render: (b) => nameOf(b) || '—',
          },
          {
            key: 'amount',
            header: '금액',
            align: 'right',
            width: 'w-[104px]',
            render: (b) => `${b.amountWon.toLocaleString('ko-KR')}원`,
          },
          {
            key: 'status',
            header: '상태',
            width: 'w-[108px]',
            render: (b) => <AdminStatusPill status={b.status} label={BOOKING_STATUS_LABEL[b.status]} />,
          },
        ]}
        actionsHeader="작업"
        renderActions={(b) =>
          !canWrite || !OPEN.includes(b.status) ? (
            <AdminButton size="sm" variant="ghost" onClick={() => setSelectedId(b.id)}>
              상세
            </AdminButton>
          ) : (
            <span className="flex justify-end gap-1">
              {b.status === 'requested' ? (
                <>
                  <AdminButton
                    size="sm"
                    variant="accent"
                    disabled={update.isPending}
                    onClick={() => change(b.id, 'awaiting_payment', '승인했어요.')}
                  >
                    승인
                  </AdminButton>
                  <AdminButton size="sm" variant="ghost" onClick={() => setAsked({ booking: b, to: 'rejected' })}>
                    거절
                  </AdminButton>
                </>
              ) : null}
              <AdminButton size="sm" variant="ghost" onClick={() => setAsked({ booking: b, to: 'cancelled' })}>
                취소
              </AdminButton>
            </span>
          )
        }
      />

      <AdminSlideDrawer
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={drawerBooking ? `대관 예약 ${drawerBooking.bookingNo}` : '대관 예약 상세'}
        subtitle={drawerBooking ? `${drawerBooking.venue.name} · ${drawerBooking.court.name}` : undefined}
        headerActions={
          drawerBooking ? (
            <AdminStatusPill status={drawerBooking.status} label={BOOKING_STATUS_LABEL[drawerBooking.status]} />
          ) : null
        }
        pending={update.isPending}
        footer={
          drawerBooking ? (
            <>
              <AdminLinkButton size="sm" variant="secondary" href={`/admin/venues/${drawerBooking.venue.id}`}>
                구장 정보 보기
              </AdminLinkButton>
              {canWrite && OPEN.includes(drawerBooking.status) ? (
                <>
                  {drawerBooking.status === 'requested' ? (
                    <>
                      <AdminButton
                        size="sm"
                        variant="ghost"
                        disabled={update.isPending}
                        onClick={() => setAsked({ booking: drawerBooking, to: 'rejected' })}
                      >
                        거절
                      </AdminButton>
                      <AdminButton
                        size="sm"
                        variant="accent"
                        disabled={update.isPending}
                        onClick={() => change(drawerBooking.id, 'awaiting_payment', '승인했어요.')}
                      >
                        대신 승인
                      </AdminButton>
                    </>
                  ) : null}
                  <AdminButton
                    size="sm"
                    variant="danger"
                    disabled={update.isPending}
                    onClick={() => setAsked({ booking: drawerBooking, to: 'cancelled' })}
                  >
                    예약 취소
                  </AdminButton>
                </>
              ) : null}
            </>
          ) : null
        }
      >
        {drawerError ? (
          <p
            role="alert"
            className="mb-3 rounded-xl bg-[var(--red50)] px-3.5 py-2.5 text-[length:var(--font-size-caption)] font-semibold text-[var(--red700)]"
          >
            {drawerError}
          </p>
        ) : null}
        {drawerBooking ? (
          <dl className="divide-y divide-[var(--list-row-border)]">
            <AdminDetailRow label="예약 번호" value={drawerBooking.bookingNo} />
            <AdminDetailRow
              label="상태"
              value={
                <AdminStatusPill status={drawerBooking.status} label={BOOKING_STATUS_LABEL[drawerBooking.status]} />
              }
            />
            <AdminDetailRow label="구장·코트" value={`${drawerBooking.venue.name} · ${drawerBooking.court.name}`} />
            <AdminDetailRow
              label="이용 일시"
              value={`${when.format(new Date(drawerBooking.startsAt))} ~ ${timeOnly.format(new Date(drawerBooking.endsAt))}`}
            />
            <AdminDetailRow label="예약 경로" value={drawerBooking.source === 'phone' ? '전화 예약' : '앱 예약'} />
            <AdminDetailRow label="예약자" value={nameOf(drawerBooking) || '—'} />
            {drawerBooking.guest?.phone ? <AdminDetailRow label="연락처" value={drawerBooking.guest.phone} /> : null}
            {drawerBooking.guest?.memo ? <AdminDetailRow label="전화 메모" value={drawerBooking.guest.memo} /> : null}
            <AdminDetailRow
              label="결제 금액"
              value={
                drawerBooking.discountPercent > 0
                  ? `${drawerBooking.amountWon.toLocaleString('ko-KR')}원 (정가 ${drawerBooking.baseAmountWon.toLocaleString('ko-KR')}원 · ${drawerBooking.discountPercent}% 할인)`
                  : `${drawerBooking.amountWon.toLocaleString('ko-KR')}원`
              }
            />
            <AdminDetailRow
              label="결제 수단"
              value={drawerBooking.paymentMethod ? PAYMENT_METHOD_LABEL[drawerBooking.paymentMethod] : '미지정'}
            />
            {drawerBooking.respondByAt ? (
              <AdminDetailRow label="응답 기한" value={when.format(new Date(drawerBooking.respondByAt))} />
            ) : null}
            {drawerBooking.payByAt ? (
              <AdminDetailRow label="결제 기한" value={when.format(new Date(drawerBooking.payByAt))} />
            ) : null}
            <AdminDetailRow label="신청 일시" value={when.format(new Date(drawerBooking.createdAt))} />
          </dl>
        ) : null}
      </AdminSlideDrawer>

      <ConfirmModal
        topmost
        open={Boolean(asked)}
        title={asked?.to === 'rejected' ? '이 요청을 거절할까요?' : '이 예약을 취소할까요?'}
        message={
          asked
            ? `${asked.booking.bookingNo} · ${asked.booking.venue.name} ${asked.booking.court.name} · ${when.format(new Date(asked.booking.startsAt))}. 되돌릴 수 없어요.`
            : ''
        }
        confirmLabel={asked?.to === 'rejected' ? '거절' : '예약 취소'}
        cancelLabel="닫기"
        tone="danger"
        busy={update.isPending}
        onCancel={() => setAsked(null)}
        onConfirm={() =>
          asked && change(asked.booking.id, asked.to, asked.to === 'rejected' ? '거절했어요.' : '취소했어요.')
        }
      />
      <AdminToasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}

export default function RentalBookingsAdminPage() {
  return (
    <Suspense fallback={null}>
      <RentalBookingsAdminContent />
    </Suspense>
  );
}
