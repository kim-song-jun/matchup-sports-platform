import { describe, expect, it } from 'vitest';
import type { V1TournamentDetail, V1TournamentFixtureResult, V1TournamentStanding } from '@/types/api';
import { getAwardRankings } from '@/app/tournaments/[id]/awards/awards-page-client';

function standing(position: number, registrationId: string, teamName: string): V1TournamentStanding {
  return {
    registrationId,
    teamId: `team-${registrationId}`,
    teamName,
    teamLogoUrl: null,
    position,
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    recalculatedAt: null,
    sharedRank: null,
  };
}

function result(homeScore: number, awayScore: number): V1TournamentFixtureResult {
  return {
    homeScore,
    awayScore,
    hasPenalty: false,
    homePenaltyScore: null,
    awayPenaltyScore: null,
    note: null,
    recordedAt: '2026-08-15T06:52:55.671Z',
    goals: [],
  };
}

describe('getAwardRankings', () => {
  it('prefers final and third-place results over group standings for group knockout tournaments', () => {
    const tournament = {
      format: 'group_knockout',
      groups: [
        {
          standings: [
            standing(1, 'group-a-1', 'Group A Winner'),
            standing(2, 'group-a-2', 'Final Winner'),
          ],
        },
        {
          standings: [
            standing(1, 'group-b-1', 'Fourth Place'),
            standing(2, 'group-b-2', 'Runner Up'),
          ],
        },
      ],
      fixtures: [
        {
          round: 'final',
          homeTeamName: 'Final Winner',
          awayTeamName: 'Runner Up',
          result: result(1, 0),
        },
        {
          round: 'third_place',
          homeTeamName: 'Third Place',
          awayTeamName: 'Fourth Place',
          result: result(5, 1),
        },
      ],
    } as unknown as V1TournamentDetail;

    expect(getAwardRankings(tournament)).toEqual([
      { pos: 1, name: 'Final Winner' },
      { pos: 2, name: 'Runner Up' },
      { pos: 3, name: 'Third Place' },
      { pos: 4, name: 'Fourth Place' },
    ]);
  });

  it('keeps league podiums based on standings', () => {
    const tournament = {
      format: 'league',
      groups: [
        {
          standings: [
            standing(1, 'league-1', 'League Winner'),
            standing(2, 'league-2', 'League Runner Up'),
            standing(3, 'league-3', 'League Third'),
          ],
        },
      ],
      fixtures: [],
    } as unknown as V1TournamentDetail;

    expect(getAwardRankings(tournament)).toEqual([
      { pos: 1, name: 'League Winner' },
      { pos: 2, name: 'League Runner Up' },
      { pos: 3, name: 'League Third' },
    ]);
  });

  it.each([
    ['third_place', 'fifth_place'],
    ['3·4위전', '5·6위전'],
  ])('순위 결정전(%s, %s)의 승패로 3~6위를 매기고 승부차기 승자를 앞에 둔다', (third, fifth) => {
    const penalties = { ...result(1, 1), hasPenalty: true, homePenaltyScore: 2, awayPenaltyScore: 4 };
    const tournament = {
      format: 'group_knockout',
      groups: [],
      fixtures: [
        { round: fifth, homeTeamName: '6위팀', awayTeamName: '5위팀', result: penalties },
        { round: third, homeTeamName: '3위팀', awayTeamName: '4위팀', result: result(2, 0) },
        { round: '결승', homeTeamName: '우승팀', awayTeamName: '준우승팀', result: result(1, 0) },
      ],
    } as unknown as V1TournamentDetail;

    expect(getAwardRankings(tournament)).toEqual([
      { pos: 1, name: '우승팀' },
      { pos: 2, name: '준우승팀' },
      { pos: 3, name: '3위팀' },
      { pos: 4, name: '4위팀' },
      { pos: 5, name: '5위팀' },
      { pos: 6, name: '6위팀' },
    ]);
  });

  it('5·6위전 결과가 없거나 비겼으면 5·6위를 만들지 않고 나머지 순위는 유지한다', () => {
    const fixtures = [
      { round: '결승', homeTeamName: '우승팀', awayTeamName: '준우승팀', result: result(1, 0) },
      { round: '3·4위전', homeTeamName: '3위팀', awayTeamName: '4위팀', result: result(2, 0) },
    ];
    const rankingsWith = (fifthResult: V1TournamentFixtureResult | null) => getAwardRankings({
      format: 'group_knockout',
      groups: [],
      fixtures: [...fixtures, { round: '5·6위전', homeTeamName: 'E팀', awayTeamName: 'F팀', result: fifthResult }],
    } as unknown as V1TournamentDetail).map((row) => row.pos);

    expect(rankingsWith(null)).toEqual([1, 2, 3, 4]);
    expect(rankingsWith(result(1, 1))).toEqual([1, 2, 3, 4]);
  });

  it('fails closed (returns []) for a multi-group league instead of merging cross-group standings into a fake podium', () => {
    // 조 A 1위(그룹 최상위)와 조 B 1위는 서로 맞붙은 적이 없다. `standing.position`은
    // 조 단위 순위라 조 구분 없이 병합·position 정렬하면 [A1,B1,A2,B2]가 "우승·준우승·..."으로
    // 잘못 확정된다. 정본은 `GET /tournaments/:id/standings/overall` 하나뿐이므로 이 순수
    // 함수는 다조 리그에서 스스로 답을 만들지 않고 빈 배열로 접어야 한다(호출부가
    // useMultiGroupLeagueTopThree로 override).
    const tournament = {
      format: 'league',
      groups: [
        {
          standings: [
            standing(1, 'group-a-1', 'Group A Winner'),
            standing(2, 'group-a-2', 'Group A Runner Up'),
          ],
        },
        {
          standings: [
            standing(1, 'group-b-1', 'Group B Winner'),
            standing(2, 'group-b-2', 'Group B Runner Up'),
          ],
        },
      ],
      fixtures: [],
    } as unknown as V1TournamentDetail;

    expect(getAwardRankings(tournament)).toEqual([]);
  });
});

it('6강 결승의 운영자 지정 우승팀을 시상에도 반영하고 경기 점수는 보존한다', () => {
  const score = result(3, 1);
  const value = { format: 'knockout', kind: 'regular_tournament', groups: [], fixtures: [{ id: 'final', round: '결승', result: score,
    homeRegistrationId: 'a', awayRegistrationId: 'b', homeTeamName: 'A팀', awayTeamName: 'B팀' }],
    sixTeamBracket: { rounds: ['r1', 'r2', 'r3', 'semi', 'final'], bye: 'a', manual: true, winners: { final: 'b' }, needsReview: false } } as unknown as V1TournamentDetail;
  expect(getAwardRankings(value)).toEqual([{ pos: 1, name: 'B팀' }, { pos: 2, name: 'A팀' }]);
  expect(score).toMatchObject({ homeScore: 3, awayScore: 1 });
});
