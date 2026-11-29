import { useV1Tournament } from '@/hooks/use-v1-api';
import { isBracketPublished } from '@/lib/bracket-visibility';
import type { V1TournamentDetail } from '@/types/api';

/** 공개 대회 상세가 없다고 답할 때의 도메인 코드 — 초안·비공개·취소 대회가 여기에 든다. */
export const TOURNAMENT_NOT_FOUND_CODE = 'TOURNAMENT_NOT_FOUND';

const NOT_PUBLIC_REASON = '대회를 공개하면 참가자 화면에서 볼 수 있어요.';

/**
 * Operations screens read the public detail for labels and public links only. A private tournament answers 404
 * by design and every caller shows a reason instead, so that answer is not sent to the client error log.
 */
export function useOperationsTournamentDetail(tournamentId: string) {
  return useV1Tournament(tournamentId, { expectedErrorCodes: [TOURNAMENT_NOT_FOUND_CODE] });
}

/** 참가자 화면(`/tournaments/<id>`)이 404 가 되는 경우(비공개·초안·취소 대회)의 이유. 링크를 내도 되면 `null`. */
export function participantPageBlockedReason(errorCode: string | null): string | null {
  return errorCode === TOURNAMENT_NOT_FOUND_CODE ? NOT_PUBLIC_REASON : null;
}

/**
 * 결과 상세의 「공개 화면에서 보기」가 404 가 되는 경우의 이유. 링크를 내도 되면 `null`.
 * 대회 상세를 못 읽었거나(종류를 모름) 아직 읽는 중이면 아무것도 단정하지 않는다.
 * 정규 리그는 대진 공개 게이트가 없다.
 */
export function publicResultViewBlockedReason(
  tournament: Pick<V1TournamentDetail, 'kind' | 'bracketPublishedAt' | 'bracketPublishScheduledAt'> | undefined,
  errorCode: string | null,
): string | null {
  const notPublic = participantPageBlockedReason(errorCode);
  if (notPublic !== null) return notPublic;
  if (tournament === undefined || tournament.kind === undefined || tournament.kind === 'regular_league') return null;
  return isBracketPublished(tournament.bracketPublishedAt, tournament.bracketPublishScheduledAt)
    ? null
    : '대진을 공개하면 참가자 화면에서 볼 수 있어요.';
}
