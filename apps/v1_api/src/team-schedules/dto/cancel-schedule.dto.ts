import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Min, MaxLength, MinLength } from 'class-validator';

export class CancelScheduleDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  cancelReason!: string;

  /** 취소하면서 팀 일정 목록에서도 숨긴다. */
  @IsOptional()
  @IsBoolean()
  hide?: boolean;
}
