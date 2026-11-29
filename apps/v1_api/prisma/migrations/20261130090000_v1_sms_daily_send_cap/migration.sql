-- Additive only: one new table and one enum. Old application versions never touch them.
-- CreateEnum
CREATE TYPE "V1SmsSendCapScope" AS ENUM ('phone', 'ip');

-- CreateTable
CREATE TABLE "v1_sms_daily_send_counts" (
    "scope" "V1SmsSendCapScope" NOT NULL,
    "key_hash" TEXT NOT NULL,
    "kst_date" DATE NOT NULL,
    "send_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "v1_sms_daily_send_counts_pkey" PRIMARY KEY ("scope","key_hash","kst_date")
);

-- CreateIndex
CREATE INDEX "v1_sms_daily_send_counts_kst_date_idx" ON "v1_sms_daily_send_counts"("kst_date");
