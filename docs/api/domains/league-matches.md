# League matches

League creation is exposed under `/api/v1/admin/league-matches` and public
league reads under `/api/v1/league-matches`.

Creation validates a non-null `maxTeams` against the number of distinct selected `teamIds`
before opening its write transaction. A smaller capacity returns
`422 LEAGUE_CAPACITY_BELOW_TEAM_COUNT`; no league or registration is created. The creation form
uses the same lower bound and preserves the unlimited (`null`) option.

The explicit-start lifecycle also protects result draft creation and submission, including
platform operations actors: pre-start `draft/open/closed` returns `409 LEAGUE_NOT_STARTED`.
See the [game result gate](./games.md#explicit-start-league-result-gate-2026-10-19).


## League display states (2026-10-19)

The user-facing lifecycle has exactly four states: **모집완료 · 진행 중 · 보류 · 종료**.
Compatible API values remain `draft | active | on_hold | completed`.
Stored `draft`, `open`, and `closed` all map to `draft` and display **모집완료**;
`in_progress` displays 진행 중, `on_hold` 보류, and `completed`/`cancelled` 종료.
There is no separate 준비 중 or 모집 중 lifecycle state. Shared labels cover common/public
detail, fixtures, my leagues, admin lists/header/modal, season tiers, roster and staff entry.
Registration availability/deadline and publication remain separate facts; changing a label does
not close registration, change `isPublic`, start a game, or rewrite historical rows.
The public list's compatible `status=draft` filter selects all three pre-start storage values,
matching `GET /league-matches?state=draft`; ordinary tournament drafts remain hidden.
`GET /league-matches?teamId=` (team detail "참가 중인 경기 > 리그") returns only leagues the team is confirmed in.
`cancelled` leagues are left out; finished ones (`completed`, or past their last day) **stay** and come last through the
state-group order (in progress → before start → finished). Since 2026-12-19 the list no longer drops finished leagues —
every caller that passes `teamId` now receives them too. Without `teamId` nothing changes.

## New league lifecycle (2026-10-18)

New independent leagues and new series seasons are stored as `closed` (모집완료), with
no registration deadline. No existing rows are backfilled. Admin list/detail include
`lifecycleStatus` and authoritative `registrationOpen` alongside the compatible `state` (`closed` still maps to `draft`).
The admin header shows 모집완료 and 리그 시작하기. Confirming the existing state
endpoint with `{ "state": "active" }` starts the league with the existing mutation-admin
permission and `league_match.start` audit. Normal error handling and query invalidation apply.
For new explicit-start leagues, fixture generation/regeneration, slot assignment and result
activity never promote the pre-start `draft`/`open`/`closed` stage. Starting a game of a new explicit-start league in `draft`, `open`, or `closed` returns `409 LEAGUE_NOT_STARTED` inside
the command transaction, before any game-state write. Once explicitly started, games use
normal start rules. Existing `draft`/`open`/`closed` automatic promotion is retained when `requiresExplicitStart=false`; only new rows explicitly set it to `true`. Explicit
registration reopening still uses the existing deadline contract independently of lifecycle.
An additive migration adds `requiresExplicitStart` (database default `false`). Existing rows and writes from old application versions keep `false`, preserving all existing lifecycle behavior, including stored `closed`. Only the new league creation boundary opts in with `true`; create/edit DTOs do not accept this internal flag. Deploy the migration before the new application; rollback keeps the column and requires no data rewrite.

## Public visibility

`V1Tournament.isPublic` (`v1_tournaments.is_public`) controls publication separately
from league lifecycle and soft deletion. It defaults to `true`, including existing
rows after migration. Public discovery and direct public reads require it to be
`true`; authenticated membership alone does not bypass publication. Admin league
reads and operations keep access to unpublished leagues.

`PATCH /api/v1/admin/league-matches/:leagueId/visibility` accepts only
`{ "isPublic": boolean }` and returns `{ leagueId, isPublic }` in the standard
success envelope. It requires an active mutation administrator and records the
publication change in the existing admin audit. The admin league detail includes
`isPublic` so settings hydrate from the actual league. The HTTP validation pipe
preserves the original JSON type for this field: strings (including `"false"`),
numbers, arrays, objects, null and a missing value return `400 VALIDATION_ERROR`.

`GET /api/v1/admin/league-matches` accepts an optional `visibility=public|hidden` filter next to
`seriesId` (any other value returns `400`); omitting it lists every league.

The same endpoint also accepts `q` (trimmed, max 100 characters; case-insensitive substring match on the
league title or its series title) and `status=draft|open|closed|in_progress|completed|on_hold` (any other
value returns `400`). `status` follows the status pill the admin table draws: a leftover `cancelled` row
counts as `completed` because leagues have no cancel state (they use `on_hold`). The response is
`{ items, summary }`, where `summary = { total, byStatus }` applies `q`, `visibility` and `seriesId` but not
`status`, so the status chips keep their counts while one is selected. The list is not paginated and
rows with a broken integrated-axis mirror are left out of both `items` and `summary`. The admin league hub
shows the search box and these status chips; it has no series chips (the series tab groups leagues by series),
while the API still accepts `seriesId` for existing callers.

Unpublishing removes the league from home discovery, league and tournament public
lists, API-backed search and sitemap discovery. Direct public league, standings,
fixture and associated public game reads return the normal not-found error.
Publication changes preserve lifecycle, registrations, fixtures and result
visibility policies. Re-publishing makes the preserved league data public again.

Production rollout requires the additive migration and API/web deployment before
changing a league setting. A database-only change ahead of the serving API cannot
enforce publication. Production promotion from dev to main is performed by the user.

## Manual completion (리그 종료)

`POST /api/v1/admin/league-matches/:leagueId/complete` (optional `reason`, max 200) closes an
`active` league whose remaining fixtures are all settled — the same rule as the automatic
transition (`shouldCompleteLeague`: at least one non-cancelled, non-voided fixture and every one of
them has an official result). The automatic transition additionally waits for the league's
`plannedFixtureCount` when one is set: while fewer non-cancelled fixtures exist than planned, the league
stays `active` even if every existing fixture is official (so a league built one fixture at a time is not
closed after each game). Manual completion ignores `plannedFixtureCount`.

An existing `draft` league (stored `draft`/`open`/`closed`, with `requiresExplicitStart=false`) moves to `active` on its own when one of its games is
started (after the start command commits; status-change reason `game_started`) or when a result becomes
official (quick result, forfeit or console end + confirm; reason `result_confirmed`). `on_hold` and
`completed` leagues are never touched. Automatic completion only runs on result confirmation and fixture
cancellation, so a league reopened with `revert-completion` without any fixture change used to stay
`active` (MD-QA #93). Fixtures still waiting for a result return `409 LEAGUE_FIXTURES_PENDING`; a
draft or on-hold league returns `409 LEAGUE_NOT_ACTIVE`; an already completed league returns
`alreadyProcessed: true`. Records `league_match.complete` in the admin audit and returns
`{ leagueId, state: "completed", alreadyProcessed }`.

## State change (상태 변경)

`POST /api/v1/admin/league-matches/:leagueId/state` takes `{ "state": "draft" | "active" | "on_hold" | "completed", "reason"?: string }`
(reason max 500) and is the single endpoint behind the admin "상태 변경" button. It reuses the rules of the
endpoints below instead of adding new ones:

- `on_hold` → hold (reason required, otherwise `422 LEAGUE_REASON_REQUIRED`).
- From `on_hold`, only the remembered pre-hold state is accepted (resume); any other target returns
  `409 LEAGUE_ON_HOLD`.
- `completed` → manual completion (same `409 LEAGUE_FIXTURES_PENDING` / `LEAGUE_NOT_ACTIVE`).
- `active` from `completed` → revert completion. `active` from `draft` (stored `draft`/`open`/`closed`)
  starts the league (stored `in_progress`, audit `league_match.start`). Before this, only fixture
  generation moved a league to active.
- `draft` from `active` returns to stored `closed` (모집완료; compatible response state remains `draft`, audit `league_match.revert_to_draft`) only while no
  game has started (`LIVE`/`PAUSED`/`ENDED`); otherwise `409 LEAGUE_HAS_STARTED_GAMES`. `draft` from
  `completed` returns `409 LEAGUE_NOT_ACTIVE` (revert to active first).
- Asking for the current state returns `alreadyProcessed: true`.

The admin modal labels the `active` → `draft` target 시작 취소 → 모집완료. Fixtures, teams, publication and registration deadline remain unchanged;
registration availability still follows the deadline independently. The league can be explicitly started again with `active`.

Returns `{ leagueId, state, alreadyProcessed }`. The individual `hold`/`resume`/`complete`/`revert-completion`
endpoints stay for compatibility.

## Hold and resume (보류)

A regular league is put on hold instead of being cancelled (2026-10-07).
`POST /api/v1/admin/league-matches/:leagueId/hold` requires `{ "reason": string }`
(1–500 chars) and an active mutation administrator. It sets the stored status to
`on_hold` (league `state: "on_hold"`), sets `isPublic` to `false` so the league and
its fixtures disappear from every public read, and keeps fixtures, results and
registrations untouched — remaining fixtures are **not** cancelled. The previous
status and visibility are kept in `held_from_status` / `held_from_public`.
Completed or cancelled leagues return `409 LEAGUE_NOT_HOLDABLE`; holding an
already-held league returns `alreadyProcessed: true`.

`POST /api/v1/admin/league-matches/:leagueId/resume` (optional `reason`) restores the
remembered status and visibility and clears both columns. A league that is not on
hold returns `alreadyProcessed: true`. While on hold,
`PATCH .../visibility` with `isPublic: true` returns `409 LEAGUE_ON_HOLD`; resuming
restores visibility. Both actions record `league_match.hold` / `league_match.resume`
in the admin audit and return `{ leagueId, state, isPublic, alreadyProcessed }`.
A concurrent status or visibility change returns `409 LEAGUE_STATE_CHANGED`;
hold compares both values so a newly private league is never restored as public.
When resume restores `active` and every non-cancelled, non-voided fixture already has an
official result, the league is completed in the same transaction (status-change reason
`hold_released`) and the response returns `state: "completed"` (MD-QA #93).
While on hold, fixture generation and regeneration return `409 LEAGUE_ON_HOLD`
without creating or cancelling fixtures. Both actions recheck the status after
locking the parent league row, including a hold committed during plan calculation.
A completed or cancelled league rejects the same generation, template and slot-assignment
actions with `409 LEAGUE_ENDED`; releasing slots on registration cancellation is not guarded.
`POST .../fixtures/manual` and `PATCH .../fixtures/:teamMatchId` (update-fixture) also return
`409 LEAGUE_ENDED` for a completed or cancelled league, but unlike generation they stay allowed
while the league is on hold. Update-fixture writes the fixture first and then takes the league row
with `FOR SHARE NOWAIT` and re-checks the status, so an edit that overlaps the final result completing
the league is either rejected or committed before the completion. It never waits on the league row:
when another transaction holds it (completion, regeneration, team removal, template replacement,
manual add), the edit is rolled back with `409 COMMAND_CONCURRENCY_CONFLICT` ("잠시 후 다시 시도해
주세요"), because the league-first and fixture-first lock orders both exist and waiting would deadlock
with one of them.

Automatic completion follows the same rule from the fixture side. When the last result is officialized
(or the last remaining fixture is cancelled or voided) the completion step locks the league row with
`FOR UPDATE NOWAIT` while its caller still holds the game row. If regeneration, template replacement
or another league-first operation holds the league row, completion gives up with the same retryable
`409 COMMAND_CONCURRENCY_CONFLICT`: the result projection worker retries it later (its retry backoff
outlasts the 45-second league-lane transactions), an operator cancellation can be retried, and the
league-first operation proceeds (for example to its own `BRACKET_LOCKED` check) instead of being killed
as a deadlock victim. Team removal and hold release already hold the league row in the same
transaction, so they are unaffected; manual completion (`complete`) gets the same retryable 409 when
the league row is busy.

While a league is on hold or deleted (and while a tournament is deleted),
already-scheduled notifications for its fixtures are suppressed at fire time (the
outbox rows are kept, so resuming or restoring re-enables the next firing): game
day-before/kickoff reminders and lineup reminders/todos, the admin result-entry
reminder, team schedule RSVP-deadline and guest-recruitment-close reminders for
fixture schedules, and the league roster-submission reminder. The same fixtures also
leave members' schedules, calendar feeds, widgets and the home next game. The rule
lives in `src/common/competition/competition-visibility.ts` (`LIVE_*` for member and
notification surfaces, `PUBLIC_*` = live + `isPublic` for public pages and records).

## Open registration (접수 시작하기)

League registration follows the tournament rule since 2026-10-27: teams can apply only while the
stored `status` is `open` and the deadline (if any) has not passed (`src/tournaments/registration-window.ts`,
shared with tournaments, the public list SQL and the web gate). Starting the league (`in_progress`)
closes registration; `on_hold` never accepts.

`POST /api/v1/admin/league-matches/:leagueId/open-registration` (HTTP 200) moves a pre-start league
(`draft` or `closed`) to `open`, or only changes the deadline of a league that is already `open`.
Body `{ "registrationDeadlineAt"?: ISO string | null }`: omitted keeps the stored deadline, `null`
opens without a deadline (accepting until close-registration), a string sets it. A deadline at or
before now returns `422 LEAGUE_REGISTRATION_DEADLINE_PAST` — including an omitted deadline whose
stored value is already past. Response `data`:
`{ leagueId, lifecycleStatus: 'open', registrationOpen: true, registrationDeadlineAt }`.

| Case | Response |
|---|---|
| unknown league id, or a tournament id | `404 LEAGUE_NOT_FOUND` |
| soft-deleted league | `409 LEAGUE_MIRROR_MISSING` |
| `on_hold` | `409 LEAGUE_ON_HOLD` |
| `in_progress` / `completed` / `cancelled` | `409 LEAGUE_REGISTRATION_NOT_ALLOWED` |
| status changed between read and write | `409 LEAGUE_STATE_CHANGED` |

The write records `league_match.open_registration` with before/after deadline, and a status change
log entry when the status actually moves to `open`.

## Close registration (접수 마감하기)

`POST /api/v1/admin/league-matches/:leagueId/close-registration` (HTTP 200) takes an
optional `{ "reason": string }` (max 200 chars; whitespace-only becomes `null`) and
requires an active mutation administrator (support and non-admins get
`403 PERMISSION_DENIED`). It moves an `open` league to `closed`; the deadline and submitted
registrations stay as they are and nothing is sent to teams. Reopening (before the league starts)
is `POST .../open-registration`.

Response `data`: `{ leagueId, lifecycleStatus, registrationOpen: false, registrationDeadlineAt, alreadyProcessed }`.
A league that is not `open` returns `alreadyProcessed: true` with its current `lifecycleStatus`,
no write and no audit row.

| Case | Response |
|---|---|
| unknown league id, or a tournament id | `404 LEAGUE_NOT_FOUND` |
| soft-deleted league | `409 LEAGUE_MIRROR_MISSING` |
| status changed between read and write | `409 LEAGUE_STATE_CHANGED` |

The write records `league_match.close_registration` with `reason` and a status change log
entry `open → closed`.

## Entry fee and payment instructions (참가비)

The fee is a per-team amount for the season (the league row). Payment stays bank
transfer with manual confirmation by an admin; there is no payment gateway.
`PATCH /api/v1/admin/league-matches/:leagueId/entry-fee` requires
`{ "entryFee": integer 0..100000000 }`; `bankName`, `bankAccount`, `bankHolder`
(1–60 chars, trimmed, no control characters) are optional and keep their current
value when omitted — there is no way to clear an account, only to change it.
`entryFee` is validated on the raw JSON value, so `""`, `"0"`, `null`, `false` and `[]`
are rejected with 400 instead of being coerced to a free league. `reason` is optional
(max 500; whitespace-only becomes `null`). Unknown fields return 400.

- `entryFee > 0` needs all three bank fields after merging with the stored values,
  otherwise `422 LEAGUE_PAYMENT_INSTRUCTIONS_REQUIRED`. A free league needs no account.
- `entryFeeConfiguredAt` is `null` until an admin saves the fee. `null` means "not
  set yet"; a value with `entryFee: 0` means "free, confirmed". Saving the same
  values while it is still `null` is a real change (it confirms), so it writes.
  Saving identical values when it is already set returns `alreadyProcessed: true`
  with no write and no audit.
- A reason is required (`422 LEAGUE_ENTRY_FEE_REASON_REQUIRED`, nothing saved) only
  when the amount or an account field actually changes **and** at least one active
  registration exists. Active means applied by the team itself
  (`entrySource` is `applied` or legacy `null`; operator-placed `seeded`/`promoted`
  teams do not count) and status not `draft` or `cancelled`. The count runs after the
  conditional UPDATE took the row lock, so a concurrent submit cannot slip past.
- `completed` / `cancelled` leagues return `409 LEAGUE_ENTRY_FEE_NOT_ALLOWED`; other
  codes match close-registration (`LEAGUE_NOT_FOUND`, `LEAGUE_MIRROR_MISSING`,
  `LEAGUE_STATE_CHANGED`).
- Existing registrations keep the amount they were created with: `payment.amount` is
  a snapshot taken at submit time and this endpoint never writes registration or
  payment rows. The payment-instruction block in a registration response is shown
  when that registration's own `payment.amount > 0`, not when the current league fee
  is positive (this also applies to tournaments). The bank account itself is read from
  the league row on every response.
- The server does not block opening registration while the fee is unset; the web
  confirmation modal ("무료로 열기") is the only guard.
- Audit action `league_match.entry_fee_updated`. Account number and holder are
  never written to the audit (the tournament admin update path does not either); the
  after snapshot carries `entryFee`, `entryFeeConfigured`, `bankName`,
  `hasBankAccount`, `hasBankHolder`, `bankAccountChanged`, `bankHolderChanged`.
  Request-body logging masks `bankAccount` and `bankHolder` (`[REDACTED]`).

Response `data`: `{ leagueId, entryFee, entryFeeConfiguredAt, bankName, bankAccount, bankHolder, alreadyProcessed }`.
Example payload (fake values): `{ "entryFee": 150000, "bankName": "국민은행", "bankAccount": "123-456-789012", "bankHolder": "팀밋", "reason": "참가비 조정" }`.

## Cover image (목록/상세 이미지)

`PATCH /api/v1/admin/league-matches/:leagueId/cover-image` takes
`{ "coverImageUrl"?: string | null, "listImageUrl"?: string | null }`. At least one key is required. `coverImageUrl` is the detail image; `listImageUrl` is the list image. Omitted keys are preserved; `null` removes only the specified image. Both may be updated atomically.
Only paths created by the upload endpoint are accepted (`/uploads/…`, max 1000 chars);
external URLs, `javascript:`, `..` segments and empty strings return 400. The check is
the shared `common/safe-image-url.ts` validator (campaign and sponsor behaviour is
unchanged). Allowed in every status including `on_hold`, `completed` and `cancelled`.
Last write wins. The old file is never deleted because the next season may have
inherited the same URL. A value equal to the stored one returns
`alreadyProcessed: true` without audit. Response `data`:
`{ leagueId, coverImageUrl, listImageUrl, alreadyProcessed }`; errors `404 LEAGUE_NOT_FOUND`,
`409 LEAGUE_MIRROR_MISSING`. Audit action `league_match.cover_image_updated`
(before/after both image fields).

Existing regular-league cover images are copied into `list_image_url` by migration; the original detail value is unchanged. Admin league detail returns both stored values. Public detail resolves `coverImageUrl` from the detail image, falling back to the list image; list cards prefer the list image and fall back to the detail image, matching team-match behavior. The tournament list card response keeps its existing `coverImageUrl` display contract, sourced from `listImageUrl` for regular leagues. Public tournament detail retains the detail cover and additionally exposes `listImageUrl` for leagues. Next-season creation inherits both independently.

## Default venue (기본 장소)

`GET /admin/league-matches/:leagueId` returns `defaultPlace: { name, address, latitude,
longitude, provider, providerPlaceId } | null` built from the league's venue columns
(a pin without a `kakao` provider is dropped; name and address stay).

`PATCH /api/v1/admin/league-matches/:leagueId/venue` takes
`{ venue, venueAddress?, venueLatitude?, venueLongitude?, venueProvider?, venueProviderId? }`
(same place-snapshot rules as other domains: `venue` max 200, pin fields all-or-none else
400 `PLACE_SNAPSHOT_INCOMPLETE`). The `venue` key is required (`string | null`) — a body without it is
400 `VALIDATION_ERROR` and changes nothing. `null` or blank `venue` clears the whole snapshot. Existing
fixtures are never touched; only fixtures created afterwards inherit the default. Response
`data`: `{ leagueId, defaultPlace }`; errors `404 LEAGUE_NOT_FOUND`, `409 LEAGUE_MIRROR_MISSING`.
Audit action `league_match.venue_updated` (before/after `defaultPlace`).

`PATCH /api/v1/admin/tournaments/:id` stays regular-tournament only (the #863
lock); it is intentionally not opened for leagues.

## Detail fields and season carry-over

- Admin detail (`GET /api/v1/admin/league-matches/:leagueId`) adds `sportCode`,
  `coverImageUrl`, `entryFee`, `entryFeeConfiguredAt` (ISO or `null`), `bankName`,
  `bankAccount`, `bankHolder`, `activeRegistrationCount` and `confirmedRegistrationCount`
  (both count only team-submitted registrations, so operator-seeded teams never make
  "confirmed" exceed "active"; screen hints — the final
  reason-required decision is the save transaction's own count). Bank fields are
  admin-only.
- Admin detail also returns `heldFromState` (the state resume returns to; only while on hold, otherwise
  `null`), `minPlayers`, `maxPlayers` (team roster cap, `null` = unlimited), `maxTeams`
  (participant team cap, `null` = unlimited), `confirmedCount`, `pendingPaymentCount` and `plannedFixtureCount`
  (total games chosen at creation, `null` = not set).
- Public detail (`GET /api/v1/league-matches/:leagueId`) adds `sportCode`,
  `coverImageUrl`, `entryFee`, `entryFeeConfigured` (`entryFeeConfiguredAt != null`),
  `maxTeams`, `confirmedCount` and `pendingPaymentCount`. The last two count all entry sources;
  they are separate from the admin-only application counts above.
  The raw timestamp, the bank fields and application counts are never in any public
  league response or in `/tournaments` responses. Clients must not render the fee
  when `entryFeeConfigured` is `false` — an unset fee is not "free".
- Season carry-over: `commitPromotions` (promotion/relegation commit) copies
  `coverImageUrl`, `entryFee`, the three bank fields and the team roster size (`minPlayers`,
  `maxPlayers` — `null` stays unlimited), plus `maxTeams` (`null` stays unlimited) and `genderCategory`, from the previous season's
  league of the **same tier** into the new season. `entryFeeConfiguredAt` is left
  `null`, so the new season shows as "inherited — please confirm". Values are copied,
  not linked: later edits to either season do not affect the other. First-season
  seeding and single-league creation have no previous season and are unchanged.

Rollout: the migration (`entry_fee_configured_at`, nullable add) is additive and the
screens use it after the API is deployed. Promotion from dev to main is performed by
the user.

## Create a league

Creation requires an authenticated active owner/ops administrator. The existing
mutation-admin authorization remains unchanged; support administrators cannot create leagues.

`POST /api/v1/admin/league-matches` accepts `title`, UUID `sportId`, ISO
`startsOn` and `endsOn`, and UUID `teamIds`. `teamIds` may be empty (teams can be gathered by
registration instead, 2026-10-27); fixture generation still needs at least two teams. A new league
starts as `draft` (초안) like a tournament and waits for open-registration or the explicit start.
`regionId` is a non-empty master region identifier. Master data may use stable slugs such as
`region-busan-jung`; it is not required to be a UUID.

Optional roster, participant capacity and plan fields:

- `minPlayers` / `maxPlayers` (1–50): team roster size. `maxPlayers: null` means **unlimited** — every
  eligible team member goes onto the roster (auto-fill and roster add skip the `ROSTER_FULL` check).
  Omitting them means unlimited (`minPlayers: 1, maxPlayers: null`) — the league default for every creation
  path, including league-series seeding; season carry-over copies the previous season's values instead.
  The 6/10 column default applies to tournaments only. `minPlayers > maxPlayers` returns
  `422 LEAGUE_ROSTER_RANGE_INVALID`. Responses that carry `maxPlayers` (admin league detail and tournament detail for a league) may return `null`.
- `maxTeams` (`null` or a JSON integer from 1 through 2,147,483,647): participant team cap,
  independent of `maxPlayers`. Omission or explicit `null` creates an unlimited league.
  Numeric strings, booleans, fractions, zero, negatives and larger integers return
  `400 VALIDATION_ERROR`; the server does not coerce them. The initially selected distinct
  `teamIds` become confirmed registrations and must fit the cap; otherwise creation returns
  `409 TOURNAMENT_CAPACITY_FULL` and the transaction is rolled back.
- `plannedFixtureCount` (1–500): total games planned for the league. It is only the default for the
  fixture generation form (see `fixtureCount` below); it never limits manual fixtures.
- `teamFoulThreshold` (1–20, optional): team-foul warning count — the operator console shows "다음부터 세컨 페널티킥" (notice) once a team's fouls in a period reach it, and "세컨 페널티킥" from the next foul on — with 5, the 6th foul. Omitted or `null` = default 5 (the column stays `NULL`). Editable later with `PATCH /admin/league-matches/:leagueId` and returned by the admin detail (`null` = default).
- `registrationDeadlineAt` (ISO, optional): stored for open-registration; a past value returns
  `422 LEAGUE_REGISTRATION_DEADLINE_PAST`. Creating does not open registration.
- `showTeamFouls` (boolean, optional): whether the spectator fixture page draws the live team-foul bars. Omitted on create = off (the column default is `FALSE` since 2026-11-30). Same on/off rules as `POST /admin/tournaments` (`null` is rejected; the column is `NOT NULL`).
- `entryFee` (integer 0–100,000,000, optional) with `bankName` / `bankAccount` / `bankHolder`
  (same validation as the entry-fee endpoint): sending `entryFee` confirms the fee in the same
  transaction (`entryFeeConfiguredAt` set; 0 is free). `entryFee > 0` without all three bank fields
  returns `422 LEAGUE_PAYMENT_INSTRUCTIONS_REQUIRED`. Omitting it leaves the fee unconfigured.
- `genderCategory` (`mixed` | `male` | `female`, optional, 2026-11-03): the same column and values as a
  tournament. The admin create screen requires a choice; the API keeps it optional (omitted = `null`,
  unspecified) like the tournament DTO. Roster eligibility already reads this column for league rows:
  `male`/`female` admit only that gender (`PLAYER_GENDER_MISMATCH`), `mixed` requires a profile gender.
  Leagues take no mixed quota (`genderMin*`/`genderMax*` stay `null`).

The service then verifies that the region exists, is active, and has level 2.
An unknown, inactive, or non-district identifier returns `422
LEAGUE_REGION_INVALID`. This domain check remains separate from DTO shape
validation so persisted master identifiers are accepted without allowing
arbitrary regions.

## Participant team capacity (참가팀 정원)

정규 리그(`kind=regular_league`)의 참가팀 정원은 `maxTeams`다. `maxPlayers`는 기존 팀당
선수 명단 정원이며 두 값은 서로 바꾸지 않는다. 대진 템플릿의 `teamCount`는 자리·경기를
만들 팀 수이고, 리그 목록의 `teamCount`는 현재 확정 팀 수다. 어느 값도 참가팀 상한으로
사용하지 않는다. 일반 대회와 리그 방식 일반 대회(`format=league`)의 기존 `teamCount`
정원 계약은 그대로다.

`V1Tournament.maxTeams`(`v1_tournaments.max_teams`)는 nullable 정수이고 기본 정원을
만들지 않는다. 추가 마이그레이션은 기존 리그를 모두 `null`(무제한)로 유지하며 과거
선수 수, 템플릿 팀 수나 등록 팀 수로 백필하지 않는다.

| 응답 경로 | 참가팀 정원·집계 |
|---|---|
| `GET /api/v1/admin/league-matches/:leagueId/settings` 및 성공한 `PATCH` | `maxTeams: number \| null` |
| `GET /api/v1/admin/league-matches/:leagueId` | `maxTeams`, `confirmedCount`, `pendingPaymentCount` |
| `GET /api/v1/league-matches/:leagueId` | 같은 세 필드. 비인증 공개 조회이며 기존 공개 여부 가드를 적용한다 |
| `GET /api/v1/tournaments?kind=league` | 리그 항목은 `maxTeams`, `confirmedCount`, `pendingPaymentCount`를 반환하고 `teamCount`는 생략한다 |
| `GET /api/v1/tournaments/:tournamentId`의 정규 리그 | 같은 세 필드와 기존 `minPlayers`·`maxPlayers`를 반환한다. 호환용 `teamCount`가 있어도 리그 정원으로 해석하지 않는다 |
| `GET /api/v1/league-matches` | `teamCount`는 확정 팀 수다. 이 목록은 `maxTeams`를 반환하지 않으므로 정원은 상세에서 읽는다 |

전용 `GET /api/v1/league-matches` 목록의 `items`·`pageInfo: { hasNext, nextCursor }` 계약은
유지한다. 상태 필터가 없으면 `active → draft → completed → on_hold` 순서이고 각 상태 안에서는
`createdAt DESC, id DESC`다. `nextCursor`는 `<state>:<id>` 복합값이므로 그대로 다음 요청에
보낸다. `/tournaments` 목록의 불투명 정렬 cursor와 서로 바꾸지 않는다.

`GET /api/v1/league-matches?query=`는 리그 이름, 소속 체계 이름, 구장 이름·주소, 연결된 지역(시·군·구와 시·도 이름)을 대소문자 구분 없이 부분 일치로 거른다
(`GET /tournaments?query=`와 같은 규칙). 공백으로 나눈 낱말(앞 5개)이 모두 맞아야 하고, 시·도의 다른 이름(「경기도」·「서울시」)은 그 시·도의 주소·지역도 맞다
(앞뒤 공백은 무시하고 공백뿐이면 필터 없음, 최대 50자 — 넘으면 `400`). 비공개·삭제 리그를 숨기는 기준과 상태 순서·커서는
`query`가 없을 때와 같고 `sportId`·`regionId`·`teamId`·`state`와 함께 쓸 수 있다. 통합 검색 화면이 이 값으로 리그를 찾는다.

점유 수는 `confirmedCount + pendingPaymentCount`다. `confirmed`와 `awaiting_payment`·
`payment_checking`·`paid`가 자리를 점유하며 `applied`·`seeded`·`promoted` 등 유입 출처를
가리지 않는다. `draft`·`submitted`·`waitlisted`·`cancel_requested`·`cancelled`는 점유하지
않는다. 신청 전용 `activeRegistrationCount`·`confirmedRegistrationCount`를 정원 검사에
대신 쓰지 않는다. 공개 리그 상세의 `registrationOpen`과 `nextRound.registrationOpen`은
수명주기·신청 마감에 더해 모든 출처의 확정·결제 대기 점유를 `maxTeams`와 비교한다.
유한 정원이 가득 차면 `false`이며 `maxTeams: null`은 정원 때문에 닫히지 않는다.
관리자 상세와 모집 열기 응답의 `registrationOpen`은 기존 모집 창 판정으로 유지하므로,
공개 상세의 정원 포함 판정과 구분한다.

신청 생성·제출, 운영자 직접 팀 추가, 참가 확정·대기 승격, 취소 요청 철회·잔류 처리에
공통 정원을 적용한다. 한도를 채운 리그에서 자리를 새로 차지하려 하면
`409 TOURNAMENT_CAPACITY_FULL`이다. 이미 점유 중인 자기 등록을 결제 대기에서 확정으로
옮길 때는 자기 자리를 중복 계산하지 않는다. `waitlisted`는 자동 확정 약속이 아니며
운영자가 확정할 때 빈자리를 다시 확인한다. 정원이 필요하면 기본 정보 수정에서 먼저
늘리거나 `null`로 해제한다. 제출·확정·직접 추가·복원과 정원 저장은 같은 대회 행을
잠근 뒤 현재 값과 점유를 다시 확인한다.

웹 계약 fixture는 `apps/v1_web/src/test/msw/league-capacity-fixtures.ts`와
`league-capacity-handlers.ts`에서 유한 정원·무제한·유입 출처별 점유·저장 오류를 재현한다.
MSW는 메모리 상태를 사용하므로 PostgreSQL 행 잠금, 동시 접수, 실제 공개 목록 응답을
검증하는 근거가 아니다. 실제 DB 경합 시나리오는
`apps/v1_api/test/league-matches/league-capacity.integration-spec.ts`에 있으며 실행 결과와
alpha 검증 여부는 별도 증거로 확인한다.

## Create a league series

`POST /api/v1/admin/league-series` accepts `title`, UUID `sportId`, a
non-empty master `regionId` string (maximum 100 characters), and `tierCount`
from 1 through 3. Region slugs such as `region-busan-jung` are valid; UUID
strings remain valid at the DTO boundary for compatibility. The service still
requires the region to be active and level 2, and returns `422
LEAGUE_REGION_INVALID` for an unknown or unsuitable region.

## Read and manage fixtures

- `GET /api/v1/league-matches/me` lists leagues for the authenticated user's
  active team memberships and confirmed registrations.
- `GET /api/v1/league-matches/:leagueId` returns the league schedule summary.
  Each fixture's score follows the D-06 visibility matrix (see
  `docs/api/domains/public-records.md`): a gated row carries
  `homeScore = awayScore = null` with `scoreHidden: true` instead of being
  dropped. Only `hidden` and `status_only` gate a row -- `official_only`
  (which is where `PUBLIC_LIVE=off` lands a `live` policy) keeps the
  confirmed score. `scoreHidden` is `true` only when an official result
  exists and is being withheld; a fixture that has not been played yet
  reports `false`. Standings keep counting the official facts. Each fixture
  also carries `gameState` (`SCHEDULED|LIVE|PAUSED|ENDED|CANCELLED`) — `null`
  when there is no game or the effective visibility is `hidden` — so a match
  that kicked off before its scheduled time reads as live, not upcoming
  (Task 180 W4-V13).
- `GET /api/v1/league-matches/:leagueId/standings` returns standings and
  fixtures.
- `GET /api/v1/admin/league-matches/:leagueId` 의 각 `fixtures[]` 는 결과 진행 단계 `resultStage` 와 별개로 경기(Game)의
  진행 상태 `gameState`(`SCHEDULED|LIVE|PAUSED|ENDED|CANCELLED`, 경기가 아직 없으면 `null`)를 싣는다. 결과 단계는 진행 중과
  시작 전을 둘 다 `not_entered` 로 말해서, 어드민 "지금 할 일" 카드가 뛰는 중인 경기를 찾는 유일한 근거다.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/manual` creates one
  fixture with `homeTeamId`, `awayTeamId`, `startsAt`, and optional
  `durationMinutes`, `placeName`, and `title`.
  Omitting `durationMinutes` fills `endAt` with `startsAt` + the fixture's
  regulation time (non-extra-time period total: both halves, or the single
  period of a one-period match).
  A completed or cancelled league returns `409 LEAGUE_ENDED`; a league on hold is allowed.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/manual/batch` (2026-11-03, weekly add) takes
  `{ fixtures: [...] }` with 1–30 items of the same shape as `fixtures/manual` (`400 VALIDATION_ERROR` for an
  empty or longer list) and returns `201 { leagueId, teamMatchIds }` in request order. All fixtures are created in
  **one transaction** under one league-row lock: if any item is rejected (`LEAGUE_TEAM_INVALID` for the same
  team on both sides, an unregistered or inactive team; `409 LEAGUE_ENDED`) no fixture is created. The single
  `fixtures/manual` endpoint is the same code path with one item. Two fixtures for the same team in the same week
  are allowed (rematches, postponed games); the admin screen only warns.
- **Week number (`N주차`, 2026-11-03):** the KST calendar week (Monday–Sunday) counted over the weeks that have
  fixtures (`league-week-number.ts`). Saturday and Sunday games of one week share a number and an empty week
  is not skipped in the numbering. Every path that changes the league's fixture dates (manual and batch add,
  bulk generation and regeneration, template, rescheduling via update-fixture, delete) rewrites the stored
  titles' trailing `N주차` token — and the team schedule titles — to the current week in the same transaction
  (`syncLeagueFixtureWeekTitles`). Titles without a trailing week token (operator-chosen names) are kept. When
  another fixture's title has to change, that path takes the league row with `FOR UPDATE NOWAIT` first and
  returns `409 COMMAND_CONCURRENCY_CONFLICT` instead of waiting (retryable).
- **Game number (`M경기`, 2026-11-07):** the auto title `<league> N주차 M경기` counts `M` within the calendar
  week and keeps counting across the days of that week (Saturday 1–8, Sunday 9–15); a new week restarts at 1.
  Bulk generation (with or without `timing`), the template (both with and without `gamesPerDay`) and a manual add
  without `title` all use this rule. A batch is numbered by start time and then by input order, so the games of
  a round that share a start time (no `timing`) are numbered in pairing order, and a Saturday round and a Sunday
  round of one week continue each other. A manual add takes the next number of its week (the larger of the
  week's fixture count and its highest auto-title number, plus one, so a deleted fixture never causes a repeat).
  `M` is written once at creation: later changes to a fixture's date rewrite `N` only. Fixtures created before
  this rule keep their titles (no backfill).
- `POST /api/v1/admin/league-matches/:leagueId/fixtures` (and `preview`,
  `regenerate`) accept `timing.gameDurationMinutes` as optional. When omitted,
  the regulation time of the league's own competition config (the version edited
  through the period settings, not the sport default) is used, and new fixtures
  are pinned to that version; a league without one returns
  `409 COMPETITION_CONFIG_REQUIRED`. A legacy
  config without period lengths fails with
  `422 LEAGUE_FIXTURE_DURATION_REQUIRED`. Without any `timing`, fixtures of a
  matchday share one kickoff and `endAt` is kickoff + regulation time.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/preview` returns `fixtures[]` with `round`, `matchday`
  (the n-th game day), `orderInDay`, `homeTeamId`, `awayTeamId`, `startAt`, `endAt` and `week`. `week` is the
  "N주차" the created fixtures get in their titles (KST Monday–Sunday calendar weeks, only weeks that have games
  are counted), computed by the same function (`leagueFixtureWeeks`) as the titles. A Saturday + Sunday schedule
  therefore has two `matchday` values but one `week`. Clients group and count weeks by `week`, not by `matchday`.
- `weeksCount` (1–104) is the number of round-robin rounds to generate; the optional `roundsCount`
  (1–104) still cuts it down for older clients. `timing.gamesPerDay` (1–50) is the number of games per
  day across all teams: fixtures are split in round-robin order into days of that many games, so the
  number of dates needed is `ceil(fixtures / gamesPerDay)` and a day can end mid-round (a team may then
  play twice that day). Without it each round is one day. Example: 6 teams, one round robin (5 rounds,
  15 games) with `gamesPerDay: 4` needs 4 dates (4 + 4 + 4 + 3). The old `timing.gamesPerTeamPerDay`
  is no longer accepted (`400`).
- They also accept optional `fixtureCount` (1–500): fixtures are generated in round-robin order and cut
  at that count, so a league created with `plannedFixtureCount` gets exactly that many games. The client
  sends enough rounds (`ceil(fixtureCount / floor(teams / 2))`) for the count.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/:teamMatchId/cancel`
  (`{ reason }`) cancels one fixture; an already-cancelled fixture returns
  `alreadyProcessed: true`. A fixture whose game is in progress (`LIVE` or
  `PAUSED`) returns `409 LEAGUE_FIXTURE_GAME_IN_PROGRESS` — the game would
  otherwise stay running with no way to end it. End it from the live console
  (forfeit/abandon end) first. Scheduled and ended games stay cancellable
  (ended ones for result corrections). The admin fixture table disables the
  cancel action on the same condition.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/:teamMatchId/forfeit` (`{ noShowTeamId, reason }`) confirms a forfeit as an official result in one admin action. The score is fixed at **3:0** (forfeiting team 0, opponent 3; changed from 1:0 on 2026-11-17, see `docs/design/competition-canonical-flow.md` §6). Forfeits confirmed before that change stay 1:0 and are not converted, so one standings table can mix 1:0 and 3:0 forfeits (same points, different goal difference and goals for). A repeat call returns `alreadyProcessed: true` with the **stored** score and team, and `requestMatchesStored: false` when the request named the other team; the forfeiting team is read back as the side with the lower stored score, which is correct for both 3:0 and the older 1:0.
- `PATCH /api/v1/admin/league-matches/:leagueId/fixtures/:teamMatchId` also accepts `title` (1–100) and
  `homeTeamId` / `awayTeamId` (confirmed league teams). Team changes go through the same side-assignment
  routine as slot boards (game side, team schedules, approved application, roster resync) and are allowed
  only before the game starts with no official/void result (`409 FIXTURE_HAS_RESULT`). Swapping home and
  away is supported. The same team on both sides returns `400 FIXTURE_SAME_TEAM`, a team without a
  confirmed registration `400 LEAGUE_TEAM_INVALID`, and a slot-linked side `409 SLOT_LINKED` (change it on
  the slot board). A title change also updates the team schedules. The response adds `title`,
  `homeTeamId` and `awayTeamId`.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/:teamMatchId/delete` (`{ reason }`, 1–500) deletes a
  fixture: it is cancelled (same side effects and notification as cancel, then completion is re-checked)
  and hidden with `deletedAt`, so it disappears from admin/public fixture lists while game, result and
  audit rows are kept. Standings, auto completion and player records already exclude cancelled fixtures.
  A fixture that is not cancelled must be scheduled with no official/void result, otherwise
  `409 LEAGUE_FIXTURE_NOT_DELETABLE` (cancel it first). Already-cancelled fixtures can be deleted directly.
  A deleted fixture returns `404` on update/cancel/forfeit/delete and no longer counts as an existing
  fixture for generation. Returns `{ teamMatchId, deleted: true, leagueCompleted }` and records
  `league_match.delete_fixture`.
- The two other paths that cancel fixtures apply the same rule to every
  not-yet-cancelled fixture they would cancel, with the same
  `409 LEAGUE_FIXTURE_GAME_IN_PROGRESS` and nothing changed:
  `DELETE /api/v1/admin/league-matches/:leagueId/teams/:teamId` (team removal —
  that team's fixtures) and
  `POST /api/v1/admin/league-matches/:leagueId/fixtures/regenerate` (all
  fixtures). Already-cancelled fixtures are skipped, so an orphaned live game
  on a cancelled fixture does not block them. The admin screen disables the
  team's remove button and the regenerate button on the same condition.

## Template skeleton and slots (자리 기반 대진)

A league can be drawn first and filled with teams later. A **slot** (`V1TournamentSlot`, `kind=ENTRY`,
`groupId=null`) is a seat a team will take; a fixture points at its two seats with `homeSlotId` /
`awaySlotId`.

- `POST /api/v1/admin/league-matches/:leagueId/fixtures/template`
  (`{ teamCount: 2..20, legs: integer 1..300, schedule: { dates: string[], time: string }, gamesPerDay?: 1..50, gameDurationMinutes?: 5..240, breakMinutes?: 0..120, placeName?, replaceExisting? }`)
  creates `teamCount` slots and the round-robin fixtures between them in one transaction (response
  `{ slots, fixtures }`). `schedule` is required: one date per round (`LEAGUE_SCHEDULE_SLOTS_INSUFFICIENT`
  / `LEAGUE_SCHEDULE_DATE_PAST` / `LEAGUE_SCHEDULE_DATE_INVALID` as in bulk generation). Without
  `gamesPerDay` every game of a round starts at `time` and has no end time. With `gamesPerDay` the fixtures
  are split in round-robin order into days of that many games (one date per day, `ceil(fixtures / gamesPerDay)`
  dates), and each day's games run back to back on one pitch from `time`, `gameDurationMinutes + breakMinutes`
  apart, with `endAt = startAt + gameDurationMinutes`. `gameDurationMinutes` defaults to the league config's
  regulation time (`422 LEAGUE_FIXTURE_DURATION_REQUIRED` when unknown); `breakMinutes` defaults to 0. The
  title is `<league> N주차 M경기` by the week and game number rules above (`N` is rewritten to the calendar
  week after creation). `placeName`
  defaults to `장소 미정`. More than 240 fixtures returns `422 BRACKET_TEMPLATE_TOO_LARGE`. The league
  `status` is **not** changed.
  - Locks the league row (`FOR UPDATE`) and applies the same guard as bulk generation: `409 LEAGUE_ON_HOLD`
    while on hold, `409 LEAGUE_ENDED` for a completed or cancelled league (checked first, even when fixtures
    exist). Otherwise a league that already has any fixture (cancelled ones included) returns `409 LEAGUE_FIXTURES_EXIST`, so
    a concurrent bulk generation and a template cannot both succeed.
  - `replaceExisting: true` cancels the existing non-cancelled fixtures (never deletes — games are
    `Restrict`-linked), releases their slot links, deletes the old slots and builds the new ones. Allowed
    only when **every** non-cancelled fixture is unstarted and has no result revision; otherwise
    `409 BRACKET_LOCKED` and nothing changes.
  - Support admins get `403`.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/template/preview`
  (`{ teamCount: 2..20, legs: integer 1..300, time: 'HH:mm', gamesPerDay?, gameDurationMinutes?, breakMinutes? }` — the apply
  numbers without dates, place or `replaceExisting`) writes nothing and answers `200` with the timetable creation
  would write: `{ teamCount, legs, totalRounds, fixtureCount, gamesPerDay, days[], checks }`. `days[]` is
  `{ day, startTime, endTime, games[] }` with `games[]` = `{ round, order, startTime, endTime, homePosition, awayPosition, backToBack[] }`
  (KST `HH:mm`, seats by position; `endTime` is `null` without `gamesPerDay`, where a whole round starts together).
  It runs the same plan / timing / slot functions as creation, so the previewed times and pairings are the created
  ones. `checks`: `duplicateMeetings` and `missingMeetings` (pair meetings above / below `legs`, summed) and
  `backToBackRuns[]` = `{ day, position, fromOrder, toOrder, games }`, one per run of a seat playing 2+ consecutive
  games of a day. Back-to-back is a warning only — creation is never blocked by it. Same errors as apply for the
  numbers (`422 BRACKET_TEMPLATE_TOO_LARGE`, `422 LEAGUE_FIXTURE_DURATION_REQUIRED`); support admins get `403`.
- An empty fixture has `hostTeamId = approvedApplicantTeamId = null`, `status = matched`, side names
  `홈 팀 미정` / `어웨이 팀 미정`, and no team schedules, participants or application.
- `PUT /api/v1/admin/tournament-slots/:slotId/assignment` (shared with tournaments, see
  `docs/api/domains/tournaments.md`) fills or empties a slot and updates every fixture that uses it
  ("uses" = `deletedAt IS NULL AND status <> 'cancelled'`). League specifics: **team schedules are created
  only when both sides are filled** (both are cancelled again if one side is emptied); the away side's
  approved application is upserted on `(teamMatchId, applicantTeamId)` and the previous team's row becomes
  `withdrawn`. When no slot-linked fixture has an empty side any more, a `draft`/`open`/`closed` league moves to the
  same in-progress state as bulk generation (`on_hold` / `completed` are never touched; it never moves back).
- Removing a team (`DELETE .../teams/:teamId`) or cancelling its registration releases its slots instead of
  cancelling the fixtures **when every fixture using the slot is unstarted**; if one has started the slot is
  kept. Fixtures without slots are cancelled exactly as before.
- `POST .../fixtures/regenerate` returns `409 LEAGUE_SLOT_FIXTURES_USE_TEMPLATE` for a league that has slots
  — use the template with `replaceExisting` instead.
- `POST .../fixtures/:teamMatchId/cancel` works for empty fixtures (no team notification) and clears the
  fixture's slot links. Cancelling the last empty fixture can promote the league (see above).

### Public visibility of unfilled fixtures

A fixture linked to a slot whose side has no team (`homeSlotId ≠ null ∧ hostTeamId = null`, or
`awaySlotId ≠ null ∧ approvedApplicantTeamId = null` — a half-filled fixture included) is **excluded** from:
`GET /league-matches/:id` and `/standings` (fixtures, pending fixtures), `GET /tournaments/:id` (`leagueFixtures`),
`GET /tournaments/:id/standings/overall` (progress), `GET /tournaments/:id/schedule`,
`GET /tournaments/:id/matches/:fixtureId` and `GET /league-matches/:id/fixtures/:fixtureId/record` (404),
`GET /team-matches` (also the web sitemap source) and `/team-matches/:id` (404), and every scope of
`GET /me/team-matches`. Fixtures without slots are unaffected, even when `approvedApplicantTeamId` is null.
The week label ("N주차") is always counted over all non-deleted fixtures of the league, gated or not.
The result-entry reminder skips such fixtures as well.

### Admin response additions

- `GET /admin/league-matches/:leagueId`: each fixture carries `homeSlotId`, `awaySlotId` and
  `game: { id, state, version, hasLiveRecords, hasOnlyCancelledRecords, hasOfficialResult, latestRevision: { id, state, score, entryMethod } | null } | null`;
  `homeTeamId` / `awayTeamId` are `string | null`. Top level `slots[]`:
  `{ id, kind, groupId, sourceGroupId, position, label, registrationId, teamName }` (label `N번 자리`).
- `GET /admin/league-matches/:leagueId/teams`: each team carries `registrationId` (the confirmed
  registration id the slot assignment endpoint takes).
- `GET /admin/league-matches/:leagueId/videos`: `homeTeamName` is `string | null` (an unfilled fixture no
  longer returns `409 LEAGUE_FIXTURE_INCOMPLETE`).

### Fixture place snapshot (Task 20261070)

- Generate / regenerate / manual / template / update-fixture DTOs accept `placeName`, `placeAddress`, `placeLatitude`, `placeLongitude`, `placeProvider`, `placeProviderId`.
- A blank `placeName` inherits the league's default place (the mirror tournament's `venue` snapshot); with no default it falls back to `장소 미정` with no coordinates. On update, a present `placeName` replaces the whole snapshot.
- Fixture rows (admin detail, `updateFixture`, public list/detail) keep `placeName` and add `place: V1PlaceView | null`; admin `recentVenues` is now `V1PlaceView[]` (most recent snapshot per name, default excluded).
- Update-fixture accepts `fieldId?: UUID | null` (Task 20261082). Omitted keeps assignment unless place is edited; null resolves/registers the retained/submitted venue. A UUID selects an active same-league field and atomically saves place + assignment. `fieldId` plus `placeName` is `400 FIELD_PLACE_INPUT_CONFLICT`. All manual/bulk fixture creation and standalone place editing register/select a field automatically. Same-name conflicting registered locations return `400 FIELD_PLACE_CONFLICT`. Existing same-field/name-matched pins are preserved; public names prefer the field. Admin responses include `fieldId`. [Catalogue/import/migration/permission contract](./tournament-operations.md#place-registry-integration-2026-10-14-task-20261082).

## Basic information editing (리그 기본 정보 수정)

`GET /api/v1/admin/league-matches/:leagueId/settings` requires an active administrator.
`PATCH` at the same path requires owner/ops (`support` is read-only). Both are guarded by
`V1AuthGuard`, UUID route validation, `kind=regular_league` and `deletedAt=null`.

GET and successful PATCH return `{ leagueId, title, rulesText, regionId, startsOn, endsOn,
registrationDeadlineAt, plannedFixtureCount, maxTeams, genderCategory, updatedAt, status, sportName }` inside the standard success envelope.
Missing description is normalized to `rulesText: ""`; incomplete legacy dates/region remain null.
PATCH requires the full editable snapshot: `{ expectedUpdatedAt, title, rulesText, regionId,
startsOn, endsOn, registrationDeadlineAt, plannedFixtureCount?, maxTeams?, genderCategory? }`. Title is trimmed, nonempty, max 100; rulesText max
10,000; region must be an active level-2 district when changed; dates are ISO date-times.
`plannedFixtureCount` is optional for compatibility with already-open admin screens; when present it is an
integer from 1 through 500 or `null` (no planned total), and omission preserves the stored value. Changing it updates
future fixture-generation defaults and the automatic-completion threshold; existing fixtures are never
added, removed, cancelled or regenerated by this settings request.
`maxTeams`도 생략하면 저장값을 유지하고 명시적 `null`이면 무제한으로 바꾼다. 유한 값은 생성과
같은 JSON 정수 범위(1~2,147,483,647)를 따른다. 현재 모든 출처의 확정·결제 대기 점유 수보다
작은 값은 `409 LEAGUE_CAPACITY_BELOW_OCCUPANCY`로 거절한다. 점유 수와 같은 값은 허용한다.
거절 시 설정·`updatedAt`·감사 기록은 변경되지 않으며 기존 참가를 대기·취소로 옮기지 않는다.
성공한 저장의 `league_match.update_settings` 감사 before/after에는 `maxTeams`가 포함된다.
`genderCategory`(`mixed`·`male`·`female`)도 생략하면 저장값을 유지한다. 리그 설정에는 `null` 로 되돌리는 길을 두지 않는다
(대회 정보 수정 `PATCH /admin/tournaments/:id` 는 `genderCategory: null` 로 성별 구분을 지울 수 있다 — [tournaments.md](./tournaments.md)).
바꿔도 이미 올린 참가 명단은 지우지 않는다. 감사 before/after에 포함된다.
Empty rulesText is stored as null. Unknown UI fields and missing/invalid fields return
`400 VALIDATION_ERROR`. No idempotency header is required by this route; optimistic concurrency
uses exact `updatedAt` (`expectedUpdatedAt`) rather than `expectedVersion`.

A tournament row lock, version check, write and `league_match.update_settings` before/after audit
share one transaction. Stale snapshots return `409 LEAGUE_SETTINGS_STALE`. Completed/cancelled
leagues accept only `title`, `rulesText` and `regionId` changes; a changed `startsOn`, `endsOn`,
`registrationDeadlineAt`, `plannedFixtureCount`, `maxTeams`, `minPlayers`, `maxPlayers` or `genderCategory` returns
`409 LEAGUE_ENDED_FIELD_LOCKED` with the changed names in `details.fields` (unchanged values pass). End before start returns `422 LEAGUE_PERIOD_INVALID`.
Changed periods cannot exclude the start/end of a non-cancelled, non-deleted existing fixture
(`409 LEAGUE_FIXTURES_OUTSIDE_PERIOD`). No fixtures are moved automatically.
Changed inactive/non-district regions return `422 LEAGUE_REGION_INVALID`.
A changed, non-null deadline must be future (`422 LEAGUE_REGISTRATION_DEADLINE_PAST`);
`null` removes the deadline and keeps registration open until explicitly closed via `접수 마감하기`. Unchanged historical deadlines are preserved. `minPlayers > maxPlayers`
returns `422 LEAGUE_ROSTER_RANGE_INVALID`. Lifecycle, publication, existing applications, fees, sports, teams and fixtures stay unchanged.
`teamCount`는 이 기본 정보 수정 계약에 포함되지 않는다.

The admin detail links to `/admin/league-matches/:leagueId/edit` for writers on unfinished leagues.
The form hydrates that exact league, preserves failed drafts, and confirms explicit discard/reload.
Dates use KST; untouched ISO instants retain seconds/milliseconds. A successful save invalidates
admin/public league and tournament queries and returns to the admin detail. Public league detail
now includes nullable `rulesText`, rendered as operating guidance only when populated.

## 2026-10-13 리그 QA 후속

- 대진 재생성은 교체한 모든 옛 대진(기존 취소 대진 포함)의 `deletedAt`을 설정한다. Game·결과·감사 기록은 보존하고 현재 목록·주차·경기 수에서 제외한다. 확정 결과가 있으면 기존 409 계약대로 재생성을 거부한다.
- `PATCH /admin/league-matches/:leagueId`의 `yellowAccumulationLimit`, `redCardSuspensionMatches`는 리그 상세에서 설정한다. 1~20 정수, `null`은 미적용이며 LIVE·PAUSED·ENDED 경기가 있으면 `LEAGUE_DISCIPLINE_LOCKED`다.
- 같은 `PATCH /admin/league-matches/:leagueId`가 `teamFoulThreshold`(1~20 정수, `null` = 기본값 5로 되돌리기)도 받는다. 생략한 키는 유지한다. **이 값은 `LEAGUE_DISCIPLINE_LOCKED`로 잠기지 않는다** — 잠금은 `yellowAccumulationLimit`·`redCardSuspensionMatches`를 바꾸는 요청에만 걸리고, 팀 파울 기준은 화면 안내일 뿐 이미 치른 경기를 소급하지 않아 리그 진행 중에도 바꿀 수 있다. 응답에 `teamFoulThreshold`가 포함된다.
- 같은 `PATCH`가 `showTeamFouls`(boolean, 관전 화면 팀 파울 바 표시 여부)도 받는다. 생략한 키는 유지하고 `null`은 `400`이다. 팀 파울 기준과 같이 **`LEAGUE_DISCIPLINE_LOCKED`로 잠기지 않아** 리그 진행 중에도 켜고 끌 수 있고, 응답과 관리자 상세에 `showTeamFouls`가 포함된다. 운영 콘솔의 팀 파울·경고와 기록에는 영향이 없다.
- 빈 확정 명단의 자동 채움은 활성 팀 멤버십 등번호를 참가 명단에 함께 저장한다. 번호를 임의로 생성하거나 기존 참가 명단을 백필하지 않는다.
- 결과 미입력 리마인더에 두 팀 이름을 표시하고 해당 경기 결과 검토로 연결한다. 단일 경기 취소 알림도 두 팀 이름을 표시한다.

## 독립 리그의 리그 체계 전환 (2026-11-03)

- 어드민 리그 상세 `GET /admin/league-matches/:leagueId`는 `seriesId: string|null`을 반환한다. 종료 + `seriesId === null`인 독립 리그에서만 전환 메뉴를 제공한다. 구버전 응답에 필드가 없으면 메뉴를 숨긴다.

- `GET /admin/league-matches/:leagueId/series-conversion`: active admin, `{seriesId: string|null}`. 기존 전환 연결 조회.
- `POST .../series-conversion/preview`: mutation admin(owner/ops), `{tierSizes: number[]}`. 1~3티어·각 2팀 이상·확정 참가팀 수 합계 일치. 응답 `{fingerprint, entries:[{teamId,teamName,position,points,suggestedTier,...}],boundaryTies:[{teamIds}]}`.
- `POST .../series-conversion/commit`: mutation admin, 위 tierSizes + `{title,startsOn,endsOn,fingerprint,entries:[{teamId,tier,reason?}]}`. 응답 `{seriesId,leagues:[{id,title,tier}]}`.
- 원본은 종료된 독립 regular_league이며 유효 경기 최소 1개, 모든 유효 경기 OFFICIAL 필수. 취소/VOID는 기존 집계 규칙을 따른다. 빈 경기·미확정 경기는 차단한다.
- 409: `LEAGUE_ALREADY_CONVERTED`, `LEAGUE_NOT_COMPLETED`, `LEAGUE_RESULTS_PENDING`, `LEAGUE_CONVERSION_STALE`, `LEAGUE_CONVERSION_CONFLICT`. 400: 배정 중복/누락/인원 불일치 `LEAGUE_CONVERSION_ENTRIES_INVALID`, 변경·경계 동률 사유 없음 `LEAGUE_CONVERSION_REASON_REQUIRED`. 422: 티어 인원 계약 오류.
- 기존 경기·선수 기록·참가 명단은 원본에 보존. 새 리그 참가팀은 seeded confirmed 등록이며 명단은 기존 제출/자격 검증 흐름을 따른다. 금액/계좌는 설정값만 승계하고 입금 상태는 복사하지 않는다. 신규 대진은 별도 생성한다.
- 원본/결과/확정 참가팀과 전환 감사 로그를 Serializable로 읽고, 새 체계·리그·등록·전환 감사를 원자적으로 기록한다. 전환 이력 `league_series.convert_independent`는 삭제하지 않는다. 스키마 변경/마이그레이션 없음.

## 독립 리그의 다음 시즌 (2026-11-03)

독립 리그(`seriesId === null`) → 독립 리그. 리그 체계 전환과 둘 중 하나만 한다.

- `POST /admin/league-matches` 에 `previousLeagueId?: uuid`. 지난 리그는 같은 종목의 진행 중(`in_progress`)·종료(`completed`) 독립 리그여야 한다. 422 `LEAGUE_PREVIOUS_SEASON_INVALID`(없음·체계 소속·시작 전·다른 종목), 409 `LEAGUE_ALREADY_CONVERTED`(체계로 전환한 리그), 409 `LEAGUE_NEXT_SEASON_EXISTS`(이미 다음 시즌이 있음 — 지운 다음 시즌은 연결을 풀고 새로 잇는다). 감사 `league_match.create` 의 `afterJson.previousLeagueId`.
- `GET /admin/league-matches/:leagueId` 에 `previousSeason`·`nextSeason`(`{leagueId,title}|null`)과 `convertedToSeries: boolean`.
- `POST /admin/league-matches/:leagueId/previous-season-teams` — mutation admin, `{teamIds: uuid[]}`(1~50). 모든 팀이 지난 시즌 확정 팀이어야 하고(422 `LEAGUE_TEAM_INVALID`), 지난 시즌이 없으면 422 `LEAGUE_PREVIOUS_SEASON_MISSING`. 팀마다 참가팀 추가와 같은 입장 판정(`findLeagueAdmissionBlocker`, 422 `팀 이름: 이유`) 뒤 seeded confirmed 등록을 만들고 지난 명단을 옮긴다. 한 팀이라도 막히면 아무 팀도 들어가지 않는다. 201 `{leagueId, teamIds, carriedPlayerCount, hasExistingFixtures}`. 감사 `league_match.add_previous_season_teams`.
- 지난 명단 옮기기(`copyPreviousSeasonRoster`): 위 한 번에 넣기와, 재참가 팀의 신청 제출(`POST /tournaments/:id/registrations/:registrationId/submit`) 트랜잭션에서 돈다. 행이 한 번도 없던 명단만 대상이고, 지난 시즌 살아 있는 선수 중 지금도 팀의 활성 멤버이며 자동 채움과 같은 자격(`evaluateRosterCandidate`)을 통과한 선수를 지난 번호·골키퍼 지정 그대로 `needs_review` 로 넣는다. 제출 알림 문구에 옮긴 인원이 붙는다.
- 접수 시작(`open-registration`)이 처음 열 때(`justOpened`) 지난 시즌 확정 팀 중 이 리그에 살아 있는 신청이 없는 팀의 팀장·매니저에게 `league_next_season_registration_opened`(대상 `tournament`, 딥링크 `/tournaments/:id/apply`)를 보낸다. 받는 사람마다 한 번(`businessKey`).
- 공개 `GET /league-matches/:leagueId`: 독립 리그의 `nextRound` 는 이어진 다음 시즌(`seasonNo: null`)이고, `previousRound: {leagueId,title}|null` 이 붙는다. 공개 `GET /tournaments/:id` 는 정규 리그에 `previousSeason: {leagueId,title}|null`(공개된 지난 리그만).
- 리그 체계 전환 `series-conversion/preview·commit` 은 다음 시즌이 이어진 리그를 409 `LEAGUE_NEXT_SEASON_EXISTS` 로 막는다. 전환과 다음 시즌 생성은 원본 리그 행을 먼저 잠가 겹치면 한쪽만 성공한다.
- 마이그레이션 `20261103120000_v1_league_previous_season`: `v1_tournaments.previous_league_id`(nullable, unique, FK `ON DELETE SET NULL`).
- (2026-11-04) 팀 추가(`POST :leagueId/teams`)와 한 번에 넣기는 이 리그에 신청이 진행 중인 팀(`draft`·`cancelled`·`confirmed` 가 아닌 신청)을 422 `LEAGUE_TEAM_ALREADY_APPLIED` 로 막는다(`createLeagueRosterRegistration` 한 곳에서 판정).
- (2026-11-04) 리그 체계 전환 commit 은 티어 등록마다 원본 리그를 출처로 `copyPreviousSeasonRoster` 를 돌린다. 공개 `GET /league-matches/:leagueId` 는 체계로 전환한 종료 독립 리그에 `nextSeasonTiers: Array<{leagueId,title,tier,teamIds}>`(첫 시즌 공개 티어, 1부부터, 확정 팀)를 싣고 그 밖에는 빈 배열이다.
- (2026-11-05) 공개 `GET /league-matches/:leagueId` 의 `nextRound` 에 `teamIds`(다음 시즌에 참가 확정된 팀)가 붙는다. 화면은 이미 확정된 내 팀에게 재참가 신청 대신 '다음 시즌 보기'를 건다.
- (2026-11-05) 리그 체계에 속한 리그의 참가 신청 생성(`POST /tournaments/:id/registrations`)과 제출(`.../submit`)은 같은 시즌 다른 티어에 이미 확정된 팀을 409 `LEAGUE_TEAM_INVALID`로 막는다(확정과 같은 `findLeagueAdmissionBlocker`). 전엔 입금 확인까지 지나 확정에서야 막혔다.
- (2026-11-13) 팀 성별 설정 기준으로 남성부의 여성팀·여성부의 남성팀·모든 부문의 성별 미설정 팀만 차단한다. 성별 무관 팀은 모든 부문에 참가할 수 있고 팀원 성별은 판정에 쓰지 않는다. 팀 추가·한 번에 넣기는 422 `TEAM_GENDER_INELIGIBLE`, 신청 확정은 409 같은 코드다. 상세 계약은 `tournaments.md`의 팀 성별 신청 조건을 따른다. 시즌 시드·리그 체계 전환·리그 생성 `teamIds` 경로는 기존과 같이 이 판정 밖이다.
- (2026-11-06) 공개 `GET /tournaments/:id` 의 `previousSeason` 은 리그 체계로 전환해 만든 첫 시즌 티어에서 원본 리그를 가리킨다(감사 기록 `afterJson.seriesId` 로 역조회, 공개된 리그만). 11-05 에 넣었던 `nextSeason` 은 뺐다 — 다음 시즌은 `GET /league-matches/:id` 의 `nextRound`·`nextSeasonTiers` 로 다음 리그 안내가 그린다(전환 리그는 티어마다 버튼). 화면은 이전 시즌을 제목 아래가 아니라 데스크톱 레일·모바일 본문 카드의 '이전 시즌 보기'로 보인다.
- (2026-11-19) 이미 따로 만든 두 독립 리그를 사후에 잇고 푼다 — 마이그레이션 없이 같은 `previousLeagueId` 컬럼을 쓰고, 지난 리그 판정은 만들 때 잇는 길과 같은 `assertNextSeasonSourceInTx` 다. `:leagueId` 는 항상 **지난 리그**다.
  - `GET /admin/league-matches/:leagueId/next-season/candidates` — 활성 admin. 이 리그의 다음 시즌으로 이을 수 있는 후보 `{leagueId, hasMore, candidates: [{leagueId,title,state,startsOn,endsOn,confirmedCount}]}`. 같은 종목의 독립 리그(체계 소속·취소·삭제 제외) 중 지난 시즌이 아직 없는 것이고, 자기 자신과 이 리그의 지난 시즌 체인은 뺀다. 최근 시작일순, 100개 초과면 `hasMore: true`. 최종 판정은 아래 link 가 다시 한다.
  - `POST /admin/league-matches/:leagueId/next-season/link` — mutation admin, `{nextLeagueId: uuid}`. 두 리그 행을 id 순서로 잠근 뒤 판정하고 `nextLeagueId` 리그의 `previousLeagueId` 를 쓴다. 201 `{leagueId, previousTitle, nextSeason: {leagueId,title}}`. 422 `LEAGUE_NEXT_SEASON_INVALID`(자기 자신·없음·지움·취소·체계 소속·지난 시즌 체인 안의 리그=순환), 422 `LEAGUE_PREVIOUS_SEASON_INVALID`(지난 리그가 없음·체계 소속·시작 전·종목 다름), 409 `LEAGUE_ALREADY_CONVERTED`, 409 `LEAGUE_NEXT_SEASON_EXISTS`(지난 리그에 이미 다음 시즌), 409 `LEAGUE_PREVIOUS_SEASON_EXISTS`(다음 시즌 쪽에 이미 지난 시즌). 이미 들어온 팀·명단은 바꾸지 않는다. 감사 `league_match.link_next_season`(`afterJson: {previousLeagueId, nextLeagueId}`).
  - `DELETE /admin/league-matches/:leagueId/next-season/link` — mutation admin. 이어진 다음 시즌의 `previousLeagueId` 를 비운다. 200 `{leagueId, unlinkedLeagueId}`. 이은 게 없으면 422 `LEAGUE_NEXT_SEASON_MISSING`, 잠근 사이 바뀌었으면 409 `LEAGUE_NEXT_SEASON_CHANGED`. 이미 옮겨 온 명단은 남는다. 감사 `league_match.unlink_next_season`(`beforeJson`).

## Registered fixture times (2026-11-13)

- GET /api/v1/admin/league-matches/:leagueId/schedule-times returns { items: [{ id, tournamentId, scheduledAt, createdAt }] }, sorted by scheduledAt. tournamentId is the canonical competition ID, equal to leagueId.
- PATCH the same collection with `{ expectedScheduleTimeId, expectedScheduledAt, scheduledAt, expectedFixtureIds? }` moves the choice and its assigned scheduled fixtures/team calendars atomically and returns `{ item, affectedFixtureCount }`. Same platform write permissions as POST, same conflict/state/order/rollback contracts as [tournament option editing](./tournaments.md#등록-항목-수정-2026-11-13). The league surface emits `league.schedule_time.update`; tournament directors do not gain league access. No schema/migration change.
- POST on the same path accepts { scheduledAt: ISO8601-with-offset } and returns { item } (201). Duplicate instants reuse the row; only new rows produce league.schedule_time.create audit entries.
- V1AuthGuard plus getActiveAdmin for reads and getMutationAdmin for writes. Support can read; tournament directors do not gain league access. The resource must be an undeleted regular_league; other kinds/missing IDs return 404 NOT_FOUND. UUID and existing CreateScheduleTimeDto validation apply (invalid/offset-free dates and extra fields return 400).
- Reuses V1TournamentScheduleTime and its competition/time uniqueness; no new migration. Tournament endpoints keep their tournament-only kind and league_knockouts format gate.
- Registering a time does not move games. Selecting a game uses the existing PATCH /admin/league-matches/:leagueId/fixtures/:teamMatchId with only { startsAt }. Existing date/status validation, duration adjustment, and errors apply. Teams, title, field and place are omitted and preserved.
- Start time remains required: no null/unset operation. Existing direct datetime entry remains available. Shared selector combines presets and actual game starts, uses KST input, and isolates league cache keys from tournament cache keys. Save failures remain visible; a failed post-save refresh is reported separately.

공유 신청 제출·참가 확정에도 [대회 생성·접수 상태 보호](./tournaments.md#생성접수-상태-보호-2026-11-18)를 적용한다. 종료·취소 리그의 새 확정·대기 처리는409이며, 기존 목표 상태의 멱등 읽기는 유지한다.

정규 리그 일정 엑셀은 기존 경기 수정 API와 `POST /api/v1/admin/league-matches/:leagueId/fixtures/manual/batch`를 사용한다. 후자는 선택 입력 `expectedFixtureCount`(0 이상 정수)를 지원한다. 리그 잠금을 획득한 후 삭제되지 않은 경기 수가 다르면 409 LEAGUE_FIXTURES_STALE을 반환한다. 생략한 기존 수동 추가 요청은 이전과 동일하다. 한 파일의 기존 경기 수정은 순차 처리하고 신규 경기 최대 30개는 단일 트랜잭션으로 저장한다.

## League fixture operations (2026-12-17)

- `POST /api/v1/admin/league-matches/:leagueId/fixtures/:teamMatchId/swap-pair/:otherId`는 인증된 쓰기 관리자만 호출한다. 본문 없이 서로 다른 두 경기 UUID를 전송한다. 성공 시 200 응답의 data는 `{ teamMatchIds: string[] }`이다. 결과의 ID 순서에 의존하지 않는다.
- 두 경기가 모두 해당 리그의 삭제되지 않은 matched 경기이며 게임이 SCHEDULED이고 결과 이력이 없어야 한다. 같은 경기면 400 SAME_FIXTURE, 타 리그·삭제·시작·결과·기록 존재 시 409 FIXTURE_NOT_SWAPPABLE이다. 「경기 시작 취소」로 되돌린 기록만 남은 경기도 팀이 경기를 옮기면 이력이 다른 팀의 것이 되므로 여기서는 막고, 같은 경기의 홈·원정 교환(`swap-sides`)만 기록을 팀과 함께 옮겨 허용한다. 종료 리그는 거부한다. 두 경기의 팀과 연결 자리를 한 트랜잭션으로 맞바꾼다. 제목·시간·장소·경기 ID를 유지하고 교체 팀의 명단·일정·신청을 기존 팀 변경 규칙에 따라 갱신한다. 교환을 반복하면 다시 바뀌므로 실패 응답을 받지 못한 경우 재조회한다.
- `POST /api/v1/admin/league-matches/:leagueId/fixtures/reset`은 필터와 무관하게 전체 일정과 자리를 지운다. 웹은 관리자 상세의 fixtures와 slots 건수로 영향을 안내한다. 실행 시 서버가 잠금 안에서 다시 검증한다.
- `POST /api/v1/games/:gameId/result-revisions/:revisionId/void`에서 resetToScheduled=true이면 현재 OFFICIAL 또는 기존 VOID에 대해 원본을 이력으로 보존하고 새 경기와 게임을 만든다. 기존 결과 확정 권한, 버전, 명령 키, 무효 사유와 확인 문구 검증을 적용한다. 응답의 replacement.fixtureId와 replacement.gameId를 사용해 새 경기를 조회한다. 팀이 원본 경기에 정한 출전 제외·골키퍼·축구 선발/후보는 새 경기로 옮긴다. 미지정 시 기존 무효 처리 계약을 유지한다. 종료 리그는 먼저 완료를 해제한다.

## Draw decider and shootout points (2026-12-29)

A regular league may enable "승부 가리기" through `PATCH /admin/tournaments/:leagueId/periods` (`decider.decideDraws`,
see `tournaments.md`). A level match then goes to extra time (if configured) and a penalty shootout; a drawn result
without a shootout is rejected with `409 TOURNAMENT_PENALTY_REQUIRED`. In standings a shootout winner gets
`decider.shootoutWinPoints` (2 by default) and the loser `3 - shootoutWinPoints`; the match counts as a win and a loss.
Matches decided in regulation or extra time score 3 / 0.

Standings are recomputed with the league's current `shootoutWinPoints`, so once any match that is not cancelled, deleted
or voided has a shootout result (submitted or official), changing the value is rejected with
`409 LEAGUE_SHOOTOUT_POINTS_LOCKED`. `GET …/periods` reports this as `decider.shootoutPointsLocked` (leagues only).
