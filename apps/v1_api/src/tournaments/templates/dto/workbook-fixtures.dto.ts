import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, Min, Max, IsEnum, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';
import { V1TournamentGroupPhase } from '@prisma/client';

export class WorkbookFixtureDto {
  @Matches(/^[A-Za-z0-9_-]{1,40}$/) key!: string;
  @IsEnum(V1TournamentGroupPhase) phase!: V1TournamentGroupPhase;
  @IsString() @MaxLength(60) group!: string;
  @IsString() @MaxLength(40) round!: string;
  @IsOptional() @Matches(/^[A-Za-z0-9_-]{1,40}:(WINNER|LOSER)$/) homeSource?: string;
  @IsOptional() @Matches(/^[A-Za-z0-9_-]{1,40}:(WINNER|LOSER)$/) awaySource?: string;
}
export class WorkbookFixturesDto {
  @IsUUID() requestId!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(240) @ValidateNested({ each: true }) @Type(() => WorkbookFixtureDto) fixtures!: WorkbookFixtureDto[];
}

export class WorkbookRankDto {
  @IsUUID() slotId!: string;
  @IsUUID() expectedGroupId!: string;
  @IsInt() @Min(1) @Max(128) expectedRank!: number;
  @IsUUID() groupId!: string;
  @IsInt() @Min(1) @Max(128) rank!: number;
}
export class WorkbookRanksDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(256) @ValidateNested({ each: true }) @Type(() => WorkbookRankDto) changes!: WorkbookRankDto[];
}
