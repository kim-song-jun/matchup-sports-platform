'use client';

import Link from 'next/link';
import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Megaphone } from 'lucide-react';
import { BottomSheet } from '@/components/v1-ui/bottom-sheet';
import { useConfirm } from '@/components/v1-ui/confirm-modal';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { ErrorState } from '@/components/v1-ui/primitives';
import { useToast } from '@/components/v1-ui/toast';
import { useV1TeamRecruitment, useV1TeamRecruitmentAction, type V1TeamRecruitmentAction } from '@/hooks/use-v1-api';
import { extractErrorMessage } from '@/lib/error-message';
import { DAY_MS, toKstDateString } from '@/lib/kst-calendar';
import { krHolidayName } from '@/lib/kr-holidays';
import type { V1RecruitmentAgeGroup, V1RecruitmentGender, V1TeamRecruitmentLockReason, V1TeamRecruitmentManager } from '@/types/api';

/**
 * 서버와 같은 규칙(team-recruitment.ts): 모집 기간은 시작일·마감일을 포함해 30일까지(시작일은 오늘부터),
 * 한 줄 소개는 필수·40자(이모지는 한 글자).
 */
export const RECRUITMENT_MAX_DAYS = 30;
export const RECRUITMENT_MESSAGE_MAX = 40;

export const RECRUITMENT_AGE_GROUPS: ReadonlyArray<{ code: V1RecruitmentAgeGroup; label: string }> = [
  { code: 'teens', label: '10대' },
  { code: '20s', label: '20대' },
  { code: '30s', label: '30대' },
  { code: '40s', label: '40대' },
  { code: '50_plus', label: '50대+' },
];

export const RECRUITMENT_GENDERS: ReadonlyArray<{ code: 'any' | V1RecruitmentGender; label: string }> = [
  { code: 'any', label: '무관' },
  { code: 'male', label: '남성' },
  { code: 'female', label: '여성' },
];

export function recruitmentGenderLabel(gender: V1RecruitmentGender | null | undefined): string {
  return RECRUITMENT_GENDERS.find((option) => option.code === (gender ?? 'any'))!.label;
}

/** 포지션·나이대 고르기 — 아직 안 고름(null) · 무관('any') · 고른 코드들. */
export type RecruitmentPositionSelection = null | 'any' | string[];

/** 모집 기간 — KST 'YYYY-MM-DD'. 마감일은 그날 끝까지다. */
export type RecruitmentPeriod = { start: string | null; end: string | null };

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

