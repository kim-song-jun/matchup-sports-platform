-- 채팅 푸시 발송이 진행 중인 동안 행을 잡아 두어, 새 내용의 발송이 이전 발송보다 먼저 닿고 옛 글로 덮이지 않게 한다.
-- 컬럼 추가만 있는 확장(expand-only)이다. 기존 행은 NULL 이고, 이전 앱 버전은 이 컬럼을 읽지도 쓰지도 않는다.
ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "push_in_flight_until" TIMESTAMP(3);
