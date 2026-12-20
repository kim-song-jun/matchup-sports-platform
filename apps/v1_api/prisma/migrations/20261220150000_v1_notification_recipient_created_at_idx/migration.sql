-- Serves the notification inbox without a status filter (recipient_user_id = ? ORDER BY created_at DESC LIMIT n).
-- The existing (recipient_user_id, read_at, created_at) index puts read_at in the middle, so that query had to read and sort every row of the user.
-- Additive only. Plain CREATE INDEX because Prisma runs migrations in a transaction (CONCURRENTLY is not allowed there).
CREATE INDEX IF NOT EXISTS "v1_notifications_recipient_user_id_created_at_idx" ON "v1_notifications"("recipient_user_id", "created_at" DESC);