/** 'YYYY-MM-DD' 에 날 수를 더한다(KST 달력 날짜끼리라 시간대와 무관하다). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 시작일·마감일을 포함한 날 수. */
export function periodDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00.000Z`) - Date.parse(`${start}T00:00:00.000Z`)) / DAY_MS) + 1;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

/** '12월 19일(토)' */
export function formatPeriodDate(date: string): string {
  const day = new Date(`${date}T00:00:00.000Z`);
  return `${day.getUTCMonth() + 1}월 ${day.getUTCDate()}일(${WEEKDAYS[day.getUTCDay()]})`;
}

/**
 * 달력에서 날짜 하나를 누른 결과. 시작일이 없거나 마감일까지 다 골랐으면 새 시작일, 아니면 마감일이다 —
 * 시작일보다 앞을 누르면 그 날이 새 시작일이 된다. `fixedStart` 는 이미 시작한 모집의 시작일(바꿀 수 없다)이다.
 */
export function pickPeriodDate(period: RecruitmentPeriod, date: string, fixedStart: string | null = null): RecruitmentPeriod {
  if (fixedStart) return { start: fixedStart, end: date < fixedStart ? fixedStart : date };
  if (!period.start || period.end || date < period.start) return { start: date, end: null };
  return { start: period.start, end: date };
}

/**
 * 달력의 그 날을 누를 수 있는가 — 오늘 이전·(시작일을 골랐으면) 30일을 넘는 날은 막는다.
 * 이미 시작한 모집(`fixedStart`)은 오늘부터 30일까지 — 마감일을 계속 늘려 모집을 이어 간다(서버와 같은 규칙).
 */
export function isPeriodDateSelectable(period: RecruitmentPeriod, date: string, today: string, fixedStart: string | null = null): boolean {
  if (date < today) return false;
  if (fixedStart) return periodDays(today, date) <= RECRUITMENT_MAX_DAYS;
  const anchor = period.start && !period.end ? period.start : null;
  if (!anchor) return true;
  return date < anchor || periodDays(anchor, date) <= RECRUITMENT_MAX_DAYS;
}

/**
 * 생년월일('YYYYMMDD' 또는 'YYYY-MM-DD') → 모집 나이대. 만 나이로 센다. 모르거나 깨졌으면 undefined(나이대로 거르지 않는다).
 */
export function ageGroupFromBirthDate(birthDate: string | null | undefined, today: string): V1RecruitmentAgeGroup | undefined {
  const digits = birthDate?.replace(/-/g, '') ?? '';
  if (!/^\d{8}$/.test(digits)) return undefined;
  const [year, month, day] = [Number(digits.slice(0, 4)), Number(digits.slice(4, 6)), Number(digits.slice(6, 8))];
  const [ty, tm, td] = today.split('-').map(Number);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const age = ty - year - (tm < month || (tm === month && td < day) ? 1 : 0);
  if (age < 0 || age > 120) return undefined;
  if (age < 20) return 'teens';
  if (age < 30) return '20s';
  if (age < 40) return '30s';
  if (age < 50) return '40s';
  return '50_plus';
}

/**
 * 나이대를 짧게 — 이어지면 '20~30대'(50대+ 까지 이어지면 '40대 이상'), 떨어져 있으면 '10·20·40대'.
 * 무관(비었거나 다 고름)이면 null — 목록·타일에 따로 적지 않는다.
 */
export function recruitmentAgeLabel(ageGroups: ReadonlyArray<V1RecruitmentAgeGroup>): string | null {
  const indexes = RECRUITMENT_AGE_GROUPS.map((group, index) => (ageGroups.includes(group.code) ? index : -1)).filter((index) => index >= 0);
  if (indexes.length === 0 || indexes.length === RECRUITMENT_AGE_GROUPS.length) return null;
  const decade = (index: number) => String((index + 1) * 10);
  const last = RECRUITMENT_AGE_GROUPS.length - 1;
  if (indexes.length === 1) return RECRUITMENT_AGE_GROUPS[indexes[0]].label;
  const contiguous = indexes.every((index, i) => i === 0 || index === indexes[i - 1] + 1);
  if (contiguous) {
    return indexes.at(-1) === last ? `${decade(indexes[0])}대 이상` : `${decade(indexes[0])}~${decade(indexes.at(-1)!)}대`;
  }
  return `${indexes.map(decade).join('·')}대${indexes.at(-1) === last ? '+' : ''}`;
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
 * 팀 관리 시트 줄의 설명. 모집 중이면 앞부분(포지션 모집 중)을 강조한다.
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
  if (data.status === 'scheduled' && data.startDate) {
    return { strong: '모집 예정', rest: ` · ${formatPeriodDate(data.startDate)} 시작` };
  }
  if (data.lockedReason) return { rest: LOCKED_ROW_COPY[data.lockedReason] };
  return { rest: RECRUITMENT_ROW_OFF_COPY };
}

/** 시트를 열 때 채워 둘 값. 꺼져 있어도 지난번 포지션·문구를 다시 쓰게 둔다. */
export function initialRecruitmentSelection(data: V1TeamRecruitmentManager): RecruitmentPositionSelection {
  if (data.positionOptions.length === 0) return 'any';
  const usedBefore = data.status !== 'closed' || data.startedAt !== null;
  if (!usedBefore) return null;
  return data.positions.length === 0 ? 'any' : [...data.positions];
}

/** 나이대는 고르지 않으면 '무관'이다(2026-12-19 사용자 결정). 지난번에 고른 나이대가 있으면 다시 채운다. */
export function initialAgeSelection(data: V1TeamRecruitmentManager): RecruitmentPositionSelection {
  return data.ageGroups.length === 0 ? 'any' : [...data.ageGroups];
}

/** 모집 중·예정이면 지금 기간을, 아니면 비워 둔다(2026-12-19 사용자 결정: 처음엔 비워 두기). */
export function initialRecruitmentPeriod(data: V1TeamRecruitmentManager): RecruitmentPeriod {
  return data.status !== 'closed' ? { start: data.startDate, end: data.endDate } : { start: null, end: null };
}

/** 나이대 칩 하나를 누른 결과. 다 풀면 '무관'으로 돌아간다(나이대는 고르지 않아도 된다). */
export function toggleRecruitmentAge(selection: RecruitmentPositionSelection, code: 'any' | V1RecruitmentAgeGroup): RecruitmentPositionSelection {
  if (code === 'any') return 'any';
  return toggleRecruitmentPosition(selection === 'any' ? null : selection, code) ?? 'any';
}

/** 보낼 나이대. 다 고르면 서버처럼 '무관'(빈 배열)으로 바꾼다. */
export function selectionToAgeGroups(selection: RecruitmentPositionSelection): V1RecruitmentAgeGroup[] {
  if (!Array.isArray(selection)) return [];
  const chosen = new Set(selection);
  if (RECRUITMENT_AGE_GROUPS.every((group) => chosen.has(group.code))) return [];
  return RECRUITMENT_AGE_GROUPS.filter((group) => chosen.has(group.code)).map((group) => group.code);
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

function sameCodes(a: string[], b: string[]): boolean {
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
 * 팀 관리 시트의 '팀원 모집' 줄 — 누르면 `onOpen` 을 부른다(시트를 닫고 모집 설정 시트를 연다).
 * 줄 설명은 지금 모집 상태를 보여 주므로 이 줄이 그려질 때(관리 시트가 열릴 때) 상태를 조회한다.
 * 팀장·매니저에게만 그려진다(서버도 같은 역할만 허용한다).
 */
export function TeamRecruitmentMenuRow({ operation, onOpen }: { operation: TeamRecruitmentOperation; onOpen: () => void }) {
  const query = useV1TeamRecruitment(operation.teamId);
  const sub = recruitmentRowSub(query.data, new Date(), query.isError);

  return (
    <button type="button" className="tm-team-ops-row tm-team-ops-row-button tm-pressable" aria-haspopup="dialog" onClick={onOpen}>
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
  );
}

/**
 * 모집 설정 시트와 그 알림·확인 창. 관리 시트가 닫혀도 저장 알림(토스트)이 남아야 해서 항상 그려 두고,
 * 시트만 `open` 으로 여닫는다. 상태는 시트가 열릴 때만 조회한다(줄 설명이 같은 조회를 먼저 받아 두면 그대로 쓴다).
 */
export function TeamRecruitmentSheetHost({
  operation,
  open,
  onClose,
}: {
  operation: TeamRecruitmentOperation;
  open: boolean;
  onClose: () => void;
}) {
  const query = useV1TeamRecruitment(operation.teamId, { enabled: open });
  const { showToast, toast } = useToast();
  const { confirm, ConfirmModal } = useConfirm();

  return (
    <>
      {open ? (
        <BottomSheet open onClose={onClose} title="팀원 모집" hideClose>
          {query.data ? (
            <TeamRecruitmentSheetBody
              // 다른 운영진이 바꿔 상태가 달라지면 입력을 새 값으로 다시 채운다.
              key={`${query.data.status}:${query.data.startedAt ?? ''}`}
              data={query.data}
              operation={operation}
              confirm={confirm}
              onDone={(message) => {
                onClose();
                showToast(message);
              }}
              onNotice={(message) => showToast(message)}
              onLeave={onClose}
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
  /** 시트는 두고 알림만 띄운다(저장). */
  onNotice: (message: string) => void;
  /** 시트 안 링크로 다른 화면에 갈 때 시트를 닫는다. */
  onLeave: () => void;
};

/**
 * 모집 설정 시트(2026-12-19 시안 확정) — 구하는 포지션·나이대(무관 + 칸을 똑같이 나눈 한 줄)·모집 기간(달력으로 범위)·
 * 한 줄 소개(필수). 켜기 스위치·안내 글·닫기 버튼은 없다. 모집 중·예정이면 같은 칸을 고쳐 저장하고(시작한 모집은 마감일만), 끝낼 수 있다.
 */
export function TeamRecruitmentSheetBody({ data, operation, confirm, onDone, onNotice, onLeave }: SheetBodyProps) {
  const ids = useId();
  const messageId = `${ids}-message`;
  const counterId = `${ids}-counter`;
  const positionsLabelId = `${ids}-positions`;
  const agesLabelId = `${ids}-ages`;
  const genderLabelId = `${ids}-gender`;
  const periodLabelId = `${ids}-period`;
  const calendarId = `${ids}-calendar`;
  const mutation = useV1TeamRecruitmentAction(operation.teamId);
  const [selection, setSelection] = useState<RecruitmentPositionSelection>(() => initialRecruitmentSelection(data));
  const [ages, setAges] = useState<RecruitmentPositionSelection>(() => initialAgeSelection(data));
  const [gender, setGender] = useState<'any' | V1RecruitmentGender>(() => data.gender ?? 'any');
  const [period, setPeriod] = useState<RecruitmentPeriod>(() => initialRecruitmentPeriod(data));
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [message, setMessage] = useState(() => data.message ?? '');
  const [showHints, setShowHints] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const now = new Date();
  const today = toKstDateString(now);
  const isOpen = data.status === 'open';
  const active = data.status !== 'closed';
  const locked = !active && data.lockedReason !== null;
  // 이미 시작한 모집은 시작일을 바꿀 수 없다 — 달력은 마감일만 고른다.
  const fixedStart = isOpen ? data.startDate : null;
  const hasPositionField = data.positionOptions.length > 0;
  const positions = selectionToPositions(selection, data.positionOptions.map((option) => option.code));
  const ageGroups = selectionToAgeGroups(ages);
  const trimmedMessage = message.trim();
  const periodReady = period.start !== null && period.end !== null;
  const missing = !positions ? '포지션을 골라 주세요' : !periodReady ? '모집 기간을 골라 주세요' : trimmedMessage === '' ? '한 줄 소개를 적어 주세요' : null;
  const payload =
    positions && period.start && period.end && trimmedMessage !== ''
      ? { positions, ageGroups, gender, message: trimmedMessage, startDate: period.start, endDate: period.end }
      : null;
  const pending = mutation.isPending;
  const changed =
    payload !== null &&
    (!sameCodes(payload.positions, data.positions) ||
      !sameCodes(payload.ageGroups, data.ageGroups) ||
      payload.gender !== (data.gender ?? 'any') ||
      payload.message !== (data.message ?? null) ||
      payload.startDate !== data.startDate ||
      payload.endDate !== data.endDate);

  const run = (action: V1TeamRecruitmentAction, done: (result: V1TeamRecruitmentManager) => void) => {
    setError(null);
    mutation.mutate(action, {
      onSuccess: done,
      onError: (err) => setError(extractErrorMessage(err, '처리하지 못했어요. 잠시 후 다시 시도해 주세요.')),
    });
  };

  const start = () => {
    if (!payload) {
      setShowHints(true);
      return;
    }
    const scheduled = payload.startDate > today;
    run({ kind: 'start', payload }, () =>
      onDone(scheduled ? `${formatPeriodDate(payload.startDate)}부터 팀 목록에 우리 팀이 보여요.` : '모집을 시작했어요. 팀 목록에 우리 팀이 보여요.'),
    );
  };

  const close = async () => {
    const ok = await confirm({
      title: '모집을 끝낼까요?',
      message: '팀 목록과 모집 목록에서 우리 팀이 빠져요. 언제든 다시 시작할 수 있어요.',
      confirmLabel: '모집 끝내기',
      tone: 'danger',
    });
    if (ok) run({ kind: 'close' }, () => onDone('모집을 끝냈어요.'));
  };

  return (
    <div className="tm-recruit-sheet">
      {active && data.endsAt ? (
        <div className="tm-recruit-status">
          <div>
            <p>
              {isOpen ? (
                <>
                  <strong className="tm-recruit-strong">모집 중</strong> ·{' '}
                  <strong className="tm-recruit-strong">{recruitmentDaysLeft(data.endsAt, now)}일 남음</strong>
                </>
              ) : (
                <>
                  <strong className="tm-recruit-strong">모집 예정</strong> · {data.startDate ? formatPeriodDate(data.startDate) : ''}부터 팀 목록에 보여요
                </>
              )}
            </p>
            <p>
              {data.pendingJoinApplicationCount > 0
                ? `기다리는 가입 신청 ${data.pendingJoinApplicationCount}명`
                : '기다리는 가입 신청이 없어요'}
            </p>
          </div>
          <Link className="tm-btn tm-btn-sm tm-btn-neutral" href={`/teams/${operation.teamId}/members?tab=requests`} data-sheet-exit onClick={onLeave}>
            가입 신청 보기
          </Link>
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
            구하는 포지션<small>여러 개 고를 수 있어요</small>
          </div>
          <div className="tm-recruit-chip-row" style={{ '--tm-recruit-cols': data.positionOptions.length + 1 } as CSSProperties}>
            <PositionChip selected={selection === 'any'} onClick={() => setSelection(toggleRecruitmentPosition(selection, 'any'))}>
              무관
            </PositionChip>
            {data.positionOptions.map((option) => (
              <PositionChip
                key={option.code}
                selected={Array.isArray(selection) && selection.includes(option.code)}
                onClick={() => setSelection(toggleRecruitmentPosition(selection, option.code))}
              >
                {option.label}
              </PositionChip>
            ))}
          </div>
          {showHints && !positions ? <p className="tm-recruit-error">구하는 포지션을 골라 주세요.</p> : null}
        </fieldset>
      ) : null}

      <fieldset className="tm-recruit-field" disabled={locked} aria-labelledby={agesLabelId}>
        <div className="tm-recruit-label" id={agesLabelId}>
          나이대<small>여러 개 고를 수 있어요</small>
        </div>
        <div className="tm-recruit-chip-row" style={{ '--tm-recruit-cols': RECRUITMENT_AGE_GROUPS.length + 1 } as CSSProperties}>
          <PositionChip selected={ages === 'any'} onClick={() => setAges(toggleRecruitmentAge(ages, 'any'))}>
            무관
          </PositionChip>
          {RECRUITMENT_AGE_GROUPS.map((group) => (
            <PositionChip
              key={group.code}
              selected={Array.isArray(ages) && ages.includes(group.code)}
              onClick={() => setAges(toggleRecruitmentAge(ages, group.code))}
            >
              {group.label}
            </PositionChip>
          ))}
        </div>
      </fieldset>

      <fieldset className="tm-recruit-field" disabled={locked} aria-labelledby={genderLabelId}>
        <div className="tm-recruit-label" id={genderLabelId}>
          성별
        </div>
        <div className="tm-recruit-chip-row" style={{ '--tm-recruit-cols': RECRUITMENT_GENDERS.length } as CSSProperties}>
          {RECRUITMENT_GENDERS.map((option) => (
            <PositionChip key={option.code} selected={gender === option.code} onClick={() => setGender(option.code)}>
              {option.label}
            </PositionChip>
          ))}
        </div>
      </fieldset>

      <div className="tm-recruit-field">
        <div className="tm-recruit-label" id={periodLabelId}>
          모집 기간{fixedStart ? <small>마감일만 바꿀 수 있어요</small> : null}
        </div>
        <button
          type="button"
          className="tm-input tm-recruit-period"
          disabled={locked}
          aria-labelledby={periodLabelId}
          aria-describedby={`${ids}-period-value`}
          aria-expanded={calendarOpen}
          aria-controls={calendarId}
          onClick={() => setCalendarOpen((value) => !value)}
        >
          <CalendarDays size={20} strokeWidth={2} aria-hidden="true" />
          <span id={`${ids}-period-value`} className="tm-recruit-period-value">
            {period.start ? (
              <>
                <b>{formatPeriodDate(period.start)}</b> ~ {period.end ? <b>{formatPeriodDate(period.end)}</b> : '마감일'}
              </>
            ) : (
              '시작일과 마감일을 골라 주세요'
            )}
          </span>
          {period.start && period.end ? <span className="tm-recruit-period-days">{periodDays(period.start, period.end)}일</span> : null}
        </button>
        {calendarOpen ? (
          <RecruitmentPeriodCalendar
            id={calendarId}
            period={period}
            today={today}
            fixedStart={fixedStart}
            onPick={(date) => setPeriod((current) => pickPeriodDate(current, date, fixedStart))}
            onDone={() => setCalendarOpen(false)}
          />
        ) : null}
        {showHints && !periodReady ? <p className="tm-recruit-error">모집 기간을 골라 주세요.</p> : null}
      </div>

      <div className="tm-recruit-field">
        <label className="tm-recruit-label" htmlFor={messageId}>
          한 줄 소개<small>필수</small>
        </label>
        <textarea
          id={messageId}
          className="tm-input tm-recruit-message"
          rows={3}
          value={message}
          disabled={locked}
          required
          aria-required="true"
          placeholder="예: 평일 저녁에 같이 뛸 분 구해요"
          aria-describedby={counterId}
          onKeyDown={(event) => {
            // 한 줄 소개라 줄을 바꾸지 않는다(붙여 넣은 줄바꿈은 clampRecruitmentMessage 가 공백으로 바꾼다).
            if (event.key === 'Enter') event.preventDefault();
          }}
          onChange={(event) => setMessage(clampRecruitmentMessage(event.target.value))}
        />
        <span className="tm-text-caption tm-recruit-counter" id={counterId} aria-live="polite">
          {countMessageChars(message)}/{RECRUITMENT_MESSAGE_MAX}
        </span>
        {showHints && trimmedMessage === '' ? <p className="tm-recruit-error">한 줄 소개를 적어 주세요.</p> : null}
      </div>

      {error ? (
        <p className="tm-recruit-error" role="alert">
          {error}
        </p>
      ) : null}

      {active ? (
        <>
          <button
            type="button"
            className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block tm-recruit-submit"
            disabled={!changed || pending}
            onClick={() => {
              if (!payload) {
                setShowHints(true);
                return;
              }
              run({ kind: 'save', payload }, (result) => {
                // 입력을 서버가 저장한 값으로 다시 채운다(전부 고른 포지션·나이대는 '무관' 칩으로 바뀐다).
                setSelection(initialRecruitmentSelection(result));
                setAges(initialAgeSelection(result));
                setGender(result.gender ?? 'any');
                setPeriod(initialRecruitmentPeriod(result));
                setMessage(result.message ?? '');
                setCalendarOpen(false);
                onNotice('모집 내용을 저장했어요.');
              });
            }}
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
          disabled={locked || pending}
          onClick={start}
        >
          {locked ? '모집할 수 없어요' : pending ? '시작하고 있어요' : missing && showHints ? missing : '모집 시작하기'}
        </button>
      )}
    </div>
  );
}

/** 'YYYY-MM' 의 달력 칸 — 앞뒤 달 날짜로 주를 채운다. */
function monthCells(month: string): Array<{ date: string; outside: boolean }> {
  const first = `${month}-01`;
  const leading = new Date(`${first}T00:00:00.000Z`).getUTCDay();
  const start = addDays(first, -leading);
  const cells: Array<{ date: string; outside: boolean }> = [];
  for (let index = 0; index < 42; index += 1) {
    const date = addDays(start, index);
    if (index >= 35 && date.slice(0, 7) !== month) break;
    cells.push({ date, outside: date.slice(0, 7) !== month });
  }
  return cells;
}

function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7);
}

/** 모집 기간 달력 — 시작일과 마감일을 차례로 누른다(일정 탭 달력과 같은 칸 모양). 지난 날·30일을 넘는 날은 막는다. */
function RecruitmentPeriodCalendar({
  id,
  period,
  today,
  fixedStart,
  onPick,
  onDone,
}: {
  id: string;
  period: RecruitmentPeriod;
  today: string;
  fixedStart: string | null;
  onPick: (date: string) => void;
  onDone: () => void;
}) {
  const [month, setMonth] = useState(() => (period.end ?? period.start ?? today).slice(0, 7));
  const [year, monthNumber] = month.split('-').map(Number);
  const canGoBack = month > today.slice(0, 7);
  return (
    <div className="tm-recruit-cal" id={id}>
      <div className="tm-team-cal-nav">
        <span className="tm-team-cal-nav-label" aria-live="polite">
          {year}년 {monthNumber}월
        </span>
        <span className="tm-team-cal-nav-buttons">
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="이전 달" disabled={!canGoBack} onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button type="button" className="tm-btn tm-btn-icon tm-btn-ghost" aria-label="다음 달" onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </span>
      </div>
      <div className="tm-team-cal-month" role="group" aria-label={`${year}년 ${monthNumber}월`}>
        {WEEKDAYS.map((weekday, index) => (
          <div key={weekday} className={`tm-team-cal-weekday${index === 0 ? ' is-sunday' : ''}`} aria-hidden="true">
            {weekday}
          </div>
        ))}
        {monthCells(month).map(({ date, outside }) => {
          const selectable = isPeriodDateSelectable(period, date, today, fixedStart);
          const isStart = date === period.start;
          const isEnd = date === period.end;
          const inRange = Boolean(period.start && period.end && date > period.start && date < period.end);
          // 공휴일은 일요일처럼 빨간 숫자 + 읽기 라벨에 이름(팀·마이 일정 달력과 같은 규칙, 2026-12-22 A안).
          const holiday = krHolidayName(date);
          const className = [
            'tm-team-cal-day',
            new Date(`${date}T00:00:00.000Z`).getUTCDay() === 0 ? 'is-sunday' : '',
            holiday ? 'is-holiday' : '',
            outside ? 'is-outside' : '',
            date === today ? 'is-today' : '',
            !selectable ? 'is-disabled' : '',
            isStart ? 'is-start' : '',
            isEnd ? 'is-end' : '',
            isStart && (isEnd || !period.end) ? 'is-single' : '',
            inRange ? 'in-range' : '',
          ]
            .filter(Boolean)
            .join(' ');
          const label = `${formatPeriodDate(date)}${holiday ? `, ${holiday}` : ''}${isStart ? ', 시작일' : ''}${isEnd ? ', 마감일' : ''}`;
          return (
            <button
              key={date}
              type="button"
              className={className}
              disabled={!selectable}
              aria-label={label}
              aria-pressed={isStart || isEnd || inRange}
              onClick={() => onPick(date)}
            >
              <span className="tm-team-cal-day-num">{Number(date.slice(8))}</span>
            </button>
          );
        })}
      </div>
      <div className="tm-recruit-cal-foot">
        <span className="tm-text-caption">
          {fixedStart ? `마감일을 눌러요 · 오늘부터 최대 ${RECRUITMENT_MAX_DAYS}일` : `시작일과 마감일을 차례로 눌러요 · 최대 ${RECRUITMENT_MAX_DAYS}일`}
        </span>
        <button type="button" className="tm-btn tm-btn-sm tm-btn-primary" disabled={!period.start || !period.end} onClick={onDone}>
          완료
        </button>
      </div>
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
