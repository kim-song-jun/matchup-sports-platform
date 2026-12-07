-- 팀 회비 관리 설정(팀당 하나). 「회비 관리 시작하기」로만 생긴다 — 기존 팀에는 행이 없고(백필 없음), 없으면 회비 관리 전이다.
-- 새 테이블만 만드는 확장 변경이라 기존 데이터와 읽기 경로에 영향이 없다.
-- CreateTable
CREATE TABLE "v1_team_dues_settings" (
    "id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "monthly_amount" INTEGER NOT NULL,
    "due_day" INTEGER NOT NULL,
    "bank_name" TEXT NOT NULL,
    "account_number" TEXT NOT NULL,
    "account_holder" TEXT NOT NULL,
    "opening_balance" INTEGER NOT NULL,
    "treasurer_user_id" TEXT,
    "first_period" CHAR(7) NOT NULL,
    "started_by_user_id" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "v1_team_dues_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "v1_team_dues_settings_team_id_key" ON "v1_team_dues_settings"("team_id");

-- CreateIndex
CREATE INDEX "v1_team_dues_settings_treasurer_user_id_idx" ON "v1_team_dues_settings"("treasurer_user_id");

-- CreateIndex
CREATE INDEX "v1_team_dues_settings_started_by_user_id_idx" ON "v1_team_dues_settings"("started_by_user_id");

-- AddForeignKey
ALTER TABLE "v1_team_dues_settings" ADD CONSTRAINT "v1_team_dues_settings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_team_dues_settings" ADD CONSTRAINT "v1_team_dues_settings_treasurer_user_id_fkey" FOREIGN KEY ("treasurer_user_id") REFERENCES "v1_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_team_dues_settings" ADD CONSTRAINT "v1_team_dues_settings_started_by_user_id_fkey" FOREIGN KEY ("started_by_user_id") REFERENCES "v1_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

