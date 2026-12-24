-- 참석 응답을 누가 정했는지. 기존 행은 모두 본인 응답(SELF)으로 본다.
CREATE TYPE "V1AttendanceSource" AS ENUM ('SELF', 'MANAGER');
ALTER TABLE "v1_schedule_attendance" ADD COLUMN "source" "V1AttendanceSource" NOT NULL DEFAULT 'SELF';
