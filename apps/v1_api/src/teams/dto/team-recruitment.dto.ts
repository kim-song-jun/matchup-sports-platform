import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { RECRUITMENT_AGE_GROUPS, type RecruitingSort, type RecruitmentAgeGroup } from '../team-recruitment';

/**
 * 모집 시작·저장 입력. 포지션 코드가 그 종목 프리셋에 있는지, 한 줄 소개가 한 줄·40자 안인지, 기간이 오늘부터 30일 안인지는
 * 서비스가 검사한다(종목·오늘 날짜를 알아야 하고, 글자 수는 이모지를 한 글자로 센다).
 */
export class SaveTeamRecruitmentDto {
  /** 구하는 포지션 코드. 빈 배열은 '포지션 무관'이다. */
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  positions!: string[];

  /**
   * 구하는 나이대 코드. 빈 배열은 '나이 무관'이다. 보내지 않으면 시작할 때는 '나이 무관', 고칠 때는 그대로 둔다
   * (나이대가 없던 예전 화면이 고쳐도 지워지지 않게).
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  ageGroups?: string[];

  /** 구하는 성별. 'any' 는 '성별 무관'이다. 보내지 않으면 나이대처럼 시작할 때는 무관, 고칠 때는 그대로 둔다. */
  @IsOptional()
  @IsIn(['any', 'male', 'female'])
  gender?: 'any' | 'male' | 'female';

  /** 한 줄 소개. 필수다 — 비우면 서비스가 VALIDATION_FAILED 로 거절한다. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  message?: string | null;

  /** 모집 시작일(KST 'YYYY-MM-DD'). 오늘 이후. 이미 시작한 모집을 고칠 때는 지금 시작일 그대로 보낸다. */
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  /** 모집 마감일(KST 'YYYY-MM-DD', 그날 끝까지). 시작일부터 30일 안. */
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate!: string;
}

export class RecruitingTeamsQueryDto {
  /** 팀 목록과 같은 검색어·성별 조건·레벨 — '모집 중'만 보면서도 팀 목록 필터가 그대로 걸린다. */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  query?: string;

  @IsOptional()
  @IsIn(['성별 무관', '남', '여', '무관'])
  genderRule?: '성별 무관' | '남' | '여' | '무관';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  levelCodes?: string;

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
  @IsUUID()
  sportId?: string;

  /** 시/도를 고르면 하위 구/군 팀도 담는다(팀 목록과 같은 판정). */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  regionId?: string;

  /** 구하는 포지션(쉼표로 여러 개). 고른 포지션을 구하는 팀과 '포지션 무관' 팀이 남는다. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  positions?: string;

  /** `within_7_days` 면 7일 안에 끝나는 모집만. */
  @IsOptional()
  @IsIn(['within_7_days'])
  deadline?: 'within_7_days';

  @IsOptional()
  @IsIn(['my_position', 'ending_soon', 'recent'])
  sort?: RecruitingSort;

  /**
   * 내 주 포지션 코드(쉼표로 종목별 여러 개). `sort=my_position` 에서 이 포지션을 구하는 팀이 앞에 오고, 항목의
   * `recruitment.myPositionMatch` 가 이 값으로 정해진다. 팀 목록의 `preferRegionId` 처럼 서버가 사용자 설정을 읽지 않고
   * 호출한 쪽이 명시한다 — 같은 주소가 같은 결과를 낸다.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  preferPositions?: string;

  /**
   * 내 활동 지역(시/도). 보내면 이 지역(하위 구/군 포함) 팀만 추천이 되고, `sort=my_position` 에서 추천 다음 순서로 이 지역 팀이 앞에 온다.
   */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  preferRegionId?: string;

  /** 내 종목 id(쉼표로 여러 개). '포지션 무관' 팀이 이 종목이면 추천이다. */
  @IsOptional()
  @IsString()
  @MaxLength(400)
  preferSportIds?: string;

  /** 내 나이대. 팀이 나이대를 정했으면 이 안에 들어야 추천이다. 모르면 보내지 않는다. */
  @IsOptional()
  @IsIn(RECRUITMENT_AGE_GROUPS)
  preferAgeGroup?: RecruitmentAgeGroup;

  /** 내 성별. 모집이 성별을 정했으면 같아야 추천이다. 모르면 보내지 않는다. */
  @IsOptional()
  @IsIn(['male', 'female'])
  preferGender?: 'male' | 'female';
}
