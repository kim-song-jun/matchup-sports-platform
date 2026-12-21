-- 대회 수상 기록에 수상 당시의 팀 id 를 남긴다. 지금까지는 팀 이름 문자열(team_name)만 있어서, 팀이 개명하면
-- 내 활동 기록의 「팀 필터」에서 옛 수상이 빠졌다.
-- 확장(expand-only)이다. 컬럼은 NULL 허용이고, 이전 앱 버전은 이 컬럼을 읽지도 쓰지도 않는다.
-- 컬럼·인덱스는 다시 돌려도 같은 결과가 나오도록(IF NOT EXISTS) 쓰고, 외래키는 expand-contract 게이트가
-- 증명할 수 있는 평범한 ADD CONSTRAINT 한 문장으로 둔다(migrate deploy 는 이 파일을 한 번만 적용한다).
ALTER TABLE "v1_tournament_awards" ADD COLUMN IF NOT EXISTS "team_id" TEXT;

CREATE INDEX IF NOT EXISTS "v1_tournament_awards_team_id_idx" ON "v1_tournament_awards"("team_id");

ALTER TABLE "v1_tournament_awards" ADD CONSTRAINT "v1_tournament_awards_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 기존 수상 행은 채우지 않는다(NULL). 조회는 team_id 가 비어 있는 행에만 team_name 과 팀의 지금 이름을 비교해 대신한다 —
-- 이 컬럼이 생긴 뒤 저장되는 수상부터 team_id 가 채워진다(수상 저장은 매번 전체 교체라 다시 저장하면 채워진다).
