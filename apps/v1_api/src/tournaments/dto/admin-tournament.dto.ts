import { StagePlanDto } from '../stages/stage-plan.dto';
import { Transform, Type } from 'class-transformer';
import {
  ValidateIf,
  ValidateNested,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsDefined,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_PAGE_NUMBER } from '../../common/pagination/page-args';
import { MAX_TEAM_FOUL_THRESHOLD, MIN_TEAM_FOUL_THRESHOLD } from '../team-foul-threshold';
import { ScoreboardDisplayOptionsDto } from '../scoreboard-display-options';
import { IsPlaceLatitude, IsPlaceLongitude, IsPlaceProvider, IsPlaceProviderId } from '../../places/place-snapshot';

export const TOURNAMENT_STATUSES = [
  'draft',
  'open',
  'closed',
  'in_progress',
  'completed',
  'cancelled',
] as const;
export type TournamentStatus = (typeof TOURNAMENT_STATUSES)[number];

/** 어드민 목록의 공개 여부 필터 — 대회·리그 목록이 같은 값을 쓴다. */
export const ADMIN_LIST_VISIBILITIES = ['public', 'hidden'] as const;
export type AdminListVisibility = (typeof ADMIN_LIST_VISIBILITIES)[number];

export class AdminTournamentListQueryDto {
  @IsOptional()
  @IsIn(ADMIN_LIST_VISIBILITIES)
  visibility?: AdminListVisibility;

  @IsOptional()
  @IsIn(TOURNAMENT_STATUSES)
  status?: TournamentStatus;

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
  @IsInt({ message: '페이지 번호는 정수여야 해요.' })
  @Min(1, { message: '페이지 번호는 1 이상이어야 해요.' })
  @Max(MAX_PAGE_NUMBER, { message: '페이지 번호가 너무 커요.' })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '페이지 크기는 정수여야 해요.' })
  @Min(1, { message: '페이지 크기는 1 이상이어야 해요.' })
  @Max(50, { message: '페이지 크기는 50을 넘을 수 없어요.' })
  limit?: number;
}

export const TOURNAMENT_FORMATS = ['league', 'knockout', 'group_knockout', 'league_knockouts'] as const;
export type TournamentFormat = (typeof TOURNAMENT_FORMATS)[number];
export const TOURNAMENT_GENDER_CATEGORIES = ['mixed', 'male', 'female'] as const;
export type TournamentGenderCategory = (typeof TOURNAMENT_GENDER_CATEGORIES)[number];
export const TOURNAMENT_RULES_TEXT_MAX_LENGTH = 10_000;

export class CreateTournamentDto {
  @IsOptional() @ValidateNested() @Type(() => StagePlanDto) stagePlan?: StagePlanDto;
  @IsOptional() @IsBoolean() sixTeamMode?: boolean;
  @IsUUID(undefined, { message: '올바른 종목 ID를 입력해 주세요.' })
  sportId!: string;

  @IsString({ message: '대회 이름을 입력해 주세요.' })
  @MaxLength(120, { message: '대회 이름은 120자를 넘을 수 없어요.' })
  title!: string;

  @IsOptional()
  @IsIn(TOURNAMENT_FORMATS)
  format?: TournamentFormat;

  /** 리그 방식에서 각 팀이 최소 몇 경기를 보장받아야 하는지. 비워두면 검증하지 않는다. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '최소 경기 수는 정수여야 해요.' })
  @Min(1, { message: '최소 경기 수는 1경기 이상이어야 해요.' })
  @Max(50, { message: '최소 경기 수는 50경기를 넘을 수 없어요.' })
  minMatchesPerTeam?: number | null;

  @IsOptional()
  @IsDateString()
  registrationDeadlineAt?: string;

  /** 선수(명단) 제출 마감 시각. 비우면(생략·null) 마감 없음. 정하면 신청 마감과 같거나 그 뒤여야 한다(서비스가 검증). */
  @IsOptional()
  @IsDateString()
  rosterDeadlineAt?: string | null;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string;

