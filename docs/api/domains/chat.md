# V1 chat contract

Source: `apps/v1_api/src/chat/{chat.controller,chat.service}.ts`, `dto/chat.dto.ts`,
`apps/v1_web/src/hooks/{use-v1-api,use-chat-safety,use-v1-realtime-socket}.ts`.
All paths below are prefixed with `/api/v1`; responses use `{ status, data, timestamp }`.
V1 session authentication and current room entitlement are required. Development header auth is local-only.

| Method | Path | Contract |
| --- | --- | --- |
| GET | `/chat/rooms` | `roomType`, `status`, `section` (`active` \| `ended`, see "Ended match rooms"), `cursor`, `limit` (1–50); `{ items, pageInfo: { nextCursor, hasNext } }`. Order is `lastMessageAt` desc with rooms that have no message last, then `createdAt` desc, then room id desc; the cursor continues strictly after the cursor room in that order. Each item carries `linkedTargetCancelled` (`true` only when the linked personal match is `cancelled`; the room stays listed). Each item also carries `lastMessageAt` (nullable) and `createdAt` — the order's first two keys, the third being `roomId`, so a client can place a room by the same keys; `lastMessageAt` is the room's own and can be newer than `lastMessage.sentAt`, the viewer's last visible message — and `muted` and `canLeave` (the same answer as `canLeave` on the room detail, from one shared function, so a list row never offers a leave the endpoint refuses). Platform team-match rooms with no real message (system lines excluded) are omitted — see below. With `section=active`, pinned rooms lead the first page (see "Ended match rooms") |
| POST | `/chat/rooms/resolve` | `{ targetType: match \| team \| team_match \| team_contact, targetId, keepLeft? }`; checks domain membership. `keepLeft: true` (sent by page-entry resolves the user did not ask for) leaves a room the caller already left as it is; without it an open brings a left room back — see "Leaving and muting" |
| GET | `/chat/rooms/:roomId` | room, linked target, current participant and context; `canLeave` / `leaveBlockedReason` say whether the caller may leave (see "Leaving and muting") |
| GET | `/chat/rooms/:roomId/messages` | `cursor`, `limit` (1–100), `direction: before \| after`; cursor page ordered by `(sentAt, messageId)` (desc for `before`, asc for `after`), so messages sharing a millisecond keep a stable cursor boundary; only messages since the participant's visibility boundary. `receiptsFrom` (with `direction=after` and `cursor`): the response adds `receipts: [{ messageId, unreadCount }]` for the viewer's own non-system messages from that message through the cursor, newest first, at most 100 — a client catching up from its newest loaded message refreshes the read counts it already shows, on any of its loaded pages: `receiptsFrom` may be any own message of the room, however far before the cursor, and a span with more than 100 own messages returns the newest 100; `[]` when either bound is not a message of the room, absent when not asked. Every page also carries `safetyVersion` (opaque string; compare for equality only): it changes whenever a block in which the viewer is the blocker or the blocked user is created or removed, so a client that missed `chat:safety-changed` while disconnected sees a different value on its next read and resets its cached pages; it is read before and after the page's messages and the page is read once more when they differ; when they differ again the request fails with 503 `CHAT_SAFETY_CHANGING` (no items; safe to retry). Each item carries `clientMessageId`: the `X-Client-Message-Id` it was sent with on the viewer's own messages (`mine: true`), `null` on everyone else's and on sends that named none |
| POST | `/chat/rooms/:roomId/messages` | exactly one of `{ content }` (nonblank, max 2,000; the first card-shaped address of this service in it may become a card — see "Pasted addresses" below), `{ imageUrl }` (sender's own image upload from `POST /uploads`, else 400 `VALIDATION_FAILED` field `imageUrl`), `{ share: { kind: team_schedule \| match \| team_match \| team, targetId } }` (object; sender must be able to view the target, else 400 field `share`) or `{ fileId }` (sender's own chat file from `POST /uploads/files`, else 400 field `fileId`); several/none → 400; active room, accepted team contact if applicable. Optional request header `X-Client-Message-Id` (1–64 of `A-Za-z0-9-`, else 400 `VALIDATION_FAILED` field `X-Client-Message-Id`) — a header, not a body field, because the global `ValidationPipe` rejects unknown body fields. Returns `{ messageId, roomId, messageType, content, imageUrl, shareCard, file, status, sentAt, senderUserId, sender: { userId, displayName, profileImageUrl }, clientMessageId }` — `sender` has the same shape as `sender` in the message list; `clientMessageId` is the header value, or `null` when the request sent none. The id is stored, unique per sender: a request whose id the sender already used in this room stores nothing and returns that stored message (201, same shape — `content`, `imageUrl`, `file` and `shareCard` are `null` when it has since been hidden or deleted; no notification or push again; `chat:message` is re-emitted to the sender only), also when the room no longer accepts messages; concurrent requests with one id store one row and both get it. An id the sender already used in another room → 409 `CHAT_CLIENT_MESSAGE_ID_CONFLICT` |
| GET | `/chat/rooms/:roomId/messages/:messageId/file` | download a file message — same visibility rules as the message list (entered active participant, message at/after the visibility boundary, not blocked, `status = sent`); 403 non-participant, 404 otherwise. Raw file body (not the JSON envelope), `Content-Disposition: attachment; filename*=UTF-8''…`, `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store` |
| PATCH | `/chat/rooms/:roomId/me` | optional `pinned`, `lastReadMessageId`, `mutedUntil` (ISO time; muted while it is in the future, `null` unmutes; the web's "turn off notifications" sends `9999-12-31T23:59:59.999Z`) |
| POST | `/chat/rooms/:roomId/leave` | optional `reason`, max 500. `409 TEAM_CHAT_LEAVE_NOT_ALLOWED` for a team room, `409 TEAM_CONTACT_ACTIVE` for a team-contact room whose contact has not ended, `409 ALREADY_PROCESSED` when already left, `403 PLATFORM_OPERATOR_REQUIRED` for the creating operator — see "Leaving and muting" |
| POST | `/chat/rooms/:roomId/messages/:messageId/report` | `{ reason, detail? }`; returns `{ inquiryId }` |
| POST | `/chat/rooms/:roomId/messages/:messageId/block` | empty body; returns `{ blocked: true }` |
| GET | `/chat/blocked-users` | own blocks only; `{ items: [{ userId, displayName }] }` |
| DELETE | `/chat/blocked-users/:userId` | removes caller's block only; idempotent `{ blocked: false }` |

## Linked rooms and resolve

`resolve` targets are `match`, `team`, `team_match`, or `team_contact`, checked against domain
membership. A `team_contact` room is created when a team contact is sent — both teams' owner/manager
become participants and the request text is the first message; list/detail items carry a
`teamContact` block (`contactId`, display `status`, `expiresAt`, `declineReason`, `mySide`,
`fromTeam`, `toTeam`), and sending a message returns `409 TEAM_CONTACT_NOT_ACCEPTED` until the
contact is accepted. Concurrent first resolves of one room all succeed with the same `roomId`;
`created` is `true` only for the call that inserted it. Match, team match, and team detail entry resolves the linked room for eligible
users so chat participation is repaired automatically. Team chat is created automatically when a
team is created, and owner/member participants are activated from confirmed team membership — join
approval or invitation acceptance immediately starts the member's team-chat visibility and creates
the joined system notice in the same transaction. For personal matches, both the host and an
approved participant can resolve and enter the linked room; completing the match moves participant
rows from `active` to `completed` but preserves that room entitlement, while withdrawing before
kickoff moves them to `cancelled` and drops current match-chat entitlement. The room menu lets a member mute the room or leave it (see "Leaving and muting").

For a personal match host, `POST /chat/rooms/resolve` requires at least one active or completed
ordinary participant. A host with no confirmed participant receives `409
MATCH_CHAT_PARTICIPANTS_REQUIRED`; no empty room is created. Once an ordinary participant is
confirmed, the host retains room/list/notification entitlement even when `hostParticipates=false`
and therefore has no host participant row.
The owner keeps read/list/recipient entitlement for an existing room after the last guest leaves;
the composer becomes `PARTICIPANTS_NOT_CONFIRMED`. Ownership does not bypass the resolve-time
creation gate. A guest cancelled together with a cancelled match keeps history from the original
approval time, including lazy repair of a null `visibleFromAt`; withdrawn/removed guests remain excluded.

Personal-match rooms follow one read rule: a room that `GET /chat/rooms` lists always opens through
`GET /chat/rooms/:roomId` and `.../messages` (the list and the read paths share
`matchChatReadableWhere`). Sending is gated separately. Room detail carries
`composer: { canSend, blockedReason }` where `blockedReason` is `MATCH_CANCELLED` (the match is
cancelled, for the host and any participant still holding a row) or `PARTICIPANTS_NOT_CONFIRMED`
(host with no confirmed participant yet); otherwise `canSend=true, blockedReason=null`. Other room
types always return `canSend=true`. `POST /chat/rooms/:roomId/messages` on a blocked room returns
`409 MATCH_CHAT_CLOSED` (cancelled) or `409 MATCH_CHAT_PARTICIPANTS_REQUIRED` (no confirmed
participant). Withdrawn, removed and unrelated users are neither listed nor openable (`403`).

## Room entry and read state

- `GET /chat/rooms` reads one page with a single query that applies the current entitlement, active
  chat participant, requested room status and platform-room eligibility together with the order and
  the cursor (`limit + 1` rows). `hasNext` requires an entitled lookahead row, and `nextCursor` names
  the last returned room. A cursor that is no longer in the viewer's list (left, revoked, archived or
  unknown) ends the list (`items: []`, `hasNext=false`, `nextCursor=null`) rather than restarting it.
