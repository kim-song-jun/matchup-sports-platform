-- 팀 홈구장. 기존 행은 NULL = 미정.
ALTER TABLE "v1_team_profiles" ADD COLUMN "place_name" TEXT,
  ADD COLUMN "place_address" TEXT,
  ADD COLUMN "place_latitude" DOUBLE PRECISION,
  ADD COLUMN "place_longitude" DOUBLE PRECISION,
  ADD COLUMN "place_provider" TEXT,
  ADD COLUMN "place_provider_id" TEXT;
