-- The sender's per-attempt id, so a resend after a lost response returns the stored message instead of a second one.
-- A plain unique index: Postgres treats NULLs as distinct, so messages without an id never collide.
ALTER TABLE "v1_chat_messages" ADD COLUMN IF NOT EXISTS "client_message_id" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "v1_chat_messages_sender_user_id_client_message_id_key" ON "v1_chat_messages"("sender_user_id", "client_message_id");

-- The unique index above leads with sender_user_id, so it serves every lookup the single-column index served.
DROP INDEX IF EXISTS "v1_chat_messages_sender_user_id_idx";
