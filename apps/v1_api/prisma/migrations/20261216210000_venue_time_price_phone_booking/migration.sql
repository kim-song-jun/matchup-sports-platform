-- 시간대별 대관료: 비어 있으면 코트의 기본 대관료를 쓴다.
ALTER TABLE "v1_venue_open_times" ADD COLUMN "price_won" INTEGER;
ALTER TABLE "v1_venue_open_times"
  ADD CONSTRAINT "v1_venue_open_times_price" CHECK ("price_won" IS NULL OR "price_won" >= 0);

-- 전화 예약: 구장이 직접 넣는 예약. 회원 대신 이름을 남긴다.
CREATE TYPE "V1VenueBookingSource" AS ENUM ('app', 'phone');
ALTER TABLE "v1_venue_bookings"
  ADD COLUMN "source" "V1VenueBookingSource" NOT NULL DEFAULT 'app',
  ADD COLUMN "guest_name" TEXT,
  ADD COLUMN "guest_phone" TEXT,
  ADD COLUMN "memo" TEXT,
  ADD COLUMN "series_id" TEXT,
  ALTER COLUMN "booker_user_id" DROP NOT NULL;
CREATE INDEX "v1_venue_bookings_series_id_idx" ON "v1_venue_bookings"("series_id");
ALTER TABLE "v1_venue_bookings"
  ADD CONSTRAINT "v1_venue_bookings_who" CHECK (
    ("source" = 'app' AND "booker_user_id" IS NOT NULL AND "guest_name" IS NULL)
    OR ("source" = 'phone' AND "booker_user_id" IS NULL AND "guest_name" IS NOT NULL AND "amount_won" = 0)
  );
