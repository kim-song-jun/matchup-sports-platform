-- 채팅 알림을 방마다 안 읽은 행 하나로 합치고(merged_count), 그 행의 푸시를 워커가 모아 보낸다(push_due_at).
-- 컬럼·색인 추가만 있는 확장(expand-only)이다. 기존 행은 merged_count=1·push_due_at=NULL 이고, 이전 앱 버전은 두 컬럼을 읽지도 쓰지도 않는다.
-- Plain CREATE INDEX because Prisma runs migrations in a transaction (CONCURRENTLY is not allowed there).
ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "merged_count" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "push_due_at" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "v1_notifications_push_due_at_idx" ON "v1_notifications"("push_due_at");
