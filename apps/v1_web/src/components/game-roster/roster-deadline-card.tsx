'use client';

import { Card } from '@/components/v1-ui/primitives';
import { formatTournamentDateRangeLong, formatTournamentDateTimeLong } from '@/lib/date-utils';
import {
  ROSTER_BLOCK_BADGE_LABEL,
  ROSTER_VIEW_ONLY_BADGE_LABEL,
  rosterEditBlockReason,
  tournamentRosterClosedMessage,
} from '@/lib/roster-editability';
import { getLeagueStatusConfig, getTournamentStatusConfig } from '@/lib/v1-tournament-status';
import type { V1TournamentStatus } from '@/types/api';

type RegistrationDeadlineState = 'upcoming' | 'closed' | 'unscheduled';

export function getRegistrationDeadlineState(
  deadlineAt: string | null | undefined,
  nowMs = Date.now(),
): RegistrationDeadlineState {
  if (!deadlineAt) return 'unscheduled';
  const deadlineMs = new Date(deadlineAt).getTime();
  if (Number.isNaN(deadlineMs)) return 'unscheduled';
  return deadlineMs <= nowMs ? 'closed' : 'upcoming';
}

const ROSTER_CANCELLED_MESSAGE = '취소 요청 또는 취소 완료된 신청은 선수 명단을 수정할 수 없어요.';

export function TournamentRosterDeadlineCard({
  deadlineAt,
  isTournamentRosterClosed = false,
  tournamentStatus,
  isRosterLocked,
  isRosterEditBlockedByStatus,
  isRosterDeadlineBlocked,
  canManageRoster = true,
  permissionResolved = true,
  season,
  nowMs,
}: {
  deadlineAt: string | null;
  /**
   * 정규 리그일 때만 넘긴다. 리그에는 신청 마감이 없어 `deadlineAt` 이 항상 null 이므로
   * 그 자리에 시즌 기간과 리그 상태를 보여 준다(대회는 생략 → 기존 신청 마감 표시).
   */
  season?: { startAt: string | null; endAt: string | null; status: V1TournamentStatus } | null;
  /** 대회 상태 때문에 누구도 명단을 못 고치는 상태 — 잠금·마감보다 우선한다(서버 assertRosterMutable과 동일 순서). */
  isTournamentRosterClosed?: boolean;
  /** 막힌 이유 문구를 고르는 데 쓴다(종료·취소 ≠ 아직 공개 전). */
  tournamentStatus?: V1TournamentStatus | null;
  isRosterLocked: boolean;
  isRosterEditBlockedByStatus: boolean;
  isRosterDeadlineBlocked: boolean;
  /** 팀 멤버는 명단을 읽을 수 있지만, owner/manager만 수정할 수 있다(M-T 감사). */
  canManageRoster?: boolean;
  /**
   * 뷰어의 팀 role을 확인했는지 — 로딩 중이거나(false) 조회가 실패했을 때(false)는
   * '팀장에게 요청'을 단정적으로 보여주지 않는다. **카드 전체가 아니라 아래 '선수 명단'
   * 행만 가린다** — 위 '대회 신청 마감' 정보는 팀 권한과 무관하므로 항상 보인다
   * (Copilot 리뷰: 실패 시에도 카드가 통째로 '멤버라 요청하세요'로 렌더돼, 바로 아래
   * 재시도 배너와 서로 다른 말을 하는 모순이 있었다).
   */
  permissionResolved?: boolean;
  nowMs?: number;
}) {
  const deadlineState = getRegistrationDeadlineState(deadlineAt, nowMs);
  // 종료·취소는 마감 경과와 무관하게 상태가 우선이다(하단 안내도 같은 축). 그 외 non-open 상태는
  // 마감 전일 때만 상태를 보여 준다 — 마감 후엔 "신청 마감" 이 여전히 사실이다.
  // 상태를 아직 모르면(로딩 중) 마감일만 본다.
  const isTerminalStatus = tournamentStatus === 'completed' || tournamentStatus === 'cancelled';
  const statusOverride = season
    ? season.status
    : tournamentStatus && (isTerminalStatus || (deadlineState === 'upcoming' && tournamentStatus !== 'open'))
      ? tournamentStatus
      : null;
  const statusBadge = statusOverride ? (season ? getLeagueStatusConfig(statusOverride) : getTournamentStatusConfig(statusOverride)) : null;
  const deadlineBadge = statusBadge
    ? { label: statusBadge.label, className: statusBadge.badgeClass }
    : deadlineState === 'upcoming'
      ? { label: '신청 접수 중', className: 'tm-badge-green' }
      : deadlineState === 'closed'
        ? { label: '신청 마감', className: 'tm-badge-grey' }
        : { label: '일정 미정', className: 'tm-badge-grey' };
  const headerLabel = season ? '리그 기간' : '대회 신청 마감';
  const headerValue = season
    ? formatTournamentDateRangeLong(season.startAt, season.endAt)
    : formatTournamentDateTimeLong(deadlineAt);
  const blockReason = rosterEditBlockReason({
    isTournamentRosterClosed,
    isRosterLocked,
    isRosterEditBlockedByStatus,
    isRosterDeadlineBlocked,
  });
  const canEditRoster = canManageRoster && blockReason === null;
  const rosterEditBadge = !canManageRoster
    ? ROSTER_VIEW_ONLY_BADGE_LABEL
    : blockReason === null
      ? '수정 가능'
      : ROSTER_BLOCK_BADGE_LABEL[blockReason];
  const rosterEditMessage = !canManageRoster
    ? '선수 명단은 확인할 수 있어요. 추가·수정·삭제는 팀장 또는 매니저에게 요청해 주세요.'
    : blockReason === 'closed'
      ? tournamentRosterClosedMessage(tournamentStatus, season ? 'regular_league' : null, season?.endAt, nowMs)
      : blockReason === 'locked'
        ? '선수 명단이 운영진에 의해 마감됐어요.'
        : blockReason === 'cancelled'
          ? ROSTER_CANCELLED_MESSAGE
          : blockReason === 'deadline'
            ? '선수 명단 제출 기간이 종료됐어요.'
            : season
              ? '운영진이 명단을 잠그기 전까지 수정할 수 있어요.'
              : '대회 신청 마감과 별개로, 운영진이 명단을 잠그기 전까지 수정할 수 있어요.';

  return (
    <Card pad={16} style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div className={'tm-text-micro'} style={{ color: 'var(--text-caption)', fontWeight: 600 }}>
            {headerLabel}
          </div>
          <div className={'tm-text-label'} style={{ color: 'var(--text-strong)', fontWeight: 700, marginTop: 4 }}>
            {headerValue}
          </div>
        </div>
        <span className={`tm-badge ${deadlineBadge.className}`} style={{ flexShrink: 0 }}>
          {deadlineBadge.label}
        </span>
      </div>

      {permissionResolved ? (
        <div style={{ borderTop: '1px solid var(--border)', marginTop: 16, paddingTop: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span className={'tm-text-caption'} style={{ color: 'var(--text-muted)', fontWeight: 600 }}>
              선수 명단
            </span>
            <span className={`tm-badge ${canEditRoster ? 'tm-badge-green' : 'tm-badge-grey'}`}>
              {rosterEditBadge}
            </span>
          </div>
          <div className={'tm-text-micro'} style={{ color: 'var(--text-caption)', lineHeight: 1.5, marginTop: 8 }}>
            {rosterEditMessage}
          </div>
        </div>
      ) : null}
    </Card>
  );
}
