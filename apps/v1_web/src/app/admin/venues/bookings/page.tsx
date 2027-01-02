'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { PhoneCall } from 'lucide-react';
import {
  ADMIN_FIELD_LABEL_CLASS,
  ADMIN_INPUT_CLASS,
  AdminButton,
  AdminDataTable,
  AdminDetailRow,
  AdminDialog,
  AdminFilterBar,
  AdminLinkButton,
  AdminPageHeader,
  AdminSelect,
  AdminSlideDrawer,
  AdminStatusPill,
  AdminToasts,
  useAdminToast,
} from '@/components/admin';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  useCancelSeries,
  useCreatePhoneBooking,
  useDeleteBooking,
  useRentalBookings,
  useRentalVenue,
  useRentalVenues,
  useUpdateBooking,
} from '@/hooks/use-v1-rental';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import { DATE_INPUT_MAX } from '@/lib/kst-calendar';
import { BOOKING_STATUS_LABEL, type RentalBooking, type RentalBookingStatus } from '@/types/rental';

const DELETABLE: RentalBookingStatus[] = ['waiting', 'rejected', 'expired', 'cancelled'];
const REPEAT_WEEK_OPTIONS = [1, 4, 8, 12, 26, 52] as const;
const todayKst = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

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
  const debouncedQuery = useDebouncedValue(query, 250);
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([undefined]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerSnapshot, setDrawerSnapshot] = useState<RentalBooking | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const currentCursor = cursorStack[cursorStack.length - 1];
  const { data, isLoading, isFetching, isError, refetch } = useRentalBookings({
    status,
    q: debouncedQuery.trim() || undefined,
    cursor: currentCursor,
    limit: 50,
  });
  const update = useUpdateBooking();
  const cancelSeries = useCancelSeries();
  const deleteBooking = useDeleteBooking();
  const createPhone = useCreatePhoneBooking();
  const { toasts, showToast, dismiss } = useAdminToast();
  const [asked, setAsked] = useState<
    | { kind: 'status'; booking: RentalBooking; to: 'rejected' | 'cancelled' }
    | { kind: 'cancel-series'; booking: RentalBooking }
    | { kind: 'delete'; booking: RentalBooking }
    | null
  >(null);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [phoneVenueId, setPhoneVenueId] = useState<string>('');
  const [phoneCourtId, setPhoneCourtId] = useState<string>('');
  const [phoneDate, setPhoneDate] = useState(todayKst);
  const [phoneStartTime, setPhoneStartTime] = useState('20:00');
  const [phoneGuestName, setPhoneGuestName] = useState('');
  const [phoneGuestPhone, setPhoneGuestPhone] = useState('');
  const [phoneMemo, setPhoneMemo] = useState('');
  const [phoneRepeatWeeks, setPhoneRepeatWeeks] = useState('1');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const venuesQuery = useRentalVenues({ enabled: phoneOpen && canWrite });
  const activePhoneVenueId = phoneVenueId || venuesQuery.data?.items[0]?.id || null;
  const venueDetailQuery = useRentalVenue(phoneOpen ? activePhoneVenueId : null);
  const phoneCourts = venueDetailQuery.data?.venue.courts ?? [];
  const activePhoneCourtId =
    phoneCourts.find((court) => court.id === phoneCourtId)?.id ?? phoneCourts[0]?.id ?? '';
  const anyActionPending = update.isPending || cancelSeries.isPending || deleteBooking.isPending;

  useEffect(() => {
    setQuery(urlQ);
  }, [urlQ]);

  useEffect(() => {
    setCursorStack([undefined]);
  }, [status, debouncedQuery]);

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
  useEffect(() => {
    if (selected) setDrawerSnapshot(selected);
  }, [selected]);
  const drawerBooking = selected ?? drawerSnapshot;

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

  const runCancelSeries = (id: string) => {
    setDrawerError(null);
    cancelSeries.mutate(id, {
      onSuccess: () => {
        setAsked(null);
        setDrawerError(null);
        if (selectedId === id) setSelectedId(null);
        showToast('이 날부터 반복 예약을 모두 취소했어요.');
      },
      onError: (e) => {
        const message = extractOperatorErrorMessage(e, '반복 예약을 취소하지 못했어요.');
        setAsked(null);
        if (selectedId === id) setDrawerError(message);
        showToast(message, 'error');
      },
    });
  };

  const runDeleteBooking = (id: string) => {
    setDrawerError(null);
    deleteBooking.mutate(id, {
      onSuccess: () => {
        setAsked(null);
        setDrawerError(null);
        if (selectedId === id) setSelectedId(null);
        showToast('예약 기록을 지웠어요.');
      },
      onError: (e) => {
        const message = extractOperatorErrorMessage(e, '예약을 지우지 못했어요.');
        setAsked(null);
        if (selectedId === id) setDrawerError(message);
        showToast(message, 'error');
      },
    });
  };

  const submitPhoneBooking = () => {
    if (!activePhoneCourtId || !phoneGuestName.trim() || !phoneDate || !phoneStartTime) return;
    setPhoneError(null);
    createPhone.mutate(
      {
        courtId: activePhoneCourtId,
        startsAt: `${phoneDate}T${phoneStartTime}:00+09:00`,
        guestName: phoneGuestName.trim(),
        guestPhone: phoneGuestPhone.trim() || undefined,
        memo: phoneMemo.trim() || undefined,
        repeatWeeks: Number(phoneRepeatWeeks) || 1,
      },
      {
        onSuccess: () => {
          setPhoneOpen(false);
          setPhoneGuestName('');
          setPhoneGuestPhone('');
          setPhoneMemo('');
          setPhoneRepeatWeeks('1');
          setPhoneError(null);
          showToast('전화 예약을 등록했어요.');
        },
        onError: (e) => {
          setPhoneError(extractOperatorErrorMessage(e, '전화 예약을 넣지 못했어요.'));
        },
      },
    );
  };

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="대관 예약"
        description="구장주가 답하기 어려울 때 대신 승인·거절·취소하거나 전화 예약을 바로 넣어요. 대관한 사람에게 알림이 가요."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {canWrite ? (
              <AdminButton
                variant="primary"
                icon={<PhoneCall size={14} aria-hidden="true" />}
                onClick={() => {
                  setPhoneError(null);
                  setPhoneOpen(true);
                }}
              >
                전화 예약 넣기
              </AdminButton>
            ) : null}
            <AdminLinkButton href="/admin/venues" variant="secondary">구장 목록</AdminLinkButton>
          </div>
        }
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
            sortValue: (b) => b.startsAt,
            render: (b) => when.format(new Date(b.startsAt)),
          },
          {
            key: 'who',
            header: '예약자',
            className: 'min-w-[120px]',
            sortValue: (b) => nameOf(b) || '',
            render: (b) => nameOf(b) || '—',
          },
          {
            key: 'amount',
            header: '금액',
            align: 'right',
            width: 'w-[104px]',
            sortValue: (b) => b.amountWon,
            render: (b) => `${b.amountWon.toLocaleString('ko-KR')}원`,
          },
          {
            key: 'status',
            header: '상태',
            width: 'w-[108px]',
            sortValue: (b) => BOOKING_STATUS_LABEL[b.status],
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
                    disabled={anyActionPending}
                    onClick={() => change(b.id, 'awaiting_payment', '승인했어요.')}
                  >
                    승인
                  </AdminButton>
                  <AdminButton size="sm" variant="ghost" onClick={() => setAsked({ kind: 'status', booking: b, to: 'rejected' })}>
                    거절
                  </AdminButton>
                </>
              ) : null}
              <AdminButton size="sm" variant="ghost" onClick={() => setAsked({ kind: 'status', booking: b, to: 'cancelled' })}>
                취소
              </AdminButton>
            </span>
          )
        }
      />

      {(cursorStack.length > 1 || data?.pageInfo?.hasNext) && (
        <div className="flex items-center justify-end gap-2">
          <AdminButton
            size="sm"
            variant="secondary"
            disabled={cursorStack.length <= 1 || isFetching}
            onClick={() => setCursorStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))}
          >
            이전 페이지
          </AdminButton>
          <AdminButton
            size="sm"
            variant="secondary"
            disabled={!data?.pageInfo?.hasNext || !data?.pageInfo?.nextCursor || isFetching}
            onClick={() => {
              const next = data?.pageInfo?.nextCursor;
              if (next) setCursorStack((prev) => [...prev, next]);
            }}
          >
            다음 페이지
          </AdminButton>
        </div>
      )}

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
        pending={anyActionPending}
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
                        disabled={anyActionPending}
                        onClick={() => setAsked({ kind: 'status', booking: drawerBooking, to: 'rejected' })}
                      >
                        거절
                      </AdminButton>
                      <AdminButton
                        size="sm"
                        variant="accent"
                        disabled={anyActionPending}
                        onClick={() => change(drawerBooking.id, 'awaiting_payment', '승인했어요.')}
                      >
                        대신 승인
                      </AdminButton>
                    </>
                  ) : null}
                  {drawerBooking.seriesId && drawerBooking.status === 'confirmed' ? (
                    <AdminButton
                      size="sm"
                      variant="secondary"
                      disabled={anyActionPending}
                      onClick={() => setAsked({ kind: 'cancel-series', booking: drawerBooking })}
                    >
                      이 날부터 모두 취소
                    </AdminButton>
                  ) : null}
                  <AdminButton
                    size="sm"
                    variant="danger"
                    disabled={anyActionPending}
                    onClick={() => setAsked({ kind: 'status', booking: drawerBooking, to: 'cancelled' })}
                  >
                    예약 취소
                  </AdminButton>
                </>
              ) : null}
              {canWrite && DELETABLE.includes(drawerBooking.status) ? (
                <AdminButton
                  size="sm"
                  variant="danger"
                  disabled={anyActionPending}
                  onClick={() => setAsked({ kind: 'delete', booking: drawerBooking })}
                >
                  예약 지우기
                </AdminButton>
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
          <dl>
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

      <AdminDialog
        open={phoneOpen}
        onClose={() => {
          if (!createPhone.isPending) setPhoneOpen(false);
        }}
        title="전화 예약 넣기"
        subtitle="열지 않은 시간에도 넣을 수 있고, 앱 예약이 있는 시간에는 넣을 수 없어요."
        size="md"
        pending={createPhone.isPending}
        footer={
          <>
            <AdminButton variant="secondary" disabled={createPhone.isPending} onClick={() => setPhoneOpen(false)}>
              닫기
            </AdminButton>
            <AdminButton
              variant="primary"
              disabled={createPhone.isPending || !activePhoneCourtId || !phoneGuestName.trim() || !phoneDate || !phoneStartTime}
              onClick={submitPhoneBooking}
            >
              {createPhone.isPending ? '등록 중…' : '전화 예약 등록'}
            </AdminButton>
          </>
        }
      >
        <div className="space-y-3">
          {phoneError ? (
            <p
              role="alert"
              className="rounded-lg bg-[var(--red50)] px-3 py-2 text-[length:var(--font-size-caption)] font-semibold text-[var(--red700)]"
            >
              {phoneError}
            </p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="phone-booking-venue" className={ADMIN_FIELD_LABEL_CLASS}>구장</label>
              <AdminSelect
                id="phone-booking-venue"
                fullWidth
                value={activePhoneVenueId ?? ''}
                onChange={(next) => {
                  setPhoneVenueId(next);
                  setPhoneCourtId('');
                }}
                options={
                  venuesQuery.data?.items.length
                    ? venuesQuery.data.items.map((v) => ({ value: v.id, label: v.name }))
                    : [{ value: '', label: venuesQuery.isLoading ? '구장 불러오는 중…' : '등록된 구장이 없어요' }]
                }
              />
            </div>
            <div>
              <label htmlFor="phone-booking-court" className={ADMIN_FIELD_LABEL_CLASS}>코트</label>
              <AdminSelect
                id="phone-booking-court"
                fullWidth
                value={activePhoneCourtId}
                disabled={phoneCourts.length === 0}
                onChange={setPhoneCourtId}
                options={
                  phoneCourts.length
                    ? phoneCourts.map((c) => ({ value: c.id, label: `${c.name} (${c.slotMinutes}분)` }))
                    : [{ value: '', label: venueDetailQuery.isLoading ? '코트 불러오는 중…' : '코트 없음' }]
                }
              />
            </div>
            <div>
              <label htmlFor="phone-booking-date" className={ADMIN_FIELD_LABEL_CLASS}>날짜</label>
              <input
                id="phone-booking-date"
                type="date"
                max={DATE_INPUT_MAX}
                value={phoneDate}
                onChange={(e) => setPhoneDate(e.target.value)}
                className={ADMIN_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="phone-booking-time" className={ADMIN_FIELD_LABEL_CLASS}>시작 시각 (HH:MM)</label>
              <input
                id="phone-booking-time"
                type="time"
                value={phoneStartTime}
                onChange={(e) => setPhoneStartTime(e.target.value)}
                className={ADMIN_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="phone-booking-guest" className={ADMIN_FIELD_LABEL_CLASS}>예약자 이름 *</label>
              <input
                id="phone-booking-guest"
                value={phoneGuestName}
                onChange={(e) => setPhoneGuestName(e.target.value)}
                placeholder="예: 홍길동"
                className={ADMIN_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="phone-booking-phone" className={ADMIN_FIELD_LABEL_CLASS}>연락처 (선택)</label>
              <input
                id="phone-booking-phone"
                value={phoneGuestPhone}
                onChange={(e) => setPhoneGuestPhone(e.target.value)}
                placeholder="010-0000-0000"
                className={ADMIN_INPUT_CLASS}
              />
            </div>
            <div>
              <label htmlFor="phone-booking-repeat" className={ADMIN_FIELD_LABEL_CLASS}>반복</label>
              <AdminSelect
                id="phone-booking-repeat"
                fullWidth
                value={phoneRepeatWeeks}
                onChange={setPhoneRepeatWeeks}
                options={REPEAT_WEEK_OPTIONS.map((n) => ({
                  value: String(n),
                  label: n === 1 ? '이번만' : `매주 ${n}번`,
                }))}
              />
            </div>
            <div>
              <label htmlFor="phone-booking-memo" className={ADMIN_FIELD_LABEL_CLASS}>메모 (선택)</label>
              <input
                id="phone-booking-memo"
                value={phoneMemo}
                onChange={(e) => setPhoneMemo(e.target.value)}
                placeholder="조명·결제 메모"
                className={ADMIN_INPUT_CLASS}
              />
            </div>
          </div>
        </div>
      </AdminDialog>

      <ConfirmModal
        topmost
        open={Boolean(asked)}
        title={
          asked?.kind === 'delete'
            ? '이 예약 기록을 지울까요?'
            : asked?.kind === 'cancel-series'
              ? '이 날부터 반복 예약을 모두 취소할까요?'
              : asked?.kind === 'status' && asked.to === 'rejected'
                ? '이 요청을 거절할까요?'
                : '이 예약을 취소할까요?'
        }
        message={
          asked
            ? `${asked.booking.bookingNo} · ${asked.booking.venue.name} ${asked.booking.court.name} · ${when.format(new Date(asked.booking.startsAt))}. 되돌릴 수 없어요.`
            : ''
        }
        confirmLabel={
          asked?.kind === 'delete'
            ? '지우기'
            : asked?.kind === 'cancel-series'
              ? '모두 취소'
              : asked?.kind === 'status' && asked.to === 'rejected'
                ? '거절'
                : '예약 취소'
        }
        cancelLabel="닫기"
        tone="danger"
        busy={anyActionPending}
        onCancel={() => setAsked(null)}
        onConfirm={() => {
          if (!asked) return;
          if (asked.kind === 'delete') runDeleteBooking(asked.booking.id);
          else if (asked.kind === 'cancel-series') runCancelSeries(asked.booking.id);
          else change(asked.booking.id, asked.to, asked.to === 'rejected' ? '거절했어요.' : '취소했어요.');
        }}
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
