import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

export const ADMIN_REGISTRATION_STATUSES = [
  'draft',
  'submitted',
  'awaiting_payment',
  'payment_checking',
  'paid',
  'confirmed',
  'waitlisted',
  'cancel_requested',
  'cancelled',
] as const;
export type AdminRegistrationStatus = (typeof ADMIN_REGISTRATION_STATUSES)[number];

export class AdminRegistrationListQueryDto {
  @IsOptional()
  @IsIn(ADMIN_REGISTRATION_STATUSES)
  status?: AdminRegistrationStatus;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class AdminGlobalRegistrationListQueryDto {
  @IsOptional()
  @IsIn(['actionable', 'all'])
  scope?: 'actionable' | 'all';

  @IsOptional()
  @IsIn(ADMIN_REGISTRATION_STATUSES)
  status?: AdminRegistrationStatus;

  @IsOptional()
  @IsIn(['tournament', 'league'])
  kind?: 'tournament' | 'league';

  @IsOptional()
  @IsUUID('all')
  tournamentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/** PATCH confirm-payment — 입금 확인 시작. 추가 body 없음(registrationId로 충분). */
export class AdminConfirmPaymentDto {
  /** 운영 메모 옵션 */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** POST confirm-payments — 통합 심사함 일괄 입금 확인(최대 100건, 단일 트랜잭션). */
export class AdminBulkConfirmPaymentDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  registrationIds!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** PATCH confirm — 참가 확정 또는 대기 */
export class AdminConfirmRegistrationDto {
  @IsIn(['confirm', 'waitlist'])
  decision!: 'confirm' | 'waitlist';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** PATCH cancel — 취소 처리 */
export class AdminCancelRegistrationDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/** POST roster-lock — 명단 잠금 메모 */
export class AdminRosterLockDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class AdminAddTeamsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(64)
  @IsUUID('all', { each: true })
  teamIds!: string[];

  /** 명단을 이어 쓸 지난 대회. 없으면 현재 팀원으로 채운다. */
  @IsOptional()
  @IsUUID('all')
  sourceTournamentId?: string;
}
