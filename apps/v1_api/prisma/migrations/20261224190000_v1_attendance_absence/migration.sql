-- 결장 기간 자동 불참: 어느 결장으로 빠졌는지와, 결장을 취소하면 돌아갈 원래 응답을 응답 행에 함께 둔다.
ALTER TYPE "V1AttendanceSource" ADD VALUE 'ABSENCE';

ALTER TABLE "v1_schedule_attendance"
  ADD COLUMN "absence_id" TEXT,
  ADD COLUMN "before_absence_status" "V1AttendanceStatus",
  ADD COLUMN "before_absence_source" "V1AttendanceSource";

CREATE INDEX "v1_schedule_attendance_absence_id_idx" ON "v1_schedule_attendance"("absence_id");

ALTER TABLE "v1_schedule_attendance"
  ADD CONSTRAINT "v1_schedule_attendance_absence_fk" FOREIGN KEY ("absence_id") REFERENCES "v1_team_member_unavailabilities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
