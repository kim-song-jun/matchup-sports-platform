-- 어드민 사용자 지표(Task 20261219 P3-2). 새 표 두 개와 날짜 범위 집계용 인덱스 두 개만 더하는 expand 변경이다.
-- 이전 앱 버전은 새 표를 읽지도 쓰지도 않고, 인덱스는 기존 읽기·쓰기 경로를 바꾸지 않는다.

CREATE TABLE IF NOT EXISTS "v1_user_daily_activities" (
    "user_id" TEXT NOT NULL,
    "activity_date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "v1_user_daily_activities_pkey" PRIMARY KEY ("activity_date", "user_id"),
    CONSTRAINT "v1_user_daily_activities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "v1_users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "v1_user_daily_activities_user_id_idx" ON "v1_user_daily_activities"("user_id");

CREATE TABLE IF NOT EXISTS "v1_daily_metrics" (
    "date" DATE NOT NULL,
    "key" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "v1_daily_metrics_pkey" PRIMARY KEY ("date", "key")
);

-- 밤 배치가 하루치 신청·알림을 created_at 범위로 센다. 두 표에는 created_at 으로 시작하는 인덱스가 없었다.
CREATE INDEX IF NOT EXISTS "v1_tournament_registrations_created_at_idx" ON "v1_tournament_registrations"("created_at");
CREATE INDEX IF NOT EXISTS "v1_notifications_created_at_idx" ON "v1_notifications"("created_at");
