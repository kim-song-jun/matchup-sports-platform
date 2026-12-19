-- 어드민 발송 캠페인(Task 20261219 P2-2): 새 테이블 하나와 enum 셋, 그리고 알림 행에서 캠페인을 가리키는 nullable 컬럼.
-- 전부 additive 다. 이전 앱 버전은 새 테이블·컬럼을 읽지도 쓰지도 않는다(알림 행의 push_campaign_id 는 NULL 로 남는다).
-- CREATE TYPE 은 IF NOT EXISTS 를 지원하지 않고 DO 가드는 expand-contract 게이트가 거부한다.
CREATE TYPE "V1PushCampaignStatus" AS ENUM ('draft', 'pending_approval', 'scheduled', 'sending', 'sent', 'expired', 'cancelled', 'rejected');
CREATE TYPE "V1PushCampaignTarget" AS ENUM ('user', 'broadcast', 'competition');
CREATE TYPE "V1PushCampaignLastLoginRule" AS ENUM ('inactive_over', 'active_within');

CREATE TABLE IF NOT EXISTS "v1_push_campaigns" (
    "id" TEXT NOT NULL,
    "status" "V1PushCampaignStatus" NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "deep_link" TEXT,
    "is_advertisement" BOOLEAN NOT NULL DEFAULT false,
    "target" "V1PushCampaignTarget" NOT NULL,
    "target_user_id" TEXT,
    "competition_id" TEXT,
    "gender" TEXT,
    "sport_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "region_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "last_login_rule" "V1PushCampaignLastLoginRule",
    "last_login_days" INTEGER,
    "joined_from" TIMESTAMP(3),
    "joined_to" TIMESTAMP(3),
    "requested_send_at" TIMESTAMP(3),
    "scheduled_at" TIMESTAMP(3),
    "night_deferred" BOOLEAN NOT NULL DEFAULT false,
    "urgent_reason" TEXT,
    "estimated_recipients" INTEGER,
    "submitted_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "created_by_admin_user_id" TEXT NOT NULL,
    "approved_by_admin_user_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "rejected_by_admin_user_id" TEXT,
    "rejected_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "cancelled_by_admin_user_id" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "send_started_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "delivery_cursor" TEXT,
    "delivery_chunk" INTEGER NOT NULL DEFAULT 0,
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "skipped_count" INTEGER NOT NULL DEFAULT 0,
    "web_subscriptions" INTEGER NOT NULL DEFAULT 0,
    "web_delivered" INTEGER NOT NULL DEFAULT 0,
    "web_failed" INTEGER NOT NULL DEFAULT 0,
    "native_devices" INTEGER NOT NULL DEFAULT 0,
    "native_delivered" INTEGER NOT NULL DEFAULT 0,
    "native_failed" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "v1_push_campaigns_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "push_campaign_id" TEXT;

CREATE INDEX IF NOT EXISTS "v1_push_campaigns_status_created_at_id_idx" ON "v1_push_campaigns"("status", "created_at", "id");
CREATE INDEX IF NOT EXISTS "v1_push_campaigns_status_sent_at_id_idx" ON "v1_push_campaigns"("status", "sent_at", "id");
CREATE INDEX IF NOT EXISTS "v1_push_campaigns_created_by_admin_user_id_idx" ON "v1_push_campaigns"("created_by_admin_user_id");
CREATE INDEX IF NOT EXISTS "v1_push_campaigns_approved_by_admin_user_id_idx" ON "v1_push_campaigns"("approved_by_admin_user_id");
CREATE INDEX IF NOT EXISTS "v1_push_campaigns_rejected_by_admin_user_id_idx" ON "v1_push_campaigns"("rejected_by_admin_user_id");
CREATE INDEX IF NOT EXISTS "v1_push_campaigns_cancelled_by_admin_user_id_idx" ON "v1_push_campaigns"("cancelled_by_admin_user_id");
-- 새 컬럼은 전부 NULL 이라 색인 생성이 기존 행을 훑기만 한다.
CREATE INDEX IF NOT EXISTS "v1_notifications_push_campaign_id_idx" ON "v1_notifications"("push_campaign_id");

ALTER TABLE "v1_push_campaigns" ADD CONSTRAINT "v1_push_campaigns_created_by_admin_user_id_fkey" FOREIGN KEY ("created_by_admin_user_id") REFERENCES "v1_admin_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "v1_push_campaigns" ADD CONSTRAINT "v1_push_campaigns_approved_by_admin_user_id_fkey" FOREIGN KEY ("approved_by_admin_user_id") REFERENCES "v1_admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "v1_push_campaigns" ADD CONSTRAINT "v1_push_campaigns_rejected_by_admin_user_id_fkey" FOREIGN KEY ("rejected_by_admin_user_id") REFERENCES "v1_admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "v1_push_campaigns" ADD CONSTRAINT "v1_push_campaigns_cancelled_by_admin_user_id_fkey" FOREIGN KEY ("cancelled_by_admin_user_id") REFERENCES "v1_admin_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "v1_notifications" ADD CONSTRAINT "v1_notifications_push_campaign_id_fkey" FOREIGN KEY ("push_campaign_id") REFERENCES "v1_push_campaigns"("id") ON DELETE SET NULL ON UPDATE CASCADE;
