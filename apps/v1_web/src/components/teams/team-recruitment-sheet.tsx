'use client';

import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { Megaphone } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useToast } from '@/components/v1-ui/toast';
import { useV1TeamRecruitment, useV1TeamRecruitmentAction, type V1TeamRecruitmentAction } from '@/hooks/use-v1-api';
import { formatMonthDay } from '@/lib/date-utils';
import { extractErrorMessage } from '@/lib/error-message';
import type { V1TeamRecruitmentLockReason, V1TeamRecruitmentManager } from '@/types/api';

/** 서버와 같은 규칙(team-recruitment.ts): 30일 동안 보이고, 한 줄 소개는 40자(이모지는 한 글자). */
export const RECRUITMENT_DURATION_DAYS = 30;
export const RECRUITMENT_MESSAGE_MAX = 40;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 포지션 고르기 — 아직 안 고름(null) · 포지션 무관('any') · 고른 코드들. */
export type RecruitmentPositionSelection = null | 'any' | string[];

export type TeamRecruitmentOperation = {
  teamId: string;
  memberCount: number;
  memberGoalCount: number | null;
};

export function countMessageChars(value: string): number {
  return [...value].length;
}

/** 한 줄로 만들고 40자(이모지 한 글자)에서 자른다. */
export function clampRecruitmentMessage(value: string): string {
  return [...value.replace(/[\r\n]+/g, ' ')].slice(0, RECRUITMENT_MESSAGE_MAX).join('');
}

/** 남은 날 — 끝나는 날에도 '1일 남음'으로 센다(0일 남음은 보여 주지 않는다). */
export function recruitmentDaysLeft(endsAt: string, now: Date): number {
  return Math.max(1, Math.ceil((new Date(endsAt).getTime() - now.getTime()) / DAY_MS));
}

export function recruitmentPositionsLabel(positions: string[], options: V1TeamRecruitmentManager['positionOptions']): string {
  if (positions.length === 0) return '포지션 무관';
  const labels = new Map(options.map((option) => [option.code, option.label]));
  return positions.map((code) => labels.get(code) ?? code).join('·');
}

const LOCKED_ROW_COPY: Record<V1TeamRecruitmentLockReason, string> = {
  TEAM_FULL: '정원이 차서 모집할 수 없어요',
  JOIN_CLOSED: '가입 신청을 닫아 모집할 수 없어요',
  TEAM_NOT_ACTIVE: '지금은 모집할 수 없는 팀이에요',
};

export const RECRUITMENT_ROW_OFF_COPY = '꺼져 있어요 · 켜면 팀 목록에 우리 팀이 떠요';
export const RECRUITMENT_ROW_LOADING_COPY = '모집 상태를 확인하고 있어요';
export const RECRUITMENT_ROW_ERROR_COPY = '모집 상태를 불러오지 못했어요 · 눌러서 다시 확인해요';

/**
 * 운영 메뉴 줄의 설명. 모집 중이면 앞부분(포지션 모집 중)을 강조한다.
 * 값을 받기 전에는 '꺼져 있어요'라고 하지 않는다 — 잠긴 팀·모집 중인 팀이 잠깐 꺼진 것처럼 보이면 안 된다.
 */
export function recruitmentRowSub(
  data: V1TeamRecruitmentManager | undefined,
  now: Date,
  failed = false,
): { strong?: string; rest: string } {
  if (!data) return { rest: failed ? RECRUITMENT_ROW_ERROR_COPY : RECRUITMENT_ROW_LOADING_COPY };
  if (data.status === 'open' && data.endsAt) {
    return {
      strong: `${recruitmentPositionsLabel(data.positions, data.positionOptions)} 모집 중`,
      rest: ` · ${recruitmentDaysLeft(data.endsAt, now)}일 남음`,
    };
  }
  if (data.lockedReason) return { rest: LOCKED_ROW_COPY[data.lockedReason] };
  return { rest: RECRUITMENT_ROW_OFF_COPY };
}

/** 시트를 열 때 채워 둘 값. 꺼져 있어도 지난번 포지션·문구를 다시 쓰게 둔다. */
export function initialRecruitmentSelection(data: V1TeamRecruitmentManager): RecruitmentPositionSelection {
  if (data.positionOptions.length === 0) return 'any';
  const usedBefore = data.status === 'open' || data.startedAt !== null;
  if (!usedBefore) return null;
  return data.positions.length === 0 ? 'any' : [...data.positions];
}

