-- Serves `participant_id IN (...)` lookups (home monthly games, my activity summary, public profile records).
-- The only other index leads with result_revision_id, so those lookups scan the whole table.
-- Additive only. Plain CREATE INDEX because Prisma runs migrations in a transaction (CONCURRENTLY is not allowed there).
CREATE INDEX IF NOT EXISTS "v1_game_result_participants_participant_id_idx" ON "v1_game_result_participants"("participant_id");
