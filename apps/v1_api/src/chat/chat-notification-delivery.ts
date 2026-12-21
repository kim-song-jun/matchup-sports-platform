import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { GameOperationClaim, GameOperationHandler } from '../jobs/v1-game-operations-worker.service';
import type { PushDeliverySummary, WebPushService } from '../notifications/web-push.service';

export const CHAT_PUSH_TYPE = 'CHAT_PUSH';
/** One recipient's push for one notification row (and merged count), per attempt. */
export const CHAT_PUSH_SEND_TYPE = 'CHAT_PUSH_SEND';
/** A room's messages within this window after the first one go out as one push carrying the latest text. */
export const CHAT_PUSH_COALESCE_MS = 2_000;
/**
 * When the next attempt runs if this one never reports back (crash). Longer than the slowest send can take with the
 * per-request push timeouts, so a slow send that still lands is recorded before the next attempt looks.
 */
export const CHAT_PUSH_SAFETY_NET_MS = 60_000;
/**
 * How long a send may run, counted from the moment its lease is taken (not from when the send starts after commit, which
 * can be seconds later), so it always ends at least LEASE - DEADLINE before its lease does. Each provider request and the
 * FCM token exchange time out at 10s; one device costs at most 4 of them (FCM: token + send, again after a 401; APNs:
 * send + provider-token retry at each of two gateways), and channels and a user's devices (up to 50 per platform) go in
 * parallel, so a send settles within 40s < 45s < 60s safety net. At the deadline the send is aborted (no provider request
 * starts after it, those in flight are cancelled, a web push answer arriving later is ignored); what had already reached
 * a device is recorded when the send settles, and the next attempt stays at the safety-net delay. A send whose commit
 * ended past the deadline is not started.
 */
export const CHAT_PUSH_SEND_DEADLINE_MS = 45_000;
/**
 * A send holds its row for this long (or until it settles), so a newer merged count's send never overtakes an older one
 * still in flight and leaves the older text on the device (both use the row id as collapse id). The send is aborted at
 * the deadline, 45s after the lease is taken: no provider request starts after it, FCM/APNs requests in flight are
 * cancelled, and a web push answer arriving after it is ignored. A web push request cannot be cancelled once started, so a
 * server that keeps trickling bytes could still deliver it a little late; accepted, as it needs a misbehaving push service
 * and only the 5s margin to run out. Shorter than the 60s safety net, so a crash's next attempt is not held up by its own
 * lease.
 */
export const CHAT_PUSH_LEASE_MS = 50_000;
/** How soon a send that found the row held looks again. */
export const CHAT_PUSH_LEASE_RECHECK_MS = 2_000;
/** The next attempt is pulled forward to these delays when a send threw or reached no device. */
export const CHAT_PUSH_RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;
/** Marks the rows this module merges into; team-contact notifications share targetType 'chat' but are never merged. */
const CHAT_MESSAGE_KEY_PREFIX = 'chat-room:';

const logger = new Logger('ChatNotificationDelivery');

export type ChatNotificationInput = {
  roomId: string;
  messageId: string;
  sentAt: Date;
  recipientUserIds: string[];
  title: string;
  body: string;
};

export function chatNotificationKey(roomId: string, recipientUserId: string, messageId: string): string {
  return `${CHAT_MESSAGE_KEY_PREFIX}${roomId}:${recipientUserId}:${messageId}`;
}

export function chatPushEventKey(roomId: string, dueAt: Date): string {
  return `chat-push:${roomId}:${dueAt.getTime()}`;
}

/**
 * Stores a message's inbox notifications inside the sender's transaction: a recipient whose latest chat row for the room
 * is still unread gets that row updated (latest text, count + 1, sorted to the top); everyone else gets a new row.
 * Callers must hold the room row lock taken before the message's sentAt (sendMessage does), so a room's sends arrive
 * here in sentAt order and two sends cannot both decide "no unread row" for the same recipient. The merge is still
 * monotonic: an older message never rewinds a row's text or time.
 *
 * Push is not sent here. A row without a pending push gets a due time, and one outbox event per room and due time
 * wakes the worker. A pending due time is kept, so a burst joins that push. If it has already passed (the worker is
 * late, or its event was lost) its event is enqueued again under the same key — a no-op while that run is queued —
 * rather than pushing the push further out; if that event was poisoned, the rows move to this send's due instead.
 *
 * Returns the rows created by this call (only those change the recipient's unread count) and the recipients whose
 * unread row took this message instead.
 */
