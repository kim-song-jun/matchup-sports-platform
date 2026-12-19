-- 팀원 모집의 나이대(2026-12-19 사용자 결정). 빈 배열은 '나이 무관'이다.
-- 기본값이 있는 열 하나만 더하는 expand 변경이라 이전 앱 버전은 이 열을 읽지도 쓰지도 않고 기존 행은 '나이 무관'이 된다.
ALTER TABLE "v1_team_recruitments" ADD COLUMN IF NOT EXISTS "age_groups" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
