export const gameSchemaFixture = {
  gameId: '00000000-0000-4000-8000-000000000901',
  secondGameId: '00000000-0000-4000-8000-000000000902',
  teamMatchId: '00000000-0000-4000-8000-000000000911',
  secondTeamMatchId: '00000000-0000-4000-8000-000000000912',
  thirdTeamMatchId: '00000000-0000-4000-8000-0000000009e1',
  sportId: '00000000-0000-4000-8000-000000000913',
  regionId: '00000000-0000-4000-8000-000000000914',
  teamId: '00000000-0000-4000-8000-000000000915',
  configId: '00000000-0000-4000-8000-000000000921',
  secondConfigId: '00000000-0000-4000-8000-000000000922',
  sideHomeId: '00000000-0000-4000-8000-000000000931',
  sideAwayId: '00000000-0000-4000-8000-000000000932',
  lineupId: '00000000-0000-4000-8000-000000000941',
  participantId: '00000000-0000-4000-8000-000000000951',
  revisionId: '00000000-0000-4000-8000-000000000961',
  secondRevisionId: '00000000-0000-4000-8000-000000000962',
  fieldId: '00000000-0000-4000-8000-000000000971',
  secondFieldId: '00000000-0000-4000-8000-000000000972',
  tournamentId: '00000000-0000-4000-8000-000000000981',
  secondTournamentId: '00000000-0000-4000-8000-000000000982',
  userId: '00000000-0000-4000-8000-000000000991',
  secondUserId: '00000000-0000-4000-8000-000000000992',
  requestId: '00000000-0000-4000-8000-0000000009a1',
  linkId: '00000000-0000-4000-8000-0000000009b1',
  now: new Date('2026-07-29T00:00:00.000Z'),
} as const;