/**
 * 보낼 포지션 코드. 종목의 포지션을 전부 고르면 서버(normalizeRecruitmentPositions)처럼 '포지션 무관'(빈 배열)으로 바꾼다 —
 * 그래야 저장한 값과 응답이 같아 [저장하기]가 다시 꺼진다.
 */
export function selectionToPositions(selection: RecruitmentPositionSelection, optionCodes: string[] = []): string[] | null {
  if (selection === null) return null;
  if (selection === 'any') return [];
  if (selection.length === 0) return null;
  const chosen = new Set(selection);
  if (optionCodes.length > 0 && optionCodes.every((code) => chosen.has(code))) return [];
  return selection;
}

/** 칩 하나를 누른 결과. '포지션 무관'은 다른 포지션과 함께 고를 수 없다. */
export function toggleRecruitmentPosition(
  selection: RecruitmentPositionSelection,
  code: 'any' | string,
): RecruitmentPositionSelection {
  if (code === 'any') return selection === 'any' ? null : 'any';
  const current = Array.isArray(selection) ? selection : [];
  const next = current.includes(code) ? current.filter((item) => item !== code) : [...current, code];
  return next.length > 0 ? next : null;
}

function samePositions(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((code) => set.has(code));
}

function lockedWarning(reason: V1TeamRecruitmentLockReason, operation: TeamRecruitmentOperation): string {
  if (reason === 'TEAM_FULL') {
    const count = operation.memberGoalCount ? `(${operation.memberCount}/${operation.memberGoalCount}명)` : '';
    return `정원이 다 찼어요${count}. 정원을 늘리면 다시 모집할 수 있어요.`;
  }
  if (reason === 'JOIN_CLOSED') return '가입 신청을 닫아 두었어요. 가입 신청을 열면 다시 모집할 수 있어요.';
  return '지금은 모집을 켤 수 없는 팀이에요.';
}

/**
 * 운영 메뉴 맨 위 '팀원 모집' 줄 — 누르면 모집 설정 시트가 올라온다(새 화면으로 가지 않는다).
 * 팀장·매니저에게만 그려진다(서버도 같은 역할만 허용한다).
 */
export function TeamRecruitmentOperationRow({ operation }: { operation: TeamRecruitmentOperation }) {
  const [open, setOpen] = useState(false);
  const query = useV1TeamRecruitment(operation.teamId);
  const { showToast, hideToast, toast } = useToast();
  const { confirm, ConfirmModal } = useConfirm();
  const sub = recruitmentRowSub(query.data, new Date(), query.isError);

  return (
    <>
      <button
        type="button"
        className="tm-team-ops-row tm-team-ops-row-button tm-pressable"
        aria-haspopup="dialog"
        onClick={() => {
          hideToast();
          setOpen(true);
        }}
      >
        <span className="tm-team-ops-icon" aria-hidden="true">
          <Megaphone size={20} strokeWidth={2} />
        </span>
        <span className="tm-team-ops-text">
          <span className="tm-text-label">팀원 모집</span>
          <span className="tm-text-caption tm-team-ops-sub">
            {sub.strong ? <strong className="tm-recruit-row-strong">{sub.strong}</strong> : null}
            {sub.rest}
          </span>
        </span>
        <ChevronRightIcon size={18} stroke="var(--text-caption)" strokeWidth={2} aria-hidden="true" />
      </button>
      {open ? (
        <BottomSheet open onClose={() => setOpen(false)} title="팀원 모집">
          {query.data ? (
            <TeamRecruitmentSheetBody
              // 다른 운영진이 바꿔 상태가 달라지면 입력을 새 값으로 다시 채운다.
              key={`${query.data.status}:${query.data.startedAt ?? ''}`}
              data={query.data}
              operation={operation}
              confirm={confirm}
              onDone={(message) => {
                setOpen(false);
                showToast(message);
              }}
              onNotice={(message) => showToast(message)}
              onLeave={() => setOpen(false)}
            />
          ) : query.isError ? (
            <ErrorState
              compact
              message={extractErrorMessage(query.error, '모집 설정을 불러오지 못했어요.')}
              onRetry={() => void query.refetch()}
              retryPending={query.isFetching}
            />
          ) : (
            <p className="tm-text-caption tm-recruit-loading" role="status">
              모집 설정을 불러오고 있어요.
            </p>
          )}
        </BottomSheet>
      ) : null}
      {ConfirmModal}
      {toast}
    </>
  );
}

