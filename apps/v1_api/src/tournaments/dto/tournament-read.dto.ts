import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsBoolean,
  IsIn,
  IsInt,
  IsDateString,
  Matches,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PROVINCE_NAMES } from '../../places/region-names';
import { MAX_PAGE_NUMBER } from '../../common/pagination/page-args';
import {
  COMPETITION_LIST_KINDS,
  type CompetitionListKind,
} from '../tournament-surface';

/**
 * **공개 대회의 status 집합.** 대회가 공개 표면에 나올 수 있는 상태들이다.
 *
 * ⚠️ **이건 "목록 필터가 받는 값" 이 아니다.** 두 개념이 갈렸다 — 목록 입력 범위는 아래
 * `COMPETITION_LIST_STATUSES` 이고 거기엔 `draft` 가 있다. 이 배열만 보고
 * *"draft 는 어디서도 안 받는다"* 로 읽으면 틀린다.
 *
 * ⚠️ **이 상수는 캠페인 조회도 쓴다**(`tournament-campaign-read.service.ts`). 목록에 값을
 * 더하려고 여기를 늘리면 **그 소비처의 공개 범위까지 함께 넓어진다** — 그래서 `draft` 는
 * 여기가 아니라 아래 목록 전용 배열에만 들어갔다.
 */
export const PUBLIC_TOURNAMENT_STATUSES = [
  'open',
  'closed',
  'in_progress',
  'completed',
] as const;
export type PublicTournamentStatus = (typeof PUBLIC_TOURNAMENT_STATUSES)[number];

/**
 * **목록 필터가 받는 입력 범위.** 위 공개 status 에 `draft` 를 더한다 — 정규 리그의 `draft`
 * 는 **"예정"** 이고 사용자가 고를 수 있어야 하는 상태이기 때문이다(2026-09-01 확정).
 *
 * ⚠️ **받는다 ≠ 열린다.** 서비스가 `draft` 를 **`kind: regular_league` 와 묶어서** 건다
 * (`tournaments-read.service.ts`). 그래서 대회 표면(`kind` 기본값 또는 `tournament`)과는
 * **조건이 서로 모순이라 결과가 나올 수 없다** — 대회의 `draft`(운영자 준비 중)는 이 값을
 * 줘도 계속 안 나온다.
 *
 * 안전성의 근거가 **검증이 아니라 모순**이라는 점이 중요하다. 이 `@IsIn` 을 누가 넓혀도
 * 대회 draft 는 여전히 안 샌다 — 반대로, 서비스의 그 묶음을 풀면 이 배열이 그대로 구멍이
 * 된다. 둘 중 서비스 쪽이 진짜 게이트다.
 */
export const TOURNAMENT_PROMO_SURFACES = ['home', 'list'] as const;
export type TournamentPromoSurface = (typeof TOURNAMENT_PROMO_SURFACES)[number];

export const COMPETITION_LIST_STATUSES = [...PUBLIC_TOURNAMENT_STATUSES, 'draft'] as const;
export type CompetitionListStatus = (typeof COMPETITION_LIST_STATUSES)[number];

export class TournamentListQueryDto {
  @IsOptional()
  @IsIn(['true'])
  withTotal?: 'true';

  /**
   * 카드 오른쪽 위 상태 배지와 1:1인 목록 필터. 목록 정렬 그룹과 같은 값이라 배지·필터·순서가 어긋나지 않는다
   * (`tournament-list-query.ts` 의 `GROUP_RANK_SQL`). `preparing` 은 정규 리그 초안만 담는다 — 대회 초안은 비공개다.
   */
  @IsOptional()
  @IsIn(['preparing', 'recruiting', 'recruit_closed', 'ongoing', 'completed'])
  stage?: 'preparing' | 'recruiting' | 'recruit_closed' | 'ongoing' | 'completed';

