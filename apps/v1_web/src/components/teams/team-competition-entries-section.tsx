'use client';

import Link from 'next/link';
import { formatTournamentDateMedium } from '@/lib/date-utils';
import { kstMidnightMs, toKstDateString } from '@/lib/kst-calendar';
import { competitionDetailHref } from '@/lib/fixture-detail-route';
import { registrationRosterPath } from '@/lib/game-roster-routes';
import { rosterStateBadgeLabel } from '@/lib/roster-editability';
import { tournamentRegistrationStatusConfig } from '@/lib/v1-status-labels';
import type { V1TeamCompetitionEntries } from '@/types/api';
import { useParticipationPreview } from './team-detail-profile';
import { TeamGameKindBadge } from './team-game-kind-badge';

export type TeamCompetitionEntryRow = {
  key: string;
  kind: 'TOURNAMENT' | 'LEAGUE';
  title: string;
  href: string;
  statusLabel: string;
  statusColor: string;
  playerCount: number;
  /** 명단을 지금 고칠 수 있는지 한 마디 — "수정 가능" · "10월 8일 (목)까지 수정" · "제출 마감" · "종료" · 멤버는 "팀장에게 요청" */
  rosterNote: string;
  rosterHref: string;
  /** 보는 사람이 팀장·매니저이고 명단도 고칠 수 있을 때만 [참가 선수 관리]. 아니면 [참가 선수 보기]. */
  canEdit: boolean;
  /** "11월 29일 (일) ~ 1월 28일 (목)" — 시작·끝 날짜. */
  dateLabel: string;
  /** 장소. 없으면 빈 문자열. */
  venue: string;
  /** 상태 알약 색 — 매치·비회원 목록과 같은 알약으로 그린다. */
  badgeClass: string;
  /** 끝난 대회·리그 — 줄 배경만 회색으로 깐다. */
  ended: boolean;
};

export type TeamCompetitionEntriesModel = {
  rows: TeamCompetitionEntryRow[];
  viewerCanManageRoster: boolean;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
};

/** 끝난 대회·리그 — 종료·취소 처리됐거나, 기간 마지막 날(끝 날짜가 없으면 시작일)이 오늘(KST) 이전이다. */
function isEntryEnded(entry: V1TeamCompetitionEntries['items'][number], now: number): boolean {
  if (entry.status === 'completed' || entry.status === 'cancelled') return true;
  const last = entry.scheduledEndAt ?? entry.scheduledAt;
  return last !== null && new Date(last).getTime() < kstMidnightMs(toKstDateString(new Date(now)));
}

/** `GET /teams/:teamId/competition-entries` 응답 → 팀 상세 줄. */
export function toCompetitionEntryRows(
  entries: V1TeamCompetitionEntries,
  now: number = Date.now(),
): TeamCompetitionEntryRow[] {
  const rows: TeamCompetitionEntryRow[] = entries.items.map((entry) => {
    const ended = isEntryEnded(entry, now);
    const isLeague = entry.competitionKind === 'regular_league';
    const status = tournamentRegistrationStatusConfig(entry.registrationStatus, null);
    const deadline = entry.rosterDeadlineAt;
    // 끝난 대회·리그도 서버가 맨 아래에 담아 준다(2026-12-19) — `ended` 로 회색 줄·"종료" 표시를 가른다.
    const rosterNote =
      rosterStateBadgeLabel(entry.rosterBlockedBy, entries.viewerCanManageRoster) ??
      (deadline !== null && new Date(deadline).getTime() > now
        ? `${formatTournamentDateMedium(deadline)}까지 수정`
        : '수정 가능');
    return {
      key: entry.registrationId,
      kind: isLeague ? 'LEAGUE' : 'TOURNAMENT',
      title: entry.title,
      href: competitionDetailHref({ isRegularLeague: isLeague, competitionId: entry.competitionId }),
      statusLabel: status.label,
      statusColor: status.textColor,
      badgeClass: status.badgeClass,
      dateLabel: [formatTournamentDateMedium(entry.scheduledAt), formatTournamentDateMedium(entry.scheduledEndAt)]
        .filter((part, index, all): part is string => Boolean(part) && all.indexOf(part) === index)
        .join(' ~ '),
      venue: entry.venue ?? '',
      playerCount: entry.playerCount,
      rosterNote,
      rosterHref: registrationRosterPath(entry.competitionId, entry.registrationId),
      canEdit: entries.viewerCanManageRoster && entry.rosterEditable,
      ended,
    };
  });
  return rows;
}

/**
 * 팀 상세 "참가 중인 경기"의 리그·대회 탭(팀원 전용, Task 180 R-1 B) — 신청 줄 목록. 줄을 누르면
 * 대회·리그 상세, 오른쪽 버튼은 참가 명단 화면으로 바로 간다. 빈 목록·조회 실패는 탭이 따로 보인다.
 */
export function TeamCompetitionEntryList({ rows }: { rows: TeamCompetitionEntryRow[] }) {
  // 팀 상세 참가 중인 경기 탭과 같은 규칙 — 앞 5개만 보이고 나머지는 [자세히 보기]로 펼친다.
  const { listId, shown, toggle } = useParticipationPreview(rows);
  return (
    <>
      <div className="tm-card" style={{ padding: '4px 16px', overflow: 'hidden' }}>
        <ul id={listId} style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {shown.map((row, index) => (
            <li
              key={row.key}
              className={row.ended ? 'tm-on-tint' : undefined}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                // 끝난 줄은 카드 안쪽 여백(16px)까지 회색이 닿게 늘린다.
                ...(row.ended ? { background: 'var(--grey150)', margin: '0 -16px', padding: '10px 16px' } : { padding: '10px 0' }),
                borderBottom: index === shown.length - 1 ? undefined : '1px solid var(--border)',
              }}
            >
              <Link
                href={row.href}
                style={{ minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: 4, minHeight: 44, justifyContent: 'center', color: 'inherit', textDecoration: 'none' }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <TeamGameKindBadge kind={row.kind} />
                  <span className="tm-text-label" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {row.title}
                  </span>
                </span>
                <span className="tm-text-caption">
                  <span style={{ color: row.statusColor, fontWeight: 700 }}>{row.statusLabel}</span>
                  {` · 선수 ${row.playerCount}명 · ${row.rosterNote}`}
                </span>
              </Link>
              <Link
                href={row.rosterHref}
                className={`tm-btn tm-btn-sm ${row.canEdit ? 'tm-btn-outline' : 'tm-btn-neutral'}`}
                style={{ minHeight: 44, flex: '0 0 auto' }}
                aria-label={`${row.title} 참가 선수 ${row.canEdit ? '관리' : '보기'}`}
              >
                {row.canEdit ? '참가 선수 관리' : '참가 선수 보기'}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      {toggle}
    </>
  );
}
