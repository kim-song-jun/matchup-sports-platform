# Team schedules contract

The authoritative schedule, attendance, reminder, guest-recruitment, personal schedule, and lineup method/field/actor rows are frozen in the [REST and idempotency registry](../global-contract.md#frozen-rest-and-idempotency-contract). Schedule and lineup state transitions are frozen in the same registry.

The additive schedule models and constraints are frozen in the [Game aggregate schema ledger](./games.md#frozen-additive-schema-ledger).

## Optional capacity and explicit clear

`PATCH /api/v1/teams/:teamId/schedules/:scheduleId` accepts `UpdateScheduleDto.capacity?: number | null`:

| PATCH capacity | Meaning |
|---|---|
| Omitted | Keep the existing capacity. |
| `null` | Remove the cap and persist SQL NULL. |
| Positive integer (`>= 1`) | Set the capacity. |

An editor that clears an existing capacity must send `capacity: null`; omitting the field preserves the saved value. Include the current `expectedVersion` and an `Idempotency-Key` as for other schedule updates. Both the mutation response and a subsequent schedule detail read expose the cleared capacity as `null`.

The existing `@Type(() => Number)` transformation preserves `null`, and `@IsOptional()` accepts it. Non-null values still require `@IsInt()` and `@Min(1)`: zero, negative values, fractions, empty strings, and non-numeric strings fail with `400 VALIDATION_ERROR`. Numeric strings retain the existing conversion to numbers.

The service distinguishes omitted capacity from explicit `null` inside its versioned transaction. Removing an existing cap promotes every remaining `WAITLISTED` attendance row to `GOING` and clears its waitlist position. Increasing a cap promotes attendees into the newly available slots; decreasing it below the active `GOING` count fails with `409 SCHEDULE_CAPACITY_BELOW_GOING_COUNT` (Korean message, `details: { capacity, goingCount }`) before any update is persisted.

`POST` creation keeps `CreateScheduleDto.capacity?: number` unchanged: omitting capacity creates an uncapped schedule, and supplied non-null values must be positive integers.

## Automatic reminders and the time-change notice

There is no manual reminder route: the only reminders are the automatic ones below, and the team-schedule screen tells the manager when each one goes out (`scheduleAutoReminderNotice`).

**RSVP deadline (unanswered members only).** When a schedule is created or updated (any edit, not only a deadline change) and it has an `rsvpDeadlineAt`, the same transaction schedules a reminder (`SCHEDULE_RSVP_DEADLINE_REMINDER`) for **3 hours before the deadline** — unless one already exists for that deadline (same business key `schedule:<id>:reminder:rsvp_deadline:<deadlineIso>`, so repeated saves do not duplicate it). If that time falls in the night window (21:00–09:00 KST), the row is scheduled for **20:30 KST the previous evening** instead, because night Web Push is dropped, not deferred; if that evening is already past, the 3-hours-before time is kept and the reminder stays in the in-app inbox only. It is skipped when there is no deadline or the deadline is less than 3 hours away (the "new schedule" notice already asked for a response). Deadlines created before this feature are filled in by the auto-complete scan (below). A changed deadline gets its own row; the older row is skipped by the worker because its `expectedRsvpDeadlineAt` no longer matches. The worker sends it only to active team members who have **no attendance row** for the schedule (GOING, NOT_GOING and WAITLISTED count as answered; an old MAYBE row does not).

**Guest recruitment close.** Creating a recruitment, or changing the `closesAt` of an open one, schedules `SCHEDULE_GUEST_RECRUITMENT_CLOSE_REMINDER` for **3 hours before `closesAt`** with the same night rule and the same "skip when less than 3 hours away" rule (business key `schedule:<id>:reminder:guest_recruitment_close:<closesAtIso>`, payload `expectedRecruitmentClosesAt`). A changed deadline gets its own row and the older row is skipped by the worker. The worker also skips it when the schedule is no longer `SCHEDULED` or the recruitment is no longer `OPEN`. It goes to every active team member.

**Backfill.** Rows are written only when a schedule or recruitment is created or edited, so deadlines that predate this feature would never get one. The 10-minute `TEAM_SCHEDULE_AUTO_COMPLETE_SCAN` (`enqueueMissingAutoReminders`) therefore also selects, per scan, up to 100 `SCHEDULED` schedules with an `rsvpDeadlineAt` and up to 100 `OPEN` recruitments of `SCHEDULED` schedules whose deadline is still more than 3 hours away and for which no outbox row with the exact reminder key exists yet (`NOT EXISTS` on the unique `business_key`, soonest deadline first), and schedules them through the same functions. The backfill commits in its own transaction and a failure is logged without stopping the auto-complete in the same scan (the next scan retries). A deadline that already has its row is not selected again, so a backlog drains over successive scans.

**Night push.** Both reminders keep the in-app notification at night but suppress the Web Push between 21:00 and 09:00 KST (`nightPushAllowed`).

**Time-change notice (`team_schedule_changed`).** An update that changes `startAt`, `endAt`, `rsvpDeadlineAt` or the place writes one `SCHEDULE_CHANGED_NOTIFICATION` outbox row in the same transaction (business key `schedule:<id>:changed-notification:<new version>`, payload carries the previous and new start/end so the text matches that edit, plus `previousRsvpDeadlineAt` / `rsvpDeadlineAt` when the deadline changed, `null` meaning no deadline). Edits that leave all of them unchanged, and edits whose new `endAt` is already past, write nothing. The row becomes available 60 seconds after the edit so quick consecutive edits collapse into one notice: a new edit takes the previous values from the oldest still-unsent row of that schedule (pending, retrying, or already claimed by the worker) (A→B→C sends one A→C notice) and writes nothing when that brings the schedule back to those values (A→B→A). The worker also skips a row whose new times or new deadline no longer match the schedule, or when a later unsent row exists for it (same statuses). The worker locks the schedule row (`FOR UPDATE`) before reading, the same lock the edit takes, so an overlapping edit is either already visible or waits for the delivery; the guest-close reminder likewise locks the schedule before the recruitment, the order the mutations use. The worker sends it only while the schedule is `SCHEDULED`, to the same audience as the cancel notice: active members (private schedules: owner and manager only) and approved guests of public schedules, minus anyone who answered NOT_GOING and minus the editor. It respects the member's team-notification setting and the night push rule. The body reads `"팀명" · 제목 · 12/24 (목) 19:00 → 21:00. 참석 여부를 다시 확인해 주세요.` A deadline change adds `응답 마감 …` after the time part (`… 19:00 → 21:00 · 응답 마감 12/24 (목) 16:00 → 18:00`), a deadline-only change says just that sentence, and a removed deadline reads `응답 마감이 없어졌어요`. The same function serves the internal-match vote edit (`PATCH /teams/:teamId/internal-matches/:matchId/vote`). Time changes that arrive through a linked team match (`syncTeamMatchScheduleInTx`) are covered by the team-match notifications and do not write this row.

## Task 12 implementation status: BUILT (post-review hardening applied)

Every route below is implemented, CI-integration-tested (`apps/v1_api/test/team-schedules/*.integration-spec.ts`), and wired into `AppModule` via `TeamSchedulesModule`. No new migration was required — the four models and seven enums already existed (migration `20260729000100_v1_game_operations`).

An external review (2026-08-03, two independent sources — GPT Pro W1-W10/T1-T3/L1-L2 plus Copilot CP1-CP4) found several concurrency/idempotency defects and CI-blind-spot gaps in the first cut of this implementation. A follow-up pass closed every one of them, including the three that a prior revision of this doc had left open under "Known gaps" (guest-close reminder terminal checks, the private-schedule/public-recruitment read leak, and guest-recruitment idempotency expiry) — see "Deviations" below for the current, as-shipped behavior of each. `git log` on `team-schedules.service.ts` / `guest-recruitment.service.ts` / `attendance.service.ts` is the authoritative source if this doc is read weeks later and a regression has since reopened one of these.

| Method | Path | Guard | Actor | Handler |
|---|---|---|---|---|
| `GET` | `/api/v1/teams/:teamId/schedules` | `OptionalV1AuthGuard` | any (visibility-filtered) | `TeamSchedulesController.list` |
| `POST` | `/api/v1/teams/:teamId/schedules` | `V1AuthGuard` | team owner/manager | `TeamSchedulesController.create` |
| `GET` | `/api/v1/teams/:teamId/schedules/:scheduleId` | `OptionalV1AuthGuard` | any (visibility-filtered) | `TeamSchedulesController.detail` |
| `PATCH` | `/api/v1/teams/:teamId/schedules/:scheduleId` | `V1AuthGuard` | team owner/manager | `TeamSchedulesController.update` |
| `POST` | `/api/v1/teams/:teamId/schedules/:scheduleId/cancel` | `V1AuthGuard` | team owner/manager | `TeamSchedulesController.cancel` |
| `POST` | `/api/v1/teams/:teamId/schedules/:scheduleId/complete` | `V1AuthGuard` | team owner/manager | `TeamSchedulesController.complete` |
| `PUT` | `/api/v1/teams/:teamId/schedules/:scheduleId/hidden` | `V1AuthGuard` | team owner/manager | `TeamSchedulesController.setHidden` |
| `PUT` | `/api/v1/teams/:teamId/schedules/:scheduleId/attendance/me` | `V1AuthGuard` | any active member (self only) | `ScheduleAttendanceController.setMyAttendance` |
| `PUT` | `/api/v1/teams/:teamId/schedules/:scheduleId/attendance/:userId` | `V1AuthGuard` | team owner/manager, only for a member who has not answered | `ScheduleAttendanceController.setAttendanceOnBehalf` |
| `GET` | `/api/v1/teams/:teamId/schedules/:scheduleId/guest-recruitment` | `OptionalV1AuthGuard` | gated by parent schedule visibility AND `recruitment.visibility` (Deviation 4) | `GuestRecruitmentController.get` |
| `POST` | `/api/v1/teams/:teamId/schedules/:scheduleId/guest-recruitment` | `V1AuthGuard` | team owner/manager | `GuestRecruitmentController.create` |
| `PATCH` | `/api/v1/teams/:teamId/schedules/:scheduleId/guest-recruitment` | `V1AuthGuard` | team owner/manager | `GuestRecruitmentController.update` |
| `POST` | `/api/v1/teams/:teamId/schedules/:scheduleId/guest-recruitment/applications` | `V1AuthGuard` | any authenticated user | `GuestRecruitmentController.apply` |
| `GET` | `/api/v1/me/schedule` | `V1AuthGuard` | authenticated member | `MyScheduleController.mySchedule` |

`POST .../complete` is new: the frozen contract's `scheduled -> cancelled|completed` transition table had no code path that ever produced `COMPLETED` until this route was added (see "Deviation 7" below). It is a versioned, idempotent, owner/manager-only mutation mirroring `cancel()`'s CAS shape — team owner/manager explicitly marks a past-`endAt` schedule complete; there is no background completion worker.

Reminders and escalation reuse the existing Task 5 DB-leased worker (`V1GameOperationsWorkerService`) and the existing `NotificationsService` — no second scheduler is used, but the notification **persistence path is not shared with the HTTP path** (see Deviation 8) — durable reminder delivery goes straight through the worker's own transaction, not through `NotificationsService.emitNotificationToMany`'s fire-and-forget path (`ScheduleReminderService`, registered in `v1-game-operations-worker.main.ts`).

## Internal-match schedules (「자체전」)

A schedule created by an internal match is stored with `type: EVENT`. List, detail and `/me/schedules` items carry `internalMatchId` (otherwise `null`). `GET /teams/:teamId/schedules?type=INTERNAL` returns only those schedules; `type=EVENT` excludes them. Items and detail also carry `isInternalMatch`. Deleting an open internal match leaves its schedule `CANCELLED` with a fixed `cancelReason` (「팀 내 경기가 취소됐어요」) and `internalMatchId: null`; such a schedule still has `isInternalMatch: true` and follows the same type filters. It is recognised by that reason, so an event cancelled by hand with the identical text is treated the same way.

## Hiding cancelled schedules (2026-12-29)

A cancelled schedule cannot be restored, so the team's owner or manager can take it out of the team's lists. `POST .../cancel` accepts an optional `hide: true` to do it in the same step, and `PUT .../hidden` with `{ "hidden": true | false }` changes it later and returns `{ hidden }`. The request sets the state it names, so repeating it is harmless: it takes no `expectedVersion` or `Idempotency-Key`, does not bump `version`, and leaves `updatedAt` (the source of `cancelledAt`) alone. A schedule that is not `CANCELLED` answers `409 SCHEDULE_NOT_CANCELLED`; a non-manager gets `403 PERMISSION_DENIED`.

Hiding is team-wide, not per viewer. `GET /teams/:teamId/schedules` still returns hidden rows with `hidden: true` — the web keeps them out of the list and shows them behind 「숨긴 취소 일정 N개 보기」 to everyone who could already see them. `GET /me/schedule` leaves them out. Detail stays readable by link and carries `hidden`. Internal-match and team-match cancellations are not hidden automatically.

## Schedule date range and errors

`POST /api/v1/teams/:teamId/schedules` and `PATCH /api/v1/teams/:teamId/schedules/:scheduleId` require `endAt` to be strictly later than `startAt`. The service compares parsed timestamps, so equal instants with different UTC offsets are rejected and a valid next-day end is accepted. For PATCH, omitted dates retain their values from the locked schedule row; the resulting full range is validated even when only one date is supplied or both dates are omitted.

A supplied non-ISO `startAt` or `endAt` is rejected by `@IsDateString()` and the global validation pipe as HTTP `400 VALIDATION_ERROR` before service version/state checks. The existing implicit String transformation runs first: non-null scalar years such as numeric `2026` become the valid ISO year string `"2026"`; arrays remain arrays and fail validation. Accepted dates are persisted as `Date` values and returned in canonical UTC ISO form. Optional PATCH dates preserve their values for `null` or omission. `expectedVersion` follows the existing Number transformation and then `@IsInt()`/`@Min(0)` validation; numeric strings such as `"0"` are accepted, while missing, null, fractional and negative versions fail `400` before service CAS checks. A fresh command that reaches the service with reversed, equal or unparseable effective dates returns HTTP `422` with code `SCHEDULE_INVALID_TIME_RANGE` and message `종료 시각은 시작 시각보다 늦어야 해요.`. Rejection persists no schedule/attendance mutation, notification outbox entry or idempotency result. A newly created schedule starts at `version: 0`; PATCH uses the version returned by the latest entity response.

Existing precedence is preserved: the active-account and create-only `MATCH` restriction run first, an idempotency replay or payload conflict precedes management checks, and PATCH checks the expected version and terminal state before validating dates. A committed historical response is still replayed under its original key and payload. No Prisma model or migration change is required.

## Known gaps (post-review)

None outstanding as of this revision. The three items a prior revision of this doc listed here — the guest-close reminder skipping the schedule/recruitment terminal check, a private schedule's `PUBLIC`-visibility recruitment being readable anonymously through the dedicated endpoint, and `GuestRecruitmentService`'s idempotency records never expiring out — have all been fixed; see Deviations 4, 10, and 11 below for the current behavior and the regression tests that guard each one. If you are reading this weeks later, check `git log` on `guest-recruitment.service.ts` / `team-schedules.service.ts` to confirm none of these have silently regressed.

## Deviations from the frozen contract

The literal contract text at [`global-contract.md`](../global-contract.md#frozen-rest-and-idempotency-contract) predates this implementation and does not match the shipped Prisma enums in several places. Per project instruction, **shipped code is canonical**; the deviations below are documented here rather than forced to match the older contract prose.

### 1. Attendance vocabulary is the shipped Prisma enum, not `attending|not_attending|undecided`

`SetAttendanceDto.status` accepts exactly `GOING | NOT_GOING` (`apps/v1_api/src/team-schedules/dto/attendance.dto.ts`) — the shipped `V1AttendanceStatus` enum, not the contract's prose vocabulary. `WAITLISTED` is excluded from client input entirely (`@IsIn` allowlist, not `@IsEnum(V1AttendanceStatus)`) since it is server-derived only: requesting `GOING` at full capacity silently persists `WAITLISTED` (200, not an error).

**`MAYBE` is retired (2026-12-24).** The enum value and old rows stay in the database, but every read (`answered-attendance.ts`: list, detail, `me/schedule`, widget, chat card, lineup chip, RSVP reminder) treats such a row as "not answered yet". Sending it is `400`. The member can answer it with `expectedVersion: 0` like a first answer.

**Answer on behalf — `PUT .../attendance/:userId` (owner/manager).** `SetProxyAttendanceDto.status` accepts `GOING | NOT_GOING | NO_RESPONSE`; `NO_RESPONSE` deletes the row (`version: 0`, a freed slot promotes the first waitlisted member). `V1ScheduleAttendance.source` records who decided: `SELF` (default, also every row before 2026-12-24) or `MANAGER`. A manager may write only when the member has no answer or the current one is `MANAGER`; otherwise `409 PROXY_ATTENDANCE_ALREADY_ANSWERED`. When the member answers through `/me`, the row becomes `SELF` and only the member can change it. Calling the route on oneself is a normal own answer (`NO_RESPONSE` → `409 ATTENDANCE_STATUS_NOT_ALLOWED`). The RSVP deadline and capacity rules are the same as for `/me`. For owners/managers each `attendees[]` item of the detail carries `proxied` and `version`; other members do not get them.

### 결장 기간 자동 불참 (2026-12-24)

팀원에게 결장 기간(`POST /teams/:teamId/members/:userId/unavailability`)이 걸리면, 그 기간 `[startsAt, endsAt)` 에 시작하는 예정 일정의 응답이 실제로 `NOT_GOING` 으로 바뀐다. 행은 `source: ABSENCE` 와 `absence_id`, 돌아갈 원래 응답(`before_absence_status/source`)을 갖는다.

- **언제**: 등록·취소 요청 안에서 바로, 그 뒤에 생기거나 시각이 옮겨진 일정은 워커의 `ABSENCE_ATTENDANCE_SCAN`(1분)이 맞춘다. 규칙은 `absence-attendance.ts` 한 곳이고 몇 번을 돌려도 같다.
- **빼는 것**: 이미 시작한 일정, 팀을 이미 짠 자체전, 일반 팀원에게 비공개(`PRIVATE`)인 일정.
- **되돌리기**: 결장을 취소하거나 일정이 기간 밖으로 가면 원래 응답(없었으면 미응답)으로 돌아간다. 참석이었는데 정원이 찼으면 대기 맨 뒤다. 다른 결장 기간이 아직 덮으면 계속 불참이다.
- **본인 응답**: 훈련·이벤트·자체전은 본인이 `PUT .../attendance/me` 로 그 일정만 바꿀 수 있고, 이후 맞춤·취소에도 그대로 남는다. `type: MATCH` 일정의 `GOING` 은 `409 ATTENDANCE_ABSENT_MATCH`.
- **대신 응답**: 결장 중인 팀원은 `409 PROXY_ATTENDANCE_ABSENT`.
- **상세 응답**: `myAttendance.absence: { startsAt, endsAt } | null`(자동 불참이거나 이 일정만 참석으로 바꿨을 때), `attendees[].absent: boolean`.

### 2. Reminders are automatic only — no manual trigger route

The earlier `POST .../reminders { kind }` route (and `TriggerReminderDto`) was removed: its business key was the same as the automatic reminder's, so a manual call for the same deadline created nothing and only returned the existing row's status, and the web client discarded that answer. Reminder delivery is described in "Automatic reminders and the time-change notice" above.

### 3. Guest-recruitment `state` is lowercase contract vocabulary mapped onto the shipped enum

`UpdateGuestRecruitmentDto.state` accepts `'open' | 'closed'` (matching the contract's literal casing) and the service maps it onto Prisma's `OPEN | CLOSED`. `FILLED` is server-derived only (`approvedCount === slots`) and is not in the DTO's allowlist at all.

Lowering `slots` below the current `APPROVED` applicant count fails with `409 GUEST_RECRUITMENT_SLOTS_BELOW_APPROVED_COUNT` (Korean message, `details: { slots, approvedCount }`); the web maps both this and `SCHEDULE_CAPACITY_BELOW_GOING_COUNT` to its own copy using those `details`.

### 4a. `PRIVATE` — 비공개(팀장·매니저만) (2026-12-18)

`V1ScheduleVisibility` 에 `PRIVATE` 가 더해졌다(마이그레이션 `20261218090000_v1_schedule_visibility_private`). 화면 이름은 `PUBLIC`=공개 · `TEAM`/`MEMBERS`=팀 내 공개 · `PRIVATE`=비공개다.
`PRIVATE` 일정은 활성 owner·manager 만 읽는다(`schedule-visibility.ts` 의 `privateScheduleHiddenWhere`). 일반 팀원·비회원은 존재 자체를 알 수 없다.

- 목록 `GET .../schedules`, 내 일정 `GET /me/schedules`, 캘린더 구독(ICS)·위젯 홈: 조회 where 에 위 조건이 AND 로 붙는다.
- 상세 `GET .../schedules/:id`·참석 응답 `PUT .../attendance`·게스트 모집 읽기: 운영진이 아니면 `404 NOT_FOUND_OR_ARCHIVED`.
- 알림(일정 생성·취소·참석 마감 알림)과 채팅 일정 공유 카드: 운영진에게만 간다/만들어진다.
- 비회원은 계속 `PUBLIC` 만 본다(팀 상세 홈 달력이 이 목록을 그대로 쓴다).

### 4. Visibility: `TEAM` and `MEMBERS` both resolve to "active membership required" today

The schema has no broader team-follower concept, so `TeamSchedulesService.assertManageableTeam`/`detail` and `GuestRecruitmentService.getRecruitment` treat `TEAM` and `MEMBERS` identically: both require an active `V1TeamMembership` row on the path's `:teamId`. `PUBLIC` is the only level `OptionalV1AuthGuard` lets through anonymously. The two-level enum is preserved in the schema for future granularity (documented in code comments at both call sites) rather than collapsed away.

A non-member or anonymous caller requesting a `TEAM`/`MEMBERS`-visibility schedule always gets `404 NOT_FOUND_OR_ARCHIVED`, never `403` — existence is never leaked for private rows. `GET .../guest-recruitment` (`GuestRecruitmentService.getRecruitment()`) now gates on **both** visibility levels, checked in this order: (1) the parent schedule's own `visibility` — a non-member/anonymous caller on a `TEAM`/`MEMBERS`-visibility schedule gets `404 NOT_FOUND_OR_ARCHIVED` regardless of the recruitment's own visibility (W8-B fix — a `PUBLIC`-visibility recruitment can no longer be read anonymously just because the caller knows the scheduleId), then (2) once past that gate, the recruitment's own `visibility` (a `MEMBERS`-visibility recruitment attached to a schedule the caller CAN otherwise see still 404s for a non-member). Both the "private schedule, no recruitment attached" case and the "schedule/recruitment do not exist" case return the identical `404 NOT_FOUND_OR_ARCHIVED` to a non-member (CP4 fix) — a non-member can never distinguish "this schedule id exists but has no recruitment" from "this schedule id doesn't exist" via the error code. A real active member, by contrast, gets the more specific `404 GUEST_RECRUITMENT_NOT_FOUND` when a schedule they can see has no recruitment attached — existence is not a secret from members. Separately: schedule **detail** (`GET .../schedules/:id`) independently redacts a `MEMBERS`-visibility recruitment to `null` for any caller who is not an active team member, even when the parent schedule itself is `PUBLIC` (W8-A fix, `TeamSchedulesService.detail()`'s `canSeeRecruitment` check) — the two endpoints now enforce the same effective rule (parent visibility AND child visibility) from both directions.

### 5. Waitlist promotion-on-vacancy (design addition beyond the literal contract)

Not specified verbatim anywhere in the frozen contract, but required for the waitlist to be usable at all: when a caller's own write transitions their prior status away from `GOING` (to `NOT_GOING`, or back to no answer by a manager) on a capacity-limited schedule, the same transaction promotes the lowest-`waitlistPosition` `WAITLISTED` row to `GOING` and compacts remaining positions down by one. See `ScheduleAttendanceService.setMyAttendance`. Waitlist positions are assigned from `MAX(waitlist_position) + 1` (never a `COUNT()` over possibly-sparse rows) and every position behind a departing waitlisted row is unconditionally compacted down by one, regardless of why that row left the waitlist — a `COUNT()`-based tail assignment without unconditional compaction can assign the same position to two different rows once any waitlisted user has withdrawn.

### 6. List/`me/schedule` pagination shape is `{items, nextCursor}`, not `{items, pageInfo:{...}}`

An older v1 precedent (`team-matches.service.ts`) returns `{items, pageInfo:{nextCursor,hasNext}}`. Since `global-contract.md`'s opening paragraph freezes `{items,nextCursor}` as the cross-domain default, every Task 12 list endpoint follows that literal shape instead of copying the pre-existing (pre-contract) team-matches convention.

**Team schedule list carries the viewer's own RSVP (2026-12-03).** Each item of `GET /api/v1/teams/:teamId/schedules` now has `myAttendanceStatus: GOING | NOT_GOING | WAITLISTED | null` — the caller's own attendance row, with the same meaning as the field of the same name on `GET /me/schedules`. It is `null` when the caller has not answered, and always `null` for an anonymous caller or a caller who is not an active member of the team (they only see `PUBLIC` rows and have no attendance to show). The attendance rows were already loaded for `goingCount`/`waitlistedCount`, so this adds no query. The team detail schedule tab uses it to take an RSVP straight from the list row.

**`me/schedule` order (2026-11-23).** The "all" list is grouped — `SCHEDULED` schedules that have not ended yet first (soonest `startAt` first), then `SCHEDULED` schedules whose `endAt` has already passed (most recent first; team-match/league/tournament schedules stay `SCHEDULED` until the game result decides, and they must not push upcoming schedules down), then `COMPLETED` (most recent first), then `CANCELLED` (most recent first) — and the `status` filter reads one group each (see below). A single `orderBy` cannot express that, so each group is read in turn until `limit` is filled; `nextCursor` is `<GROUP>:<id>` (`SCHEDULED`, `SCHEDULED_PAST`, `COMPLETED`, `CANCELLED`) (a bare `<id>` from an older client is still accepted and read as a position inside the first group). Before this, every state was ordered by `startAt` ascending, so old completed/cancelled rows filled the top and the 50-row page could cut off upcoming schedules.

**`me/schedule` status filter (2026-12-21).** `status` is `scheduled | past | completed | cancelled` and reads exactly one group in the order above: `scheduled` = `SCHEDULED` that has not ended yet (`endAt` in the future, soonest first), `past` = `SCHEDULED` whose `endAt` has passed and that has not been resolved yet (most recent first) — a team match/league/tournament schedule waits for the game result, a team-direct schedule (no `teamMatchId`: training, event, unlinked match) waits for the auto-complete below and so sits here for up to ~24 hours after it ends (the auto-complete scan adds up to 10 minutes), `completed` and `cancelled` as before. Until 2026-12-20 `status=scheduled` returned both `SCHEDULED` groups, so the first 50-row page of a team lead with many unresolved league games was ~98% already-ended rows — the "scheduled" chip on `/my/schedule` now shows only what is still ahead and the new "past" chip (`status=past`, paged with `nextCursor` behind a "더 보기" button) holds the ended-but-unresolved ones, which leave it for `completed` once the result is confirmed or the schedule is completed (by hand or by the auto-complete). `past` + `scheduled` together are exactly the old `scheduled` set. Cursors keep the `<GROUP>:<id>` shape; a cursor from another group is read as "start from the beginning". An unknown `status` value is a `400` (`IsIn` validation).

**Team schedule list order `sort=sections` (2026-12-24).** `GET /api/v1/teams/:teamId/schedules?sort=sections` backs the full list screen. The first page (no `cursor`) returns every schedule that is still ahead (`state = SCHEDULED` and `endAt` in the future, soonest first, capped at 100) followed by up to `limit` past ones (`SCHEDULED` whose `endAt` has passed, plus `CANCELLED` and `COMPLETED`, newest `startAt` first). `nextCursor` is the last past row and a request with `cursor` returns past rows only. `type`/`state` filters apply to both parts, so `items` can be longer than `limit`. Without `sort` the order stays `startAt` ascending (team detail tab, calendar). Any other value is a `400`.

### 7. `COMPLETED` is reachable only through an explicit `POST .../complete` mutation, never automatically

The frozen contract's transition table (`scheduled -> cancelled|completed`) does not specify a mechanism. `TeamSchedulesService.complete()` is a versioned, idempotent, owner/manager-only CAS mutation (same shape as `cancel()`) that requires `schedule.endAt` to already be in the past (`409 SCHEDULE_NOT_YET_ENDED` otherwise) and is itself terminal (a completed schedule cannot be updated, cancelled, or completed again). There is no cron/worker that completes schedules automatically based on `endAt` alone — an owner/manager must call this route.

**Update (2026-11-23): training/event schedules now auto-complete.** The worker (`TeamScheduleAutoCompleteService`, a self-rescheduling outbox scan every 10 minutes, 100 rows per scan) sets `SCHEDULED` → `COMPLETED` for schedules of any type (`TRAINING`, `EVENT`, and a `MATCH` schedule that is not linked to a team match) with no `teamMatchId` whose `endAt` is more than 24 hours in the past, and closes an `OPEN` guest recruitment just like `complete()`. It sends **no notification** and never cancels (a cancel would notify the whole team about something that already happened). Anything tied to a team match/league/tournament (`teamMatchId` set) is left alone — the game result decides their state. The 24 hours leave the owner/manager room to complete or cancel by hand.

### 8. Durable reminder delivery does not reuse `NotificationsService.emitNotificationToMany`'s persistence path

`NotificationsService.emitNotificationToMany()` (the HTTP path's notification helper) is fire-and-forget by design: it kicks off detached, unawaited inserts against its own Prisma connection and swallows every failure so a notification-send never fails the caller's HTTP request/transaction. That contract is correct for HTTP but is exactly wrong for a durable outbox worker — awaiting it only awaits the loop that *starts* the detached writes, not their completion, so the worker could mark an outbox row `COMPLETED` before (or even if never) a notification row existed. `ScheduleReminderService.deliverDurableReminder()` instead writes `V1Notification` rows directly through the **same** `Prisma.TransactionClient` the worker uses to lock the source row and mark the outbox event `COMPLETED` — a persistence failure now propagates, rolls back the transaction, and leaves the outbox row retryable. Each row's `businessKey` is `${outboxId}:${recipientUserId}` with `skipDuplicates:true`, so re-processing the same outbox claim (crash + retry) can never produce more than one notification row per recipient. Web Push (`WebPushService.sendToUser`) still runs best-effort, but strictly *after* the durable row exists and is caught locally so a push failure can never undo it.

### 9. `teamMatchId` is rejected outright (422) for every non-`MATCH` schedule type

Cross-team ownership validation for `teamMatchId` (the referenced team match must belong to the acting team, checked via `hostTeamId`/`approvedApplicantTeamId`) only ever ran for `type === 'MATCH'`. `TeamSchedulesService.create()` now rejects `teamMatchId` with `422 SCHEDULE_TEAM_MATCH_NOT_ALLOWED` whenever `type !== 'MATCH'`, so the ownership check can never again be silently bypassed by picking a different schedule type.

### 10. Idempotency records past their 30-day retention are deleted on legitimate reuse, not merely ignored

`TeamSchedulesService.checkReplay()` (used by `update`/`cancel`/`complete`) and `create()`'s pre-creation lookup both treat an idempotency record whose `expiresAt` has passed as eligible for **replacement**: the expired exact-scope row is deleted (under the already-held per-scope advisory lock) before the real mutation proceeds, so the mutation's own `storeIdempotency()` insert at the end never collides with a still-present expired row on the same composite unique key. `create()`'s lookup additionally filters to `expiresAt > now` and orders by `[{createdAt:'desc'},{resourceId:'desc'}]` (a genuinely total order — `createdAt` alone can tie at microsecond resolution, per Copilot's CP2 finding) rather than an unfiltered/unordered `findFirst()`, so an expired record can never nondeterministically shadow a later, still-active one after a key has legitimately been reused, and repeated identical replay lookups always resolve to the same row. `GuestRecruitmentService`'s equivalent lookup (`findReplay()`, shared by `createRecruitment`/`updateRecruitment`/`createApplication`) has the same expired-record-deletion fix.

### 11. The guest-recruitment close reminder is skipped once either the schedule or the recruitment itself is terminal

`ScheduleReminderService.guestRecruitmentCloseReminderHandler` locks the schedule and the recruitment row and sends nothing unless the schedule is `SCHEDULED`, the recruitment is `OPEN`, and the row's `expectedRecruitmentClosesAt` still equals the recruitment's current `closesAt`. A cancelled schedule, a manually-closed recruitment, or a deadline that was moved after the row was written therefore never reaches members.

### 12. `createApplication()`'s concurrent-duplicate recovery path always persists an idempotency record for its own key

`GuestRecruitmentService.createApplication()`'s `INSERT ... ON CONFLICT DO NOTHING RETURNING` recovery branch (fired when a genuine concurrent duplicate insert loses the race) now persists a `V1IdempotencyRecord` for the caller's own `Idempotency-Key` before returning, matching every other return path in this method (CP3). A retry with that same key correctly replays (`replayed: true`) instead of re-running the whole transaction from scratch. In practice, this specific branch is unreachable through the public method today: `createApplication()`'s own schedule-then-recruitment `FOR UPDATE` locks (added for W2) fully serialize two concurrent calls for the same recruitment, so the losing caller's pre-insert `existingApplication` check always observes the winner's already-committed row first — the fix is still correct defense-in-depth if that serialization is ever relaxed, and `guest-recruitment.integration-spec.ts`'s CP3 regression test proves the caller-observable retry contract via the reachable path.

## Source references

- `apps/v1_api/src/team-schedules/team-schedules.controller.ts`, `team-schedules.service.ts` — schedule CRUD/versioned mutate/cancel/my-schedule
- `apps/v1_api/src/team-schedules/attendance.controller.ts`, `attendance.service.ts` — self-only RSVP
- `apps/v1_api/src/team-schedules/guest-recruitment.controller.ts`, `guest-recruitment.service.ts` — guest recruitment + applications
- `apps/v1_api/src/team-schedules/my-schedule.controller.ts` — standalone route owner delegating to `TeamSchedulesService`
- `apps/v1_api/src/team-schedules/schedule-auto-reminders.ts` — automatic RSVP-deadline and guest-close reminder scheduling (3 hours before, night rule)
- `apps/v1_api/src/team-schedules/dto/*.ts`
- `apps/v1_api/src/team-schedules/team-schedules.module.ts` — wiring; registered in `apps/v1_api/src/app.module.ts`
- `apps/v1_api/src/jobs/schedule-reminders/schedule-reminder.service.ts` — durable reminder, cancel and time-change handlers (Task 5 worker); `schedule-time-change.ts` renders the `12/24 (목) 19:00 → 21:00` text
- `apps/v1_api/src/jobs/v1-game-operations-worker.main.ts`, `v1-game-operations-worker.module.ts` — worker registration (additive `NotificationsServiceModule` import — the narrow module declaring only `NotificationsService`/`WebPushService`, so it doesn't re-declare the worker's own `ResultEscalation*` controllers/providers; see `apps/v1_api/src/notifications/notifications-service.module.ts`)
- `apps/v1_api/src/notifications/notifications.service.ts` — `schedule_guest_application_received`, `schedule_rsvp_deadline_reminder`, `schedule_guest_recruitment_close_reminder`, `team_schedule_changed` event types
- Tests (all under `apps/v1_api/test/team-schedules/`, selected by the `integration` Jest project's `test/team-schedules/**/*.integration-spec.ts` glob):
  - `attendance.integration-spec.ts` — CAS/idempotency/capacity, a genuine row-lock-barrier proof of the last-slot race (not a bare `Promise.all()`), the corrected stale-version regression test, and the waitlist-compaction regression (withdrawal + new joiner never collide, repeat request preserves position)
  - `schedule-crud.integration-spec.ts` — CRUD/cancel CAS, cross-team `teamMatchId` rejection for every non-`MATCH` type (W7), `rsvpDeadlineAt: null` explicit-clear vs. omitted-preserves-value (CP1), expired-idempotency-record reuse for create/update/cancel (W9/CP2, including the deterministic create-replay ordering), and the `complete()` transition/terminal-state/query-visibility regression (W10)
  - `guest-recruitment.integration-spec.ts` — `GuestRecruitmentService` race regressions: a cancellation-equivalent state change committing while a genuinely-blocked application waits on the same schedule row lock (W2), the resulting fully-serialized concurrent-duplicate-application contract plus a same-key retry replay proof (W3/CP3), a reopened-after-cancellation rejection (W4), and a standalone SQL-contract test for the `ON CONFLICT DO NOTHING RETURNING` duplicate-application pattern
  - `team-schedules.integration-spec.ts` — HTTP contract: guest-recruitment identity/deadline/idempotency/visibility including the parent-schedule-visibility gate on the dedicated recruitment endpoint (W8-B) and the identical non-member 404 code for "no recruitment" vs. "no schedule" (CP4), schedule-detail recruitment redaction (W8-A), a genuine row-lock-barrier proof of the concurrent PATCH race, cancel (and the removed manual reminder route answering 404), and a real internal-scrimmage (non-`MATCH`) schedule creation proving no `V1Game` row is ever created by any Task 12 schedule type (global before/after count, not just one `teamMatchId` filter)
  - `auto-reminder-backfill.integration-spec.ts` — the scan's backfill: only deadlines without a reminder row are scheduled, a second run selects nothing (the SQL key matches the JS key), cancelled / closed / past / under-3-hours deadlines are skipped, and a batch limit drains over several runs
  - `rsvp-auto-reminder.integration-spec.ts` — automatic RSVP-deadline and guest-close reminders: scheduled 3 hours before (night rule), skipped when too close, a moved deadline gets its own row and the older one is skipped by the worker, recipients per reminder
  - `schedule-notifications.integration-spec.ts` — created / cancelled / time-changed notices: outbox row in the editing transaction, recipients (no editor, no NOT_GOING), no row for non-time edits or past times
  - `reminder-worker-wiring.integration-spec.ts` — boots the **real** `v1-game-operations-worker.main.ts` entry point as a child process (production-shaped env: no `FRONTEND_URL`) and drives both real outbox event types through the actual running worker end-to-end, proving handler registration, dispatch-to-the-correct-handler, and durable notification persistence (including same-claim re-processing producing no duplicate rows) — this is the one spec in this domain that exercises the actual composition root rather than a hand-constructed service/class instance
  - `helpers/lock-barrier.ts` — shared deterministic-concurrency-barrier utility (`holdRowLock`/`isStillPending`) used by every genuine-race test above
- Unit: `apps/v1_api/src/jobs/schedule-reminders/schedule-reminder.service.spec.ts` — durable-delivery contract in isolation (persistence failure propagates and is retryable, preference filtering, Web Push best-effort ordering)

## 2026-10-13 Cancelled team-match visibility
Team schedule list/detail, my-schedule, calendar feeds and the widget omit entries linked to cancelled/archived/deleted team matches and to fixtures of a soft-deleted or held league/tournament (`LIVE_COMPETITION_TEAM_MATCH_WHERE`); a private league's fixtures stay for its teams. The schedule rows remain as operational history. Ordinary cancelled team schedules without a team-match link retain their existing visibility; this rule concerns team-match cancellation only.

## 2026-11-07 `cancelReason` carries free text or a system code
`cancelReason` on the schedule detail is either the sentence a team owner/manager typed into `POST .../cancel`, or a code the server writes when it cancels a schedule itself: `BRACKET_TEAM_CHANGED`, `BRACKET_SCHEDULE_REMOVED`, `BRACKET_SOURCE_REVERSED`, `LEAGUE_SLOT_TEAM_CHANGED`, `LEAGUE_SLOT_SIDE_INCOMPLETE`, `no_opponent_auto_cancelled`, `host_cancelled`, `host_deleted`, `admin_bracket_deleted_before_start`. The API returns the stored value unchanged; clients must not show a code to users. `apps/v1_web` maps the codes in `teamScheduleCancelReasonLabel` (`lib/v1-status-labels.ts`), prints typed sentences as they are, and replaces an unmapped code-shaped value with a generic sentence. A new server-side code needs a label there in the same change.
