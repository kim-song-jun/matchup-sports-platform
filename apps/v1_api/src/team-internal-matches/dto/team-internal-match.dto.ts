import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PlaceFieldsDto } from '../../places/dto/place-fields.dto';

export const TEAM_INTERNAL_MAX_PLAYERS = 60;
export const TEAM_INTERNAL_MAX_SIDES = 4;

export class InternalMatchListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class InternalMatchPreviewDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(TEAM_INTERNAL_MAX_PLAYERS)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  userIds!: string[];

  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(TEAM_INTERNAL_MAX_SIDES)
  teamCount!: number;

  /** 같은 값이면 같은 편성. 생략하면 0, "다시 뽑기"는 다른 값을 보낸다. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(4294967295)
  seed?: number;
}

export class InternalMatchSideInputDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(TEAM_INTERNAL_MAX_PLAYERS)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  userIds!: string[];
}

export class CreateInternalMatchDto extends PlaceFieldsDto {
  @IsDateString()
  playedAt!: string;

  /** 배열 순서가 곧 1팀·2팀… 이다. */
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(TEAM_INTERNAL_MAX_SIDES)
  @ValidateNested({ each: true })
  @Type(() => InternalMatchSideInputDto)
  sides!: InternalMatchSideInputDto[];
}

/** 참석 투표 열기. 팀 수는 묻지 않는다 — 마감하고 팀을 짤 때 정한다. */
export class OpenInternalMatchVoteDto extends PlaceFieldsDto {
  /** 경기 시작 시각. */
  @IsDateString()
  playedAt!: string;

  /** 참석 응답 마감. 경기 시작보다 앞이어야 한다. */
  @IsDateString()
  rsvpDeadlineAt!: string;
}

/** 투표 중인 경기의 시작 시각·응답 마감 고치기. 보낸 값만 바꾸고, 하나는 꼭 있어야 한다. */
export class UpdateInternalMatchVoteDto extends PlaceFieldsDto {
  @IsOptional()
  @IsDateString()
  playedAt?: string;

  @IsOptional()
  @IsDateString()
  rsvpDeadlineAt?: string;
}

/** 투표를 마감하고 팀 편성을 확정한다. 배열 순서가 곧 1팀·2팀… 이다. */
export class FormInternalMatchDto {
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(TEAM_INTERNAL_MAX_SIDES)
  @ValidateNested({ each: true })
  @Type(() => InternalMatchSideInputDto)
  sides!: InternalMatchSideInputDto[];
}

export class InternalMatchGoalInputDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(TEAM_INTERNAL_MAX_SIDES)
  sideNumber!: number;

  @IsString()
  @MaxLength(64)
  scorerUserId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  assistUserId?: string;
}

export class RecordInternalMatchResultDto {
  /** sides 와 같은 순서(1팀, 2팀…)의 점수. */
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(TEAM_INTERNAL_MAX_SIDES)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(99, { each: true })
  scores!: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => InternalMatchGoalInputDto)
  goals?: InternalMatchGoalInputDto[];
}

/** `placeName: ''`·null = 장소 미정으로 되돌리기. */
export class UpdateInternalMatchPlaceDto extends PlaceFieldsDto {}
