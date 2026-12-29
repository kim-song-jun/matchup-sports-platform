import { UnprocessableEntityException } from '@nestjs/common';
import type { Prisma, V1CompetitionConfigVersion } from '@prisma/client';
import type { CompetitionConfig } from './competition-config.types';
import { DEFAULT_SHOOTOUT_KICKS, parseDrawDecider, parseResultPolicy } from './competition-config.parse';
import { canonicalize } from './competition-config.validator';

type MatchDeciderInput = { shootoutKicks: number; decideDraws?: boolean; shootoutWinPoints?: number };

/**
 * `result` 에 승부차기 인원·리그 승부 가리기를 얹는다. 기본값(3명·꺼짐)이고 키가 원래 없으면 넣지 않는다 —
 * 아무것도 바꾸지 않은 저장이 새 설정 버전을 만들지 않게 한다.
 */
export function withMatchDecider(result: Prisma.JsonValue, decider: MatchDeciderInput): Prisma.JsonObject {
  const next = { ...(result as Prisma.JsonObject) };
  if (next.penaltyShootout !== undefined || decider.shootoutKicks !== DEFAULT_SHOOTOUT_KICKS) {
    next.penaltyShootout = { earlyStop: parseResultPolicy(result).earlyStop, initialKicks: decider.shootoutKicks };
  }
  if (decider.decideDraws !== undefined && (next.drawDecider !== undefined || decider.decideDraws)) {
    next.drawDecider = {
      enabled: decider.decideDraws,
      shootoutWinPoints: decider.shootoutWinPoints ?? parseDrawDecider(result).shootoutWinPoints,
    };
  }
  return next;
}

/** `result` 의 승부 결정 키만 `source` 것으로 바꾼다. */
export function withDeciderFrom(result: Prisma.JsonValue, source: Prisma.JsonValue): Prisma.JsonObject {
  const next = { ...(result as Prisma.JsonObject) };
  for (const key of ['penaltyShootout', 'drawDecider'] as const) {
    const value = (source as Prisma.JsonObject)[key];
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** A hash lookup is an index lookup; the immutable content and active sport still decide reuse. */
export function isReusableCompetitionPeriodConfig(
  stored: Pick<V1CompetitionConfigVersion, 'sportCode' | 'status' | 'periods' | 'events' | 'lineup' | 'result' | 'tieBreak' | 'visibility'>,
  sportCode: string,
  requested: CompetitionConfig,
): boolean {
  return stored.sportCode === sportCode && stored.status === 'ACTIVE' && canonicalize({
    periods: stored.periods, events: stored.events, lineup: stored.lineup,
    result: stored.result, tieBreak: stored.tieBreak, visibility: stored.visibility,
  }) === canonicalize(requested);
}

/** 연장 피리어드 — 0개(연장 없음), 1개(단판 「연장」), 2개(연장 전·후반). */
export function extraTimePeriods(minutes: readonly number[]): CompetitionConfig['periods'] {
  const names = minutes.length === 1
    ? [['EXTRA_TIME', '연장']]
    : [['EXTRA_FIRST_HALF', '연장 전반'], ['EXTRA_SECOND_HALF', '연장 후반']];
  return minutes.map((durationMinutes, index) => ({
    code: names[index][0], label: names[index][1], durationMinutes, extraTime: true,
  }));
}

/** 요청 값은 정규 피리어드만 바꾼다. 연장은 `extraMinutes` 를 주지 않으면 지금 것을 그대로 둔다. */
export function normalizeCompetitionPeriods(
  current: readonly CompetitionConfig['periods'][number][],
  requested: readonly { durationMinutes: number }[],
  extraMinutes?: readonly number[],
): CompetitionConfig['periods'] {
  const extra = extraMinutes === undefined ? current.filter((period) => period.extraTime) : extraTimePeriods(extraMinutes);
  return [...normalizeRegularPeriods(current.filter((period) => !period.extraTime), requested), ...extra];
}

function normalizeRegularPeriods(
  current: readonly CompetitionConfig['periods'][number][],
  requested: readonly { durationMinutes: number }[],
): CompetitionConfig['periods'] {
  if (requested.length === 0) {
    throw new UnprocessableEntityException({ code: 'TOURNAMENT_PERIODS_REQUIRED', message: '피리어드는 하나 이상 필요해요.' });
  }
  const usedCodes = new Set(current.map((period) => period.code));
  if (usedCodes.size !== current.length) {
    throw new UnprocessableEntityException({
      code: 'COMPETITION_PERIODS_UNAVAILABLE',
      message: '현재 대회의 피리어드 코드가 중복돼 있어요. 먼저 유효한 경기 설정 버전을 연결해 주세요.',
    });
  }
  const shrinkingStandardHalves = requested.length === 1 && current.length >= 2 && current[0]?.code === 'FIRST_HALF' && current[1]?.code === 'SECOND_HALF';
  const expandingSinglePeriod = current.length === 1 && current[0]?.code === 'SINGLE_PERIOD' && requested.length > 1;
  // 단판을 다시 둘로 나누면 이전 행('단일')을 이어 받지 않고 전·후반으로 되돌린다 — 이어 받으면 '단일'·'2피리어드'가 저장된다.
  if (requested.length === 2 && current.length === 1 && current[0]?.code === 'SINGLE_PERIOD') {
    return requested.map((period, index) => ({
      code: index === 0 ? 'FIRST_HALF' : 'SECOND_HALF',
      label: index === 0 ? '전반' : '후반',
      durationMinutes: period.durationMinutes,
      extraTime: false,
    }));
  }
  return requested.map((period, index) => {
    const previous = expandingSinglePeriod ? undefined : current[index];
    let code = previous?.code;
    if (!code) {
      let suffix = index + 1;
      code = `PERIOD_${suffix}`;
      while (usedCodes.has(code)) code = `PERIOD_${++suffix}`;
      usedCodes.add(code);
    }
    return {
      code: shrinkingStandardHalves ? 'SINGLE_PERIOD' : code,
      label: shrinkingStandardHalves ? '단일' : (previous?.label ?? `${index + 1}피리어드`),
      durationMinutes: period.durationMinutes,
      extraTime: false,
    };
  });
}
