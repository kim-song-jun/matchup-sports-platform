import { Type } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';

export const ADMIN_METRICS_PERIODS = [7, 30, 90] as const;
export type AdminMetricsPeriod = (typeof ADMIN_METRICS_PERIODS)[number];

/** GET /admin/metrics 쿼리. 기간은 어제까지 며칠을 볼지다. */
export class AdminMetricsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsIn(ADMIN_METRICS_PERIODS)
  days?: AdminMetricsPeriod;
}
