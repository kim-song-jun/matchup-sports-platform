# Public records and consent contract

## Default public player records — 2026-10-23

Signup completion initializes a missing `V1UserRecordConsent` to `GRANTED` using the product-default marker `v1-public-record-default-2`. A data migration applies the same default only to active, non-deleted, signup-complete accounts without a preference. Explicit `REVOKED` rows remain private. The existing shared eligibility function still requires an identity link and `GRANTED`, and respects participant-level `REVOKED` overrides. Game visibility and official-result requirements are unchanged. Defaults may expose already-linked historical records; real-name display remains a separate opt-in. See [signup](./auth.md#signup-flow) and [settings](./users.md#경기-기록-공개-설정).

## Shared tournament fixture detail route

`GET /api/v1/tournaments/:tournamentId/matches/:fixtureId` supports both
`regular_tournament` and `regular_league` competition rows. Regular leagues use
the existing league fixture projection (the same projection used by the league
schedule surface). Unknown, cross-competition, deleted, non-public, and hidden
fixtures all retain the public `404 TOURNAMENT_MATCH_NOT_FOUND` contract; only
that not-found error is normalized when crossing into the league projection.


## Task 168 Phase 3 canonical records addendum (candidate)

- Public, team, and personal records select the current official revision of the canonical TeamMatch-backed Game. A correction changes the score and revision history without moving the persisted match instant.
- Periods, events, participant identity, consent masking, visibility mode, and pagination continue to use the existing public-records gates; legacy-only games are omitted or fail closed according to the route contract.
- This candidate is not evidence of dev/Alpha deployment or schema retirement.

- Public tournament schedule and direct match detail first require a non-deleted tournament in a public competition status. Direct match detail returns 404 `TOURNAMENT_MATCH_NOT_FOUND` for draft, cancelled, or soft-deleted tournaments, as it does for an unknown fixture. Optional authentication and fixture-scoped staff identity do not bypass this tournament-surface gate.

<!-- API_CONTRACT_SECTION_BEGIN:Public visibility output matrix -->
### Public visibility output matrix
| Mode | Bracket/status | Lineup | Score | Events | Records |
|---|---|---|---|---|---|
| `hidden` | hidden | hidden | hidden | hidden | hidden |
| `status_only` | lifecycle only | hidden | status without numeric score | hidden | official historical records only |
| `live` | visible | after authoritative `lineupAt` | live numeric | live consent-filtered | official records plus pending-projection marker |
| `official_only` | visible | official snapshot only | official numeric only | official event summary only | official records only |

<!-- API_CONTRACT_SECTION_END:Public visibility output matrix -->

<!-- API_CONTRACT_SECTION_BEGIN:Consent truth table -->
### Consent truth table
| Transition/state | Public career/history | Team aggregates | Cache and immutable snapshot |
|---|---|---|---|
| Unlinked guest | never creates a career page | included under pseudonymous participant ID | name snapshot retained operations/audit only |
| Two-party link attested at T1 without consent | pre/post-T1 hidden | retained | immutable link events record requestor and distinct attestor; null consent version |
| Consent vN granted at T2 | events at/after T2 become eligible; no pre-T2 backfill | retained | future snapshots capture vN; rebuild starts at T2 |
| Consent vN revoked at T3 | all identity-linked career rows, including pre-T3 rows, hide immediately; no future projection | retained and never publicly relinked | public cache purge ≤5s; snapshots/audit retain pseudonymous ID, vN, grant/revoke times |
| Regrant vN+1 at T4 | only events at/after T4 become eligible; hidden older rows stay hidden | retained | future snapshots capture vN+1; no automatic historical relink |
| Linked user later unlinked | public career rows hide immediately and future projection stops | retained | same as revoke; immutable operations snapshot remains pseudonymous |

<!-- API_CONTRACT_SECTION_END:Consent truth table -->

<!-- API_CONTRACT_SECTION_BEGIN:Consent lifecycle and retroactivity -->
### Consent lifecycle and retroactivity
- Consent is versioned per participant snapshot. Grant permits future public player projection; no consent keeps only team aggregates and operations-only identity.
- Revocation immediately hides player-identifying public DTO/HTML/metadata, purges public cache within the 5-second projection SLO, and removes all identity-linked career rows including pre-revocation history; regrant restores eligibility only for events at or after the new grant time.
- Historical team score/event aggregates and an internal pseudonymous participant snapshot remain for integrity and audit; they can never relink publicly. Audit retention preserves consent version, actor, timestamp, and policy basis.

<!-- API_CONTRACT_SECTION_END:Consent lifecycle and retroactivity -->

## Task 24 -- implementation

Backend lane: `apps/v1_api/src/games/public-records`. All four routes are
public (`OptionalV1AuthGuard`, no `Idempotency-Key`, no `expectedVersion` --
these are pure reads). Wired into the running app via a single
`imports: [PublicRecordsModule]` line in `tournaments.module.ts` (that file
is not a declared Task 127 output for any todo, matching the precedent
already set there by `TournamentResultReviewController`/`Service`); no other
existing file changed.

### Routes

| Method/path | Query | Response shape |
|---|---|---|
| `GET /tournaments/:id/schedule` | `cursor?`, `limit? (1-100, default 20)`, `round?`, `groupId?` | `{ tournamentId, tournamentTitle, bracketPublished, serverNowMs, items[], unscheduled[], standings[], nextCursor }` -- conditional request rules below |
| `GET /tournaments/:id/matches/:fixtureId` | -- | one match projection (see below) |
| `GET /tournaments/:id/player-records` | -- | `{ tournamentId, goals[], assists[], hiddenByEligibility }` -- per-user `{ userId, nickname, profileHref, goals, assists }`, desc-sorted, top 30 each; `hiddenByEligibility` is true when a row with goals/assists was left out for lack of public eligibility (same rule as the league endpoint, `isRankedRecordHiddenByEligibility`) |
| `GET /teams/:id/records` | `cursor?`, `limit?`, `season? (YYYY)` | `{ teamId, teamName, teamLogoUrl, summary, availableSeasons[], seasonCounts[], items[] (including opponentTeamLogoUrl and isForfeit: true for a forfeit-decided game, always false on status_only rows), nextCursor }` |
| `GET /users/:id/records` | `cursor?`, `limit?`, `season? (YYYY)`, `type? (league\|tournament\|friendly)`, `teamId?` | `{ userId, nickname, viewerIsOwner, consentGranted? (본인만), summary (byType, byTeam[]), availableSeasons[], seasonCounts[], tournamentAwards[], items[], nextCursor }` -- 팀 필터·시즌 목록·팀이 가린 경기는 아래 「개인 기록의 팀 필터」 |

`standings[].sharedRank: number | null` 은 예선 조가 있는 대회(조별+결선 `group_knockout`, 정규리그+N개 토너먼트 `league_knockouts`)의 예선 조 순위 행에서 그 대회의 동점 순서로도 갈리지 않아 추첨으로 정한 팀의 공동 순위(동률 묶음의 최소 `position`)이고, 그 밖(편성 기준선 행·결선 조 등 `phase ≠ group` 행·리그 방식·토너먼트·정규 리그 거울)은 `null` 이다. 대회 상세 `groups[].standings[].sharedRank` 와 같은 값이다(`tournaments.md` 조 순위 항목).

`cursor` is opaque (base64url JSON `{key,id}`); never construct it
client-side.

`GET /teams/:id/records` is open to everyone by default, but a team can turn **기록 공개** off (`v1_teams.records_visible=false`, see `docs/api/domains/teams.md`). Then only an active member of that team (owner·manager·member, resolved from the server session via `OptionalV1AuthGuard`) gets the projection; everyone else, including anonymous callers, receives `403 TEAM_RECORDS_HIDDEN` ("기록은 팀원에게만 공개돼요.").

For `GET /teams/:id/records`, every item exposes `playedAt`, not
`officialAt`. `playedAt` is copied from `V1TeamMatch.startAt` for team matches
or `V1TournamentFixture.scheduledAt` for tournament fixtures when the
official fact is projected. The list order, cursor key, `season` filter, and
summary all use this same match instant. A later result correction therefore
updates the score without moving the match to the correction date.

`availableSeasons` (4-digit years, descending) is the source for the team
records page's season dropdown -- always computed from every year the team
has a *current* official fact, independent of the request's own `season`/
`type` filters (so picking one season never shrinks the option list itself).

`seasonCounts` (2026-12-19) carries the same seasons in the same order with
their game counts: `{ season, played, byType: { tournament, league, friendly } }`.
The records tab's season list shows "N경기" on each row and switches to the
`byType` count when a 구분 is picked, without refetching. Counts use the summary's
rule (current official revision, `LIVE`/`OFFICIAL_ONLY` only, public competitions
only), so a season whose games are all `STATUS_ONLY` stays in the list with `0`.

`GET /teams/:teamId/player-records` (`season?`, `type?`) returns
`{ teamId, players[], hiddenPlayerCount, attendance[], hiddenAttendeeCount, member }`
for the records tab's 명예의 전당 and full rankings. Since 2026-12-19 it follows
the same access rule as `GET /teams/:id/records`: anyone (including anonymous
callers, via `OptionalV1AuthGuard`) when the team's 기록 공개 is on, otherwise only
active members (`403 TEAM_RECORDS_HIDDEN`). Before that it was member-only
(`403 PERMISSION_DENIED`). Players still need public record consent to be listed.

Since 2026-12-26 it also follows 멤버 공개: when the team has it off
(`v1_teams.members_visible=false`), only active members get the response and
everyone else receives `403 TEAM_MEMBERS_HIDDEN`, because the rankings carry
names and photos and would amount to a member list. `GET /teams/:id/records`
does not follow this setting.

`attendance` is `{ userId, nickname, profileImageUrl, profileHref, count }` sorted
by count: the number of this team's schedules in the season that have ended, are
not cancelled or `PRIVATE`, and that the member answered `GOING`. Only current
active members are counted, and `type` does not apply (schedules have no
category). Since 2026-12-25 it follows the same rules as `players[]` (before that
only members received it, as `member.attendance`): a member without public record
consent is left out for every caller, teammates included, and counted in
`hiddenAttendeeCount`.

`players[]` rows and `attendance[]` rows carry `profileImageUrl` (2026-12-25):
`null` for a user with no photo or a deleted account.

`member` is `null` unless the caller is an active member of the team, even when
기록 공개 is on. Otherwise `{ viewerUserId, viewerRecordHidden,
viewerAttendanceHidden }`; the two flags say the caller is left out of
`players[]` or `attendance[]` for lack of consent.

### Server-enforced visibility (matches the frozen output matrix exactly)

Each fixture/game independently resolves `hidden | status_only | live |
official_only` from `V1GameVisibilityPolicy.mode` + the `PUBLIC_LIVE`
operation flag (`effectivePublicVisibilityMode` in `public-visibility.ts`,
D-06: the flag can only ever demote `live` to `official_only`). The
kill-switch suppresses live/in-progress exposure; it does **not** retract a
confirmed official result, so a finished fixture keeps its score while the
flag is off. Operators who need a competition's results fully non-public set
`V1GameVisibilityPolicy.mode` to `STATUS_ONLY` or `HIDDEN` instead -- the
flag is a rollout rollback switch, not a blanket score embargo. This matters
because the flag has no seed row: a freshly provisioned environment reads it
as `off`, and demoting to `status_only` there made every confirmed league
result invisible by default. A `hidden`
fixture is *never* listed in the schedule and its match route returns the
exact same `404 TOURNAMENT_MATCH_NOT_FOUND` as a genuinely nonexistent
fixture or an unpublished bracket -- a caller cannot distinguish "does not
exist" from "exists but hidden" from "tournament hasn't published its
bracket yet".

The same effective mode now gates the *list* surfaces too, not just the
match detail: the league fixture list (`GET /league-matches/:leagueId` and
the `leagueFixtures[]` mirror in `GET /tournaments/:id`) resolves it per row
in `toLeagueFixtureList` and returns `homeScore = awayScore = null`,
`isForfeit = false` and `scoreHidden = true` under `status_only` (and under a
missing policy row, which fails closed). `scoreHidden` states "confirmed but
withheld", so it is `true` only when an official fact exists for that fixture --
a not-yet-played row reports `false`, because it is not hidden, it has no result
yet. `official_only` keeps the numbers --
the list only ever carries official facts, and that is what the mode names. The row itself is kept so week
labels and the "next match" pointer, which clients derive from the array,
stay stable. `GET /tournaments/:id` `fixtures[].result` resolves the same
mode in `tournament-detail.presenter.ts`; `status_only` fixtures keep their
row there as well, per the matrix's "lifecycle only".

Standings and aggregates deliberately do **not** take this gate -- the
matrix's `Records` column for `status_only` is "official historical records
only".

Lineup gating (D-02): `publicLineupAt` prefers the durable
`V1GameVisibilityPolicy.lineupAt` pin once the write side sets it, and
falls back to `fixture.scheduledAt - 60m` before that -- so the public
default fails closed (no lineup) even when nothing has explicitly published
it yet, without needing a scheduler.

Lineup revisions are immutable snapshots. The public match projection selects
the highest `V1GameLineup.revision` independently for each side and exposes
only participants whose `lineupId` belongs to that latest snapshot; repeated
draft saves therefore never append older saved lineups to the visible roster.
Each side's slots are ordered by jersey number ascending, slots without a number last, ties by displayed name
(a name-hidden slot sorts by participant id so the hidden name's order never leaks) — never by storage order.

### Consent-gated personal identity (D-03/D-11, `public-consent.ts`)

A participant's `displayNameSnapshot` is exposed in a lineup slot, a
goal/card event, or an MVP field **only** when
`isParticipantPubliclyEligible` passes for that exact participant row as of
the relevant instant (the game's `officialAt` once official, `now()` while
still live): a current identity link to a platform user must exist, and
that link's *latest* consent snapshot must be `GRANTED` with an
`effectiveAt` at or before that instant. Everywhere else (unlinked guest,
no consent snapshot yet, latest snapshot `REVOKED`, or a `GRANTED` snapshot
whose `effectiveAt` is later than the instant in question) the identity
field is `null`; the goal/card/lineup slot itself still appears (side, type,
minute, jersey number) -- only the *who* is redacted. This is the same rule
`GET /users/:id/records` uses to decide whether a `V1GameResultParticipant`
row contributes to that user's public career at all, so a match's public
lineup and that same participant's personal record page can never disagree
about whether they are nameable.

Every read additionally requires `game.currentOfficialRevisionId` to equal
the specific row's `revisionId` (team fact, result-participant, or cache
row) before counting it -- exactly the join the void-projection worker's own
comment documents, so a superseded (`corrected`) or voided result is never
double-counted or shown stale, and a voided game's team/player rows
disappear the instant the pointer swaps without any row being deleted.

**Issue #377 -- fixture/field-scoped staff bypass (`getMatch` only).**
`GET /tournaments/:id/matches/:fixtureId` additionally accepts the caller's
optional identity (`OptionalV1AuthGuard`/`@CurrentUser()`, still no
`Idempotency-Key`/`expectedVersion` -- this stays a pure read). When a
logged-in caller is authorized via `TournamentStaffAccessService.assertAccess`
for `{ tournamentId, fixtureId, fieldId }` -- this fixture's *own* field, the
exact resource shape `TournamentFixtureLineupService.authorizeAndResolveGameId`
already uses for the ops lineup routes, never a `tournamentId`-only check --
`buildLineup`/`buildEvents`/`buildMvp` treat every participant on that one
response as eligible regardless of `isParticipantPubliclyEligible`. A
`FIELD_OPERATOR` assigned to a different field, or to a different fixture via
`fixtureScopes`, is not authorized for this resource and gets the identical
`WITHHELD_IDENTITY_LABEL`-driving `null` an anonymous visitor gets -- never a
403; an anonymous caller or an authenticated caller with no staff assignment
at all also both fall through to that same unauthorized/anonymous path. The
bypass only widens *which* names the consent gate would otherwise redact --
it never fabricates a name for a participant absent from the game's own
roster (`participant?.displayNameSnapshot ?? null` still applies). This
exception is scoped to `getMatch`'s single-fixture response only; `getSchedule`'s
scorer summary is unaffected and still applies the consent gate to every
caller, staff included.

### `resultState` (per match/schedule entry)

`pending` (no official revision yet, or one is mid-review) | `official`
(current revision is `OFFICIAL`, `supersedesId` is null) | `corrected`
(current revision is `OFFICIAL`, `supersedesId` is not null) | `void`
(current revision is `VOID`). The match view also exposes an ordered
`history[]` of every `OFFICIAL`/`VOID` revision the game has ever had
(revision number, state, `officialAt`, staff `reason`, whether it was a
correction) -- this contains no participant identity, so it is shown under
every non-hidden visibility mode. `reason` is the staff-written text only: leading
machine markers (`[quick-result]` from the admin quick result, uppercase codes such as
`[LEAGUE_RESULT_ENTRY]`) are stripped on read, and it is `null` when nothing else is
left. Stored revisions keep the marker; the stripping applies to every read.

### Lane 1 addition -- live score/clock for an in-progress fixture (2026-08)

Root cause found and fixed: for a `TOURNAMENT_FIXTURE` game,
`GamesService.deriveTournamentRevision` creates `V1GameResultRevision` (the
only thing `currentOfficialRevision.score` ever reads) exactly once, the
instant the game reaches `ENDED`. So every public read here returned
`score: null` for the *entire duration a fixture was actually being played*
-- silently breaking the frozen matrix's own "`live` exposes policy-eligible
lineup/score/events" row (`docs/api/domains/games.md` D-06) for precisely the
state a spectator most wants the score for, even though the operations
console showed the real score the whole time (it reads its own captured
event list directly, never `currentOfficialRevision`).

Fix: `score`/`scoreStatus`/a new `clock` field fall back to a live
projection, computed only when there is no official revision yet:

- `score` -- a GOAL-event tally (`tallyLiveScore`, `public-live-score.ts`),
  gated to **`mode === 'live'` and `status === 'live'` only** -- the same
  restriction `official_only` already implied ("official numeric only") is
  preserved unchanged; `status_only` still never gets a score. `scoreStatus`
  reports `'live'` whenever this tally is used.
- **`scoreStatus: 'pending'` (Task 166)** -- 경기가 끝나고 결과가 **제출됐지만 아직
  어드민 확인 전**인 구간. 정본 §4 가 결과 흐름을 "종료 → 결과 보내기 → 어드민 확인"
  한 단계로 확정하면서, 그 사이에 **점수를 보여주고 화면이 "확정 전" 태그를 붙이기로**
  했다. 그전에는 이 구간이 `'unavailable'` 이라 경기가 끝났는데도 점수가 아예 안 보여
  관전자에게 "결과 없음" 과 "확정 대기" 가 구분되지 않았다.
  `mode === 'live'` 에서만 나간다 -- `official_only` 는 **확정 전 숫자를 일부러 내보내지
  않는** 정책이므로(D-06, 위 `score` 항목과 같은 제약) 그 모드에까지 실으면 운영자가
  명시적으로 고른 정책을 뒤집는 것이 된다. 규칙은
  `public-score-presentation.ts` 한 곳이 갖고, `getMatch`/`getLeagueFixtureRecord`/
  `presentScheduleEntry` 세 자리가 모두 그 함수를 지난다(예전엔 같은 삼항식을 각자 복사해
  두고 있었다).
- `clock` -- `{ periodNumber, elapsedMs, isPaused } | null`
  (`resolveLiveClock`, `public-clock.ts`), the pause-aware elapsed time of
  whichever `V1GamePeriod` row is currently `LIVE`, gated the same way as
  `score` above. `null` before kickoff, during a between-periods break, or
  once the game has ended.
- `periodBreak` -- `'halftime' | 'regulation_ended' | null`
  (`resolvePeriodBreak`, `public-clock.ts`), gated identically to `clock`
  above. Disambiguates *why* `clock` is `null` while the fixture is still
  `status === 'live'`: `'halftime'` (a `V1GamePeriod` row is `HALFTIME`) or
  `'regulation_ended'` (every period is `ENDED` but `V1Game.state` has not
  reached `ENDED` yet -- pending official confirmation or a penalty
  shootout). `null` whenever `clock !== null` (redundant otherwise) or the
  visibility mode withholds live detail. Mirrors the operations console's
  own `halftimePeriod`/`regulationEnded` derivation and its exact spectator
  wording ("하프타임"/"정규 시간 종료") so the two surfaces never disagree.
- `periodCount` -- `number | null`, the game's *regular* period count (extra-time
  periods excluded) read from the game's competition-config snapshot
  (`regularPeriodCount`, `competition-config.parse.ts`). Extra time is a
  `V1GamePeriod` row too, so counting rows would misread a 2-period game that
  went to extra time. `1` marks a single-period game and the web renders its
  events under one "경기 결과" heading instead of "전반"; `null` (no game or an
  unreadable snapshot) keeps the legacy 전반/후반 wording. Present on
  `getMatch`, `getLeagueFixtureRecord` and every `presentScheduleEntry` entry.
