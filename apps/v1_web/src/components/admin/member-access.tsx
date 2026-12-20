'use client';

import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AdminReasonConfirmDialog } from './admin-reason-confirm-dialog';
import { useMemberAccessStatus, useMemberAccessTransition, MEMBER_ACCESS_HINT, hasMemberAccessHint } from '@/hooks/use-member-access';
import { V1ApiError } from '@/lib/api-client';
import { extractErrorMessage } from '@/lib/error-message';
import { formatAdminDateTime } from '@/lib/date-utils';
import { clearV1IdentityCache } from '@/lib/query-keys';
import { disconnectV1Socket } from '@/lib/v1-socket';
import { AdminButton } from './admin-button';

export function MemberAccessStartButton({ userId, enabled }: { userId: string; enabled: boolean }) {
  const [open, setOpen] = useState(false);
  const transition = useMemberAccessTransition(userId);
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--card-surface)] p-4">
      <h2 className="text-[length:var(--font-size-body-lg)] font-bold text-[var(--text-strong)]">회원으로 접속</h2>
      <p className="mt-2 text-[length:var(--font-size-body-sm)] text-[var(--text-muted)]">10분 동안 이 회원 화면을 봐요. 채팅·쓰기는 막히고 접속 기록이 남아요.</p>
      <AdminButton
        type="button"
        variant="subtle"
        disabled={!enabled || transition.isPending}
        onClick={() => { transition.reset(); setOpen(true); }}
        className="mt-4 w-full !bg-[var(--blue50)] !text-[var(--blue700)] hover:!bg-[var(--blue100)]"
      >
        회원 화면 조회
      </AdminButton>
      <AdminReasonConfirmDialog open={open} title="회원 화면 조회" description={<><p>관리자 로그인은 유지돼요. 활성 일반 회원만 조회할 수 있으며 시작하려면 최근 30분 안에 로그인한 관리자 세션이 필요해요.</p>{transition.isError ? <p role="alert" className="mt-3 text-[var(--red700)]">{extractErrorMessage(transition.error, '회원 조회를 시작하지 못했어요.')}</p> : null}</>}
        reasonLabel="접속 사유" reasonPlaceholder="확인하려는 문제를 5자 이상 입력해 주세요." submitLabel="조회 시작" pendingLabel="조회 시작 중" tone="primary"
        pending={transition.isPending} onSubmit={(reason) => transition.mutate({ reason })} onClose={() => setOpen(false)} />
    </section>
  );
}

/** The status call itself was refused as unauthenticated/forbidden: the admin session behind the member view is gone. */
function isSessionRefused(error: unknown) {
  return error instanceof V1ApiError && (error.statusCode === 401 || error.statusCode === 403);
}

export function MemberAccessBanner() {
  const status = useMemberAccessStatus();
  const transition = useMemberAccessTransition();
  const client = useQueryClient();
  const [hint, setHint] = useState(false);
  const bannerRef = useRef<HTMLElement>(null);
  const wasActive = useRef(false);
  const returning = useRef(false);
  useEffect(() => {
    setHint(hasMemberAccessHint());
  }, []);
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== MEMBER_ACCESS_HINT || returning.current || transition.isPending || transition.isSuccess) return;
      returning.current = true;
      disconnectV1Socket(); clearV1IdentityCache(client); window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client, transition.isPending, transition.isSuccess]);
  const access = status.data;
  // Network and 5xx errors keep the hint: the session may still be live and the next poll can answer.
  const ended = access?.active === false || isSessionRefused(status.error);
  useEffect(() => {
    // A local stop owns its server returnPath; the watcher only recovers changes from elsewhere.
    if (returning.current || transition.isPending || transition.isSuccess) return;
    if (!ended) { if (access?.active) wasActive.current = true; return; }
    if (!wasActive.current && !hint) return;
    // Storage events may be unavailable: polling still detects another tab ending the shared cookie session.
    returning.current = true;
    wasActive.current = false;
    setHint(false);
    disconnectV1Socket(); clearV1IdentityCache(client);
    try { window.localStorage.removeItem(MEMBER_ACCESS_HINT); }
    catch { console.warn('회원 조회 표시를 정리하지 못했어요. 페이지를 새로 불러와요.'); }
    window.location.assign('/admin/users');
  }, [access?.active, ended, client, hint, transition.isPending, transition.isSuccess]);
  const visible = Boolean(access?.active || (hint && !status.isSuccess));
  useEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    root.dataset.memberAccess = 'true';
    const measure = () => root.style.setProperty('--member-access-height', `${Math.ceil(bannerRef.current?.getBoundingClientRect().height ?? 0)}px`);
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (bannerRef.current) observer?.observe(bannerRef.current);
    return () => { observer?.disconnect(); delete root.dataset.memberAccess; root.style.removeProperty('--member-access-height'); };
  }, [visible]);
  if (!visible) return null;
  return (
    <>
    <div aria-hidden="true" style={{ height: 'var(--member-access-height, 0px)' }} />
    <aside ref={bannerRef} aria-label="회원 조회 세션" className="tm-member-access-banner border-b border-[var(--border)] bg-[var(--card-surface)] px-5 py-3 text-[var(--text-strong)]">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words font-bold">{access?.active && access.label ? `${access.label} 회원 화면 조회 중` : '회원 조회 세션 확인'} · 조회 전용</p>
          <p className="mt-1 text-[length:var(--font-size-caption)] text-[var(--text-muted)]">
            {access?.active && access.unavailable ? access.message : access?.active && access.expiresAt ? `${formatAdminDateTime(access.expiresAt)}까지 · 채팅 열람·신청·수정·전송할 수 없어요.` : '세션 상태를 확인하지 못했어요. 관리자 복귀 후 다시 시작해 주세요.'}
          </p>
          {transition.isError ? <p role="alert" className="mt-1 text-[var(--red700)]">{extractErrorMessage(transition.error, '관리자 복귀에 실패했어요. 다시 시도해 주세요.')}</p> : null}
        </div>
        <AdminButton
          type="button"
          variant="accent"
          disabled={transition.isPending}
          onClick={() => transition.mutate({ stop: true })}
          className="shrink-0"
        >
          {transition.isPending ? '복귀 중' : '관리자 복귀'}
        </AdminButton>
      </div>
    </aside>
    </>
  );
}
