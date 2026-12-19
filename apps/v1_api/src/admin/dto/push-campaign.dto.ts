import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';
import { PUSH_AUDIENCE_GENDERS, type PushAudienceGender, type PushSendTarget } from '../admin-push-audience';

export const PUSH_CAMPAIGN_STATUSES = ['draft', 'pending_approval', 'scheduled', 'sending', 'sent', 'expired', 'cancelled', 'rejected'] as const;
export type PushCampaignStatus = (typeof PUSH_CAMPAIGN_STATUSES)[number];

/**
 * 받는 사람. `user` 는 한 명이고(승인 없이 확인 후 발송), 나머지는 대량 발송이다.
 * 성별·종목·지역·마지막 로그인·가입 시기는 대량 발송에서만 쓴다(서비스가 `user` 와의 조합을 거절한다).
 */
export class PushCampaignAudienceDto {
  @IsIn(['user', 'broadcast', 'competition'])
  target!: PushSendTarget;

  @ValidateIf((dto: PushCampaignAudienceDto) => dto.target === 'user')
  @IsUUID()
  targetUserId?: string;

  @ValidateIf((dto: PushCampaignAudienceDto) => dto.target === 'competition')
  @IsUUID()
  competitionId?: string;

  @IsOptional()
  @IsIn([...PUSH_AUDIENCE_GENDERS])
  gender?: PushAudienceGender;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  sportIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  regionIds?: string[];

  @IsOptional()
  @IsIn(['inactive_over', 'active_within'])
  lastLoginRule?: 'inactive_over' | 'active_within';

  /** `lastLoginRule` 과 함께만 — 둘 중 하나만 오면 서비스가 거절한다. */
  @ValidateIf((dto: PushCampaignAudienceDto) => dto.lastLoginRule !== undefined || dto.lastLoginDays !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  lastLoginDays?: number;

  /** 가입 시각 범위(ISO 8601). from 이상, to 미만. */
  @IsOptional()
  @IsISO8601({ strict: true })
  joinedFrom?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  joinedTo?: string;

  /** 광고·이벤트 홍보. owner 만 쓸 수 있고 광고 수신 동의 회원에게만 간다(S08·S12). */
  @IsOptional()
  @IsBoolean()
  isAdvertisement?: boolean;
}

/** 초안 저장 — 전체 내용을 보낸다(부분 수정이 아니다). */
export class PushCampaignWriteDto extends PushCampaignAudienceDto {
  /** 광고성이면 고정 틀 가운데 들어갈 내용만 쓴다. 「(광고)」·수신거부 안내는 서버가 붙인다. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  body?: string;

  /** 앱 안 상대 경로만(기존 수동 푸시와 같은 규칙). 광고성은 앱 안 이벤트 페이지만(S11). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^\/(?!\/)[^\\]*$/, { message: 'deepLink must be a relative in-app path starting with a single / and containing no backslashes' })
  deepLink?: string;

  /** 비우면 「승인되면 바로」. 9~21시(한국 시간) 안의 미래 시각만. */
  @IsOptional()
  @IsISO8601({ strict: true })
  requestedSendAt?: string;

  /** 긴급 공지 사유. 있으면 밤에도 바로 나가고 승인 없이 보낼 수 있다(광고성 불가). */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  urgentReason?: string;
}

export class PushCampaignVersionDto {
  /** 화면이 본 판 번호. 그 사이 다른 사람이 고쳤으면 409 `CAMPAIGN_VERSION_CONFLICT`. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class PushCampaignUpdateDto extends PushCampaignWriteDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class PushCampaignApproveDto extends PushCampaignVersionDto {
  /** 밤이라 다음 9시로 미뤄 둔 발송을 그 뒤에 승인할 때만: 지금 보내기 또는 다시 예약. */
  @IsOptional()
  @IsIn(['now', 'reschedule'])
  lateSend?: 'now' | 'reschedule';

  @ValidateIf((dto: PushCampaignApproveDto) => dto.lateSend === 'reschedule')
  @IsISO8601({ strict: true })
  rescheduleAt?: string;
}

export class PushCampaignRejectDto extends PushCampaignVersionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class PushCampaignListQueryDto {
  @IsOptional()
  @IsIn([...PUSH_CAMPAIGN_STATUSES])
  status?: PushCampaignStatus;

  /** `created` 내가 만든 것, `approval` 내가 승인할 수 있는 승인 대기. */
  @IsOptional()
  @IsIn(['created', 'approval'])
  scope?: 'created' | 'approval';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