export async function recordChatNotifications(
  tx: Prisma.TransactionClient,
  input: ChatNotificationInput,
): Promise<{ created: Map<string, string>; merged: Set<string> }> {
  const created = new Map<string, string>();
  if (input.recipientUserIds.length === 0) return { created, merged: new Set() };
  // The caller picked recipients earlier in its transaction; a member who left or muted the room since then gets no row.
  const now = new Date();
  const recipientUserIds = (await tx.v1ChatRoomParticipant.findMany({
    where: {
      chatRoomId: input.roomId,
      userId: { in: input.recipientUserIds },
      status: 'active',
      OR: [{ mutedUntil: null }, { mutedUntil: { lte: now } }],
    },
    select: { userId: true },
  })).map((participant) => participant.userId);
  if (recipientUserIds.length === 0) return { created, merged: new Set() };
  const dueAt = new Date(input.sentAt.getTime() + CHAT_PUSH_COALESCE_MS);
  const merged = await tx.$queryRaw<Array<{ recipientUserId: string; pushDueAt: Date | null }>>`
    UPDATE v1_notifications n
    SET title = CASE WHEN ${input.sentAt} >= n.created_at THEN ${input.title} ELSE n.title END,
        body = CASE WHEN ${input.sentAt} >= n.created_at THEN ${input.body} ELSE n.body END,
        merged_count = n.merged_count + 1,
        created_at = GREATEST(n.created_at, ${input.sentAt}),
        updated_at = GREATEST(n.updated_at, ${input.sentAt}),
        push_due_at = COALESCE(n.push_due_at, ${dueAt})
    FROM (
      SELECT DISTINCT ON (recipient_user_id) id
      FROM v1_notifications
      WHERE recipient_user_id = ANY(${recipientUserIds}::text[])
        AND target_type = 'chat'
        AND target_id = ${input.roomId}
        AND read_at IS NULL
        AND business_key LIKE ${`${CHAT_MESSAGE_KEY_PREFIX}%`}
      ORDER BY recipient_user_id, created_at DESC, id DESC
    ) latest
    WHERE n.id = latest.id
      AND n.read_at IS NULL
    RETURNING n.recipient_user_id AS "recipientUserId", n.push_due_at AS "pushDueAt"
  `;
  const mergedUserIds = new Set(merged.map((row) => row.recipientUserId));
  const dues = new Map<number, Date>();
  for (const { pushDueAt } of merged) {
    if (pushDueAt && (pushDueAt.getTime() === dueAt.getTime() || pushDueAt <= input.sentAt)) dues.set(pushDueAt.getTime(), pushDueAt);
  }
  const fresh = recipientUserIds.filter((userId) => !mergedUserIds.has(userId));
  if (fresh.length > 0) {
    const rows = fresh.map((recipientUserId) => ({
      id: randomUUID(),
      businessKey: chatNotificationKey(input.roomId, recipientUserId, input.messageId),
      recipientUserId,
      targetType: 'chat' as const,
      targetId: input.roomId,
      title: input.title,
      body: input.body,
      deepLink: `/chat/${input.roomId}`,
      createdAt: input.sentAt,
      pushDueAt: dueAt,
    }));
    await tx.v1Notification.createMany({ data: rows });
    for (const row of rows) created.set(row.recipientUserId, row.id);
    dues.set(dueAt.getTime(), dueAt);
  }
  await rearmPoisonedDues(tx, input.roomId, dues, input.sentAt, dueAt);
  if (dues.size > 0) {
    await tx.v1OutboxEvent.createMany({
      data: [...dues.values()].map((due) => ({
        businessKey: chatPushEventKey(input.roomId, due),
        aggregateType: 'CHAT_ROOM',
        aggregateId: input.roomId,
        type: CHAT_PUSH_TYPE,
        payload: { roomId: input.roomId },
        availableAt: due,
      })),
      skipDuplicates: true,
    });
  }
  return { created, merged: mergedUserIds };
}

/**
 * A passed due whose event already failed for good (POISONED) would never run again under its key, and COALESCE keeps
 * the due forever. Rows on such a due move to this send's due, so this send's event pushes them.
 */
