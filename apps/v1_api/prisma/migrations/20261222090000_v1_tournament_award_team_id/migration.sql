-- 대회 수상 기록에 수상 당시의 팀 id 를 남긴다. 지금까지는 팀 이름 문자열(team_name)만 있어서, 팀이 개명하면
-- 내 활동 기록의 「팀 필터」에서 옛 수상이 빠졌다.
-- 확장(expand-only)이다. 컬럼은 NULL 허용이고, 이전 앱 버전은 이 컬럼을 읽지도 쓰지도 않는다.
-- 모든 문장은 다시 돌려도 같은 결과가 나오도록(idempotent) 가드를 둔다.
ALTER TABLE "v1_tournament_awards" ADD COLUMN IF NOT EXISTS "team_id" TEXT;

CREATE INDEX IF NOT EXISTS "v1_tournament_awards_team_id_idx" ON "v1_tournament_awards"("team_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'v1_tournament_awards_team_id_fkey'
  ) THEN
    ALTER TABLE "v1_tournament_awards"
      ADD CONSTRAINT "v1_tournament_awards_team_id_fkey"
      FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- 기존 수상 행 채우기: 수상자(recipient_user_id)가 그 대회의 확정(confirmed) 명단에서 **딱 한 팀**에 속할 때만 그 팀으로 정한다.
-- 두 팀 이상에 걸쳐 있거나 명단에서 찾을 수 없으면 NULL 로 두고, 조회 쪽이 team_name 비교로 대신한다(추측하지 않는다).
-- 수상 저장 경로도 같은 확정 명단으로 수상자를 확인하므로 같은 기준이다.
UPDATE "v1_tournament_awards" AS a
SET "team_id" = m."team_id"
FROM (
  SELECT r."tournament_id", p."user_id", MIN(r."team_id") AS "team_id"
  FROM "v1_tournament_registrations" r
  JOIN "v1_tournament_players" p ON p."registration_id" = r."id" AND p."removed_at" IS NULL
  WHERE r."status" = 'confirmed'
  GROUP BY r."tournament_id", p."user_id"
  HAVING COUNT(DISTINCT r."team_id") = 1
) AS m
WHERE a."team_id" IS NULL
  AND a."recipient_user_id" IS NOT NULL
  AND a."tournament_id" = m."tournament_id"
  AND a."recipient_user_id" = m."user_id";
