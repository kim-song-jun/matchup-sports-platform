-- 처리방침 변경 안내: 판별 안내 요약과 회원의 「확인했어요」 기록. 새 테이블만 더하는 확장(expand-only)이다.
-- 동의 기록(v1_managed_terms_consent_events)과 동의 판정은 두 테이블을 읽지 않는다. 이전 앱 버전은 새 테이블을 모른다.
CREATE TABLE IF NOT EXISTS "v1_managed_terms_notices" (
  "document_id" TEXT NOT NULL,
  "items" JSONB NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "v1_managed_terms_notices_pkey" PRIMARY KEY ("document_id")
);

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

ALTER TABLE "v1_managed_terms_notices" ADD CONSTRAINT "v1_managed_terms_notices_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "v1_managed_terms_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "v1_policy_notice_acknowledgements" ADD CONSTRAINT "v1_policy_notice_acknowledgements_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "v1_managed_terms_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 처리방침 v1.9 의 안내 요약 5줄.
INSERT INTO "v1_managed_terms_notices" ("document_id", "items") VALUES ('a1200000-0000-4000-8000-000000000004', '[
  {"icon":"shield","title":"부정 이용 방지 기록","body":"인증번호 발송 횟수와 로그인 시도를 30일 보관해요. 번호·이메일은 원래 값으로 되돌릴 수 없게 바꿔(해시) 저장해요."},
  {"icon":"server","title":"접속 기록 보관","body":"서버 접속 기록은 90일, 웹 방화벽(나쁜 접속을 막는 보안 장치)이 막은 기록은 30일 보관해요. 방화벽 기록은 미국 서버에 있어요."},
  {"icon":"message","title":"카카오 알림톡 발송","body":"경기 안내를 알림톡으로 보내요. 발송은 솔라피·카카오가 대신 맡아요(위탁)."},
  {"icon":"chart","title":"이용 기록과 통계","body":"앱을 쓴 날짜(90일 보관)와 푸시 알림을 연 시각을 기록해요. 통계에는 누군지 바로 알 수 없게 바꾼 회원 번호(가명 처리)를 써요."},
  {"icon":"megaphone","title":"광고성 정보는 선택","body":"이벤트·대회 혜택 알림은 받을지 고를 수 있어요. 내 정보 > 알림 설정에서 언제든 끌 수 있어요."}
]'::jsonb) ON CONFLICT ("document_id") DO NOTHING;
