import { extractErrorCode, extractOperatorErrorMessage, isGloballyHandledError } from '@/lib/error-message';
import type { GameActorRole, GameResultRevisionState } from '@/hooks/use-tournament-result-review';

/**
 * Domain error codes named in the frozen REST contract
 * (`docs/api/global-contract.md`, `docs/api/domains/tournament-operations.md`)
 * that this screen's actions can receive, mapped to 해요체 안내.
 * Unknown codes fall back to the server's own 4xx sentence (any language, operator screen) via
 * `extractOperatorErrorMessage`; a 5xx/INTERNAL_ERROR default is replaced by the screen's fallback.
 */
export const KNOWN_ERROR_MESSAGES: Record<string, string> = {
  RESULT_CARD_TIMELINE_INVALID: '카드 기록의 선수·전후반과 중복 여부를 확인해 주세요.',
  DIRECTOR_OFFICIALIZE_DISABLED: '이 기능은 아직 활성화되지 않았어요. 플랫폼 운영팀에 문의해 주세요.',
  STAFF_SCOPE_DENIED: '이 대회의 담당자 권한이 없어졌거나 만료됐어요. 새로고침 후 다시 시도해 주세요.',
  PROJECTION_PREVIEW_MISMATCH: '결과 내용이 방금 바뀌었어요. 최신 내용을 다시 확인한 뒤 시도해 주세요.',
  REVISION_MUST_BE_SUPERSEDED: '이 결과는 이미 다른 처리로 대체됐어요. 화면을 새로고침해 주세요.',
  NEXT_FIXTURE_CONFLICT: '다음 라운드 경기가 이미 진행돼서 무효화할 수 없어요.',
  // contract 이후 base 는 `SUBMITTED` 뿐이다 — 반려·보완 요청 상태가 사라졌으므로
  // 그 어휘로 안내하면 있지도 않은 상태를 찾게 만든다.
  RESULT_RESUBMISSION_NOT_ALLOWED: '확인 대기 중인 결과만 다시 보낼 수 있어요.',
  // contract 가 새로 만든 409 다(`officializeResultRevision` STANDARD 흐름의 공식 탈취 가드).
  // 매핑이 없으면 서버 원문(영문)이 그대로 화면에 뜬다.
  RESULT_ALREADY_OFFICIAL:
    '이미 공식 결과가 있는 경기예요. 결과를 바꾸려면 「결과 고치기」로 해주세요.',
  RESULT_REVISION_NOT_FOUND: '결과 정보를 찾을 수 없어요. 화면을 새로고침해 주세요.',
  COMMAND_CONCURRENCY_CONFLICT: '다른 처리와 동시에 진행돼 반영하지 못했어요. 화면을 새로고침해 주세요.',
  VERSION_CONFLICT: '경기 정보가 그 사이 바뀌었어요. 화면을 새로고침해 주세요.',
  PARTICIPANT_INVALID: '선수 정보가 올바르지 않아요. 각 선수는 한 번씩만, 소속 진영에 맞게 입력해 주세요.',
  // 서버가 같은 코드로 영문 문구를 5종 돌려준다(점수·선수 합계·귀속 팀·id 중복 등).
  RESULT_GOAL_TIMELINE_INVALID:
    '득점 기록이 점수나 선수별 득점과 맞지 않아요. 점수, 득점 기록, 선수별 득점 수를 다시 확인해 주세요.',
  MVP_INVALID: 'MVP는 입력한 선수 중 한 명이어야 해요.',
  SCORER_REQUIRED: '득점자를 입력해야 확정할 수 있어요.',
  COMMAND_IDEMPOTENCY_KEY_MISMATCH: '요청을 다시 시도하지 못했어요. 화면을 새로고침한 뒤 다시 시도해 주세요.',
  IDEMPOTENCY_PAYLOAD_CONFLICT: '요청 내용이 바뀌어 다시 시도하지 못했어요. 화면을 새로고침해 주세요.',
  // TOURNAMENT_PENALTY_REQUIRED·NOT_ALLOWED·INVALID 는 서버가 원인별 한국어 문구를 보내므로 매핑하지 않는다.
  // INVALID 중 필드 이름이 든 변종은 폼이 보내기 전에 막는 값이라 화면에 닿지 않는다.
  // 아래 두 코드는 서버 문구에 API 호출자용 필드 이름이 들어 있고 폼의 사전 검증을 지나서도 올 수 있어 화면용 안내를 둔다.
  TOURNAMENT_PENALTY_KICK_COUNTS_REQUIRED:
    '승부차기 결과를 변경하려면 양 팀의 실제 시도 횟수를 입력해 주세요.',
  TOURNAMENT_PENALTY_UNDECIDED:
    '입력한 성공·시도 횟수로는 승부차기 승자가 확정되지 않아요. 시도 횟수와 먼저 찬 팀을 확인해 주세요.',
};

