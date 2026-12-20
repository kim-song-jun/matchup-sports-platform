import { Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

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
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  // `scheduled` is only what has not ended yet; `past` is what ended but is still SCHEDULED (waiting for the game result).
  @IsOptional()
  @IsIn(['scheduled', 'past', 'cancelled', 'completed'])
  status?: 'scheduled' | 'past' | 'cancelled' | 'completed';
}
