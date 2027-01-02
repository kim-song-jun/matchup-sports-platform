'use client';

import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AdminButton,
  AdminDataTable,
  AdminEmpty,
  AdminFilterBar,
  AdminLinkButton,
  AdminPageHeader,
  AdminSlideDrawer,
  AdminStatusPill,
  AdminToasts,
  STATUS_META,
  useAdminToast,
} from '@/components/admin';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import {
  useV1AdminGlobalRegistrations,
  useV1CancelRegistrationAdmin,
  useV1ConfirmPayment,
  useV1ConfirmRegistration,
  useV1RejectCancelRequest,
} from '@/hooks/admin/use-v1-admin-tournaments';
import { formatAdminKstDateTimeShort } from '@/lib/date-utils';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { V1AdminGlobalRegistrationItem } from '@/types/api';

type StatusTabValue =
  | ''
  | 'awaiting_payment'
  | 'payment_checking'
  | 'paid'
  | 'cancel_requested'
  | 'confirmed'
  | 'all';

type KindFilterValue = '' | 'tournament' | 'league';

const VALID_STATUS_TABS = new Set<StatusTabValue>([
  '',
  'awaiting_payment',
  'payment_checking',
  'paid',
  'cancel_requested',
  'confirmed',
  'all',
]);

const KIND_OPTIONS: ReadonlyArray<{ value: KindFilterValue; label: string }> = [
  { value: '', label: '전체' },
  { value: 'tournament', label: '대회' },
  { value: 'league', label: '정규 리그' },
];

const PAYMENT_STATUS_LABEL: Record<string, string> = {
  ready: '입금 대기',
  paid: '결제 완료',
  cancelled: '취소됨',
  refunded: '환불됨',
};

function competitionRegistrationsHref(item: V1AdminGlobalRegistrationItem): string {
  return item.competitionKind === 'league'
    ? `/admin/league-matches/${encodeURIComponent(item.tournamentId)}/registrations`
    : `/admin/tournaments/${encodeURIComponent(item.tournamentId)}/registrations`;
}

function isAdmissionClosed(item: Pick<V1AdminGlobalRegistrationItem, 'tournamentStatus'>): boolean {
  return item.tournamentStatus === 'completed' || item.tournamentStatus === 'cancelled';
}

function DrawerMetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-[length:var(--font-size-body-sm)]">
      <dt className="shrink-0 text-[var(--text-muted)] font-medium">{label}</dt>
      <dd className="min-w-0 text-right text-[var(--text-strong)] font-medium tabular-nums break-words">
        {value}
      </dd>
    </div>
  );
}