  @IsOptional()
  @IsDateString()
  scheduledEndAt?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '장소명은 200자를 넘을 수 없어요.' })
  venue?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '장소 주소는 200자를 넘을 수 없어요.' })
  venueAddress?: string | null;

  @IsPlaceLatitude()
  venueLatitude?: number | null;

  @IsPlaceLongitude()
  venueLongitude?: number | null;

  @IsPlaceProvider()
  venueProvider?: string | null;

  @IsPlaceProviderId()
  venueProviderId?: string | null;

  /** 목록 카드 썸네일용 커버 이미지 URL (/uploads 업로드 후 전달) */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  coverImageUrl?: string | null;

  /** 목록용 이미지. 비우면 상세용 이미지와 함께 사용한다. */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  listImageUrl?: string | null;

  /** false면 업로드 이미지와 종목 기본 이미지 모두 상세에서 숨긴다. */
  @IsOptional()
  @Transform(({ obj }) => obj.showDetailImage, { toClassOnly: true })
  @IsBoolean()
  showDetailImage?: boolean;

  @IsDefined({ message: '참가 팀 수를 입력해 주세요.' })
  @Type(() => Number)
  @IsInt({ message: '참가 팀 수는 정수여야 해요.' })
  @Min(2, { message: '참가 팀 수는 2개 이상이어야 해요.' })
  @Max(128, { message: '참가 팀 수는 128팀 이하로 설정해 주세요.' })
  teamCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '최소 선수 수는 정수여야 해요.' })
  @Min(1, { message: '최소 선수 수는 1명 이상이어야 해요.' })
  @Max(50, { message: '최소 선수 수는 50명을 넘을 수 없어요.' })
  minPlayers?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '최대 선수 수는 정수여야 해요.' })
  @Min(1, { message: '최대 선수 수는 1명 이상이어야 해요.' })
  @Max(50, { message: '최대 선수 수는 50명을 넘을 수 없어요.' })
  maxPlayers?: number;

  @IsOptional()
  @IsIn(TOURNAMENT_GENDER_CATEGORIES, { message: '성별 카테고리가 올바르지 않아요.' })
  genderCategory?: TournamentGenderCategory;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '남성 최소 인원은 정수여야 해요.' })
  @Min(0, { message: '남성 최소 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '남성 최소 인원은 50명을 넘을 수 없어요.' })
  genderMinMale?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '남성 최대 인원은 정수여야 해요.' })
  @Min(0, { message: '남성 최대 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '남성 최대 인원은 50명을 넘을 수 없어요.' })
  genderMaxMale?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '여성 최소 인원은 정수여야 해요.' })
  @Min(0, { message: '여성 최소 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '여성 최소 인원은 50명을 넘을 수 없어요.' })
  genderMinFemale?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '여성 최대 인원은 정수여야 해요.' })
  @Min(0, { message: '여성 최대 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '여성 최대 인원은 50명을 넘을 수 없어요.' })
  genderMaxFemale?: number | null;

  /**
   * "출전 인원"(경기장에 서는 라인업 상한, GK 포함) — `V1CompetitionConfigVersion.lineup.maxPlayers`로
   * 옮겨진다. 위 `minPlayers`/`maxPlayers`(대회 "등록" 로스터 크기)와는 완전히 다른 값이니
   * 혼동하지 말 것. 생략하면 종목의 canonical 기본값을 그대로 쓴다(football 11명 / futsal 6명).
   * 선택 가능한 값은 종목마다 다르며 `LineupSizeConfigResolver`가 서버에서 검증한다
   * (지원하지 않는 값은 422 LINEUP_SIZE_UNSUPPORTED).
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '출전 인원은 정수여야 해요.' })
  @Min(1, { message: '출전 인원은 1명 이상이어야 해요.' })
  @Max(50, { message: '출전 인원은 50명을 넘을 수 없어요.' })
  lineupMaxPlayers?: number;

  /**
   * "교체 방식"(후보 → 주전 교체를 제한할지, 무제한 롤링으로 둘지) —
   * `V1CompetitionConfigVersion.lineup.substitutions`로 옮겨진다. 생략하면 종목의
   * canonical 기본값을 그대로 쓴다(football: 제한 5회 / futsal: 무제한). 두 값 모두 모든
   * 종목에서 항상 선택 가능하다(`LineupSizeConfigResolver.selectableSubstitutionModes()`)
   * — 라인업 인원처럼 종목마다 후보가 달라지지 않는다.
   */
  @IsOptional()
  @IsIn(['limited', 'rolling'], { message: '교체 방식은 limited 또는 rolling이어야 해요.' })
  substitutionMode?: 'limited' | 'rolling';

  /**
   * "교체 횟수" — `substitutionMode`가 'limited'일 때만 의미가 있다. 'rolling'과 함께
   * 보내면 400으로 거절된다(TournamentsAdminService#assertSubstitutionPolicyPair).
   * 'limited'인데 이 값을 생략하면 canonical이 이미 제한형인 종목(football)만 그 기본
   * 횟수를 쓰고, canonical이 무제한인 종목(futsal)을 제한형으로 바꾸려면 반드시 함께
   * 보내야 한다(422 SUBSTITUTION_LIMIT_REQUIRED) — 라인업 인원과 달리 파생시킬 실제
   * 후보 카탈로그가 없어 지어내지 않는다.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '교체 횟수는 정수여야 해요.' })
  @Min(0, { message: '교체 횟수는 0회 이상이어야 해요.' })
  @Max(50, { message: '교체 횟수는 50회를 넘을 수 없어요.' })
  maxSubstitutions?: number;

  /** 팀당 교체 기회(같은 시점에 함께 바꾸면 1번). `null` 은 제한 없음, 생략은 지금 값 유지. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '교체 기회는 정수여야 해요.' })
  @Min(1, { message: '교체 기회는 1번 이상이어야 해요.' })
  @Max(50, { message: '교체 기회는 50번을 넘을 수 없어요.' })
  maxSubstitutionWindows?: number | null;

  /** 쉬는 시간(하프타임·연장 전 휴식) 교체를 교체 기회에서 뺀다. */
  @IsOptional()
  @IsBoolean({ message: '쉬는 시간 교체 설정은 참/거짓이어야 해요.' })
  halftimeSubstitutionFree?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '참가비는 정수여야 해요.' })
  @Min(0, { message: '참가비는 0원 이상이어야 해요.' })
  @Max(100_000_000, { message: '참가비는 1억 원을 넘을 수 없어요.' })
  entryFee?: number;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  bankName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  bankAccount?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  bankHolder?: string | null;

  /**
   * Tie-break order (seven slots, points first, seeded draw last; the pre-MD-QA #186 six-slot order without fewest goals
   * against is still accepted). Omitted keeps the default (create) or the current order (update); null resets to the
   * default. The service validates the slots with `assertValidTieBreakOrder`.
   */
  @IsOptional()
  @IsArray({ message: '동점일 때 순서는 목록이어야 해요.' })
  @ArrayMinSize(6, { message: '동점일 때 순서는 7가지 기준(예전에 저장한 6가지 순서도 받아요)이에요.' })
  @ArrayMaxSize(7, { message: '동점일 때 순서는 7가지 기준(예전에 저장한 6가지 순서도 받아요)이에요.' })
  @IsString({ each: true, message: '동점일 때 순서의 기준은 문자열이어야 해요.' })
  tieBreakOrder?: string[] | null;

  /**
   * 경고 누적 출전정지 — 옐로 몇 장이 쌓이면 다음 1경기 출전이 막히는가.
   * **생략·null = 이 대회에는 규정을 적용하지 않는다.** 기본값을 두지 않은 것이
   * 안전장치다(schema.prisma 의 같은 필드 주석 참고 — 값이 있으면 이미 끝난 대회에
   * 소급 적용된다). 2026-08-23 사용자 결정 Q4-A.
   */
  @IsOptional()
  @IsInt({ message: '경고 누적 기준은 정수여야 해요.' })
  @Min(1, { message: '경고 누적 기준은 1장 이상이어야 해요.' })
  @Max(20, { message: '경고 누적 기준이 20장을 넘으면 사실상 규정이 없는 것과 같아요.' })
  yellowAccumulationLimit?: number | null;

  /** 레드카드(퇴장) 1장당 출전정지 경기 수. 생략·null = 퇴장 정지 미적용. */
  @IsOptional()
  @IsInt({ message: '퇴장 정지 경기 수는 정수여야 해요.' })
  @Min(1, { message: '퇴장 정지 경기 수는 1경기 이상이어야 해요.' })
  @Max(20, { message: '퇴장 정지 경기 수는 20경기를 넘을 수 없어요.' })
  redCardSuspensionMatches?: number | null;

  /**
   * 팀 파울 경고 기준 — 팀 누적 파울이 이 개수에 이르면 운영 콘솔이 "다음부터 세컨 페널티킥"으로 예고하고, 넘으면 "세컨 페널티킥"으로 알린다.
   * **생략·null = 기본값(5개).** 수정 요청에서 undefined 는 유지, null 은 기본값으로 되돌리기다.
   */
  @IsOptional()
  @IsInt({ message: '팀 파울 기준은 정수여야 해요.' })
  @Min(MIN_TEAM_FOUL_THRESHOLD, { message: `팀 파울 기준은 ${MIN_TEAM_FOUL_THRESHOLD}개 이상이어야 해요.` })
  @Max(MAX_TEAM_FOUL_THRESHOLD, { message: `팀 파울 기준은 ${MAX_TEAM_FOUL_THRESHOLD}개를 넘을 수 없어요.` })
  teamFoulThreshold?: number | null;

  /**
   * 진행 중인 경기의 팀 파울을 관전 화면(경기 상세)에 보여줄지. 생략 = 생성 시 꺼짐(false), 수정 시 유지.
   * 운영 콘솔의 팀 파울·경고에는 영향이 없고 경기가 진행 중일 때도 바꿀 수 있다.
   */
  // `@IsOptional()` 은 null 도 통과시킨다 — 이 컬럼은 NOT NULL 이라 null 은 막고 생략(undefined)만 허용한다.
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean({ message: '팀 파울 표시 여부는 켜짐/꺼짐으로 보내 주세요.' })
  showTeamFouls?: boolean;

  /**
   * 어드민이 허용한 전광판 표시 항목(standing/fouls/cards/scorers/clock).
   * 생략·null = 제한 없음(대회 공개 범위 기본값).
   */
  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsObject({ message: '전광판 표시 항목은 객체 형태여야 해요.' })
  @ValidateNested()
  @Type(() => ScoreboardDisplayOptionsDto)
  scoreboardDisplayOptions?: ScoreboardDisplayOptionsDto | null;

  @IsOptional()
  @IsString()
  @MaxLength(TOURNAMENT_RULES_TEXT_MAX_LENGTH, {
    message: '대회 규정은 10,000자를 넘을 수 없어요.',
  })
  rulesText?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  refundPolicyText?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  prizePool?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  prizeSummary?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  prizeBreakdown?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  finalRankingLimit?: number | null;

  @IsOptional()
  @IsBoolean()
  promoHomeEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  promoHomeSubtitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  promoHomeImageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  promoHomeBadgeText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeDateText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeTeamsText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeLocationText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  promoHomePrizeText?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  promoHomePriority?: number;

  @IsOptional()
  @IsBoolean()
  promoListEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  promoListSubtitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  promoListImageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  promoListBadgeText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListDateText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListTeamsText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListLocationText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  promoListPrizeText?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  promoListPriority?: number;
}

