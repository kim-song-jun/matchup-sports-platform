import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsObject,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_PAGE_NUMBER } from '../../common/pagination/page-args';
import { POPUP_TARGET_SCREENS, PopupTargetScreen } from '../../popups/popup-screen';
import { USER_AUTH_PROVIDERS, USER_SIGNUP_FILTERS, type UserSignupFilter } from '../admin-user-filters';

function splitFilterValues({ value }: { value: unknown }) {
  return typeof value === 'string' ? value.split(',') : value;
}

// ─── List query DTOs ──────────────────────────────────────────────────────────

/** GET /admin/search — 커맨드 팔레트 전역 검색. 회원/팀/대회/리그/매치 5도메인 동시 조회 */
export class AdminGlobalSearchQueryDto {
  @IsString()
  @MaxLength(100)
  q!: string;
}

export class AdminUserListQueryDto {
  @IsOptional()
  @Transform(splitFilterValues)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @IsIn(USER_SIGNUP_FILTERS, { each: true })
  signup?: UserSignupFilter[];

  @IsOptional()
  @Transform(splitFilterValues)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(3)
  @IsIn(USER_AUTH_PROVIDERS, { each: true })
  providers?: Array<typeof USER_AUTH_PROVIDERS[number]>;

  @IsOptional()
  @IsIn(['active', 'suspended', 'blocked', 'withdrawal_pending', 'deleted'])
  status?: 'active' | 'suspended' | 'blocked' | 'withdrawal_pending' | 'deleted';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class AdminMatchListQueryDto {
  @IsOptional()
  @IsIn(['recruiting', 'closed', 'cancelled', 'completed', 'archived'])
  status?: 'recruiting' | 'closed' | 'cancelled' | 'completed' | 'archived';

  /** 생략하면 숨긴 매치까지 모두 돌려준다. `public` 은 숨기지 않은 매치만, `hidden` 은 숨긴 매치만. */
  @IsOptional()
  @IsIn(['public', 'hidden'])
  visibility?: 'public' | 'hidden';

  @IsOptional()
  @IsUUID()
  sportId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class AdminTeamListQueryDto {
  @IsOptional()
  @IsUUID()
  sportId?: string;

  @IsOptional()
  @IsUUID()
  regionId?: string;

  @IsOptional()
  @IsIn(['active', 'suspended', 'archived'])
  status?: 'active' | 'suspended' | 'archived';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export const ADMIN_TEAM_MATCH_SORTS = ['created_desc', 'start_asc', 'start_desc'] as const;
export type AdminTeamMatchSort = (typeof ADMIN_TEAM_MATCH_SORTS)[number];

export class AdminTeamMatchListQueryDto {
  @IsOptional()
  @IsIn(['friendly', 'league', 'tournament'])
  kind?: 'friendly' | 'league' | 'tournament';

  @IsOptional()
  @IsIn(['recruiting', 'closed', 'matched', 'cancelled', 'completed', 'archived'])
  status?: 'recruiting' | 'closed' | 'matched' | 'cancelled' | 'completed' | 'archived';

  // 다른 어드민 목록(users/matches/teams)과 동일한 q 검색 계약 — 팀매치만 빠져 있어
  // 특정 경기를 찾을 방법이 없었다(어드민 재정비 M2).
  @IsOptional()
  @IsIn(ADMIN_TEAM_MATCH_SORTS)
  sort?: AdminTeamMatchSort;

  // A parent region also matches its child regions.
  @IsOptional()
  @IsUUID()
  regionId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class AdminNoticeListQueryDto {
  @IsOptional()
  @IsIn(['draft', 'published', 'archived'])
  status?: 'draft' | 'published' | 'archived';

  @IsOptional()
  @IsIn(['public', 'users', 'admins'])
  audience?: 'public' | 'users' | 'admins';

  @IsOptional()
  @IsIn(['업데이트', '안내'])
  category?: '업데이트' | '안내';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class AdminInquiryListQueryDto {
  @IsOptional()
  @IsIn(['received', 'reviewing', 'answered', 'closed'])
  status?: 'received' | 'reviewing' | 'answered' | 'closed';

  @IsOptional()
  @IsIn(['account', 'match', 'team', 'tournament', 'payment_refund', 'report', 'other', 'tournament_hosting', 'partnership'])
  category?:
    | 'account'
    | 'match'
    | 'team'
    | 'tournament'
    | 'payment_refund'
    | 'report'
    | 'other'
    | 'tournament_hosting'
    | 'partnership';

  @IsOptional()
  @IsIn(['spam', 'harassment', 'impersonation', 'inappropriate', 'other'])
  reportReason?: 'spam' | 'harassment' | 'impersonation' | 'inappropriate' | 'other';

  // 신고 롤업 목록(GET /admin/reports/teams)에서 "이 팀 신고만" 딥링크할 때 쓴다.
  @IsOptional()
  @IsString()
  reportedTeamId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

/** 신고 누적 팀 롤업 목록(GET /admin/reports/teams) 쿼리 — 팀 단위 상위 N 랭킹이라 커서 페이지네이션은 없다. */
export class AdminReportedTeamListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class ReplyInquiryDto {
  @IsString()
  @MaxLength(2000)
  body!: string;
}

export class ChangeInquiryStatusDto {
  @IsIn(['received', 'reviewing', 'answered', 'closed'])
  status!: 'received' | 'reviewing' | 'answered' | 'closed';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CreateAdminNoticeDto {
  @IsIn(['public', 'users', 'admins'])
  audience!: 'public' | 'users' | 'admins';

  @IsIn(['업데이트', '안내'])
  category!: '업데이트' | '안내';

  @IsString()
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  body?: string;

  @IsOptional()
  @IsObject()
  content?: Record<string, unknown>;

  @IsIn(['draft', 'published', 'archived'])
  status!: 'draft' | 'published' | 'archived';
}

export class UpdateAdminNoticeDto extends CreateAdminNoticeDto {}

export class AdminPopupListQueryDto {
  @IsOptional()
  @IsIn(['draft', 'published', 'archived'])
  status?: 'draft' | 'published' | 'archived';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class CreateAdminPopupDto {
  @IsIn(['public', 'users', 'admins'])
  audience!: 'public' | 'users' | 'admins';

  @IsString()
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10000)
  body?: string;

  @IsOptional()
  @IsObject()
  content?: Record<string, unknown>;

  @IsArray()
  @ArrayMaxSize(POPUP_TARGET_SCREENS.length)
  @IsIn(POPUP_TARGET_SCREENS, { each: true })
  targetScreens!: PopupTargetScreen[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(500, { each: true })
  targetPaths?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  linkUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  linkLabel?: string | null;

  @IsIn(['draft', 'published', 'archived'])
  status!: 'draft' | 'published' | 'archived';

  @IsOptional()
  @IsDateString()
  displayStartAt?: string | null;

  @IsOptional()
  @IsDateString()
  displayEndAt?: string | null;
}

export class UpdateAdminPopupDto extends CreateAdminPopupDto {}

export class AdminOverviewQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class ChangeUserStatusDto {
  @IsIn(['active', 'suspended', 'blocked', 'deleted'])
  status!: 'active' | 'suspended' | 'blocked' | 'deleted';

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class DeleteAdminUserDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ReleaseAdminUserPhoneDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ChangeMatchStatusDto {
  @IsIn(['recruiting', 'closed', 'cancelled', 'completed', 'archived'])
  status!: 'recruiting' | 'closed' | 'cancelled' | 'completed' | 'archived';

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

/** 개인 매치 숨김·다시 공개 요청 본문. 사유는 감사 기록에 그대로 남는다. */
export class ChangeMatchVisibilityDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ChangeTeamStatusDto {
  @IsIn(['active', 'suspended', 'archived'])
  status!: 'active' | 'suspended' | 'archived';

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

/** 보관된 팀의 이름 변경(운영팀). 길이 상한은 팀 만들기·수정과 같다. */
export class RenameArchivedTeamDto {
  @IsString()
  @MaxLength(50)
  name!: string;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ChangeTeamMatchStatusDto {
  @IsIn(['recruiting', 'closed', 'matched', 'cancelled', 'completed', 'archived'])
  status!: 'recruiting' | 'closed' | 'matched' | 'cancelled' | 'completed' | 'archived';

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

// ─── Admin-management DTOs ────────────────────────────────────────────────────

export class AdminListQueryDto {
  @IsOptional()
  // Read filter only — aligns with all displayed admin states (V1AdminStatus
  // includes `suspended`, shown as 정지 with a 재부여 action). The write DTO
  // (UpdateAdminDto) intentionally excludes `suspended`: owners grant/revoke/
  // re-grant, there is no owner "suspend" action, and allowing it would need
  // last-owner lockout-guard coverage first.
  @IsIn(['active', 'suspended', 'revoked'])
  status?: 'active' | 'suspended' | 'revoked';

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class GrantAdminDto {
  @IsUUID()
  userId!: string;

  @IsIn(['ops', 'support'])
  adminRole!: 'ops' | 'support';

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class RemoveAdminFromRosterDto {
  @IsIn(['영구 삭제'])
  confirmation!: string;
}

export class UpdateAdminDto {
  @IsOptional()
  @IsIn(['ops', 'support', 'owner'])
  adminRole?: 'ops' | 'support' | 'owner';

  @IsOptional()
  @IsIn(['active', 'revoked'])
  status?: 'active' | 'revoked';

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class AdminLogsQueryDto {
  @IsOptional()
  @IsUUID()
  adminUserId?: string;

  @IsOptional()
  @IsString()
  targetType?: string;

  @IsOptional()
  @IsString()
  targetId?: string;

  @IsOptional()
  @IsString()
  actionType?: string;

  @IsOptional()
  @IsUUID()
  actorUserId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 어드민 표는 "몇 번째 페이지인지"가 보여야 운영자가 위치를 잃지 않는다. cursor 도 계속
  // 받아 기존 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — paginationArgs 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_NUMBER)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
