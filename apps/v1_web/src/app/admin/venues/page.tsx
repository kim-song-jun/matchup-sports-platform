'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { AdminButton, AdminDataTable, AdminLinkButton, AdminPageHeader, AdminToasts, useAdminToast } from '@/components/admin';
import { ConfirmModal } from '@/components/v1-ui/confirm-modal';
import { useAdminCanWrite } from '@/hooks/use-admin-can-write';
import { useDeleteVenue, useRentalVenues } from '@/hooks/use-v1-rental';
import { extractOperatorErrorMessage } from '@/lib/error-message';
import type { RentalVenue, RentalVenueStatus } from '@/types/rental';

const CHIPS: Array<{ value: '' | RentalVenueStatus; label: string }> = [
  { value: '', label: '전체' },
  { value: 'published', label: '공개 중' },
  { value: 'draft', label: '준비 중' },
];

export default function VenuesPage() {
  const canWrite = useAdminCanWrite();
  const { data, isLoading, isError, refetch } = useRentalVenues();
  const remove = useDeleteVenue();
  const { toasts, showToast, dismiss } = useAdminToast();
  const [status, setStatus] = useState<'' | RentalVenueStatus>('');
  const [target, setTarget] = useState<RentalVenue | null>(null);
  const rows = (data?.items ?? []).filter((v) => !status || v.status === status);

  return (
    <>
      <AdminPageHeader
        title="구장"
        description="대관할 구장과 코트를 등록해요. 공개한 구장만 대관을 받을 수 있어요."
        action={
          <div className="flex gap-2">
            <AdminLinkButton href="/admin/venues/bookings" variant="secondary">예약 관리</AdminLinkButton>
            {canWrite ? <AdminLinkButton href="/admin/venues/new" variant="primary" icon={<Plus size={16} />}>구장 등록</AdminLinkButton> : null}
          </div>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {CHIPS.map((chip) => (
          <button key={chip.value} type="button" aria-pressed={status === chip.value} onClick={() => setStatus(chip.value)}
            className={`h-9 rounded-full px-3.5 text-[length:var(--font-size-caption)] font-semibold ${status === chip.value ? 'bg-[var(--blue500)] text-white' : 'bg-[var(--surface-soft)] text-[var(--text-body)]'}`}>
            {chip.label} {(data?.items ?? []).filter((v) => !chip.value || v.status === chip.value).length}
          </button>
        ))}
        <Link href="/admin/rental-test" className="ml-auto text-[length:var(--font-size-caption)] text-[var(--text-muted)] underline">대관 테스트 화면</Link>
      </div>
      <AdminDataTable
        rows={rows}
        keyExtractor={(v) => v.id}
        loading={isLoading}
        error={isError ? '구장을 불러오지 못했어요.' : undefined}
        onRetry={() => void refetch()}
        columns={[
          { key: 'name', header: '구장', render: (v) => <Link href={`/admin/venues/${v.id}`} className="font-semibold text-[var(--text-strong)] hover:underline">{v.name}<span className="block text-[length:var(--font-size-caption)] font-normal text-[var(--text-muted)]">{v.address}</span></Link> },
          { key: 'courts', header: '코트', width: 'w-[72px]', render: (v) => `${v.courts.length}개` },
          { key: 'owner', header: '구장주', render: (v) => v.owner?.name ?? v.owner?.email ?? '—' },
          { key: 'status', header: '상태', width: 'w-[96px]', render: (v) => <span className={v.status === 'published' ? 'font-semibold text-[var(--blue700)]' : 'text-[var(--text-muted)]'}>{v.status === 'published' ? '공개 중' : '준비 중'}</span> },
        ]}
        actionsHeader=""
        renderActions={(v) => (
          <span className="flex justify-end gap-1">
            <AdminLinkButton size="sm" variant={v.status === 'published' ? 'secondary' : 'primary'} href={`/admin/venues/${v.id}`}>{v.status === 'published' ? '정보 고치기' : '이어서 등록'}</AdminLinkButton>
            {canWrite ? <AdminButton size="sm" variant="ghost" onClick={() => setTarget(v)}>삭제</AdminButton> : null}
          </span>
        )}
      />
      <ConfirmModal
        open={Boolean(target)}
        title="구장을 지울까요?"
        message={`${target?.name ?? ''}과(와) 코트·여는 시간이 목록에서 사라져요. 진행 중인 예약이 있으면 지울 수 없어요.`}
        confirmLabel="지우기"
        busy={remove.isPending}
        onCancel={() => setTarget(null)}
        onConfirm={() => target && remove.mutate(target.id, {
          onSuccess: () => { setTarget(null); showToast('구장을 지웠어요.'); },
          onError: (e) => { setTarget(null); showToast(extractOperatorErrorMessage(e, '지우지 못했어요.'), 'error'); },
        })}
      />
      <AdminToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
