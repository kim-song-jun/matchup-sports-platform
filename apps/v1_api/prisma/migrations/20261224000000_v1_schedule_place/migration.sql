-- 팀 일정(훈련·이벤트)과 팀 내 경기의 장소. 기존 행은 NULL = 장소 미정.
ALTER TABLE "v1_team_schedules" ADD COLUMN "place_name" TEXT,
  ADD COLUMN "place_address" TEXT,
  ADD COLUMN "place_latitude" DOUBLE PRECISION,
  ADD COLUMN "place_longitude" DOUBLE PRECISION,
  ADD COLUMN "place_provider" TEXT,
  ADD COLUMN "place_provider_id" TEXT;
ALTER TABLE "v1_team_internal_matches" ADD COLUMN "place_name" TEXT,
  ADD COLUMN "place_address" TEXT,
  ADD COLUMN "place_latitude" DOUBLE PRECISION,
  ADD COLUMN "place_longitude" DOUBLE PRECISION,
  ADD COLUMN "place_provider" TEXT,
  ADD COLUMN "place_provider_id" TEXT;