function RegistrationsInboxContent() {
  const searchParams = useSearchParams();
  const urlQ = searchParams.get('q') ?? '';
  const rawUrlStatus = (searchParams.get('status') ?? '') as StatusTabValue;
  const urlStatus: StatusTabValue = VALID_STATUS_TABS.has(rawUrlStatus) ? rawUrlStatus : '';
  const rawUrlKind = searchParams.get('kind') ?? '';
  const urlKind: KindFilterValue =
    rawUrlKind === 'tournament' || rawUrlKind === 'league' ? rawUrlKind : '';

  const canWrite = useAdminCanWrite();
  const [statusTab, setStatusTab] = useState<StatusTabValue>(urlStatus);
  const [kind, setKind] = useState<KindFilterValue>(urlKind);
  const [query, setQuery] = useState(urlQ);
  const debouncedQuery = useDebouncedValue(query, 250);
  const [cursorStack, setCursorStack] = useState<Array<string | undefined>>([undefined]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawerSnapshot, setDrawerSnapshot] = useState<V1AdminGlobalRegistrationItem | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [isBatchPending, setIsBatchPending] = useState(false);
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);

  const [confirmModalTarget, setConfirmModalTarget] = useState<V1AdminGlobalRegistrationItem | null>(null);
  const [cancelModalTarget, setCancelModalTarget] = useState<V1AdminGlobalRegistrationItem | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelModalError, setCancelModalError] = useState<string | null>(null);

  const { toasts, showToast, dismiss } = useAdminToast();

  useEffect(() => {
    setQuery(urlQ);
  }, [urlQ]);

  useEffect(() => {
    setStatusTab(urlStatus);
  }, [urlStatus]);

  useEffect(() => {
    setKind(urlKind);
  }, [urlKind]);

  useEffect(() => {
    setCursorStack([undefined]);
    setSelectedKeys([]);
  }, [statusTab, kind, debouncedQuery]);

  const currentCursor = cursorStack[cursorStack.length - 1];

  useEffect(() => {
    setSelectedKeys([]);
  }, [currentCursor]);

  useEffect(() => {
    setDrawerError(null);
  }, [selectedId]);
  const { data, isLoading, isError, refetch } = useV1AdminGlobalRegistrations({
    scope: statusTab === 'all' ? 'all' : 'actionable',
    status: statusTab && statusTab !== 'all' ? statusTab : undefined,
    kind,
    q: debouncedQuery,
    cursor: currentCursor,
    limit: 30,
  });

  const confirmPayment = useV1ConfirmPayment();
  const confirmRegistration = useV1ConfirmRegistration();
  const cancelRegistration = useV1CancelRegistrationAdmin();
  const rejectCancelRequest = useV1RejectCancelRequest();

  const items = useMemo(() => data?.items ?? [], [data?.items]);
  const summary = data?.summary;
  const isMutating =
    confirmPayment.isPending ||
    confirmRegistration.isPending ||
    cancelRegistration.isPending ||
    rejectCancelRequest.isPending ||
    isBatchPending;

  const selected = useMemo(
    () => (selectedId ? items.find((item) => item.id === selectedId) ?? null : null),
    [items, selectedId],
  );
  useEffect(() => {
    if (selected) setDrawerSnapshot(selected);
  }, [selected]);
  const drawerItem = selected ?? drawerSnapshot;

  const selectedAwaitingPayment = useMemo(() => {
    const keySet = new Set(selectedKeys);
    return items.filter((item) => keySet.has(item.id) && item.status === 'awaiting_payment');
  }, [items, selectedKeys]);

  const statusOptions = useMemo(
    () => [
      { value: '', label: '처리 대기', count: summary?.actionableTotal },
      { value: 'awaiting_payment', label: '입금 대기', count: summary?.awaitingPayment },
      { value: 'payment_checking', label: '명단 확인 중', count: summary?.paymentChecking },
      { value: 'paid', label: '결제 완료', count: summary?.paid },
      { value: 'cancel_requested', label: '취소 요청', count: summary?.cancelRequested },
      { value: 'confirmed', label: '참가 확정', count: summary?.confirmed },
      { value: 'all', label: '전체', count: summary?.total },
    ],
    [summary],
  );

  const pruneSelected = (id: string) => {
    setSelectedKeys((prev) => (prev.includes(id) ? prev.filter((key) => key !== id) : prev));
  };

  const handleConfirmPayment = (item: V1AdminGlobalRegistrationItem) => {
    const isFree = item.tournamentEntryFee === 0;
    setDrawerError(null);
    confirmPayment.mutate(
      { registrationId: item.id },
      {
        onSuccess: () => {
          pruneSelected(item.id);
          if (selectedId === item.id) setSelectedId(null);
          showToast(isFree ? '신청을 확인했어요.' : '입금을 확인했어요.');
        },
        onError: (err) => {
          const message = extractOperatorErrorMessage(err, isFree ? '신청 확인에 실패했어요.' : '입금 확인에 실패했어요.');
          if (selectedId === item.id) setDrawerError(message);
          showToast(message, 'error');
        },
      },
    );
  };

  const handleConfirmDecision = (item: V1AdminGlobalRegistrationItem, decision: 'confirm' | 'waitlist') => {
    setDrawerError(null);
    confirmRegistration.mutate(
      { registrationId: item.id, decision },
      {
        onSuccess: (res) => {
          pruneSelected(item.id);
          setConfirmModalTarget(null);
          if (selectedId === item.id) setSelectedId(null);
          showToast(
            res.alreadyProcessed
              ? '이미 처리된 신청이에요.'
              : decision === 'confirm'
                ? '참가를 확정했어요.'
                : '대기 명단으로 처리했어요.',
          );
        },
        onError: (err) => {
          const message = extractOperatorErrorMessage(err, '참가 확정에 실패했어요.');
          setConfirmModalTarget(null);
          if (selectedId === item.id) setDrawerError(message);
          showToast(message, 'error');
        },
      },
    );
  };

  const handleRejectCancel = (item: V1AdminGlobalRegistrationItem) => {
    setDrawerError(null);
    rejectCancelRequest.mutate(
      { registrationId: item.id },
      {
        onSuccess: () => {
          pruneSelected(item.id);
          if (selectedId === item.id) setSelectedId(null);
          showToast('취소 요청을 반려하고 참가를 유지했어요.');
        },
        onError: (err) => {
          const message = extractOperatorErrorMessage(err, '참가 유지 처리에 실패했어요.');
          if (selectedId === item.id) setDrawerError(message);
          showToast(message, 'error');
        },
      },
    );
  };

  const openCancelModal = (item: V1AdminGlobalRegistrationItem) => {
    setCancelModalTarget(item);
    setCancelReason('');
    setCancelModalError(null);
  };

  const submitCancel = () => {
    const target = cancelModalTarget;
    if (!target || cancelRegistration.isPending) return;
    const isCancelApproval = target.status === 'cancel_requested';
    const requireReason = target.competitionKind === 'league' && !isCancelApproval;
    const trimmed = cancelReason.trim();
    if (requireReason && trimmed === '') {
      setCancelModalError('리그 참가를 거부하려면 사유를 입력해 주세요.');
      return;
    }
    setCancelModalError(null);
    setDrawerError(null);
    cancelRegistration.mutate(
      { registrationId: target.id, ...(trimmed ? { reason: trimmed } : {}) },
      {
        onSuccess: () => {
          pruneSelected(target.id);
          setCancelModalTarget(null);
          if (selectedId === target.id) setSelectedId(null);
          showToast(isCancelApproval ? '취소 요청을 승인했어요.' : '신청을 거부했어요.');
        },
        onError: (err) => {
          const message = extractOperatorErrorMessage(
            err,
            isCancelApproval ? '취소 승인에 실패했어요.' : '신청 거부에 실패했어요.',
          );
          setCancelModalError(message);
        },
      },
    );
  };

  const handleBatchConfirmPayment = async () => {
    if (selectedAwaitingPayment.length === 0 || isBatchPending) return;
    setIsBatchPending(true);
    let succeeded = 0;
    const failedIds: string[] = [];
    let firstError: string | null = null;
    try {
      for (const item of selectedAwaitingPayment) {
        try {
          await confirmPayment.mutateAsync({ registrationId: item.id });
          succeeded += 1;
        } catch (err) {
          failedIds.push(item.id);
          if (!firstError) {
            firstError = extractOperatorErrorMessage(err, '입금 확인에 실패했어요.');
          }
        }
      }
      setBatchConfirmOpen(false);
      setSelectedKeys(failedIds);
      if (failedIds.length === 0) {
        showToast(`${succeeded}건의 입금·신청 확인을 완료했어요.`);
      } else {
        showToast(
          `${succeeded}건 완료, ${failedIds.length}건 실패했어요.${firstError ? ` (${firstError})` : ''}`,
          'error',
        );
      }
    } finally {
      setIsBatchPending(false);
    }
  };

  const confirmTargetHoldsSlot = Boolean(
    confirmModalTarget &&
      (confirmModalTarget.status === 'payment_checking' || confirmModalTarget.status === 'paid'),
  );
  const confirmEffectiveReserved = confirmModalTarget
    ? Math.max(0, confirmModalTarget.tournamentReservedCount - (confirmTargetHoldsSlot ? 1 : 0))
    : 0;
  const confirmModalOverCapacity = Boolean(
    confirmModalTarget &&
      confirmModalTarget.tournamentTeamCount !== null &&
      confirmEffectiveReserved >= confirmModalTarget.tournamentTeamCount,
  );
  const confirmModalShortfall =
    confirmModalTarget &&
    confirmModalTarget.tournamentMinPlayers !== null &&
    confirmModalTarget.playerCount < confirmModalTarget.tournamentMinPlayers
      ? `현재 등록 선수 ${confirmModalTarget.playerCount}명으로 최소 인원(${confirmModalTarget.tournamentMinPlayers}명)보다 부족해요.`
      : null;

  const isCancelApprovalModal = cancelModalTarget?.status === 'cancel_requested';
  const requireCancelReason = Boolean(
    cancelModalTarget && cancelModalTarget.competitionKind === 'league' && !isCancelApprovalModal,
  );

  return (
    <div className="space-y-4">
      <AdminPageHeader
        title="신청·입금 심사"
        description="대회와 정규 리그의 입금 확인·참가 확정·취소 요청을 한 화면에서 처리해요."
        action={
          <div className="flex flex-wrap gap-2">
            <AdminLinkButton href="/admin/tournaments" variant="secondary">
              대회 목록
            </AdminLinkButton>
            <AdminLinkButton href="/admin/league-matches" variant="secondary">
              정규 리그
            </AdminLinkButton>
          </div>
        }
      />

      <AdminFilterBar
        searchLabel="신청 심사 검색"
        searchPlaceholder="팀명·입금자명·대회/리그명 검색"
        searchValue={query}
        onSearchChange={setQuery}
        statusOptions={statusOptions}
        statusGroupLabel="신청 심사 상태 필터"
        activeStatus={statusTab}
        onStatusChange={(next) => setStatusTab(next as StatusTabValue)}
        rightSlot={
          <div role="group" aria-label="대회·리그 구분" className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-0.5">
            {KIND_OPTIONS.map((opt) => {
              const active = kind === opt.value;
              return (
                <button
                  key={opt.value || 'all'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setKind(opt.value)}
                  className={[
                    'relative tm-admin-hit inline-flex min-h-[var(--admin-control-h,44px)] items-center justify-center rounded-lg px-3 text-[length:var(--font-size-caption)] font-semibold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-500',
                    active
                      ? 'bg-[var(--blue50)] text-[var(--blue700)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-strong)]',
                  ].join(' ')}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        }
      />

      <AdminDataTable
        rows={items}
        keyExtractor={(row) => row.id}
        loading={isLoading}
        error={isError ? '신청 목록을 불러오지 못했어요.' : undefined}
        onRetry={() => void refetch()}
        fitContainer
        stickyActions
        selectable={canWrite}
        selectedKeys={selectedKeys}
        onSelectionChange={setSelectedKeys}
        bulkActions={
          selectedAwaitingPayment.length > 0 ? (
            <AdminButton
              size="sm"
              variant="accent"
              disabled={isMutating}
              onClick={() => setBatchConfirmOpen(true)}
            >
              선택 입금 확인 ({selectedAwaitingPayment.length}건)
            </AdminButton>
          ) : (
            <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
              입금 대기 항목을 선택하면 일괄 확인할 수 있어요.
            </span>
          )
        }
        empty={
          <AdminEmpty
            title={statusTab === '' ? '처리할 신청이 없어요' : '조건에 맞는 신청이 없어요'}
            description={
              statusTab === ''
                ? '입금 확인·참가 확정·취소 요청이 들어오면 이곳에 모여요.'
                : '다른 상태 탭이나 검색어로 다시 찾아보세요.'
            }
          />
        }
        rowTone={(row) =>
          row.status === 'cancel_requested'
            ? 'warning'
            : row.status === 'awaiting_payment'
              ? 'active'
              : undefined
        }
        onRowClick={(row) => setSelectedId(row.id)}
        rowClickLabel={(row) => `${row.teamName ?? row.teamId} 신청 상세 열기`}
        columns={[
          {
            key: 'kind',
            header: '구분',
            width: 'w-[84px]',
            render: (row) => (
              <span className="text-[length:var(--font-size-caption)] font-semibold text-[var(--text-muted)] whitespace-nowrap">
                {row.competitionKind === 'league' ? '정규 리그' : '대회'}
              </span>
            ),
          },
          {
            key: 'competition',
            header: '대회 · 리그',
            className: 'min-w-[200px]',
            render: (row) => (
              <Link
                href={competitionRegistrationsHref(row)}
                onClick={(event) => event.stopPropagation()}
                className="font-semibold text-[var(--text-strong)] hover:underline line-clamp-1"
              >
                {row.tournamentTitle}
              </Link>
            ),
          },
          {
            key: 'team',
            header: '팀 · 입금자',
            className: 'min-w-[160px]',
            render: (row) => (
              <div className="min-w-0">
                <p className="font-semibold text-[var(--text-strong)] truncate">{row.teamName ?? row.teamId}</p>
                {row.depositorName ? (
                  <p className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] truncate">
                    입금자 {row.depositorName}
                  </p>
                ) : null}
              </div>
            ),
          },
          {
            key: 'fee',
            header: '참가비',
            align: 'right',
            width: 'w-[104px]',
            sortValue: (row) => (row.tournamentEntryFee === 0 ? 0 : (row.payment?.amount ?? row.tournamentEntryFee)),
            render: (row) =>
              row.tournamentEntryFee === 0
                ? '무료'
                : `${(row.payment?.amount ?? row.tournamentEntryFee).toLocaleString('ko-KR')}원`,
          },
          {
            key: 'roster',
            header: '명단',
            width: 'w-[96px]',
            sortValue: (row) => row.playerCount,
            render: (row) => {
              const short =
                row.tournamentMinPlayers !== null && row.playerCount < row.tournamentMinPlayers;
              return (
                <span className={short ? 'font-semibold text-[var(--orange700)]' : 'text-[var(--text-body)]'}>
                  {row.playerCount}명
                  {short ? (
                    <span className="block text-[length:var(--font-size-micro)] font-normal">
                      최소 {row.tournamentMinPlayers}명
                    </span>
                  ) : null}
                </span>
              );
            },
          },
          {
            key: 'status',
            header: '상태',
            width: 'w-[112px]',
            sortValue: (row) => STATUS_META[row.status]?.label ?? row.status,
            render: (row) => <AdminStatusPill status={row.status} />,
          },
          {
            key: 'createdAt',
            header: '신청 일시',
            width: 'w-[132px]',
            sortValue: (row) => row.createdAt,
            render: (row) => (
              <span className="text-[length:var(--font-size-caption)] text-[var(--text-muted)] whitespace-nowrap">
                {formatAdminKstDateTimeShort(row.createdAt)}
              </span>
            ),
          },
        ]}
        actionsHeader="심사"
        renderActions={(row) => {
          if (!canWrite) {
            return (
              <AdminButton size="sm" variant="ghost" onClick={() => setSelectedId(row.id)}>
                상세
              </AdminButton>
            );
          }
          if (row.status === 'awaiting_payment') {
            return (
              <AdminButton
                size="sm"
                variant="accent"
                disabled={isMutating}
                onClick={() => handleConfirmPayment(row)}
              >
                {row.tournamentEntryFee === 0 ? '신청 확인' : '입금 확인'}
              </AdminButton>
            );
          }
          if (
            (row.status === 'payment_checking' || row.status === 'paid' || row.status === 'waitlisted') &&
            !isAdmissionClosed(row)
          ) {
            return (
              <AdminButton
                size="sm"
                variant="primary"
                disabled={isMutating}
                onClick={() => setConfirmModalTarget(row)}
              >
                확정
              </AdminButton>
            );
          }
          if (row.status === 'cancel_requested') {
            return (
              <>
                <AdminButton
                  size="sm"
                  variant="danger"
                  disabled={isMutating}
                  onClick={() => openCancelModal(row)}
                >
                  취소 승인
                </AdminButton>
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={isMutating}
                  onClick={() => handleRejectCancel(row)}
                >
                  유지
                </AdminButton>
              </>
            );
          }
          return (
            <AdminButton size="sm" variant="ghost" onClick={() => setSelectedId(row.id)}>
              상세
            </AdminButton>
          );
        }}
      />

      {(cursorStack.length > 1 || data?.pageInfo.hasNext) && (
        <div className="flex items-center justify-end gap-2">
          <AdminButton
            size="sm"
            variant="secondary"
            disabled={cursorStack.length <= 1 || isLoading}
            onClick={() => setCursorStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev))}
          >
            이전 페이지
          </AdminButton>
          <AdminButton
            size="sm"
            variant="secondary"
            disabled={!data?.pageInfo.hasNext || !data?.pageInfo.nextCursor || isLoading}
            onClick={() => {
              const next = data?.pageInfo.nextCursor;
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
        title={drawerItem ? `${drawerItem.teamName ?? drawerItem.teamId}` : '신청 상세'}
        subtitle={
          drawerItem
            ? `${drawerItem.competitionKind === 'league' ? '정규 리그' : '대회'} · ${drawerItem.tournamentTitle}`
            : undefined
        }
        headerActions={drawerItem ? <AdminStatusPill status={drawerItem.status} /> : null}
        pending={isMutating}
        footer={
          drawerItem ? (
            <>
              <AdminLinkButton size="sm" variant="secondary" href={competitionRegistrationsHref(drawerItem)}>
                원본 신청 탭 열기
              </AdminLinkButton>
              {canWrite && drawerItem.status === 'awaiting_payment' ? (
                <AdminButton
                  size="sm"
                  variant="accent"
                  disabled={isMutating}
                  onClick={() => handleConfirmPayment(drawerItem)}
                >
                  {drawerItem.tournamentEntryFee === 0 ? '신청 확인' : '입금 확인'}
                </AdminButton>
              ) : null}
              {canWrite &&
              !isAdmissionClosed(drawerItem) &&
              (drawerItem.status === 'payment_checking' ||
                drawerItem.status === 'paid' ||
                drawerItem.status === 'waitlisted') ? (
                <>
                  {drawerItem.status !== 'waitlisted' ? (
                    <AdminButton
                      size="sm"
                      variant="secondary"
                      disabled={isMutating}
                      onClick={() => handleConfirmDecision(drawerItem, 'waitlist')}
                    >
                      대기 처리
                    </AdminButton>
                  ) : null}
                  <AdminButton
                    size="sm"
                    variant="primary"
                    disabled={isMutating}
                    onClick={() => setConfirmModalTarget(drawerItem)}
                  >
                    참가 확정
                  </AdminButton>
                </>
              ) : null}
              {canWrite && drawerItem.status === 'cancel_requested' ? (
                <>
                  <AdminButton
                    size="sm"
                    variant="secondary"
                    disabled={isMutating}
                    onClick={() => handleRejectCancel(drawerItem)}
                  >
                    참가 유지
                  </AdminButton>
                  <AdminButton
                    size="sm"
                    variant="danger"
                    disabled={isMutating}
                    onClick={() => openCancelModal(drawerItem)}
                  >
                    취소 승인
                  </AdminButton>
                </>
              ) : null}
              {canWrite &&
              drawerItem.status !== 'cancelled' &&
              drawerItem.status !== 'draft' &&
              drawerItem.status !== 'cancel_requested' ? (
                <AdminButton
                  size="sm"
                  variant="ghost"
                  disabled={isMutating}
                  onClick={() => openCancelModal(drawerItem)}
                >
                  거부 · 취소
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
        {drawerItem && isAdmissionClosed(drawerItem) ? (
          <p className="mb-3 rounded-xl bg-[var(--surface-soft)] px-3.5 py-2.5 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            종료되거나 취소된 대회·리그라 새 참가 확정을 할 수 없어요.
          </p>
        ) : null}
        {drawerItem ? (
          <dl className="divide-y divide-[var(--list-row-border)]">
            <DrawerMetaRow
              label="구분"
              value={drawerItem.competitionKind === 'league' ? '정규 리그' : '대회'}
            />
            <DrawerMetaRow
              label="대회 · 리그"
              value={
                <Link
                  href={competitionRegistrationsHref(drawerItem)}
                  className="text-[var(--blue700)] hover:underline"
                >
                  {drawerItem.tournamentTitle}
                </Link>
              }
            />
            <DrawerMetaRow
              label="신청 팀"
              value={
                <Link href={`/admin/teams/${encodeURIComponent(drawerItem.teamId)}`} className="text-[var(--blue700)] hover:underline">
                  {drawerItem.teamName ?? drawerItem.teamId}
                </Link>
              }
            />
            <DrawerMetaRow label="상태" value={<AdminStatusPill status={drawerItem.status} />} />
            <DrawerMetaRow label="입금자명" value={drawerItem.depositorName ?? '—'} />
            <DrawerMetaRow
              label="참가비 · 결제"
              value={
                drawerItem.tournamentEntryFee === 0
                  ? '무료'
                  : `${(drawerItem.payment?.amount ?? drawerItem.tournamentEntryFee).toLocaleString('ko-KR')}원${
                      drawerItem.payment?.status
                        ? ` (${PAYMENT_STATUS_LABEL[drawerItem.payment.status] ?? drawerItem.payment.status})`
                        : ''
                    }`
              }
            />
            <DrawerMetaRow
              label="정원 현황"
              value={
                drawerItem.tournamentTeamCount !== null
                  ? `${drawerItem.tournamentConfirmedCount} / ${drawerItem.tournamentTeamCount}팀 확정 (점유 ${drawerItem.tournamentReservedCount}팀)`
                  : `${drawerItem.tournamentConfirmedCount}팀 확정 · 정원 제한 없음`
              }
            />
            <DrawerMetaRow
              label="등록 명단"
              value={
                drawerItem.tournamentMinPlayers !== null &&
                drawerItem.playerCount < drawerItem.tournamentMinPlayers
                  ? `${drawerItem.playerCount}명 (최소 ${drawerItem.tournamentMinPlayers}명 미만)`
                  : `${drawerItem.playerCount}명`
              }
            />
            {drawerItem.cancelReason ? (
              <DrawerMetaRow label="팀 취소 사유" value={drawerItem.cancelReason} />
            ) : null}
            {drawerItem.adminCancelReason ? (
              <DrawerMetaRow label="운영 처리 사유" value={drawerItem.adminCancelReason} />
            ) : null}
            <DrawerMetaRow label="신청 일시" value={formatAdminKstDateTimeShort(drawerItem.createdAt)} />
          </dl>
        ) : null}
      </AdminSlideDrawer>

      <ConfirmModal
        topmost
        open={Boolean(confirmModalTarget)}
        title={confirmModalOverCapacity ? '정원 초과 — 대기 처리' : '참가 확정'}
        message={
          confirmModalTarget
            ? confirmModalTarget.tournamentTeamCount !== null
              ? confirmModalOverCapacity
                ? `현재 ${confirmModalTarget.tournamentConfirmedCount}/${confirmModalTarget.tournamentTeamCount}팀 확정(점유 ${confirmEffectiveReserved}팀)으로 정원이 가득 찼어요. 대신 대기 명단으로 처리할까요?`
                : `현재 ${confirmModalTarget.tournamentConfirmedCount}/${confirmModalTarget.tournamentTeamCount}팀 확정 — ${confirmModalTarget.teamName ?? confirmModalTarget.teamId} 팀을 확정하면 ${confirmModalTarget.tournamentConfirmedCount + 1}/${confirmModalTarget.tournamentTeamCount}팀이 돼요.`
              : `${confirmModalTarget.teamName ?? confirmModalTarget.teamId} 팀의 참가를 확정할까요?`
            : ''
        }
        details={
          !confirmModalOverCapacity && confirmModalShortfall ? (
            <p className="tm-text-label text-[var(--orange700)] [word-break:keep-all]">{confirmModalShortfall}</p>
          ) : undefined
        }
        confirmLabel={confirmModalOverCapacity ? '대기로 처리' : '확정'}
        cancelLabel="닫기"
        tone={confirmModalOverCapacity ? 'danger' : 'default'}
        busy={confirmRegistration.isPending}
        onCancel={() => setConfirmModalTarget(null)}
        onConfirm={() =>
          confirmModalTarget &&
          handleConfirmDecision(confirmModalTarget, confirmModalOverCapacity ? 'waitlist' : 'confirm')
        }
      />

      <ConfirmModal
        topmost
        open={Boolean(cancelModalTarget)}
        title={isCancelApprovalModal ? '취소 요청을 승인할까요?' : '참가 신청을 거부할까요?'}
        message={
          cancelModalTarget
            ? isCancelApprovalModal
              ? `${cancelModalTarget.teamName ?? cancelModalTarget.teamId} 팀의 취소 요청을 승인하고 신청을 취소해요.`
              : `${cancelModalTarget.teamName ?? cancelModalTarget.teamId} 팀의 신청을 취소 처리해요. 되돌릴 수 없어요.`
            : ''
        }
        confirmLabel={isCancelApprovalModal ? '취소 승인' : '신청 거부'}
        cancelLabel="닫기"
        tone="danger"
        reasonField={{
          label: requireCancelReason ? '거부 사유 (필수)' : '처리 사유 (선택)',
          value: cancelReason,
          onChange: (value) => {
            setCancelReason(value);
            if (cancelModalError) setCancelModalError(null);
          },
          required: requireCancelReason,
          maxLength: 500,
          hint: requireCancelReason
            ? '정규 리그 신청을 거부할 때는 팀에 전달할 사유를 반드시 입력해 주세요.'
            : '필요하면 팀에 안내할 사유를 남길 수 있어요.',
        }}
        error={cancelModalError}
        busy={cancelRegistration.isPending}
        onCancel={() => {
          setCancelModalTarget(null);
          setCancelModalError(null);
        }}
        onConfirm={submitCancel}
      />

      <ConfirmModal
        topmost
        open={batchConfirmOpen && selectedAwaitingPayment.length > 0}
        title="선택한 입금을 일괄 확인할까요?"
        message={`선택한 입금 대기 ${selectedAwaitingPayment.length}건의 입금·신청 확인을 한 번에 처리해요. 각 팀에 확인 알림이 발송돼요.`}
        confirmLabel={`${selectedAwaitingPayment.length}건 일괄 확인`}
        cancelLabel="닫기"
        busy={isBatchPending}
        onCancel={() => setBatchConfirmOpen(false)}
        onConfirm={() => void handleBatchConfirmPayment()}
      />

      <AdminToasts toasts={toasts} onDismiss={dismiss} />
    </div>
  );
}

export default function AdminRegistrationsInboxPage() {
  return (
    <Suspense fallback={null}>
      <RegistrationsInboxContent />
    </Suspense>
  );
}
