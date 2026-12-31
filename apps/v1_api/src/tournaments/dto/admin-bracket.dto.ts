import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsPlaceLatitude, IsPlaceLongitude, IsPlaceProvider, IsPlaceProviderId } from '../../places/place-snapshot';

// ─── Group phase constants ─────────────────────────────────────────────────────

export const TOURNAMENT_GROUP_PHASES = ['group', 'round128', 'round64', 'round32', 'round16', 'round12', 'quarter', 'semi', 'final', 'third_place', 'fifth_place'] as const;
export type TournamentGroupPhase = (typeof TOURNAMENT_GROUP_PHASES)[number];
export const TOURNAMENT_BRACKET_TRACKS = ['overall', 'upper', 'lower'] as const;
export type TournamentBracketTrack = (typeof TOURNAMENT_BRACKET_TRACKS)[number];

// ─── Group DTOs ───────────────────────────────────────────────────────────────

export class CreateGroupDto {
  @IsString()
  @MaxLength(60)
  name!: string;

  @IsOptional()
  @IsIn(TOURNAMENT_GROUP_PHASES)
  phase?: TournamentGroupPhase;

  @IsOptional()
  @IsIn(TOURNAMENT_BRACKET_TRACKS)
  bracketTrack?: TournamentBracketTrack;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;

  /** 이 그룹에서 다음 라운드로 진출하는 팀 수. null = 진출선 없음. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  advanceCount?: number;
}

export class UpdateGroupDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  name?: string;

  /** 이 그룹에서 다음 라운드로 진출하는 팀 수. null = 진출선 없음. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  advanceCount?: number;
}

// ─── GroupTeam DTOs ───────────────────────────────────────────────────────────

export class CreateGroupTeamDto {
  /** 12강 부전승: 경기 없이 8강에 직접 배정할 팀. */
  @IsOptional()
  @IsBoolean()
  isBye?: boolean;

  @IsUUID()
  groupId!: string;

  @IsUUID()
  registrationId!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  sortOrder?: number;
}

/** 단독 부전승 대진. 라운드는 소속 group의 phase로 결정한다. */
export class CreateBracketByeDto {
  @ValidateIf(o => o.targetFixtureId !== undefined || o.targetSide !== undefined)
  @IsUUID()
  targetFixtureId?: string;

  @ValidateIf(o => o.targetFixtureId !== undefined || o.targetSide !== undefined)
  @IsIn(['HOME', 'AWAY'])
  targetSide?: 'HOME' | 'AWAY';

  /** Existing bye slot to edit; absent creates a new slot. */
  @IsOptional()
  @IsUUID()
  byeId?: string;
  @IsUUID()
  groupId!: string;

  @IsOptional()
  @IsUUID()
  registrationId?: string | null;

  /** 해당 라운드 대진표에서 위부터 0-based 위치. */
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(127)
  sortOrder!: number;
}

// ─── Fixture DTOs ─────────────────────────────────────────────────────────────

export class CreateFixtureDto {
  @IsOptional()
  @IsUUID()
  groupId?: string;

  /** e.g. 'group_a', 'semi', 'final', 'third_place' */
  @IsString()
  @MaxLength(60)
  round!: string;

  /** 생략하면 서버가 대회 안의 최대 번호 + 1 을 트랜잭션 안에서 정한다. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  fixtureNumber?: number;

  /**
   * 요청(제출) 한 번에 하나씩 만드는 고유 키. 같은 키로 다시 보내면 처음 만든 경기를 돌려주고 새로 만들지 않는다
   * (번호를 서버가 정하는 요청이 응답 유실로 재시도돼도 빈 경기가 늘어나지 않게). 같은 키에 다른 내용이면 409.
   */
  @IsOptional()
  @IsUUID()
  clientCommandId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  legNumber?: number;

  /**
   * 4강 이후 자동 합산은 1차 구현에서 미지원. parentFixtureId만 연결해
   * 대진표 트리 구조를 표현하며, 결과 집계는 어드민이 수동으로 기록한다.
   */
  @IsOptional()
  @IsUUID()
  parentFixtureId?: string;

  /** 미배정 가능 — null 허용 */
  @IsOptional()
  @IsUUID()
  homeRegistrationId?: string;

  /** 미배정 가능 — null 허용 */
  @IsOptional()
  @IsUUID()
  awayRegistrationId?: string;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  venue?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  venueAddress?: string;

  @IsPlaceLatitude()
  venueLatitude?: number | null;

  @IsPlaceLongitude()
  venueLongitude?: number | null;

  @IsPlaceProvider()
  venueProvider?: string | null;

