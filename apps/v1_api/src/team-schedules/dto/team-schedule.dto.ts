import { V1ScheduleState, V1ScheduleType, V1ScheduleVisibility } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsTimestampWithOffset } from '../../common/timestamp-with-offset';
import { PlaceFieldsDto } from '../../places/dto/place-fields.dto';

export class ScheduleListQueryDto {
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

  @IsOptional()
  /** INTERNAL 은 저장 종류가 아니라 「팀 내 경기가 만든 일정」을 고르는 값이에요. */
  @IsOptional()
  @IsIn([...Object.values(V1ScheduleType), 'INTERNAL'])
  type?: V1ScheduleType | 'INTERNAL';

  @IsOptional()
  @IsEnum(V1ScheduleState)
  state?: V1ScheduleState;

  /**
   * `sections` = 팀 일정 전체 보기의 순서. 첫 쪽에 아직 안 끝난 예정 전부(가까운 순)와 지난 일정 `limit` 건(최근 순)을 주고,
   * 커서는 지난 일정만 이어 받는다. 안 보내면 시작 시각 순(팀 상세 일정 탭·캘린더).
   */
  @IsOptional()
  @IsIn(['sections'])
  sort?: 'sections';
}

// 매치 ↔ 팀일정 연동(레인 schedule): `type: MATCH`는 TeamMatchesService가 트랜잭션 안에서만 만들 수
// 있다(TeamSchedulesService.create()가 SCHEDULE_MATCH_TYPE_SYSTEM_ONLY로 거부). 이 DTO는 이제
// MATCH 스케줄을 절대 만들지 못하므로 `teamMatchId` 필드는 두지 않는다 — 남겨두면 어떤 값을 넣어도
// 항상 거부만 되는 죽은 입력 경로가 된다.
export class CreateScheduleDto extends PlaceFieldsDto {
  @IsString()
  @MaxLength(120)
  title!: string;

  @IsEnum(V1ScheduleType)
  type!: V1ScheduleType;

  @IsDateString()
  startAt!: string;

  @IsDateString()
  endAt!: string;

  @IsString()
  @MaxLength(64)
  timezone!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  capacity?: number;

  @IsOptional()
  @IsDateString()
  rsvpDeadlineAt?: string;

  @IsOptional()
  @IsEnum(V1ScheduleVisibility)
  visibility?: V1ScheduleVisibility;
}

export class UpdateScheduleDto extends PlaceFieldsDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;

  /** 훈련↔이벤트만 바꿔요. MATCH 는 팀매치가 만드는 종류라 받지 않아요. */
  @IsOptional()
  @IsIn([V1ScheduleType.TRAINING, V1ScheduleType.EVENT])
  type?: 'TRAINING' | 'EVENT';

  @IsOptional()
  @IsDateString()
  startAt?: string;

  @IsOptional()
  @IsDateString()
  endAt?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  capacity?: number | null;

  /**
   * CP1 fix: the type is explicitly `string | null` because `null` and "omitted" are two
   * different, meaningful signals TeamSchedulesService.update() must distinguish — omitted means
   * "leave the existing rsvpDeadlineAt unchanged", `null` means "explicitly clear it to SQL NULL".
   * `@IsOptional()` already skips `@IsDateString()` for both `undefined` and `null` (that is
   * exactly what makes `null` a valid explicit-clear value here, not a validation bug) — a real,
   * non-null value is still required to pass `@IsDateString()`.
   */
  @IsOptional()
  @IsDateString()
  rsvpDeadlineAt?: string | null;

  @IsOptional()
  @IsEnum(V1ScheduleVisibility)
  visibility?: V1ScheduleVisibility;
}
