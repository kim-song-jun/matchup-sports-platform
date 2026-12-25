-- 팀원 모집에서 구하는 성별(male·female). 기존 모집은 NULL = 성별 무관.
ALTER TABLE "v1_team_recruitments" ADD COLUMN "gender" TEXT;
