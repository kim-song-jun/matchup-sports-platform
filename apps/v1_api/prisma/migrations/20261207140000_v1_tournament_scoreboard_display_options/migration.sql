-- 어드민이 대회·리그별 전광판에서 허용할 표시 항목(standing/fouls/cards/scorers/clock)을 저장한다.
-- NULL = 별도 제한 없음(대회가 공개·지원하는 항목 전체 허용).
-- 순수 additive(IF NOT EXISTS, nullable) — 백필·테이블 재작성 없음.
ALTER TABLE "v1_tournaments"
  ADD COLUMN IF NOT EXISTS "scoreboard_display_options" JSONB;