- `periodMinutes` -- `number[] | null`, the *regular* periods' lengths in minutes in
  config order (extra time excluded), read from the same competition-config snapshot
  (`regularPeriodMinutes`, `competition-config.parse.ts`). It counts regular periods by
  the same rule as `periodCount`, so a non-null value always has `periodCount` entries.
- `decider` -- `{ extraMinutes: number[], shootoutKicks: number } | null`. Set only for matches that
  must produce a winner when level (a knockout-phase tournament fixture, or a regular-league match
  whose pinned config has `result.drawDecider.enabled`). Group-stage, friendly and draw-allowed league
  matches are `null`. The web appends it to the format line and names a single extra period "연장".
  The web renders it as one "경기 방식" line under the venue/date row of the schedule
  card and under the date line of the match detail header (tournaments and regular
  leagues share both components): `[20]` → "단판 20분", `[15, 15]` → "전·후반 15분",
  `[10, 15]` → "전반 10분, 후반 15분". `null` (no game, unreadable snapshot, legacy
  `{ count }` shape, or any regular period without a positive length) means "do not
  guess" -- the web draws no line. Present on `getMatch`, `getLeagueFixtureRecord` and
  every `presentScheduleEntry` entry.
- `substitutionMode` -- `'limited' | 'rolling' | null`, the game's substitution style read
  from the same competition-config snapshot (`lineup.substitutions` via `parseLineupLimits`,
  `competition-config.parse.ts`) -- the same key and parser the operations console uses for
  `substitutionPolicy.mode`. `'rolling'` (futsal-style, substitutions are not recorded) tells the
  web to show the red-card penalty line under the LIVE badge of an in-progress match
  ("패널티 1:30" -- two minutes after a sending-off or until the opponent scores, computed in the
  browser from `events[]`, `clock` and `periodMinutes`; nothing about it is stored).
  A missing or malformed `lineup` degrades to `'limited'` like the console; `null` (no game or no
  config snapshot) means "do not guess" -- the web draws no line. Present on `getMatch` and
  `getLeagueFixtureRecord` only.
