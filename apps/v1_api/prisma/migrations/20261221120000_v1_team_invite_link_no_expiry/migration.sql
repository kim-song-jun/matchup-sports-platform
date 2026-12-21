-- 팀 초대 링크의 만료를 없앤다(expires_at null = 만료 없음). 칼럼 제약을 푸는 additive 변경이다.
ALTER TABLE "v1_team_invite_links" ALTER COLUMN "expires_at" DROP NOT NULL;

-- 이미 발급돼 단톡방에 올라간 살아 있는 링크도 만료 없음으로 바꾼다. 밀려난(revoked) 행의 날짜는 기록이라 남긴다.
UPDATE "v1_team_invite_links" SET "expires_at" = NULL WHERE "revoked_at" IS NULL AND "expires_at" IS NOT NULL;
