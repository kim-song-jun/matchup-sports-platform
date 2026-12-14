import { planLeagueTemplate, resolveTemplateSlots } from './league-template-plan';

const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

describe('planLeagueTemplate', () => {
  it.each([
    { teamCount: 2, legs: 1 as const, fixtures: 1, rounds: 1 },
    { teamCount: 2, legs: 2 as const, fixtures: 2, rounds: 2 },
    { teamCount: 3, legs: 1 as const, fixtures: 3, rounds: 3 },
    { teamCount: 4, legs: 1 as const, fixtures: 6, rounds: 3 },
    { teamCount: 4, legs: 2 as const, fixtures: 12, rounds: 6 },
    { teamCount: 5, legs: 1 as const, fixtures: 10, rounds: 5 },
    { teamCount: 6, legs: 2 as const, fixtures: 30, rounds: 10 },
    { teamCount: 12, legs: 1 as const, fixtures: 66, rounds: 11 },
    { teamCount: 4, legs: 3 as const, fixtures: 18, rounds: 9 },
    { teamCount: 4, legs: 4 as const, fixtures: 24, rounds: 12 },
  ])('$teamCount팀 × $legs회전 = 경기 $fixtures · 라운드 $rounds', ({ teamCount, legs, fixtures, rounds }) => {
    const plan = planLeagueTemplate({ teamCount, legs });
    expect(plan.fixtures).toHaveLength(fixtures);
    expect(plan.totalRounds).toBe(rounds);
    expect(plan.slotPositions).toEqual(Array.from({ length: teamCount }, (_, index) => index + 1));
  });

  it('모든 쌍이 정확히 legs 번 만나고, 2회전이면 홈/원정이 서로 한 번씩이다', () => {
    const plan = planLeagueTemplate({ teamCount: 5, legs: 2 });
    const byPair = new Map<string, Array<[number, number]>>();
    for (const fixture of plan.fixtures) {
      const key = pairKey(fixture.homePosition, fixture.awayPosition);
      byPair.set(key, [...(byPair.get(key) ?? []), [fixture.homePosition, fixture.awayPosition]]);
    }
    expect(byPair.size).toBe(10);
    for (const meetings of byPair.values()) {
      expect(meetings).toHaveLength(2);
      expect(meetings[0][0]).toBe(meetings[1][1]);
      expect(meetings[0][1]).toBe(meetings[1][0]);
    }
  });

  it('한 라운드에 같은 자리가 두 번 나오지 않고 자리 번호는 1..teamCount 안이다', () => {
    for (const teamCount of [2, 3, 4, 7, 12, 20]) {
      const plan = planLeagueTemplate({ teamCount, legs: 2 });
      const seen = new Set<string>();
      for (const fixture of plan.fixtures) {
        expect(fixture.homePosition).not.toBe(fixture.awayPosition);
        for (const position of [fixture.homePosition, fixture.awayPosition]) {
          expect(position).toBeGreaterThanOrEqual(1);
          expect(position).toBeLessThanOrEqual(teamCount);
          const roundKey = `${fixture.round}:${position}`;
          expect(seen.has(roundKey)).toBe(false);
          seen.add(roundKey);
        }
      }
    }
  });

  it('경기는 라운드 오름차순이고 라운드는 1부터 빠짐없이 이어진다', () => {
    const plan = planLeagueTemplate({ teamCount: 6, legs: 2 });
    const rounds = plan.fixtures.map((fixture) => fixture.round);
    expect(rounds).toEqual([...rounds].sort((a, b) => a - b));
    expect([...new Set(rounds)]).toEqual(Array.from({ length: plan.totalRounds }, (_, index) => index + 1));
  });

  it.each([3, 4, 5, 12])('%i회전에서도 모든 쌍이 legs번 만나고 홀수/짝수 회전에 따라 홈·원정이 번갈아 선다', (legs) => {
    const plan = planLeagueTemplate({ teamCount: 4, legs });
    const byPair = new Map<string, Array<[number, number]>>();
    for (const fixture of plan.fixtures) {
      const key = pairKey(fixture.homePosition, fixture.awayPosition);
      byPair.set(key, [...(byPair.get(key) ?? []), [fixture.homePosition, fixture.awayPosition]]);
    }
    expect(byPair.size).toBe(6);
    for (const meetings of byPair.values()) {
      expect(meetings).toHaveLength(legs);
      expect(meetings[0][0]).toBe(meetings[2][0]);
      expect(meetings[0][0]).toBe(meetings[1][1]);
    }
  });

  it('fixtureCount로 경기 수를 자르면 그만큼만 남기고 totalRounds도 마지막 라운드에 맞춘다', () => {
    // 4팀 2회전(총 12경기, 라운드당 2경기, 총 6라운드) 중 7경기만 만들면 4라운드까지만 남는다.
    const plan = planLeagueTemplate({ teamCount: 4, legs: 2, fixtureCount: 7 });
    expect(plan.fixtures).toHaveLength(7);
    expect(plan.totalRounds).toBe(4);
    expect(plan.fixtures[6].round).toBe(4);
  });

  it('legs가 1..300 범위 밖이면 오류를 던진다', () => {
    expect(() => planLeagueTemplate({ teamCount: 4, legs: 0 })).toThrow();
    expect(() => planLeagueTemplate({ teamCount: 4, legs: 301 })).toThrow();
  });

  it('resolveTemplateSlots에 날짜를 null로 주면 startAt/endAt 모두 null인 슬롯을 반환한다', () => {
    const plan = planLeagueTemplate({ teamCount: 4, legs: 1 });
    const slots = resolveTemplateSlots(plan, null, { gamesPerDay: 2, gameDurationMinutes: 20, breakMinutes: 5 });
    expect(slots).toHaveLength(6);
    expect(slots.map((slot) => [slot.matchday, slot.orderInDay, slot.startAt, slot.endAt])).toEqual([
      [1, 1, null, null],
      [1, 2, null, null],
      [2, 1, null, null],
      [2, 2, null, null],
      [3, 1, null, null],
      [3, 2, null, null],
    ]);
  });
});
