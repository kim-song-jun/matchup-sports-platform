import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { IsTimestampWithOffset } from '../../common/timestamp-with-offset';

export class MyScheduleQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsTimestampWithOffset()
  from?: string;

  @IsOptional()
  @IsTimestampWithOffset()
  to?: string;

  // `scheduled` is only what has not ended yet; `past` is what ended but is still SCHEDULED (a game waiting for its result, or a team-direct schedule before auto-complete).
  @IsOptional()
  @IsIn(['scheduled', 'past', 'cancelled', 'completed'])
  status?: 'scheduled' | 'past' | 'cancelled' | 'completed';
}
