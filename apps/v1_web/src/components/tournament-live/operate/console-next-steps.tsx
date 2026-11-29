'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { canManageTournamentResults, useTournamentOpsRole } from '@/components/tournament-ops/role-context';
import { extractErrorCode } from '@/lib/error-message';
import { findNextFixture } from '@/lib/next-fixture';
import { resolveTournamentLiveBase, resultsHref } from '@/lib/tournament-live-routes';
import { participantPageBlockedReason, useOperationsTournamentDetail } from '../result-public-view';

/**
 * 결과를 확정한 뒤 콘솔에서 이어 갈 곳 — 순위표, 이 경기의 결과 고치기, 다음 경기. 확정 뒤 "갈 곳이 없던" 막다른
 * 화면을 없애는 자리라, 결과 확정 카드가 확정 상태일 때만 그 옆에 붙는다.
 *
 * 대회/리그 종류와 대진 목록은 셸이 이미 받아 둔 공개 대회 상세를 재사용한다. 비공개 대회는 그 상세가 404 라
 * 공개 화면 링크 대신 이유를 보인다.
 */
export function ConsoleNextSteps({ tournamentId, fixtureId }: { tournamentId: string; fixtureId: string }) {
  const pathname = usePathname();
  const tournament = useOperationsTournamentDetail(tournamentId);
  const notPublicReason = participantPageBlockedReason(tournament.isError ? extractErrorCode(tournament.error) : null);
  const isLeague = tournament.data?.kind === 'regular_league';
  const standingsHref = isLeague
    ? `/tournaments/${encodeURIComponent(tournamentId)}`
    : `/tournaments/${encodeURIComponent(tournamentId)}/results`;
  const next = tournament.data ? findNextFixture(tournament.data, fixtureId) : null;
  const base = resolveTournamentLiveBase(pathname, tournamentId);
  const canCorrect = canManageTournamentResults(useTournamentOpsRole());

  return (
    <>
      {notPublicReason === null ? (
        <Link href={standingsHref} className="tm-btn tm-btn-sm tm-btn-outline whitespace-nowrap">
          {isLeague ? '순위표 보기' : '대회 결과 보기'}
        </Link>
      ) : (
        <p className="text-[length:var(--font-size-label)] text-[var(--text-body)]">{notPublicReason}</p>
      )}
      {canCorrect ? (
        <Link
          href={resultsHref(base, fixtureId)}
          className="tm-btn tm-btn-sm tm-btn-outline whitespace-nowrap"
        >
          결과 고치기
        </Link>
      ) : null}
      {next ? (
        <Link
          href={`${base}/fixtures/${encodeURIComponent(next.fixtureId)}/operate`}
          className="tm-btn tm-btn-sm tm-btn-neutral max-w-full min-w-0"
        >
          <span className="truncate">다음 경기 · {next.label}</span>
        </Link>
      ) : null}
    </>
  );
}
