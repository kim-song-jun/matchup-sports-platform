'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { useV1TournamentStaffAssignments } from '@/hooks/use-v1-api';
import {
  classifyTournamentStaffAccessError,
  tournamentOpsAccessDeniedLabel,
  TOURNAMENT_OPS_TRANSIENT_ERROR_LABEL,
} from '@/lib/tournament-ops-access';

/**
 * T6-5(D-16) — "보여주되 비활성 + 이유". `/tournament-ops` 셸 진입 가능 여부는
 * `GET .../staff`(TournamentStaffAccessService.assertAccess, action='read')가
 * 판정하는 것과 정확히 같은 신호를 그대로 재사용한다 — 클릭했을 때 실제로 막힐
 * 바로 그 엔드포인트를 미리 조회해 버튼 상태를 맞춘다(별도 프론트 권한 모델을
 * 새로 만들지 않는다).
 */
export function useTournamentOpsAccess({ tournamentId, staffSurface = false, basePath }: { tournamentId: string; staffSurface?: boolean; basePath?: string }): { base: string; reasonLabel: string | undefined } {
  const staffAssignments = useV1TournamentStaffAssignments(tournamentId);

  let reasonLabel: string | undefined;
  if (staffAssignments.isPending) {
    reasonLabel = '확인 중…';
  } else if (staffAssignments.isError) {
    // 403(권한 거부)일 때만 사유 문구를 보여준다 — 5xx/네트워크 오류까지 같은 문구로 뭉개면
    // 운영자가 "스태프 배정이 필요하다"고 오판해 실제로는 필요 없는 조치를 하게 된다.
    const denial = classifyTournamentStaffAccessError(staffAssignments.error);
    reasonLabel = denial.isAuthDenied
      ? tournamentOpsAccessDeniedLabel(denial.reasonCode)
      : TOURNAMENT_OPS_TRANSIENT_ERROR_LABEL;
  }

  const base = basePath ?? (staffSurface ? `/tournament-ops/tournaments/${encodeURIComponent(tournamentId)}` : `/admin/live/${encodeURIComponent(tournamentId)}`);
  return { base, reasonLabel };
}

export function TournamentOpsQuickLinks({ tournamentId, staffSurface = false, basePath }: { tournamentId: string; staffSurface?: boolean; basePath?: string }) {
  const { base, reasonLabel } = useTournamentOpsAccess({ tournamentId, staffSurface, basePath });
  const links = [
    { href: `${base}/staff`, label: '스태프 배정 콘솔' },
    { href: `${base}/operations`, label: '운영 보드' },
  ];

  return (
    <div className="flex flex-wrap gap-2 mb-4">
      {links.map((link) =>
        reasonLabel ? (
          <button
            key={link.href}
            type="button"
            disabled
            aria-disabled="true"
            className="inline-flex flex-col items-start min-h-[44px] px-3 py-1 rounded-lg text-[length:var(--font-size-caption)] font-medium whitespace-nowrap text-[var(--text-muted)] bg-[var(--surface-soft)] cursor-not-allowed text-left"
          >
            <span>{link.label}</span>
            <span className="text-[length:var(--font-size-micro)] font-normal text-[var(--text-muted)]">{reasonLabel}</span>
          </button>
        ) : (
          <Link
            key={link.href}
            href={link.href}
            className="inline-flex items-center gap-1 min-h-[44px] px-3 rounded-lg text-[length:var(--font-size-caption)] font-medium whitespace-nowrap text-[var(--blue700)] bg-[var(--blue50)] hover:bg-[var(--tint-blue)] transition-colors focus-visible:outline-2 focus-visible:outline-blue-500 focus-visible:outline-offset-2"
          >
            {link.label}
            <ChevronRight size={12} aria-hidden="true" />
          </Link>
        ),
      )}
    </div>
  );
}