async function rearmPoisonedDues(tx: Prisma.TransactionClient, roomId: string, dues: Map<number, Date>, sentAt: Date, dueAt: Date) {
  const passed = [...dues.values()].filter((due) => due <= sentAt);
  if (passed.length === 0) return;
  const poisoned = await tx.v1OutboxEvent.findMany({
    where: { businessKey: { in: passed.map((due) => chatPushEventKey(roomId, due)) }, status: 'POISONED' },
    select: { businessKey: true },
  });
  if (poisoned.length === 0) return;
  const poisonedDues = passed.filter((due) => poisoned.some((event) => event.businessKey === chatPushEventKey(roomId, due)));
  await tx.v1Notification.updateMany({
    where: { targetType: 'chat', targetId: roomId, pushDueAt: { in: poisonedDues } },
    data: { pushDueAt: dueAt },
  });
  for (const due of poisonedDues) dues.delete(due.getTime());
  dues.set(dueAt.getTime(), dueAt);
}

export type ReadMarkerRow = {
  pinnedAt: Date | null;
  mutedUntil: Date | null;
  lastReadMessageId: string | null;
  status: string;
  readNotifications: number;
};

const isoOrNull = (value: Date | null | undefined) => (value ? value.toISOString() : null);

/**
 * Moves the reader's read marker (and any pin/mute change sent with it) and reads the reader's unread chat-target rows for
 * the room in one statement — atomic without an explicit transaction. A merged row's `createdAt` is its latest merged
 * message, so a merged row that already took a message newer than the one read stays unread.
 *
 * Every other unread row aimed at the room is read with it: rows written before merging (one per message, no business key
 * and no link to their message) and the team contact's own `team_contact_*` rows. All of them link to this room, so
 * entering it is what tapping them does. `pinnedAt`/`mutedUntil` left undefined keep the stored value. Returns null if
 * the user has no active participant row, so a member who left meanwhile keeps the pin and mute that leaving cleared.
 */
export async function moveReadMarker(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  input: {
    roomId: string;
    userId: string;
    lastReadMessageId: string;
    readUpTo: Date;
    now: Date;
    pinnedAt?: Date | null;
    mutedUntil?: Date | null;
  },
): Promise<ReadMarkerRow | null> {
  const [row] = await db.$queryRaw<ReadMarkerRow[]>`
    WITH participant AS (
      UPDATE v1_chat_room_participants
      SET last_read_message_id = ${input.lastReadMessageId},
          pinned_at = CASE WHEN ${input.pinnedAt !== undefined}::boolean THEN ${isoOrNull(input.pinnedAt)}::timestamp(3) ELSE pinned_at END,
          muted_until = CASE WHEN ${input.mutedUntil !== undefined}::boolean THEN ${isoOrNull(input.mutedUntil)}::timestamp(3) ELSE muted_until END,
          updated_at = ${input.now}
      WHERE chat_room_id = ${input.roomId}
        AND user_id = ${input.userId}
        AND status = 'active'
      RETURNING pinned_at, muted_until, last_read_message_id, status
    ), read_rows AS (
      UPDATE v1_notifications
      SET read_at = ${input.now}, updated_at = ${input.now}
      WHERE recipient_user_id = ${input.userId}
        AND target_type = 'chat'
        AND target_id = ${input.roomId}
        AND read_at IS NULL
        AND (
          business_key IS NULL
          OR business_key NOT LIKE ${`${CHAT_MESSAGE_KEY_PREFIX}%`}
          OR created_at <= ${input.readUpTo}
        )
        AND EXISTS (SELECT 1 FROM participant)
      RETURNING id
    )
    SELECT pinned_at AS "pinnedAt",
           muted_until AS "mutedUntil",
           last_read_message_id AS "lastReadMessageId",
           status::text AS status,
           (SELECT count(*) FROM read_rows)::int AS "readNotifications"
    FROM participant
  `;
  return row ?? null;
}

type PushRow = { id: string; recipientUserId: string; title: string; body: string | null; deepLink: string | null; mergedCount: number };
type SendPayload = { notificationId: string; mergedCount: number; attempt: number };

export function chatPushSendKey(notificationId: string, mergedCount: number, attempt: number): string {
  return `chat-push-send:${notificationId}:${mergedCount}:${attempt}`;
}

function readRoomId(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') return null;
  const { roomId } = payload as Record<string, unknown>;
  return typeof roomId === 'string' ? roomId : null;
}

function readSendPayload(payload: unknown): SendPayload | null {
  if (payload === null || typeof payload !== 'object') return null;
  const { notificationId, mergedCount, attempt } = payload as Record<string, unknown>;
  if (typeof notificationId !== 'string' || typeof mergedCount !== 'number' || typeof attempt !== 'number') return null;
  return { notificationId, mergedCount, attempt };
}