- Previews and `unreadCount` are computed for the whole page at once (one query for the previews, one
  for read markers, one grouped count). The preview is the newest `sent` message (a hidden one is
  skipped) since the viewer's visibility boundary whose sender is not in a block pair with the viewer (either direction).
  `unreadCount` counts sent, non-system messages from others in that window after the viewer's read
  marker, with the same block rule. A room the viewer has not entered yet has no preview and
  `unreadCount: 0`.
- The list does not write. A still-active room of a declined, withdrawn, expired or overdue
  requested contact is listed and reported as `archived`.

### Ended match rooms

`section` splits the active list in two so a long list of finished matches does not crowd out live rooms. Without
`section` the list is unchanged and holds every room (the home screen reads it that way, so its unread total still
counts ended rooms). `section` with `status=archived` is a `400 VALIDATION_FAILED`.

- A room is **ended** for a viewer when its personal match is `completed` or `cancelled`, or its team match is
  `completed` (a cancelled team match's room is not listed at all), no message is newer than three days (a room that
  never had one counts from its creation), and the viewer has not pinned it. A team match left at `matched` without a
  result, and an archived match, are not ended. A new
  message therefore moves the room back to `active` at once, and a pin keeps a room where the viewer put it.
  `section=active` is the exact complement of `section=ended`: every listed room is in exactly one of them. Team rooms
  and team-contact rooms are never ended (contacts have their own `status=archived` list).
- The first `section=active` page (no `cursor`) also carries the viewer's 50 most recent pinned rooms on top of its
  `limit` rooms, all in the usual order, so a quiet pinned room never falls off it. `nextCursor` / `hasNext` follow the
  `limit` rooms, and later pages leave those 50 out; any further pin is paged like an unpinned room.
- `section=ended` returns only ended rooms in the usual order with its own cursor. `section=active` returns the rest and
  adds `endedCount` (how many rooms `section=ended` holds, for the same `roomType`) so a client can size a collapsed
  group without loading it. `endedCount` is a `COUNT` over the same predicate and the existing `(user_id, status)` and
  `last_message_at` indexes; no schema change.
- The cursor room is found among the rooms the viewer can see, whatever its section. One that moved to the other
  section meanwhile (a new message) continues from where it now sits, so that page may repeat a room already delivered
  — clients drop repeats by `roomId`. One the viewer left or can no longer see ends the list (`items: []`).
- Previews, `unreadCount` and `canLeave` are the same on both sections. Messages in ended rooms still count toward
  unread totals read from the unsectioned list.

### Platform team-match rooms

- Platform recruitment creation atomically creates a `team_match` chat room and adds the creating
  operator (`createdByUserId`). Each HOME/AWAY approval atomically adds that team's active
  owner/manager accounts. Ordinary members and unapproved applicants have no access.