// Re-pinned for the expand/contract migration-gate split
// (fix/v1-expand-contract-split). Both hashes changed this time:
// - schema: competitionConfigVersionId went from required-with-@default to
//   optional/no-default on V1TeamMatch/V1Tournament/V1TournamentFixture
//   (their `competitionConfig` relations became optional to match) — that
//   column's SET NOT NULL/SET DEFAULT moved to a deferred contract-phase
//   migration; see docs/ops/task9-competition-config-contract-phase.md.
//   V1Notification.businessKey keeps its `@unique` (deferring
//   v1_notifications_business_key_key turned out to be unsafe, not just a
//   gate nuance — game-result-submitted-escalation.service.ts's
//   notifyReviewer() relies on `INSERT ... ON CONFLICT (business_key)`
//   against an index that must actually exist, confirmed by running the
//   Task 22 result-review integration suite against a build that deferred
//   it), so schema.prisma's byte diff from the previous pin is narrower
//   than the first draft of this comment described.
// - migration (20260729000100_v1_game_operations): "V1EscalationKind" is now
//   created directly as ('ESCALATION', 'REMINDER') — its final order —
//   instead of ('REMINDER', 'ESCALATION') + a later rename/recreate/
//   alter-column/drop dance in 20260802000300_v1_result_escalation_lifecycle,
//   which scripts/qa/check-expand-contract-migrations.mjs rejected as
//   non-additive on a pre-existing type. No table, column, index, or FK in
//   this migration changed shape.
// Re-pinned for Task T1-2 (assist column, FOUL event type, result
// aggregation columns). Only apps/v1_api/prisma/schema.prisma changed:
// V1GameEventType.FOUL, V1GameEvent.assistParticipantId,
// V1GameResultParticipant.assists/fouls. The migration hash is UNCHANGED —
// this task's migration is a new file
// (20260807090000_v1_game_assist_foul_columns), not an edit to the bound
// 20260729000100_v1_game_operations migration.
// Re-pinned for T4 (team-match-series). Additive only: V1TeamMatchSeriesState enum,
// V1TeamMatchSeries/V1TeamMatchSeriesTeam models, V1TeamMatch.seriesId + its index,
// and back-relation array fields on V1Sport/V1Region/V1AdminUser/V1Team. No existing
// field/type/attribute was modified. The migration hash below is UNCHANGED — this
// branch adds a new migration file, it does not edit the bound
// 20260729000100_v1_game_operations migration.
// Re-pinned again (same T4 branch, CI-fixed): V1TeamMatchSeriesTeam's
// @@unique([seriesId, teamId]) got an explicit map: to match the committed
// migration's constraint name (v1_team_match_series_teams_series_team_key)
// instead of Prisma's default name — the migrate-diff zero-drift gate was
// failing on that rename. No shape change; migration hash still unchanged.
//
// Re-pinned once more when T1-2 (assist/foul) and T4 (series) met on dev. Each
// branch had pinned the hash of its own schema.prisma, so the two pins collided
// here while schema.prisma itself merged cleanly. The value below is the sha256
// of the MERGED file, computed with `shasum -a 256` — it is not either branch's
// value. Both sets of changes are present and both are additive; the bound
// migration is untouched, so `migration` stays as it was.
// Re-pinned for 레인 schedule (매치 ↔ 팀일정 연동): V1TeamSchedule gained
// `@@unique([teamId, teamMatchId])` (belt-and-suspenders against a duplicate
// system-generated schedule for the same team+match). Additive-only index
// change, no column/type/FK touched.
// Re-pinned for the match-conditions lane: V1TeamMatch gained matchFormat/
// matchStyle/uniformColor (additive, nullable/default-[]).
// Re-pinned for the pause-aware clock fix (2026-08): V1GamePeriod gained
// `pausedTotalMs`/`pausedAt` (both additive — Int default 0, nullable
// DateTime) so `pause`/`resume` can exclude a stoppage from the elapsed-time
// display and `freezeCapture()`'s `clockMs` instead of both ticking through it.
//
// All three arrived in the same merge, each having pinned the hash of its own
// schema.prisma while schema.prisma itself merged cleanly. The value below is
// the sha256 of the MERGED file — no branch's standalone value — computed by
// running `shasum -a 256` against it, not carried over from a review comment.
// Every one of these migrations is a new file; the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration`
// stays as it was.
// Re-pinned for the tournament natural-key lane (Part 2 upsert foundation):
// V1TournamentGroup gained @@unique([tournamentId, name]) and
// V1TournamentFixture gained @@unique([tournamentId, round, fixtureNumber,
// legNumber]) — the natural keys the alpha QA seed will upsert on instead of
// delete-then-recreate. Additive-only index attributes; no column/type/FK
// changed shape. Two new migration files back them
// (20260809140000_v1_tournament_group_natural_key,
// 20260809140100_v1_tournament_fixture_natural_key); the bound
// 20260729000100_v1_game_operations migration is untouched.
//
// The natural-key lane and the pause-aware clock met here: each had pinned the
// hash of its own schema.prisma while schema.prisma itself merged cleanly. The
// value below is the sha256 of the MERGED file, produced by running
// `shasum -a 256` against it — neither branch's standalone value.
// Re-pinned for the operation-gate DB switch: the simplified admin toggle moved
// off the `V1_ALLOW_SIMPLIFIED_OPERATION_FLAG_GATE` env var onto a new
// `V1GameOperationGateSetting` singleton model (table
// v1_game_operation_gate_settings). Purely additive — a brand-new model with its
// own table, no column/type/FK on any existing model touched, and nothing in the
// game-operations schema itself changed shape. One new migration file backs it
// (20260810120000_v1_operation_gate_setting); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps
// its value. Recomputed with `shasum -a 256` against the file on this branch.
// Re-pinned for the theme-preference lane: V1ThemePreference enum + V1User.themePreference
// (light/dark/system, default light) — unrelated to game operations, additive-only,
// no column/type/FK on any existing game-domain model touched. One new migration
// file backs it (20260810045157_v1_theme_preference); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps
// its value. Recomputed with `shasum -a 256` against the file on this branch.
// Re-pinned for issue #375 (하프타임 분리): V1GamePeriodState gains a HALFTIME value so
// "current period ended, next not started yet" is an explicitly observable state instead of
// an implicit combination. Unlike the two re-pins above, this one DOES touch the game
// domain — that is why this guard fired, and it fired correctly. It is still additive:
// `ALTER TYPE ... ADD VALUE 'HALFTIME'` adds an enum member without touching any existing
// row, column, or FK, and no pre-existing state (SCHEDULED/LIVE/ENDED) changes meaning —
// only the new `endCurrentPeriod`/`startNextPeriod` commands ever write HALFTIME. One new
// migration file backs it (20260812000000_v1_game_period_halftime_state); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps its value.
// Recomputed with `shasum -a 256` against the file on this branch.
// Re-pinned for 팀 후기 작성 권한 개방: V1PostEventReview swaps its two team-scoped unique keys
// for person-scoped ones (reviewer_team_id -> reviewer_user_id) so every member of a
// participating team can submit a review instead of only the owner/manager. Like the theme
// preference re-pin and unlike the HALFTIME one, this does NOT touch the game domain — no
// v1_game_* model, enum, or relation changes; the guard fired only because it hashes the whole
// schema.prisma file. One new migration file backs it
// (20260812231238_v1_post_event_review_reviewer_user_unique); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps its value.
// Recomputed with `shasum -a 256` against the file on this branch.
// Re-pinned for 대회 개인 후기: V1UserReputationSummary gains four tournament_* columns so
// tournament-sourced personal reviews aggregate separately from casual-match ones (mirroring the
// V1TeamTrustScore.tournament_* split), and V1PostEventReview gains a tournament-scoped unique key.
// Same shape as the two review re-pins above — no v1_game_* model, enum, or relation changes; the
// guard fired only because it hashes the whole schema.prisma file. One new migration file backs it
// (20260813061500_v1_tournament_personal_review_scope); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps its value.
// Recomputed with `shasum -a 256` against the file on this branch.
// Re-pinned for 대회 라인업의 등록 명단 연결: V1GameParticipant gains a nullable `user_id` so a
// saved tournament lineup can be matched back against the tournament roster by person instead of
// by display-name string (동명이인이면 이름 매칭은 선발 표시를 엉뚱한 사람에게 붙인다). Like the
// HALFTIME re-pin and unlike the review ones, this DOES touch the game domain — that is why this
// guard fired, and it fired correctly. It is still additive: the column is nullable with no
// default, so every existing participant row keeps its exact meaning (null = 이 컬럼이 없던 시절에
// 저장됐거나 사용자 계정을 쓰지 않는 team-match 경로), and no enum, relation, or FK changes. One
// new migration file backs it (20260813190000_v1_game_participant_user_id); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps its value.
// Recomputed with `shasum -a 256` against the file on this branch.
// Re-pinned for 대회 후기 팀 귀속: V1TournamentReview gains a nullable `team_id` (+ V1Team
// relation and a (tournament_id, team_id) unique) so a tournament review belongs to the team
// rather than to whoever pressed the apply button — 팀장이 신청했으면 운영진이 후기를 쓸 수도,
// 우리 팀이 이미 썼는지 볼 수도 없었다. Same shape as the review re-pins above and unlike the
// HALFTIME/user_id ones, this does NOT touch the game domain — no v1_game_* model, enum, or
// relation changes; the guard fired only because it hashes the whole schema.prisma file. The
// column is nullable by design: the backfill leaves ambiguous legacy rows unmapped rather than
// guessing, and NULLs do not collide under the new unique (Postgres NULL-distinct). One new
// migration file backs it (20260813070000_v1_tournament_review_team_scope); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps its value.
// Recomputed with `shasum -a 256` against the file on this branch.
// Re-pinned for 라인업 기반 신원 연결: `V1IdentityLinkAction` gains `ROSTER_ASSERTED` and a new
// `V1UserRecordConsent` model lands. Unlike the 대회 후기 팀 귀속 re-pin above, this one *does*
// touch the game domain — the identity-link enum is read by `v1_guard_identity_event`, so the
// guard firing here is the intended signal, not incidental file-hash noise. The new action is
// additive and deliberately outside that trigger's `ATTESTED`/`EXPIRED` branch: roster
// attribution records a squad-list fact rather than a two-party attestation, so a player who is
// also the manager can be linked from their own lineup save. `V1GameParticipant.user_id` is in
// this diff too but is owned by 20260813190000_v1_game_participant_user_id (dev), not by this
// branch. Backing migration: 20260813120000_v1_roster_identity_link — verified by replaying the
// full chain against an empty database (`prisma migrate deploy`) plus a drift check
// (`prisma migrate diff --exit-code` → "No difference detected"). The bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps its value.
// Re-pinned for R4-a expand (리그를 통합 축에서 그리기): V1Tournament gains a nullable
// `regionId` + V1Region relation + `@@index([regionId, status])`. Like the theme-preference
// and post-event-review re-pins and unlike the HALFTIME one, this does NOT touch the game
// domain — no v1_game_* model, enum, or relation changes; the guard fired only because it
// hashes the whole schema.prisma file. It is additive and does not alter existing rows:
// the column is nullable precisely because pre-existing tournaments have no region, and
// making it NOT NULL would violate the expand rule (expand never rewrites existing rows).
// One new migration file backs it (20260831080000_v1_tournament_region_expand); the bound
// 20260729000100_v1_game_operations migration is untouched, so `migration` keeps its value.
// Recomputed with `shasum -a 256` against the file on this branch.
export const gameSchemaSourceManifest = {
  // 팀 라인업 재사용(2026-08-13)과 dev의 스키마 변경이 여기서 만났다. 두 브랜치가
  // 각자 자기 schema.prisma 해시를 못 박아 둔 탓에 이 값만 충돌했고, schema.prisma
  // 자체는 깨끗하게 병합됐다 — 그래서 아래 값은 어느 쪽 브랜치의 값도 아니라
  // **병합된 파일**에 `shasum -a 256`을 돌려 새로 계산한 것이다(이 파일의 기존
  // 재-pin 주석들이 따르는 관례 그대로). 이번 브랜치가 더한 것은 라인업 프리셋
  // 테이블 2개와 v1_team_memberships.jersey_number이고, 둘 다 새 마이그레이션
  // 파일로 들어가므로 바인딩된 20260729000100_v1_game_operations 마이그레이션은
  // 건드리지 않았다 — migration 해시가 그대로인 이유다.
  // 개인 어워드 icon_key는 game domain 밖의 nullable 컬럼이지만 이 guard는 전체
  // schema.prisma 바이트를 결속한다. 전용 20260815193000 migration의 빈 DB replay와
  // drift 검증을 통과한 스키마 해시로 재고정하며 game operations migration은 불변이다.
  // 대회 후기의 "팀당 1건" unique(@@unique([tournamentId, teamId]))를 뺐다. game domain 밖의
  // 제약이지만 이 guard 는 schema.prisma 전체 바이트를 결속하므로 여기서 걸린다 — 파일 해시
  // 노이즈이지 game operations 계약 변화가 아니다. 전용 마이그레이션
  // 20260817120000_v1_tournament_review_drop_team_unique 의 빈 DB replay + drift 검증을 통과한
  // 스키마로 재고정하며, 바인딩된 20260729000100_v1_game_operations 는 건드리지 않았다.
  // 2026-08-17 재핀: 리그전 통합 순위(V1TournamentOverallStanding) 신규 테이블 +
  // V1Tournament.minMatchesPerTeam + V1TournamentStanding.fairPlayPoints 추가.
  // 게임 도메인(V1Game*) 모델은 건드리지 않았고 전부 additive다.
  // 뒷받침 마이그레이션: 20260817000000_v1_tournament_league_format.
  // 이 값은 위 두 변경(dev 의 후기 unique 제거 + 이 브랜치의 리그전)이 **병합된 뒤**의
  // schema.prisma 에 `shasum -a 256` 을 돌려 재계산한 것이다 — 어느 한쪽 브랜치의 해시를
  // 그대로 가져오면 병합 결과와 달라 SOURCE_SNAPSHOT_DRIFT 로 CI 가 깨진다.
  // migration 해시는 양쪽 다 새 마이그레이션 파일만 추가했으므로 그대로다.
  // 2026-08-18 재핀: 대회 경기 기록 실명 표시 정책 뒤집기(F2 record-consent와 별개 스위치) --
  // V1UserProfile.tournamentRealNameVisible(Boolean, default false) 추가. game domain 밖의
  // 컬럼이지만 이 guard는 schema.prisma 전체 바이트를 결속하므로 여기서 걸린다 — 파일 해시
  // 노이즈이지 game operations 계약 변화가 아니다. 전용 마이그레이션
  // 20260818000000_v1_tournament_real_name_visibility 로 뒷받침되며, NOT NULL + DEFAULT
  // 추가라 양방향 롤링 배포에 안전하다. 바인딩된 20260729000100_v1_game_operations 는
  // 건드리지 않았으므로 migration 해시는 그대로다.
  // 2026-08-18 재핀: 경기 후기 4항목 채점 재설계(스펙 §4) -- enum 4종 신규
  // (V1PostEventReviewMetric/ScoringVersion/RiskRule/RiskFlagStatus), V1PostEventReviewStatus 에
  // flagged/archived 2값 추가, 모델 2개 신규(V1PostEventReviewMetricScore /
  // V1PostEventReviewRiskFlag), V1PostEventReview.scoringVersion, V1TeamTrustScore 및
  // V1UserReputationSummary 에 metric_* 컬럼 10개씩. 전부 additive 이고 game domain(V1Game*)
  // 모델은 한 줄도 건드리지 않았다 -- 이 guard 가 schema.prisma **전체 바이트**를 결속하기
  // 때문에 걸리는 것이지 game operations 계약이 바뀐 게 아니다. 뒷받침 마이그레이션은
  // 20260817010000_v1_post_event_review_scoring_redesign 이며, 바인딩된
  // 20260729000100_v1_game_operations 는 그대로라 migration 해시는 변하지 않는다.
  // 2026-08-18 재핀: 일반 리그 재명명의 **확장(expand) 단계** -- V1League / V1LeagueTeam
  // 신규 모델, V1LeagueState enum, V1TeamMatch.leagueId 신규 nullable 컬럼. 전부 additive 이고
  // 구 모델(V1TeamMatchSeries*)과 구 컬럼(seriesId)은 **그대로 살려 둔다** -- 롤링 배포 창에서
  // 구버전 컨테이너가 계속 그것을 읽기 때문이다(deploy-alpha.sh 가 migrate 를 컨테이너 교체보다
  // 먼저 돌린다). 구 이름 제거는 별도 릴리스(수축 단계)에서 한다.
  // game domain(V1Game*) 모델은 건드리지 않았다 -- 이 guard 가 schema.prisma 전체 바이트를
  // 결속하기 때문에 걸리는 것이지 game operations 계약이 바뀐 게 아니다. 뒷받침 마이그레이션은
  // 20260818120000_v1_league_expand 이며, 바인딩된 20260729000100_v1_game_operations 는
  // 그대로라 migration 해시는 변하지 않는다.
  // 2026-08-18 재핀: 리뷰 작성 가능 기간을 48시간 하드코딩에서 어드민 편집 설정으로 바꾸며
  // 싱글턴 모델 V1ReviewPolicySettings 1개를 신규 추가했다(reviewWindowHours 기본 168시간).
  // 순수 additive 이고 game domain(V1Game*) 모델·enum 은 한 줄도 건드리지 않았다 -- 이 guard 가
  // schema.prisma **전체 바이트**를 결속하기 때문에 걸리는 것이지 game operations 계약 변경이 아니다.
  // 뒷받침 마이그레이션은 20260818120000_v1_review_policy_settings 이며, 바인딩된
  // 20260729000100_v1_game_operations 는 그대로라 migration 해시는 변하지 않는다.
  // 위 두 재핀이 **병합된 뒤**의 schema.prisma 에 shasum 을 다시 돌려 계산한 값이다 --
  // 어느 한쪽 브랜치의 해시를 그대로 쓰면 병합 결과와 달라 SOURCE_SNAPSHOT_DRIFT 로 CI 가 깨진다.
  // 2026-08-19 재핀: 리그 재명명의 **수축(contract) 단계** -- 구 모델
  // V1TeamMatchSeries / V1TeamMatchSeriesTeam, enum V1TeamMatchSeriesState,
  // V1TeamMatch.seriesId 와 그 relation·인덱스를 제거했다. 이번엔 additive 가 아니라
  // **삭제**이며, 확장 단계(20260818120000_v1_league_expand)가 이미 배포돼 모든 컨테이너가
  // 신 이름만 읽는 상태에서만 안전하다. game domain(V1Game*) 모델은 건드리지 않았고
  // 바인딩된 20260729000100_v1_game_operations 도 그대로라 migration 해시는 변하지 않는다.
  // 뒷받침 마이그레이션: 20260819100000_v1_league_contract.
  // 2026-08-20 재핀: 대회 수상자 계정 연결을 위해 V1TournamentAward 에 nullable
  // recipientUserId relation/index를 추가했다. game domain 모델·바인딩된 game operations
  // migration은 바뀌지 않았으며 뒷받침 마이그레이션은
  // 20260820180000_v1_tournament_award_recipient_user 이다.
  // 2026-08-20 재핀: 팀 간 컨택 메시지(Phase 1) 스키마를 추가하면서 schema.prisma 가 바뀌었다.
  // 추가한 것: enum V1TeamContactStatus / V1TeamContactPolicy, model V1TeamContact /
  // V1TeamContactBlock, V1ChatRoom.teamContactId, V1Team.contactPolicy,
  // V1InquiryRelatedType.team_contact — 전부 additive 이고 game domain(V1Game*) 은 건드리지 않았다.
  // 이 guard 가 발동한 것은 schema.prisma 파일 전체 바이트를 결속하기 때문이며, game 도메인
  // 변경 때문이 아니다. 뒷받침 마이그레이션: 20260821000000_v1_team_contacts.
  // 바인딩된 20260729000100_v1_game_operations 는 그대로이므로 .migration 해시는 바뀌지 않았다.
  // 2026-08-20 재핀(Task 153): 리그 티어·시즌·승강 도입. 신규 모델 V1LeagueSeries /
  // V1LeaguePromotion 과 enum V1LeagueSeriesState / V1LeaguePromotionKind 를 추가하고,
  // V1League 에 nullable seriesId / tier / seasonNo 와 그 relation·인덱스를 붙였다.
  // 전부 additive 이며 삭제는 없다. game domain(V1Game*) 모델은 건드리지 않았고 바인딩된
  // 20260729000100_v1_game_operations 도 그대로라 migration 해시는 변하지 않는다.
  // 뒷받침 마이그레이션: 20260820210000_v1_league_tier_and_promotion.
  // (같은 PR 내 재핀: 리뷰 지적으로 리그 도메인 주석 한 줄을 고쳤다 — 단발 리그의
  //  tier/seasonNo 가 1 이 아니라 null 이라는 설명. 모델·필드 변경은 없다.)
  // 2026-08-21 병합 재핀: 위 두 재핀(팀 컨택 / 리그 티어)이 각자 자기 브랜치 기준 해시를
  // 넣어 둔 채 충돌했다. 아래 값은 **두 변경이 병합된 뒤**의 schema.prisma 에 shasum 을 다시
  // 돌려 계산한 것이다 — 어느 한쪽 브랜치의 해시를 그대로 쓰면 CI 가 깨진다(이 파일 상단
  // 2026-08-19 병합 재핀 주석과 같은 사유).
  // 2026-08-21 hotfix: V1TeamRecordFact.playedAt is backed by the
  // 20260821120000_v1_team_record_facts_played_at migration. The bound
  // game-operations migration itself remains unchanged.
  // 2026-08-21 재핀(병합): 두 변경이 각자 자기 브랜치 기준 해시를 넣어 둔 채 충돌했다.
  //
  // (1) 팀 간 컨택 메시지 Phase 2·3 — 신고 사유 구조화를 위해
  //     enum V1InquiryReportReason(spam/harassment/impersonation/inappropriate/other)과
  //     V1Inquiry.reportReason nullable 컬럼, @@index([reportReason, createdAt])를 추가했다.
  //     순수 additive(CREATE TYPE + ADD COLUMN nullable + CREATE INDEX).
  //     뒷받침 마이그레이션: 20260821165303_v1_inquiry_report_reason.
  // (2) V1League 목록 조회용 인덱스 둘 — @@index([regionId, state]),
  //     @@index([createdAt(sort: Desc), id(sort: Desc)]). 순수 CREATE INDEX.
  //     뒷받침 마이그레이션: 20260821100000_v1_league_list_indexes.
  //
  // 둘 다 game domain(V1Game*) 모델·enum 은 한 줄도 건드리지 않았다 — 이 guard 가
  // schema.prisma 전체 바이트를 결속하기 때문에 걸리는 것이지 game operations 계약이
  // 바뀐 게 아니다. 바인딩된 20260729000100_v1_game_operations 도 그대로라 .migration
  // 해시는 변하지 않는다.
  //
  // 아래 값은 **두 변경이 병합된 뒤**의 schema.prisma 에 sha256 을 다시 돌려 계산한 것이다 —
  // 어느 한쪽 브랜치의 해시를 그대로 쓰면 CI 가 깨진다(이 파일 위쪽 병합 재핀 주석과 같은 사유).
  //
  // 명단 검인(체크인) 재핀: `V1GameParticipant` 에 nullable `arrived_at` 컬럼 하나가 늘었다.
  // 위 두 재핀과 달리 이번엔 **game domain 모델을 실제로 건드린다**(V1GameParticipant) —
  // 다만 순수 additive 이고 기존 계약을 하나도 바꾸지 않는다: `started`(팀이 제출한 선발/후보
  // 계획)는 그대로 두고, "현장에서 도착을 확인한 사실"이라는 **다른 축**을 새 컬럼으로 더한다.
  // 둘을 한 컬럼으로 합치면 "선발로 제출됐는데 안 온 사람"(회고가 지목한 바로 그 상태)을
  // 표현할 수 없어 분리했다. NULL = 아직 확인 안 함이며 기존 행 백필은 없다(과거 경기를
  // 소급 검인할 수는 없다). v1_guard_identity_event 등 게임 도메인 트리거·불변식은 이 컬럼을
  // 읽지 않으므로 영향 없음. 뒷받침 마이그레이션:
  // 20260823130000_v1_game_participant_arrival_checkin (ADD COLUMN IF NOT EXISTS 1줄).
  // 바인딩된 20260729000100_v1_game_operations 는 그대로라 .migration 해시는 변하지 않는다.
  // 아래 값은 이 브랜치의 schema.prisma 에 `shasum -a 256` 을 다시 돌려 계산한 것이다.
  // 몰수·중단 종결 사유 재핀: `V1GameOutcomeReason` enum 신설 +
  // `V1GameResultRevision.outcome_reason` 컬럼(NOT NULL DEFAULT 'NORMAL').
  // **game domain 을 실제로 건드린다** — 결과 리비전은 이 guard 가 지키는 계약의 중심이다.
  // 다만 순수 additive 이고 기존 계약을 바꾸지 않는다: 기존 리비전은 전부 NORMAL 이 되며
  // 그것이 올바른 값이다(과거 경기를 소급해 몰수로 재분류할 수 없다). 점수 계산·이벤트
  // 집계·불변식(v1_guard_*)은 이 컬럼을 읽지 않는다 — "이 점수가 정상 경기의 결과가
  // 아니다"라는 표시일 뿐 점수를 대신 정하지 않는다(2026-08-23 사용자 결정 Q3: 표준
  // 스코어 자동 부여 대신 운영자 입력 + 사유 필수). 뒷받침 마이그레이션:
  // 20260823140000_v1_game_outcome_reason. 바인딩된 20260729000100_v1_game_operations 는
  // 그대로라 .migration 해시는 변하지 않는다.
  // 아래 값은 이 브랜치의 schema.prisma 에 `shasum -a 256` 을 다시 돌려 계산한 것이다.
  // (같은 브랜치 재핀) Copilot 리뷰 지적으로 사유 본문을 `reason` 재사용에서
  // 전용 `outcome_note` 컬럼으로 분리했다 — reason 은 정정·시스템 동기화 사유가 쓰는
  // 칸이라 후속 리비전이 덮어써서 몰수 사유가 조용히 사라진다. 여전히 순수 additive.
  //
  // (병합 재핀) 위 두 변경이 **모두 들어간 뒤**의 schema.prisma 해시다 — 어느 한쪽
  // 브랜치의 값을 그대로 쓰면 CI 가 깨진다(이 파일의 기존 병합 재핀 선례와 동일).
  // 카드 정지 규정값 재핀: `V1Tournament` 에 nullable `yellow_accumulation_limit`·
  // `red_card_suspension_matches` 두 컬럼이 늘었다. **game domain(V1Game*) 모델·enum 은
  // 한 줄도 건드리지 않았다** — 이 guard 가 schema.prisma 전체 바이트를 결속하기 때문에
  // 걸리는 것이지 game operations 계약이 바뀐 게 아니다(위 대회 후기 팀 귀속 재핀과 같은
  // 성격). 두 컬럼 모두 기본값 없는 nullable 이라 기존 대회는 전부 NULL(=규정 미적용)이고
  // 백필도 없다 — 값을 넣으면 이미 끝난 대회에 소급 적용돼 다수 선수가 출전정지로 뜬다.
  // 뒷받침 마이그레이션: 20260823150000_v1_tournament_card_suspension_rules.
  // 바인딩된 20260729000100_v1_game_operations 는 그대로라 .migration 해시는 변하지 않는다.
  // 아래 값은 이 브랜치의 schema.prisma 에 `shasum -a 256` 을 다시 돌려 계산한 것이다.
  //
  // (병합 재핀) 위 변경들이 **모두 들어간 뒤**의 schema.prisma 해시다 — 어느 한쪽
  // 브랜치의 값을 그대로 쓰면 CI 가 깨진다(이 파일의 기존 병합 재핀 선례와 동일).
  //
  // (병합 재핀) 위 변경들이 **모두 들어간 뒤**의 schema.prisma 해시다.
  // 2026-08-23 재핀 (Task 154 P0-2): `V1ParticipantIdentityLinkCurrent` 에
  // `@@index([userId], map: "v1_identity_link_current_user_id_idx")` 하나만 추가했다.
  // **게임 도메인 모델의 컬럼·관계는 건드리지 않았고**, 인덱스 추가라 순수 additive 다
  // (기존 행·쿼리 결과가 달라지지 않는다). 뒷받침 마이그레이션:
  // 20260823120000_v1_identity_link_current_user_id_index — CREATE INDEX IF NOT EXISTS 로
  // idempotent 하게 작성했다. 바인딩된 20260729000100_v1_game_operations 는 그대로이므로
  // `migration` 값은 유지한다.
  //
  // 병합 재핀: 위 두 변경(도착 검인 컬럼 · 신원연결 userId 인덱스)이 같은 schema.prisma
  // 안에서 만난다. 어느 한쪽 브랜치의 해시를 그대로 쓰면 CI 가 깨지므로, **병합된 뒤의**
  // 파일에 sha256 을 다시 돌려 계산한 값이다.
  //
  // (병합 재핀) 위 변경들이 **모두 들어간 뒤**의 schema.prisma 해시다. 한쪽 브랜치의
  // 값을 그대로 쓰면 CI 가 깨진다 — 이 파일에 쌓인 병합 재핀 선례와 같은 처리다.
  //
  // (병합 재핀) 위 변경들이 모두 들어간 뒤의 schema.prisma 해시다.
  //
  // 2026-08-24 재핀 (팀 컨택 신고 조치 Task 1): `V1Inquiry` 에 nullable
  // `reportedTeamId`(`reported_team_id`) 컬럼과 `V1Team` 을 향한 `reportedTeam` 관계
  // (`@relation("V1InquiryReportedTeam")`, onDelete: SetNull), `@@index([reportedTeamId,
  // createdAt])` 를 추가했다. `V1Team` 에는 Prisma 가 요구하는 역방향 배열
  // `reportedInquiries V1Inquiry[]` 만 늘었다 — 새 컬럼도 새 FK 도 아니다. 순수 additive
  // (ADD COLUMN nullable + ADD CONSTRAINT ... ON DELETE SET NULL + CREATE INDEX)이고
  // **game domain(V1Game*) 모델·enum 은 한 줄도 건드리지 않았다** — 이 guard 가
  // schema.prisma 전체 바이트를 결속하기 때문에 걸리는 것이지 game operations 계약이
  // 바뀐 게 아니다(위 대회 후기 팀 귀속·카드 정지 규정값 재핀과 같은 성격). 팀이 삭제돼도
  // 신고 기록은 감사 이력으로 남아야 하므로 Cascade 대신 SetNull 을 썼다. 뒷받침
  // 마이그레이션: `20260824100000_v1_inquiry_reported_team`(스키마 확장) +
  // `20260824100100_v1_inquiry_reported_team_backfill`(기존 신고 행의 대상 팀을
  // 컨택의 두 팀 중 신고자가 속하지 않은 쪽으로 계산해 채움; 판정 불가 행은 NULL 유지).
  // 바인딩된 20260729000100_v1_game_operations 는 그대로라 `.migration` 해시는 변하지
  // 않는다. 아래 값은 이 브랜치의 schema.prisma 에 `shasum -a 256` 을 다시 돌려 계산한 것이다.
  // 2026-08-24 재핀: 선수 카드(Task 155)의 V1UserProfile.player_card_hidden 추가.
  // game domain(V1Game*) 밖의 nullable 아닌 boolean 기본값 컬럼이지만, 이 guard 는
  // schema.prisma **전체 바이트**를 결속하므로 여기서 걸린다 -- 파일 해시 노이즈이지
  // game operations 계약 변화가 아니다. 전용 마이그레이션
  // 20260824120000_v1_player_card_hidden 이 뒷받침하며, 바인딩된
  // 20260729000100_v1_game_operations 는 건드리지 않았다(migration 해시 불변).
  // 2026-08-24 재핀 (병합): 이 머지에는 두 갈래의 additive 변경이 함께 들어 있다.
  // ① dev 쪽 — 선수 카드 모양(v1_user_profiles.player_card_shape) 컬럼 1개
  //   (마이그레이션 20260824170000_v1_player_card_shape).
  // ② 이 브랜치(D2) — `V1LeagueMatchDispute` 모델 신규(enum 2종 포함, 순수
  //   CREATE TABLE/TYPE/INDEX, 참조 컬럼은 FK 없는 평문이라 기존 모델은 한 줄도
  //   변경 없음. 마이그레이션 20260824130000_v1_league_match_disputes).
  // 둘 다 game domain(V1Game*) 모델·enum 을 건드리지 않는다 — 이 guard 가
  // schema.prisma 전체 바이트를 결속하기 때문에 걸리는 것이지 game operations 계약이
  // 바뀐 게 아니다. 바인딩된 20260729000100_v1_game_operations 는 그대로다(migration
  // 해시 불변). 아래 값은 병합된 schema.prisma 에 shasum -a 256 을 돌려 계산했다.
  // 재핀(2026-08-25): `V1TeamMatchVideo` 모델 신규 — 리그 대진(팀매치) 경기 영상 저장.
  // 순수 additive CREATE TABLE/INDEX/FK(v1_team_matches 로의 CASCADE FK 하나), 기존
  // 모델은 V1TeamMatch 에 역참조 relation 필드 `videos` 한 줄 추가뿐이라 컬럼 변화 없음.
  // game domain(V1Game*) 모델·enum 은 건드리지 않는다. 마이그레이션
  // 20260825070000_v1_team_match_videos. 바인딩된 20260729000100_v1_game_operations 는
  // 그대로다(migration 해시 불변). 아래 값은 shasum -a 256 으로 계산했다.
  // 2026-08-28 재핀: Android FCM 설치를 저장하는 V1PushDevice 모델과 user 역관계,
  // platform/environment enum을 추가했다. game operations 모델·enum은 바뀌지 않았고
  // 전용 additive migration 20260828000000_add_v1_push_devices가 뒷받침한다. 이 guard가
  // schema.prisma 전체 bytes를 결속하므로 schema hash만 현재 committed LF bytes로 재핀한다.
  // Task 156 follow-up: push delivery success metadata changed the complete schema snapshot only.
  // The bound game-operations migration below remains byte-for-byte unchanged.
  //
  // 재핀(2026-08-29): 대회·리그 통합 R1 expand.
  // - 무엇이 바뀌었나: enum `V1CompetitionKind`/`V1CompetitionEntrySource` 신규,
  //   `V1Tournament` 에 kind/seriesId/tier/seasonNo + 시리즈 FK + (seriesId, seasonNo, tier)
  //   유니크, `V1TournamentRegistration` 에 entrySource/adjustmentNote, 전술보드 모델
  //   `V1TeamTacticsBoard`/`V1TeamTacticsBoardEntry` 신규, `V1LeagueSeries`·`V1Team` 에
  //   역참조 배열 한 줄씩.
  // - game domain 을 건드리나: **컬럼·제약은 건드리지 않는다.** 두 곳만 닿는다 —
  //   `V1GameSourceType` 에 값 2개 추가(COMPETITION_FIXTURE·FRIENDLY_MATCH), 그리고
  //   `V1Game`/`V1GameSide` 에 전술보드 역참조 필드 한 줄씩(테이블 형태 변화 없음).
  //   이 릴리스에는 새 enum 값을 읽거나 쓰는 코드가 없다 — 소스 승격은 R3 다.
  // - additive 인가: 그렇다. 새 컬럼은 전부 nullable(kind/entrySource 는 DEFAULT 로 기존
  //   행이 채워지지만 컬럼 자체는 nullable 로 남는다), rename·데이터 이동·NOT NULL 승격
  //   없음. 새 유니크 인덱스의 세 컬럼은 같은 마이그레이션에서 추가된 nullable 컬럼이라
  //   기존 행은 전부 NULL 이고 Postgres 는 NULL 끼리 충돌로 보지 않는다.
  // - 어느 마이그레이션이 뒷받침하나: 신규 파일
  //   20260829000000_v1_competition_expand. 바인딩된 20260729000100_v1_game_operations
  //   는 손대지 않았으므로 아래 `migration` 핀은 그대로다.
  //
  // [D14 재핀 2026-08-30]
  // - 무엇이 바뀌었나: `V1UserSportPreference` 에 nullable 컬럼 두 개
  //   (`preferred_position`, `secondary_preferred_position`) 추가. 종목별 선호 포지션
  //   (주/부)이고 사람 축에 둔다 — 한 번 정하면 모든 대회·리그에 자동 적용된다.
  // - 게임 스키마와 무관한가: 그렇다. `V1Game`·`V1GameSide`·`V1GameLineup`·
  //   `V1GameParticipant` 어느 것도 손대지 않았다. 이 핀이 게임 계약을 지키는 것인데
  //   그 계약 자체는 변하지 않았고, 해시가 파일 전체를 대상으로 하기 때문에 재핀한다.
  // - additive 인가: 그렇다. 두 컬럼 모두 nullable 이고 백필하지 않는다 —
  //   기존 행은 전부 NULL 이며 그것이 정상 상태다(미설정 = 카드 포지션 미상).
  //   rename·데이터 이동·NOT NULL 승격 없음.
  // - 어느 마이그레이션이 뒷받침하나: 신규 파일 20260830000000_v1_preferred_position.
  //   바인딩된 20260729000100_v1_game_operations 는 손대지 않았으므로 `migration` 핀은
  //   그대로다.
  //
  // 값은 `shasum -a 256 apps/v1_api/prisma/schema.prisma` 로 계산했다.
  // 2026-08-31 재핀: APNs 게이트웨이를 기기 속성으로 옮기면서 V1ApnsEnvironment enum 과
  // V1PushDevice.apns_environment(nullable) 이 추가됐다. **게임 도메인 밖이다** — v1_game_*
  // 모델·enum·relation 을 하나도 건드리지 않았고, 이 guard 가 schema.prisma 전체 바이트를
  // 결속하기 때문에 걸린 파일 해시 노이즈다(위 후기·어워드 재핀들과 같은 종류).
  // 배경: TestFlight 빌드는 production 서명이라 production APNs 토큰을 받는데 alpha 서버가
  // sandbox 로 보내면 Apple 이 BadDeviceToken 을 돌려주고 서버가 그 기기 등록을 폐기한다.
  // 그래서 게이트웨이를 배포 환경이 아니라 토큰의 속성으로 옮겼다.
  // 뒷받침 마이그레이션: 20260831000000_v1_apns_environment (CREATE TYPE + ADD COLUMN 뿐,
  // backfill 없음). 바인딩된 20260729000100_v1_game_operations 는 건드리지 않았으므로
  // migration 해시는 그대로다. 이 브랜치의 파일에 `shasum -a 256` 을 돌려 새로 계산했다.
  // 2026-09-02 재핀 (Task 163 BE-3): V1GameParticipant.started 의 `///` 주석만 바뀌었다.
  // (리뷰 반영으로 한 번 더 재핀 — 첫 문안에 되감은 BE-2 설계(kickoff 이 전술보드를 읽어
  //  선발을 정한다)가 남아 있었다. 정본 §3 은 그 경로를 폐기했으므로 문안을 바로잡았다.)
  // 모델·필드·enum·relation·index 는 **하나도** 달라지지 않았다 — 그 주석이 "team-match 는
  // 이 컬럼과 무관하게 position='BENCH' 관례를 쓴다" 고 적고 있었는데 그게 이번에 사실이
  // 아니게 됐다. 스키마가 옛 관례를 권위 있게 서술한 채 남으면 다음 사람이 사라진 센티널을
  // 다시 만든다. 데이터 이동은 별도 마이그레이션 파일
  // (20260902000000_v1_lineup_bench_to_started, UPDATE 한 줄)이고 바인딩된
  // 20260729000100_v1_game_operations 는 건드리지 않았으므로 migration 해시는 그대로다.
  // 2026-09-03 재핀 (Task 166 contract): `V1GameResultRevisionState` 에서
  // `SUPPLEMENT_REQUESTED`·`REJECTED` 두 값을 뺐다 — 정본 §4 가 "결과는 보내기 → 어드민
  // 확인 한 단계" 로 확정하면서 그 둘로 들어가는 명령이 사라졌고(expand 단계), 이 contract
  // 단계에서 남은 행을 옮긴 뒤 값을 지운다. 그 두 값 말고 모델·필드·relation·index 는
  // 하나도 달라지지 않았다. 데이터 이동과 타입 교체는 별도 마이그레이션 파일
  // (20260903150000_v1_result_revision_drop_review_states)이고 바인딩된
  // 20260729000100_v1_game_operations 는 건드리지 않았으므로 migration 해시는 그대로다.
  // 이 브랜치의 파일에 sha256 을 다시 돌려 계산한 값이다.
  // 2026-09-03 재핀 (Task 164 BE-4b): `V1TournamentRegistration.roster_auto_confirmed_at`
  // (nullable DateTime) 하나가 추가됐다 — D10 시즌 시작 자동 명단 확정의 표식이다.
  // **게임 도메인 밖이다**: v1_game_* 모델·enum·relation 을 하나도 건드리지 않았고, 이
  // guard 가 schema.prisma **전체 바이트**를 결속하기 때문에 걸린 파일 해시 노이즈다
  // (위 APNs·후기 재핀들과 같은 종류).
  // 뒷받침 마이그레이션: 20260903120000_v1_registration_roster_auto_confirmed
  // (ADD COLUMN 한 줄, 백필 없음 — 기존 행은 NULL 이 곧 "수동 확정" 이라는 사실이다).
  // 바인딩된 20260729000100_v1_game_operations 는 건드리지 않았으므로 migration 해시는
  // 그대로다. 이 브랜치의 파일에 `shasum -a 256` 을 돌려 새로 계산했다.
  // 2026-09-03 재핀 (병합): 위 BE-4b 컬럼 추가와 아래 이의 모델 제거가 **한 파일에 함께**
  // 들어 있다. 어느 한쪽 브랜치의 해시를 그대로 쓰면 병합 결과와 달라 SOURCE_SNAPSHOT_DRIFT
  // 로 CI 가 깨진다 — 아래 값은 **병합된** schema.prisma 에 shasum 을 다시 돌려 계산했다.
  //
  // 2026-09-03 재핀 (Task 166 dispute drop): `V1LeagueMatchDispute` 모델과 enum 2종을
  // **제거**했다. 정본 §4 가 이의 경로를 없앴고 expand 단계(#999)가 API·서비스·화면·알림을
  // 이미 걷어내 이 테이블을 읽거나 쓰는 코드가 0 이다. 그 모델은 FK 관계가 없는 독립
  // 테이블이었으므로 제거해도 다른 모델은 한 줄도 달라지지 않는다 — game domain(V1Game*)
  // 도 그대로다. 이 guard 가 schema.prisma **전체 바이트**를 결속하기 때문에 걸리는 것이지
  // game operations 계약이 바뀐 게 아니다. 바인딩된 20260729000100_v1_game_operations 는
  // 건드리지 않았으므로 migration 해시는 불변이다. 아래 값은 이 브랜치의 schema.prisma 에
  // shasum -a 256 을 돌려 계산했다.
  // 2026-09-04 재핀 (병합): 위 BE-4b 컬럼 추가 · 결과 상태 enum 값 제거(#1004) · 아래 리그
  // 테이블 제거가 **한 파일에 함께**
  // 들어 있다. 어느 한쪽 브랜치의 해시를 그대로 쓰면 병합 결과와 달라 SOURCE_SNAPSHOT_DRIFT
  // 로 CI 가 깨진다 — 아래 값은 **병합된** schema.prisma 에 shasum 을 다시 돌려 계산했다.
  //
  // 2026-09-03 재핀 (Task 164 BE-5 drop): `V1League`·`V1LeagueTeam` 모델과 `V1LeagueState`
  // enum 을 **제거**했다. 리그는 통합 축(`V1Tournament(kind='regular_league')` +
  // `V1TournamentRegistration`)이 정본이 됐고, 재배선(#1005)이 읽기를, 이 브랜치가 쓰기와
  // 시드를 옮겼다. `V1TeamMatch.league`·`V1LeaguePromotion.fromLeague` 두 relation 은
  // `V1Tournament` 로 재타깃했다(id 가 두 축에서 같아 컬럼 값은 그대로다).
  //
  // **game domain(V1Game*) 은 한 줄도 달라지지 않았다** — 이 guard 가 schema.prisma 전체
  // 바이트를 결속하기 때문에 걸리는 것이지 game operations 계약이 바뀐 게 아니다. 바인딩된
  // 20260729000100_v1_game_operations 는 건드리지 않았으므로 migration 해시는 불변이다.
  // 2026-09-04 재핀(Task 167): 대회 참가 명단에 등번호 —
  // `V1TournamentPlayer.jerseyNumber`(Int?, nullable) 한 컬럼과 그 옆 설명 주석뿐이다.
  // 정본 §3 "명단은 등번호와 이름" 을 실제 컬럼으로 만든 것이고, 전부 additive 라
  // 기존 행은 NULL 로 남는다. 유일성은 부분 unique 인덱스로 마이그레이션 SQL 에만 있다
  // (Prisma 스키마로는 부분 인덱스를 표현할 수 없다).
  //
  // **game domain(V1Game*) 은 한 줄도 달라지지 않았다** — 이 guard 가 schema.prisma 전체
  // 바이트를 결속하기 때문에 걸리는 것이지 game operations 계약이 바뀐 게 아니다. 바인딩된
  // 20260729000100_v1_game_operations 는 건드리지 않았으므로 migration 해시는 불변이다.
  //
  // 2026-09-07 재핀(Apple 로그인): `enum V1AuthProvider` 에 값 `apple` **한 줄**이 늘었다.
  // 스키마 전체 대비 diff 가 그 한 줄뿐임을 확인했다 —
  // `diff <(git show origin/dev:apps/v1_api/prisma/schema.prisma) apps/v1_api/prisma/schema.prisma`
  // 가 `45a46 > apple` 만 낸다. Postgres enum 에 값을 더하는 것이라 기존 행·컬럼은 그대로다.
  // 뒷받침 마이그레이션: 20260904150000_v1_auth_provider_apple (ADD VALUE IF NOT EXISTS).
  //
  // **game domain(V1Game*) 은 한 줄도 달라지지 않았다** — 이 guard 가 schema.prisma 전체
  // 바이트를 결속하기 때문에 걸리는 것이지 game operations 계약이 바뀐 게 아니다. 바인딩된
  // 20260729000100_v1_game_operations 는 건드리지 않았으므로 migration 해시는 불변이다.
  //
  // 이 값은 **`origin/dev` 를 흡수한 뒤의** schema.prisma 로 재계산했다(게이트와 같은 방식 —
  // CRLF→LF 정규화 후 sha256). 흡수 전 해시를 그대로 쓰면 병합 결과와 달라 그대로 다시 깨진다.
  //
  // 2026-09-14 재핀 (Task 168 M11 수렴): Stage A 호환 스키마를 최종 post-M11 스키마로
  // 교체했다 — 퇴역 5모델·2enum·3연결(`@ignore` 였던 `V1TournamentFixture*`)이 파일에서
  // 완전히 사라졌다. game domain(V1Game*)은 필드 하나 안 바뀌었다(연결 필드 제거만).
  // `schema.stage-a.prisma`는 이제 없다 — 최종 스키마 하나만 남는다.
  // 2026-09-21 Task 149: additive V1TeamMatch.platformManaged provenance only.
  // Game models and the bound game-operations migration are unchanged. Re-pinned
  // normalized full-schema bytes after the admin team-match migration.
  // 2026-09-22 Task 172: additive shared record/history tables + V1Game relation.
  // The historical game-operations migration is unchanged; migration replay has no schema drift.
  // 2026-09-26: additive nullable V1AuthIdentity.providerRefreshTokenCiphertext (Apple token
  // revoke), backed by 20260926090000_v1_auth_identity_apple_refresh_token. No game model changed.
  // 2026-09-27: additive V1SiteInfoSettings singleton table (public business info), backed by
  // 20260927090000_v1_site_info_settings, and additive V1InquiryCategory values
  // tournament_hosting/partnership, backed by 20260927100000_v1_inquiry_public_categories.
  // No game model changed.
  // 2026-09-27: guestInquiryRetentionDays Int + nullable V1Inquiry.guestRetentionDays/purgedAt/purgedByAdminUserId, in the same two migrations.
  // 2026-09-28 Task 179: additive V1GameRosterAdjustment + V1TeamMemberUnavailability tables
  // (20260928090000_v1_game_roster_adjustments) and back-relation fields on V1Game/V1GameSide/
  // V1Team/V1User. No existing column, constraint or index changed; the bound game-operations
  // migration is unchanged. Same day: the unavailability actorRole doc comment dropped STAFF (comment only).
  // 2026-09-29: task renumbered 176 -> 178 (dev took 176); schema.prisma comments only, no model change.
  // 2026-09-29 Task 179 (same unreleased migration, edited): V1GameRosterAdjustment gains teamId (+ team FK,
  // V1Team back-relation) and revokedByRole; the active partial unique key now includes team_id. No game model changed.
  // 2026-09-29: task renumbered 178 -> 179 (dev took 178 as well); schema.prisma comments only.
  // 2026-09-30 Task 149: additive platform review source and nullable unique scope key.
  // Existing game models and bound historical migration remain unchanged.
  // 2026-10-01 Task 181: additive chat image message (enum value + nullable attachment FK).
  // Existing game models and bound historical migration remain unchanged.
  // 2026-10-01 Task 181 ②: additive chat share card (enum value + nullable JSONB column), merged with dev's match proceed-confirmation change.
  // 2026-10-01 Task 181 ③: additive chat file message (enum values + nullable original_name).
  // 2026-10-01 Task 180 G12: additive V1TeamInviteLink table (+ V1Team/V1User back-relations) backed by
  // 20261001210000_v1_team_invite_links. No game model changed; bound historical migration unchanged.
  // 2026-10-01 merge: dev's Task 181 ②③ + this branch's Task 180 G12, re-pinned on the merged file.
  // 2026-10-01 Task 180 W4-V8: V1TeamInvitation @@unique([teamId, invitedUserId]) -> @@index (one row per invite);
  // the pending-only partial unique lives in 20261001220000_v1_team_invitation_history SQL. No game model changed.
  // 2026-10-04 Task 149: nullable V1TeamMatch.listImageUrl; game models and bound migration unchanged.
  // 2026-10-05: additive round12/quarter enum values + group-team isBye, backed by
  // the round12 migration. Full migration replay and zero schema drift passed;
  // no V1Game model or bound historical game-operations migration changed.
  // 2026-10-07: additive V1Tournament.isPublic backed by
  // 20261007120000_v1_tournament_public_visibility. Game models and the bound
  // historical game-operations migration are unchanged; re-pin the schema bytes only.
  // 2026-10-08: additive league hold (V1TournamentStatus.on_hold + held_from_status/held_from_public)
  // backed by 20261008090000_v1_league_hold. Game models and the bound historical
  // game-operations migration are unchanged; re-pin the schema bytes only.
  // 2026-10-08: additive V1Tournament.entryFeeConfiguredAt backed by
  // 20261008100000_v1_league_entry_fee_configured. Game models and the bound historical
  // game-operations migration are unchanged; re-pin the schema bytes only.
  // 2026-10-09: additive V1TournamentSlot + V1TeamMatch.homeSlotId/awaySlotId + the round16
  // group phase value, all backed by 20261009090000_v1_tournament_slots. Game models and the bound historical
  // game-operations migration are unchanged; re-pin the schema bytes only.
  // 2026-10-10: additive place snapshot columns (V1Match/V1TeamMatch place_latitude/longitude/
  // provider/provider_id, V1Tournament venue_address/provider/provider_id) backed by
  // 20261010090000_v1_place_snapshots. Game models and the bound historical game-operations
  // migration are unchanged; re-pin the schema bytes only.
  // 2026-10-11: additive V1TournamentRegistration.adminCancelReason/cancelOutcome columns backed by
  // the MD-QA #78 migration. Game models and the bound historical game-operations migration are
  // unchanged; re-pin the schema bytes only.
  // 2026-10-11: additive V1OnboardingStatus value social_profile_deferred (MD-QA #125 migration). Game
  // models and the bound historical game-operations migration are unchanged; re-pin the schema bytes only.
  // 2026-10-13: V1Tournament.maxPlayers nullable (null = unlimited roster) + additive plannedFixtureCount backed by
  // 20261013100000_league_roster_limit_planned_fixtures. Game models and the bound historical game-operations
  // migration are unchanged; re-pin the schema bytes only.
  // 2026-10-14: additive V1TournamentField.placeSnapshot and 20261014000100_v1_competition_field_places.
  // 2026-10-14 Task 20261082: additive V1GameRosterRole + back-relations, backed by
  // 20261014180000_v1_game_roster_goalkeepers. Existing game columns and bound historical migration unchanged.
  // Re-pin the combined committed LF schema, retaining both additive migrations.
  // 2026-10-15 MD-QA #145: additive nullable V1Tournament.maxTeams backed by
  // 20261015180000_v1_league_optional_team_capacity. Re-pin LF schema bytes only;
  // game models and the bound historical migration are unchanged. DB replay awaits CI.
  // 2026-10-16: nullable V1Tournament.listImageUrl, backed by
  // 20261016070000_league_list_image. Historical game migration stays unchanged.
  // Combined with PR #1957 nullable V1TournamentSlot.byeSortOrder.
  // 2026-10-17: additive V1Match.isOnline backed by
  // 20261017100000_v1_match_online_classification. Game operations migration is unchanged.
  // 2026-10-18: additive V1Tournament.requiresExplicitStart; historical game migration unchanged.
  // 2026-10-21: additive V1LoginAttempt, V1LoginStepUpChallenge, V1SecurityAnomaly (+ V1User back-relation),
  // backed by 20261021120000_login_step_up. No game model changes; historical game migration unchanged.
  // 2026-10-22: additive show_detail_image boolean default true; historical game migration unchanged.
  // 2026-10-22: additive V1User.session_epoch integer default 0 (20261022120000_user_session_epoch); historical game migration unchanged.
  // 2026-10-27: additive round64/round32 and bracket draft fields. LF migration replay + drift passed.
  // 2026-10-28: six-team mode adds tournament fields only; historical game migration unchanged.
  // 2026-10-29: additive v1_tournament_stage_period_settings + group/match period override columns; historical game migration unchanged.
  // 2026-11-01: additive V1VerificationToken.purpose enum (20261101090000_v1_verification_token_purpose); historical game migration unchanged.
  // 2026-11-02: add V1User.signupEmailLoginRequired; historical game migration is unchanged.
  // 2026-11-03: additive V1Tournament.previousLeagueId; historical game migration unchanged.
  // 2026-11-06: partial unique v1_auth_identities (user_id, provider) WHERE status = 'active' (20261106120000_v1_auth_identity_provider_active_unique); historical game migration unchanged.
  // 2026-11-06: additive V1VerificationPurpose.email_change (20261106180000_v1_verification_purpose_email_change); historical game migration unchanged.
  // 2026-11-08: additive v1_ad_campaigns + v1_ad_campaign_daily_stats and V1ContentAsset.adCampaignId (20261108130000_v1_ad_campaigns); historical game migration unchanged.
  // 2026-11-09: stagePlan/stage keys/entry scope with legacy-preserving unique replacement; historical game migration unchanged.
  // 2026-11-10: game domain change (MD-QA #187) — additive V1GameEventType.TIME_CORRECTION and nullable
  // V1GameEvent.correctsEventId + (game_id, corrects_event_id) index + guard trigger
  // (20261110090000_v1_game_event_time_correction). Append-only: no existing column changes; historical game migration unchanged.
  // 2026-11-11: tournament player eligibility evidence (MD-QA #192, 20261111090000); historical game migration unchanged.
  // 2026-11-12: stage tie-break settings + six-team direct-final order (MD-QA #186, 20261111180000); historical game migration unchanged.
  // 2026-11-12: additive V1TournamentScheduleTime; historical game migration unchanged.
  // 2026-11-20: additive V1TeamInternalMatch* tables (team-internal matches, 20261120000100); historical game migration unchanged.
  // 2026-11-20: additive V1TeamProfile.membershipFee (20261120100000_v1_team_membership_fee); historical game migration unchanged.
  // 2026-11-23: additive V1AccessToken (20261123090000_v1_access_tokens); historical game migration unchanged.
  // 2026-11-27: additive V1Tournament.teamFoulThreshold (20261127090000_v1_tournament_team_foul_threshold); historical game migration unchanged.
  // 2026-11-28: additive V1WidgetLiveActivity (20261128090000_v1_widget_live_activities); historical game migration unchanged.
  // 2026-11-28: additive V1Tournament.showTeamFouls + V1TeamMatch.teamFoulThreshold (20261128100000_v1_team_foul_public_display); historical game migration unchanged.
  // 2026-11-29: V1Tournament.parkingInfo DB default dropped (20261129090000_v1_tournament_parking_info_drop_default); historical game migration unchanged.
  // 2026-11-30: additive V1SmsDailySendCount + V1SmsSendCapScope (20261130090000_v1_sms_daily_send_cap); historical game migration unchanged.
  // 2026-11-30: V1Tournament.showTeamFouls DB default TRUE -> FALSE (20261130100000_v1_team_foul_display_default_off); historical game migration unchanged.
  // 2026-12-07: additive V1TournamentGroupPhase.round128 (20261207090000_v1_tournament_group_phase_round128); historical game migration unchanged.
  // 2026-12-07: additive V1TeamDuesSetting (20261207100000_v1_team_dues_settings); historical game migration unchanged.
  // 2026-12-07: additive V1TeamRecruitment (20261207110000_v1_team_recruitments); historical game migration unchanged.
  // 2026-12-07: additive V1Tournament.scoreboardDisplayOptions (20261207140000_v1_tournament_scoreboard_display_options); historical game migration unchanged.
  // 2026-12-07: additive V1TeamDuesCharge + V1TeamDuesBill (20261207150000_v1_team_dues_bills); historical game migration unchanged.
  // 2026-12-15: additive V1Venue, V1VenueCourt, V1VenueOpenTime, V1VenueBooking (20261215120000_venue_rental_admin); historical game migration unchanged.
  // 2026-12-16: additive V1VenueOpenTime.priceWon, V1VenueBooking phone columns, nullable bookerUserId (20261216210000_venue_time_price_phone_booking); historical game migration unchanged.
  // 2026-12-16: drop V1TeamDuesSetting + V1TeamDuesCharge + V1TeamDuesBill (20261216090000_v1_drop_team_dues); historical game migration unchanged.
  // 2026-12-18: additive V1ScheduleVisibility enum value PRIVATE (20261218090000_v1_schedule_visibility_private); historical game migration unchanged.
  // 2026-12-18: additive V1Team.recordsVisible (20261218120000_v1_team_records_visible); historical game migration unchanged.
  // 2026-12-19: additive V1Notification.pushOpenedAt (20261219120000_v1_notification_push_opened_at); historical game migration unchanged.
  // 2026-12-19: additive V1UserDailyActivity + V1DailyMetric, v1_tournament_registrations/v1_notifications created_at indexes (20261219150000_v1_daily_activity_metrics); historical game migration unchanged.
  // 2026-12-19: additive V1MarketingConsentEvent + V1NotificationPreference marketing consent columns (20261219170000_v1_marketing_consent_records); historical game migration unchanged.
  // 2026-12-19: additive V1PushCampaign + V1Notification.pushCampaignId (20261219160000_v1_push_campaigns); historical game migration unchanged.
  // 2026-12-20: additive V1Notification.alimtalkAttemptedAt + alimtalkResultCode (20261220090000_v1_notification_alimtalk); historical game migration unchanged.
  // 2026-12-20: additive V1TeamRecruitment.ageGroups (20261220100000_v1_team_recruitment_age_groups); historical game migration unchanged.
  // 2026-12-20: additive V1PolicyNoticeAcknowledgement (20261220120000_v1_policy_notice_acknowledgements); historical game migration unchanged.
  // 2026-12-20: additive v1_notifications (recipient_user_id, created_at DESC) index (20261220150000_v1_notification_recipient_created_at_idx); historical game migration unchanged.
  // 2026-12-20: V1ChatMessage index (chat_room_id, sent_at) widened to (chat_room_id, sent_at, id) (20261220140000_v1_chat_messages_room_sent_id_index); index only, historical game migration unchanged.
  // 2026-12-20: additive V1ChatMessage.clientMessageId + (sender_user_id, client_message_id) unique, redundant (sender_user_id) index dropped (20261220180000_v1_chat_message_client_message_id); historical game migration unchanged.
  // 2026-12-20: additive V1Notification.mergedCount + pushDueAt (+ index) + pushedMergedCount + pushInFlightUntil (20261220170000_v1_notification_chat_merge, 20261220190000_v1_notification_chat_pushed, 20261221090000_v1_notification_chat_push_lease); historical game migration unchanged.
  // 2026-12-21: additive V1InquiryRelatedType value 'review' (20261221100000_v1_inquiry_related_type_review); historical game migration unchanged.
  // 2026-12-21: V1TeamInviteLink.expiresAt made nullable (null = no expiry) (20261221120000_v1_team_invite_link_no_expiry); historical game migration unchanged.
  // 2026-12-21: additive V1TeamInternalMatch.scheduleId + formedAt (20261221130000_v1_team_internal_match_attendance_vote); historical game migration unchanged.
  // 2026-12-22: additive V1TournamentAward.teamId + (team_id) index + FK (20261222090000_v1_tournament_award_team_id); historical game migration unchanged.
  // 2026-12-23: additive V1TeamRecruitment.gender nullable column (20261223100000_v1_team_recruitment_gender); M11 remains unchanged.
  // 2026-12-24: additive place_* nullable columns on V1TeamSchedule and V1TeamInternalMatch (20261224000000_v1_schedule_place); historical game migration unchanged.
  // 2026-12-24: additive place_* nullable columns on V1TeamProfile (20261224120000_v1_team_home_place); historical game migration unchanged.
  // 2026-12-24: additive V1ScheduleAttendance.source (V1AttendanceSource) (20261224180000_v1_attendance_source); historical game migration unchanged.
  // 2026-12-24: additive V1ScheduleAttendance.absenceId + before_absence_* and V1AttendanceSource value ABSENCE (20261224190000_v1_attendance_absence); historical game migration unchanged.
  // 2026-12-29: additive V1TeamSchedule.hiddenAt nullable column (20261229120000_v1_team_schedule_hidden); historical game migration unchanged.
  // 2026-12-31: additive nullable V1Tournament.substitutionRules + V1Game.substitutionRules (20261231100000_v1_substitution_rules); historical game migration unchanged.
  // 2026-12-31: additive V1Venue.nearbyStation/nearbyParking/ad*, V1Team.homeVenueId, V1VenueReview (20261231120000_v1_rental_parity); historical game migration unchanged.
  // 2027-01-02: additive 12 composite B-tree admin perf indexes (20270102120000_v1_admin_perf_indexes); historical game migration unchanged.
  schema: '9f362c7d3fba91a088f13b218651b7d557c015b9e94bd919a34e00ff86101081',
  migration: '6bd7fae42e9ee7debff71d26f7252d220ad2c12ae6f14745d103fc7fa61e8f64',
} as const;