/**
 * Nothing reached any device and something failed (or the subscriptions or devices could not be looked up) — worth another
 * try. No device at all is not a failure.
 */
export function pushNeedsRetry(summary: PushDeliverySummary): boolean {
  return summary.delivered + summary.native.delivered === 0
    && (summary.failed + summary.native.failed > 0 || summary.errored === true || summary.native.errored === true);
}

/**
 * Worker side of chat push, at least once and without network IO inside a transaction.
 *
 * `pushHandler` (one per room and due time) claims every due row of the room in one statement — clearing the due
 * time is what makes a duplicate event send nothing twice — and, in the same commit, enqueues one `CHAT_PUSH_SEND`
 * per recipient still listening. Nothing is sent there, so a crash after that commit loses nothing.
 *
 * `sendHandler` re-checks the row (read, a newer message merged in, or this content already pushed makes it stale)
 * and the recipient, takes the row's in-flight lease (held by an earlier send: it looks again shortly instead), commits
 * the next attempt's job `CHAT_PUSH_SAFETY_NET_MS` ahead, and sends after commit, releasing the lease when it settles. A send
 * that reached a device (or found none) records the pushed merged count on the row, so the next attempt finds it done;
 * a thrown send or one that reached no device pulls the next attempt forward to the retry delay; a crash leaves it at
 * the safety-net delay. Re-sends carry the same notification id, which devices use as the collapse id.
 */
export class ChatPushDeliveryService {
  constructor(
    private readonly prisma: Pick<Prisma.TransactionClient, 'v1OutboxEvent' | '$executeRaw'>,
    private readonly webPush: Pick<WebPushService, 'sendToUser'>,
    private readonly clock: () => Date = () => new Date(),
    private readonly sendDeadlineMs: number = CHAT_PUSH_SEND_DEADLINE_MS,
  ) {}

  readonly pushHandler: GameOperationHandler = async (claim, tx) => {
    const roomId = readRoomId(claim.payload);
    if (!roomId) return;
    // Room lock first, like sendMessage: both then lock the room's notification rows, so they queue instead of deadlocking.
    await tx.$queryRaw`SELECT id FROM v1_chat_rooms WHERE id = ${roomId} FOR UPDATE`;
    const due = await tx.$queryRaw<Array<PushRow & { readAt: Date | null }>>`
      UPDATE v1_notifications
      SET push_due_at = NULL
      WHERE target_type = 'chat'
        AND target_id = ${roomId}
        AND push_due_at IS NOT NULL
        AND push_due_at <= CURRENT_TIMESTAMP
      RETURNING id, recipient_user_id AS "recipientUserId", title, body, deep_link AS "deepLink",
                merged_count AS "mergedCount", read_at AS "readAt"
    `;
    const rows = await this.stillWanted(tx, roomId, due.filter((row) => row.readAt === null));
    await this.enqueueSends(tx, roomId, rows, 1, this.clock());
  };

