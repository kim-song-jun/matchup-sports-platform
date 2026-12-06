import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import type { RecruitingSort } from '../team-recruitment';

/**
 * 모집 시작·저장 입력. 포지션 코드가 그 종목 프리셋에 있는지, 한 줄 소개가 한 줄·40자 안인지는 서비스가 검사한다
 * (종목을 알아야 하고, 글자 수는 이모지를 한 글자로 센다).
 */
export class SaveTeamRecruitmentDto {
  /** 구하는 포지션 코드. 빈 배열은 '포지션 무관'이다. */
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(20, { each: true })
  positions!: string[];

  /** 한 줄 소개. 비우거나 null 이면 지운다. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  message?: string | null;
}

export class RecruitingTeamsQueryDto {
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

  /** `sort=my_position` 에서 내 포지션 다음 순서 — 이 지역(시/도면 하위 구/군 포함) 팀이 앞에 온다. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  preferRegionId?: string;
}
