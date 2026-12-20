-- Message pages order by (sent_at, id) so the cursor boundary is stable when two messages share a
-- millisecond. The wider index serves every (chat_room_id, sent_at) lookup, so the narrower one goes.
CREATE INDEX IF NOT EXISTS "v1_chat_messages_chat_room_id_sent_at_id_idx" ON "v1_chat_messages"("chat_room_id", "sent_at", "id");

DROP INDEX IF EXISTS "v1_chat_messages_chat_room_id_sent_at_idx";
