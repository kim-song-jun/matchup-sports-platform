import { Prisma } from '@prisma/client';

type RawReader = Pick<Prisma.TransactionClient, '$queryRaw'>;

export type ChatRoomListSummary = {
  lastMessage: { id: string; body: string; sentAt: Date } | null;
  unreadCount: number;
};

/**
 * The viewer's last visible message and unread count for each listed room, in one statement.
 * The two NOT EXISTS pairs are `chatVisibleUserWhere(viewer)` on the sender (a block hides both
 * directions) — change them together. Rooms the viewer has not entered (no `visible_from_at`)
 * return no row: no preview, zero unread.
 */
export async function chatRoomListSummaries(
  db: RawReader,
  viewerUserId: string,
  roomIds: string[],
): Promise<Map<string, ChatRoomListSummary>> {
  if (roomIds.length === 0) return new Map();
  const rows = await db.$queryRaw<Array<{
    chatRoomId: string;
    lastMessageId: string | null;
    lastMessageBody: string | null;
    lastMessageSentAt: Date | null;
    unreadCount: number;
  }>>`
    SELECT p.chat_room_id AS "chatRoomId",
           last.id AS "lastMessageId", last.body AS "lastMessageBody", last.sent_at AS "lastMessageSentAt",
           unread.count AS "unreadCount"
    FROM v1_chat_room_participants p
    LEFT JOIN v1_chat_messages lr ON lr.id = p.last_read_message_id
    LEFT JOIN LATERAL (
      SELECT m.id, m.body, m.sent_at
      FROM v1_chat_messages m
      WHERE m.chat_room_id = p.chat_room_id
        AND m.sent_at >= p.visible_from_at
        AND NOT EXISTS (SELECT 1 FROM v1_chat_user_blocks b WHERE b.blocker_user_id = m.sender_user_id AND b.blocked_user_id = p.user_id)
        AND NOT EXISTS (SELECT 1 FROM v1_chat_user_blocks b WHERE b.blocker_user_id = p.user_id AND b.blocked_user_id = m.sender_user_id)
      ORDER BY m.sent_at DESC, m.id DESC
      LIMIT 1
    ) last ON true
    CROSS JOIN LATERAL (
      SELECT COUNT(*)::int AS count
      FROM v1_chat_messages m
      WHERE m.chat_room_id = p.chat_room_id
        AND m.status = 'sent'
        AND m.message_type <> 'system'
        AND m.sender_user_id <> p.user_id
        AND m.sent_at >= p.visible_from_at
        AND (lr.sent_at IS NULL OR m.sent_at > lr.sent_at)
        AND NOT EXISTS (SELECT 1 FROM v1_chat_user_blocks b WHERE b.blocker_user_id = m.sender_user_id AND b.blocked_user_id = p.user_id)
        AND NOT EXISTS (SELECT 1 FROM v1_chat_user_blocks b WHERE b.blocker_user_id = p.user_id AND b.blocked_user_id = m.sender_user_id)
    ) unread
    WHERE p.user_id = ${viewerUserId}
      AND p.chat_room_id = ANY(${roomIds}::text[])
      AND p.visible_from_at IS NOT NULL
  `;
  return new Map(rows.map((row) => [row.chatRoomId, {
    lastMessage: row.lastMessageId && row.lastMessageBody !== null && row.lastMessageSentAt
      ? { id: row.lastMessageId, body: row.lastMessageBody, sentAt: row.lastMessageSentAt }
      : null,
    unreadCount: row.unreadCount,
  }]));
}

export type ChatMessageReader = {
  userId: string;
  visibleFromAt: Date;
  lastReadAt: Date | null;
  /** Senders (among those asked about) this reader has blocked or been blocked by. */
  blockedWith: string[];
};

/** Active entered participants of a room, with their read marker and block pairs against the given senders. */
export function chatMessageReaders(db: RawReader, roomId: string, senderUserIds: string[]): Promise<ChatMessageReader[]> {
  return db.$queryRaw<ChatMessageReader[]>`
    SELECT p.user_id AS "userId", p.visible_from_at AS "visibleFromAt", lr.sent_at AS "lastReadAt",
           ARRAY(
             SELECT b.blocked_user_id FROM v1_chat_user_blocks b
             WHERE b.blocker_user_id = p.user_id AND b.blocked_user_id = ANY(${senderUserIds}::text[])
             UNION
             SELECT b.blocker_user_id FROM v1_chat_user_blocks b
             WHERE b.blocked_user_id = p.user_id AND b.blocker_user_id = ANY(${senderUserIds}::text[])
           ) AS "blockedWith"
    FROM v1_chat_room_participants p
    LEFT JOIN v1_chat_messages lr ON lr.id = p.last_read_message_id
    WHERE p.chat_room_id = ${roomId}
      AND p.status = 'active'
      AND p.visible_from_at IS NOT NULL
  `;
}
