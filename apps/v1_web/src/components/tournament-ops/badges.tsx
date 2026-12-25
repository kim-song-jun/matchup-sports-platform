import {
  CircleDot,
  PauseCircle,
  CheckCircle2,
  XCircle,
  CalendarClock,
  AlertTriangle,
  Clock,
  UserX,
  ShieldAlert,
  Hourglass,
  Ban,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type {
  V1GameState,
  V1TournamentOperationsWarningCode,
  V1TournamentStaffRole,
} from '@/types/api';

// ── 경기 상태 배지 ─────────────────────────────────────────────────────────
// 색만으로 상태를 구분하지 않는다 — 아이콘 + 텍스트를 항상 함께 노출한다.
type Tone = 'blue' | 'green' | 'amber' | 'red' | 'gray';

const TONE_CLASSES: Record<Tone, string> = {
  blue: 'bg-[var(--blue50)] text-[var(--blue700)]',
  // --green700 토큰 없음 — text-green-700는 원래 값 유지, 배경만 토큰화 (전역 규칙 확인 완료)
  green: 'bg-[var(--green50)] text-green-700 dark:text-green-300',
  // 반투명 주황은 고른 줄(연파랑 바탕) 위에서 회색으로 합성된다 — onSelected 인 칩만 흰 바탕(다크는 카드 바탕)으로 바꾼다.
  amber: 'bg-[var(--tint-orange)] text-[var(--orange700)] data-[on-selected=true]:bg-[var(--card-surface)]',
  red: 'bg-[var(--red50)] text-[var(--red700)]',
  gray: 'bg-[var(--surface-soft)] text-[var(--text-body)]',
};

/** `onSelected`: 칩이 고른(연파랑) 줄 위에 있다. 바탕을 바꾸는 규칙은 주황 톤에만 있다. */
function Pill({ tone, icon, label, onSelected = false }: { tone: Tone; icon: ReactNode; label: string; onSelected?: boolean }) {
  return (
    <span
      data-on-selected={onSelected ? 'true' : undefined}
      className={[
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[length:var(--font-size-caption)] font-medium whitespace-nowrap',
        TONE_CLASSES[tone],
      ].join(' ')}
    >
      {icon}
      {label}
    </span>
  );
}

const GAME_STATE_META: Record<V1GameState, { label: string; tone: Tone; icon: ReactNode }> = {
  SCHEDULED: { label: '예정', tone: 'gray', icon: <CalendarClock size={12} aria-hidden="true" /> },
  LIVE: { label: '진행 중', tone: 'blue', icon: <CircleDot size={12} aria-hidden="true" /> },
  PAUSED: { label: '일시중지', tone: 'amber', icon: <PauseCircle size={12} aria-hidden="true" /> },
  ENDED: { label: '끝남', tone: 'gray', icon: <CheckCircle2 size={12} aria-hidden="true" /> },
  CANCELLED: { label: '취소됨', tone: 'red', icon: <XCircle size={12} aria-hidden="true" /> },
};

export function GameStateBadge({ state }: { state: V1GameState | null }) {
  if (state === null) {
    return <Pill tone="gray" icon={<Clock size={12} aria-hidden="true" />} label="경기 미생성" />;
  }
  const meta = GAME_STATE_META[state];
  return <Pill tone={meta.tone} icon={meta.icon} label={meta.label} />;
}

/** 운영 보드 카드의 상태 — 경기 상태에 결과 확정 단계를 더한 말. */
export type BoardCardState = 'scheduled' | 'live' | 'result-pending' | 'result-done' | 'result-void' | 'cancelled';

const BOARD_CARD_STATE_META: Record<BoardCardState, { label: string; tone: Tone; icon: ReactNode }> = {
  scheduled: { label: '예정', tone: 'gray', icon: <CalendarClock size={12} aria-hidden="true" /> },
  live: { label: '진행 중', tone: 'blue', icon: <CircleDot size={12} aria-hidden="true" /> },
  'result-pending': { label: '결과 확정 대기', tone: 'amber', icon: <Hourglass size={12} aria-hidden="true" /> },
  'result-done': { label: '결과 확정됨', tone: 'green', icon: <CheckCircle2 size={12} aria-hidden="true" /> },
  'result-void': { label: '결과 무효', tone: 'red', icon: <Ban size={12} aria-hidden="true" /> },
  cancelled: { label: '취소됨', tone: 'red', icon: <XCircle size={12} aria-hidden="true" /> },
};

export function BoardCardStateBadge({ state }: { state: BoardCardState }) {
  const meta = BOARD_CARD_STATE_META[state];
  return <Pill tone={meta.tone} icon={meta.icon} label={meta.label} />;
}

/** 결과 화면 목록 줄의 배지. 보드 카드의 「결과 확정 대기·결과 확정됨」과 같은 색·아이콘이다. */
export function ResultListBadge({ kind, onSelected = false }: { kind: 'pending' | 'confirmed' | 'void'; onSelected?: boolean }) {
  if (kind === 'confirmed') return <Pill tone="green" icon={<CheckCircle2 size={12} aria-hidden="true" />} label="확정됨" onSelected={onSelected} />;
  if (kind === 'void') return <Pill tone="red" icon={<Ban size={12} aria-hidden="true" />} label="결과 무효" onSelected={onSelected} />;
  return <Pill tone="amber" icon={<Hourglass size={12} aria-hidden="true" />} label="확정 대기" onSelected={onSelected} />;
}

const PUBLIC_FIXTURE_STATE: Readonly<Record<string, V1GameState>> = {
  scheduled: 'SCHEDULED',
  in_progress: 'LIVE',
  completed: 'ENDED',
  cancelled: 'CANCELLED',
};

/** 공개 일정의 소문자 fixture 상태를 현장 운영 화면의 상태 언어로 맞춘다. */
export function PublicFixtureStateBadge({ status }: { status: string }) {
  const state = PUBLIC_FIXTURE_STATE[status];
  if (state === undefined) {
    return <Pill tone="gray" icon={<Clock size={12} aria-hidden="true" />} label="상태 확인 필요" />;
  }
  return <GameStateBadge state={state} />;
}

// ── 운영 보드 경고 배지 ────────────────────────────────────────────────────
/* 경고 코드 → 한글 라벨의 단일 출처.
 * MISSING_SCORER 는 서버에서 "골에 득점자가 지정되지 않음"(V1GameResultRevision.missingScorer)을
 * 뜻한다 — 예전 라벨 '기록자 없음'은 기록 담당 스태프가 없다는 뜻으로 읽혀서, 운영자가
 * 존재하지도 않는 '기록자' 역할을 배정하려 헤매고 정작 득점자 누락은 방치됐다. */
export const WARNING_LABELS: Record<V1TournamentOperationsWarningCode, string> = {
  NO_FIELD_ASSIGNED: '구장 미배정',
  MISSING_SCORER: '득점자 미기재',
  RESULT_REVIEW_OVERDUE: '검토 기한 초과',
  NO_STAFF_ASSIGNED: '구장 담당자 없음',
  LINEUP_NOT_SUBMITTED: '라인업 미제출',
  START_DELAYED: '시작 지연',
};

const WARNING_META: Record<V1TournamentOperationsWarningCode, { label: string; tone: Tone; icon: ReactNode }> = {
  NO_FIELD_ASSIGNED: { label: WARNING_LABELS.NO_FIELD_ASSIGNED, tone: 'amber', icon: <AlertTriangle size={12} aria-hidden="true" /> },
  MISSING_SCORER: { label: WARNING_LABELS.MISSING_SCORER, tone: 'amber', icon: <AlertTriangle size={12} aria-hidden="true" /> },
  RESULT_REVIEW_OVERDUE: { label: WARNING_LABELS.RESULT_REVIEW_OVERDUE, tone: 'red', icon: <ShieldAlert size={12} aria-hidden="true" /> },
  NO_STAFF_ASSIGNED: { label: WARNING_LABELS.NO_STAFF_ASSIGNED, tone: 'amber', icon: <UserX size={12} aria-hidden="true" /> },
  LINEUP_NOT_SUBMITTED: { label: WARNING_LABELS.LINEUP_NOT_SUBMITTED, tone: 'red', icon: <Clock size={12} aria-hidden="true" /> },
  START_DELAYED: { label: WARNING_LABELS.START_DELAYED, tone: 'amber', icon: <Clock size={12} aria-hidden="true" /> },
};

/** `label`: 코드 기본 라벨 대신 보여 줄 글(예: 얼마나 늦었는지가 든 「시작 18시간 15분 지남」). */
export function WarningBadge({ code, label, onSelected = false }: { code: V1TournamentOperationsWarningCode; label?: string; onSelected?: boolean }) {
  const meta = WARNING_META[code];
  return <Pill tone={meta.tone} icon={meta.icon} label={label ?? meta.label} onSelected={onSelected} />;
}

// ── 스태프 역할 라벨 ───────────────────────────────────────────────────────
export const STAFF_ROLE_LABELS: Record<V1TournamentStaffRole, string> = {
  PLATFORM_OPS: '플랫폼 운영자',
  TOURNAMENT_DIRECTOR: '대회 운영자',
  FIELD_OPERATOR: '구장 담당자',
  SUPPORT_READONLY: '지원(보기만)',
};

export function staffRoleLabel(role: V1TournamentStaffRole): string {
  return STAFF_ROLE_LABELS[role] ?? role;
}
