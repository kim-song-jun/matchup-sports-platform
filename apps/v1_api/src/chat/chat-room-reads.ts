import { Prisma } from '@prisma/client';

type RawReader = Pick<Prisma.TransactionClient, '$queryRaw'>;

export type ChatRoomLastMessage = { id: string; body: string; sentAt: Date; messageType: string; shareCard: Prisma.JsonValue | null };

/**
 * The viewer's last visible message for each listed room, in one statement.
 * The two NOT EXISTS pairs are `chatVisibleUserWhere(viewer)` on the sender (a block hides both
 * directions) — change them together. Rooms the viewer has not entered (no `visible_from_at`)
 * return no row.
 */
export async function chatRoomLastMessages(
  db: RawReader,
  viewerUserId: string,
  roomIds: string[],
): Promise<Map<string, ChatRoomLastMessage>> {
  if (roomIds.length === 0) return new Map();
  const rows = await db.$queryRaw<Array<{ chatRoomId: string } & ChatRoomLastMessage>>`
    SELECT p.chat_room_id AS "chatRoomId", last.id, last.body, last.sent_at AS "sentAt",
           last.message_type AS "messageType", last.share_card AS "shareCard"
    FROM v1_chat_room_participants p
    CROSS JOIN LATERAL (
      SELECT m.id, m.body, m.sent_at, m.message_type, m.share_card
      FROM v1_chat_messages m
      WHERE m.chat_room_id = p.chat_room_id
        AND m.sent_at >= p.visible_from_at
        AND m.status = 'sent'
        AND NOT EXISTS (SELECT 1 FROM v1_chat_user_blocks b WHERE b.blocker_user_id = m.sender_user_id AND b.blocked_user_id = p.user_id)
        AND NOT EXISTS (SELECT 1 FROM v1_chat_user_blocks b WHERE b.blocker_user_id = p.user_id AND b.blocked_user_id = m.sender_user_id)
      ORDER BY m.sent_at DESC, m.id DESC
      LIMIT 1
    ) last
    WHERE p.user_id = ${viewerUserId}
      AND p.chat_room_id = ANY(${roomIds}::text[])
      AND p.visible_from_at IS NOT NULL
  `;
  return new Map(rows.map(({ chatRoomId, ...message }) => [chatRoomId, message]));
}

export type ChatMessageReader = {
  userId: string;
  visibleFromAt: Date;
  lastReadAt: Date | null;
  /** Senders (among those asked about) this reader has blocked or been blocked by. */
  blockedWith: string[];
};

/** Active entered participants of a room (entitlement is the caller's to apply), with their read marker and block pairs against the given senders. */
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
