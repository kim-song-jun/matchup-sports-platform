import { Type } from 'class-transformer';
import { V1TournamentGroupPhase } from '@prisma/client';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

export class TournamentPeriodSettingDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  durationMinutes!: number;
}

export class MatchDeciderDto {
  /** `[]` 연장 없음, 값 1개 단판, 2개 연장 전·후반. */
  @IsArray()
  @ArrayMaxSize(2)
  @IsInt({ each: true })
  @Min(1, { each: true })
  extraTimeMinutes!: number[];

  @IsInt()
  @Min(1)
  @Max(11)
  shootoutKicks!: number;

  /** 정규 리그만 — 동점이면 승부를 가린다. */
  @IsOptional()
  @IsBoolean()
  decideDraws?: boolean;

  /** 정규 리그만 — 승부차기 승리 승점(2: 승 2·패 1, 3: 승 3·패 0). */
  @IsOptional()
  @IsIn([2, 3])
  shootoutWinPoints?: 2 | 3;
}

export class UpdateTournamentPeriodSettingsDto {
  /** 대회·리그 기본값에만 함께 보낸다. 없으면 지금 연장·승부차기 설정을 그대로 둔다. */
  @IsOptional()
  @ValidateNested()
  @Type(() => MatchDeciderDto)
  decider?: MatchDeciderDto;

  /** Stable composition keys, distinct from the legacy round/phase setting. */
  @IsOptional() @IsString() @IsNotEmpty() stageKey?: string;
  @IsOptional() @IsString() @IsNotEmpty() poolKey?: string;
  @IsString()
  expectedVersion!: string;

  /** 없으면 대회 기본값, 있으면 해당 단계 재정의만 바꾼다. */
  @IsOptional()
  @IsEnum(V1TournamentGroupPhase)
  phase?: V1TournamentGroupPhase;

  /** 조별리그 조 하나의 재정의만 바꾼다. phase·teamMatchId 와 함께 쓸 수 없다. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  groupId?: string;

  /** 시작 전 경기 하나의 재정의만 바꾼다. phase·groupId 와 함께 쓸 수 없다. */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  teamMatchId?: string;

  /** 단계·조·경기 재정의를 지우고 위 설정을 다시 상속한다. 기본값 수정에는 사용할 수 없다. */
  @IsOptional()
  @IsBoolean()
  inheritDefault?: boolean;

  @ValidateIf((value: UpdateTournamentPeriodSettingsDto) => value.inheritDefault !== true)
  @ValidateNested({ each: true })
  @Type(() => TournamentPeriodSettingDto)
  @IsArray()
  @ArrayMinSize(1)
  periods?: TournamentPeriodSettingDto[];
}