type SheetBodyProps = {
  data: V1TeamRecruitmentManager;
  operation: TeamRecruitmentOperation;
  confirm: ReturnType<typeof useConfirm>['confirm'];
  /** 시트를 닫고 알림을 띄운다(시작·끝내기). */
  onDone: (message: string) => void;
  /** 시트는 두고 알림만 띄운다(저장·연장). */
  onNotice: (message: string) => void;
  /** 시트 안 링크로 다른 화면에 갈 때 시트를 닫는다. */
  onLeave: () => void;
};

export function TeamRecruitmentSheetBody({ data, operation, confirm, onDone, onNotice, onLeave }: SheetBodyProps) {
  const ids = useId();
  const messageId = `${ids}-message`;
  const counterId = `${ids}-counter`;
  const positionsLabelId = `${ids}-positions`;
  const mutation = useV1TeamRecruitmentAction(operation.teamId);
  const [selection, setSelection] = useState<RecruitmentPositionSelection>(() => initialRecruitmentSelection(data));
  const [message, setMessage] = useState(() => data.message ?? '');
  const [positionHint, setPositionHint] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const now = new Date();
  const isOpen = data.status === 'open';
  const locked = !isOpen && data.lockedReason !== null;
  const hasPositionField = data.positionOptions.length > 0;
  const positions = selectionToPositions(selection, data.positionOptions.map((option) => option.code));
  const trimmedMessage = message.trim();
  const payload = positions ? { positions, message: trimmedMessage === '' ? null : trimmedMessage } : null;
  const pending = mutation.isPending;
  const newEndLabel = formatMonthDay(new Date(now.getTime() + RECRUITMENT_DURATION_DAYS * DAY_MS).toISOString());
  const changed =
    payload !== null && (!samePositions(payload.positions, data.positions) || payload.message !== (data.message ?? null));

  const run = (action: V1TeamRecruitmentAction, done: (result: V1TeamRecruitmentManager) => void) => {
    setError(null);
    mutation.mutate(action, {
      onSuccess: done,
      onError: (err) => setError(extractErrorMessage(err, '처리하지 못했어요. 잠시 뒤 다시 시도해 주세요.')),
    });
  };

  const start = () => {
    if (!payload) {
      setPositionHint(true);
      return;
    }
    run({ kind: 'start', payload }, () => onDone('모집을 시작했어요. 팀 목록에 우리 팀이 보여요.'));
  };

  const close = async () => {
    const ok = await confirm({
      title: '모집을 끝낼까요?',
      message: '팀 목록과 모집 목록에서 우리 팀이 빠져요. 언제든 다시 켤 수 있어요.',
      confirmLabel: '모집 끝내기',
      tone: 'danger',
    });
    if (ok) run({ kind: 'close' }, () => onDone('모집을 끝냈어요.'));
  };

  return (
    <div className="tm-recruit-sheet">
      <p className="tm-text-caption tm-recruit-desc">켜면 팀 목록의 &lsquo;팀원 모집 중&rsquo;과 모집 목록에 우리 팀이 보여요.</p>

      <button
        type="button"
        role="switch"
        aria-checked={isOpen}
        className="tm-recruit-switch"
        disabled={locked || pending}
        onClick={() => (isOpen ? void close() : start())}
      >
        <span className="tm-text-body-lg tm-recruit-switch-label">팀원 모집 중</span>
        <span className={`tm-toggle${isOpen ? ' tm-toggle-on' : ''}`} aria-hidden="true" />
      </button>

      {isOpen && data.startedAt && data.endsAt ? (
        <div className="tm-recruit-status">
          <p>
            <strong className="tm-recruit-strong">모집 중</strong> · {formatMonthDay(data.startedAt)} 시작 ·{' '}
            <strong className="tm-recruit-strong">{recruitmentDaysLeft(data.endsAt, now)}일 남음</strong>({formatMonthDay(data.endsAt)} 종료)
          </p>
          <p>
            {data.pendingJoinApplicationCount > 0
              ? `기다리는 가입 신청 ${data.pendingJoinApplicationCount}명`
              : '기다리는 가입 신청이 없어요'}
          </p>
          <div className="tm-recruit-status-actions">
            <button
              type="button"
              className="tm-btn tm-btn-sm tm-btn-outline"
              disabled={pending}
              onClick={() => run({ kind: 'extend' }, (result) => onNotice(`${formatMonthDay(result.endsAt) ?? newEndLabel}까지 모집해요.`))}
            >
              오늘부터 30일로 연장
            </button>
            <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={`/teams/${operation.teamId}/members?tab=requests`} data-sheet-exit onClick={onLeave}>
              가입 신청 보기
            </Link>
          </div>
        </div>
      ) : null}

      {locked && data.lockedReason ? (
        <div className="tm-recruit-warn" role="note">
          {lockedWarning(data.lockedReason, operation)}{' '}
          {data.lockedReason !== 'TEAM_NOT_ACTIVE' ? (
            <Link className="tm-recruit-warn-link" href={`/teams/${operation.teamId}/edit`} data-sheet-exit onClick={onLeave}>
              팀 정보 수정 ›
            </Link>
          ) : null}
        </div>
      ) : null}

      {hasPositionField ? (
        <fieldset className="tm-recruit-field" disabled={locked} aria-labelledby={positionsLabelId}>
          <div className="tm-recruit-label" id={positionsLabelId}>
            구하는 포지션{!isOpen && !locked ? <small>여러 개 고를 수 있어요</small> : null}
          </div>
          <div className="tm-recruit-chips">
            <PositionChip selected={selection === 'any'} onClick={() => { setSelection(toggleRecruitmentPosition(selection, 'any')); setPositionHint(false); }}>
              포지션 무관
            </PositionChip>
            {data.positionOptions.map((option) => (
              <PositionChip
                key={option.code}
                selected={Array.isArray(selection) && selection.includes(option.code)}
                onClick={() => {
                  setSelection(toggleRecruitmentPosition(selection, option.code));
                  setPositionHint(false);
                }}
              >
                {option.label}
              </PositionChip>
            ))}
          </div>
          {positionHint && !positions ? <p className="tm-recruit-error">구하는 포지션을 골라 주세요.</p> : null}
        </fieldset>
      ) : null}

      <div className="tm-recruit-field">
        <label className="tm-recruit-label" htmlFor={messageId}>
          한 줄 소개<small>선택</small>
        </label>
        <div className="tm-recruit-input-wrap">
          <input
            id={messageId}
            className="tm-input"
            type="text"
            value={message}
            disabled={locked}
            placeholder="예: 평일 저녁에 같이 뛸 분 구해요"
            aria-describedby={counterId}
            onChange={(event) => setMessage(clampRecruitmentMessage(event.target.value))}
          />
          <span className="tm-text-caption tm-recruit-counter" id={counterId} aria-live="polite">
            {countMessageChars(message)}/{RECRUITMENT_MESSAGE_MAX}
          </span>
        </div>
      </div>

      {!isOpen && !locked ? (
        <div className="tm-recruit-info">
          {payload ? (
            <>
              오늘부터 <strong>{newEndLabel}</strong>까지 30일 동안 보여요. 끝나기 3일 전에 알려 드릴게요.
            </>
          ) : (
            <>
              켜면 오늘부터 <strong>30일 동안</strong>({newEndLabel}까지) 보여요.
            </>
          )}
        </div>
      ) : null}

      {error ? (
        <p className="tm-recruit-error" role="alert">
          {error}
        </p>
      ) : null}

      {isOpen ? (
        <>
          <button
            type="button"
            className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block tm-recruit-submit"
            disabled={!changed || pending}
            onClick={() =>
              payload &&
              run({ kind: 'save', payload }, (result) => {
                // 입력을 서버가 저장한 값으로 다시 채운다(전부 고른 포지션은 '포지션 무관' 칩으로 바뀐다).
                setSelection(initialRecruitmentSelection(result));
                setMessage(result.message ?? '');
                onNotice('모집 내용을 저장했어요.');
              })
            }
          >
            {pending ? '저장하고 있어요' : '저장하기'}
          </button>
          <button type="button" className="tm-btn tm-btn-md tm-btn-ghost tm-btn-block tm-recruit-end" disabled={pending} onClick={() => void close()}>
            모집 끝내기
          </button>
        </>
      ) : (
        <button
          type="button"
          className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block tm-recruit-submit"
          disabled={locked || !payload || pending}
          onClick={start}
        >
          {locked ? '모집할 수 없어요' : !payload ? '포지션을 골라 주세요' : pending ? '시작하고 있어요' : '모집 시작하기'}
        </button>
      )}
    </div>
  );
}

function PositionChip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`tm-chip${selected ? ' tm-chip-active' : ''}`} aria-pressed={selected} onClick={onClick}>
      {children}
    </button>
  );
}
