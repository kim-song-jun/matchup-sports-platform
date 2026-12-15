-- CreateEnum
CREATE TYPE "V1VenueStatus" AS ENUM ('draft', 'published');

-- CreateEnum
CREATE TYPE "V1VenueBookingMode" AS ENUM ('instant', 'approval');

-- CreateEnum
CREATE TYPE "V1VenueFloor" AS ENUM ('artificial_turf', 'urethane');

-- CreateEnum
CREATE TYPE "V1VenueOpenTimeKind" AS ENUM ('weekly', 'date');

-- CreateEnum
CREATE TYPE "V1VenueBookingStatus" AS ENUM ('waiting', 'requested', 'awaiting_payment', 'confirmed', 'rejected', 'expired', 'cancelled');

-- CreateTable
CREATE TABLE "v1_venues" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "address" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "place_provider" TEXT,
    "place_provider_id" TEXT,
    "photo_urls" TEXT[],
    "parking_spaces" INTEGER,
    "parking_fee" TEXT,
    "parking_note" TEXT,
    "amenities" TEXT[],
    "usage_rules" TEXT[],
    "info_checked_on" DATE,
    "discount_24h_percent" INTEGER NOT NULL DEFAULT 0,
    "discount_6h_percent" INTEGER NOT NULL DEFAULT 0,
    "min_price_won" INTEGER,
    "discount_excluded_hours" INTEGER[],
    "owner_user_id" TEXT,
    "status" "V1VenueStatus" NOT NULL DEFAULT 'draft',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "v1_venues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "v1_venue_courts" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "size_label" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "indoor" BOOLEAN NOT NULL DEFAULT false,
    "floor" "V1VenueFloor" NOT NULL DEFAULT 'artificial_turf',
    "slot_minutes" INTEGER NOT NULL DEFAULT 120,
    "price_won" INTEGER NOT NULL,
    "booking_mode" "V1VenueBookingMode" NOT NULL DEFAULT 'approval',
    "discount_enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "v1_venue_courts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "v1_venue_open_times" (
    "id" TEXT NOT NULL,
    "court_id" TEXT NOT NULL,
    "kind" "V1VenueOpenTimeKind" NOT NULL,
    "weekday" INTEGER,
    "date" DATE,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "valid_from" DATE,
    "valid_until" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "v1_venue_open_times_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "v1_venue_bookings" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "court_id" TEXT NOT NULL,
    "booker_user_id" TEXT NOT NULL,
    "team_id" TEXT,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "status" "V1VenueBookingStatus" NOT NULL,
    "base_amount_won" INTEGER NOT NULL,
    "discount_percent" INTEGER NOT NULL DEFAULT 0,
    "amount_won" INTEGER NOT NULL,
    "payment_method" TEXT,
    "respond_by_at" TIMESTAMP(3),
    "pay_by_at" TIMESTAMP(3),
    "overlap_notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "v1_venue_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "v1_venues_status_deleted_at_idx" ON "v1_venues"("status", "deleted_at");

-- CreateIndex
CREATE INDEX "v1_venues_owner_user_id_idx" ON "v1_venues"("owner_user_id");

-- CreateIndex
CREATE INDEX "v1_venue_courts_venue_id_deleted_at_idx" ON "v1_venue_courts"("venue_id", "deleted_at");

-- CreateIndex
CREATE INDEX "v1_venue_open_times_court_id_deleted_at_idx" ON "v1_venue_open_times"("court_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "v1_venue_bookings_seq_key" ON "v1_venue_bookings"("seq");

-- CreateIndex
CREATE INDEX "v1_venue_bookings_court_id_starts_at_idx" ON "v1_venue_bookings"("court_id", "starts_at");

-- CreateIndex
CREATE INDEX "v1_venue_bookings_status_starts_at_idx" ON "v1_venue_bookings"("status", "starts_at");

-- CreateIndex
CREATE INDEX "v1_venue_bookings_booker_user_id_idx" ON "v1_venue_bookings"("booker_user_id");

-- AddForeignKey
ALTER TABLE "v1_venues" ADD CONSTRAINT "v1_venues_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "v1_users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_courts" ADD CONSTRAINT "v1_venue_courts_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "v1_venues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_open_times" ADD CONSTRAINT "v1_venue_open_times_court_id_fkey" FOREIGN KEY ("court_id") REFERENCES "v1_venue_courts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_bookings" ADD CONSTRAINT "v1_venue_bookings_court_id_fkey" FOREIGN KEY ("court_id") REFERENCES "v1_venue_courts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_bookings" ADD CONSTRAINT "v1_venue_bookings_booker_user_id_fkey" FOREIGN KEY ("booker_user_id") REFERENCES "v1_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_bookings" ADD CONSTRAINT "v1_venue_bookings_team_id_fkey" FOREIGN KEY ("team_id") REFERENCES "v1_teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- 값 범위는 서버가 먼저 거르지만, 직접 SQL로 넣어도 이상한 값이 못 들어오게 DB에서도 막는다.
ALTER TABLE "v1_venues"
  ADD CONSTRAINT "v1_venues_discount_range" CHECK (
    "discount_24h_percent" BETWEEN 0 AND 100 AND "discount_6h_percent" BETWEEN 0 AND 100
  );
ALTER TABLE "v1_venue_courts"
  ADD CONSTRAINT "v1_venue_courts_price_slot" CHECK ("price_won" >= 0 AND "slot_minutes" > 0);
ALTER TABLE "v1_venue_open_times"
  ADD CONSTRAINT "v1_venue_open_times_shape" CHECK (
    "start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute"
    AND (("kind" = 'weekly' AND "weekday" BETWEEN 0 AND 6 AND "date" IS NULL)
      OR ("kind" = 'date' AND "date" IS NOT NULL AND "weekday" IS NULL))
  );
ALTER TABLE "v1_venue_bookings"
  ADD CONSTRAINT "v1_venue_bookings_time_order" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "v1_venue_bookings_amount" CHECK ("amount_won" >= 0 AND "amount_won" <= "base_amount_won");
