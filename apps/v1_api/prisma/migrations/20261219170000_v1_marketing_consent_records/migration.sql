-- 광고성 정보 수신 동의 기록. 새 타입·새 테이블·nullable 컬럼만 더하는 확장(expand-only)이다.
-- 기존 행의 marketing_enabled 값은 건드리지 않는다. 이전 앱 버전은 새 컬럼·테이블을 읽지도 쓰지도 않는다.
CREATE TYPE "V1MarketingConsentSource" AS ENUM ('signup', 'settings');
CREATE TYPE "V1MarketingConsentDecision" AS ENUM ('granted', 'withdrawn');

ALTER TABLE "v1_notification_preferences" ADD COLUMN IF NOT EXISTS "marketing_consented_at" TIMESTAMP(3);
ALTER TABLE "v1_notification_preferences" ADD COLUMN IF NOT EXISTS "marketing_consent_source" "V1MarketingConsentSource";

CREATE TABLE IF NOT EXISTS "v1_marketing_consent_events" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "decision" "V1MarketingConsentDecision" NOT NULL,
  "source" "V1MarketingConsentSource" NOT NULL,
  "terms_document_id" TEXT,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "v1_marketing_consent_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "v1_marketing_consent_events_user_id_occurred_at_idx"
  ON "v1_marketing_consent_events"("user_id", "occurred_at");
