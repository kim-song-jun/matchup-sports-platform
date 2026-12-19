'use client';

import Link from 'next/link';
import type { ReactElement, ReactNode } from 'react';
import { Activity, ChevronLeft, Ellipsis } from 'lucide-react';
import { AdminButton, AdminLinkButton } from '@/components/admin';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import type { TournamentStatusAdvance } from './tournament-admin-context';

interface HeaderBaseProps {
  title: string;
  /** 대회명 아래 한 줄(장소 · 일정 · 팀 수). */
  meta: string;
  listHref: string;
  listLabel?: string;
  statusMenu: ReactNode;
}

/** 어드민 공용 행동 줄(`AdminPageActions`) 하나가 상태 칩 옆 오른쪽 끝을 차지한다. */
interface PageActionsProps {
  actions: ReactElement;
  moreLabel?: undefined;
  inlineActions?: undefined;
  primaryAction?: undefined;
  liveOps?: undefined;
  moreActions?: undefined;
}

/** 리그 셸이 아직 쓰는 칸별 배치 — 리그가 행동 줄로 옮겨 가면 사라진다. */
interface SlottedActionsProps {
  actions?: undefined;
  moreLabel?: string;
  inlineActions?: ReactNode;
  /** 데스크톱 셸 폭에서만 넘긴다 — 폰·태블릿에서는 개요 카드가 이 버튼을 가진다. */
  primaryAction?: Omit<TournamentStatusAdvance, 'hint'>;
  /** 머리에 둘 때만 넘긴다. `reasonLabel` 이 있으면 비활성 버튼과 사유를 보인다. */
  liveOps?: { href: string; label?: string; reasonLabel?: string };
  moreActions: readonly ActionSheetAction[];
}

export type TournamentDetailHeaderProps = HeaderBaseProps & (PageActionsProps | SlottedActionsProps);

const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2';

function BackLink({ href, label, className }: { href: string; label: string; className: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className={`${className} -ml-2 tm-admin-hit relative inline-flex h-[var(--admin-control-h,40px)] w-[var(--admin-control-h,40px)] shrink-0 items-center justify-center rounded-full text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] ${FOCUS_RING}`}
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
 * 행동 줄(`actions`)을 주면 폰은 둘째 줄에 칩 + 주 버튼 + 「설정」, 데스크톱은 한 줄에 칩 + 펼친 버튼 + ⋯ 이다.
 */
export function TournamentDetailHeader(props: TournamentDetailHeaderProps) {
  const { title, meta, listHref, listLabel = '대회 목록으로', statusMenu } = props;
  if (props.actions !== undefined) {
    return (
      <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2">
        <BackLink href={listHref} label={listLabel} className="" />
        <TitleBlock title={title} meta={meta} className="min-w-0 flex-1 lg:flex-initial lg:max-w-full" />
        <div className="flex w-full flex-wrap items-center gap-2 lg:contents">
          <div className="shrink-0">{statusMenu}</div>
          <div className="ml-auto">{props.actions}</div>
        </div>
      </div>
    );
  }
  return <SlottedHeader {...props} listLabel={listLabel} />;
}

function SlottedHeader({
  title,
  meta,
  listHref,
  listLabel,
  moreLabel = '대회 더 보기',
  statusMenu,
  inlineActions,
  primaryAction,
  liveOps,
  moreActions,
}: HeaderBaseProps & SlottedActionsProps & { listLabel: string }) {
  // 데스크톱에서 오른쪽 묶음을 끝으로 미는 자동 여백은 그 묶음의 첫 컨트롤 하나에만 둔다(둘이면 여백이 갈라진다).
  const firstRightControl = inlineActions ? 'inline' : liveOps ? 'liveOps' : primaryAction ? 'primary' : 'more';
  const pushRight = (control: 'inline' | 'liveOps' | 'primary' | 'more') =>
    firstRightControl === control ? 'lg:ml-auto' : '';

  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-2">
      <BackLink href={listHref} label={listLabel} className="order-1" />
      <TitleBlock title={title} meta={meta} className="order-2 min-w-0 flex-1 lg:flex-initial lg:max-w-full" />

      {moreActions.length > 0 ? (
        <div className={`order-3 shrink-0 lg:order-5 ${pushRight('more')}`}>
          <ActionMenu
            label={moreLabel}
            align="end"
            actions={moreActions}
            trigger={({ onToggle, 'aria-expanded': expanded, 'aria-haspopup': haspopup }) => (
              <button
                type="button"
                aria-label={moreLabel}
                aria-expanded={expanded}
                aria-haspopup={haspopup}
                onClick={onToggle}
                className={`tm-admin-hit relative inline-flex h-[var(--admin-control-h,40px)] w-[var(--admin-control-h,40px)] items-center justify-center rounded-xl text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] lg:border lg:border-[var(--list-row-border)] ${FOCUS_RING}`}
              >
                <Ellipsis size={18} aria-hidden="true" />
              </button>
            )}
          />
        </div>
      ) : null}

      <div className="order-4 flex w-full flex-wrap items-center gap-2 lg:contents">
        <div className="shrink-0 lg:order-3">{statusMenu}</div>
        {inlineActions ? (
          <div className={`flex shrink-0 items-center gap-2 lg:order-4 ${pushRight('inline')}`}>
            {inlineActions}
          </div>
        ) : null}
        {liveOps ? (
          <div className={`shrink-0 lg:order-4 ${pushRight('liveOps')}`}>
            <LiveOpsButton {...liveOps} />
          </div>
        ) : null}
        {primaryAction ? (
          <AdminButton
            type="button"
            variant={primaryAction.emphasis === 'primary' ? 'primary' : 'secondary'}
            size="md"
            disabled={primaryAction.busy}
            onClick={primaryAction.onClick}
            className={`lg:order-4 ${pushRight('primary')}`}
          >
            {primaryAction.label}
          </AdminButton>
        ) : null}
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