  readonly sendHandler: GameOperationHandler = async (claim, tx) => {
    const payload = readSendPayload(claim.payload);
    if (!payload) return;
    const row = await tx.v1Notification.findUnique({
      where: { id: payload.notificationId },
      select: {
        id: true, recipientUserId: true, targetId: true, title: true, body: true, deepLink: true,
        mergedCount: true, pushedMergedCount: true, readAt: true, pushDueAt: true,
      },
    });
    // Read since, a newer message merged in (its own push carries the newer text), or already pushed: stale.
    const roomId = row?.targetId;
    if (!row || !roomId || row.readAt || row.pushDueAt || row.mergedCount !== payload.mergedCount) return;
    if (row.pushedMergedCount === row.mergedCount) return;
    const [wanted] = await this.stillWanted(tx, roomId, [row]);
    if (!wanted) return;
    const now = this.clock();
    const lease = new Date(now.getTime() + CHAT_PUSH_LEASE_MS);
    // The claim re-checks everything above in the same statement, so a read, mute, leave or preference change committed
    // since those reads cannot slip through. Raw so updated_at (the merge's ordering input) stays as the message set it.
    const taken = await tx.$executeRaw`
      UPDATE v1_notifications n SET push_in_flight_until = ${lease}
      WHERE n.id = ${row.id} AND n.merged_count = ${row.mergedCount}
        AND n.read_at IS NULL AND n.push_due_at IS NULL
        AND (n.pushed_merged_count IS NULL OR n.pushed_merged_count <> n.merged_count)
        AND (n.push_in_flight_until IS NULL OR n.push_in_flight_until <= ${now})
        AND EXISTS (
          SELECT 1 FROM v1_chat_room_participants p
          WHERE p.chat_room_id = n.target_id AND p.user_id = n.recipient_user_id AND p.status = 'active'
            AND (p.muted_until IS NULL OR p.muted_until <= ${now})
        )
        AND NOT EXISTS (
          SELECT 1 FROM v1_notification_preferences pref WHERE pref.user_id = n.recipient_user_id AND pref.chat_enabled = false
        )
    `;
    if (taken === 0) {
      // An earlier send of this row is in flight, or the row or recipient moved on since the reads above; the re-check
      // finds the latter stale and does nothing.
      await tx.v1OutboxEvent.createMany({
        data: [{
          businessKey: `${chatPushSendKey(row.id, row.mergedCount, payload.attempt)}:wait:${now.getTime()}`,
          aggregateType: 'CHAT_ROOM',
          aggregateId: roomId,
          type: CHAT_PUSH_SEND_TYPE,
          payload: { notificationId: row.id, mergedCount: row.mergedCount, attempt: payload.attempt },
          availableAt: new Date(now.getTime() + CHAT_PUSH_LEASE_RECHECK_MS),
        }],
        skipDuplicates: true,
      });
      return;
    }
    const safetyNet = payload.attempt <= CHAT_PUSH_RETRY_DELAYS_MS.length
      ? chatPushSendKey(row.id, row.mergedCount, payload.attempt + 1)
      : null;
    if (safetyNet) {
      await this.enqueueSends(tx, roomId, [wanted], payload.attempt + 1, new Date(now.getTime() + CHAT_PUSH_SAFETY_NET_MS));
    }
    // From the lease's own start: the commit and the worker's bookkeeping before send() come out of the send's time.
    const sendBy = now.getTime() + this.sendDeadlineMs;
    await this.afterCommit(claim, () => this.send(roomId, wanted, payload.attempt, safetyNet, lease, sendBy));
  };

  /** Recipients who muted the room, left it, or turned chat notifications off since the message are dropped. */
  private async stillWanted(tx: Prisma.TransactionClient, roomId: string, rows: PushRow[]): Promise<PushRow[]> {
    if (rows.length === 0) return rows;
    const userIds = [...new Set(rows.map((row) => row.recipientUserId))];
    const now = this.clock();
    const listening = await tx.v1ChatRoomParticipant.findMany({
      where: { chatRoomId: roomId, userId: { in: userIds }, status: 'active', OR: [{ mutedUntil: null }, { mutedUntil: { lte: now } }] },
      select: { userId: true },
    });
    const disabled = await tx.v1NotificationPreference.findMany({
      where: { userId: { in: userIds }, chatEnabled: false },
      select: { userId: true },
    });
    const allowed = new Set(listening.map((row) => row.userId));
    for (const { userId } of disabled) allowed.delete(userId);
    return rows.filter((row) => allowed.has(row.recipientUserId));
  }

  private async enqueueSends(tx: Prisma.TransactionClient, roomId: string, rows: PushRow[], attempt: number, availableAt: Date): Promise<void> {
    if (rows.length === 0) return;
    await tx.v1OutboxEvent.createMany({
      data: rows.map((row) => ({
        businessKey: chatPushSendKey(row.id, row.mergedCount, attempt),
        aggregateType: 'CHAT_ROOM',
        aggregateId: roomId,
        type: CHAT_PUSH_SEND_TYPE,
        payload: { notificationId: row.id, mergedCount: row.mergedCount, attempt },
        availableAt,
      })),
      skipDuplicates: true,
    });
  }

  private async afterCommit(claim: GameOperationClaim, effect: () => Promise<void>): Promise<void> {
    if (claim.afterCommit) claim.afterCommit.push(effect);
    else await effect();
  }

