-- 채팅 푸시가 닿은 내용(합친 수)을 행에 남겨, 느린 발송과 겹친 다음 시도가 같은 푸시를 다시 보내지 않게 한다.
-- 컬럼 추가만 있는 확장(expand-only)이다. 기존 행은 NULL 이고, 이전 앱 버전은 이 컬럼을 읽지도 쓰지도 않는다.
ALTER TABLE "v1_notifications" ADD COLUMN IF NOT EXISTS "pushed_merged_count" INTEGER;
