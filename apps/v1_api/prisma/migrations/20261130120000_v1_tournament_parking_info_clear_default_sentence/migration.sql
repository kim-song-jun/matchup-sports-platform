-- 20261129090000 dropped the column default but left rows that still hold the old default sentence.
-- Those rows were never written by an operator, so they become NULL ("no parking notice"). Idempotent.
UPDATE "v1_tournaments"
SET "parking_info" = NULL
WHERE "parking_info" = '주차와 입장 동선은 지도에서 확인해요.';