/** 모든 필드 optional — 부분 수정(PATCH). status는 별도 엔드포인트로 분리. */
export class UpdateTournamentDto {
  @IsOptional() @ValidateNested() @Type(() => StagePlanDto) stagePlan?: StagePlanDto;
  @IsOptional() @IsBoolean() sixTeamMode?: boolean;
  // 동시 편집 CAS(낙관적 잠금) — 클라이언트가 폼을 불러온 시점의 updatedAt을 그대로 되돌려 보낸다.
  // tournament-period-settings.dto.ts의 expectedVersion과 같은 관례(문자열 ISO 타임스탬프 비교).
  @IsString()
  expectedVersion!: string;

  @IsOptional()
  @IsUUID(undefined, { message: '올바른 종목 ID를 입력해 주세요.' })
  sportId?: string;

  @IsOptional()
  @IsString({ message: '대회 이름을 입력해 주세요.' })
  @MaxLength(120, { message: '대회 이름은 120자를 넘을 수 없어요.' })
  title?: string;

  @IsOptional()
  @IsIn(TOURNAMENT_FORMATS)
  format?: TournamentFormat;

  /** 리그 방식에서 각 팀이 최소 몇 경기를 보장받아야 하는지. 비워두면 검증하지 않는다. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '최소 경기 수는 정수여야 해요.' })
  @Min(1, { message: '최소 경기 수는 1경기 이상이어야 해요.' })
  @Max(50, { message: '최소 경기 수는 50경기를 넘을 수 없어요.' })
  minMatchesPerTeam?: number | null;

  @IsOptional()
  @IsDateString()
  registrationDeadlineAt?: string | null;

  /** 선수(명단) 제출 마감 시각. 비우면 마감 없음. 정하면 신청 마감과 같거나 그 뒤여야 한다(서비스가 검증). */
  @IsOptional()
  @IsDateString()
  rosterDeadlineAt?: string | null;

