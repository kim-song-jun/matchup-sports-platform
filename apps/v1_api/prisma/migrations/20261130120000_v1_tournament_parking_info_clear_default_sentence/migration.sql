-- 20261129090000 dropped the column default but left rows that still hold the old default sentence.
-- Every row whose value is exactly that sentence becomes NULL ("no parking notice"), including the rare row
-- where an operator saved the same sentence on purpose — the two cannot be told apart. Idempotent.
UPDATE "v1_tournaments"
SET "parking_info" = NULL
WHERE "parking_info" = '주차와 입장 동선은 지도에서 확인해요.';
