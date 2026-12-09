ALTER TABLE "v1_tournaments" ADD COLUMN "final_ranking_limit" INTEGER CHECK ("final_ranking_limit" > 0);
