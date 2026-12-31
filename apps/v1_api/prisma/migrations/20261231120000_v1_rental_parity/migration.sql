-- AlterTable
ALTER TABLE "v1_teams" ADD COLUMN     "home_venue_id" TEXT;

-- AlterTable
ALTER TABLE "v1_venues" ADD COLUMN     "ad_ends_at" TIMESTAMP(3),
ADD COLUMN     "ad_requested_at" TIMESTAMP(3),
ADD COLUMN     "ad_requested_days" INTEGER,
ADD COLUMN     "ad_starts_at" TIMESTAMP(3),
ADD COLUMN     "nearby_parking" TEXT,
ADD COLUMN     "nearby_station" TEXT;

-- CreateTable
CREATE TABLE "v1_venue_reviews" (
    "id" TEXT NOT NULL,
    "venue_id" TEXT NOT NULL,
    "booking_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "tags" TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "v1_venue_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "v1_venue_reviews_booking_id_key" ON "v1_venue_reviews"("booking_id");

-- CreateIndex
CREATE INDEX "v1_venue_reviews_venue_id_idx" ON "v1_venue_reviews"("venue_id");

-- CreateIndex
CREATE INDEX "v1_venue_reviews_user_id_idx" ON "v1_venue_reviews"("user_id");

-- CreateIndex
CREATE INDEX "v1_teams_home_venue_id_idx" ON "v1_teams"("home_venue_id");

-- AddForeignKey
ALTER TABLE "v1_teams" ADD CONSTRAINT "v1_teams_home_venue_id_fkey" FOREIGN KEY ("home_venue_id") REFERENCES "v1_venues"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_reviews" ADD CONSTRAINT "v1_venue_reviews_venue_id_fkey" FOREIGN KEY ("venue_id") REFERENCES "v1_venues"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_reviews" ADD CONSTRAINT "v1_venue_reviews_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "v1_venue_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "v1_venue_reviews" ADD CONSTRAINT "v1_venue_reviews_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "v1_users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

