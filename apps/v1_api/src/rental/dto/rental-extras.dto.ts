import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsNumber, IsOptional, IsUUID, Max, Min, ValidateIf } from 'class-validator';
import { AD_DAYS, REVIEW_MAX_TAGS, REVIEW_TAGS } from '../rental-rules';

/** 팀의 홈구장. null 이면 비운다. */
export class HomeVenueDto {
  @ValidateIf((_o, v) => v !== null) @IsUUID()
  venueId!: string | null;
}

export class VenueReviewDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(REVIEW_MAX_TAGS) @IsIn(REVIEW_TAGS, { each: true })
  tags!: (typeof REVIEW_TAGS)[number][];
}

/** 구장주의 광고 신청. 기간은 7일·30일 중에 고른다. */
export class AdRequestDto {
  @IsIn(AD_DAYS)
  days!: (typeof AD_DAYS)[number];
}

/** 어드민의 광고 처리. approve 는 신청한 기간(또는 days)만큼 지금부터 광고하고, reject 는 신청을 닫고, stop 은 지금 끝낸다. */
export class AdActionDto {
  @IsIn(['approve', 'reject', 'stop'])
  action!: 'approve' | 'reject' | 'stop';

  @IsOptional() @IsInt() @Min(1) @Max(90)
  days?: number;
}

export class NearbyQueryDto {
  @IsNumber() @Min(-90) @Max(90)
  lat!: number;

  @IsNumber() @Min(-180) @Max(180)
  lng!: number;
}
