import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { GameOperationClaim, GameOperationHandler } from '../jobs/v1-game-operations-worker.service';
import type { PushDeliverySummary, WebPushService } from '../notifications/web-push.service';

export const CHAT_PUSH_TYPE = 'CHAT_PUSH';
export const CHAT_PUSH_RETRY_TYPE = 'CHAT_PUSH_RETRY';
/** A room's messages within this window after the first one go out as one push carrying the latest text. */
export const CHAT_PUSH_COALESCE_MS = 2_000;
/** Re-sends for a push that reached no device but failed on at least one. */
export const CHAT_PUSH_RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;
const PUSH_CONCURRENCY = 10;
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
 * Callers must already hold the room row lock (sendMessage updates `lastMessageAt` first) so two sends in one room
 * cannot both decide "no unread row" for the same recipient.
 *
 * Push is not sent here. Each row gets a due time, and one outbox event per room and window wakes the worker.
 * A due time already in the future is kept (the burst joins that push); a past one is replaced, so a row whose event
 * ran late or was lost is armed again by the next message instead of staying silent.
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
  const dueAt = new Date(input.sentAt.getTime() + CHAT_PUSH_COALESCE_MS);
  const merged = await tx.$queryRaw<Array<{ recipientUserId: string; pushDueAt: Date | null }>>`
    UPDATE v1_notifications n
    SET title = ${input.title},
        body = ${input.body},
        merged_count = n.merged_count + 1,
        created_at = ${input.sentAt},
        updated_at = ${input.sentAt},
        push_due_at = CASE WHEN n.push_due_at > ${input.sentAt} THEN n.push_due_at ELSE ${dueAt} END
    FROM (
      SELECT DISTINCT ON (recipient_user_id) id
      FROM v1_notifications
      WHERE recipient_user_id = ANY(${input.recipientUserIds}::text[])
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
  let armed = merged.some((row) => row.pushDueAt?.getTime() === dueAt.getTime());
  const fresh = input.recipientUserIds.filter((userId) => !mergedUserIds.has(userId));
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
    armed = true;
  }
  if (armed) {
    await tx.v1OutboxEvent.createMany({
      data: [{
        businessKey: chatPushEventKey(input.roomId, dueAt),
        aggregateType: 'CHAT_ROOM',
        aggregateId: input.roomId,
        type: CHAT_PUSH_TYPE,
        payload: { roomId: input.roomId },
        availableAt: dueAt,
      }],
      skipDuplicates: true,
    });
  }
  return { created, merged: mergedUserIds };
}

/**
 * Marks the reader's merged chat rows for the room read, up to the message the read marker now points at. A row's
 * `createdAt` is its latest merged message, so a row that already took a newer message stays unread. Team-contact rows
 * share the target but are never touched. Returns how many rows turned read.
 */
export async function readChatNotifications(
  tx: Prisma.TransactionClient,
  input: { roomId: string; userId: string; readUpTo: Date; readAt: Date },
): Promise<number> {
  return tx.$executeRaw`
    UPDATE v1_notifications
    SET read_at = ${input.readAt}, updated_at = ${input.readAt}
    WHERE recipient_user_id = ${input.userId}
      AND target_type = 'chat'
      AND target_id = ${input.roomId}
      AND read_at IS NULL
      AND business_key LIKE ${`${CHAT_MESSAGE_KEY_PREFIX}%`}
      AND created_at <= ${input.readUpTo}
  `;
}

type PushRow = { id: string; recipientUserId: string; title: string; body: string | null; deepLink: string | null; mergedCount: number };
type RetryPayload = { notificationId: string; mergedCount: number; attempt: number };

function readRoomId(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') return null;
  const { roomId } = payload as Record<string, unknown>;
  return typeof roomId === 'string' ? roomId : null;
}

function readRetryPayload(payload: unknown): RetryPayload | null {
  if (payload === null || typeof payload !== 'object') return null;
  const { notificationId, mergedCount, attempt } = payload as Record<string, unknown>;
  if (typeof notificationId !== 'string' || typeof mergedCount !== 'number' || typeof attempt !== 'number') return null;
  return { notificationId, mergedCount, attempt };
}

/** Nothing reached any device and something failed — worth another try. No device at all is not a failure. */
export function pushNeedsRetry(summary: PushDeliverySummary): boolean {
  return summary.delivered + summary.native.delivered === 0 && summary.failed + summary.native.failed > 0;
}

/**
 * Worker side of chat push. `pushHandler` claims every due row of the room in one statement (clearing the due time is
 * what makes a duplicate or retried event send nothing twice), re-checks mute, membership and the chat preference at
 * send time, and sends after commit. A send that reached no device is retried with backoff through its own outbox event,
 * keyed by the row and its merged count so the same content is retried at most once per attempt.
 */
export class ChatPushDeliveryService {
  constructor(
    private readonly prisma: Pick<Prisma.TransactionClient, 'v1OutboxEvent'>,
    private readonly webPush: Pick<WebPushService, 'sendToUser'>,
    private readonly clock: () => Date = () => new Date(),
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
    await this.afterCommit(claim, () => this.send(roomId, rows, 0));
  };

  readonly retryHandler: GameOperationHandler = async (claim, tx) => {
    const payload = readRetryPayload(claim.payload);
    if (!payload) return;
    const row = await tx.v1Notification.findUnique({
      where: { id: payload.notificationId },
      select: { id: true, recipientUserId: true, targetId: true, title: true, body: true, deepLink: true, mergedCount: true, readAt: true, pushDueAt: true },
    });
    // Read since, or a newer message merged in (its own push carries the newer text): this retry is stale.
    const roomId = row?.targetId;
    if (!row || !roomId || row.readAt || row.pushDueAt || row.mergedCount !== payload.mergedCount) return;
    const rows = await this.stillWanted(tx, roomId, [row]);
    await this.afterCommit(claim, () => this.send(roomId, rows, payload.attempt));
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

  private async afterCommit(claim: GameOperationClaim, effect: () => Promise<void>): Promise<void> {
    if (claim.afterCommit) claim.afterCommit.push(effect);
    else await effect();
  }

  private async send(roomId: string, rows: PushRow[], attempt: number): Promise<void> {
    for (let start = 0; start < rows.length; start += PUSH_CONCURRENCY) {
      await Promise.all(rows.slice(start, start + PUSH_CONCURRENCY).map(async (row) => {
        let summary: PushDeliverySummary;
        try {
          summary = await this.webPush.sendToUser(row.recipientUserId, {
            notificationId: row.id,
            title: row.title,
            body: row.body ?? undefined,
            url: row.deepLink ?? `/chat/${roomId}`,
          });
        } catch (error: unknown) {
          logger.warn(`chat push to one recipient of room ${roomId} failed: ${String(error)}`);
          return;
        }
        if (pushNeedsRetry(summary) && attempt < CHAT_PUSH_RETRY_DELAYS_MS.length) await this.scheduleRetry(roomId, row, attempt + 1);
      }));
    }
  }

  private async scheduleRetry(roomId: string, row: PushRow, attempt: number): Promise<void> {
    const availableAt = new Date(this.clock().getTime() + CHAT_PUSH_RETRY_DELAYS_MS[attempt - 1]);
    try {
      await this.prisma.v1OutboxEvent.createMany({
        data: [{
          businessKey: `chat-push-retry:${row.id}:${row.mergedCount}:${attempt}`,
          aggregateType: 'CHAT_ROOM',
          aggregateId: roomId,
          type: CHAT_PUSH_RETRY_TYPE,
          payload: { notificationId: row.id, mergedCount: row.mergedCount, attempt },
          availableAt,
        }],
        skipDuplicates: true,
      });
    } catch (error: unknown) {
      logger.warn(`chat push retry for notification ${row.id} could not be scheduled: ${String(error)}`);
    }
  }
}
