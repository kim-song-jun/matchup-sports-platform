'use client';

import Link from 'next/link';
import type { ReactElement, ReactNode } from 'react';
import { Activity, ChevronLeft } from 'lucide-react';
import { AdminLinkButton } from '@/components/admin';

export interface TournamentDetailHeaderProps {
  title: string;
  /** 제목 아래 한 줄(장소 · 일정 · 팀 수). */
  meta: string;
  listHref: string;
  listLabel?: string;
  /** 상태 칩 자리 — 폰은 글자, 768px 이상은 누르면 상태 메뉴가 열리는 칩. */
  statusMenu: ReactNode;
  /** 어드민 공용 행동 줄(`AdminPageActions`) — 상태 칩 옆 오른쪽 끝을 차지한다. */
  actions: ReactElement;
}

const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2';

function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className={`-ml-2 tm-admin-hit relative inline-flex h-[var(--admin-control-h,40px)] w-[var(--admin-control-h,40px)] shrink-0 items-center justify-center rounded-full text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] ${FOCUS_RING}`}
    >
      <ChevronLeft size={24} aria-hidden="true" />
    </Link>
  );
}

function TitleBlock({ title, meta, className }: { title: string; meta: string; className: string }) {
  return (
    <div className={className}>
      <h1 className="truncate lg:whitespace-normal lg:overflow-visible lg:text-clip lg:break-keep text-[length:var(--font-size-subhead)] font-bold tracking-[-0.025em] text-[var(--text-strong)] md:text-[length:var(--font-size-title-lg)]">
        {title}
      </h1>
      <p className="truncate text-[length:var(--font-size-label)] text-[var(--text-muted)]">{meta}</p>
    </div>
  );
}

/**
 * 대회·리그 상세 머리 — 뒤로 · 제목 · 상태 칩 · 행동 줄.
 * 폰은 둘째 줄에 상태 글자 + 주 버튼 + 「설정」, 데스크톱은 한 줄에 상태 칩 메뉴 + 펼친 버튼 + ⋯ 이다.
 */
export function TournamentDetailHeader({ title, meta, listHref, listLabel = '대회 목록으로', statusMenu, actions }: TournamentDetailHeaderProps) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2">
      <BackLink href={listHref} label={listLabel} />
      <TitleBlock title={title} meta={meta} className="min-w-0 flex-1 lg:flex-initial lg:max-w-full" />
      <div className="flex w-full flex-wrap items-center gap-2 lg:contents">
        <div className="shrink-0">{statusMenu}</div>
        <div className="ml-auto">{actions}</div>
      </div>
    </div>
  );
}

export function LiveOpsButton({ href, label = '현장 운영', reasonLabel }: { href: string; label?: string; reasonLabel?: string }) {
  if (reasonLabel) {
    return (
      <button
        type="button"
        disabled
        className="inline-flex min-h-[var(--admin-control-h,40px)] flex-col items-start justify-center rounded-xl bg-[var(--surface-soft)] px-3 py-1 text-left text-[length:var(--font-size-label)] font-medium text-[var(--text-muted)]"
      >
        <span>{label}</span>
        <span className="text-[length:var(--font-size-micro)] font-normal">{reasonLabel}</span>
      </button>
    );
  }
  return (
    <AdminLinkButton
      href={href}
      variant="secondary"
      size="md"
      icon={<Activity size={16} aria-hidden="true" className="hidden md:block" />}
      className="border border-[var(--list-row-border)] bg-[var(--card-surface)] hover:bg-[var(--surface-soft)]"
    >
      {label}
    </AdminLinkButton>
  );
}
