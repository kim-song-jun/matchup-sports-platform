import {
  CheckCircle2,
  CircleDot,
  Clock,
  XCircle,
  Archive,
  Ban,
  AlertCircle,
  UserX,
  FileText,
  Loader2,
  PauseCircle,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { PreResultMatchPhase } from '@/lib/competition-status';
import type { V1InquiryStatus } from '@/types/api';
import { leagueLifecycleLabel, leagueStateLabel, matchPhaseLabel, type LeagueStateKey } from '@/lib/v1-status-labels';

// ── Tone → classes ────────────────────────────────────────────────────────
type Tone = 'blue' | 'green' | 'amber' | 'red' | 'gray';

const TONE_DOT: Record<Tone, string> = {
  blue: 'bg-[var(--blue500)]',
  green: 'bg-[var(--green500)]',
  amber: 'bg-[var(--orange500)]',
  red: 'bg-[var(--red500)]',
  gray: 'bg-[var(--grey400)]',
};

const TONE_TEXT: Record<Tone, string> = {
  blue: 'text-[var(--text-strong)]',
  green: 'text-[var(--text-strong)]',
  amber: 'text-[var(--orange700)]',
  red: 'text-[var(--red700)]',
  gray: 'text-[var(--text-muted)]',
};

// ── Status meta map ───────────────────────────────────────────────────────
export interface StatusMeta {
  label: string;
  tone: Tone;
  icon: ReactNode;
}

/**
 * Single source of truth for all v1 status enums.
 * Covers: account, match, team, teamMatch status values.
 * Icon + label ensures info is NEVER conveyed by colour alone (WCAG 1.4.1).
 */
export const STATUS_META: Record<string, StatusMeta> = {
  // ── Account ──────────────────────────────────────────────────────────
  active: {
    label: '활성',
    tone: 'blue',
    icon: <CircleDot size={12} aria-hidden="true" />,
  },
  suspended: {
    label: '정지',
    tone: 'amber',
    icon: <AlertCircle size={12} aria-hidden="true" />,
  },
  // 광고 캠페인의 중단(게시했다가 내린 상태). 감사 로그의 상태 변경 칸이 이 키로 그린다.
  stopped: {
    label: '중단',
    tone: 'amber',
    icon: <AlertCircle size={12} aria-hidden="true" />,
  },
  blocked: {
    label: '차단',
    tone: 'red',
    icon: <Ban size={12} aria-hidden="true" />,
  },
  revoked: {
    label: '회수됨',
    tone: 'gray',
    icon: <Ban size={12} aria-hidden="true" />,
  },
  withdrawal_pending: {
    label: '탈퇴 대기',
    tone: 'amber',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  deleted: {
    label: '삭제됨',
    tone: 'red',
    icon: <UserX size={12} aria-hidden="true" />,
  },

  // ── Match ────────────────────────────────────────────────────────────
  recruiting: {
    label: '모집 중',
    tone: 'blue',
    icon: <CircleDot size={12} aria-hidden="true" />,
  },
  closed: {
    label: '마감',
    tone: 'amber',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  cancelled: {
    label: '취소됨',
    tone: 'red',
    icon: <XCircle size={12} aria-hidden="true" />,
  },
  completed: {
    label: '완료',
    tone: 'gray',
    icon: <CheckCircle2 size={12} aria-hidden="true" />,
  },
  archived: {
    label: '보관',
    tone: 'gray',
    icon: <Archive size={12} aria-hidden="true" />,
  },

  // ── Team ─────────────────────────────────────────────────────────────
  // active already defined above
  // suspended already defined above
  // archived already defined above

  // ── Team match ───────────────────────────────────────────────────────
  matched: {
    label: '매칭됨',
    tone: 'green',
    icon: <CheckCircle2 size={12} aria-hidden="true" />,
  },
  // recruiting already defined above
  // cancelled already defined above
  // completed already defined above
  // archived already defined above

  // ── Tournament ───────────────────────────────────────────────────────
  // closed already defined above (amber/Clock — reused)
  // cancelled already defined above (red/XCircle — reused)
  // completed already defined above (gray/CheckCircle2 — reused; green variant not used to avoid match-domain conflict)
  open: {
    label: '접수 중',
    tone: 'blue',
    icon: <CircleDot size={12} aria-hidden="true" />,
  },
  in_progress: {
    label: '진행 중',
    tone: 'green',
    icon: <Loader2 size={12} aria-hidden="true" />,
  },
  draft: {
    label: '초안',
    tone: 'gray',
    icon: <FileText size={12} aria-hidden="true" />,
  },
  published: {
    label: '발행',
    tone: 'green',
    icon: <CheckCircle2 size={12} aria-hidden="true" />,
  },

  // ── Registration ─────────────────────────────────────────────────────
  // cancelled already defined above (red/XCircle — reused)
  submitted: {
    label: '운영진 확인',
    tone: 'blue',
    icon: <FileText size={12} aria-hidden="true" />,
  },
  awaiting_payment: {
    label: '입금 대기',
    tone: 'amber',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  payment_checking: {
    label: '명단 확인 중',
    tone: 'amber',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  paid: {
    label: '결제 완료',
    tone: 'blue',
    icon: <CircleDot size={12} aria-hidden="true" />,
  },
  confirmed: {
    label: '참가 확정',
    tone: 'green',
    icon: <CheckCircle2 size={12} aria-hidden="true" />,
  },
  waitlisted: {
    label: '대기',
    tone: 'gray',
    icon: <Archive size={12} aria-hidden="true" />,
  },
  cancel_requested: {
    label: '취소 요청',
    tone: 'amber',
    icon: <AlertCircle size={12} aria-hidden="true" />,
  },

  // ── 리그 대진의 결과 진행 단계 ────────────────────────────────────────
  // 팀매치 status(matched/cancelled)와는 **다른 축**이라 어드민 표에서 별도 열로 쓴다.
  // 키에 result_ 접두를 붙인 이유: 'draft'·'submitted' 는 이미 다른 도메인(대회 공고·
  // 신청서)이 쓰고 있어서, 같은 단어를 재사용하면 라벨이 조용히 서로 바뀐다.
  result_not_entered: {
    label: '결과 미입력',
    tone: 'amber',
    icon: <AlertCircle size={12} aria-hidden="true" />,
  },
  result_draft: {
    label: '작성 중',
    tone: 'gray',
    icon: <FileText size={12} aria-hidden="true" />,
  },
  result_awaiting_approval: {
    label: '승인 대기',
    tone: 'amber',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  result_change_requested: {
    label: '정정 요청',
    tone: 'red',
    icon: <AlertCircle size={12} aria-hidden="true" />,
  },
  result_official: {
    label: '확정',
    tone: 'green',
    icon: <CheckCircle2 size={12} aria-hidden="true" />,
  },
  result_voided: {
    label: '무효',
    tone: 'gray',
    icon: <XCircle size={12} aria-hidden="true" />,
  },

  // ── 리그 대진의 경기 단계(결과 전) — 말은 matchPhaseLabel, 톤·아이콘은 공개 화면 경기 칩과 같은 뜻 ──
  match_scheduled: {
    label: matchPhaseLabel('scheduled'),
    tone: 'gray',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  match_live: {
    label: matchPhaseLabel('live'),
    tone: 'blue',
    icon: <CircleDot size={12} aria-hidden="true" />,
  },
  match_paused: {
    label: matchPhaseLabel('paused'),
    tone: 'amber',
    icon: <PauseCircle size={12} aria-hidden="true" />,
  },
  league_on_hold: {
    label: leagueStateLabel('on_hold'),
    tone: 'amber',
    icon: <PauseCircle size={12} aria-hidden="true" />,
  },

  // ── 문의 — `closed` 는 모집 마감(주황)과 키가 겹쳐 문의 전용 키를 쓴다. 답할 문의만 눈에 띄게 한다 ──
  inquiry_received: {
    label: '접수',
    tone: 'amber',
    icon: <AlertCircle size={12} aria-hidden="true" />,
  },
  inquiry_closed: {
    label: '종결',
    tone: 'gray',
    icon: <CheckCircle2 size={12} aria-hidden="true" />,
  },

  // ── 대관 예약 — 기존 키(awaiting_payment, confirmed, cancelled, published, draft)는 그대로 재사용하고 없는 키만 추가한다 ──
  requested: {
    label: '구장 확인 중',
    tone: 'amber',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  waiting: {
    label: '기다림',
    tone: 'gray',
    icon: <Clock size={12} aria-hidden="true" />,
  },
  rejected: {
    label: '거절',
    tone: 'red',
    icon: <XCircle size={12} aria-hidden="true" />,
  },
  expired: {
    label: '기한 지남',
    tone: 'gray',
    icon: <Clock size={12} aria-hidden="true" />,
  },

};

// ── Component ─────────────────────────────────────────────────────────────
interface AdminStatusPillProps {
  status: string;
  /** Override the derived label */
  label?: string;
  /** 폰 폭(768px 미만)에서만 아이콘을 감춘다. 좁은 머리 한 줄에서 글자 칸을 넓힌다 — 글자는 그대로다. */
  hideIconOnPhone?: boolean;
}

export function AdminStatusPill({ status, label, hideIconOnPhone = false }: AdminStatusPillProps) {
  const meta = STATUS_META[status];
  const displayLabel = label ?? meta?.label ?? status;
  const tone: Tone = meta?.tone ?? 'gray';

  return (
    <span
      className={[
        'inline-flex items-center gap-1.5 text-[length:var(--font-size-caption)] font-semibold whitespace-nowrap',
        TONE_TEXT[tone],
      ].join(' ')}
    >
      <span
        aria-hidden="true"
        className={[
          'h-1.5 w-1.5 shrink-0 rounded-full',
          hideIconOnPhone ? 'hidden md:inline-block' : 'inline-block',
          TONE_DOT[tone],
        ].join(' ')}
      />
      {displayLabel}
    </span>
  );
}

/** 문의 상태 알약. 답해야 할 '접수'만 주황, 끝난 '종결'은 회색이다. */
export function AdminInquiryStatusPill({ status, label }: { status: V1InquiryStatus; label: string }) {
  const pillKey = status === 'received' || status === 'closed' ? `inquiry_${status}` : status;
  return <AdminStatusPill status={pillKey} label={label} />;
}

/**
 * 리그 상태 알약. 모양은 같은 사실의 대회 상태 알약을 빌린다 — 대회·리그가 한 표에 섞이는 현장 운영
 * 목록에서 "진행 중" 리그가 계정 상태 말("활성")로 읽혔다(G6-V1).
 *
 * 저장 상태(`status`)를 주면 대회처럼 초안·접수 중·마감을 나눠 그린다(2026-10-27). 없으면 묶은
 * 상태(`state`)로 그려 시작 전 단계는 '시작 전' 하나다.
 */
const LEAGUE_STATE_PILL_KEY: Record<LeagueStateKey, string> = {
  draft: 'closed',
  active: 'in_progress',
  completed: 'completed',
  on_hold: 'league_on_hold',
};

/** `AdminLeagueStatePill` 이 알약에 쓰는 글자 — 알약 옆에서 같은 상태를 읽어 줘야 하는 곳이 쓴다. */
export function leagueStatePillLabel(state: LeagueStateKey, status?: string): string {
  return status !== undefined ? leagueLifecycleLabel(status) : leagueStateLabel(state);
}

export function AdminLeagueStatePill({ state, status }: { state: LeagueStateKey; status?: string }) {
  if (status !== undefined) {
    const pillKey = status === 'on_hold' ? 'league_on_hold' : status === 'cancelled' ? 'completed' : status;
    return <AdminStatusPill status={pillKey} label={leagueStatePillLabel(state, status)} />;
  }
  return <AdminStatusPill
    status={LEAGUE_STATE_PILL_KEY[state]}
    label={leagueStatePillLabel(state)}
  />;
}

const MATCH_PHASE_PILL_KEY: Record<PreResultMatchPhase, string> = {
  scheduled: 'match_scheduled',
  live: 'match_live',
  paused: 'match_paused',
  cancelled: 'cancelled',
};

/** 리그 대진의 결과 전 경기 단계 알약 — 단계는 `leagueFixtureResultCell` 이 정한다. */
export function AdminMatchPhasePill({ phase }: { phase: PreResultMatchPhase }) {
  return <AdminStatusPill status={MATCH_PHASE_PILL_KEY[phase]} label={matchPhaseLabel(phase)} />;
}
