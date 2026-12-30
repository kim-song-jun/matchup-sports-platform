import { Transform, Type } from 'class-transformer';
import { IsDateString, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateIf, ValidateNested } from 'class-validator';
import { TOURNAMENT_GENDER_CATEGORIES, type TournamentGenderCategory } from '../../tournaments/dto/admin-tournament.dto';
import { ScoreboardDisplayOptionsDto } from '../../tournaments/scoreboard-display-options';

/** Full editable settings snapshot. UI-only state is never part of this contract. */
export class UpdateLeagueSettingsDto {
  @IsDateString()
  expectedUpdatedAt!: string;

  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title!: string;

  @IsString()
  @MaxLength(10000)
  rulesText!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  regionId!: string;

  @IsDateString()
  startsOn!: string;

  @IsDateString()
  endsOn!: string;

  @ValidateIf((_object, value) => value !== null)
  @IsDateString()
  registrationDeadlineAt!: string | null;

  /** 총 경기 수 계획. null이면 계획 수를 두지 않는다. */
  @ValidateIf((_object, value) => value !== null && value !== undefined)
  @IsInt()
  @Min(1)
  @Max(500)
  plannedFixtureCount?: number | null;

  /** 생략은 기존 정원 유지, null은 무제한으로 변경한다. */
  @Transform(({ obj }) => obj.maxTeams, { toClassOnly: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  maxTeams?: number | null;

  /** 팀 명단 최소 인원. 생략하면 기존 값을 유지한다. */
  @Transform(({ obj }) => obj.minPlayers, { toClassOnly: true })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(50)
  minPlayers?: number;

  /** 팀 명단 최대 인원. 생략은 기존 유지, null은 제한 없음으로 변경한다. */
  @Transform(({ obj }) => obj.maxPlayers, { toClassOnly: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxPlayers?: number | null;

  /** 한 경기 출전 인원(골키퍼 포함). 생략하면 종목 기본값(축구 11명) 또는 지금 값을 유지한다. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(11)
  lineupMaxPlayers?: number;

  /** 교체 방식. 생략하면 종목 기본값 또는 지금 값을 유지한다. */
  @IsOptional()
  @IsIn(['limited', 'rolling'])
  substitutionMode?: 'limited' | 'rolling';

  /** 'limited'일 때의 교체 횟수. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  maxSubstitutions?: number;

  /** 생략은 기존 성별 유지. 이 화면에는 미지정으로 되돌리는 길을 두지 않는다. */
  @IsOptional()
  @IsIn(TOURNAMENT_GENDER_CATEGORIES, { message: '성별 카테고리가 올바르지 않아요.' })
  genderCategory?: TournamentGenderCategory;

  /**
   * 어드민이 허용한 전광판 표시 항목(standing/fouls/cards/scorers/clock).
   * 생략 = 기존 유지, null = 제한 없음(공개 범위 기본값).
   */
  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsObject({ message: '전광판 표시 항목은 객체 형태여야 해요.' })
  @ValidateNested()
  @Type(() => ScoreboardDisplayOptionsDto)
  scoreboardDisplayOptions?: ScoreboardDisplayOptionsDto | null;
}