  @IsPlaceProviderId()
  venueProviderId?: string | null;
}

export class LabelTeamDto {
  /** 경기에 적힌 임시 이름(홈·원정 표시 이름). */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  label!: string;

  @IsUUID()
  registrationId!: string;
}

export class AssignFixtureLabelsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => LabelTeamDto)
  assignments!: LabelTeamDto[];
}

export class UpdateFixtureDto {
  /** Per-fixture title. Omission preserves it; null/blank restores the automatic title. */
  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsString()
  @MaxLength(120)
  displayTitle?: string | null;

  /** Presentation only. Omission preserves the override; null/blank restores automatic text. */
  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsString()
  @MaxLength(120)
  homeDisplayLabel?: string | null;

  @IsOptional()
  @Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value)
  @IsString()
  @MaxLength(120)
  awayDisplayLabel?: string | null;

  @IsOptional()
  @IsUUID()
  fieldId?: string | null;

  /** 번호 생략은 미변경, null은 허용하지 않는다. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  fixtureNumber?: number;

  @IsOptional()
  @IsDateString()
  /** null 은 일정을 미정으로 비운다. */
  scheduledAt?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  venue?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  venueAddress?: string;

  @IsPlaceLatitude()
  venueLatitude?: number | null;

  @IsPlaceLongitude()
  venueLongitude?: number | null;

  @IsPlaceProvider()
  venueProvider?: string | null;

  @IsPlaceProviderId()
  venueProviderId?: string | null;

  /** 공식 결과가 있는 경기는 팀 변경 불가(409) — 결과를 먼저 무효로 돌려야 한다 */
  @IsOptional()
  @IsUUID()
  homeRegistrationId?: string | null;

  @IsOptional()
  @IsUUID()
  awayRegistrationId?: string | null;

  /** Required by the service (400 TEAM_CHANGE_REASON_REQUIRED) when the fixture's game already started. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  teamChangeReason?: string;
}

export class UpdateBracketSourcesDto {
  /** null clears the source; omitted sides remain unchanged. */
  @IsOptional()
  @IsUUID()
  homeSourceFixtureId?: string | null;

  @IsOptional()
  @IsIn(['WINNER', 'LOSER'])
  homeSourceOutcome?: 'WINNER' | 'LOSER';

  @IsOptional()
  @IsUUID()
  awaySourceFixtureId?: string | null;

  @IsOptional()
  @IsIn(['WINNER', 'LOSER'])
  awaySourceOutcome?: 'WINNER' | 'LOSER';
}

// ─── Result DTOs ──────────────────────────────────────────────────────────────

export class RecordResultDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  homeScore!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  awayScore!: number;

  @IsOptional()
  @IsBoolean()
  hasPenalty?: boolean;

  /** hasPenalty=true 일 때 필수 (서비스 계층 검증) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  homePenaltyScore?: number;

  /** hasPenalty=true 일 때 필수 (서비스 계층 검증) */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  awayPenaltyScore?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  /**
   * 득점자 목록 (옵션) — 전달 시 replace-all.
   * undefined 로 생략하면 기존 득점 기록을 유지한다.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => FixtureGoalDto)
  goals?: FixtureGoalDto[];
}

export const TOURNAMENT_GOAL_TEAMS = ['home', 'away'] as const;
export type TournamentGoalTeam = (typeof TOURNAMENT_GOAL_TEAMS)[number];

export class FixtureGoalDto {
  @IsIn(TOURNAMENT_GOAL_TEAMS)
  team!: TournamentGoalTeam;

  /** 명단(V1TournamentPlayer)에서 선택한 경우 세팅. 자유 입력 시 null/undefined. */
  @IsOptional()
  @IsUUID()
  playerId?: string;

  /** 비회원/대타 등 명단에 없는 득점자도 이름은 항상 필수 */
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  playerName!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(200)
  minute?: number;
}

// 영상 등록 DTO는 여기 없다: `RecordResultDto.videos` 는 항상 409
// (TOURNAMENT_RESULT_DERIVED_ONLY)로 끝나는 경로에 달려 있어 한 번도 저장된 적이 없는 죽은
// 입력이었다. 실제 등록·삭제는 대회 스태프 권한이 걸린
// `apps/v1_api/src/tournaments/videos/` (CreateFixtureVideoDto)가 담당한다.

export class GroupTeamSwapDto {
  @IsUUID()
  firstFixtureId!: string;

  @IsUUID()
  secondFixtureId!: string;

  @IsString()
  @MaxLength(200)
  firstAssignment!: string;

  @IsString()
  @MaxLength(200)
  secondAssignment!: string;
}
