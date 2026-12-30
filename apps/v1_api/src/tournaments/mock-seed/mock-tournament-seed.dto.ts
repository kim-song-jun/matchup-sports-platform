import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { TOURNAMENT_FORMATS, type TournamentFormat } from '../dto/admin-tournament.dto';
export const MOCK_SEED_FORMATS = [...TOURNAMENT_FORMATS, 'ranked_leagues', 'staged'] as const;
export type MockSeedFormat = TournamentFormat | 'ranked_leagues' | 'staged';

export const MOCK_SEED_STATUSES = ['open', 'in_progress', 'completed'] as const;
export type MockSeedStatus = (typeof MOCK_SEED_STATUSES)[number];
/** 목업 한 번에 넣을 수 있는 최대 팀 수. */
export const MOCK_SEED_MAX_TEAMS = 32;
/**
 * 한 조 라운드로빈(리그·조별리그+토너먼트)에 결과까지 채울 수 있는 최대 팀 수. 결과는 경기마다 실제 콘솔
 * 명령을 밟아서 32팀(496경기)이면 로컬에서도 53초가 걸려 alpha 프록시 60초에 잘린다. 16팀(120경기)까지만.
 */
export const MOCK_SEED_MAX_TEAMS_WITH_RESULTS = 16;

export const MOCK_SEED_SPORTS = ['futsal', 'soccer'] as const;
export type MockSeedSport = (typeof MOCK_SEED_SPORTS)[number];

export class MockSeedAvailabilityQueryDto {
  @IsOptional()
  @IsIn(MOCK_SEED_SPORTS)
  sport?: MockSeedSport;
}

/**
 * 목업 대회 생성 조건.
 *
 * 명단(V1TournamentPlayer)은 항상 채운다. 라인업은 기본적으로 비워 둔다 — 라인업 제출을 손으로
 * 테스트하는 게 목적이기 때문이다. 다만 그 뒤 단계(경기 진행·기록·후기)를 테스트할 때는 매번
 * 손으로 라인업을 넣는 게 방해가 되므로 withLineups 로 제출된 상태를 고를 수 있다.
 */
export class CreateMockTournamentDto {
  /** 종목. 생략하면 풋살. */
  @IsOptional()
  @IsIn(MOCK_SEED_SPORTS)
  sport?: MockSeedSport;

  /** 출전 인원(GK 포함). 생략하면 종목 기본값(풋살 6 · 축구 11). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(11)
  lineupMaxPlayers?: number;

  @IsOptional()
  @IsIn(MOCK_SEED_FORMATS)
  format?: MockSeedFormat;

  /** 참가 팀 수. 조별리그+토너먼트·정규리그+N개 토너먼트는 4팀씩 조를 나눈다. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(MOCK_SEED_MAX_TEAMS)
  teamCount?: number;

  @IsOptional()
  @IsIn(MOCK_SEED_STATUSES)
  status?: MockSeedStatus;

  /** 경기 결과까지 채운다. status=completed 면 자동으로 켜진다(결과 없는 종료 대회는 후기 대상이 없다). */
  @IsOptional()
  @IsBoolean()
  withResults?: boolean;

  /** 후기를 바로 쓸 수 있는 상태로 만든다(종료 + 결과 + 공식 확정). */
  @IsOptional()
  @IsBoolean()
  reviewReady?: boolean;

  /**
   * 최소 인원을 충족한 각 팀 명단 전체를 출전자로 등록하고 1명을 골키퍼로 지정해
   * 라인업을 제출한다. 기본값 false — 라인업 제출 자체를 테스트하려면 비어 있어야 한다.
   */
  @IsOptional()
  @IsBoolean()
  withLineups?: boolean;

  /** 대회 이름 꼬리표. 비우면 조건으로 자동 생성한다. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  titleSuffix?: string;

  /** 지정하면 이 팀들로만 대회를 만든다(시연용 가상 팀 등). 순서가 조 편성 순서이고 teamCount 는 이 길이로 정해진다. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(MOCK_SEED_MAX_TEAMS)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  teamIds?: string[];

  /** 지정하면 `(목업) MMDD-HHMM` 꼬리표 없이 이 이름 그대로 쓴다(시연용). */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  exactTitle?: string;

  /** 대회·경기 장소 이름. 비우면 「목업 테스트 경기장」. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  venue?: string;

  /** 정규리그+N개 토너먼트에서 결선 경기 몇 개를 「진행 중(LIVE)」으로 남길지(득점·파울·카드 기록 포함). 결과를 채울 때만 쓴다. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(4)
  liveCount?: number;
}
