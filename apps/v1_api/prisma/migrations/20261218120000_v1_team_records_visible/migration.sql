-- 팀 기록 공개 ON/OFF — 끄면 팀 전적·선수 기록을 팀원만 본다. 기본값 true라 기존 팀은 지금과 똑같이 보인다.
-- 컬럼 추가(DEFAULT true, NOT NULL)만 있는 확장(expand-only)이다. 이전 앱 버전은 이 컬럼을 읽지도 쓰지도 않는다.
ALTER TABLE "v1_teams" ADD COLUMN IF NOT EXISTS "records_visible" BOOLEAN NOT NULL DEFAULT true;