  @IsOptional()
  @IsIn(['league', 'knockout', 'group_knockout', 'league_knockouts'])
  format?: 'league' | 'knockout' | 'group_knockout' | 'league_knockouts';

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  dateFrom?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^(?!0000)\d{4}-\d{2}-\d{2}$/)
  dateTo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  feeMin?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  feeMax?: number;

  @IsOptional()
  @IsIn(COMPETITION_LIST_STATUSES)
  status?: CompetitionListStatus;

  @IsOptional()
  @IsUUID()
  sportId?: string;

  /**
   * 이 팀이 **참가 확정(`confirmed`)** 된 대회·리그만. 팀 상세의 "참가 중인 경기 > 대회" 탭이 쓴다.
   * 공개 리그 목록의 `teamId`(`ListLeagueMatchesQueryDto`)와 같은 기준이라 공개 범위가 넓어지지 않는다 —
   * 접수 전·접수 중 정규 리그는 참가팀을 감추므로 뺀다. 신청 중·대기·취소는 담지 않는다.
   * 끝난 대회(종료·취소, 또는 마지막 날이 오늘(KST) 이전)도 뺀다 — `isCompetitionOver` 와 같은 기준(2026-12-07).
   */
  @IsOptional()
  @IsUUID()
  teamId?: string;

  /**
   * 담을 종류. **기본값은 `tournament`** — 지금까지의 동작을 그대로 유지한다.
   *
   * 기본값을 `all` 로 두지 않은 이유: 이 파라미터만 들어가고 화면이 아직 두 종류를 그리지
   * 못하는 창에서, `/tournaments` 를 여는 기존 사용자가 **구분되지 않는 섞인 목록**을 보게
   * 된다(대회는 참가비·정원, 리그는 시즌 기간·티어라 카드가 담는 정보가 다르다).
   * 화면이 준비된 뒤 기본값을 `all` 로 뒤집는다.
   */
  @IsOptional()
  @IsIn(COMPETITION_LIST_KINDS)
  kind?: CompetitionListKind;

  /**
   * 이 지역(시/도면 하위 구/군 포함)의 대회·리그를 **각 상태 묶음 안에서** 먼저 보여 준다. 걸러 내지 않고, 묶음 순서와 묶음 안 순서는 그대로다.
   * 지역이 없는 대회·리그는 어느 지역에도 속하지 않는다. 사용자의 활동 지역은 서버가 읽지 않고 호출한 쪽이 명시한다.
   * 더 보기 커서는 같은 값으로 이어 읽어야 순서가 맞는다.
   */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  preferRegionId?: string;

  /** 시·도 짧은 이름으로 거른다. 여러 곳은 쉼표로 잇고(「서울,경기」) 하나라도 맞으면 담는다. 연결된 지역이 없으면 구장 주소의 첫 낱말로 판단한다 — 카드의 `region` 과 같은 규칙이다. */
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',') : value))
  @ArrayMaxSize(PROVINCE_NAMES.length)
  @IsIn(PROVINCE_NAMES, { each: true })
  sido?: string[];

  /** 끝난 대회·리그를 최근 2개만 담는다(목록 첫 화면). 나머지는 `stage=completed` 로 따로 읽는다. 개수(`stageCounts`)는 전부 센다. */
  @IsOptional()
  @IsIn(['true'])
  completedPreview?: 'true';

  /** 대회·리그(체계) 이름, 구장 이름·주소, 지역 부분 일치(대소문자 무시). 공백으로 나눈 낱말이 모두 맞아야 한다. 매치·팀·리그 목록의 `query` 와 같은 길이 제한이다. 공개 범위·상태 조건 위에 더해 거른다. */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(/^[^\u0000]*$/u, { message: 'query 에 NUL 문자를 넣을 수 없어요.' })
  query?: string;

  @IsOptional()
  // 성별 미지정(`null`)은 필터로 고르지 않는다(2026-11-06). 값이 비어 있는 옛 대회·리그는 성별 필터를 걸지 않을 때만 나온다.
  // 대회·리그 모두에 걸린다(2026-11-06) — 리그도 만들 때 성별을 고른다.
  @IsIn(['mixed', 'male', 'female'])
  genderCategory?: 'mixed' | 'male' | 'female';

  /**
   * 관리자가 홍보를 켠 것만(`home` = 홈 "오늘의 추천", `list` = 대회 목록 캐러셀). 공개 범위·상태 조건 위에 더해 거른다.
   * 순서는 목록 순서 그대로라 홍보 우선순위 정렬은 화면이 한다.
   */
  @IsOptional()
  @IsIn(TOURNAMENT_PROMO_SURFACES)
  promo?: TournamentPromoSurface;

  @IsOptional()
  @IsString()
  cursor?: string;

  // 데스크톱 대회 목록은 "몇 페이지째인지"가 보여야 한다 — cursor 만으로는 "더 보기"를
  // 계속 누르는 것 말고 위치를 옮길 방법이 없다(오너 지적: "더보기눌러서 다음다음
  // 넘어가는게 그게 좀 어려운것같고"). cursor 도 계속 받아 모바일 무한 스크롤과 기존
  // 호출자를 깨뜨리지 않고, 둘 다 오면 page 가 이긴다 — `paginationArgs` 참고.
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: '페이지 번호는 정수여야 해요.' })
  @Min(1, { message: '페이지 번호는 1 이상이어야 해요.' })
  @Max(MAX_PAGE_NUMBER, { message: '페이지 번호가 너무 커요.' })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}

export class CompetitionMatchDayQueryDto {
  /** 목록 탭과 같은 값. 기본은 `all` 이다. */
  @IsOptional()
  @IsIn(COMPETITION_LIST_KINDS)
  kind?: CompetitionListKind;
}

export class CompetitionMatchDatesQueryDto extends CompetitionMatchDayQueryDto {
  @Matches(/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/)
  month!: string;
}

/**
 * 어드민 공지 생성 DTO.
 * audience는 공개 시 tournament_announcement_published 알림 수신 대상(신청 팀) 필터로 사용된다.
 * publish=true이면 publishedAt=now()로 즉시 공개 처리.
 */
export const ANNOUNCEMENT_AUDIENCES = [
  'public',
  'all_registered',
  'confirmed_only',
  'waitlist',
] as const;
export type AnnouncementAudience = (typeof ANNOUNCEMENT_AUDIENCES)[number];

export const ANNOUNCEMENT_CATEGORIES = [
  'general',
  'venue',
  'sponsor',
  'media',
  'results',
  'review',
] as const;
export type AnnouncementCategory = (typeof ANNOUNCEMENT_CATEGORIES)[number];

export class CreateAnnouncementDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsString()
  @MaxLength(10000)
  body!: string;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_AUDIENCES)
  audience?: AnnouncementAudience;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_CATEGORIES)
  category?: AnnouncementCategory;

  @IsOptional()
  @IsBoolean()
  publish?: boolean;
}

export class UpdateAnnouncementDto {
  @IsString()
  @MaxLength(200)
  title!: string;

  @IsString()
  @MaxLength(10000)
  body!: string;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_CATEGORIES)
  category?: AnnouncementCategory;

  @IsOptional()
  @IsIn(ANNOUNCEMENT_AUDIENCES)
  audience?: AnnouncementAudience;

  @IsOptional()
  @IsBoolean()
  publish?: boolean;
}