  private async send(
    roomId: string, row: PushRow, attempt: number, safetyNet: string | null, lease: Date, sendBy: number,
  ): Promise<void> {
    const remainingMs = sendBy - this.clock().getTime();
    if (remainingMs <= 0) {
      logger.warn(`chat push for notification ${row.id} committed past its send deadline and was not sent; the next attempt retries`);
      await this.release(row, lease);
      await this.pullForward(safetyNet, attempt);
      return;
    }
    // Aborted at the deadline: no provider request starts after it (say, behind a hung device lookup) and those in
    // flight are cancelled, so this send cannot land after its lease runs out and a newer send has gone.
    const abort = new AbortController();
    const sending = this.deliver(roomId, row, abort.signal, sendBy);
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => {
        abort.abort();
        resolve('late');
      }, remainingMs);
      timer.unref();
    });
    const outcome = await Promise.race([sending, deadline]);
    clearTimeout(timer);
    if (outcome === 'late') {
      logger.warn(`chat push for notification ${row.id} did not settle by its deadline and was aborted; the next attempt stays at the safety-net delay`);
      void sending.then(async (late) => {
        if (late === 'done') await this.recordPushed(row);
        await this.release(row, lease);
      });
      return;
    }
    if (outcome === 'done') await this.recordPushed(row);
    await this.release(row, lease);
    if (outcome === 'retry') await this.pullForward(safetyNet, attempt);
  }

  /** Brings the next attempt (if any) forward to this attempt's retry delay. */
  private async pullForward(safetyNet: string | null, attempt: number): Promise<void> {
    if (!safetyNet) return;
    try {
      // The outbox version trigger requires every update to bump the version.
      await this.prisma.v1OutboxEvent.updateMany({
        where: { businessKey: safetyNet, status: 'PENDING' },
        data: { availableAt: new Date(this.clock().getTime() + CHAT_PUSH_RETRY_DELAYS_MS[attempt - 1]), version: { increment: 1 } },
      });
    } catch (error: unknown) {
      logger.warn(`chat push retry ${safetyNet} could not be pulled forward; it runs at the safety-net delay: ${String(error)}`);
    }
  }

  /** Never rejects: a thrown send counts as one to retry. */
  private async deliver(roomId: string, row: PushRow, signal: AbortSignal, deadline: number): Promise<'done' | 'retry'> {
    try {
      const summary = await this.webPush.sendToUser(row.recipientUserId, {
        notificationId: row.id,
        title: row.title,
        body: row.body ?? undefined,
        url: row.deepLink ?? `/chat/${roomId}`,
      }, { signal, deadline });
      return pushNeedsRetry(summary) ? 'retry' : 'done';
    } catch (error: unknown) {
      logger.warn(`chat push for notification ${row.id} failed; the next attempt will retry: ${String(error)}`);
      return 'retry';
    }
  }

  /** Lets a newer send of the row go; a lease that expired and was taken by another send is not this one's to clear. */
  private async release(row: PushRow, lease: Date): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        UPDATE v1_notifications SET push_in_flight_until = NULL
        WHERE id = ${row.id} AND push_in_flight_until = ${lease}
      `;
    } catch (error: unknown) {
      logger.warn(`chat push lease of notification ${row.id} was not released; newer sends wait for it to expire: ${String(error)}`);
    }
  }

  /** Reached a device (or none to reach): the next attempt finds this content done. */
  private async recordPushed(row: PushRow): Promise<void> {
    try {
      // Raw so updated_at (the merge's ordering input) stays as the message set it.
      await this.prisma.$executeRaw`
        UPDATE v1_notifications SET pushed_merged_count = ${row.mergedCount}
        WHERE id = ${row.id} AND merged_count = ${row.mergedCount}
      `;
    } catch (error: unknown) {
      logger.warn(`chat push for notification ${row.id} was sent but not recorded; the next attempt may resend it: ${String(error)}`);
    }
  }
}

/**
 * Reads the user's unread chat notifications for a room. Without `createdUpTo` every row goes: a leaver keeps no badge
 * for a room they can no longer enter (a team-contact room can be left only once its contact has ended, so every row
 * for it is moot). With it, only rows created by then: the user opened a room with nothing visible to read, so nothing
 * newer than that read can have been seen.
 */
export async function readRoomChatNotifications(
  tx: Pick<Prisma.TransactionClient, 'v1Notification'>,
  input: { roomId: string; userId: string; now: Date; createdUpTo?: Date },
): Promise<number> {
  const { count } = await tx.v1Notification.updateMany({
    where: {
      recipientUserId: input.userId,
      targetType: 'chat',
      targetId: input.roomId,
      readAt: null,
      ...(input.createdUpTo ? { createdAt: { lte: input.createdUpTo } } : {}),
    },
    data: { readAt: input.now },
  });
  return count;
}
