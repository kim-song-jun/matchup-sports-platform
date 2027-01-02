-- Additive composite B-tree indexes for admin read/monitoring/audit/rental hot paths.
-- Plain CREATE INDEX because Prisma executes migrations inside a transaction (CONCURRENTLY is disallowed).

-- CreateIndex
CREATE INDEX "v1_web_push_failure_logs_ack_occurred_id_idx" ON "v1_web_push_failure_logs"("acknowledged_at", "occurred_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_sms_event_logs_ack_created_id_idx" ON "v1_sms_event_logs"("acknowledged_at", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_error_logs_source_last_seen_idx" ON "v1_error_logs"("source", "last_seen_at" DESC);

-- CreateIndex
CREATE INDEX "v1_error_logs_source_status_bucket_idx" ON "v1_error_logs"("source", "status_code", "window_bucket");

-- CreateIndex
CREATE INDEX "v1_admin_action_logs_created_at_id_idx" ON "v1_admin_action_logs"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_status_change_logs_created_at_id_idx" ON "v1_status_change_logs"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_inquiries_status_created_id_idx" ON "v1_inquiries"("status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_tournament_registrations_status_created_id_idx" ON "v1_tournament_registrations"("status", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_operation_audits_created_at_id_idx" ON "v1_operation_audits"("created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_operation_audits_action_resource_created_idx" ON "v1_operation_audits"("action", "resource_type", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "v1_venue_bookings_deleted_starts_seq_idx" ON "v1_venue_bookings"("deleted_at", "starts_at" DESC, "seq" DESC);

-- CreateIndex
CREATE INDEX "v1_venue_bookings_deleted_status_starts_seq_idx" ON "v1_venue_bookings"("deleted_at", "status", "starts_at" DESC, "seq" DESC);