  @IsOptional()
  @IsDateString()
  scheduledAt?: string | null;

  @IsOptional()
  @IsDateString()
  scheduledEndAt?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '장소명은 200자를 넘을 수 없어요.' })
  venue?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '장소 주소는 200자를 넘을 수 없어요.' })
  venueAddress?: string | null;

  @IsPlaceLatitude()
  venueLatitude?: number | null;

  @IsPlaceLongitude()
  venueLongitude?: number | null;

  @IsPlaceProvider()
  venueProvider?: string | null;

  @IsPlaceProviderId()
  venueProviderId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500, { message: '주차 안내는 500자를 넘을 수 없어요.' })
  parkingInfo?: string | null;

  /** 목록 카드 썸네일용 커버 이미지 URL (/uploads 업로드 후 전달) */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  coverImageUrl?: string | null;

  /** 목록용 이미지. 비우면 상세용 이미지와 함께 사용한다. */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  listImageUrl?: string | null;

  /** false면 업로드 이미지와 종목 기본 이미지 모두 상세에서 숨긴다. */
  @IsOptional()
  @Transform(({ obj }) => obj.showDetailImage, { toClassOnly: true })
  @IsBoolean()
  showDetailImage?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '참가 팀 수는 정수여야 해요.' })
  @Min(2, { message: '참가 팀 수는 2개 이상이어야 해요.' })
  @Max(128, { message: '참가 팀 수는 128팀 이하로 설정해 주세요.' })
  teamCount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '최소 선수 수는 정수여야 해요.' })
  @Min(1, { message: '최소 선수 수는 1명 이상이어야 해요.' })
  @Max(50, { message: '최소 선수 수는 50명을 넘을 수 없어요.' })
  minPlayers?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '최대 선수 수는 정수여야 해요.' })
  @Min(1, { message: '최대 선수 수는 1명 이상이어야 해요.' })
  @Max(50, { message: '최대 선수 수는 50명을 넘을 수 없어요.' })
  maxPlayers?: number;

  /** 생략하면 저장값을 유지한다. null 은 성별 구분 없음으로 되돌리고, 혼성 인원 4칸도 함께 지운다. */
  @IsOptional()
  @IsIn(TOURNAMENT_GENDER_CATEGORIES, { message: '성별 카테고리가 올바르지 않아요.' })
  genderCategory?: TournamentGenderCategory | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '남성 최소 인원은 정수여야 해요.' })
  @Min(0, { message: '남성 최소 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '남성 최소 인원은 50명을 넘을 수 없어요.' })
  genderMinMale?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '남성 최대 인원은 정수여야 해요.' })
  @Min(0, { message: '남성 최대 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '남성 최대 인원은 50명을 넘을 수 없어요.' })
  genderMaxMale?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '여성 최소 인원은 정수여야 해요.' })
  @Min(0, { message: '여성 최소 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '여성 최소 인원은 50명을 넘을 수 없어요.' })
  genderMinFemale?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '여성 최대 인원은 정수여야 해요.' })
  @Min(0, { message: '여성 최대 인원은 0명 이상이어야 해요.' })
  @Max(50, { message: '여성 최대 인원은 50명을 넘을 수 없어요.' })
  genderMaxFemale?: number | null;

  /**
   * "출전 인원"(라인업 상한) 변경. 대회에 아직 완료되지 않은 픽스처만 있고 status가
   * in_progress/completed가 아닐 때만 허용된다 — TournamentsAdminService.update()가
   * TournamentCompetitionConfig.change()(기존 repoint 경로)를 그대로 재사용해 CAS +
   * "완료된 경기는 소급하지 않는다" 불변식을 지킨다. 자세한 제약은 CreateTournamentDto의
   * 같은 필드 주석 참고.
   */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '출전 인원은 정수여야 해요.' })
  @Min(1, { message: '출전 인원은 1명 이상이어야 해요.' })
  @Max(50, { message: '출전 인원은 50명을 넘을 수 없어요.' })
  lineupMaxPlayers?: number;

  /**
   * "교체 방식" 변경. 대회에 아직 완료되지 않은 픽스처만 있고 status가
   * in_progress/completed가 아닐 때만 허용된다(위 lineupMaxPlayers와 동일한 잠금 정책 —
   * 같은 화면의 두 설정이 서로 다른 규칙을 갖지 않게 한다). 자세한 제약은
   * CreateTournamentDto의 같은 필드 주석 참고.
   */
  @IsOptional()
  @IsIn(['limited', 'rolling'], { message: '교체 방식은 limited 또는 rolling이어야 해요.' })
  substitutionMode?: 'limited' | 'rolling';

  /** "교체 횟수" 변경. 제약은 CreateTournamentDto의 같은 필드 주석 참고. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '교체 횟수는 정수여야 해요.' })
  @Min(0, { message: '교체 횟수는 0회 이상이어야 해요.' })
  @Max(50, { message: '교체 횟수는 50회를 넘을 수 없어요.' })
  maxSubstitutions?: number;

  /** 팀당 교체 기회(같은 시점에 함께 바꾸면 1번). `null` 은 제한 없음, 생략은 지금 값 유지. */
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '교체 기회는 정수여야 해요.' })
  @Min(1, { message: '교체 기회는 1번 이상이어야 해요.' })
  @Max(50, { message: '교체 기회는 50번을 넘을 수 없어요.' })
  maxSubstitutionWindows?: number | null;

  /** 쉬는 시간(하프타임·연장 전 휴식) 교체를 교체 기회에서 뺀다. */
  @IsOptional()
  @IsBoolean({ message: '쉬는 시간 교체 설정은 참/거짓이어야 해요.' })
  halftimeSubstitutionFree?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '참가비는 정수여야 해요.' })
  @Min(0, { message: '참가비는 0원 이상이어야 해요.' })
  @Max(100_000_000, { message: '참가비는 1억 원을 넘을 수 없어요.' })
  entryFee?: number;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  bankName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  bankAccount?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  bankHolder?: string | null;

  /**
   * Tie-break order (seven slots, points first, seeded draw last; the pre-MD-QA #186 six-slot order without fewest goals
   * against is still accepted). Omitted keeps the default (create) or the current order (update); null resets to the
   * default. The service validates the slots with `assertValidTieBreakOrder`.
   */
  @IsOptional()
  @IsArray({ message: '동점일 때 순서는 목록이어야 해요.' })
  @ArrayMinSize(6, { message: '동점일 때 순서는 7가지 기준(예전에 저장한 6가지 순서도 받아요)이에요.' })
  @ArrayMaxSize(7, { message: '동점일 때 순서는 7가지 기준(예전에 저장한 6가지 순서도 받아요)이에요.' })
  @IsString({ each: true, message: '동점일 때 순서의 기준은 문자열이어야 해요.' })
  tieBreakOrder?: string[] | null;

  /**
   * 6강 결승 직행팀 비교 순서(다득점·득실차·최소 실점을 한 번씩, 운영자 선택은 언제나 마지막이라 배열에 없다).
   * 생략 = 현재 순서 유지, null = 기본 순서. 서비스가 `resolveSixTeamDirectFinalOrder` 로 검증한다.
   */
  @IsOptional()
  @IsArray({ message: '결승 직행팀 고르는 순서는 목록이어야 해요.' })
  @ArrayMinSize(3, { message: '결승 직행팀 고르는 순서는 3가지 기준이에요.' })
  @ArrayMaxSize(3, { message: '결승 직행팀 고르는 순서는 3가지 기준이에요.' })
  @IsString({ each: true, message: '결승 직행팀 고르는 순서의 기준은 문자열이어야 해요.' })
  sixTeamDirectFinalOrder?: string[] | null;

  /**
   * 경고 누적 출전정지 — 옐로 몇 장이 쌓이면 다음 1경기 출전이 막히는가.
   * **생략·null = 이 대회에는 규정을 적용하지 않는다.** 기본값을 두지 않은 것이
   * 안전장치다(schema.prisma 의 같은 필드 주석 참고 — 값이 있으면 이미 끝난 대회에
   * 소급 적용된다). 2026-08-23 사용자 결정 Q4-A.
   */
  @IsOptional()
  @IsInt({ message: '경고 누적 기준은 정수여야 해요.' })
  @Min(1, { message: '경고 누적 기준은 1장 이상이어야 해요.' })
  @Max(20, { message: '경고 누적 기준이 20장을 넘으면 사실상 규정이 없는 것과 같아요.' })
  yellowAccumulationLimit?: number | null;

  /** 레드카드(퇴장) 1장당 출전정지 경기 수. 생략·null = 퇴장 정지 미적용. */
  @IsOptional()
  @IsInt({ message: '퇴장 정지 경기 수는 정수여야 해요.' })
  @Min(1, { message: '퇴장 정지 경기 수는 1경기 이상이어야 해요.' })
  @Max(20, { message: '퇴장 정지 경기 수는 20경기를 넘을 수 없어요.' })
  redCardSuspensionMatches?: number | null;

  /**
   * 팀 파울 경고 기준 — 팀 누적 파울이 이 개수에 이르면 운영 콘솔이 "다음부터 세컨 페널티킥"으로 예고하고, 넘으면 "세컨 페널티킥"으로 알린다.
   * **생략·null = 기본값(5개).** 수정 요청에서 undefined 는 유지, null 은 기본값으로 되돌리기다.
   */
  @IsOptional()
  @IsInt({ message: '팀 파울 기준은 정수여야 해요.' })
  @Min(MIN_TEAM_FOUL_THRESHOLD, { message: `팀 파울 기준은 ${MIN_TEAM_FOUL_THRESHOLD}개 이상이어야 해요.` })
  @Max(MAX_TEAM_FOUL_THRESHOLD, { message: `팀 파울 기준은 ${MAX_TEAM_FOUL_THRESHOLD}개를 넘을 수 없어요.` })
  teamFoulThreshold?: number | null;

  /**
   * 진행 중인 경기의 팀 파울을 관전 화면(경기 상세)에 보여줄지. 생략 = 생성 시 꺼짐(false), 수정 시 유지.
   * 운영 콘솔의 팀 파울·경고에는 영향이 없고 경기가 진행 중일 때도 바꿀 수 있다.
   */
  // `@IsOptional()` 은 null 도 통과시킨다 — 이 컬럼은 NOT NULL 이라 null 은 막고 생략(undefined)만 허용한다.
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsBoolean({ message: '팀 파울 표시 여부는 켜짐/꺼짐으로 보내 주세요.' })
  showTeamFouls?: boolean;

  /**
   * 어드민이 허용한 전광판 표시 항목(standing/fouls/cards/scorers/clock).
   * 생략·null = 제한 없음(대회 공개 범위 기본값).
   */
  @IsOptional()
  @ValidateIf((_object, value: unknown) => value !== null)
  @IsObject({ message: '전광판 표시 항목은 객체 형태여야 해요.' })
  @ValidateNested()
  @Type(() => ScoreboardDisplayOptionsDto)
  scoreboardDisplayOptions?: ScoreboardDisplayOptionsDto | null;

  @IsOptional()
  @IsString()
  @MaxLength(TOURNAMENT_RULES_TEXT_MAX_LENGTH, {
    message: '대회 규정은 10,000자를 넘을 수 없어요.',
  })
  rulesText?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  refundPolicyText?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  prizePool?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  prizeSummary?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  prizeBreakdown?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  finalRankingLimit?: number | null;

  @IsOptional()
  @IsBoolean()
  promoHomeEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  promoHomeSubtitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  promoHomeImageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  promoHomeBadgeText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeDateText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeTeamsText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoHomeLocationText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  promoHomePrizeText?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  promoHomePriority?: number;

  @IsOptional()
  @IsBoolean()
  promoListEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  promoListSubtitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  promoListImageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  promoListBadgeText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListDateText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListTeamsText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promoListLocationText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  promoListPrizeText?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9999)
  promoListPriority?: number;
}

