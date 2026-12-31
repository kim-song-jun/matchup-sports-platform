# Tournament operations contract


## Task 168 Phase 3 canonical operations addendum (candidate)

- Staff scope and operations-board authorization resolve canonical `teamMatchId` storage while preserving fixture-named route parameters and `fixtureId` response aliases. No legacy fixture-table fallback is permitted.
- Correction, officialize, and void commands use the current Game revision pointer, idempotency key, expected-version CAS, and transaction-bound audit/outbox behavior. Period and lineup reads remain bound to the same canonical Game/TeamMatch aggregate.
- Video registration uses `V1TeamMatchVideo`; the retired fixture-video model is absent from the post-DROP runtime.
- This candidate records API behavior only; migration, maintenance-window selection, dev promotion, and Alpha verification remain pending.

The authoritative field, fixture-lineup, competition-config, operations-board, job-requeue, and operation-flag method/field/actor rows are frozen in the [REST and idempotency registry](../global-contract.md#frozen-rest-and-idempotency-contract).

Staff scope and actor permissions are defined by [Tournament operations authorization](./tournament-operations-auth.md). Review escalation is a durable result boundary defined by [Tournament operations escalations](./tournament-operations-escalations.md), never an ephemeral admin task queue.

Task 18 implements the staff, field/court, fixture-lineup, and operations-board HTTP surfaces that the auth doc's "Task 7 adds no staff-management HTTP route... deferred to Task 18" note anticipated, plus the fixture→field write path the [schema ledger](./games.md#frozen-additive-schema-ledger) columns already had FK-ready but unused. This document describes exactly what shipped, module by module, and calls out every place the shipped code deviates from the frozen registry prose above — per the project's standing rule that **shipped code is canonical over contract prose**; the registry table is not amended, but every deviation is listed here so it is never mistaken for silent drift.

All routes below are under `/api/v1`, require `V1AuthGuard` (authenticated user), and return the global `{status,data,timestamp}` envelope. `expectedVersion` is always a non-negative integer compared by optimistic CAS. Fixture lineup save uses the target side's latest lineup revision (`0` when absent), and lineup submit uses the addressed draft lineup's revision; other commands use their documented aggregate/resource version.

## Deviations from the frozen registry (read this first)

1. **Idempotency-Key is accepted but not deduplicated for staff mutations only (field mutations were hardened post-review).** The registry's blanket rule ("All authenticated mutations carry `Idempotency-Key`... same key + same payload replays") is implemented as a true replay contract for games (`V1IdempotencyRecord`), and — since Task 18 review finding #9 — for **all four field/fixture-field routes** (`POST .../fields`, `PATCH .../fields/:id`, `PATCH .../fixtures/:fixtureId/field`, `DELETE .../fixtures/:fixtureId/field`): each locks a durable per-(actor, action, resourceType, resourceId, key) scope with `pg_advisory_xact_lock` and looks up the same `V1IdempotencyRecord` table used by games. A replay with the same key and the same request-body hash returns the original committed response without re-running the mutation; the same key reused with a **different** body hash is rejected with `409 IDEMPOTENCY_PAYLOAD_CONFLICT`. **`POST .../staff` and `POST .../staff/:id/revoke` still do NOT implement real idempotency** — they delegate entirely to Task 7's `TournamentStaffService`, which is out of this lane's ownership, so the `Idempotency-Key` header (or a server-generated UUID if absent/blank) is used only to populate the `V1OperationAudit.requestId` column there; retrying an identical staff-grant request with the same key still creates a **second** row, not a replay. Fixture-lineup save/submit (below) *do* implement the real `V1IdempotencyRecord` replay contract, because they delegate to the already-shipped `GamesService`.
2. **`PUT .../fixtures/:fixtureId/lineup/:sideId` body shape is `SaveGameLineupDto`, not the registry's `{expectedVersion,sideId,formation,starters,bench}`.** `sideId` is a path segment, not a body field, and the body is `{expectedVersion,clientCommandId,formation?,participants:[{participantId?,displayNameSnapshot,jerseyNumber?,position?,started}]}` — the same shape `PUT /games/:gameId/lineups/:sideId` already uses. `expectedVersion` is that side's latest lineup revision, not `V1Game.version`. There is no separate `starters`/`bench` split; `participants[].started` carries that distinction per participant.
3. **`assigned field_operator may capture actual participants after start` (registry row 47) does not hold.** `tournament-staff-policy.ts`'s `allowsRoleAction()` authorizes `FIELD_OPERATOR` for `read`, `tournament_command`, and `event_append` only — never `lineup_mutate`. For a `TOURNAMENT_FIXTURE`-sourced game, **only `tournament_director` and `platform_ops`** may call lineup save/submit; a `field_operator` gets `403 PERMISSION_DENIED`. This is shipped Task 7 policy code that Task 18 does not own and reuses as-is per the project's shipped-code-wins rule; it is flagged here because it directly contradicts the registry's actor prose.
4. **`GET .../fields` is readable by every assigned tournament staff role, not only `platform_ops`/`tournament_director`.** The registry row says "platform_ops; tournament_director read"; the shipped `TournamentOperationsFieldsService.list()` authorizes via `action:'read'`, which `field_operator` and `support_readonly` also pass. This is a deliberate widening (sensible default — the plan and registry are silent on whether `field_operator`/`support_readonly` may read the field list, and denying a court list to on-court staff would be actively unhelpful).
5. **`PATCH .../fixtures/:fixtureId/field` and `DELETE .../fixtures/:fixtureId/field` are not in the frozen registry at all.** They are Task 18's answer to `V1TournamentFixture.fieldId` having a column and FK (`v1_tournament_fixtures_field_fk`) but no write path anywhere in the codebase before this task. See [Fixture field assignment](#fixture-field-assignment) below.
6. **The operations-board `warning` codes and `watermark` shape are Task 18's own sensible default**, not frozen text — the registry only says `{cursor,status,fieldId,warning} → incremental fixture snapshot + watermark` without defining either. See [Operations board](#operations-board-get-operations) below for the exact contract this repo now implements and tests against.

## Staff grant/revoke/list

`apps/v1_api/src/tournament-operations/staff/**`. Authorization is entirely delegated to the already-shipped, already-audited [Task 7 `TournamentStaffService`](./tournament-operations-auth.md) (`bootstrapFirstDirector`/`grantStaff`/`revokeStaff`) and `TournamentStaffAccessService.assertAccess()`; this module adds only the HTTP surface plus a local `list()` read (Task 7 never added `TournamentStaffService.listStaff`, and this lane does not own `apps/v1_api/src/tournaments/staff/`).

**Post-review hardening (Task 18 review findings #10/#11):** a `TOURNAMENT_DIRECTOR` grant carrying a `fieldId` or non-empty `fixtureIds` is now rejected with `400 STAFF_SCOPE_NOT_ALLOWED` **before** the zero-active-directors bootstrap branch runs (previously the branch silently forwarded only `userId`/`tournamentId`/`expiresAt` to `bootstrapFirstDirector()`, which has no scope parameters at all, so an illegal scope on a director grant "succeeded" only in the window before any director existed). `revoke`'s `reason` is now genuinely persisted: since `TournamentStaffService.revokeStaff()` (Task 7, out of this lane) has no free-text field, this module writes a follow-up `V1OperationAudit` row (`action: tournament.staff.revoke_reason`, `resourceType: TOURNAMENT_STAFF_ASSIGNMENT`, `resourceId` = the assignment id) immediately after the revoke transaction commits, carrying the table's own `reason` column. This second write is a best-effort follow-up, not atomic with the revoke itself.

| Method and route | Body | Result | Actor |
|---|---|---|---|
| `GET /api/v1/tournament-ops/tournaments/:tournamentId/staff` | — | `{items: TournamentStaffAssignment[]}`, each `{id,tournamentId,userId,role,fieldId,fixtureIds,version,expiresAt,revokedAt,grantedByUserId,createdAt}` | any current, unrevoked, unexpired assignment (any role) or `platform_ops` |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/staff` | `{userId,role,fieldId?,fixtureIds?,expiresAt?}` | created assignment (`201`) | `platform_ops`; `tournament_director` for `FIELD_OPERATOR`/`SUPPORT_READONLY` only |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/staff/:assignmentId/revoke` | `{expectedVersion,reason}` | revoked assignment (`200`) | `platform_ops`; owning `tournament_director` for subordinate roles |

- **Director bootstrap has no separate route.** When `role:"TOURNAMENT_DIRECTOR"` is posted and the tournament currently has zero active (unrevoked, unexpired) directors, the controller silently routes to `TournamentStaffService.bootstrapFirstDirector()` instead of `grantStaff()` — `grantStaff()` itself throws `403 STAFF_MANAGEMENT_DENIED {reason:"FIRST_DIRECTOR_REQUIRES_BOOTSTRAP"}` in that exact case. Only `platform_ops` may bootstrap. This branch is a pre-check only; `bootstrapFirstDirector()` re-verifies "zero active directors" itself inside a `Serializable` transaction, so a race between two concurrent bootstrap attempts still fails one of them closed with `409 STAFF_DIRECTOR_ALREADY_BOOTSTRAPPED`.
- **A `tournament_director` can never grant or revoke `TOURNAMENT_DIRECTOR` or `PLATFORM_OPS`** (`403 STAFF_MANAGEMENT_DENIED {reason:"DIRECTOR_CANNOT_GRANT_DIRECTOR"|"PLATFORM_OPS_ASSIGNMENT_FORBIDDEN"}`). `FIELD_OPERATOR` grants require `fieldId` or a non-empty `fixtureIds` (`422 STAFF_SCOPE_REQUIRED`); every other role must carry neither (`422 STAFF_SCOPE_NOT_ALLOWED`).
- A revoked or fully-non-staff user (no admin grant, no assignment row at all) gets `403 STAFF_SCOPE_DENIED` on every route in this table, including `GET` — access is re-derived per call, so revoking the last active assignment for a user immediately removes both read and write access on their next request (`RealtimeGateway.evictUserFromScopedGameRooms` also disconnects any live socket).
- `reason` on revoke is validated (non-empty string) and **is persisted** (Task 18 review finding #11) as a follow-up `V1OperationAudit` row scoped to the assignment id, since `TournamentStaffService.revokeStaff`'s own audit envelope has no free-text field to carry it.

### `GET /api/v1/me/tournament-staff` — the assignee's own entry path

`MyTournamentStaffController` (same directory) → `TournamentOperationsStaffService.myAssignments()`. Guarded by `V1AuthGuard` only, **not** `TournamentStaffGuard`: the route carries no tournament path parameter and its result set is closed to the caller (`where.userId` comes from the authenticated principal; there is no request field that can name another user). Returns only assignments that are neither revoked nor expired.

Response: `{platformRole, items[]}`. Each group includes `tournamentKind` (stored competition kind, nullable for legacy tournaments) and `tournamentPublic`; league rows use the four-state league labels instead of generic tournament labels.

| Field | Meaning |
|---|---|
| `platformRole` | `'PLATFORM_OPS'` for an active `owner`/`ops` admin with an active account, otherwise `null` |
| `items[]` — `{tournamentId,tournamentTitle,tournamentStatus,tournamentKind,tournamentPublic,assignments[],fixtures[]}` | one entry per tournament (several assignments in one tournament collapse into one), in-progress tournaments first |
| `tournamentPublic` | `true` when the public detail `GET /tournaments/:id` shows this tournament, `false` when it answers 404 `TOURNAMENT_NOT_FOUND` (private, on hold, deleted, cancelled, or a regular tournament still in `draft` — a `regular_league` in `draft` is public as an upcoming league). Decided by `findPublicCompetitionDetail` in `tournament-surface-lookup.ts` — the same function the public detail and the overall standings use. The operations screens do not request the public detail when it is `false`. |
| `assignments[]` — `{id,role,fieldId,fieldName,version,expiresAt,fixtureIds}` | the assignment itself; `fixtureIds` is its fixture scope (empty for a field-only scope) |
| `version` | the assignment's optimistic-lock version. The `/game-operations` socket handshake must present this value or `game.subscribe`/`game.takeover.request` deny it as stale (`RealtimeGateway`). The web console used to read it from the tournament-wide staff list — which a `FIELD_OPERATOR` is always denied, so that role presented `0` and its live subscription broke as soon as its assignment version moved past `0`. This route is now that value's single source for every role (`useMyTournamentStaffAssignmentVersion`). |
| `fixtures[]` — `{fixtureId,gameId,tournamentId,title,homeTeamName,awayTeamName,scheduledAt,status,gameState,round,fixtureNumber,legNumber,groupName,displayTitle,fieldId,fieldName}` | **`FIELD_OPERATOR` scopes only.** The canonical team matches those assignments cover, earliest first; other roles get `[]` and no fixture query runs. `groupName` is `V1TournamentGroup.name`, `null` outside any group (knockout etc.). `displayTitle` is the operator-set match title (`V1TournamentMatchDetails.displayTitle`), `null` when none — the web names the match with `competitionFixtureName` (the title when set, otherwise `competitionMatchLabel`: "A조 · 조별리그 2라운드"). `title` is the bracket-generated label and carries no team names; `homeTeamName`/`awayTeamName` come from the game sides (`V1GameSide.displayNameSnapshot`, what the operate console shows) and are `null` until a side exists. |

- **Why it exists.** A `FIELD_OPERATOR` assignment always carries a fixture and/or field scope (`tournament-staff-policy.ts`'s `parseAssignment`), so the tournament-wide `read` that the ops shell's entry check performs is *always* denied for that role with `FIXTURE_SCOPE_REQUIRED`/`FIELD_SCOPE_REQUIRED`. Before this route there was no way for such a staffer to discover which fixture console they may open — the shell was the only entry point and it is structurally closed to them. The web client deep-links straight to `/tournament-ops/tournaments/:id/fixtures/:fixtureId/operate` from this response.
- **Scope resolution mirrors the policy, it does not replace it.** `fixtures[]` is computed with the same rule the policy applies (`fixtureIds` membership AND `fieldId` equality when each is present). It is a *display* list: every call the console then makes is still authorized per request by `TournamentStaffAccessService.assertAccess()` (see `TournamentFixtureLineupService.authorizeAndResolveGameId`), so a fixture absent from this list cannot be operated by hand-editing the URL.
- **`platform_ops` admins get `platformRole:"PLATFORM_OPS"` and usually no `items`**, since the admin bypass leaves no assignment row; their entry point remains the admin screens (`?from=admin`).

### Errors

| HTTP | Code | Meaning |
|---|---|---|
| `401` | — | unauthenticated |
| `403` | `STAFF_SCOPE_DENIED` | no eligible read/authorize scope for the requesting actor (`details.reason` is one of `ASSIGNMENT_REQUIRED\|ASSIGNMENT_ROLE_MISMATCH\|ASSIGNMENT_REVOKED\|ASSIGNMENT_NOT_STARTED\|ASSIGNMENT_EXPIRED\|CROSS_TOURNAMENT_SCOPE\|FIXTURE_SCOPE_REQUIRED\|FIXTURE_SCOPE_DENIED\|FIELD_SCOPE_REQUIRED\|FIELD_SCOPE_DENIED\|ROLE_ACTION_DENIED\|OWN_TEAM_FIXTURE`). `OWN_TEAM_FIXTURE`: a field operator who is an active member of either team in that fixture (field-scoped grant, or joined the team after the grant) |
| `403` | `STAFF_MANAGEMENT_DENIED` | grant/revoke role-authority rule violated (`details.reason` one of `DIRECTOR_AUTHORITY_REQUIRED\|PLATFORM_OPS_ASSIGNMENT_FORBIDDEN\|DIRECTOR_CANNOT_GRANT_DIRECTOR\|DIRECTOR_CANNOT_REVOKE_DIRECTOR\|CROSS_TOURNAMENT_SCOPE\|FIRST_DIRECTOR_REQUIRES_BOOTSTRAP\|FIRST_DIRECTOR_REQUIRES_PLATFORM_OPS\|ACTOR_AUTHORITY_CHANGED`) |
| `404` | `TOURNAMENT_NOT_FOUND` \| `STAFF_TARGET_NOT_FOUND` \| `STAFF_ASSIGNMENT_NOT_FOUND` | tournament, grant target, or revoke target does not exist (or the assignment does not belong to this tournament) |
| `409` | `STAFF_TARGET_INACTIVE` | grant target's `accountStatus` is not `active` |
| `409` | `STAFF_OWN_TEAM_FIXTURE` | `FIELD_OPERATOR` grant whose `fixtureIds` include a fixture where the target is an active member of the home or away team (2026-11-02, MD-QA #193) |
| `409` | `STAFF_DIRECTOR_ALREADY_BOOTSTRAPPED` | bootstrap raced against an existing active director |
| `409` | `STAFF_ASSIGNMENT_ALREADY_REVOKED` | revoke target already has `revokedAt` set |
| `409` | `STALE_STAFF_ASSIGNMENT_VERSION` | `expectedVersion` on revoke did not match the current row |
| `422` | `STAFF_SCOPE_REQUIRED` \| `STAFF_SCOPE_NOT_ALLOWED` \| `INVALID_STAFF_ROLE` \| `INVALID_STAFF_EXPIRY` \| `CROSS_TOURNAMENT_FIELD_SCOPE` \| `CROSS_TOURNAMENT_FIXTURE_SCOPE` | malformed or cross-tournament grant input |

## Field/court CRUD

`apps/v1_api/src/tournament-operations/fields/**`. `scopeKey` is the stable identity for a field/court (`@@unique([tournamentId, scopeKey])`). Assignment uses canonical `V1TeamMatch.fieldId` and commits the selected field's venue snapshot in the same transaction. Assignment never creates or replaces a field ID. League and tournament matches share this registry.

| Method and route | Body | Result | Actor |
|---|---|---|---|
| `GET /api/v1/tournament-ops/tournaments/:tournamentId/fields` | — | `{items: [{id,tournamentId,scopeKey,name,sortOrder,active,version,place}]}`, ordered `(sortOrder asc, createdAt asc, id asc)` | any assigned tournament staff role or `platform_ops` (see deviation 4 above) |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/fields` | `{scopeKey,name,sortOrder?}` | created field (`201`) | `platform_ops` only |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/fields/import-places` | empty body; `Idempotency-Key` | `{addedCount,existingCount,updatedCount}` | `platform_ops` only; same real idempotency contract as field mutations |

가져오기는 기존 필드의 장소 스냅샷도 갱신한다. 같은 이름/기존 배정 경기의 주소가 서로 다르면 공용 스냅샷을 비워 임의 핀을 공유하지 않는다. `updatedCount`는 이 메타데이터 갱신 수이며, 경기의 장소·필드 배정은 바꾸지 않는다.
| `PATCH /api/v1/tournament-ops/tournaments/:tournamentId/fields/:fieldId` | `{expectedVersion,name?,sortOrder?,active?,syncAssignedFixtures?}` — **at least one of `name`/`sortOrder`/`active` is required** | updated field, CAS'd | `platform_ops` only |

Standalone catalogue create/update/import remain `platform_ops`-only. Authorized admin fixture creation/edit also registers a submitted venue and links it in the same transaction, with fixture-route authorization preserved. Field operators cannot use the admin fixture route.

### Place registry integration (2026-10-14, Task 20261082)

- `V1TournamentField.placeSnapshot` is nullable JSON containing the existing `PlaceView` shape. GET always returns `place`; older/name-only fields return a name with null address/pin/provider fields. Coordinates are never fabricated.
- Additive migration `20261014000100_v1_competition_field_places` creates catalogue entries per competition and trimmed/case-insensitive fixture place name, then links named unassigned matches (including completed matches). Empty/`장소 미정`/`미정`/`tbd` are excluded. Existing field IDs, match place snapshots, staff assignments and results are preserved. Pre-existing duplicate field names resolve deterministically: active first, sortOrder, id. Equal names with different addresses retain per-match pins; no arbitrary shared pin is selected.
- Import is an explicit write, never a side effect of GET. It also links unassigned matches without modifying any place columns or existing field ID. Match locks use Game → TeamMatch before the field-name advisory lock, matching fixture writers. Field-name changes/import/create share the advisory lock; create/update trim and reject empty/duplicate names.
- All league/tournament fixture creation and standalone place editing register/select a scoped field atomically. A known same-name field with a different stored location returns `400 FIELD_PLACE_CONFLICT`, never silently ignores the submitted location. Unknown places remain unassigned.
- Public schedule/record/list names prefer the assigned field; actual addresses/coordinates remain match snapshots. Field selection saves the canonical field name. DELETE field returns `409 FIELD_PLACE_LINK_REQUIRED` when a real place remains, preserving both assignment and location. Mobile selection therefore offers registered fields only. Nullable fieldId in fixture PATCH re-resolves the preserved/submitted place instead of leaving a named venue unlinked.
- Selecting another field resolves its stored venue; reselecting the current field or a name-matched imported venue preserves the match's existing address/pin. Inactive fields return `400 FIELD_INACTIVE`, an out-of-competition ID returns `404 FIELD_NOT_FOUND`.
- Assignment audit records field IDs, place names and snapshot fingerprints; addresses/coordinates are not copied into operation audit snapshots.
- The staff screen places registration below staff assignments. Admin league/tournament settings and mobile fixture sheets use the same catalogue. After assignment, public schedule/detail, admin bracket/league, operations board and assigned-staff caches are invalidated.
- Unit/UI tests cover import counts/replay, persisted place+field changes, permissions, errors and current pins. The real-DB league operations integration test additionally executes the migration's actual data statements and checks unchanged historical rows and public output. Local PostgreSQL/alpha QA availability must be reported separately from these tests.

**List ordering is now total** (Task 18 review finding #16.2): `id asc` is a final tie-breaker after `sortOrder`/`createdAt`, so two fields sharing both values still resolve to one deterministic, repeatable order instead of whatever order Postgres happens to return.

**An empty PATCH body is rejected** (Task 18 review finding #16.1): a request carrying only `expectedVersion` (no `name`/`sortOrder`/`active`) returns `422 FIELD_UPDATE_EMPTY` instead of manufacturing a version bump and an audit row for a request that changes nothing.

`syncAssignedFixtures: true` is an explicit name-correction option and requires `name` (`422 FIELD_NAME_REQUIRED` otherwise). It locks the competition's canonical games/matches before the field-name advisory lock, then updates the same tournament/fieldId's non-deleted match placeName in the same transaction. Match address, coordinates, provider, kickoff and fieldId remain intact. This also corrects labels on historical matches without changing results. The operation audit records `updatedFixtureCount`; authorization, expectedVersion CAS and Idempotency-Key replay/payload-conflict behavior are unchanged. Omission preserves existing field-only edits. See [assignment option editing](./tournaments.md#등록-항목-수정-2026-11-13).

### Fixture field assignment

| Method and route | Body | Result | Actor |
|---|---|---|---|
| `PATCH /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/field` | `{fieldId}` | `{fixtureId,tournamentId,fieldId}` | `platform_ops` or `tournament_director` (tournament-wide or scoped to this fixture/field) |
| `DELETE /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/field` | — | `{fixtureId,tournamentId,fieldId:null}` | same as above |

Assignment and clear use `action:'tournament_admin'`; field operators/support readonly cannot mutate them. PATCH commits field ID and place columns together. DELETE clears only field ID and preserves the current venue. These operation routes remain separate verbs; admin fixture settings additionally support nullable `fieldId` in their existing PATCH DTOs.

**Authorization is re-checked as late as possible, and both writes are CAS'd** (Task 18 review finding #8): `assignFixtureField()`/`clearFixtureField()` re-derive the acting principal via `TournamentStaffAccessService.assertAccess()` as the *first* statement inside the write transaction (not before it opens), so a revoke that commits between an earlier check and this call is visible and aborts the write. Both writes also CAS on the `fieldId` value the request actually observed (`WHERE fieldId = <observed>`) rather than a blind `UPDATE`, so two concurrent requests that both observed the same prior `fieldId` can never both silently win — the loser gets `409 FIXTURE_FIELD_ASSIGNMENT_CONFLICT` instead of a swallowed lost update.

### Errors

| HTTP | Code | Meaning |
|---|---|---|
| `401` | — | unauthenticated |
| `403` | `STAFF_SCOPE_DENIED` | no eligible read/action scope (fixture assignment routes) |
| `403` | `FIELD_MANAGEMENT_DENIED` | non-`platform_ops` attempted field create/update |
| `404` | `TOURNAMENT_NOT_FOUND` \| `FIELD_NOT_FOUND` \| `TOURNAMENT_FIXTURE_NOT_FOUND` | tournament, field, or fixture not found (or cross-tournament) |
| `409` | `FIELD_SCOPE_KEY_DUPLICATE` | `(tournamentId, scopeKey)` already exists |
| `409` | `STALE_FIELD_VERSION` | `expectedVersion` did not match the current row |
| `409` | `FIXTURE_FIELD_ASSIGNMENT_CONFLICT` | a concurrent assign/clear already changed the fixture's `fieldId` (CAS loss) |
| `409` | `FIELD_PLACE_LINK_REQUIRED` | a named location remains; field-only clear would split venue and assignment |
| `400` | `FIELD_PLACE_CONFLICT` | new venue input conflicts with a same-name registered location; choose the existing field or a different name |
| `409` | `IDEMPOTENCY_PAYLOAD_CONFLICT` | the same `Idempotency-Key` was reused with a different request body |
| `422` | `FIELD_UPDATE_EMPTY` | PATCH body carried only `expectedVersion`, no actual field to change |

## Tournament fixture lineup read (writes retired)

`apps/v1_api/src/tournament-operations/lineups/**`. A thin `fixtureId → gameId` adapter over `GamesService.listLineups`.

**Task 179**: 대회·리그 경기 명단은 참가 명단에서 계산되고, 팀장·운영자의 뜻은 경기 명단 조정
(`/games/:gameId/sides/:sideId/roster-adjustments`, [games.md](./games.md))으로만 들어간다. 그래서 아래 쓰기 두 경로는
인가(스태프 `lineup_mutate`, 이어서 `GamesService.resolveActor`)만 태운 뒤 항상 `409 ROSTER_MANAGED_BY_ADJUSTMENTS` 다.
위 deviation 2·3 과 idempotency 설명 중 fixture-lineup save/submit 부분은 이 변경 전 계약이다.

| Method and route | Body | Result | Actor |
|---|---|---|---|
| `GET /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/lineup` | — | **Task 21 shape change**: `{gameId, lineups}` — previously a bare `V1GameLineup[]`. `gameId` lets a caller resolve `/games/:gameId/*` (game detail, commands, events) BEFORE any lineup exists (an empty `lineups` array alone carried no id). Each lineup row also carries a `participants` roster array (Task 21 addition — see [games.md](./games.md)), ordered by `sideId` asc, `revision` desc. 대회 운영진(`platform_ops`·`tournament_director`·`field_operator`)에게는 참가자마다 `identity: { realName, phone } \| null` 이 더해진다(2026-10-18, games.md `lineups` 와 같은 규칙) | any actor `GamesService.resolveActor` authorizes for `read` on this fixture's game |
| `PUT /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/lineup/:sideId` | ignored | `409 ROSTER_MANAGED_BY_ADJUSTMENTS` | authorization unchanged (`403`/`404` first) |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/lineup/:lineupId/submit` | ignored | `409 ROSTER_MANAGED_BY_ADJUSTMENTS` | same as save |

- **Path params (`tournamentId`,`fixtureId`,`sideId`,`lineupId`) are UUID-validated at the HTTP boundary** (`ParseUUIDPipe`, `422` on a malformed value).

### Errors

| HTTP | Code | Meaning |
|---|---|---|
| `404` | `TOURNAMENT_FIXTURE_GAME_NOT_FOUND` | fixture not found in this tournament, or has no linked game |
| `403` | `PERMISSION_DENIED` | actor scope not permitted |
| `409` | `ROSTER_MANAGED_BY_ADJUSTMENTS` | any save/submit — use the game roster adjustment API |
| `422` | — (`ParseUUIDPipe` default body) | a path param (`tournamentId`/`fixtureId`/`sideId`/`lineupId`) is not a valid uuid |

## Operations board (`GET .../operations`)

`apps/v1_api/src/tournament-operations/board/**`. `GET /api/v1/tournament-ops/tournaments/:tournamentId/operations`, guarded by `TournamentStaffGuard` + `@RequireTournamentStaff({action:'read'})` (locally re-provided in this module — `tournaments.module.ts` has no `exports` array today).

**Query**: `{cursor?,status?,fieldId?,warning?,limit?}` — `limit` follows the [global cursor rule](../global-contract.md#frozen-rest-and-idempotency-contract) (default 20, max 100). Fixtures are ordered in two sections: **games that are not finished first (no game yet, `SCHEDULED`, `LIVE`, `PAUSED`), finished games last (`ENDED`, `CANCELLED`)**, so an early-numbered finished game does not sit on top of the board; inside each section by **game number (`fixtureNumber`), then leg (`legNumber`: 1st leg before 2nd leg), then `id`** — not by round name, which is a string (`4강` < `league_r1` < `결승`) and does not follow the game numbers an operator sets. Pagination is a deterministic keyset cursor on `(section, fixtureNumber, legNumber, id)` (tournament rows are read one section at a time and joined — a page that exhausts the unfinished section continues with the finished section from its start, so a tournament page may take one extra round trip; a `status` filter reads only the section that status belongs to): a page never duplicates or drops a fixture, and `nextCursor` is `null` on the last page. **`cursor`/`nextCursor` are an opaque, self-describing `(tournamentId, fixtureNumber, legNumber, phase, id)` tuple** (`phase` is the section of the last row, `open` or `done`; a cursor minted before this ordering change may carry a `round`, no `legNumber` and no `phase` — the `round` is read but ignored, without `legNumber` the walk continues on `(fixtureNumber, id)`, and without `phase` it continues in the unfinished section). A game that finishes between two page requests moves to the finished section, so a walk can miss or repeat that one row — the same forward-only keyset trade-off documented below (base64url-encoded JSON), not a bare `V1TournamentFixture.id` (Task 18 review P1-1/P1-2 fix, superseding the prior "raw fixture id, resolved against the DB" design referenced by review finding #7): the next page's predicate is built directly from the tuple the cursor itself carries, so a walk survives the cursor's own anchor row being deleted or re-sorted between two page requests. **A cursor that fails to decode, and a cursor that decodes but names a DIFFERENT tournament than the one being queried, are both normalized to the exact same clean empty page** — there is no longer a distinguishing `400` response that would let a caller probe whether some fixture exists in a different (possibly private) tournament. Query count is a small, page-size-independent constant: a populated page runs four round-trips (the fixture page — or two reads of it when the page also reaches the finished section —, two lineup/side reads, one staff-coverage read) plus one additional DB-side aggregate round-trip for the escalation summary (`GROUP BY` via a raw query, Task 18 review P1-6 — not a per-model Prisma call), all batched via `IN`/join clauses so the count does not grow with how many of the page's rows have games/lineups/escalations. (Prior to the Task 10 cutover cleanup this was five round-trips, the fifth being a `GAME_READ` operation-flag read that gated a compare-mode authority seam — both are retired now that the cutover is complete and permanent; see "Retired: compare-read authority seam" below.) **The lineup round-trip is bounded to one row per `(gameId, sideId)`** (review finding #13 fix): `latestLineupStateBySide()` reads `V1GameLineup` with `distinct: ['gameId', 'sideId']` and a matching leading `orderBy` (so Prisma compiles it to a single DISTINCT-ON-style query), instead of transferring every historical revision a side has ever accumulated — the round-trip count above stays fixed regardless of revision-history depth. **The staff-coverage read is bounded to the current page's own fieldIds/fixtureIds** (Task 18 review P1-6), not every active `FIELD_OPERATOR` assignment tournament-wide.

**Response**: `{items: FixtureOperationsRow[], nextCursor, watermark, liveWarnings: LiveWarningEntry[]}`:

```
{
  fixtureId, tournamentId, round, fixtureNumber, legNumber, groupName, displayTitle,
  gameId, gameState, fieldId, fieldName,
  homeRegistrationId, awayRegistrationId, scheduledAt,
  currentScore, warnings: string[], version, revisionId, stableRevision
}
```
is one `FixtureOperationsRow`; `LiveWarningEntry` is `{fixtureId, warnings: string[]}`.

- **`status` filters `V1Game.state`, not `V1TournamentFixture.status`.** `V1TournamentFixtureStatus` is dead/unmaintained — `GamesService` never writes it once the Game model became authoritative. `fieldId` filters `V1TournamentFixture.fieldId` directly.
- **`warning` codes** (Task 18 sensible default, deviation 6). Split into two groups (D3 determinism hardening below):
  - Stable (persisted state only — reported in `items[].warnings`):
    - `NO_FIELD_ASSIGNED` — `fieldId` is `null`.
    - `MISSING_SCORER` — the current/official result revision has `missingScorer:true` ([D-07](./games.md#frozen-operational-decision-table)).
  - Time-relative (persisted state **and** the request's wall-clock instant — reported ONLY in the separate `liveWarnings` array, never in `items[].warnings`):
    - `NO_STAFF_ASSIGNED` — no live `FIELD_OPERATOR` assignment scopes this fixture's field or fixture id directly at the request instant (`tournament_director`/`support_readonly` are tournament-wide by policy and never carry a field/fixture scope, so they never "cover" a specific fixture for this warning; an assignment's `expiresAt` is compared against the request instant).
    - `LINEUP_NOT_SUBMITTED` — `scheduledAt - 60m` has passed (mirrors [D-02](./games.md#frozen-operational-decision-table)'s `publicLineupAt` lock window) but either side's latest lineup is still `DRAFT` or missing.
    - `RESULT_REVIEW_OVERDUE` — an open (`PENDING`/`ACKNOWLEDGED`) `ESCALATION`-kind `V1ResultEscalation` exists for the fixture's game and its `dueAt` has passed.
    - `START_DELAYED` — the fixture's game is still `SCHEDULED` 10 minutes or more after `scheduledAt` (no warning when `scheduledAt` is `null` or the game has not been created; starting or cancelling the game, or moving `scheduledAt`, clears it). The operations board counts it under 「확인할 것」 and shows how long ago the start time passed; the elapsed time is derived on the client from `scheduledAt`.
  - **`?warning=<code>` accepts ONLY stable codes** (P0 fix, Task 18 review finding #2 — reverses an earlier draft of this document, which said `warning` accepted both groups). Passing a time-relative code (`NO_STAFF_ASSIGNED`/`LINEUP_NOT_SUBMITTED`/`RESULT_REVIEW_OVERDUE`/`START_DELAYED`) is rejected with `400 OPERATIONS_BOARD_WARNING_FILTER_NOT_STABLE` instead of filtering `items` by it: the filter runs BEFORE `items` is built, so a time-relative filter would make `items` MEMBERSHIP a function of `now` alone — two identical, unchanged databases queried on either side of a deadline could return different `items`, contaminating the hash-stable body's core guarantee. The corrected rule is absolute: **`items` membership must never depend on a time-relative value.** A client that needs a live-warning-aware view fetches the (always time-independent) full page and filters client-side using the separate `liveWarnings` array.
- **`watermark`** (deviation 6) is an opaque per-response token — **not** the Task 9 `V1ProjectionWatermark` table, which is reserved for the async official-result projection pipeline and would collide semantically if reused here. It is a hash of the page's ordered `(fixtureId, stableRevision)` pairs (see `stableRevision` below), so it moves whenever ANY item's stable fields change, regardless of which underlying model caused it. Content is drawn purely from persisted columns read inside the snapshot transaction.

### Incremental key: `items[].stableRevision` (P0 fix, Task 18 review finding #5)

`(fixtureId, version, revisionId)` alone cannot identify every stable-body change: `version`/`revisionId` are `V1Game` fields, so a fixture-only mutation (field (re)assignment, a field rename, an escalation transition that doesn't flip `RESULT_REVIEW_OVERDUE`'s boolean) can change the response without moving either, and a fixture with no game at all always has `version:null, revisionId:null` regardless of its own mutations. Each item now carries `stableRevision` — a `sha256` hex digest over EVERY persisted input that can change that item's stable fields: `V1TournamentFixture.updatedAt`, `V1TournamentField.version` (nullable), `V1Game.version`+`updatedAt` (nullable), `V1Game.currentOfficialRevisionId` (nullable), the max `V1ResultEscalation.version`/`updatedAt` across ALL escalations tied to the fixture's game, and `legNumber`/`groupName`/`displayTitle` themselves (a group rename or a move to another group need not touch any timestamp above, and groups created together share `updatedAt`). `round`/`fixtureNumber`/home·away registrations are covered by `updatedAt` because every write to them also updates the TeamMatch (`updateTournamentMatchInTx`, bracket advancement). A correct client diff compares `stableRevision` per `fixtureId` (falling back to "present in one snapshot but not the other" for adds/removals); `version`/`revisionId` remain for backward compatibility but are no longer sufficient alone.

### Stable body vs. `liveWarnings` (D3 determinism hardening)

`{items, nextCursor, watermark}` is the **hash-stable body**: every field is a pure function of persisted columns alone (never the request's wall-clock instant), listed field-by-field below. `liveWarnings` is explicitly **excluded** from that guarantee — its content is a function of persisted state **and** `now` (the reference instant `TournamentOperationsBoardService.list()` resolves exactly once per call, defaulting to the real current time, and threads explicitly into every row's time-relative computation so one response is never internally inconsistent). A determinism oracle comparing two reads separated by real time with zero intervening writes must compare `{items, nextCursor, watermark}` only and may ignore `liveWarnings`; `liveWarnings` legitimately differs across such reads if a fixture/assignment straddles the `scheduledAt-60m`/`expiresAt` boundary between them — that is correct, live behavior, not a bug.

Stable body field → persisted source:

| Field | Persisted source |
|---|---|
| `items[].fixtureId` | `V1TournamentFixture.id` |
| `items[].tournamentId` | `V1TournamentFixture.tournamentId` |
| `items[].round` | `V1TournamentFixture.round` |
| `items[].fixtureNumber` | `V1TournamentFixture.fixtureNumber` |
| `items[].legNumber` | `V1TournamentMatchDetails.legNumber`; `null` on regular-league rows. A knockout second leg is named "4강 2차" |
| `items[].groupName` | `V1TournamentGroup.name` (via `tournamentDetails.group`); `null` outside any group and on regular-league rows. The web names the match with `competitionFixtureName` |
| `items[].displayTitle` | `V1TournamentMatchDetails.displayTitle` (operator-set match title); `null` when none and on regular-league rows. `competitionFixtureName` uses it before the generated `competitionMatchLabel` name |
| `items[].gameId` | `V1Game.id` (via `fixture.game`, nullable) |
| `items[].gameState` | `V1Game.state` |
| `items[].fieldId` | `V1TournamentFixture.fieldId` |
| `items[].fieldName` | `V1TournamentField.name` (via `fixture.field`) |
| `items[].homeRegistrationId` | `V1TournamentFixture.homeRegistrationId` |
| `items[].awayRegistrationId` | `V1TournamentFixture.awayRegistrationId` |
| `items[].scheduledAt` | `V1TournamentFixture.scheduledAt` |
| `items[].currentScore` | `V1GameResultRevision.score` (via `game.currentOfficialRevision`) |
| `items[].warnings` | `NO_FIELD_ASSIGNED` ← `fieldId`; `MISSING_SCORER` ← `currentOfficialRevision.missingScorer` |
| `items[].version` | `V1Game.version` |
| `items[].revisionId` | `V1Game.currentOfficialRevisionId` |
| `items[].stableRevision` | `sha256` of `[fixture.updatedAt, legNumber, groupName, displayTitle, field.version, game.version, game.updatedAt, revisionId, revisionState, score, missingScorer, maxEscalationVersion, maxEscalationUpdatedAt]` — see "Incremental key" above |
| `nextCursor` | opaque-encoded `(tournamentId, fixtureNumber, legNumber, phase, id)` of the last page row (keyset cursor; no longer a bare `V1TournamentFixture.id` — Task 18 review P1-1/P1-2) |
| `watermark` | `sha256` hash of the page's ordered `(fixtureId, stableRevision)` list |

`liveWarnings[].fixtureId` correlates back to `items[].fixtureId` (not new information); `liveWarnings[].warnings` holds only the time-relative codes: `NO_STAFF_ASSIGNED` (← `V1TournamentStaffAssignment.expiresAt` vs. request instant), `LINEUP_NOT_SUBMITTED` (← `V1TournamentFixture.scheduledAt - 60m` vs. request instant, plus the latest `V1GameLineup.state` per side), `RESULT_REVIEW_OVERDUE` (← the open escalation's `dueAt` vs. request instant) and `START_DELAYED` (← `scheduledAt + 10m` vs. request instant while `V1Game.state` is `SCHEDULED`).

Any hash-equality check spanning real time (e.g. `scripts/qa/verify-game-result-cutover.mjs`'s `liveCutover()`, which hashes the *whole* response body including `liveWarnings`) still requires its fixtures/assignments held away from the two time-relative boundaries so `liveWarnings` itself doesn't change between reads either — exactly as this repo's own Task 18 integration spec's fixtures already are (`overdueFixture.scheduledAt` is 3h in the past; the seeded staff assignment has `expiresAt: null`) — but the *architectural* guarantee (the stable body is provably pure) no longer depends on that convention being followed correctly; the integration spec proves it directly by calling `list()` with two `now` values 10+ minutes apart and zero DB writes between them, and asserting `{items, nextCursor, watermark}` is byte-identical while `liveWarnings` is allowed (and, for a fixture straddling the boundary, expected) to differ.

### Retired: compare-read authority seam (Task 10 cutover cleanup)

This section used to document a `GAME_READ_AUTHORITY` DI seam (`GameReadAuthorityPort`, `CompareGameReadAuthorityService`, `DirectGameReadAuthorityService`) that the board consulted whenever the `GAME_READ` operation flag was `'compare'` — comparing legacy vs. projected game results row-by-row and failing the whole page closed (`409 GAME_RESULT_READ_MISMATCH`/`409 GAME_RESULT_READ_STALE`) on any divergence, plus a `500 GAME_READ_FLAG_MISSING`/`500 GAME_READ_FLAG_INVALID`/`500 GAME_READ_AUTHORITY_NOT_CONFIGURED` fail-closed contract for the flag/binding itself.

The Task 10 GAME_WRITE/GAME_READ cutover this seam supported is complete and permanent — alpha ran `GAME_READ=new` in production with no rollback for a full cutover cycle — so `GameOperationFlagKey` no longer has a `GAME_READ` value at all (see `apps/v1_api/src/config/game-operation-flags.ts`'s top-level doc comment), and `TournamentOperationsBoardService.list()` now unconditionally serves what `'new'` mode always served: no flag read, no comparator call, no `'legacy'`/`'compare'` branch. The response shape, ordering, `stableRevision` hash, and `watermark` are byte-for-byte identical to what `GAME_READ=new` already produced. The DI seam (port + both implementations) and the comparator/backfill implementation it called (`games/migration/game-result-backfill.ts`, `games/migration/compare-game-result-reads.ts`) were deleted along with it — they had no other caller. `TournamentOperationsBoardModule` is a plain static module now (no more `register(authorityProvider?)` override seam).

### Single consistent read snapshot (P1 fix, Task 18 review finding #6)

All persisted reads that feed the stable body — the fixture page, lineups, `V1GameSide` rows, escalations, and staff assignments — run inside ONE `RepeatableRead` Prisma interactive transaction, so the response reflects a single database instant rather than tearing across several independent round-trips (an escalation opening/closing, or a staff assignment being granted/revoked, between two previously-independent queries could otherwise produce a response that never corresponded to any real committed state).

`V1GameOperationsWorkerModule` (bootstrapped by the standalone `v1-game-operations-worker.main.ts` process) is **not** imported by the main `AppModule`. Exposing `/tournament-ops/operation-flags/*` on the live API process is a different task's job on its own branch; the operations board does not reproduce that wiring.

### Errors

| HTTP | Code | Meaning |
|---|---|---|
| `401` | — | unauthenticated |
| `403` | `STAFF_SCOPE_DENIED` | no eligible staff scope for this tournament |
| `400` | `OPERATIONS_BOARD_WARNING_FILTER_NOT_STABLE` | `?warning=` carried a time-relative code (`NO_STAFF_ASSIGNED`/`LINEUP_NOT_SUBMITTED`); only stable codes may filter `items` |
(`GAME_RESULT_READ_MISMATCH`/`GAME_RESULT_READ_STALE`/`GAME_READ_FLAG_MISSING`/`GAME_READ_FLAG_INVALID`/`GAME_READ_AUTHORITY_NOT_CONFIGURED` were retired with the compare-read authority seam above — none of them can occur anymore.)

A cursor that fails to decode, or decodes but names a different tournament than the one being queried, is no longer a distinguishing `400` — both now yield the identical clean empty page (see the Query section above; Task 18 review P1-1 removed the prior `400 OPERATIONS_BOARD_CURSOR_TOURNAMENT_MISMATCH` response for exactly this reason).

## Result review, officialize, correction, and void (Task 22)

### 결과 무효 후 대진 복구 (2026-11-27)

`POST /games/:gameId/result-revisions/:revisionId/void` requires exact `confirmationText: "결과 무효"` (spaces are significant) and nonempty `reason`. Optional `resetToScheduled` accepts only a JSON boolean. The Web sends `true` after the reason/typed-confirmation dialog. Existing version CAS, command ID, Idempotency-Key and scoped staff/platform authorization remain mandatory.

For tournament fixtures, `resetToScheduled: true` compensates official cache/standings/advancement in the command transaction, archives the old TeamMatch without deleting its Game/events/revisions, and creates a new TeamMatch/Game with the same round/number/leg, team/BYE slots, registrations, time/place/field, display labels, visibility and advancement topology. Staff scopes are copied, the teams' choices on the old Game (active roster exclusions, goalkeeper marks, football starters/bench) are carried to the new Game, roster resync is queued, and six-team/stage stored fixture references are repointed. The new Game is SCHEDULED with no prior result/events. The response retains the old VOID revision fields and adds `replacement: { fixtureId, gameId }`; clients refresh the bracket/board and use the new IDs.

A current VOID tournament revision is accepted with `resetToScheduled: true`, allowing previously voided fixtures to recover. New voids require current OFFICIAL. Archived source resolution is restricted to void-command replay: authorization is checked and only an existing matching request may return its stored response; a new command on an archived source returns404. Started descendants or dependent stages block409 `NEXT_FIXTURE_CONFLICT`. Compensation, creation and audit share one rollback boundary; audit includes reason, actor, old Game and replacement IDs. Regular leagues and requests omitting `resetToScheduled` retain result-only void (ENDED Game with VOID pointer) and existing correction reentry. Confirmation is mandatory on all void requests. DTO violations return400, direct service confirmation/reason violations return422, and invalid reset status/source returns409 `FIXTURE_RESET_NOT_ALLOWED`.

Real PostgreSQL regression: `tournament-officialize-edge.integration-spec.ts` checks history preservation, the BYE slot server gate, new scheduled state, replay and audit-failure rollback. Local Docker is unavailable; CI execution and post-merge Alpha visual evidence remain separate gates.

`apps/v1_api/src/tournament-operations/results/tournament-result-review.{service,controller,dto}.ts`, registered in the existing `TournamentsModule` (this module is not owned by any Task 127 todo, so this lane wires its new controller/provider there rather than in `apps/v1_api/src/games/**`, which Task 6 owns with no further serial-ownership transfer to this lane). All five routes below are physically declared in this lane's own controller, not `GamesController`, but are still mounted at the SAME `/api/v1/games/:gameId/...` prefix the [frozen REST registry](../global-contract.md#frozen-rest-and-idempotency-contract) names -- a Nest route path is independent of which file declares the controller class.

`TournamentResultReviewService` deliberately does not call `GamesService.withCommand`/`resolveActor` (both `private`, and the frozen plan's serial-ownership whitelist has no further transfer of `games.service.ts` past Task 6/9/14/16). It reimplements the same generic command-boundary shape -- row lock, `expectedVersion` CAS, `V1IdempotencyRecord` replay, actor audit -- using only already-public building blocks: `apps/v1_api/src/games/core`'s exported contract functions (`assertGameCommandContext`, `assertRevisionTransition`, `assertRevisionSupersession`, `resolveGameIdempotency`, `validateGameResultInvariants`), `canonicalGameCommandPayloadHash`/`gameOperationAuditActor`/`toGameHttpException` (public exports of `games.service.ts`, unmodified by this lane), the shared `OperationAuditWriterService`, and Task 7's already-shipped `TournamentStaffAccessService.assertAccess()` for actor resolution in place of `GamesService.resolveActor`'s tournament branch.

**Two small, deliberate touches outside this lane's own directory, called out per the project's ownership discipline:**

1. `apps/v1_api/src/tournaments/staff/tournament-staff-policy.ts` (Task 7) gains two new `TournamentStaffAction` members, `'result_review'` and `'result_officialize'` (both authorized only for `platform_ops`/`tournament_director` in `allowsRoleAction()`). This is the single shared authorization-action vocabulary every tournament-operations lane extends when it adds a new staff-checked action; it cannot be duplicated into this lane's own directory without forking the staff policy into two disagreeing sources of truth.
2. `apps/v1_api/src/jobs/v1-game-operations-worker.service.ts` (Task 9) registers the new outbox event types this lane's commands emit: `GAME_RESULT_VOIDED` (handled by `GameResultVoidProjectionService`, itself correctly placed inside Task 9's own `apps/v1_api/src/game-operations/**`) plus a durable-audit-only registration for `GAME_RESULT_CHANGE_REQUESTED` (the worker-side handler only needs to make the outbox row's own business key durable). This is Task 9's single outbox-consumer dispatch registry; splitting a second, parallel dispatch mechanism out of it purely to avoid touching this file would be strictly worse than additive `registerHandler`/`registerDurableAuditHandler` lines. **Task 166** 이 `GAME_RESULT_REJECTED`/`GAME_RESULT_SUPPLEMENT_REQUESTED` 두 등록을 없앴다 — 그 두 결정이 사라져 그 이름의 이벤트가 더는 만들어지지 않는다(built-in 핸들러 11 → 9).

복구 옵션 없는 `voidResultRevision`의 불변식(`base.state` 는 `OFFICIAL`)은 계속 그 메서드 안에서 인라인으로 검사해요(무효 리비전은 draft 단계 없이 terminal `VOID` 로 바로 생성되니까요). 다만 **무효는 결과의 끝이 아니라 '현재 유효한 공식 결과 없음' 상태**예요: 무효 뒤에도 권한자가 결과를 다시 입력해 확정할 수 있어야 경기가 미확정으로 고착되지 않으므로, `apps/v1_api/src/games/core/revision-state-machine.ts` 의 `RevisionSupersessionPurpose` 에 `'VOID_REENTRY'` 를 추가하고 `baseState === VOID` 인 supersession 을 허용해요. `createResultCorrection` 은 base 가 현재 포인터인 VOID 리비전이면 자동으로 이 purpose 를 써서 재입력 `DRAFT` 를 만들고, 이어지는 `.../officialize` 는 기존 CORRECTION 플로우 검사(`draft.supersedesId === game.currentOfficialRevisionId`)를 그대로 통과해 새 공식 결과가 돼요. 기존 공식 리비전과 `VOID` 이력은 append-only 로 모두 보존되고, 공개 화면은 언제나 현재 포인터(=최신 공식 결과)만 노출해요.

시작된 경기의 팀 교체가 미확정 결과를 폐기할 때 만드는 `VOID` 리비전은 폐기본의 점수·득점 기록을 복사하지 않고 결과 없는 스냅샷(`score = {regulation:null, penalty:null, goals:[], incomplete:true}`, `goalEvents = null`)으로 남아요. 또 교체된 사이드의 옛 라인업(`invalidationReason = SIDE_TEAM_CHANGED`)에 속한 참가자는 행이 이력으로 남지만, 정정·재입력 리비전의 `actualParticipants`에는 들 수 없어요(`422 PARTICIPANT_INVALID`).

`officializeResultRevision` also writes `V1TournamentFixture.status = 'completed'` for the game's own fixture, in the same transaction as the `currentOfficialRevisionId` swap (idempotent on repeat officialize, e.g. a later correction). This is the one exception to the "`V1TournamentFixtureStatus` is dead/unmaintained" note elsewhere in this file: that note describes `GamesService` and the operations board's read path, neither of which ever advances the column. `GameResultBracketProjectionService.project` (Task 9) gates bracket advancement on the source fixture's `status` already being `'completed'`, and nothing wrote that column before this lane -- so bracket advancement could never actually fire. Officialize is this fixture's authoritative "result decided" moment, so this lane writes it synchronously here, keeping the async `GAME_RESULT_OFFICIAL` projection's read consistent with no eventual-consistency gap. Void 는 이 값을 되돌리지 않는다(reject/request_supplement 는 Task 166 에서 사라졌다).

Making bracket advancement actually reachable (the fix above) exposed a second, pre-existing Task 9 defect in `GameResultVoidProjectionService.hidePublicCache`: it used to both `UPDATE` every current row for the game to `is_current = false` AND `INSERT` (upsert) a new cache row keyed by the VOID revision's own id, hardcoded to `is_current = false`. That `INSERT` always violated the `v1_guard_game_official_result_cache` BEFORE INSERT trigger (an invariant, not owned by this lane), which requires any inserted row's `revision_id` to reference a revision whose `state = 'OFFICIAL'` -- a VOID revision never qualifies. The always-thrown exception rolled back the *entire* handler transaction, silently undoing the correct `UPDATE` too (the outbox worker just retries in the background; nothing surfaces synchronously). Before this lane's officialize fix, this was unobservable: `GameResultBracketProjectionService.project` also always threw during officialize, so no cache row for this game was ever durably committed in the first place, and "every row is `is_current = false`" was vacuously true over an empty result set. Now that officialize's cache writes actually commit, `hidePublicCache` only performs the `UPDATE`; it no longer inserts a marker row for the VOID revision (nothing reads `v1_game_official_result_cache` expecting one -- "no OFFICIAL revision is current" is already fully represented by every existing row for the game being `is_current = false`).

| Method and route | Body | Result | Actor |
|---|---|---|---|
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/supersede-and-submit` | `SupersedeAndSubmitGameResultRevisionDto {expectedVersion,clientCommandId,score,actualParticipants,eventsHash,mvpParticipantId?,reason}` | atomically creates and submits a same-game successor with a fresh 24h/48h review SLA; base must be `SUBMITTED`, otherwise `409 RESULT_RESUBMISSION_NOT_ALLOWED` with zero new rows | `tournament_director`/`platform_ops` |
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/officialize` | `OfficializeGameResultRevisionDto {expectedVersion,clientCommandId,projectionPreviewHash}` | moves a `SUBMITTED` revision (STANDARD flow) or a correction `DRAFT` (CORRECTION flow) to `OFFICIAL`, atomically swaps `currentOfficialRevisionId`, writes `GAME_RESULT_OFFICIAL` outbox | `platform_ops`; `tournament_director` for assigned tournaments without a flag; league directors require `DIRECTOR_OFFICIALIZE=on` (re-checked on every call) |
| `POST /api/v1/games/:gameId/result-revisions/:revisionId/void` | `VoidGameResultRevisionDto {expectedVersion,clientCommandId,reason}` | appends an immutable `VOID` revision and swaps the current pointer; `revisionId` must be the game's CURRENT official revision (`409 REVISION_MUST_BE_SUPERSEDED` otherwise); `409 NEXT_FIXTURE_CONFLICT` before the pointer swap if a downstream bracket fixture already advanced past `scheduled` | same as officialize |
| `POST /api/v1/games/:gameId/corrections` | `CreateGameResultCorrectionDto {expectedVersion,clientCommandId,baseRevisionId,reason,changes:{score,actualParticipants,eventsHash,mvpParticipantId?}}` | creates a same-game superseding `DRAFT`; creation alone never swaps the pointer. `baseRevisionId` 는 게임의 현재 포인터여야 하고, 그 리비전이 `OFFICIAL` 이면 정정(CORRECTION), `VOID` 면 무효 후 재입력(VOID_REENTRY)으로 동작해요 | `tournament_director`/`platform_ops` (not flag-gated) |

**`baseRevisionId` on `POST .../corrections` must be the game's CURRENT `currentOfficialRevisionId`, not merely any revision whose own `state` column happens to read `OFFICIAL`.** Once a revision is superseded -- by a later correction's officialize, or by a void -- its `state` column stays `OFFICIAL` forever; only the game's separate `currentOfficialRevisionId` pointer moves. `createResultCorrection` now checks `game.currentOfficialRevisionId === base.id` before ever creating the draft (`409 REVISION_MUST_BE_SUPERSEDED` otherwise, zero new rows) -- the earlier defect this closes (checking `base.state === OFFICIAL` alone) was never exploitable end-to-end, because `officializeResultRevision`'s own CORRECTION-flow re-check already blocks such a stale draft from ever reaching `OFFICIAL`, but the stale draft could still be created and left dangling with no test covering that path. `tournament-officialize.integration-spec.ts` now covers it directly.

Every route requires `V1AuthGuard` and reuses the [game aggregate](./games.md)'s versioned mutation/idempotency rules verbatim: `Idempotency-Key` must equal the body's `clientCommandId` (`422 COMMAND_IDEMPOTENCY_KEY_MISMATCH` otherwise); a stale `expectedVersion` is `409 VERSION_CONFLICT`; a replayed key with an identical payload hash returns the original response with `replayed:true`; a replayed key with a different payload hash is `409 IDEMPOTENCY_PAYLOAD_CONFLICT`. Every mutation's actor is resolved through `TournamentStaffAccessService.assertAccess({action:'result_review'|'result_officialize',...})` against the game's owning tournament (via `V1TournamentFixture.tournamentId`) -- a team-match-sourced game (no `tournamentFixtureId`) is `404 GAME_NOT_FOUND` for every route in this table, since these actions exist only for `TOURNAMENT_FIXTURE` games.

### Errors

| HTTP | Code | Meaning |
|---|---|---|
| `401` | — | unauthenticated |
| `403` | `STAFF_SCOPE_DENIED` | actor is not `platform_ops` and holds no `tournament_director` assignment for this game's tournament |
| `403` | `DIRECTOR_OFFICIALIZE_DISABLED` | a league `tournament_director` attempted officialize/void while the flag is `off`; assigned tournament directors are exempt |
| `404` | `GAME_NOT_FOUND` | game not found, or not `TOURNAMENT_FIXTURE`-sourced |
| `404` | `RESULT_REVISION_NOT_FOUND` | `revisionId`/`baseRevisionId` does not belong to this game |
| `409` | `VERSION_CONFLICT` \| `IDEMPOTENCY_PAYLOAD_CONFLICT` \| `COMMAND_CONCURRENCY_CONFLICT` | standard versioned-mutation/idempotency races |
| `409` | `TERMINAL_REVISION_IMMUTABLE` | the target revision is already terminal (`CHANGE_REQUESTED`/`OFFICIAL`/`VOID`) |
| `409` | `RESULT_RESUBMISSION_NOT_ALLOWED` | `supersede-and-submit` base is not `SUBMITTED` |
| `409` | `RESULT_ALREADY_OFFICIAL` | `officialize` STANDARD flow: the game already has a current official revision — use a correction instead |
| `409` | `PROJECTION_PREVIEW_MISMATCH` | `officialize`'s `projectionPreviewHash` does not match the revision's current content |
| `409` | `REVISION_MUST_BE_SUPERSEDED` | a correction officialize no longer supersedes the current pointer; a void target is not the current official revision; or a correction's `baseRevisionId` is not the current official revision |
| `409` | `NEXT_FIXTURE_CONFLICT` | void blocked because a downstream bracket fixture already advanced past `scheduled` |
| `422` | `PARTICIPANT_INVALID` \| `PARTICIPANT_SIDE_MISMATCH` \| `SCORE_EVENT_MISMATCH` \| `SCORE_INVALID` \| `EVENT_INVALID` | `supersede-and-submit`/`corrections` content invariant violations |
| `422` | `RESULT_SEND_OFF_MISSING` | `supersede-and-submit`/`corrections`: a participant has two or more yellows and no red (2026-12-25) |
| `422` | `RESULT_SEND_OFF_DUPLICATED` | `supersede-and-submit`/`corrections`: a participant has two or more reds and more than the base revision stored for them (2026-12-25) |

## 어드민 빠른 결과 확정 (Task 20261057)

대진 그림 편집기에서 점수만 넣어 경기를 곧바로 공식 확정하는 경로예요. 테스트·비상용이고, 실제 경기의 득점자는 라이브 콘솔이 정본이에요.

| Method and route | Body | Result | Actor |
|---|---|---|---|
| `POST /api/v1/admin/games/:gameId/quick-result` + 헤더 `Idempotency-Key` | `QuickResultDto {clientCommandId(uuid),expectedVersion,score:{home,away,penalties?:{home,away}}}` | `201 {gameId,revisionId,version,score}` | 플랫폼 어드민 `owner`·`ops` 또는 해당 대회의 활성 디렉터. 리그 디렉터·비배정 사용자·support 단독은 `403 PERMISSION_DENIED` |
| `POST /api/v1/admin/games/:gameId/events/:eventId/correct-time` + 헤더 `Idempotency-Key` | `AdminCorrectGameEventTimeDto {expectedVersion, clientCommandId, clockMs(int ≥ 0), reason(1–200자, 공백만 불가)}` | `201 {gameId,revisionId,revision,revisionState:'OFFICIAL',version,replayed,eventTimeCorrection:{eventId,correctionEventId,period,previousClockMs,clockMs,supersededRevisionId}}` | **플랫폼 어드민 `owner`·`ops` 만**(MD-QA #187). support 는 컨트롤러에서, 대회 디렉터는 서비스에서 `403 PERMISSION_DENIED`(빠른 결과와 달리 디렉터 예외 없음) |

- **확정 뒤 사건 시각 정정**(위 `correct-time`, MD-QA #187): 대회·정규 리그 경기의 현재 공식 리비전이 `OFFICIAL` 일 때만 열린다(아니면 `409 RESULT_NOT_OFFICIAL` — 확정 전에는 운영 콘솔 `POST /games/:gameId/events/:eventId/correct-time` 을 쓴다). 원본 사건은 고치지 않고 `TIME_CORRECTION` 행(`payload.lane='PLATFORM_ADMIN'`, 이전·새 시각·사유, 주체=어드민)을 덧붙인다. 공식 리비전의 골 분(`goalEvents[].minute`)·카드 분(`cards.events[].minute`) 스냅샷이 바뀌면 같은 점수·선수 기록·MVP·종결 사유·eventsHash 의 후속 `OFFICIAL` 리비전(`supersedesId`=이전 공식, 사유 `어드민 사건 시각 정정: …`)을 세우고 공식 포인터를 옮긴 뒤 `GAME_RESULT_OFFICIAL` 을 발행해요. 분이 그대로면(파울·교체, 같은 분 안) 리비전은 그대로다. 점수가 같으므로 진출·순위는 바뀌지 않는다. 감사 로그 `EVENT_TIME_CORRECT_OFFICIAL` 에 사유와 이전·새 시각이 남는다. 같은 피리어드 안·범위·취소된 사건·정정 불가 타입 오류는 콘솔 경로와 같다.
- 한 Serializable 트랜잭션에서 `DRAFT` 리비전(점수, `goalEvents=[]`, `eventsHash=hash([])`, `reason='[quick-result]'`) → 참가자(최신 라인업 리비전의 선수 전원, `started=true`, 기록 0) → `OFFICIAL`(상태 머신 흐름 `ADMIN_QUICK`)로 쓰고, 게임을 `ENDED` 로 옮긴 뒤 열린 피리어드를 닫고 팀매치를 `completed` 로 만들어요. 대회 경기는 같은 트랜잭션에서 승자를 다음 칸으로 진출시켜요(`409 NEXT_FIXTURE_CONFLICT` — 다음 경기가 이미 시작됐어요).
- outbox 는 `GAME_RESULT_OFFICIAL` 하나뿐이에요(`GAME_RESULT_SUBMITTED` 없음). 순위·전적·개인 기록(출전)·리그 완료·알림은 일반 확정과 같은 워커가 처리해요. 운영 감사 액션은 `QUICK_RESULT` 예요.
- 무효(void) 뒤 재입력이면 VOID 리비전을 `supersedesId` 로 승계해요. 복구 옵션 없는 무효는 팀매치 상태를 되돌리지 않으므로 이 경우에만 팀매치 `completed` 도 허용해요.
- 승부차기는 점수 두 개만 받아요. 검증 순서와 코드는 `end` 와 같고(`TOURNAMENT_PENALTY_REQUIRED` / `TOURNAMENT_PENALTY_NOT_ALLOWED` / `TOURNAMENT_PENALTY_INVALID`) 킥 수는 요구하지 않아요. 무효된 옛 승부차기는 승계하지 않아요.
- 득점 기록이 없는 경기의 `POST /games/:gameId/corrections`(와 `supersede-and-submit`)는 승부차기 킥 수(`takenHome`/`takenAway`)를 요구하지 않아요(`TOURNAMENT_PENALTY_KICK_COUNTS_REQUIRED` 면제). 킥 수를 실으면 결판 판정(`TOURNAMENT_PENALTY_UNDECIDED`)은 그대로 해요. 득점 기록이 있는 경기는 지금처럼 요구해요.

### 오류

| HTTP | Code | 언제 |
|---|---|---|
| `403` | `PERMISSION_DENIED` | 플랫폼 운영자(owner·ops) 또는 해당 대회의 활성 디렉터가 아니에요 |
| `409` | `QUICK_RESULT_UNSUPPORTED` | 대회·정규 리그 팀매치가 아니에요(친선 등) |
| `409` | `QUICK_RESULT_NOT_AVAILABLE` | 진행 중이거나 결과가 이미 있어요(확정 전 결과 포함 — 정정·확인을 써요) |
| `409` | `QUICK_RESULT_FIXTURE_CANCELLED` | 팀매치가 취소됐어요 |
| `409` | `QUICK_RESULT_HAS_LIVE_RECORDS` | 득점 기록이 있어요 |
| `409` | `QUICK_RESULT_TEAMS_REQUIRED` | 한쪽이라도 팀이 정해지지 않았어요 |
| `409` | `QUICK_RESULT_ROSTER_SYNCING` | 이 경기의 명단 재계산이 끝나지 않았어요(잠시 뒤 다시 시도) |
| `409` | `QUICK_RESULT_ROSTER_EMPTY` | 재계산이 끝났는데도 한 사이드의 출전자가 0명이에요(팀에 등록된 선수가 없어요 — 기다려도 달라지지 않아요) |
| `409` | `NEXT_FIXTURE_CONFLICT` \| `VERSION_CONFLICT` \| `IDEMPOTENCY_PAYLOAD_CONFLICT` | 다음 경기 시작 / 낡은 `expectedVersion` / 같은 키에 다른 본문 |
| `422` | `COMMAND_IDEMPOTENCY_KEY_MISMATCH` | `Idempotency-Key` 가 `clientCommandId` 와 달라요 |

`withResultCommand` 의 멱등 충돌은 이제 원시 예외 대신 `409 IDEMPOTENCY_PAYLOAD_CONFLICT` 로 번역돼요(위 Task 22 표의 문서와 같은 동작).

## Fixture videos (highlight/broadcast clips)

`apps/v1_api/src/tournaments/videos/**`. Writes to `V1TournamentFixtureVideo`, which had a read
path (public records, admin bracket, the results page player) and a seed script but **no production
write path at all** — the only write-shaped DTO was `RecordResultDto.videos` on a route that always
throws `409 TOURNAMENT_RESULT_DERIVED_ONLY`. That dead input was removed in the same change.

| Method and route | Body | Result | Actor |
|---|---|---|---|
| `GET /api/v1/tournament-ops/tournaments/:tournamentId/videos` | — | `{items: [{fixtureId,round,fixtureNumber,legNumber,groupName,displayTitle,scheduledAt,status,homeTeamName,awayTeamName,videos[]}]}` (`groupName` is `null` outside any group; `displayTitle` is the operator-set match title, `null` when none) | tournament-wide `read` (so `platform_ops`, `tournament_director`, `support_readonly`) |
| `GET /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/videos` | — | `{items: FixtureVideo[]}` | `read` on that fixture (adds scoped `field_operator`) |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/videos` | `{url, title?}` | created `FixtureVideo` (`201`) | `event_append` on that fixture |
| `POST /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/videos/upload` | multipart `files` (exactly one MP4/WebM/MOV, 200MB) + optional `title` text field | created `FixtureVideo` (`201`) | `event_append` on that fixture |
| `DELETE /api/v1/tournament-ops/tournaments/:tournamentId/fixtures/:fixtureId/videos/:videoId` | — | `{deleted:true}` | `event_append` on that fixture |

`FixtureVideo` is `{id,title,url,sortOrder,source,createdAt}` where `source` is `upload` (our own
`/uploads/...` path) or `external` (an `http`/`https` link). Source is derived from the URL shape,
not stored — no schema change was needed.

- **Actor mapping.** Registration/removal is authorized as `event_append`, the only record-append
  action a `field_operator` holds (`tournament-staff-policy.ts`'s `allowsRoleAction`), so directors
  and platform ops can register anywhere in their tournament while a field operator can register
  only on the fixtures (or field) their assignment scopes. `support_readonly` holds `read` only and
  therefore gets `403 STAFF_SCOPE_DENIED {reason:"ROLE_ACTION_DENIED"}` on every write here.
- **Authorization happens in the service, not in `TournamentStaffGuard`.** The guard can only see
  route parameters, and a field-scoped `field_operator` needs the fixture's `fieldId` to be
  authorized at all — the same reason `TournamentFixtureLineupService` authorizes in the service.
  Existence is checked only *after* authorization, so a denied caller cannot use `404` vs `403` as
  a fixture-existence oracle.
- **URL validation** (`fixture-video-url.ts`): `http`/`https` only (so `javascript:`, `data:`,
  `vbscript:`, `file:` and protocol-relative `//host/...` are rejected), no embedded credentials,
  and upload paths must stay inside `/uploads/` (encoded traversal included) with an `mp4`/`webm`/
  `mov` extension. A rejected URL is `400 FIXTURE_VIDEO_URL_INVALID` with `details.reason`.
- **An upload URL may only be registered by the account that uploaded it** — the `V1UploadAsset`
  row must exist, be `kind: video`, and be owned by the caller (`400
  FIXTURE_VIDEO_UPLOAD_NOT_FOUND` otherwise), so a leaked URL cannot be attached to arbitrary
  fixtures.
- **Upload and registration are one request** so a failed registration never leaves an unreferenced
  200MB file; if registration fails after storage the file and its asset row are rolled back, and
  an authorization failure discards multer's temp files (multer writes them before the handler
  runs).
- **Deleting a video reclaims its file.** When no other `V1TournamentFixtureVideo` row references
  the same URL, the physical file and the `V1UploadAsset` row (which carries the uploader's
  retained-storage quota) are deleted; a filesystem failure keeps the ledger row and logs an error
  rather than orphaning an untracked file. External links have nothing to reclaim. Cascade deletes
  (fixture removal) do not pass through this service — see the service doc comment.
- Limits: 10 videos per fixture (`409 FIXTURE_VIDEO_LIMIT_EXCEEDED`), no duplicate URL within a
  fixture (`409 FIXTURE_VIDEO_DUPLICATE`), upload route throttled to 3/min.

### Task 150 official goal timeline correction (2026-08-19)

SupersedeAndSubmitGameResultRevisionDto and
CreateGameResultCorrectionDto.changes accept optional goalEvents arrays with
id, sideId, participantId, minute, period, and ownGoal. When present, this
revision snapshot—not the frozen raw event stream—is the validation and public
projection source. The server returns 422 RESULT_GOAL_TIMELINE_INVALID if its
score total, scorer side, own-goal opposing side, or participant goal totals
do not agree. The correction UI also edits knockout penalty home/away scores
and firstKickSideKey. Score edits include actual `takenHome`/`takenAway` kick
counts; missing historical counts are not inferred. Both counts must be present
together and at least the corresponding scored count. A correction that explicitly
sets `penalties.operatorOverride: false` opts out of inheriting the base revision's
override, even when the successful-kick scores are unchanged. False is normalized
to an absent stored override; the normal shootout-conclusion gate still runs.

## 2026-10-13 정규 리그 운영 조회

- 운영 보드 항목의 `homeTeamName`, `awayTeamName`은 권한이 검증된 Game 사이드 표시 이름이다(`string | null`). 운영·결과 검토·정정에서 같은 주차의 경기를 구분한다.
- 리그의 `fieldId`, `fieldName`은 TeamMatch의 실제 배정 값이며 경기장 필터도 적용한다. 없는 라운드·경기 번호·차수는 계속 `null`이다.
- 내 스태프 배정의 `fixtures[]`에 MatchDetails가 없는 정규 리그 경기도 포함한다. 대회 소유권·리그 종류·담당 경기/경기장 범위를 검증하며 리그의 `round`, `fixtureNumber`, `legNumber`는 `null`이다. 만료·해제 배정, 다른 대회, 삭제 경기의 제외 규칙을 유지한다.
