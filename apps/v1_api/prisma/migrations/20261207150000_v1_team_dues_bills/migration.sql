-- 팀 회비 월 납부(회비 PR②). 청구 항목(팀·달마다 월 회비 한 건, 금액은 만든 때 값으로 고정)과 사람별 납부 행.
-- 회비 관리를 시작한 팀에서 조회할 때 그 달 청구가 없으면 만든다(백필 없음). 새 테이블만 만드는 확장 변경이라 기존 읽기 경로에 영향이 없다.
-- CreateEnum
CREATE TYPE "V1TeamDuesChargeKind" AS ENUM ('monthly');

-- CreateEnum
CREATE TYPE "V1TeamDuesBillStatus" AS ENUM ('unpaid', 'reported', 'paid');

-- CreateTable
CREATE TABLE "v1_team_dues_charges" (
    "id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "kind" "V1TeamDuesChargeKind" NOT NULL DEFAULT 'monthly',
    "period" CHAR(7) NOT NULL,
    "amount" INTEGER NOT NULL,
    "due_date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "v1_team_dues_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "v1_team_dues_bills" (
    "id" TEXT NOT NULL,
    "charge_id" TEXT NOT NULL,
    "team_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" "V1TeamDuesBillStatus" NOT NULL DEFAULT 'unpaid',
    "reported_at" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "confirmed_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "v1_team_dues_bills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "v1_team_dues_charges_team_id_kind_period_key" ON "v1_team_dues_charges"("team_id", "kind", "period");

-- CreateIndex
CREATE INDEX "v1_team_dues_bills_team_id_user_id_idx" ON "v1_team_dues_bills"("team_id", "user_id");

-- CreateIndex
CREATE INDEX "v1_team_dues_bills_user_id_idx" ON "v1_team_dues_bills"("user_id");

-- CreateIndex
CREATE INDEX "v1_team_dues_bills_confirmed_by_user_id_idx" ON "v1_team_dues_bills"("confirmed_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "v1_team_dues_bills_charge_id_user_id_key" ON "v1_team_dues_bills"("charge_id", "user_id");

-- AddForeignKey
ALTER TABLE "v1_team_dues_charges" ADD CONSTRAINT "v1_team_dues_charges_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_team_dues_bills" ADD CONSTRAINT "v1_team_dues_bills_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "v1_team_dues_charges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_team_dues_bills" ADD CONSTRAINT "v1_team_dues_bills_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "v1_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_team_dues_bills" ADD CONSTRAINT "v1_team_dues_bills_confirmed_by_user_id_fkey" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "v1_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