/** 공개 여부 전환 — 리그(UpdateLeagueVisibilityDto)와 같은 계약. */
export class UpdateTournamentVisibilityDto {
  // JSON 타입을 지킨다: 암묵 Boolean 변환은 문자열 "false" 를 true 로 바꾼다.
  @Transform(({ obj }) => obj.isPublic, { toClassOnly: true })
  @IsBoolean()
  isPublic!: boolean;
}

export class ChangeTournamentStatusDto {
  @IsIn(TOURNAMENT_STATUSES)
  status!: TournamentStatus;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class PublishBracketDto {
  /**
   * 공개 예약 시각(ISO). 생략하면 즉시 공개한다. 과거 시각은 서비스에서 거부한다
   * (즉시 공개와 구분되지 않아 운영자가 의도를 확인할 수 없다).
   */
  @IsOptional()
  @IsDateString()
  scheduledAt?: string;
}

export const TOURNAMENT_SWITCH_MODES = ['knockout', 'league', 'group_knockout', 'league_knockouts', 'staged'] as const;
export type TournamentSwitchMode = (typeof TOURNAMENT_SWITCH_MODES)[number];

export class SwitchTournamentFormatDto {
  @IsIn(TOURNAMENT_SWITCH_MODES, { message: '지원하지 않는 대회 방식이에요.' })
  mode!: TournamentSwitchMode;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '참가 팀 수는 정수여야 해요.' })
  @Min(2, { message: '참가 팀 수는 최소 2팀 이상이어야 해요.' })
  @Max(128, { message: '참가 팀 수는 128팀 이하로 설정해 주세요.' })
  teamCount?: number;

  @IsOptional()
  @IsBoolean()
  clearExistingBracket?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => StagePlanDto)
  stagePlan?: StagePlanDto;
}
