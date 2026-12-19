'use client';

import { Check } from 'lucide-react';
import { AdminButton, AdminLinkButton } from '@/components/admin/admin-button';
import type { CreateBarStatus } from './create-form-model';

function StatusMark({ status }: { status: CreateBarStatus }) {
  if (status.tone === 'todo') {
    return (
      <span
        aria-hidden="true"
        className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--grey100)] text-[length:var(--font-size-caption)] font-bold text-[var(--text-body)]"
      >
        {status.count}
      </span>
    );
  }
  if (status.tone === 'ok') {
    return (
      <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--green50)] text-[var(--green700)]">
        <Check size={14} strokeWidth={3} />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[var(--red50)] text-[length:var(--font-size-caption)] font-bold text-[var(--red700)]"
    >
      !
    </span>
  );
}

/** 폼 하단에 붙는 상태 줄과 제출 버튼. 버튼은 비어 있어도 누를 수 있다 — 누르면 첫 빈칸·오류 칸으로 간다.
 * lg 에서는 어드민 셸이 내려 주는 `--admin-sidebar-width` 만큼 왼쪽을 비운다. */
export function CreateBottomBar({
  status,
  pending,
  disabled = false,
  cancelHref,
}: {
  status: CreateBarStatus;
  pending: boolean;
  disabled?: boolean;
  cancelHref: string;
}) {
  return (
    <div
      role="region"
      aria-label="만들기"
      className="fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--list-row-border)] bg-[var(--card-surface)]/95 px-[var(--admin-gutter,1.25rem)] pt-3 backdrop-blur lg:left-[var(--admin-sidebar-width,0px)]"
      style={{ paddingBottom: 'calc(12px + var(--v1-shell-safe-bottom, 0px))' }}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
        <p
          role="status"
          className={[
            'flex min-w-0 items-center gap-2 text-[length:var(--font-size-label)] font-semibold',
            status.tone === 'error' ? 'text-[var(--red700)]' : 'text-[var(--text-body)]',
          ].join(' ')}
        >
          <StatusMark status={status} />
          <span className="min-w-0 truncate">{status.text}</span>
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <AdminLinkButton href={cancelHref} variant="secondary" size="md" className="px-3 sm:px-4">
            취소
          </AdminLinkButton>
          <AdminButton type="submit" variant="primary" size="md" disabled={pending || disabled} aria-busy={pending}>
            {pending ? '만드는 중…' : '초안 만들기'}
          </AdminButton>
        </div>
      </div>
    </div>
  );
}
