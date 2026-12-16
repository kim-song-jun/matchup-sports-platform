import { UnprocessableEntityException } from '@nestjs/common';
import { generateRoundRobinFixtures, matchdayCountOf, resolveFixtureTimeSlots } from './round-robin-schedule';

export const LEAGUE_TEMPLATE_MIN_TEAMS = 2;
export const LEAGUE_TEMPLATE_MAX_TEAMS = 20;
export const LEAGUE_TEMPLATE_MIN_LEGS = 1;
export const LEAGUE_TEMPLATE_MAX_FIXTURES = 300;
export const LEAGUE_TEMPLATE_MAX_LEGS = LEAGUE_TEMPLATE_MAX_FIXTURES;

export type LeagueTemplatePlan = {
  slotPositions: number[];
  fixtures: Array<{ round: number; homePosition: number; awayPosition: number }>;
  totalRounds: number;
};

/**
 * 정규 리그 빈 경기 계획. 팀 자리를 1..N 순번으로 두고 라운드로빈 페어링을 그대로 쓴다.
 * 자리 순번을 두 자리 0 패딩 문자열 id 로 넘기는 이유: 커널의 홈 균형 tie-break 가 id 를 문자열로
 * 비교하므로 `'2' < '10'` 같은 사전식 역전을 막는다.
 */
export function planLeagueTemplate(input: {
  teamCount: number;
  legs: number;
  fixtureCount?: number | null;
}): LeagueTemplatePlan {
  if (!Number.isInteger(input.teamCount) || input.teamCount < LEAGUE_TEMPLATE_MIN_TEAMS || input.teamCount > LEAGUE_TEMPLATE_MAX_TEAMS) {
    throw new UnprocessableEntityException({
      code: 'BRACKET_TEMPLATE_UNSUPPORTED',
      message: `팀 수는 ${LEAGUE_TEMPLATE_MIN_TEAMS}~${LEAGUE_TEMPLATE_MAX_TEAMS}팀이어야 해요.`,
    });
  }
  if (!Number.isInteger(input.legs) || input.legs < LEAGUE_TEMPLATE_MIN_LEGS || input.legs > LEAGUE_TEMPLATE_MAX_LEGS) {
    throw new UnprocessableEntityException({
      code: 'BRACKET_TEMPLATE_UNSUPPORTED',
      message: `회전 수는 ${LEAGUE_TEMPLATE_MIN_LEGS}~${LEAGUE_TEMPLATE_MAX_LEGS}회전이어야 해요.`,
    });
  }
  const slotPositions = Array.from({ length: input.teamCount }, (_, index) => index + 1);
  const cycleRounds = input.teamCount % 2 === 0 ? input.teamCount - 1 : input.teamCount;
  const gamesPerRound = Math.floor(input.teamCount / 2);
  const totalCycleRounds = Math.min(cycleRounds * input.legs, Math.ceil((input.fixtureCount ?? Infinity) / gamesPerRound));
  const idOf = (position: number) => String(position).padStart(2, '0');
  const allFixtures = generateRoundRobinFixtures(slotPositions.map(idOf), totalCycleRounds).map((fixture) => ({
    round: fixture.round,
    homePosition: Number(fixture.homeTeamId),
    awayPosition: Number(fixture.awayTeamId),
  }));
  const fixtures = input.fixtureCount == null ? allFixtures : allFixtures.slice(0, input.fixtureCount);
  const totalRounds = fixtures.length === 0 ? 0 : fixtures[fixtures.length - 1].round;
  return { slotPositions, fixtures, totalRounds };
}

export type LeagueTemplateTiming = { gameDurationMinutes: number; breakMinutes: number; gamesPerDay: number };
export type LeagueTemplateSlot = { matchday: number; orderInDay: number; startAt: Date | null; endAt: Date | null };

/** Dates needed: one per round, or `ceil(fixtures / gamesPerDay)` when a daily game count is set. */
export function templateMatchdayCount(plan: LeagueTemplatePlan, gamesPerDay: number | undefined): number {
  return gamesPerDay === undefined ? plan.totalRounds : matchdayCountOf(plan.fixtures, gamesPerDay);
}

/**
 * Start/end time of every template fixture, in plan order. Without `timing` a whole round shares one start
 * and has no end; with it the day's games run back to back on one pitch (`resolveFixtureTimeSlots`).
 * When `matchdayStartAts` is `null` (날짜 미정), every fixture gets `startAt: null, endAt: null` while keeping
 * its `matchday` and `orderInDay` grouping.
 * Template creation and the dry-run preview both call this so they cannot disagree.
 */
export function resolveTemplateSlots(
  plan: LeagueTemplatePlan,
  matchdayStartAts: readonly Date[],
  timing: LeagueTemplateTiming | null,
): Array<{ matchday: number; orderInDay: number; startAt: Date; endAt: Date | null }>;
export function resolveTemplateSlots(
  plan: LeagueTemplatePlan,
  matchdayStartAts: readonly Date[] | null,
  timing: LeagueTemplateTiming | null,
): LeagueTemplateSlot[];
export function resolveTemplateSlots(
  plan: LeagueTemplatePlan,
  matchdayStartAts: readonly Date[] | null,
  timing: LeagueTemplateTiming | null,
): LeagueTemplateSlot[] {
  if (matchdayStartAts === null) {
    const seenByDay = new Map<number, number>();
    return plan.fixtures.map((fixture, index) => {
      const matchday = timing === null ? fixture.round : Math.floor(index / timing.gamesPerDay) + 1;
      const orderInDay = (seenByDay.get(matchday) ?? 0) + 1;
      seenByDay.set(matchday, orderInDay);
      return { matchday, orderInDay, startAt: null, endAt: null };
    });
  }
  if (timing === null) {
    const seenByRound = new Map<number, number>();
    return plan.fixtures.map((fixture) => {
      const orderInDay = (seenByRound.get(fixture.round) ?? 0) + 1;
      seenByRound.set(fixture.round, orderInDay);
      return { matchday: fixture.round, orderInDay, startAt: matchdayStartAts[fixture.round - 1], endAt: null };
    });
  }
  return resolveFixtureTimeSlots(plan.fixtures, matchdayStartAts, timing);
}
