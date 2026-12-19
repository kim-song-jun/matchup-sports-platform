'use client';

import { Check, ChevronDown } from 'lucide-react';
import { AdminStatusPill } from '@/components/admin';
import { tournamentVisibilityAction } from '@/components/admin/tournaments/tournament-visibility-control';
import { ActionMenu } from '@/components/v1-ui/action-menu';
import type { ActionSheetAction } from '@/components/v1-ui/action-sheet';
import type { V1TournamentStatus } from '@/types/api';
import { tournamentStatusLabel } from '@/lib/v1-status-labels';
import {
  TOURNAMENT_STAGES,
  stageIndex,
  statusActions,
  type StatusAction,
} from './tournament-status-model';

export interface TournamentStatusMenuProps {
  status: V1TournamentStatus;
  isPublic: boolean;
  canWrite: boolean;
  canRevertStart: boolean;
  visibilityPending: boolean;
  /** 상태를 바꾸는 요청이 진행 중이면 상태 바꾸기·취소 항목을 잠근다. */
  statusPending?: boolean;
  onStatusAction: (action: StatusAction) => void;
  onToggleVisibility: (next: boolean) => void;
}

/** 진행 단계 막대 — 칩 메뉴와 설정 패널이 머리에 같이 쓴다. */
export function StageProgress({ status }: { status: V1TournamentStatus }) {
  const current = stageIndex(status);
  return (
    <div>
      <p className="text-[length:var(--font-size-body-sm)] font-bold text-[var(--text-strong)]">
        지금: {tournamentStatusLabel(status)}
      </p>
      {current === null ? null : (
        <ol aria-label="진행 단계" className="mt-2 grid grid-cols-5 gap-1">
          {TOURNAMENT_STAGES.map((stage, index) => (
            <li key={stage} aria-current={index === current ? 'step' : undefined}>
              <span
                aria-hidden="true"
                className={`block h-1 rounded-full ${index <= current ? 'bg-blue-500' : 'bg-[var(--border-strong)]'}`}
              />
              <span
                className={[
                  'mt-1 block text-center text-[length:var(--font-size-micro)]',
                  index === current ? 'font-bold text-[var(--text-strong)]' : 'text-[var(--text-body)]',
                ].join(' ')}
              >
                {index < current ? <Check size={10} aria-hidden="true" className="mr-0.5 inline align-[-1px]" /> : null}
                {tournamentStatusLabel(stage)}
                {index < current ? <span className="sr-only"> (지난 단계)</span> : null}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function tournamentVisibilityLabel(status: V1TournamentStatus, isPublic: boolean): string | null {
  return status === 'cancelled' ? null : isPublic ? '공개' : '비공개';
}

/** 누를 수 없는 상태 칩 — 상태와 공개 여부를 글자로만 보인다. */
export function TournamentStatusInfo({ status, isPublic }: { status: V1TournamentStatus; isPublic: boolean }) {
  const visibilityLabel = tournamentVisibilityLabel(status, isPublic);
  return (
    <span className="inline-flex h-[var(--admin-control-h,40px)] items-center gap-2 px-1 text-[length:var(--font-size-caption)] font-semibold text-[var(--text-strong)]">
      <AdminStatusPill status={status} label={tournamentStatusLabel(status)} hideIconOnPhone />
      {visibilityLabel ? (
        <>
          <span aria-hidden="true" className="h-3 w-px bg-[var(--border-strong)]" />
          <span className="text-[var(--text-body)]">{visibilityLabel}</span>
        </>
      ) : null}
    </span>
  );
}

/** 머리의 상태 칩 — 누르면 진행 막대·상태 바꾸기·공개 스위치·대회 취소가 한 메뉴에 열린다. */
export function TournamentStatusMenu({
  status,
  isPublic,
  canWrite,
  canRevertStart,
  visibilityPending,
  statusPending = false,
  onStatusAction,
  onToggleVisibility,
}: TournamentStatusMenuProps) {
  const toMenuItem = (action: StatusAction, groupLabel: string): ActionSheetAction => ({
    key: action.key,
    label: action.label,
    description: action.description,
    groupLabel,
    destructive: action.kind === 'cancel',
    disabled: statusPending,
    disabledReason: statusPending ? '변경 중이에요.' : null,
    onSelect: () => onStatusAction(action),
  });

  const all = canWrite ? statusActions(status, { canRevertStart }) : [];
  const visibility = tournamentVisibilityAction({
    isPublic,
    status,
    canWrite,
    pending: visibilityPending,
    onToggle: onToggleVisibility,
  });
  const actions: ActionSheetAction[] = [
    ...all.filter((action) => action.kind !== 'cancel').map((action) => toMenuItem(action, '상태 바꾸기')),
    ...(visibility ? [visibility] : []),
    ...all.filter((action) => action.kind === 'cancel').map((action) => toMenuItem(action, '되돌리기 어려운 동작')),
  ];

  const chipLabel = tournamentStatusLabel(status);
  const visibilityLabel = tournamentVisibilityLabel(status, isPublic);

  // 열 항목이 없으면(조회 전용 관리자의 취소된 대회) 누를 수 없는 버튼 대신 상태만 보인다.
  if (actions.length === 0) return <TournamentStatusInfo status={status} isPublic={isPublic} />;

  return (
    <ActionMenu
      label="대회 상태"
      header={<StageProgress status={status} />}
      actions={actions}
      trigger={({ onToggle, 'aria-expanded': expanded, 'aria-haspopup': haspopup }) => (
        <button
          type="button"
          aria-expanded={expanded}
          aria-haspopup={haspopup}
          aria-label={visibilityLabel ? `${chipLabel} · ${visibilityLabel}` : chipLabel}
          onClick={onToggle}
          className="tm-admin-hit relative inline-flex h-[var(--admin-control-h,44px)] shrink-0 items-center gap-2 rounded-xl border border-[var(--list-row-border)] bg-[var(--card-surface)] px-3 text-[length:var(--font-size-caption)] font-semibold whitespace-nowrap text-[var(--text-strong)] transition-colors hover:bg-[var(--surface-soft)] focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
        >
          <AdminStatusPill status={status} label={chipLabel} hideIconOnPhone />
          {visibilityLabel ? (
            <>
              <span aria-hidden="true" className="h-3 w-px bg-[var(--border-strong)]" />
              <span aria-hidden="true" className="text-[var(--text-body)]">{visibilityLabel}</span>
            </>
          ) : null}
          <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
        </button>
      )}
    />
  );
}
