import { Transform, Type } from 'class-transformer';
import { queryBoolean } from '../../common/query-boolean';
import { IsISO8601, Matches, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export class MatchesQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  query?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  levelCodes?: string;

  @IsOptional()
  @IsUUID()
  sportId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  regionId?: string;

  @IsOptional()
  @IsIn(['성별 무관', '남', '여', '무관'])
  genderRule?: '성별 무관' | '남' | '여' | '무관';

  @IsOptional()
  @IsIn(['recruiting', 'closed', 'completed', 'cancelled', 'expired'])
  status?: 'recruiting' | 'closed' | 'completed' | 'cancelled' | 'expired';

  @IsOptional()
  @IsIn(['recommended', 'latest', 'starts_at', 'deadline'])
  sort?: 'recommended' | 'latest' | 'starts_at' | 'deadline';

  /**
   * 이 지역(시/도면 하위 구/군 포함)의 경기를 **각 상태 묶음 안에서** 먼저 보여 준다. 걸러 내지 않고, 묶음 순서와 `sort` 는 그대로다.
   * 사용자의 활동 지역은 서버가 읽지 않고 호출한 쪽이 명시한다(같은 주소가 같은 결과를 내고 캐시가 섞이지 않는다).
   * 더 보기 커서는 같은 값으로 이어 읽어야 순서가 맞는다.
   */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  preferRegionId?: string;

  @IsOptional()
  @IsIn(['card', 'compact'])
  view?: 'card' | 'compact';

  /** 이 KST 날짜(YYYY-MM-DD)에 시작하는 경기만. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  date?: string;

  /** `date` 와 함께 — 그 날 이 시(KST) 이후에 시작하는 경기만. `date` 없이 보내면 무시한다. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(23)
  fromHour?: number;

  /** 오늘(KST) 시작하는 경기만. 첫 페이지 `facets.today` 는 다른 필터는 그대로 두고 이 토글을 켠 건수다. */
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  today?: boolean;

  /** 지금 신청할 수 있는 모집 중 경기만. 첫 페이지 `facets.recruiting` 은 다른 필터는 그대로 두고 이 토글을 켠 건수다. */
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  recruitingOnly?: boolean;

  /** `true` 이고 첫 페이지(커서 없음)일 때만 `pageInfo.totalCount` 와 `facets` 를 계산해 싣는다. 폴링·부가 조회는 생략한다. */
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  includeFacets?: boolean;
}

export class MyMatchesQueryDto {
  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsIn(['joined', 'created'])
  mode?: 'joined' | 'created';

  /** `mode=joined` 에서 호스트가 승인을 취소한 매치도 최근 30일간 함께 돌려준다. 이력 화면만 켠다. */
  @IsOptional()
  @Transform(queryBoolean)
  @IsBoolean()
  includeRemoved?: boolean;
}
