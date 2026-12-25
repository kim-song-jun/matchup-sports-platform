import type { V1TournamentFixture, V1TournamentFixtureResult } from '@/types/api';

/** 결승 밖에서 순위를 가르는 경기 — 단계(phase)와 경기 이름(round) 두 어휘가 섞여 저장된다. */
const PLACEMENT_MATCHES = [
  { winnerPos: 3, rounds: ['third_place', '3·4위전'] },
  { winnerPos: 5, rounds: ['fifth_place', '5·6위전'] },
] as const;

export const PLACEMENT_PHASES: readonly string[] = PLACEMENT_MATCHES.map((match) => match.rounds[0]);

/** 승부차기까지 본 승리 쪽. 비겼으면 null. */
export function getWinnerSide(result: V1TournamentFixtureResult): 'home' | 'away' | null {
  const { homeScore, awayScore, hasPenalty, homePenaltyScore, awayPenaltyScore } = result;
  const [home, away] = hasPenalty && homePenaltyScore !== null && awayPenaltyScore !== null
    ? [homePenaltyScore, awayPenaltyScore]
    : [homeScore, awayScore];
  if (home === away) return null;
  return home > away ? 'home' : 'away';
}

/**
 * 3·4위전과 5·6위전이 정하는 순위(3·4위, 5·6위). 결과가 없거나 승패가 갈리지 않은 경기는 순위를 만들지 않는다.
 * 팀 이름이 공개되지 않았으면 `name` 이 null 이다 — 줄을 뺄지 대체 문구를 쓸지는 화면이 정한다.
 */
export function placementRanks(
  fixtures: readonly V1TournamentFixture[],
  roundOf: (fixture: V1TournamentFixture) => string | null | undefined = (fixture) => fixture.round,
): Array<{ pos: number; name: string | null }> {
  return PLACEMENT_MATCHES.flatMap(({ winnerPos, rounds }) => {
    const fixture = fixtures.find((row) => row.result !== null && (rounds as readonly string[]).includes(roundOf(row) ?? ''));
    const winner = fixture?.result ? getWinnerSide(fixture.result) : null;
    if (!fixture || winner === null) return [];
    const [won, lost] = winner === 'home'
      ? [fixture.homeTeamName, fixture.awayTeamName]
      : [fixture.awayTeamName, fixture.homeTeamName];
    return [{ pos: winnerPos, name: won ?? null }, { pos: winnerPos + 1, name: lost ?? null }];
  });
}
