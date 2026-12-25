import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  Matches,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { V1GameEventType } from '@prisma/client';

export class ListGameEventsQueryDto {
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) {
      return 0;
    }
    if (typeof value !== 'string' || !/^[0-9]+$/.test(value)) {
      return Number.NaN;
    }
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) ? parsed : Number.NaN;
  })
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  afterSequence: string | number = 0;

  get validatedAfterSequence(): number {
    if (
      typeof this.afterSequence !== 'number' ||
      !Number.isSafeInteger(this.afterSequence) ||
      this.afterSequence < 0
    ) {
      throw new TypeError('afterSequence must be a validated safe non-negative integer');
    }
    return this.afterSequence;
  }
}

export class AppendGameEventDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsString()
  @IsNotEmpty()
  clientEventId!: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'takeoverToken must contain a non-whitespace character' })
  takeoverToken?: string;

  @IsEnum(V1GameEventType)
  type!: V1GameEventType;

  @IsOptional()
  @IsUUID()
  sideId?: string;

  @IsOptional()
  @IsUUID()
  participantId?: string;

  @IsOptional()
  @IsUUID()
  assistParticipantId?: string | null;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  period!: number;

  // No @Max here on purpose — see the matching comment on
  // `validateEventShape` in `../core/game-invariants.ts` (alpha "452′"
  // incident): a hard upper bound would 422-reject a legitimate late
  // capture instead of just flagging it.
  @Type(() => Number)
  @IsInt()
  @Min(0)
  clockMs!: number;

  @IsDateString()
  occurredAt!: string;

  @IsObject()
  payload!: Record<string, unknown>;
}

export class ReverseGameEventDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsString()
  @IsNotEmpty()
  clientEventId!: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'takeoverToken must contain a non-whitespace character' })
  takeoverToken?: string;

  @IsString()
  @IsNotEmpty()
  reason!: string;
}

/**
 * MD-QA #187 — 확정 전 운영 콘솔의 사건 시각 정정. 다른 콘솔 커맨드와 같은 경계를 지난다:
 * `expectedVersion`(낙관적 동시성) · `clientEventId` = `Idempotency-Key` · 대회 경기는 takeover 토큰.
 * 피리어드는 받지 않는다 — 시각은 원본과 **같은 피리어드 안에서만** 바뀐다. 상한(피리어드 길이·실제
 * 경과 시간)은 경기마다 달라 서버가 검사한다(`EVENT_CLOCK_OUT_OF_RANGE`).
 */
export class CorrectGameEventTimeDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsString()
  @IsNotEmpty()
  clientEventId!: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'takeoverToken must contain a non-whitespace character' })
  takeoverToken?: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  clockMs!: number;

  @IsString()
  @Matches(/\S/, { message: 'reason must contain a non-whitespace character' })
  @MaxLength(200)
  reason!: string;
}

/**
 * Issue #376 fix: in-place assist attach/detach for an already-persisted
 * GOAL event. Replaces the old "reverseEvent the GOAL, then re-submit a new
 * GOAL with assistParticipantId set" two-step flow (see
 * `GamesService.assignGoalAssist`'s doc comment for the full root-cause —
 * that flow raced the offline queue's `expectedVersion` and left the
 * original+CORRECTION+resubmitted-GOAL all visible in the event log).
 *
 * `assistParticipantId` is required (not `?:`) — unlike
 * `AppendGameEventDto.assistParticipantId`, this DTO's entire purpose is to
 * set the field, so the caller must say explicitly what they want: a
 * participant id to attach, or `null` to detach a previously-attached
 * assist. Detach shares this same command rather than getting its own
 * endpoint because it is the exact same in-place mutation of the same
 * field on the same row — a separate "unassign" endpoint would just be this
 * one with a narrower body.
 */
export class AssignGoalAssistDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsString()
  @IsNotEmpty()
  clientEventId!: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'takeoverToken must contain a non-whitespace character' })
  takeoverToken?: string;

  @ValidateIf((dto: AssignGoalAssistDto) => dto.assistParticipantId !== null)
  @IsUUID()
  assistParticipantId!: string | null;
}

/** 경기 중 기록의 선수 바꾸기. 규칙(같은 팀·카드 제한·어시스트 비움)은 `event-player-change.ts`. */
export class ChangeGameEventPlayerDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsString()
  @IsNotEmpty()
  clientEventId!: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'takeoverToken must contain a non-whitespace character' })
  takeoverToken?: string;

  @IsUUID()
  participantId!: string;
}

/** 경기 중 카드의 팀 파울 여부 바꾸기. 규칙은 `event-team-foul-change.ts` 에 있다. */
export class ChangeCardTeamFoulDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @IsString()
  @IsNotEmpty()
  clientEventId!: string;

  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'takeoverToken must contain a non-whitespace character' })
  takeoverToken?: string;

  @IsBoolean()
  teamFoul!: boolean;
}