- The creating operator needs an active, non-revoked `owner`/`ops` admin account and active user
  account. This is scoped to their own `platformManaged` match; other admins gain no implicit access.
  Operator entitlement is checked for list, resolve, detail, messages and delivery recipients.
- A platform room is created at recruitment time but stays out of `GET /chat/rooms` until it holds at
  least one sent, non-system message. `resolve` and room detail/entry still work for entitled users
  at any time. Ordinary team-match, personal-match, team and team-contact rooms are always listed.
- Platform chat is available during `recruiting`, `closed`, `matched`, and `completed`; cancelled,
  expired and deleted matches are excluded. Ordinary team matches still require both assigned teams
  and `matched`/`completed`. Failed team-match entitlement returns `403 PERMISSION_DENIED`.
- The creating operator cannot leave (`403 PLATFORM_OPERATOR_REQUIRED`). Membership alone never
  preserves admin access after suspension, revocation, or a change to the support role.
- New automatic participants see history from room creation. Existing participant visibility,
  read cursors, preferences and team exits are preserved. The data-only migration
  `20261002110000_v1_platform_team_match_chat_backfill` adds missing rooms/participants and repairs
  a left creator only if they still have active operator authorization. Existing archived rooms
  remain archived; no existing messages are overwritten.
- No Prisma model/schema changes. `prisma migrate deploy` applies the backfill on deployment,
  including production after the user's dev-to-main promotion. Migration SQL is rerunnable.

- `v1_chat_room_participants.visible_from_at` is the participant visibility boundary; `GET
  /chat/rooms/:roomId/messages` returns only messages at or after it, and `PATCH
  /chat/rooms/:roomId/me` rejects `lastReadMessageId` values outside that visible window.
