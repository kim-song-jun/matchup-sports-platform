-- 카카오 알림톡(푸시가 닿지 않은 회원에게 보내는 정보성 안내)의 발송 기록. 알림 행마다 한 번만 보내도록 조건부 update 로 잡는다.
-- nullable 컬럼 추가만 있는 확장(expand-only)이다. 기존 행은 모두 NULL 이고, 이전 앱 버전은 이 컬럼을 읽지도 쓰지도 않는다.
ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "alimtalk_attempted_at" TIMESTAMP(3);
ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "alimtalk_result_code" TEXT;
