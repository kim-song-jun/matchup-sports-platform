-- 푸시 알림을 눌러 들어온 첫 시각. 알림별 열람률을 재는 데 쓴다. 인앱 목록에서 읽은 시각(read_at)과는 다르다.
-- nullable 컬럼 추가만 있는 확장(expand-only)이다. 기존 행은 모두 NULL 이고, 이전 앱 버전은 이 컬럼을 읽지도 쓰지도 않는다.
ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "push_opened_at" TIMESTAMP(3);
