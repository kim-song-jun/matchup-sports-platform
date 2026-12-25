-- 처리방침 변경 안내에서 회원이 「확인했어요」를 누른 기록. 새 테이블만 더하는 확장(expand-only)이다.
-- 동의 기록(v1_managed_terms_consent_events)과 동의 판정은 이 테이블을 읽지 않는다. 이전 앱 버전은 새 테이블을 모른다.
CREATE TABLE IF NOT EXISTS "v1_policy_notice_acknowledgements" (
  "id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "document_id" TEXT NOT NULL,
  "acknowledged_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "v1_policy_notice_acknowledgements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "v1_policy_notice_acknowledgements_document_id_idx"
  ON "v1_policy_notice_acknowledgements"("document_id");
CREATE UNIQUE INDEX IF NOT EXISTS "v1_policy_notice_acknowledgements_user_id_document_id_key"
  ON "v1_policy_notice_acknowledgements"("user_id", "document_id");

ALTER TABLE "v1_policy_notice_acknowledgements" ADD CONSTRAINT "v1_policy_notice_acknowledgements_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "v1_managed_terms_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