/** Extracts a domain error code and maps it to a 해요체 안내 문구, falling
 * back to `extractOperatorErrorMessage`'s own fallback chain for anything unmapped. */
export function describeResultReviewError(err: unknown): string {
  const code = extractErrorCode(err);
  if (code && KNOWN_ERROR_MESSAGES[code]) return KNOWN_ERROR_MESSAGES[code];
  return extractOperatorErrorMessage(err, '요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
}

/** 활동 정보·휴대폰 인증 게이트는 안내 창이 따로 알리니 null — 화면 안 오류 자리에 같은 뜻을 겹쳐 그리지 않는다. */
export function describeResultReviewErrorUnlessGated(err: unknown): string | null {
  return isGloballyHandledError(err) ? null : describeResultReviewError(err);
}

/** `true` when the caught error is specifically the flag-gate denial --
 * callers use this to flip a tournament_director's officialize/void CTA back
 * to a hidden/disabled state (see the "director visibility follows flag"
 * acceptance criterion; there is no accessible read of `DIRECTOR_OFFICIALIZE`
 * for a non-platform_ops actor, so visibility is necessarily driven
 * reactively by the real 403 rather than a proactive flag read -- see
 * `use-tournament-result-review.ts`'s module doc comment). */
export function isDirectorOfficializeDisabledError(err: unknown): boolean {
  return extractErrorCode(err) === 'DIRECTOR_OFFICIALIZE_DISABLED';
}

export const REVISION_STATE_LABELS: Record<GameResultRevisionState, string> = {
  DRAFT: '작성 중(고친 결과)',
  SUBMITTED: '제출됨 · 확정 대기',
  CHANGE_REQUESTED: '수정 요청됨',
  OFFICIAL: '공식 확정',
  VOID: '무효 처리됨',
};

export const REVISION_STATE_BADGE_TONE: Record<GameResultRevisionState, 'blue' | 'orange' | 'red' | 'green' | 'grey'> = {
  DRAFT: 'grey',
  SUBMITTED: 'blue',
  CHANGE_REQUESTED: 'orange',
  OFFICIAL: 'green',
  VOID: 'red',
};

/**
 * **팀 역할까지 덮는다.** 이 화면은 이제 리그 대진(팀매치 소스)도 지나고, 그때 액터는
 * 팀 쪽 역할로 해석된다. 예전엔 대회 스태프 4개만 있어서 팀 역할이 오면
 * `ACTOR_ROLE_LABELS[role]` 이 `undefined` 가 되고, 그걸 템플릿 리터럴에 넣던 자리가
 * 화면에 **"종료 · undefined"** 를 찍었다(2026-09-06 alpha 실측).
 *
 * `Record<GameActorRole, string>` 이라 **역할이 늘면 tsc 가 여기 누락을 잡는다** — 그게
 * 이 타입을 넓게 유지하는 이유다.
 */
export const ACTOR_ROLE_LABELS: Record<GameActorRole, string> = {
  platform_ops: '플랫폼 운영자',
  tournament_director: '대회 운영자',
  field_operator: '구장 담당자',
  support_readonly: '지원(보기만)',
  team_owner: '팀장',
  team_manager: '팀 매니저',
  opponent_manager: '상대팀 매니저',
};

/** tournament_director/platform_ops only -- field_operator/support_readonly
 * are denied `result_review`/`result_officialize` entirely server-side
 * (`tournament-staff-policy.ts`'s `allowsRoleAction`), so this screen must
 * never render a mutation CTA for those two roles. */
export function canActOnResultReview(role: GameActorRole): boolean {
  return role === 'platform_ops' || role === 'tournament_director';
}

/** platform_ops may always officialize/void; tournament_director may only
 * while `DIRECTOR_OFFICIALIZE=on` -- see the module doc comment on
 * `use-tournament-result-review.ts` for why this cannot be determined ahead
 * of an actual attempt for a director actor. */
export function officializeAlwaysAllowed(role: GameActorRole): boolean {
  return role === 'platform_ops';
}
