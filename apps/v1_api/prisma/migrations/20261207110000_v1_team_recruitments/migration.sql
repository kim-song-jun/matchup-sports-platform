-- 팀장·매니저가 켜는 '팀원 모집'(팀당 한 행). 새 테이블만 만들고 기존 행은 건드리지 않는다.
CREATE TABLE "v1_team_recruitments" (
    "id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "positions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "message" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "reminder_sent_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "closed_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "v1_team_recruitments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "v1_team_recruitments_team_id_key" ON "v1_team_recruitments"("team_id");

CREATE INDEX "v1_team_recruitments_closed_at_ends_at_idx" ON "v1_team_recruitments"("closed_at", "ends_at");

ALTER TABLE "v1_team_recruitments" ADD CONSTRAINT "v1_team_recruitments_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
