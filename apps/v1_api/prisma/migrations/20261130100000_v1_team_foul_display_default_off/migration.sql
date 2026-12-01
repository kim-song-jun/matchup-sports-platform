-- 관전 화면 팀 파울 표시의 기본값을 "보여 줌(TRUE)" 에서 "보여주지 않음(FALSE)" 으로 바꾼다.
--
-- 새로 만드는 대회·리그만 영향을 받는다. 이미 있는 행의 값은 건드리지 않는다(백필 없음) —
-- 운영자가 이미 켜 둔 곳이 갑자기 꺼지지 않게 하려는 것이다. 컬럼은 NOT NULL 그대로다.
-- ALTER ... SET DEFAULT 는 메타데이터만 바꿔 테이블을 다시 쓰지 않고 몇 번을 돌려도 같은 결과다.
ALTER TABLE "v1_tournaments"
  ALTER COLUMN "show_team_fouls" SET DEFAULT FALSE;