- Newly created or reactivated team-chat participants set `visible_from_at` at confirmed membership
  activation. Team-match rooms (MD-QA #111): resolving the room, sending a message, or opening it by direct
  address as an entitled owner/manager registers **every** active owner/manager of both teams (plus the active
  platform operator) with `visible_from_at = room.created_at`, so the other team gets unread counts and
  notifications from the first message without opening the room first. Existing rows are never touched (a member
  who left stays out); non-entitled callers still get `403 PERMISSION_DENIED`. A pre-registered member's first
  room detail/message read still creates the joined system message (once, serialized by a participant row lock);
  platform-managed rooms keep creating none. The room opener is registered the same way, and an active
  manager row stored without a boundary is set to `room.created_at` on the next of those three accesses.
- Personal match: approving an application (`POST /match-applications/:id/approve`) creates or finds the
  match room in the same transaction, registers the approved participant with `visible_from_at` = the
  approval time (`v1_match_participants.approved_at`) plus the joined system message — every approval resets it
  (and `last_read_message_id`), so a participant re-approved after cancelling never sees the cancelled period —
  and registers the host
  with `visible_from_at = room.created_at` (a host who left the room is not re-added). So the room shows in
  both users' chat list with unread counts and notifications from approval, and opening it late still shows
  messages sent since approval. Participants approved before this rule (no row, `null`, or an entry-time
  boundary) are pulled back to their approval time — host: `room.created_at` — on the next room access
  (no backfill, the same pattern as `team_match`). Messages before the approval stay hidden.
- Personal-match joined lines ("○○님이 들어왔어요") mark the **approval moment**, not the first room entry. A room
  first created by an approval gets `created_at` = that approval time so the host sees the first line too. A
  participant approved before this rule who enters with no boundary gets the line at `approved_at` (or
  `room.created_at` if the room is newer); such a past-dated line is not pushed over realtime and only moves
  `last_message_at` forward. Someone who already has a joined line (re-entry after leaving) gets it at entry
  time. The host has no joined line.
- A `team_match` room is visible to every participant from the room's creation (`visible_from_at =
  room.created_at`, the same invariant as `team_contact`), so messages the other team's leader sent
  before this participant entered are listed and counted as unread. The joined system message is still
  created at entry time. A participant whose boundary was set to an entry time earlier is pulled back to
  `room.created_at` on the next room access (no backfill). Team rooms keep the entry-time boundary.
- Team-membership activation creates one system message (`messageType = "system"`,
  `systemEventType = "joined"`); existing active-member repair does not duplicate it. Leaving or being
  removed from a team writes `systemEventType = "left"` (`○○님이 나갔어요` for both — the room does not
  reveal who removed the member).
- Team-contact responses write one system line as the responder (`컨택을 수락했어요` / `컨택을 거절했어요` /
  `컨택을 철회했어요`, `systemEventType = null`; a decline reason stays on the contact, not in the line).
  Expiry and blocking write no line.
- Every system line goes through `ChatService` only: `recordSystemLine` persists it inside the membership or
  contact-response transaction, and after commit `deliverSystemLine` emits `chat:message` to the same
  recipients a text message from that user would reach — the actor is excluded, and a declined/withdrawn
  contact room still receives the line although it is archived (payload = text payload + `messageType`,
  `systemEventType`). No notification row or push is created, and a socket failure is logged, not surfaced.
- Message rows include `messageType` (`text | system | image | share | file`), `systemEventType`, `imageUrl` (image messages only), `shareCard`, `file`, and `unreadCount`.
  `unreadCount` is computed per non-system message from active participants who are still entitled to receive the
  room's messages (the same rule that picks recipients), whose visibility boundary includes that message and whose
  `lastReadMessageId` is older or empty; system messages always return `0`. `receipts` follow the same rule.
- Image messages (Task 181): `messageType = "image"`, `body`/`content = "사진"` (so previews, report snapshots and
  body-only readers stay readable), `imageUrl` = the referenced `V1UploadAsset.url`. `imageUrl` is `null` when the
  message is hidden/deleted (same rule as `content`) or the upload was deleted (FK `ON DELETE SET NULL`).
  Notification/push body is "사진을 보냈어요". Room-list `unreadCount` counts every non-system message.
- Share messages (Task 181 ②): `messageType = "share"`, `content = "[일정] 제목" | "[매치] 제목" | "[팀매치] 제목" | "[팀] 제목"`, `shareCard`
  = `ChatShareCardView` (below), whose title/place/sub are snapshotted at send time and whose state is overlaid on read. Visibility is checked against the
  **sender** with the same rules as the target's own detail page: a team schedule needs an active, non-deleted team and
  either `visibility = PUBLIC` or an active membership; a match must not be deleted. A team-match schedule's card routes
  to the match page the opposing team can open — a friendly to `/team-matches/:id`, a regular-league fixture to
  `/league-matches/:leagueId/fixtures/:id`, a tournament match to `/tournaments/:tournamentId/matches/:id` — otherwise
  `/teams/:teamId/schedules/:id`; matches route to `/matches/:id`. Cards stored earlier with `/team-matches/:id` for a
  league/tournament match are returned with the competition route on read (the stored snapshot is unchanged). The
  target page enforces the recipient's own access. `shareCard` is `null` when hidden/deleted or when
  the stored JSON is malformed (`route` must be a same-origin path). Notification/push body "일정을 공유했어요" (a team schedule's title is never
  stored in the inbox — its audience can narrow later) / "매치를 공유했어요 · 제목". A message report's inquiry body carries the card
  as the reporter saw it in that room (`내용: [일정] 팀 일정` when redacted) plus a `카드: <kind> <targetId>` evidence line.
  **Audience of a team-schedule card** (the readers of a card must be a subset of who may see the schedule). Schedule
  `visibility` values: `PUBLIC` — any room; `TEAM` / `MEMBERS` (team members) — only the chat room of that same team
  (`room.teamId = schedule.teamId`), any other room (match, team match, contact, another team) gets 400
  `VALIDATION_FAILED` field `share` ("이 일정은 팀 채팅방에서만 공유할 수 있어요."), checked after the sender's own view check so
  a non-member never learns the schedule exists; `PRIVATE` (owner/manager only) — never shareable, not even into the
  team's own room (it has ordinary members), rejected with the same 400 as an unreadable schedule ("공유할 일정을 찾을 수
  없어요."). Match shares go to any room. The same rule applies when reading stored cards (`GET .../messages`, and the
  room-list `lastMessage.contentPreview`): a card whose schedule is not `PUBLIC` is returned with `title = "팀 일정"`,
  `startAt = null`, `place = null` and `content = "[일정] 팀 일정"` unless the room is that schedule's team room — and for
  `PRIVATE` unless the viewer is also an active owner/manager of that team; a schedule that no longer exists, or that the
  schedule detail page itself would 404 (its team is not `active` or is soft-deleted; it is linked to a cancelled/archived/
  deleted team match or a deleted/on-hold league or tournament match), is treated the same — even when it is `PUBLIC`. Sending
  such a schedule is rejected with the same 400 as an unreadable one. `kind`/`targetId`/`route` stay so a team member can
  still open it (the schedule page checks access). The schedule audience is read with one schedule `findMany` per page plus
  one batched team lookup (and one batched team-match lookup only when a schedule is linked to a team match, one team-role
  lookup only when the page holds a `PRIVATE` card). Phone-number shapes in a card's `title`/`place` are masked (`***-****-****`, same pattern as the web's
  `maskContactNumbers`) both in the stored snapshot and on read.
- Share cards v2 (Task 20261220, `src/chat/share-cards/`). **Stored** `V1ChatMessage.shareCard` (JSONB, no migration) is a
  snapshot `{ v: 2, kind, targetId, route, title, startAt, place, sub, sportCode, imageUrl, avatar, source: 'pick' | 'link', extra? }` (`extra` = `{ overall, appearances, tier }` for a `player_card` only);
  rows without `v` (written before v2) are read as v2 with defaults, an unknown `v` or a malformed row is `shareCard: null`.
  **Response** `ChatShareCardView` = `{ kind, targetId, title, startAt, place, sub, route, source, sport: { code } | null,
  image: { url, shape: 'wide' | 'avatar' } | null, live, viewer, rsvp }` — the first seven keys keep the old names and meanings.
  - Kinds: `team_schedule`, `match`, `team_match` (a friendly only — a league/tournament fixture is not a `team_match` card),
    `team` — these four can be picked with `share` — and `tournament`, `fixture`, `team_invite`, `player_card`, which exist only
    from a pasted address (`share.kind` with one of them is 400). The send check uses the target page's own predicate: `teamMatchPublicWhere` (the public team-match detail
    filter) plus `leagueId`/`tournamentId` null, `publicTeamWhere({ includeDissolved: true })` for a team (active or dissolved
    can be shared, suspended/deleted cannot), a match that is not deleted/cancelled/archived. Failures are the same 400 field
    `share` that does not reveal the target ("공유할 팀 매치를 찾을 수 없어요." / "공유할 팀을 찾을 수 없어요." / "공유할 매치를 찾을 수 없어요.").
    Notification/push body: "일정을 공유했어요" (no title) | "매치를|팀매치를|팀을 공유했어요 · 제목".
  - `live` (read-time overlay, one batched query set per kind per page — never per message): `{ state, collapsed, capacity:
    { filled, total: number | null } | null, deadlineAt, score: { home, away } | null, recruitment, guest, extra: { overall, appearances,
    tier, expiresAt } | null }`. `state` ∈ `open |
    closing_soon | closed | matched | live | ended | scheduled | cancelled | expired | revoked | dissolved | unavailable`;
    `collapsed` is true for `closed · expired · cancelled · revoked · unavailable` (the web draws those as one line).
    `closing_soon` = at most 2 slots left or the deadline within 24 h. Match: from the list-group rule (`matchApiStatus`),
    a full recruiting match is `closed`; `capacity` = confirmed participants / `maxParticipants`. Team match: `live`
    (game LIVE/PAUSED or inside its time window), `open` (recruiting, no opponent, before the deadline), `matched`
    (opponent set, before kickoff), `closed`, `ended`, `scheduled` (no kickoff time yet). Team: `open` (with `recruitment` when a
    recruitment is open and `capacity` = member count / goal, `total: null` when the team has no goal), `dissolved` (archived,
    not collapsed). Team schedule: `scheduled | ended | cancelled` (`ended` from its `endAt` on, before it is marked completed too), `deadlineAt` = RSVP deadline, `startAt` is the live
    schedule time, `guest` = the schedule's guest recruitment shown only in that team's own room or when it is `PUBLIC`.
    Tournament / league: from the status (`scheduled` draft league · `open` / `closing_soon` / `closed` when the deadline passed or
    the team limit is full · `live` in progress · `ended`), `capacity` = confirmed teams / team count (a league: `maxTeams`).
    Fixture (a tournament or league game): `scheduled | live | ended | cancelled` from the game state (an operator-cancelled fixture is
    `cancelled` whatever its game says); `score` is the **official** result only, shown the way the match page shows it (never under
    a status-only policy, never a pending or live score). Team invite: `open | closing_soon` (expires within 24 h) with
    `deadlineAt` and `extra.expiresAt` = the link expiry, `expired | revoked` once dead. Player card: `open` always, with `extra` =
    the numbers stored when the card was sent (a later read does not recompute them).
  - `unavailable` (target deleted, cancelled/archived team match, suspended/deleted team, or hidden from this room/viewer):
    one collapsed line with a generic title (`볼 수 없는 매치 | 볼 수 없는 팀 매치 | 볼 수 없는 팀 | 팀 일정 | 볼 수 없는 대회 |
    볼 수 없는 경기 | 볼 수 없는 초대 | 볼 수 없는 선수 카드`), `startAt`/`place`/
    `image`/`sport`/`viewer` null and `sub: null` — except a team-schedule card hidden only by the room/viewer audience, which keeps
    its stored `sub` (the team name, phone shapes masked) and route so team members can still open it. A schedule that is gone for
    everyone (deleted, its team archived/suspended/deleted, or its team match hidden) also drops `sub` and points at `/teams`.
    **`route` is always a non-null same-origin path string** (the web renders it straight into a link, and a bundle already open
    in a tab must not break): an unavailable match / team match / team card points at the kind's list page (`/matches`,
    `/team-matches`, `/teams`), never at the hidden target; the new kinds point at `/tournaments` (tournament, fixture), `/teams`
    (invite) and `/home` (player card). The task spec drew a dead invite as `route: null`; the shipped contract keeps the string so
    a web bundle that already renders `route` as a link does not break.
  - Safety of what a card carries: `route` must be a same-origin path (no `//`, backslash, whitespace or control character —
    browsers read `/\host` and `/<TAB>/host` as another host) and an image must be a local `/uploads/` path
    (`isSafeImageUrl(..., { localUploadsOnly: true })`); a stored row that breaks either is read as `shareCard: null`, a live
    target image that breaks it is dropped. Free text from the live target (title, place, team name, region, recruitment message)
    has phone shapes masked.
  - `viewer` (match: `host | participant | requested | approved | rejected`; team: `team_member | team_operator`; else null) is
    per-reader, so it exists only on the overlaid card.
  - `rsvp` (Task 20261220 PR4, per-reader, additive) is filled only on the overlaid card of a `team_schedule` read **in that team's own
    room** by an **active member of that team** (a `PRIVATE` schedule additionally needs owner/manager, as for the audience); it is `null`
    in every other room, for a non-member, in `lite` mode and on the room-level snapshot. Shape: `{ teamId, open, response: { status:
    'GOING' | 'MAYBE' | 'NOT_GOING' | 'WAITLISTED', version, waitlistPosition } | null }`. `open` is true while the schedule is
    `SCHEDULED` and its `rsvpDeadlineAt` has not passed (a deadline equal to now is still open) — the same two rules
    `PUT /teams/:teamId/schedules/:scheduleId/attendance/me` enforces with `SCHEDULE_NOT_ACTIVE` / `RSVP_DEADLINE_PASSED`. A client offers the answer buttons only while `live.state` is also `scheduled`. `response` is the
    viewer's own attendance row, kept when `open` is false so the card can still show it. The answer is written with the existing attendance
    endpoint, not a chat endpoint: `{ status, expectedVersion }` where `expectedVersion` is `response.version` (0 before the first answer);
    a stale version answers 409 `VERSION_CONFLICT`. Attendance emits no realtime event and the card carries no counts, so other members'
    cards change on their next messages read, not live.
  - **Audience.** A card is only shown in full to someone who could open the target: public targets (a public schedule, a
    match, a friendly team match, a team) in any room; a `TEAM`/`MEMBERS` schedule only in that team's room; `PRIVATE`
    (owner/manager) only to an owner/manager of that team in that team's room (never shareable at send time). A card that
    fails this on read is `unavailable` (schedule: title `팀 일정`). The room-list preview and reports use the same overlay in
    `lite` mode (existence/audience and live title only — no counts, viewer chips, recruitment or guest).
  - **Query ceiling.** The overlay adds at most 13 Prisma calls to a `GET .../messages` page that holds every kind
    (matches 2 · schedules 1 (rows with the viewer's attendance) · schedule teams 1 · hidden team matches 1 · team matches 1 · teams 1 · team roles 1 · the viewer's roles in
    the schedule teams 1 · tournaments 1 · fixtures 1 · invites 1 · players 1), independent of the number of messages; a page with no share cards adds none. Text-only pages keep the
    existing `messages ≤ 8` / `rooms ≤ 15` budgets.
  - **Pasted addresses (Task 20261220 PR3).** A `{ content }` message whose text holds an address of this service stores a card
    next to the text: `messageType` stays `text`, `body`/`content` stay the original text (an older web bundle just draws the text
    and ignores the card), and `shareCard.source` is `'link'` (a picked card is `messageType = "share"`, `source: 'pick'`). Only the
    **first** address with one of the card shapes below is read, and if that target cannot be opened the message stays text — a
    later address is not tried; one card per message. Nothing is fetched from the address — only its path is parsed, so there
    is no server-side request to a user-supplied host. An address is ours when it is a relative path (`/teams/…`) or its origin is
    the configured `FRONTEND_URL` origin (or the `www` / non-`www` twin of a real domain) — deliberately narrower than a fixed list of
    production and alpha hosts, so a deployment only recognises itself; other hosts, userinfo, ports,
    `http` on an `https` site, `//host`, percent-encoded paths and non-http schemes are not ours. A path is read only in these exact
    shapes (`<uuid>` is a canonical UUID, an optional leading `/v1`, a trailing `/`, `?query` and `#hash` are ignored; an address ends at the first
    character that is not printable ASCII, so a Korean particle or full-width mark glued to it — `…/matches/<uuid>에서 봐`, `…<uuid>。` — is not part of it; and the card's `route` is rebuilt from
    the parsed id, never copied from the text): `/matches/<id>` match · `/team-matches/<id>` friendly team match, or a tournament /
    league fixture when it is not a friendly · `/teams/<id>` team · `/teams/<teamId>/schedules/<id>` team schedule (`teamId` must
    be that schedule's team) · `/tournaments/<id>`, `/league-matches/<id>` and `/leagues/<id>` tournament / league (the last two are redirects in the web's `next.config.ts`; every accepted shape is cross-checked against the web's pages and redirects in `share-link.parser.spec.ts`) · `/tournaments/<competitionId>/
    matches/<id>` and `/league-matches/<leagueId>/fixtures/<id>` fixture (the competition id must be the fixture's) ·
    `/invite/<token>` team invite · `/users/<id>/card` player card. Anything else is plain text.
    The sender must be able to open the page, with the page's own predicate: a tournament / league through
    `findPublicCompetitionDetail` (public, public status); a fixture only when its tournament or league page lists it (public
    competition, bracket published for a tournament, a league that is not draft / open, a game with a non-hidden visibility policy,
    not deleted, not an unfilled slot) — a tournament that still hides its participants gets the fixture's own title, not team
    names; an invite only while the link is `active` (not expired, revoked, or of a dissolved / deleted team); a player card only
    for an active, non-deleted user who has not hidden the card. An address that is not a card (unknown path, someone else's
    host, a target the sender cannot open) is **not an error**: the message is stored and sent as plain text and the reason is only
    a debug log with the kind (no address, token or id). A database failure is not swallowed; the send fails.
    Invite tokens: the card's `targetId` is the link row id and the token appears only in the stored/active `route`
    (`/invite/<token>`, which the text already carried); a dead link's card routes to `/teams`. Notification / push text for a
    card is `[초대|대회|경기|선수 카드|팀|매치|팀매치] 제목` (a team schedule keeps "일정을 공유했어요"), and for text without a card the
    notification text and the room-list `contentPreview` are masked with `maskUrlSecrets`, so a pasted invite token never reaches
    the notification inbox, a push payload or the room list. The message bubble keeps the original text; a report's inquiry `내용:` line is masked the same way (the reporter's own detail text is left as written).
  - **Realtime and the POST response.** `chat:message` and the `POST .../messages` response carry the **room-level snapshot**
    card (`snapshotShareCardView`): `live: null`, `viewer: null`, `rsvp: null`, phone shapes masked, no per-reader data (the
    audience was validated against the room at send time). A client that appends a message whose `shareCard !== null &&
    shareCard.live === null` must refetch (or invalidate) the room's messages page to replace it with the overlaid card; a
    card with `live !== null` came from the messages page and is final.
- File messages (Task 181 ③): `messageType = "file"`, `content = "[파일] 이름"`, `file = { name, size, mimeType }` (never
  the storage path; `null` when hidden/deleted or the upload was deleted). Notification body "파일을 보냈어요 · 이름".
  Files live outside the public `/uploads` path and are readable only through the download route above. Reports append
  the file name.
- Image privacy: chat photos are served from the same **public, unguessable UUID path** (`/uploads/...`) as other
  uploads — anyone holding the URL can open it (no room-membership check on the static file). The web client always
  re-encodes chat photos before upload (`useV1UploadImages({ stripMetadata: true })`) so EXIF (GPS location, device)
  does not travel with them. Chat **files** (Task 181 ③) use a participant-only download route; photos stay on the public path for now.

## Realtime message delivery

- After `sendMessage` persists successfully, `chat:message` is emitted to the sender's authenticated `user:<id>` channel as well as the existing eligible other recipients. All tabs/devices of that account can refresh their own stored message; this event does not mark it read.
- The `chat:message` payload is the same object `POST /chat/rooms/:roomId/messages` returns, including `sender`, so a recipient renders the bubble from the event without reading the room again. A client treats an event without a valid `sender` (older server) as partial and refetches. `clientMessageId` carries the sender's `X-Client-Message-Id` in the sender's own copy only (all of the sender's sessions); every other recipient gets `null`, as in the message list. The response always carries it. The web sender shows its own text bubble before the response arrives and settles it from either the response or the echo whose `clientMessageId` names that bubble, whichever comes first — also when the response itself failed after the server had committed the message. An echo without `clientMessageId` never settles a bubble. When both the response and the echo were lost, a message-list fetch (reconnect, refetch) settles any sending or failed bubble whose id the list shows, and 「다시 보내기」 resends with the same id, so the server answers with the stored message instead of a second one.
- The sender remains excluded from notification rows, `notification:new` and push. A muted recipient still gets `chat:message` (its list and open thread stay live) but no notification row, `notification:new` or push; current entitlement, blocking and notification preference checks remain in effect. Storage/permission failures emit no sender message; a realtime delivery failure after commit is logged and does not turn the persisted send into an API failure.
- Notification rows and push intents are written in the same transaction as the message, so a send either stores all three or none (a failure there fails the send).
- Both the open room and standalone chat list subscribe to `chat:message`. The room refreshes its detail/message subtree once; the list refreshes base and filtered list queries without also refreshing that subtree. This works without sending a self notification or relying on a focus change. System-line delivery retains its existing actor-excluded recipient contract above.

## Chat notifications — one row per room, push through the outbox

- **Inbox (one unread row per room per recipient).** While a recipient's latest chat row for the room (`targetType: 'chat'`, `businessKey` `chat-room:<roomId>:<userId>:<firstMessageId>`) is unread, a new message updates that row: latest `title`/`body`, `mergedCount + 1`, `createdAt` = the message time (sorts to the top), still unread. Once the row is read (`PATCH /notifications/:id/read`, push open, read-all), the next message opens a new row. Sends in a room are serialized by the room row lock taken before the message time is set, and that time is at least 1ms after the room's last message (system lines take the same lock and rule, except lines deliberately placed at a past time), so a room's messages commit in strictly increasing `sentAt` order (never two in one millisecond); the merge also never moves a row's text or time back to an older message. Each room keeps its own row. Rows without a business key that also target the room (`team_contact_*` notifications, and chat rows written before merging) are never merged into.
- **Bell count.** `unreadCount` stays "unread notification rows", so chat now counts rooms with unread chat notifications, not messages. `notification:new` is emitted only to recipients for whom this send created a new row; a message merged into an unread row changes no count and emits `notification:updated` `{ targetType: 'chat', targetId: roomId }` so a client showing the inbox refetches it.
- **Reading the room reads its notification.** `PATCH /chat/rooms/:roomId/me` with `lastReadMessageId` marks every unread chat-target notification the caller has for the room read in the same statement as the read marker (atomic). The one exception is a merged chat-message row (business key `chat-room:…`) whose `createdAt` (its latest merged message) is after the read message — a row that already took a newer message stays unread. Every other row is read: chat rows written before merging (one per message, no business key, no message link) and the team contact's own `team_contact_*` rows, in team-contact rooms too. They all link to the room, so entering it is what tapping them does. When rows turned read it emits `notification:read` `{ targetType: 'chat', targetId: roomId, count }` to the caller, and clients subtract `count` from the bell. If that notification write fails, the PATCH fails and the marker does not move. A room that shows the caller nothing has no message id to send, so the first message page of such a room (`GET /chat/rooms/:roomId/messages` without `cursor`, empty) reads the caller's unread chat-target notifications for that room and emits the same `notification:read`. The read takes the room row lock that `sendMessage` takes and first checks again that nothing is visible, so a send that was in flight during the page read, and then committed a visible message, keeps the rows unread; a page with items, or an older page (`cursor`), reads nothing. Example: a team-contact room whose only message comes from a sender the caller blocked.
- **Push.** The send request no longer pushes. A row with no pending push gets `pushDueAt` = message time + 2s, and one outbox event per room and due time (`CHAT_PUSH`, key `chat-push:<roomId>:<dueMs>`, skip-duplicates) wakes the worker. A pending due time is kept, so a burst joins that push; if it has already passed (worker late or event lost), its event is enqueued again under the same key instead of moving the push later. If that event already failed for good (`POISONED`), the room's rows on that due move to the new message's due and its new event, so a dead job never silences the room. The worker clears every due row of the room in one statement, drops recipients who since read the row, left or muted the room, or turned chat notifications off, and in the same commit enqueues one `CHAT_PUSH_SEND` per recipient (key `chat-push-send:<notificationId>:<mergedCount>:<attempt>`); nothing is sent inside that transaction, so a crash after it loses no push. The send job re-checks the row and recipient, commits the next attempt's job 60s ahead (longer than the slowest send: every push request to a provider and the FCM token exchange time out after 10s, and a send not settled 45s after its lease was taken is aborted, however late the commit let it start (a send whose commit ended past that is not started and pulls the next attempt forward) — no provider request starts after it, even behind a slow device lookup, FCM/APNs requests in flight are cancelled, and a web push request, which cannot be cancelled, is started only with at least 1s left and its answer after the deadline is ignored and counted as not delivered (its timeout bounds only an idle socket, so a push service that keeps trickling could still deliver it a little late; accepted) — leaves the next attempt at 60s, and what had already reached a device is recorded when it settles), and sends after commit with the row's latest text and its id (`nid`, also the APNs collapse id / FCM tag, so the device keeps one notification per room while the row is unread). In the same commit the send job takes the row's send lease (`pushInFlightUntil` = now + 50s, 5s past the send's deadline counted from the same instant; released when the send settles) with one statement that also re-checks the row (unread, no pending push, not yet pushed for this count) and the recipient (active, not muted, chat notifications on), so a change committed after the job's own reads still stops the send: a newer merged count's send that finds an earlier send of the row still in flight does not send but re-checks 2s later (key `…:<attempt>:wait:<ms>`), so an older text can never land after the newer one and replace it on the device. A send that reached a device, or found no device, records the merged count it delivered on the row (`pushedMergedCount`), so the next attempt finds it done; a thrown send, one that reached no device but failed on one, or one whose subscriptions or app devices could not be looked up (`errored`, `native.errored`) pulls the next attempt forward to 5s, 30s, 2min; a crash before sending leaves it at 60s (4 attempts in all, at least once). A send job is dropped once the row is read, a newer message merged in, that content was already pushed, or the recipient muted, left or turned chat notifications off. Chat push has no quiet hours and no Kakao alimtalk fallback (those apply to admin/advertising sends only).
- Notification and push recipients are active, unmuted, currently entitled, not blocked either way, with `chatEnabled` not false. Realtime recipients are the same without the mute and `chatEnabled` conditions.

## Leaving and muting

- **Mute (per participant).** `mutedUntil` on the caller's participant row, set through `PATCH /chat/rooms/:roomId/me`. While it is in the future the caller gets no notification row, `notification:new` or push for that room (the push worker re-checks it at claim time); `chat:message` still arrives, and the list `unreadCount` keeps counting. List items and `GET /chat/rooms/:roomId` expose it as `muted` / `me.mutedUntil`.
- **Leave.** Every path that turns a participant row from `active` to `left` runs one routine (`ChatService.leaveParticipant`): the room menu, leaving a team and being removed from a team. It takes the room row lock that `sendMessage` takes, sets the row to `left` in one conditional update (clearing `pinnedAt` and `mutedUntil`), reads that member's unread chat notifications for the room and writes one status-log row; a team leave or removal then adds the `나갔어요` line and emits `notification:read` after commit. `POST /chat/rooms/:roomId/leave` is the room-menu path; a second leave that finds no `active` row (also a concurrent one) is `409 ALREADY_PROCESSED`. The room leaves that member's list and detail/messages return `403`. In the same transaction the caller's unread notification rows for the room are read and `notification:read` is emitted. Other members and the caller's other rooms are untouched. The lock makes a leave and a send in flight serialize: the send either committed its notification rows before the leave reads them, or starts after the leave and no longer sees the member as a recipient. `sendMessage` checks the sender's `active` row again once it holds the lock, so a send by the member who is leaving or being removed, which passed its eligibility check before the leave committed, is refused with `403 PERMISSION_DENIED` and stores nothing. Pin, mute and read-marker writes apply only to an `active` row, so a `PATCH /chat/rooms/:roomId/me` that lands after the leave changes nothing (`404 NOT_FOUND`) and the left row keeps no pin or mute. `recordChatNotifications` also re-checks at write time and writes only for recipients that are still `active` and have not muted the room since the recipients were chosen.
- **A left room stays left.** A new message never re-enrols a left participant, and neither do the system lines or the team-match auto-enrolment, which skip existing rows. Only these bring it back: an explicit open (`resolve` without `keepLeft`, from the match / team-match / contact buttons), a new match approval, or a new team-membership approval. Page-entry resolves (team-match and team detail pages) send `keepLeft: true`, so merely opening a page does not undo a leave. Every write that brings a row back (explicit open, match approval, team-membership approval, the platform operator's re-seating in a platform-managed team-match room) starts it with no pin or mute, also for a row an earlier version left with them. What the member sees of the history decides the read position. A match approval and a team-membership approval start a new stay that hides what was said before (`visibleFromAt` is the approval time, or empty until the first open), so the read marker is cleared and nothing is unread right after. An explicit open of a team-contact, team-match or personal-match room, and the operator's re-seating, show the shared history again, so the read marker stays: only messages that arrived while the member was away count as unread, not the whole room. A match approval does this for the row it finds even when that row is still `active`: cancelling a match participation never touches the chat row, so approving the participant again is what starts the new stay.
- **Who can leave.** `GET /chat/rooms/:roomId` carries `canLeave` and `leaveBlockedReason` (`null` when allowed); the leave endpoint refuses with the same code. Each `GET /chat/rooms` item carries `canLeave` only, computed by the same function. Personal match and team match rooms can be left, and so can a team-contact room once its contact is `declined`, `withdrawn` or expired (a `requested` contact past its expiry counts). Refused: a team room (`409 TEAM_CHAT_LEAVE_NOT_ALLOWED` — its membership follows team membership, so it is left by leaving the team), a team-contact room whose contact is `requested` or `accepted` (`409 TEAM_CONTACT_ACTIVE` — accepting or declining happens only in that room, and the contact's notifications deep-link to it), and the room of a platform team match for its creating operator (`403 PLATFORM_OPERATOR_REQUIRED`). Members of a refused room can still mute it.

## Reporting and blocking

- Report reasons: `spam`, `harassment`, `impersonation`, `inappropriate`, `other`; detail max 500.
- Both actions require current room entitlement, an active participant, an entered room, and a visible,
  sent non-system (text or image) message from another user. Image reports append the image path to the snapshot. Cross-room/invisible messages return 404; self-targets 400;
  nonparticipants 403; unauthenticated requests 401. Unknown DTO properties are rejected.
- Reports persist the server-owned message snapshot and actor/target/reason in `V1Inquiry` (`category=report`,
  `relatedType=user`). The existing operator inbox and transactional outbox receive the report; no external
  Slack request is made directly by the route. Report submission is not deduplicated; the route uses the same production 5/minute throttle as inquiry creation.
- `V1ChatUserBlock` is persistent, bilateral **within chat**, across all rooms. It filters REST history,
  last-message previews, unread totals and per-message reader counts, future message recipients, realtime content, notification creation,
  and push delivery. Other group members retain access. This does not remove shared team membership,
  erase evidence, or recall previously delivered OS notifications.
- Blocks do not prevent sending to other group members. Removing one's own block does not remove a block
  independently created by the other user. Message history may become visible again after unblocking.
- `chat:safety-changed` carries no message content. Clients cancel/reset chat caches, and refresh their
  own block list. A socket error after persistence is logged, not misreported as a failed database write.
- User final deletion removes both outgoing and incoming chat block identifiers.
- Deploy `20260919090000_chat_user_blocks` before the API. Old app shells load the updated web UI;
  no Android binary permission change is required.

## Verification

`src/chat/chat.service.rooms-entitlement.spec.ts` invokes the real service and serializer while an
in-memory Prisma dependency evaluates the list predicates and order. It covers all linked room types,
revoked operator access, chat exit/archive/platform eligibility, keyset paging, null-message and
vanished-cursor boundaries, and database error propagation.
`test/chat/chat-room-reads.integration-spec.ts` (PostgreSQL, CI) covers the batched preview and
unread reads under blocks in both directions and the visibility boundary, per-message read counts,
`(sentAt, id)` paging inside one millisecond, read-time contact archiving, and the statement budget per
request (list page ≤ 15, message page ≤ 11, read marker ≤ 5), the hidden-message preview and the entitlement rule
behind read counts. `test/chat/chat-room-list.integration-spec.ts` covers pins on the first page, concurrent first
resolves and the team-match opener's boundary.
`src/chat/chat.service.read-counts.spec.ts` and `src/chat/chat.service.resolve-race.spec.ts` cover the read-count rule and the resolve race without a database.

`src/chat/chat.service.leave-mute.spec.ts` walks leave, rejoin and mute through the real service on a stateful in-memory fake with two rooms and three members; the fake models the room lock, so it also walks a leave racing a send and two concurrent leaves. `src/chat/chat.service.team-contact.spec.ts` covers `canLeave` and the leave refusal per contact status.
`src/chat/chat.service.match-approval.spec.ts` and `src/chat/chat.service.empty-room-read.spec.ts` walk a re-approved match participant and an empty first message page on stateful fakes (the other members, the member's other room and a send in flight during the read are the controls); `src/teams/teams.service.spec.ts` covers the team leave and removal through the shared routine.
`test/chat/chat-left-state.integration-spec.ts` (PostgreSQL, CI) checks over HTTP that leaving or being removed from a team, an explicit reopen of a row left with a pin and mute, a match re-approval and an empty team-contact room (also with a send in flight holding the room lock) each change only the member and room concerned. It also checks the unread count on the room list right after a member comes back — match re-approval, explicit reopen and join approval of a team room, explicit reopen of a team-contact room — and that a send waiting on the room lock while its sender's leave commits is refused.
`test/chat/chat-room-leave-mute.integration-spec.ts` (PostgreSQL, CI) checks the same over HTTP: the left room leaves the list and is not recreated by a new message, an automatic resolve keeps it left, a team room and an active contact room cannot be left, a leave waits for a lock a send holds, concurrent leaves end in one success and one 409, a member who left after the recipients were chosen gets no notification row, and a muted member keeps a rising unread count and the live message but gets no notification row.

`test/chat/chat-safety.integration-spec.ts` uses actual HTTP, DTO guards and PostgreSQL, with isolated
fictional users. It verifies reporting, membership/self guards, bilateral history/preview/unread filtering,
notification/realtime recipient exclusion, other-member delivery and owner-only unblock.

The web dialog shows API errors and exposes report receipts, explicit block confirmation and an unblock
list. Browser evidence is under `output/playwright/visual-audit/android-play-readiness/`.