- `endedPeriods` -- `{ periodNumber, elapsedMs }[] | null`, how long each already-`ENDED`
  period was **actually played** (pause-aware, `resolveEndedPeriods`, `public-clock.ts` -- the
  same fold as the console's `elapsedMatchMs`, evaluated at the period's `endedAt`), in period
  order. The red-card penalty line needs it to carry the remaining time across the period
  boundary: a first half the operator ended at 5:00 is 5:00 long, not the configured 20:00, so
  the halftime value (and the second half's count) would be inflated if the web assumed
  `periodMinutes`. The web falls back to `periodMinutes` when a period is missing from the list
  (older responses). Gated like `periodBreak` (live mode, not an official result, `status ===
  'live'`), otherwise `null`. Rows without `startedAt`/`endedAt` are left out. Present on
  `getMatch` and `getLeagueFixtureRecord` only.
- `teamFouls` -- `{ periodNumber, threshold, home, away } | null`, the live team-foul tally the
  spectator page draws as filling bars under the team names. `home`/`away` count the fouls of
  `periodNumber` only (team fouls restart every period, except that in futsal the extra-time periods keep adding to the
  last regulation period's count, FIFA Futsal Law 13): the `LIVE` period, or during halftime /
  after regulation the most recent period that has started. The counting rule is the operations
  console's `deriveFoulCounts` (`apps/v1_web/src/lib/team-foul-counter.ts`) copied verbatim in
  `public-team-fouls.ts` (the two apps cannot share code): one `FOUL` event = one foul, a card =
  one foul except the red that follows a second yellow of the same participant and cards recorded
  with `payload.teamFoul: false` (futsal, 2026-12-24), reversed events are skipped. `threshold` is the competition's **current** `teamFoulThreshold` (blank -> 5), read
  at request time like the console's `GameDetail.teamFoulThreshold`, so a change made in the
  tournament/league settings shows on the next poll. Gated like `periodBreak` (live mode, not an
  official result, `status === 'live'`, a game with a started period), otherwise `null` -- it
  disappears when the match ends and is **never recorded**. Present on `getMatch` and
  `getLeagueFixtureRecord` only (friendly team matches and the schedule list do not carry it).

`teamFouls` is the one exception to the next paragraph: it is the only field that exposes
information `events[]` does not already list (FOUL events are not part of the public event
timeline). The exposure is deliberately narrow -- a per-team total for the current period, live
only, no player, no minute, no history; per-player fouls remain absent from every public response.

Apart from `teamFouls`, none of these fields is a new privacy tier: all are derived purely from data
the `live` mode already exposes elsewhere on the same response (`events[]`
already lists every GOAL; a running tally of the same GOALs reveals nothing
new; `periodBreak` reads the same `V1GamePeriod.state` column `clock` already
reads). `GET /tournaments/:id/schedule` batches this into a single extra
`V1GameEvent` query per page (grouped by `gameId`, only for fixtures whose
game is currently `LIVE`/`PAUSED`) rather than one query per fixture --
`PublicTournamentRecordsService.loadLiveScores`.

The frontend (`apps/v1_web/src/components/public-game-records/**`) polls
`GET /tournaments/:id/schedule` and `GET /tournaments/:id/matches/:fixtureId`
on a fixed interval (`use-public-game-records.ts`). Schedule polling includes
`scheduled` and `live` entries in both scheduled and time-unset lists, so kickoff
and the end of a time-unset game appear without a reload. Match detail (and the
league fixture record and the bracket's tournament detail) polls while `live`, and
for a `scheduled` game from 15 minutes before `scheduledAt` until 3 hours after it
(`publicLivePollDelay` in `apps/v1_web/src/lib/public-live-polling.ts`); before that
window it re-checks at most every 15 minutes, so a page opened before kickoff picks
up the start without a reload. All positive polling delays keep the 10-second
floor, including the countdown immediately before the window opens. An `ended`
match or league fixture record whose `resultState` is still `pending` keeps polling
until the official result (or void) arrives; otherwise ended, cancelled and
time-unset detail pages do not poll. The public league detail
(`GET /league-matches/:leagueId`, `useV1LeagueMatch`) polls with the same rule over
its fixtures (`leagueFixturesPollDelay`: live, paused, or ended-but-unconfirmed ->
10 seconds; scheduled -> the kickoff window), and whenever its response changes it
refetches the league standings and player records, which carry no fixture state of
their own. The bracket hub loads cursor pages
sequentially and displays all live entries first, then groups A/B/C and knockout
rounds in competition order; live entries do not also appear in the regular list. A public,
potentially-hundreds-of-viewers surface deliberately does not reuse the
operations console's authenticated realtime socket/takeover channel
(`apps/v1_api/src/realtime/realtime.gateway.ts`) -- that channel is scoped to
one authorized operator per game, not an unauthenticated fan-out audience,
and standing up a new public broadcast channel is out of this lane's scope.
Load model (stated accurately -- an earlier draft of this section claimed
polling load was independent of spectator count, which is wrong):
`react-query`'s cache lives in each viewer's browser and does not dedupe
requests across viewers, so server load is roughly
(polling spectators) x (loaded schedule pages / poll interval) and
**does** scale with viewers. What the design bounds is when that cost is
paid: schedules stop once no scheduled/live games remain, match details stop
outside live play, and each viewer is floored at
a 10s interval (2026-08: relaxed from the original 8s, after a minute-scale
interval was tried and rejected -- this surface is what a spectator follows a
live game on, so score changes and period transitions must land while the game
is still on that play, and a stale summary defeats the feature). Past what
that supports, the next step is a shared cache (CDN/edge or server-side) or a
real public broadcast channel -- not a shorter interval.

### Schedule server time and conditional requests (2026-12)

`GET /tournaments/:id/schedule` is the one public-records route with a
conditional-request contract (`computeScheduleWeakEtag` in
`public-tournament-records.controller.ts`, `applyConditionalEtag` in
`apps/v1_api/src/common/http/conditional-etag.ts`). The match, player-records,
team and user routes are unchanged.

- **`serverNowMs`** (number, epoch ms) is the server clock when the page was
  built. Every page carries its own value, including the empty unpublished
  response and the regular-league projection. A running `clock.elapsedMs` is
  measured at that instant, so a client anchors each entry's clock to the
  page it came from, not to the first page of a cursor walk.
- **Weak ETag.** Every 200 response sets `ETag: W/"<24 hex>"`, a SHA-256 of the
  payload with two normalizations: `serverNowMs` is dropped, and each running
  clock (`isPaused: false`) is replaced by
  `{ periodNumber, isPaused, effectiveAnchorMs: serverNowMs - elapsedMs }`.
  A clock that keeps ticking therefore keeps the same tag; a score, event,
  status, pause/resume or clock correction changes it. Paused clocks and all
  other fields are hashed as-is.
- **304.** A request whose `If-None-Match` lists a matching tag (weak
  comparison, `*` matches) gets `304 Not Modified` with no body. The browser
  then reuses its stored body, whose `serverNowMs` and `elapsedMs` are both
  from the earlier 200. Clients must not re-anchor a clock from that reuse:
  when `serverNowMs` and the clock fields equal the previous response, keep the
  previous anchor (`anchorClock` in `apps/v1_web/src/components/scoreboard/scoreboard-clock.ts`).
- **Cache headers.** `Cache-Control: private, no-cache` and
  `Vary: Cookie, Authorization` (merged into any existing `Vary`). The
  response is per viewer because optional authentication changes what is
  visible, so shared caches must not store it, and the browser must
  revalidate on every request.

The scoreboard (`apps/v1_web/src/components/scoreboard/**`) is the only
consumer that polls faster than the 10-second floor above: 2 seconds while an
entry is `live` (`SCOREBOARD_TIMING.liveMatchPollMs`), relying on 304 to keep
the steady-state cost to a header exchange. It also offsets each page's
`fetchedAtMs` by half the request round trip (capped at
`SCOREBOARD_TIMING.maxRttCompensationMs`).

### 승부차기(penalties) 표면화 -- 공개 일정/경기 상세 (2026-08)

`score` 는 `{ home, away, penalties: { home, away } | null }` 이다. `penalties` 는
결선(knockout)이 정규시간 동점으로 끝나 승부차기까지 간 경기에만 채워지고, 그 외에는
**키를 유지한 채 `null`** 이다(키 자체가 사라지는 경우는 없어, 소비처가 "키 없음"과
"값 null" 두 경우를 갈라 다룰 필요가 없다). 라이브 집계 스코어(`tallyLiveScore`)에는
승부차기 킥이 `V1GameEvent` 로 기록되지 않으므로 `scoreStatus: 'live'` 인 응답의
`penalties` 는 항상 `null` 이다.

`v1_game_result_revisions.score` 는 느슨한 JSON 이고 **승부차기 필드 이름이 저장
형태마다 다르다** -- 라이브 종료 경로가 쓰는 평평한 형태는 `penalties`(복수),
레거시 데이터의 중첩 형태는
`penalty`(단수). `parseScore` 는 정규 스코어와 마찬가지로 **양쪽을 모두 읽어**
위의 한 가지 모양으로 정규화한다(`tournaments/tournament-fixture-official-result.ts`
의 `parseTournamentFixtureOfficialScore` 와 같은 기준). 한쪽만 읽으면 그 형태로
저장된 경기에서만 승부차기가 조용히 사라진다 -- 이 저장소에서 반복된 함정이라
두 형태 모두 스펙으로 못박혀 있다.

프런트는 정규시간 스코어를 절대 승부차기 숫자로 덮지 않는다. 스코어라인
(`1 : 1`) 아래에 보조 텍스트("승부차기 4-3")로만 붙이고
(`components/public-game-records/penalty-scoreline.tsx`), 승부차기가 없는 경기에는
아무것도 렌더하지 않는다.

### Event time correction marker (MD-QA #187, 2026-11)

- `GET /tournaments/:id/matches/:fixtureId` and the league twin `events[]` carry
  `timeCorrection: { originalClockMs: number; correctedAt: string | null } | null`.
  `clockMs` is already the corrected clock; `originalClockMs` is the very first
  recorded clock (the earliest `TIME_CORRECTION.payload.previousClockMs`) and
  `correctedAt` is the last correction's `receivedAt`. `null` when the event was
  never corrected or the corrections ended back at the original clock. `TIME_CORRECTION`
  rows themselves are never emitted as timeline rows. Official-revision goal rows resolve
  the marker through the copied event id. The web renders a "정정" badge next to the minute
  and one "기록 시각 정정 · 옐로카드 한달 11′ → 9′" line in the 결과 변경 이력 section from these
  rows (names already pass the consent/hiding gates; `status_only` emits no events at all).

### Scorer timeline/summary addition -- spectator-facing goal identity (2026-08)

Two additions so a spectator (not just the participating teams) can see who
scored, both server-resolved so the frontend never has to reconstruct
identity/side itself:

- `GET /tournaments/:id/matches/:fixtureId` `events[]` now also carries
  `side: 'home' | 'away'` (resolved from `V1GameSide.sideKey`, not left as
  the opaque `sideId`) and `participantName`/`jerseyNumber` (same source and
  same consent gate as a lineup slot's `displayNameSnapshot`/`jerseyNumber`).
  Both are **deliberately independent of the lineup-publish gate**
  (`lineup`/`isLineupPublished`, D-02): that gate exists to stop a pre-match
  squad list leaking before kickoff, but a goal/card event can only ever
  exist once the match has started, so showing who scored is never a
  pre-match leak -- a consumer must not fall back to cross-referencing
  `lineup` by `participantId` to resolve a name or side, since that silently
  breaks in the one case (`lineup === null`) this decoupling exists to cover.
  CARD events additionally carry `cardColor: 'YELLOW' | 'RED' | null`, parsed
  from the immutable event `payload.card`. `null` is reserved for non-card
  events or malformed historical payloads; consumers must not present it as
  a yellow card.
  GOAL and OWN_GOAL may be intentionally recorded without `participantId`;
  these writes carry `payload.anonymous: true` so they are not treated as a
  missing-scorer integrity warning. Public event rows render a null goal
  participant as `익명` and a null own-goal participant as `OG`.
- `GET /tournaments/:id/schedule` `items[]`/`unscheduled[]` gained
  `scorers: { side, participantName, jerseyNumber, period, clockMs, ownGoal?: true }[]` -- a
  goal-only summary for the schedule card, same identity/consent rule as
  above. `period` is the stored game period (`1` first half, `2` second half,
  `null` only for malformed/historical data) and lets consumers group halves
  before sorting by `clockMs`. Unlike the Lane 1 live-score/clock fields, this is **not** gated by
  the `PUBLIC_LIVE` flag: `official_only` fixtures (the common case once a
  tournament has finished) must show their scorers regardless of that flag,
  since only the `LIVE` policy is ever demoted by it
  (`effectivePublicVisibilityMode`). Batched per page the same way
  `loadLiveScores` batches the live tally (`PublicTournamentRecordsService.loadScorers`)
  -- one extra `V1GameEvent` query for every fixture on the page that has a
  game, never one query per fixture. `status_only` fixtures always get `[]`
  (that mode hides events/scores entirely).

- `GET /tournaments/:id/schedule` `items[]`/`unscheduled[]` gained
  `homeSlotLabel`/`awaySlotLabel: string | null` -- the bracket slot label
  (for example "A조 1위") of a side that has no team yet. Non-null only when that
  side has no team **and** is linked to a slot; always null for league fixtures.
  `GET /tournaments/:id/matches/:fixtureId` does not carry it. Details: `tournaments.md`.

- `GET /tournaments/:id/schedule` `items[]`/`unscheduled[]` and
  `GET /tournaments/:id/matches/:fixtureId` both carry
  `outcome: { reason: 'FORFEIT' | 'ABANDONED', note: string | null } | null` --
  the abnormal-end marker. In each view it is non-null only when **that view's
  own score gate** (`showOfficialResult`) is open *and* the official revision's
  `outcomeReason` is not `NORMAL`. Tying it to the score gate rather than a
  bespoke condition is deliberate: a view that shows `0:0` while hiding the fact
  that the `0:0` is a forfeit is exactly the screen this field exists to remove,
  so the score and the reason are published together or not at all. A
  normally-ended game is `null`, so the pre-existing contract is unchanged for
  the common case.

  **Known gate difference (predates this field).** `getMatch`'s
  `showOfficialResult` also requires `officialAt !== null`; the schedule's does
  not. So an OFFICIAL revision with a null `officialAt` (schema-nullable --
  legacy/backfill rows) shows its score *and* its outcome on the schedule while
  the match view shows neither. That asymmetry already applied to the score
  before `outcome` existed; narrowing it would change score visibility and is a
  separate change. `public-tournament-records.schedule-scorers.spec.ts` pins the
  current behaviour so a future edit has to be deliberate.
  `note` is the operator's mandatory reason (the server rejects a forfeit
  without one, 422 `GAME_OUTCOME_NOTE_REQUIRED`), but it stays nullable in the
  schema for games ended before that rule existed. The schedule card renders
  only the reason label; the full note is read on the match view, because a
  schedule row is a one-line summary and the note has no length bound.

  **League fixtures** (`/league-matches/:leagueId/fixtures/:id/record` and the league
  `schedule`) never publish the operator's free-text reason: `note` is always `null`, and a
  forfeit is recognised by `resolveIsForfeit` (the `FORFEIT` column or the legacy
  `[LEAGUE_FORFEIT]` reason marker). Both views build `outcome` through the same
  `presentPublicOutcome`, so the same fixture reports the same value in each.

- `GET /tournaments/:id/matches/:fixtureId` carries `profileHref: string | null` on every
  place a participant is named -- `lineup.home[]`/`lineup.away[]`, `events[]`, and `mvp`.
  It is the **public profile path** (`/users/:userId`) when the viewer may open it, and
  `null` otherwise. Deliberately **not** a raw `userId`: shipping the account id would let a
  caller re-identify the same person across fixtures whose names are withheld, and a link
  does not need that surface. The server decides once
  (`resolveParticipantProfileHref`) so the three consuming views never re-derive the
  policy and drift apart.

  It is non-null only when **all** of these hold:
  1. the participant has a linked account -- a lineup can be built from names alone, and a
     guest has no profile to open;
  2. user-level record consent is `GRANTED` with no per-participant `REVOKED` override --
     `/users/:id` gates on the same condition, so linking without it lands on an empty page;
  3. the name itself is visible in that payload. A slot rendered as `비공개 선수` never
     carries a link.

  Note that (2) is checked **directly**, not through
  `resolveParticipantNameEligible`'s rollback switch: that switch controls whether *names*
  are shown, while a profile exposes the person's whole activity history. With the switch
  off, an unconsented participant's name may appear but their profile still will not open.

- `GET /teams/:teamId/records` carries the same `profileHref` on `items[].events[]`, with the
  identical rule and the same server-side resolver. Its `consentMap` is loaded
  unconditionally for the same reason as the match view; unlike the schedule, this endpoint
  is not polled (`usePublicTeamRecords` sets no `refetchInterval`), so the extra lookup is
  paid once per view.

- `GET /tournaments/:id/player-records` (retro STATS-1) is the tournament-domain
  replica of the league's `playerRecords()` (`league-match-public.service.ts`):
  per-user goal/assist totals aggregated from `V1GameResultParticipant` rows of
  each game's **current official revision**, consent-gated with the same
  `isParticipantPubliclyEligible` rule, rows with zero of the ranked stat
  dropped, sorted descending, top 30 per list. Before the bracket is published
  it returns empty lists (same axis as this lane's other unpublished-bracket
  hiding). Every returned row is by construction a linked+consented user, so
  each carries a non-null `profileHref` (same server-decides convention as
  above). A forfeit/abandoned game contributes nothing on its own: an
  operator-entered score has no participant stat rows.
  The **admin variant** `GET /admin/tournaments/:id/player-records`
  (`AdminTournamentPlayerRecordsController`, active-admin only) shares the
  fixture/revision walk minus the visibility filter (hiding is a spectator
  policy, not an operator one) and is deliberately **not** consent-gated -- it exists
  to recommend award candidates (retro STATS-3), and a gated ranking would
  silently drop an unconsented top scorer and recommend the wrong person.
  Unlinked participants aggregate by normalised name snapshot within the
  tournament; each row is `{ userId: string | null, name: string, teamName:
  string | null, goals: number, assists: number }`.
  Each list is capped at 10 rows, extended with every player tied with the
  10th row, so a tie group is never split (the award chips show rank 1-3 including ties).
- **The schedule (`GET /tournaments/:id/schedule`) deliberately does not carry
  `profileHref`.** Its `consentMap` stays behind the name-gating flag because that endpoint
  *is* polled while any fixture is live (`LIVE_POLL_INTERVAL_MS`). Loading consent
  unconditionally there would add up to **three batched queries per poll** — links, user
  consents, snapshots (`loadParticipantConsentEligibility`). They are batched across the
  whole page, *not* per fixture, so the cost grows with `IN`-list size rather than with the
  number of fixtures. That is a real but modest cost, weighed against a scorer line that is
  a one-line summary: a reader who wants the player opens the match, where the link exists.
  The stronger reason is structural: the whole schedule card is already one `<Link>` to the
  match view (`schedule-content.tsx`), and scorer names render inside it -- a profile link
  there would nest an anchor inside an anchor, which is invalid HTML and would require
  redesigning the card's tap target. Keeping the card link-free was confirmed as the
  product decision on 2026-08-24. Revisit only if the card layout is restructured or the
  schedule needs consent for another reason (the marginal query cost would then be zero).

### Known scope trims (documented, not silently dropped)

- The schedule list only cursor-paginates fixtures that already have a
  `scheduledAt`; fixtures still `TBD` (bracket slot exists, no kickoff time
  assigned yet) are returned separately and unpaginated under `unscheduled`,
  to avoid a fragile nulls-last cursor comparator.
- `nextMatch` on the match view is a simple "next fixture where either of
  these two teams next appears" lookup, not a bracket-aware "next round"
  projection.

### Assist on goal events and personal record rows (2026-09-30)

- `GET /tournaments/:id/matches/:fixtureId` (and the league fixture record, same builder)
  `events[].assist: { participantName, jerseyNumber, profileHref } | null`. Only `GOAL` rows can
  carry one; `CARD`, `OWN_GOAL`, and goals with no recorded assist are `null`. Inside the object,
  `null` fields mean "withheld", exactly as on the scorer -- the assister goes through the same
  `resolveParticipantNameEligible` / `resolveParticipantDisplayName` /
  `resolveParticipantProfileHref` functions (`presentEventAssist`), judged by the assister's own
  consent when the gating switch is on. Nickname by default, real name only with that person's
  `tournamentRealNameVisible`.
- After the match ends, public goals come from the official revision's `goalEvents` snapshot,
  which does not store assists. The assist is recovered by joining the snapshot goal `id` to the
  `V1GameEvent` with the same id (the snapshot copies event ids at `end`). Snapshots without a
  matching event -- league results entered by an operator as per-player totals, and team-match
  shared records -- have no per-goal assist link, so their goals are `assist: null`. An assist
  amended after `end` is visible here before its `ASSIST_SYNC` revision is approved.
- `GET /users/:id/records` `items[].assists: number` -- the row's own assist count, same source
  as `goals`; `summary.assists` (and `byType.*.assists`) already existed and is the sum of the rows.

### Personal record outcome -- shootouts (2026-08-20)

`GET /users/:id/records` decides each row's `result` with the same
`resolveTeamRecordResult` helper the team-record projection uses: regulation
goals first, and only when regulation is tied does a decisive official
penalty score turn the row into WON or LOST. Before this, a personal record
row for a final that finished 1:1 with a 3:2 shootout was reported as DRAWN
while the same match showed WON/LOST in team records. `goals` and the
scoreline stay regulation-only -- shootout kicks are never added to a
player's goal count.

### Personal record forfeit flag (2026-11-09)

`GET /users/:id/records` `items[].isForfeit: boolean` is `true` when the game's
current official result is a forfeit (`resolveIsForfeit`, the same predicate team
records use). `ABANDONED` is `false`. The row's goals, assists and cards stay the
real events recorded before the forfeit; the flag lets the client say so next to
them instead of letting them read as part of the official score.

### Official goal timeline and minute display (2026-08-19)

When an official result exists, schedules, match detail, and team records
prefer currentOfficialRevision.goalEvents. Corrected scorer, own-goal type,
order, and minute therefore replace the raw append-only goal projection only
after officialization. A null snapshot from an older revision falls back to
active GOAL and OWN_GOAL events.

Public record time uses a ceiling minute without seconds. An event captured at
2:04 is displayed as 3′. Own goals count toward the credited team score and
are labelled `OG`, but never count as the culprit's personal goal or
the tournament scorer ranking. Schedule, match-detail, and team-record event
rows place the own-goal participant under the participant's actual team, not
under the team credited with the score.

### Participant identity linkage and personal records (2026-08-20)

Personal activity records are derived from official game revisions; they are
not maintained as a second per-user statistics table. A participant is visible
to that derivation only after a current participant-to-user identity link exists.

`GamesService.createFromSourceInTransaction` now treats a source roster slot
with a persisted `userId` the same way as a later lineup save: in the game
creation transaction it appends a `ROSTER_ASSERTED` identity-link event and
upserts the matching current link. Guest slots without a `userId` remain
unlinked. This prevents source-created tournament games from becoming official
while their real lineup users still have empty `/users/:id/records` responses.

Historic repair is deliberately scoped to one tournament and is dry-run by
default:

```powershell
pnpm --filter v1_api exec ts-node --transpile-only src/games/migration/participant-identity-link-backfill.cli.ts --tournament-id <uuid>
pnpm --filter v1_api exec ts-node --transpile-only src/games/migration/participant-identity-link-backfill.cli.ts --tournament-id <uuid> --apply
```

The repair considers only participants from current official revisions with a
persisted `userId`, no current link, and no prior identity-link event history.
Rejected, revoked, or otherwise historically adjudicated links are therefore
never recreated by this command. Applied rows use the system actor
`GAME_BACKFILL`, and rerunning the command is idempotent.

### Match MVP and tournament awards (2026-08-20)

The user-record summary separates four user-facing metrics: `appearances`,
`goals`, `matchMvpCount`, and `tournamentAwardCount`. Match MVP is derived
only from the current official result revision's `mvpParticipantId`.
`mvpCount` remains as a temporary compatibility alias with the same value as
`matchMvpCount`; new clients must use the explicit field.

`tournamentAwards[]` is a separate list backed by
`V1TournamentAward.recipientUserId`. Each item contains `id`,
`tournamentId`, `tournamentTitle`, `awardType`, the tournament-defined
`awardLabel`, `bracketTrack` (`overall | upper | lower`), nullable `iconKey`, `teamName`, `note`, and `awardedAt`.
Clients display `awardLabel` verbatim because award categories vary by
tournament; they must not collapse tournament awards into match MVP.

Self-view returns linked tournament awards regardless of public-record consent,
matching the existing self-view game-record bypass. Other viewers receive the
linked award list only while the target user's record consent is `GRANTED`;
the response still omits `consentGranted` for non-owners.

## 2026-10-13 정규 리그 자동 명단 공개

리그 경기 공개 기록은 사이드별 최신 제출·잠금 명단을 우선 사용한다. 제출본이 없는 사이드는 유효한 최신 자동 초안을 표시하므로 홈만 출전을 조정해도 원정 명단이 사라지지 않는다. 무효화된 명단은 제외하며 제출본 위의 미제출 초안은 기존 제출본을 덮어쓰지 않는다. 이름 동의·명단 공개 시각·가시성 정책과 대회 명단 규칙은 유지한다.

### Own-goal display side (2026-10-22)

자책골은 점수가 올라간 팀 영역에 표시한다. 공개 일정·경기 상세의 `side`, 팀 전적의 `own/opponent`, 공식 결과 득점의 `team`은 득점 귀속 `sideId`를 따른다. 선수 이름·프로필과 `OWN_GOAL`/`ownGoal`·OG 표시는 실제 행위 선수를 유지하며 개인 득점에는 합산하지 않는다. 라이브 이벤트와 공식 revision JSON에 동일하게 적용한다.

선수가 미지정이거나 현재 참가자 목록에 없어도 득점 팀 영역을 유지한다. 이 변경은 표시 projection만 수정하며 저장된 이벤트·점수·개인 기록 집계를 변경하지 않는다. 이전의 선수 소속팀 기준 표시 계약을 대체한다.

### 경기별 제목 (2026-11-11)

대회 일정 items/unscheduled 및 경기 상세 응답은 선택 nullable `displayTitle`을 포함한다. 저장된 경기별 제목이 있으면 일정·상세에서 이를 표시하고, 없으면 기존 조/라운드/차전 자동 문구를 표시한다. 정규 리그 행에는 제목 override가 없어 기존 문구를 유지한다. 공개 여부·결과 공개 정책·필터 및 순서는 바뀌지 않는다.

## 단계·편성별 대회 개인 기록 — 2026-11-16

GET /tournaments/:id/player-records 및 GET /admin/tournaments/:id/player-records는 선택 query stageKey/poolKey(영문·숫자·밑줄·하이픈1~40자)를 받는다. 생략하면 기존 대회 누적 집계이며 둘 다 보내면 교집합이다. 실제 canonical TeamMatch→Details→Group의 stageKey/poolKey로 공식 리비전 집합을 좁힌 뒤 집계하므로 다른 단계의 동일 선수 기록을 중복 합산하지 않는다. 응답 모양은 유지한다. 공개는 대진 공개·Game visibility·공식 결과·개인 공개 자격 게이트를 유지하며, 관리자 추천은 담당 대회 권한 검증 후 기존 비게이팅 집계를 사용한다. query cache key는 대회+단계+편성이고, 운영 시상 추천 화면과 공개 단계별 개인 기록 화면에서 같은 범위를 선택한다.

## 개인 기록의 팀 필터·시즌 목록·팀이 가린 경기 — 2026-12-21

마이페이지 「팀별 내 기록」(내 팀 카드의 `내 기록 N경기 · N골 · N도움` 줄과 활동 기록 필터)을 위해 `GET /users/:id/records`를 넓혔다. 숫자는 이 API의 기존 기준 그대로다(명예의 전당 기준이 아니다).

**필터(메모리에서 겹겹이 적용).** 모집단은 `전체(보이는 행) ⊃ season ⊃ teamId ⊃ type` 순이다.
- `teamId?` — 그 팀 쪽 side 로 뛴 경기만. `summary`(합계·`byType`·MVP 수)와 `items`를 함께 좁힌다. 없는 팀 id 는 에러가 아니라 빈 결과다. `tournamentAwards`는 수상 당시의 팀 id(`v1_tournament_awards.team_id`)로 걸러서 그 팀이 개명해도 옛 수상이 남는다. 응답 항목에는 `team_id`를 싣지 않는다. 팀 id 가 비어 있는 옛 행(이 컬럼이 생기기 전에 저장된 수상 — 다시 저장하면 채워진다)만 팀의 지금 이름과 같은 `teamName` 스냅샷일 때 남긴다.
- `summary`는 `type`과 무관하다(`byType`으로 탭을 바꿔 읽는 기존 계약 그대로). `season`·`teamId`는 `summary`에 반영된다.

**가산 필드(기존 필드는 값·모양 그대로).**
- `summary.byTeam[]` — `{ teamId, teamName, currentMember, appearances, goals, assists, yellowCards, redCards, mvpCount, appearancesByType{league,tournament,friendly}, lastPlayedAt }`. **`season`까지만 반영하고 `teamId`·`type`과 무관**하다(필터의 팀 목록과 내 팀 카드가 읽는다). 계정 없는 팀(게스트 side)은 팀 단위로 묶을 수 없어 뺀다. `currentMember`는 기록 주인이 지금도 그 팀 활동 멤버인지 — 아니면 화면이 「이전 팀」으로 부른다. 팀이 「멤버 공개」를 껐으면 **기록 주인 본인에게만** 실제 값을 주고 남에게는 항상 `false`다(프로필의 팀 목록과 같은 규칙 — 현재 소속이 새지 않게).
- `availableSeasons[]`·`seasonCounts[]` — `{ season, played, byType }`, 최신 시즌 먼저. **`season`·`type`과 무관하게 항상 전체 기준**(고르는 중에 선택지가 줄지 않게)이고 `teamId`를 주면 그 팀의 경기 수로 센다. **0경기 시즌도 목록에 남는다.** 시즌은 `officialAt`의 **KST 연도**다(1월 1일 0시 KST 가 경계). `season` 필터·`summary`·`byTeam`·수상(`awardedAt`)·팀 전적의 시즌이 모두 같은 기준이다.
- `items[].hiddenFromOthersByTeam` — **본인 조회에만** 실린다. 팀이 기록 공개를 껐거나 경기 공개 정책이 막아서 남에게는 안 보이는 경기(마이페이지의 「나만 보여요」 표시). 남의 응답에는 필드 자체가 없다.

**팀이 가린 경기(2026-12-21 사용자 확정 A안) — 남에게 보이는 기준이 바뀌었다.** 본인 조회는 그대로 다 보인다. 다른 사람·비로그인 조회에서는 **팀 기록 탭과 같은 규칙**(`team-record-public-sql.ts`)으로 다음 경기를 `items`·`summary`·`byTeam`·`seasonCounts`에서 뺀다.
- 경기 공개 정책(`V1GameVisibilityPolicy.mode`)이 `LIVE`·`OFFICIAL_ONLY`가 아닌 경기(`STATUS_ONLY`·`HIDDEN`, 정책 row 없음은 fail-closed). 팀 활동 멤버에게도 적용된다.
- 그 경기의 팀이 기록 공개를 껐을 때(`recordsVisible=false`) — 단 **조회자가 그 팀의 활동 멤버면 보인다**(`GET /teams/:id/records`와 같은 예외).
- 이전에는 `teams.md`가 「기록 공개를 꺼도 개인 기록에는 그대로 나온다」고 적고 있었다. 이 변경으로 그 문장은 더 이상 사실이 아니다. 선수 카드 능력치(`player-card-stats.ts`)와 프로필 활동 수는 **이번에 바꾸지 않았다** — 같은 사람의 숫자가 화면에 따라(활동 기록 vs 프로필·카드) 다를 수 있다.
