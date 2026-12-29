-- 취소된 일정을 팀 목록에서 숨긴 시각. 비어 있으면 보인다.
ALTER TABLE "v1_team_schedules" ADD COLUMN "hidden_at" TIMESTAMP(3);
