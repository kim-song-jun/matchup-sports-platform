-- 팀 내 경기(자체전) 참석 투표: 투표로 연 경기는 팀 일정(v1_team_schedules)을 함께 만들어 참석 응답·마감·알림을 그 일정에 맡긴다.
-- schedule_id: 그 일정(1:1, 일정이 지워져도 경기는 남도록 SET NULL). null 이면 투표 없이 바로 짠 경기.
-- formed_at:   팀 편성을 확정한 시각. null 이면 투표 중. 기본값이 현재 시각이라 이미 있는 경기·투표 없이 만든 경기는 편성 완료로 취급하고, 투표를 열 때만 null 을 넣는다.
-- Additive + idempotent.
ALTER TABLE "v1_team_internal_matches" ADD COLUMN IF NOT EXISTS "schedule_id" TEXT;
ALTER TABLE "v1_team_internal_matches" ADD COLUMN IF NOT EXISTS "formed_at" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX IF NOT EXISTS "v1_team_internal_matches_schedule_id_key" ON "v1_team_internal_matches"("schedule_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'v1_team_internal_matches_schedule_id_fkey'
  ) THEN
    ALTER TABLE "v1_team_internal_matches"
      ADD CONSTRAINT "v1_team_internal_matches_schedule_id_fkey"
      FOREIGN KEY ("schedule_id") REFERENCES "v1_team_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
