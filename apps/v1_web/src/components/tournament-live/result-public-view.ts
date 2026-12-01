import { createContext, useContext } from 'react';
import { useV1Tournament } from '@/hooks/use-v1-api';
import { findMyTournamentGroup } from '@/hooks/use-v1-my-staff-assignments';
import { isBracketPublished } from '@/lib/bracket-visibility';
import { extractErrorCode } from '@/lib/error-message';
import type { V1MyTournamentStaffResponse, V1TournamentDetail } from '@/types/api';

/** 공개 대회 상세가 없다고 답할 때의 도메인 코드 — 초안·비공개·취소 대회가 여기에 든다. */
export const TOURNAMENT_NOT_FOUND_CODE = 'TOURNAMENT_NOT_FOUND';

const NOT_PUBLIC_REASON = '대회를 공개하면 참가자 화면에서 볼 수 있어요.';

/**
 * 공개 대회 상세를 물어도 되는지. 내 배정 응답(`tournamentPublic`)이 와야 알 수 있어서 게이트가 정해 내려보낸다.
 * `unknown` 은 응답을 기다리는 중, `closed` 는 공개 상세가 404 인 대회다 — 둘 다 상세를 묻지 않는다.
 */
export type PublicDetailAccess = 'unknown' | 'open' | 'closed';

export const PublicDetailAccessContext = createContext<PublicDetailAccess>('open');

/** 배정 응답에 이 대회가 없으면(플랫폼 운영자 등) 알 수 없으니 묻는다 — 404 는 `expectedErrorCodes` 가 받는다. */
export function publicDetailAccessOf(
  myAssignments: { readonly isPending: boolean; readonly data?: V1MyTournamentStaffResponse },
  tournamentId: string,
): PublicDetailAccess {
  if (myAssignments.isPending) return 'unknown';
  return findMyTournamentGroup(myAssignments.data, tournamentId)?.tournamentPublic === false ? 'closed' : 'open';
}

/**
 * Operations screens read the public detail for labels and public links only. A private tournament answers 404
 * by design and every caller shows a reason instead, so that answer is not sent to the client error log.
 * 공개 상세가 닫혀 있다고 알려진 대회(`notPublic`)는 아예 묻지 않는다.
 */
export function useOperationsTournamentDetail(tournamentId: string, access?: PublicDetailAccess) {
  const inherited = useContext(PublicDetailAccessContext);
  const effective = access ?? inherited;
  const detail = useV1Tournament(tournamentId, { enabled: effective === 'open', expectedErrorCodes: [TOURNAMENT_NOT_FOUND_CODE] });
  const notPublic = effective === 'closed';
  // `refetch()` 는 `enabled: false` 여도 요청을 보낸다 — 묻지 않기로 한 대회는 새로 고침도 막는다.
  const refetch: typeof detail.refetch = effective === 'open' ? detail.refetch : () => Promise.resolve(detail);
  return { ...detail, refetch, isPending: detail.isPending && !notPublic, notPublic };
}

/** 공개 상세를 못 받은 이유의 도메인 코드. 묻지 않은 `notPublic` 대회는 404 와 같은 코드로 본다. */
export function tournamentDetailErrorCode(tournament: {
  readonly isError: boolean;
  readonly error: unknown;
  readonly notPublic?: boolean;
}): string | null {
  if (tournament.notPublic === true) return TOURNAMENT_NOT_FOUND_CODE;
  return tournament.isError ? extractErrorCode(tournament.error) : null;
}

/** 참가자 화면 링크를 내도 되는지. 공개 상세를 읽기 전(`pending`)에는 공개 여부를 모른다. */
export type ParticipantLink =
  | { readonly state: 'pending' }
  | { readonly state: 'open'; readonly isLeague: boolean }
  | { readonly state: 'blocked'; readonly reason: string };

/**
 * 링크가 화면에 있으면 Next 가 그 주소를 미리 받는다. 공개 상세가 오기 전에 링크를 두면 비공개 대회가 참가자 화면의
 * 404 를 맞고, 리그도 대회 주소로 잘못 간다 — 그래서 읽은 결과가 나온 뒤에만 `open` 이다.
 */
export function participantLinkOf(tournament: {
  readonly isSuccess: boolean;
  readonly isError: boolean;
  readonly error: unknown;
  readonly notPublic?: boolean;
  readonly data?: Pick<V1TournamentDetail, 'kind'>;
}): ParticipantLink {
  if (tournament.isSuccess) return { state: 'open', isLeague: tournament.data?.kind === 'regular_league' };
  const reason = participantPageBlockedReason(tournamentDetailErrorCode(tournament));
  return reason === null ? { state: 'pending' } : { state: 'blocked', reason };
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
