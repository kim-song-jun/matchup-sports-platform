-- 팀 초대 링크의 만료를 없앤다(expires_at null = 만료 없음). 칼럼 제약을 푸는 additive 변경이다.
ALTER TABLE "v1_team_invite_links" ALTER COLUMN "expires_at" DROP NOT NULL;

-- 이미 발급돼 단톡방에 올라간 살아 있는 링크(밀려나지 않았고 아직 만료되지 않은 것)만 만료 없음으로 바꾼다.
-- 밀려난(revoked) 행과 이미 만료된 행은 날짜를 그대로 둔다. 만료된 옛 링크가 되살아나면 안 된다.
UPDATE "v1_team_invite_links" SET "expires_at" = NULL WHERE "revoked_at" IS NULL AND "expires_at" > NOW();