type GameSchemaSourcePaths = {
  schema: string;
  migration: string;
};

export function verifyGameSchemaSourceSnapshot(
  manifest: Pick<typeof gameSchemaSourceManifest, 'schema' | 'migration'>,
  candidates: GameSchemaSourcePaths,
) {
  for (const [name, path, expected] of [
    ['schema', candidates.schema, manifest.schema],
    ['migration', candidates.migration, manifest.migration],
  ] as const) {
    // Git stores canonical LF bytes while Windows may materialize the same source as CRLF.
    // Normalize only line endings so the source-integrity contract is OS independent.
    const canonicalBytes = readFileSync(path).toString('utf8').replaceAll('\r\n', '\n');
    const actual = createHash('sha256').update(canonicalBytes).digest('hex');
    if (actual !== expected) {
      throw new Error(`SOURCE_SNAPSHOT_DRIFT: ${name} bytes differ from bound source snapshot`);
    }
  }
}

export function gameConfigData(id: string = gameSchemaFixture.configId) {
  return {
    id,
    sportCode: 'FOOTBALL',
    name: 'football-v1',
    version: 1,
    periods: [{ number: 1, durationSeconds: 1800 }, { number: 2, durationSeconds: 1800 }],
    events: ['GOAL', 'CARD', 'SUBSTITUTION'],
    lineup: { minimum: 5, maximum: 18 },
    result: { requiresScorer: false },
    tieBreak: { order: ['points', 'goalDifference', 'goalsFor'] },
    visibility: { default: 'LIVE' },
    contentHash: `fixture-${id}`,
    createdAt: gameSchemaFixture.now,
    updatedAt: gameSchemaFixture.now,
  };
}

export function gameData(overrides: Record<string, unknown> = {}) {
  return {
    id: gameSchemaFixture.gameId,
    sourceType: 'TEAM_MATCH' as const,
    teamMatchId: gameSchemaFixture.teamMatchId,
    state: 'SCHEDULED' as const,
    version: 0,
    lastSequence: 0,
    competitionConfigVersionId: gameSchemaFixture.configId,
    createdAt: gameSchemaFixture.now,
    updatedAt: gameSchemaFixture.now,
    ...overrides,
  };
}
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
