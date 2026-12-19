대회 상태를 cancelled로 바꿀 때 사유가 누락·빈값·공백이면 400 TOURNAMENT_STATUS_REASON_REQUIRED로 거부한다. 상태와 감사 로그는 변경하지 않는다. 기존 취소 상태 재요청의 no-op은 유지한다. [대회 계약](./domains/tournaments.md).

Alpha 목업 생성에 예선+순위별 결선 리그 카테고리를 추가한다. 기존 팀 수·상태 선택을 유지하며20팀·등록7명·출전설정6명·70경기를 만든다. 실제 신청 검증과 구분하며 환경·권한·오류 계약은 [대회 API](./domains/tournaments.md#alpha-목업-순위별-리그-카테고리-2026-11-19)를 따른다.

대회·리그 경기는 빈 출전 명단이어도 시작·익명 팀 득점·종료를 허용한다. 선수별 기록은 현재 유효 명단에 한하며 가상 참가자는 만들지 않는다. [경기 운영 계약](./domains/games.md#tournament-and-league-operation-without-a-roster-2026-11-14).

리그+토너먼트의 조 이름 수정은 구조 편집과 분리한다. 저장 이름은 공개 일정·대진·경기 결과에 반영하며 예선 설정과 revision을 원자적으로 갱신한다. 기존 N개 토너먼트의 자동 생성 명칭은 선행 PR #2181의 짝수 6팀 이상 강수 규칙에 맞춰 보정한다. [대회 계약](./domains/tournaments.md#조-이름과-결선-규모-표시-2026-11-06).

배정된 대회의 활성 디렉터는 빠른 결과 입력·공식 확정·무효화도 허용한다. 게임 ID의 실제 소속 대회를 확인하며 리그 디렉터의 별도 제한은 유지한다. [대회 권한 계약](./domains/tournaments.md#scoped-director-management).

리그 + N개 토너먼트는 토너먼트별 독립 진출팀 확정과 공식 순위 기반 추천/4개 조 12팀 교차 배치를 제공한다. 미리보기는 저장하지 않으며 확정은 선택한 결선만 원자적으로 변경한다. [대회 계약](./domains/tournaments.md#토너먼트-하나의-진출팀-확정-2026-11-06).

수상 추천용 관리자 선수 기록 조회는 해당 대회의 활성 디렉터도 허용하며, 다른 대회는 403으로 거부한다. [대회 권한 계약](./domains/tournaments.md#scoped-director-management)을 따른다.

N개 결선 대회의 초기화와 예선 수정은 owner/ops 또는 해당 대회 활성 디렉터의 별도 변경 액션이다. expectedRevision, 대회 advisory lock, 경기 행 잠금, 감사 로그와 원자적 저장을 사용한다. 시작/기록/결과가 있으면 초기화는 409이며 예선 수정은 기존 대진이 없을 때만 허용한다. [대회 계약](./domains/tournaments.md)을 따른다.

토너먼트별 최종 순위는 공식 결승 및 3·4위전 결과를 범위별로 표시한다. N개 결선의 미승인 명단은 null로 유지하며 명시 capacity 또는 이전 계약의 진출 규칙 수만큼 미정 시드를 선생성한다. 생성 UI는 이름·자리 수만 정하고 순위별 목적지는 별도 규칙 화면에서 연결한다. 같은 구조의 후속 배정은 기존 경기와 일정을 유지한다. [대회 계약](./domains/tournaments.md)을 따른다.

관리자 대회 CRUD 응답은 저장된 nullable `kind`를 포함하며 대진·시상 기능의 종류 판정에 사용한다. [대회 계약](./domains/tournaments.md)을 따른다.

6강 전용 진출 결정은 기존 관리자 가드/응답 envelope를 따르며, source version 충돌은409, 참가·방식 조합 오류는422이다. [도메인 계약](./domains/tournaments.md#6강-결승-직행-방식-2026-10-28) 참조.

신규 가입자의 경기 기록은 기본 공개이며, 기존 회원은 활성·가입 완료·미설정인 경우에만 공개로 초기화한다. 직접 비공개 선택과 실명·개별 기록 숨김 정책은 유지한다. [가입 계약](./domains/auth.md#signup-flow) · [설정 계약](./domains/users.md#경기-기록-공개-설정).

자책골은 점수가 올라간 팀 영역에 표시한다. 공개 일정·경기 상세의 `side`, 팀 전적의 `own/opponent`, 공식 결과 득점의 `team`은 득점 귀속 `sideId`를 따른다. 선수 이름·프로필과 `OWN_GOAL`/`ownGoal`·OG 표시는 실제 행위 선수를 유지하며 개인 득점에는 합산하지 않는다. 라이브 이벤트와 공식 revision JSON에 동일하게 적용한다. [공개 기록 계약](./domains/public-records.md#own-goal-display-side-2026-10-22).

결선 배정 미리보기의 version/sourceVersion은 동일한 조별 원천의 DB 반환 순서에 영향받지 않는다. 실제 성적·순위·대진 변경과 시작 경기 보호는 유지하며 [대회 계약](./domains/tournaments.md)을 따른다.

리그 표시는 모집완료·진행 중·보류·종료 4개로 통일한다. 호환 `draft`는 저장 상태 `draft/open/closed` 전체를 묶으며 모집 가능 여부·공개 여부는 별도다. 내 담당 대회는 `tournamentKind`로 종류를 구분한다. [리그 표시 계약](./domains/league-matches.md#league-display-states-2026-10-19).

신규 리그는 모집완료(`closed`)로 생성하고 운영자가 명시적으로 시작한다. 관리자 목록·상세는 `lifecycleStatus`를 제공하며, 시작 전 경기 시작·결과 초안 생성·제출은 `409 LEAGUE_NOT_STARTED`다. 생성 정원이 선택한 서로 다른 팀 수보다 작으면 `422 LEAGUE_CAPACITY_BELOW_TEAM_COUNT`로 쓰기 전에 거부한다. [리그 계약](./domains/league-matches.md#new-league-lifecycle-2026-10-18)을 따른다.

# Global v1 API contract

대진 전체 초기화는 `GET /admin/tournaments/:id/bracket/reset-preview`의 snapshot을 확인한 뒤 `POST .../bracket/reset`에 `{ expectedSnapshot, confirmed: true, confirmationText: "초기화한다" }`를 전송한다. 쓰기는 담당 총괄/플랫폼 운영 권한과 잠금 후 상태를 재검증한다. 확인 후 변경은 `409 BRACKET_RESET_STALE`, 진행/기록/결과·종료/빈 대진은 `409 BRACKET_RESET_BLOCKED`이며 부분 초기화하지 않는다. [도메인 계약](./domains/tournaments.md#대진-상단-초기화-2026-11-27).

결선 배정 preview의 target은 `opponentWinnerFixtureId: string | null`을 제공한다. 직접 배정 자리의 상대가 단일 WINNER edge로 정해지면 그 원천 경기 ID, 그 외에는 null이다. 읽기 전용 메타데이터이며 기존 저장 payload/권한/경기 연결은 변경하지 않는다. [대회 계약](./domains/tournaments.md).

대회 관리 API의 권한은 플랫폼 관리자 또는 해당 대회의 활성 `TOURNAMENT_DIRECTOR` 배정이다. 전역 관리자 게이트는 유지한다. 하위 리소스 ID의 실제 소속 대회를 서버에서 확인하고 범위 밖 요청은 `403 PERMISSION_DENIED`다. 자세한 범위와 예외는 [대회 계약](./domains/tournaments.md#scoped-director-management)을 따른다.

대진 v2 생성은 게임 명령 헤더 대신 body의 `requestId`와 서버 `previewHash`를 사용한다. 각 조의 `groups[].legs`(1·2회전)가 기존 최상위 `legs`보다 우선하며 둘 다 없으면 1회전이다. 초안·미리보기·실제 생성·경기 상한은 같은 조별 회전 설정을 사용한다. 같은 키의 입력 변경·오래된 미리보기·초안 revision 충돌은 409이며 부분 생성은 없다. 권한과 출시 플래그는 [대회 v2 계약](./domains/tournaments.md#유연한-대진-v2-2026-10-27)을 따른다.

공개 대회 일정의 미배정 홈·어웨이는 직접/슬롯 문구가 없으면 저장된 진출 연결의 원천 라운드·경기 번호·승자/패자를 기존 라벨 필드에 제공한다. 삭제된 원천은 제외하고 실제 팀명·가림 정책은 유지한다. [대회 계약](./domains/tournaments.md)을 따른다.

대회 형식 수정은 mutation admin + `expectedVersion` CAS를 요구한다. 조/대진 생성 이후 또는 진행·완료 상태의 실제 형식 변경은 `409 TOURNAMENT_FORMAT_LOCKED`이며, 관리자 상세의 `formatChangeBlockedReason`으로 제한 사유를 미리 표시한다. 형식과 라인업 설정을 함께 바꾸는 PATCH는 설정 핀·대진 리포인트·일반 필드·감사를 같은 트랜잭션에서 저장하므로 거부된 요청은 부분 저장되지 않는다. 동일 형식 재전송과 다른 필드 수정은 허용한다. 대회별 동점 순서(`tieBreakOrder`)는 예선 공식 결과가 생긴 뒤 바꾸면 `409 TIE_BREAK_ORDER_LOCKED`이며 관리자 상세의 `tieBreakOrderBlockedReason`으로 미리 표시한다. [Tournaments 계약](./domains/tournaments.md)을 따른다.

Personal-match detail exposes the stored `isOnline` boolean (default `false`). `PATCH /api/v1/admin/matches/:matchId/online` accepts a strict boolean and requires mutation-admin authority; it atomically updates classification and its before/after audit, returning `{matchId,isOnline,changed}`. Repeating the same classification returns `changed:false`. This metadata mutation does not acquire the versioned game-command contract below and does not alter public-list access, canonical URLs or indexability. See [matches](./domains/matches.md) and [admin/ops](./domains/admin-and-ops.md).

부전승 위치 교환(`PUT /admin/tournament-slots/:slotId/bye-side`)은 mutation admin만 가능하며 팀·슬롯·승자 연결·표시 위치를 원자적으로 저장한다. 대상 및 후속 경기의 시작/기록/결과를 보호하고 부분 성공을 반환하지 않는다. [Tournaments 계약](./domains/tournaments.md)을 따른다.

다른 경기로 옮길 때는 `PUT /api/v1/admin/tournament-slots/:slotId/bye-position`에 `sourceFixtureId`, `expectedSide`, `targetFixtureId`, `side`, `expectedOrigin`을 보낸다. 목적지의 기존 슬롯 ID, 승자 원천 경기 ID, 직접 배정한 팀의 참가 ID 또는 빈 자리의 목적지 경기 ID를 검증한다. 수동 부전승 저장 API는 `targetFixtureId`와 `targetSide`를 함께 받아 직행 경기를 연결한다.

Ordinary team matches accept optional `periods` on existing create/update routes. `GET /api/v1/teams/:teamId/team-match-rule-options` requires an active host owner/manager; actual current `periods` and nullable authoritative `twoPeriodDefaults` are distinct. Omitted create retains the global default; omitted edit retains the stored pin. Explicit rule edits retain the existing `version`, authorization and date gates and additionally protect gameplay/lineup history. See [the domain contract](./domains/team-matches.md#ordinary-team-match-period-rules-md-qa-141); these routes do not acquire the game-command idempotency contract below.

Public `GET /tournaments/:id/standings/overall` rows include `teamLogoUrl: string | null` for both tournaments and regular leagues. Hidden participant identity returns `null` for the logo, matching the team name gate. See the [tournaments contract](./domains/tournaments.md#overall-standings--two-competition-kinds-two-row-shapes).

조별 성적 기반 12강 배정은 [tournaments](./domains/tournaments.md)의 `round12-preview` / `round12-assignments` 계약을 따른다. 읽기는 support 포함, 쓰기는 mutation admin만 허용한다. 미리보기의 버전은 저장 시 다시 검증하며 성적·대진 변경은 409로 차단한다. 12자리 및 부전승·8강 직행 반영은 단일 트랜잭션이며 부분 성공 응답은 없다.

대회 경기 삭제는 대회 `in_progress`에서도 허용하되 경기 `SCHEDULED`/`matched`, 결과 없음, 후속 대진·하위 경기 보호를 적용한다. 종료·취소 대회는 계속 거부한다. [대회 계약](./domains/tournaments.md#시작-전-대진-삭제-2026-10-05)을 따른다.

This contract is frozen against the approved Task 127 plan. Domain documents provide navigation and domain-specific policy; this registry is the exact cross-domain REST, field, actor, idempotency, error, transition, and compensation contract.

<!-- API_CONTRACT_PLAN_SHA256:06e363a416b9f031c14ec854e1842f5412f4d72e971745edcd792c9365249edc -->

<!-- API_CONTRACT_SECTION_BEGIN:Frozen REST and idempotency contract -->
### Frozen REST and idempotency contract
All responses use `{status,data,timestamp}`. Collection reads use `limit` (default 20, max 100), opaque `cursor`, and `{items,nextCursor}`. 팀·개인 매치·팀 매치 목록은 추가로 `includeFacets=true` 를 보낸 첫 페이지(커서 없음)에만 `pageInfo.totalCount`(필터가 적용된 전체 건수)와 최상위 `facets`(종목별 건수, 매치 목록은 `today`·`recruiting` 포함)를 싣는다 — 요청하지 않았거나 `cursor` 가 있으면 둘 다 없고 집계 쿼리도 돌리지 않는다(폴링·부가 조회는 보내지 않는다). 상세는 각 도메인 문서를 따른다. All authenticated mutations carry `Idempotency-Key`; all versioned mutations carry `expectedVersion`. Canonical scope is `(actorUserId, action, resourceType, resourceId, idempotencyKey)`, retained 30 days. Same key + same SHA-256 payload replays the original status/body; same key + different payload returns `409 IDEMPOTENCY_PAYLOAD_CONFLICT`. For game commands, `clientCommandId` is required to equal the normalized `Idempotency-Key`; the same value is persisted atomically in `V1IdempotencyRecord`, so changing only the header or only the body returns `422 COMMAND_IDEMPOTENCY_KEY_MISMATCH`, and reusing the value with a different payload returns the canonical 409. Stale version returns `409 VERSION_CONFLICT`; validation `422`; missing resource `404`; unauthenticated `401`; authorization `403`.

| Method/path | Request → response fields | Authorized actor/action |
|---|---|---|
| `GET/POST /api/v1/teams/:teamId/schedules` | filters or `{title,type,startAt,endAt,timezone,capacity,rsvpDeadlineAt,visibility,teamMatchId?,version}` → schedule summary/detail | member read; team_manager/team_owner create |
| `GET/PATCH /api/v1/teams/:teamId/schedules/:scheduleId` | read or `{expectedVersion,title?,startAt?,endAt?,capacity?,rsvpDeadlineAt?,visibility?}` → versioned schedule/history | member read; team_manager/team_owner mutate |
| `POST /api/v1/teams/:teamId/schedules/:scheduleId/cancel` | `{expectedVersion,cancelReason}` → `{state:"cancelled",version,cancelledAt}` | team_manager/team_owner; closes reminders/recruitment, never deletes |
| `PUT /api/v1/teams/:teamId/schedules/:scheduleId/attendance/me` | `{status:attending|not_attending|undecided,expectedVersion}` → attendance counts/waitlist position | member self |
| `POST /api/v1/teams/:teamId/schedules/:scheduleId/reminders` | `{kind}` → durable job ID/status | team_manager/team_owner |
| `GET/POST/PATCH /api/v1/teams/:teamId/schedules/:scheduleId/guest-recruitment` | read; create/update `{expectedVersion,slots,closesAt,note,visibility,state:open|closed}` → recruitment/version/applicant count | member read if permitted; team_manager/team_owner mutate |
| `POST /api/v1/teams/:teamId/schedules/:scheduleId/guest-recruitment/applications` | `{displayName,note}` → application ID/state with `userId` derived only from the authenticated actor | authenticated user; caller-supplied userId is forbidden by DTO whitelist; duplicate returns idempotent original |
| `GET /api/v1/me/schedule` | `{cursor,from,to,status}` → permitted schedule summaries | authenticated member |
| `GET /api/v1/team-matches/:teamMatchId/lineup` | no body → lineup/version/state/publicLineupAt | scoped team actors read |
| `PUT /api/v1/team-matches/:teamMatchId/lineup` | `{expectedVersion,formation,starters,bench}` → saved draft/version | team_manager/team_owner |
| `POST /api/v1/team-matches/:teamMatchId/lineup/submit` | `{expectedVersion}` → submitted lineup/version/publicLineupAt | team_manager/team_owner |
| `POST /api/v1/team-matches/:teamMatchId/lineup/change-request` | `{expectedVersion,reason}` → change-requested lineup/version | opponent_manager before lock; audited |
| `GET /api/v1/games/:gameId` | no body → game, sides, periods, lifecycle, currentVersion, lastSequence, current official/draft refs | resource-scoped actor |
| `POST /api/v1/games/:gameId/commands/:command` | `{expectedVersion,clientCommandId,takeoverToken?,occurredAt,payload}` where command is `start|pause|resume|end|end-period|start-period|revert-period|next-period` and `clientCommandId` must equal `Idempotency-Key` → committed version/state | A supplied token must be a string containing at least one non-whitespace character and is passed unchanged. Tournament-scoped operators require a valid exclusive token; ordinary TeamMatch actions retain the existing source-specific service authorization and may omit the token. Generic TeamMatch `end` remains forbidden where validated team result submission owns that transition |
| `POST /api/v1/games/:gameId/cancel` | `{expectedVersion,reason}` → cancelled game/version and hidden public projection | team_owner/team_manager for team match; tournament_director/platform_ops for tournament; cancels lineup publication, result SLA, and pending fixture jobs |
| `GET/POST /api/v1/games/:gameId/events` | `afterSequence` or `{expectedVersion,clientEventId,takeoverToken?,type,sideId,participantId?,period,clockMs,occurredAt,payload}` → ordered events/ack sequence | A supplied token must be a string containing at least one non-whitespace character and is passed unchanged. Scoped reader; ordinary TeamMatch host owner/manager actions use existing service authorization and may omit token; tournament-scoped operators require a valid token |
| `POST /api/v1/games/:gameId/events/:eventId/reverse` | `{expectedVersion,clientEventId,takeoverToken?,reason}` → one append-only compensating event `{reversalSequence,version}` | ordinary TeamMatch host owner/manager or assigned tournament director/field operator/platform operations under existing service authorization; a supplied token must be a string containing a non-whitespace character and is passed unchanged; token requirements follow the source scope |
| `POST /api/v1/games/:gameId/events/:eventId/assist` | `{expectedVersion,clientEventId,takeoverToken?,assistParticipantId}` → in-place assist change with version/sequence | ordinary TeamMatch host owner/manager or assigned tournament director/field operator/platform operations under existing service authorization; a supplied token must be a string containing a non-whitespace character and is passed unchanged; token requirements follow the source scope |
| `GET/POST /api/v1/games/:gameId/result-revisions` | GET reads history (each revision carries `createdByName`, the nickname of the user who created that revision (a team-match draft can be submitted by another manager), `null` for system revisions, and `officializedByName`, the nickname of the user whose command made it `OFFICIAL` (from the operation audit; `null` before officialization or when no user audit exists) — MD-QA #169); POST `{expectedVersion,score,actualParticipants,eventsHash,mvpParticipantId?,reason?}` creates a content-immutable team-match draft only | scoped actors read; team_manager/team_owner POST for team match; tournament POST returns `409 TOURNAMENT_RESULT_DERIVED_ONLY` because normal `end` derives+submits, zero-revision drift uses recovery, and corrections use `/corrections` |
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/submit` | `{expectedVersion}` → submitted revision/SLA timestamps; for a team-match source only, the same transaction validates authority/result and moves `SCHEDULED|LIVE|PAUSED→ENDED` before submission | owning team_manager/team_owner |
| `POST /api/v1/games/:gameId/result-recovery/derive-and-submit` | `{expectedVersion,takeoverToken,eventsHash,reason}` → atomically derived submitted revision/review timestamps | assigned tournament_director or platform_ops; only when game is `ENDED` and has no result revision, otherwise `409 RESULT_RECOVERY_NOT_REQUIRED` |
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/decision` | `{expectedVersion,decision:approve|change_request,reason?}` → official/pending state | opponent_manager for team match |
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/supersede-and-submit` | `{expectedVersion,score,actualParticipants,eventsHash,mvpParticipantId?,reason}` → atomically creates a content-immutable superseding revision, moves it `DRAFT→SUBMITTED`, and starts a fresh review SLA | tournament_director/platform_ops; base must be `SUBMITTED` (Task 166 — 어드민이 제출된 결과를 그 자리에서 고친다), otherwise `409 RESULT_RESUBMISSION_NOT_ALLOWED` |
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/officialize` | `{expectedVersion,projectionPreviewHash}` → official revision/outbox watermark | platform_ops; tournament_director only when audited flag enabled |
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/void` | `{expectedVersion,reason}` → append-only void revision/current pointer/outbox watermark | platform_ops; audited tournament_director only when flag enabled |
| `POST /api/v1/games/:gameId/corrections` | `{expectedVersion,baseRevisionId,reason,changes}` → superseding draft revision; changed shootout scores require actual paired kick counts on event-backed games; explicit `changes.score.penalties.operatorOverride:false` prevents base override inheritance | platform_ops/tournament_director |
| `GET /api/v1/tournaments/:tournamentId/fixtures/:fixtureId/claimable-participants` · `GET /api/v1/league-matches/:leagueId/fixtures/:teamMatchId/claimable-participants` · `GET /api/v1/team-matches/:teamMatchId/claimable-participants` | → `{gameId,version,rosterCount,rosterSubmitted,participants[]}`; `participants` are the roster rows not yet linked or pending, `rosterCount` counts the whole roster with the official-result selector (per side: submitted lineup, else latest draft) so an empty list can tell "no roster yet" (`0`) from "everyone is linked"; `rosterSubmitted` is `true` once at least one side has a submitted (SUBMITTED/LOCKED) lineup — a draft-only roster still counts and lists candidates, but with no candidates the screen says "no submitted roster yet" instead of "everyone is linked" (tournament/league rosters are always submitted) | member of either participating team (`participant_identity`) |
| `POST /api/v1/games/:gameId/participants/:participantId/identity-link-requests` | `{expectedVersion}` → `{requestId,state:"pending_attestation",version,effectiveAt,expiresAt}` | authenticated user is server-derived; database transaction time is `effectiveAt`, expiry is database `effectiveAt+24h`; caller identity/time fields are forbidden |
| `POST /api/v1/games/:gameId/participants/:participantId/identity-link-requests/:requestId/attest` | `{expectedVersion,decision:approve|reject,reason}` → append-only attestation event and active/rejected link state | owning team_owner or platform_ops; cannot self-attest; expired/race-lost request returns `409 IDENTITY_LINK_REQUEST_EXPIRED` |
| `POST /api/v1/games/:gameId/participants/:participantId/identity-links/:linkId/revoke` | `{expectedVersion,reason}` → append-only revoke event/version with database-derived `effectiveAt` and ≤5s public purge watermark | linked user or platform_ops |
| `POST /api/v1/games/:gameId/participants/:participantId/consents/grant` | `{expectedVersion,linkId,policyHash}` → append-only granted consent version with database-derived `effectiveAt` | actively linked user only |
| `POST /api/v1/games/:gameId/participants/:participantId/consents/revoke` | `{expectedVersion,reason}` → append-only revoked consent version with database-derived `effectiveAt` and ≤5s purge watermark | linked user or platform_ops for legal removal |
| `GET/POST /api/v1/tournament-ops/tournaments/:tournamentId/staff` | list or `{userId,role,fieldId?,fixtureIds?,expiresAt}` → assignment/version/audit | platform_ops; tournament_director may manage field_operator/support_readonly |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/staff/:assignmentId/revoke` | `{expectedVersion,reason}` → revoked assignment/version/audit/realtime eviction | platform_ops; owning tournament_director for subordinate roles |
| `GET/POST /api/v1/tournament-ops/tournaments/:tournamentId/fields` and `PATCH /api/v1/tournament-ops/tournaments/:tournamentId/fields/:fieldId` | list or `{scopeKey,name,sortOrder}` / `{expectedVersion,name?,sortOrder?,active?}` → stable field/version | platform_ops; tournament_director read |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/fields/import-places` | empty body + `Idempotency-Key` → `{addedCount,existingCount,updatedCount}`; name-based import links unassigned matches, preserves place snapshots/existing assignments and refreshes catalogue snapshots | platform_ops only; transaction-bound authorization, real replay |
| `PATCH /api/v1/admin/fixtures/:fixtureId` and `PATCH /api/v1/admin/league-matches/:leagueId/fixtures/:teamMatchId` (location selection extension) | `fieldId?: UUID \| null`; selected field and place committed together, conflicting venue/place input rejected | mutation admin; active same-competition field only; fieldId returned to edit forms |
| `GET/PUT /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/lineup` and `POST .../lineup/submit` | read; `{expectedVersion,sideId,formation,starters,bench}`; `{expectedVersion,takeoverToken}` → fixture lineup/version/state | assigned tournament_director save/submit; assigned field_operator may capture actual participants after start |
| `POST /api/v1/tournament-ops/jobs/:jobId/requeue` | `{expectedVersion,reason}` → `{status:"RETRY",attempts:0,retryGeneration,availableAt,version}` | platform_ops only; atomically requires `POISONED`, increments retryGeneration/version, resets attempts to 0, clears lease/lastError, audits `JOB_REQUEUED`; otherwise `409 JOB_NOT_POISONED` |
| `GET/PATCH /api/v1/tournament-ops/operation-flags/:key` | read or `{expectedVersion,value,gateBundlePath,gateBundleHash,reason}` → flag/value/version/audit | platform_ops; descriptor-verifies the attempt-bound bundle then applies CAS transition. `key` is `PUBLIC_LIVE` or `DIRECTOR_OFFICIALIZE` (`GAME_WRITE`/`GAME_READ` retired with the Task 10 cutover cleanup — see `docs/api/domains/game-migration.md`); `value` is `off`/`on` only. |
| `GET/POST /api/v1/tournament-ops/competition-configs` and `GET/POST /api/v1/tournament-ops/competition-configs/:id/versions` | filters or `{sportCode,name,periods,events,lineup,result,tieBreak,visibility}` → immutable version/contentHash | platform_ops read/create; tournament_director read |
| `POST /api/v1/tournament-ops/tournaments/:id/competition-config` | `{expectedVersion,competitionConfigVersionId,previewHash,confirmRecalculation}` → pinned version/impact | platform_ops; returns `409 CONFIG_RECALCULATION_CONFIRMATION_REQUIRED` without matching preview confirmation |
| `GET /api/v1/tournament-ops/tournaments/:tournamentId/operations` | `{cursor,status,fieldId,warning}` → incremental fixture snapshot + watermark | assigned tournament staff |
| `GET /api/v1/tournament-ops/tournaments/:tournamentId/escalations`, `GET .../escalations/:escalationId`, `POST .../escalations/:escalationId/ack`, and `POST .../escalations/:escalationId/resolve` | optional `status:PENDING|ACKNOWLEDGED|RESOLVED|CLOSED`; mutations require a nonblank `Idempotency-Key` header and `{expectedVersion:int>=0,reason:string(1..1000)}`; a missing or blank header and all other malformed path, query, header, or body input return `422`; idempotency records are retained 30 days → due, role-scoped queue item/version/audit with `replayed` on mutations | current active tournament `support_readonly` or `tournament_director`: due `REMINDER` list/detail/ack, never resolve; active `platform_ops`: due `ESCALATION` list/detail/ack/resolve |
| `GET /api/v1/tournament-ops/escalations`, `GET .../escalations/:escalationId`, `POST .../escalations/:escalationId/ack`, and `POST .../escalations/:escalationId/resolve` | optional `status:PENDING|ACKNOWLEDGED|RESOLVED|CLOSED`; mutations require a nonblank `Idempotency-Key` header and `{expectedVersion:int>=0,reason:string(1..1000)}`; a missing or blank header and all other malformed path, query, header, or body input return `422`; idempotency records are retained 30 days → cross-tournament due `ESCALATION` queue item/version/audit with `replayed` on mutations | current active `platform_ops` only; audit uses the fetched row's authoritative `tournamentId`; reminder-kind, future, and unknown rows are `404` |
| `GET /api/v1/tournaments/:id/schedule` and `GET /api/v1/tournaments/:id/matches/:fixtureId` | cursor/filter → visibility-filtered public projection | public |
| `GET /api/v1/teams/:id/records` and `GET /api/v1/users/:id/records` | cursor/season → official, consent-filtered records | public |
| `GET /api/v1/teams/:id/player-records` | optional `season:YYYY`, `type:league|tournament|friendly` → per-player appearances/goals/assists/yellowCards/redCards over the same official public games as team records (current official revision, `LIVE|OFFICIAL_ONLY`, public competitions), sorted goals desc → appearances asc → nickname; players without public record consent are excluded and counted in `hiddenPlayerCount` | active team member (`401` unauthenticated, `403 PERMISSION_DENIED` non-member, `404 TEAM_NOT_FOUND`) |

State transitions are literal: schedule `scheduled→cancelled|completed` only; lineup `draft→submitted→locked`, `submitted→change_requested→draft`, and any new submission supersedes rather than mutates; tournament-fixture game commands permit exactly `SCHEDULED→LIVE`, `LIVE→PAUSED`, `PAUSED→LIVE`, `LIVE|PAUSED→ENDED`, and `SCHEDULED|LIVE|PAUSED→CANCELLED`; team-match result submission alone additionally permits `SCHEDULED|LIVE|PAUSED→ENDED` in the same transaction as the validated submission; no transition leaves `ENDED|CANCELLED`. Team result revision state is `draft→submitted→official|change_requested`, `change_requested→superseding draft`; tournament review is `draft→submitted→official` (Task 166 contract — `rejected`/`supplement_requested` 는 enum 에서 제거됐다: 되돌려 보내는 왕복이 없어져 어드민이 그 자리에서 고쳐 확정한다), and a wrong submission goes `submitted→atomically created superseding draft→submitted`; official correction is `official→superseding correction draft→official|void`. Cancellation/void/reverse always require reason, expected version, idempotency key, actor audit, transactional outbox, and named visibility/SLA cleanup. Invalid transitions return `409 INVALID_STATE_TRANSITION`. Team-match result submit is team_owner/team_manager, decision is opponent_manager, and tournament officialize/void is platform_ops or audited flag-enabled tournament_director.

Review and compensation effects are exact:
- Tournament `end` atomically commits the ended state, derives one draft from the event stream, immediately moves it to `submitted`, and writes `game:<gameId>:revision:<revision>:submitted`; failure rolls back all three, so normal operation never leaves a draft-only result. The game-level `result-recovery/derive-and-submit` route exists only for pre-existing or manually repaired `ENDED` data with zero revision rows; it derives and submits in one transaction and never accepts a nonexistent revision ID.
- **Task 166 — `reject`/`request_supplement` 는 없어졌다.** 정본 §4 가 결과 흐름을 "종료 → 결과 보내기 → 어드민 확인" 한 단계로 확정하면서 *어드민이 팀에게 결과를 되돌려 보내는 왕복*이 사라졌다. 틀린 결과는 되돌려 보내지 않고 **어드민이 그 자리에서 고쳐 확정한다** — `supersede-and-submit`(base `SUBMITTED`) 로 새 리비전을 만들고 `officialize` 한다.
- `REJECTED`/`SUPPLEMENT_REQUESTED` 는 **제거됐다**(contract, 2026-09-03). 남아 있던 행은 두 갈래로 옮겼다 — 아직 확정되지 않았고 승계도 안 된 마지막 리비전은 `SUBMITTED`(어드민 확인 대기)로 되살리고, 나머지는 `CHANGE_REQUESTED`(terminal)로 얼렸다. 전부 `CHANGE_REQUESTED` 로 몰면 대회 픽스처의 재작성 경로가 모두 막혀 그 경기를 영영 고칠 수 없고, 전부 `SUBMITTED` 로 몰면 이미 공식 결과가 있는 경기를 덮어쓸 수 있다(그 구멍은 같은 릴리스에서 `409 RESULT_ALREADY_OFFICIAL` 로 닫았다).
- `void` requires exact `confirmationText: "결과 무효"` and a nonempty reason. It preserves old score/events/participants and appends a VOID revision. With `resetToScheduled: true`, a tournament command applies compensation synchronously, archives the old fixture and creates a fresh SCHEDULED Game at the same bracket coordinate. The response adds `replacement: { fixtureId, gameId }`; assignments, BYE slots, schedule/field and advancement topology are transferred atomically. A current VOID tournament revision can also be restored. Descendant/dependent stage progress blocks with409 `NEXT_FIXTURE_CONFLICT`; creation/audit failure rolls back all changes. League void remains result-only. Result-only outbox keys end `:voided`; replacements end `:void-reset`, and workers recognize compensation through the exact applied revision watermark.
- Event reversal appends exactly one event whose unique non-null `reversesEventId` points to the target and whose business key is `game:<gameId>:event:<reversalSequence>`; a target may be reversed once. Any replacement is a separate append and therefore receives a separate sequence/ack.

<!-- API_CONTRACT_SECTION_END:Frozen REST and idempotency contract -->

## Runtime And General Conventions

Regular league publication is independent of lifecycle and result visibility.
`PATCH /admin/league-matches/:leagueId/visibility` accepts `{isPublic:boolean}` under
existing mutation-admin authorization and the standard validation/envelope/audit
contract. Public discovery and direct league/game reads cannot bypass a private
parent league; admin operations retain access. See [league visibility](./domains/league-matches.md#public-visibility).

대진 번호 수정은 기존 관리자 fixture metadata PATCH를 사용한다. `fixtureNumber`의 범위·생략·중복 오류와 생성 키 세대 계약은 [Tournaments](./domains/tournaments.md#대진-번호-수정-2026-10-05)에 정의하며 Game 결과 명령/리비전 계약을 변경하지 않는다.

The section above is the frozen cross-domain contract for the games/tournament-operations command
surface. What follows applies to every v1 endpoint, not only that surface.

- Local API origin: `http://localhost:8121`; prefix `/api/v1`; Swagger at `http://localhost:8121/docs`.
- JSON content type: `application/json`. CORS has credentials enabled; the production origin comes
  from `FRONTEND_URL`.
- All successful responses are wrapped by `TransformInterceptor`:

  ```json
  { "status": "success", "data": {}, "timestamp": "2026-05-18T00:00:00.000Z" }
  ```

- All exceptions are wrapped by `AllExceptionsFilter`:

  ```json
  {
    "status": "error",
    "statusCode": 400,
    "code": "VALIDATION_ERROR",
    "message": "입력값을 다시 확인해 주세요.",
    "details": [{ "field": "title", "messages": ["title should not be empty"] }],
    "requestId": 42,
    "timestamp": "2026-05-18T00:00:00.000Z"
  }
  ```

  If an exception does not provide `code`, the filter emits `INTERNAL_ERROR`.

## Validation

Global `ValidationPipe` settings: `whitelist: true`, `forbidNonWhitelisted: true`, `transform: true`,
`enableImplicitConversion: true`. Frontend submit payloads must remove UI-only fields before calling
the API — unknown body/query fields can produce `400`.

## Authentication

Kakao signup confirms server-fetched provider contacts without duplicate OTP. Existing verified contacts may link Kakao to the same member; conflicting contacts return `409 SOCIAL_LINK_CONTACT_CONFLICT`. Email signup retains its direct verification gates. See [Auth](./domains/auth.md#kakao-contact-confirmation-and-automatic-account-linking) for the ownership and profile-completion rules.

Production authentication uses the signed `teameet_v1_session` HttpOnly cookie issued by successful
email registration/login and Kakao/Apple authentication responses (see [Auth](./domains/auth.md)).
The cookie is `Secure` in production, `SameSite=Lax`, scoped to path `/` (the Socket.IO handshake at `/socket.io` needs it too), and expires after seven
days. Guards validate its HMAC signature and expiry, then reload the current account status before
installing `request.v1User`.

Temporary persona headers (`x-v1-user-id`, `x-v1-user-email`) remain development/test-only.
Production Web does not send these identity headers, nginx strips them, and both guards ignore them
even if supplied. `V1AuthGuard` requires a valid signed session in production. `OptionalV1AuthGuard`
allows guests and hydrates a user only when a valid signed session is present.

Common auth errors: `401 UNAUTHENTICATED`, `403 PERMISSION_DENIED`, `403 SIGNUP_INCOMPLETE` for
authenticated social sessions that still require terms or profile completion, `403
ACTIVITY_PROFILE_REQUIRED` for writes by a social user who skipped the profile form (`POST
/auth/social-profile/defer`) or the interest sport (`details.missing` lists what is left; reads stay open), `422
PROFILE_COMPLETION_REQUIRED` for the creator-profile gate (see [Users](./domains/users.md)).

## Pagination (Outside The Frozen Command Surface)

Cursor-list DTOs use `cursor?: string`, `limit?: number`; list limits are usually `1..50`, except
chat messages which allow `1..100`. List responses are cursor-based result objects — frontend code
must not assume offset pagination. See
[Pagination, filtering, and sorting](./pagination-filtering-and-sorting.md) for domain-specific
defaults.

## Common Error Codes

Observed service/guard codes outside the frozen command surface: `UNAUTHENTICATED`,
`PERMISSION_DENIED`, `SIGNUP_INCOMPLETE`, `ACTIVITY_PROFILE_REQUIRED`, `PROFILE_COMPLETION_REQUIRED`, `VALIDATION_ERROR` (DTO shape,
from `ValidationPipe`), `VALIDATION_FAILED` (service-level business rules),
`NOT_FOUND`, `NOT_FOUND_OR_ARCHIVED`, `ALREADY_PROCESSED`, `INTERNAL_ERROR`. State-changing callers
must handle stale or duplicate action responses as either `ALREADY_PROCESSED` or a domain-specific
validation/permission error.

## Deferred Boundaries

V1 intentionally has no payment, refund, dispute, support ticket, DM, file attachment, venue
operator, lesson, marketplace, or tournament success API outside the games/result flow documented
above. UI must not simulate successful transactions or support outcomes for these surfaces.

## Bracket bye mutation

`POST /admin/tournaments/:tournamentId/byes` follows the standard auth guard, mutation-admin permission, DTO whitelist and success/error envelopes. A bye is a saved group-team entry, without a TeamMatch or Game result. See [the tournament domain](./domains/tournaments.md#라운드별-부전승-직접-등록-2026-10-05) for phase, capacity, conflict and display-position contracts.

- 2026-10-05: tournament bye slots allow null registration + byeId reassignment; pre-start fixture deletion archives canonical history. See [tournament contract](domains/tournaments.md).
## Team-match visibility update (2026-10-13)

Team matches do not expose `on_hold`: unmatched recruitment with an elapsed deadline or kickoff is `closed`. Cancelled/archived team matches are excluded from public and personal team-match lists and counts; user detail and eligibility return 404. Linked team/my schedules are hidden, while admin records remain. Admin reopening of a future unmatched match clears an elapsed deadline in the same audited transaction. Personal-match hold behavior remains domain-specific; see `domains/team-matches.md` and `domains/admin-and-ops.md` for status gates.

### League basic settings exception

`GET/PATCH /api/v1/admin/league-matches/:leagueId/settings` uses a full editable snapshot and `expectedUpdatedAt` concurrency, without a mandatory Idempotency-Key. PATCH permits owner/ops only; stale snapshots return `409 LEAGUE_SETTINGS_STALE`, completed/cancelled leagues return `409 LEAGUE_ENDED_FIELD_LOCKED` only when a locked field (everything except title, rulesText, regionId) changes, DTO failures `400 VALIDATION_ERROR`, semantic dates/region/deadline failures `422`. Detailed fields and transactional audit are in [league-matches](domains/league-matches.md#basic-information-editing-리그-기본-정보-수정).

- Public league notification detail links use `/tournaments/:id?kind=league` (the kind query preserves the league icon/category) (2026-10-14). Historical `/league-matches/:id` and `/leagues/:id` links redirect to the same detail; fixture and API routes retain their existing paths.

## Independent league image PATCH fields

The [league image endpoint](./domains/league-matches.md#cover-image-목록상세-이미지) requires at least one of `coverImageUrl` (detail) and `listImageUrl`. Omitted fields are preserved; explicit null clears only that stored field. Public display uses the other image if only one remains. This does not change the global validation or upload URL policy.

2026-10-17: Tournament fixture presentation overrides and shared list/canvas schedule semantics are documented in [tournaments](./domains/tournaments.md#bracket-presentation-overrides-2026-10-17).

- 2026-10-18: 공개 대진/일정의 사용자 지정 사이드 문구·BYE 공유 문구 및 canonical 경기장 표시를 동기화했다. 상세 계약은 [tournaments](./domains/tournaments.md) 참고.

선수 추가 성별·골키퍼 (2026-10-20): 대회·리그 `POST …/players`가 선택적 boolean `goalkeeper`를 함께 저장·반환한다(생략 false). 성별은 서버 프로필 snapshot이며 클라이언트 입력을 받지 않는다. 상세 계약은 [tournaments](domains/tournaments.md)를 따른다.

대회 시작 되돌리기 (2026-10-20): 실제 경기 시작·기록·결과 전에는 사유와 함께 `in_progress → closed`를 허용한다. 관리자 상세의 `canRevertStart`를 사용하고 저장 시 잠금 안에서 재검사한다. 시작한 경기가 있으면 `409 TOURNAMENT_ALREADY_STARTED`. 상세는 [tournaments](domains/tournaments.md)를 따른다.

Admin roster settings writes use the owner/ops-only gate and append actor/before/after audit records.
Support admins may only read. See [admin roster settings](./domains/tournaments.md#admin-roster-player-settings-2026-10-20).

대회 운영콘솔의 경기별 명단 편집은 기존 roster-adjustments API를 재사용한다. 대회·리그 이벤트 및 도움 추가에서 이전 명단 참가자는 422 PARTICIPANT_NOT_IN_CURRENT_ROSTER로 거부한다. [경기 계약](./domains/games.md#운영콘솔-경기-출전-명단-2026-10-20)을 따른다.

공통 결선 배정은 `GET .../bracket/finalist-preview` → `POST .../bracket/finalist-assignments`로 수행한다([대회 계약](./domains/tournaments.md#공통-결선-진출팀-배정-2026-10-21)). 활성 관리자 읽기/쓰기 분리, SHA256 preview 버전 재검증, 사유·변경 전후 감사, 단일 트랜잭션/부분 성공 없음 원칙을 따른다. 공식 순위는 변경하지 않으며 운영자 결선 배정안만 저장한다.

빈 템플릿 조 정리(2026-10-21): 기존 관리자 mutation 권한·대회 레인 잠금·단일 트랜잭션을 유지한다. 실제 배정/경기/슬롯 참조는409로 보호하고, 비어 있는 미사용 자리와 그에 종속된 고아 편성만 삭제 시 정리한다. 세부 조건은 [대회 계약](./domains/tournaments.md)을 따른다.

대회 이미지 설정은 기존 관리자 create/PATCH 권한·CAS·감사 계약으로 저장한다. `showDetailImage: false`는 사진 삭제 없이 상세 미디어만 숨긴다. [대회 이미지 계약](./domains/tournaments.md#목록상세-이미지와-상세-숨김-2026-10-22)을 따른다.

대회 `showDetailImage` 입력은 JSON boolean을 보존한다. boolean이 아닌 값은 전역 HTTP pipe에서 `400 VALIDATION_ERROR`로 거절하며, 문자열 `"false"`를 true로 바꾸지 않는다. 생략/null의 optional 처리는 대회 이미지 계약을 따른다.


### Competition discovery pagination extension (Task 20261103)

The public `/tournaments` collection additionally accepts phase/registration/date/format/fee
filters and latest/deadline/scheduled sorting. This domain retains `pageInfo` pagination rather
than the frozen game contracts above: numbered pages include total/totalPages; cursor callers
opt into total with `withTotal=true`. Filters run before pagination and do not widen public
visibility. Admission-window and capacity semantics, 400 range errors, and backward-compatible
status inputs are defined in [Tournaments](./domains/tournaments.md#competition-discovery-filters-task-20261103).

- 종료 경기 명단의 관리자 정정도 기존 transaction/error envelope를 따른다. owner·ops만 batch EXCLUDE/REVOKE 예외를 가지며 개인 기록과 충돌하면 409 `ROSTER_RESULT_CORRECTION_REQUIRED`로 전체 요청을 rollback한다([경기 계약](domains/games.md)).

## 카드 기록 중첩 검증

경기 결과 참가자의 `cards.events`는 명시적 빈 배열과 생략의 의미가 다르다. 빈 배열은 카드 삭제,
생략은 기존 합계 전용 입력이다. 상세 형식·합계 일치·피리어드 검증은 [games](./domains/games.md#결과-정정-카드-타임라인-2026-10-24)를 따른다.


대회 생성·수정의 `prizeBreakdown`은 nullable string(최대 4,000자)이다. 기존 구분자 텍스트와 `@teameet/prizes/v1:` 접두의 분류 JSON 문자열을 지원하며, 소비자는 공용 파서로 읽는다. 이 필드를 원문 그대로 사용자에게 렌더하지 않는다. [대회 시상 계획 계약](./domains/tournaments.md#categorized-prize-plans) 참고.

- 정규대회 진행 방식 `league_knockouts`는 한 대회의 예선 조별리그와 이름을 가진 N개 토너먼트다. 정규리그 시즌/승강과 별개이며 기존 `group_knockout`은 유지한다. 이 방식의 시상 `bracketTrack`은 고정 enum 대신 설정된 토너먼트 이름을 받으며 서비스가 대회 소속을 검증한다. 상세는 [대회 계약](./domains/tournaments.md#정규리그--n개-토너먼트-league_knockouts).

### Qualification display metadata
Tournament qualification destinations may carry a server-owned colorIndex. Editors round-trip the returned named-final id; colors are persisted independently of labels/order. Existing auth, publication and qualification gates apply (see domains/tournaments.md).

단계형 대회는 `stagePlan`이 있는 신규 정규대회에만 적용된다. 기존 format만으로 엔진을 바꾸지 않는다.
구조/진출 변경은 대회별 mutation 권한, revision 및 공식 결과 출처 버전을 함께 검증하며 실제 API envelope를 그대로 따른다.
[단계별 생성·배정 계약](./domains/tournaments.md#단계형-대회-구성-2026-11-09).

### 대진 배정용 시간 목록

어드민 `league_knockouts` 시간 목록은 UUID 대회 범위와 활성 관리자/담당 총괄 권한을 서버에서 검증한다. ISO8601 offset 필수이며 동일 instant 등록은 대회별 unique로 재시도 가능하다. 신규 시간 행만 감사에 기록하고 실제 경기 일정은 기존 fixture PATCH로만 변경한다. [대회 계약](./domains/tournaments.md#대진-시간구장-독립-배정-2026-11-12)을 따른다.

관리자 회원 대진표 조회 응답은 `private, no-store`이며 일반 envelope를 따른다. 관리자 감사 기록에 바인딩된 10분 조회 ID는 로그인 토큰이 아니며 일반 사용자 API의 인증 수단으로 사용할 수 없다.

- Registered time choices use competition-scoped storage, separate tournament/league HTTP surfaces and cache keys. League choices require platform admin; tournament director access stays tournament-scoped. See [league time contract](domains/league-matches.md#registered-fixture-times-2026-11-13).
# 등록 항목 수정의 일괄 반영

시간 목록 PATCH는 편집 시작 시점의 expectedScheduleTimeId와 expectedScheduledAt을 검증한다. preset 없는 파생 항목은 명시적인 null ID와 expectedFixtureIds(1개 이상)를 요구하며 같은 시각의 대체 항목도 stale로 거절한다. 중복 목적지/삭제된 원본/진행된 경기/단계 순서 오류를 성공으로 숨기거나 일부 경기만 저장하지 않는다. 기존 정본 match updater와 트랜잭션으로 팀 일정을 동기화하며 구장·팀·결과는 보존한다. 구장 이름의 배정 경기 동기화는 기존 field PATCH의 `syncAssignedFixtures: true`에 한하고 expectedVersion·멱등 키와 기존 플랫폼 권한을 유지한다. 상세: [대회 계약](./domains/tournaments.md#등록-항목-수정-2026-11-13).

단계형 대회의 신규 쓰기는 별도 stages API의 expectedRevision/sourceVersion·대회 권한·잠금·감사 계약을 사용한다. 구조 변경·재경기는 변경 대상의 미시작/취소/VOID 상태를 검사하고 기존 경기 기록을 보관하며 무관한 경기 ID·일정은 보존한다. 기존 일반 대회에는 자동 적용하지 않는다. 상세는 [단계형 운영 확장](./domains/tournaments.md#단계형-대회-운영-동등성-보완--2026-11-16)과 [개인 기록 범위](./domains/public-records.md#단계편성별-대회-개인-기록--2026-11-16)를 따른다.

팀 순위 확정은 `rankVersion`으로 공식 결과와 자동 순위의 변경을 확인한다. 운영자 결정은 대회 구성 revision과 함께 저장하고 감사 이력에 남긴다.

회원·팀별 운영 조회 context와 상태 이력·문의·참가/공식 출전 기록은 active admin 전용이며 private/no-store다. 팀 목록은 종목·지역·팀장 검색을 지원한다. [관리자·운영 계약](./domains/admin-and-ops.md#회원팀-운영-정보-2026-11-19)을 따른다.

회원 화면 대리 조회는 최근 로그인한 owner/ops가 별도 감사 grant로 시작하는 10분 조회 전용 세션이다. 일반 로그인 쿠키는 유지하며 모든 쓰기·운영 경로·채팅 API(목록·본문·첨부파일 포함)·소켓은 차단하고, 종료 시 감사 기록 후 관리자 화면으로 복귀한다. 알림 설정 GET은 저장 없이 기존 값 또는 기본값만 읽는다. [관리자·운영 계약](./domains/admin-and-ops.md#회원-화면-대리-조회-2026-11-19)을 따른다.

신청 제출·참가 확정·접수 시작의 충돌도 기존 오류 envelope를 따른다. `REGISTRATION_NOT_DRAFT`, `TOURNAMENT_REGISTRATION_CLOSED`, `REGISTRATION_DEADLINE_PASSED`는409이며 성공으로 대체하지 않는다. [대회 계약](./domains/tournaments.md#생성접수-상태-보호-2026-11-18).

Admin manual-push history is active-admin-only (`GET /admin/ops/push-history[/:id]`);
owner/ops authorization for sending is unchanged. Inbox creation, web acceptance and native
acceptance are distinct measurements; missing historical payload/channel results remain unknown.
A successful send with `historyRecorded:false` means the send completed but its audit write failed,
and must not trigger an automatic resend. See [admin/ops](domains/admin-and-ops.md#수동-푸시-발송과-이력).

Alpha 목업 생성의 `staged` 카테고리는 기존 성공/오류 envelope와 mutation-admin 권한을 따르며, 결과·종료 자동생성 요청은 저장 전에 400 `MOCK_SEED_STATUS_UNSUPPORTED`로 거절해요. [세부 계약](./domains/tournaments.md#단계별-기본-목업-staged-2026-11-26).

공통 결선 수동 배정에서 템플릿의 조·순위는 기본 추천값이며 다른 조의 확정 참가팀도 경기 자리에 지정할 수 있다.

대진표 엑셀은 브라우저에서 읽어 일반 JSON 요청으로 전송한다. 빈 대진 생성은 요청 ID로 중복을 방지하고, 단계형 대진은 기존 revision 검사를 적용한다. [대회별 계약](./domains/tournaments.md#대진표-엑셀)

일반 조별 대회는 진출권 교환 시 원래의 조와 순위를, 독립 정규 리그는 엑셀 일괄 추가 시 다운로드한 일정 건수를 대회·리그 잠금 안에서 재확인한다. 변경 충돌은 409로 반환한다.

정규리그에서 팀 조합 교환은 반복 시 원복될 수 있다. 응답 유실 시 먼저 재조회한다. 결과 무효와 복구를 함께 요청한 경우 기존 경기 대신 [replacement 식별자](./domains/league-matches.md#league-fixture-operations-2026-12-17)를 사용한다.
