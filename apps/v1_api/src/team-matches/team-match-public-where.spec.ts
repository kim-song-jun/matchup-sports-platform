import { friendlyTeamMatchWhere } from './team-match-public-where';

describe('friendlyTeamMatchWhere', () => {
  // The chat share resolver and `GET /me/team-matches?kind=friendly` both use this; a league or tournament match here would be offered by the list and refused on send.
  it('상세가 열리는 조건에 리그·대회 경기가 아님을 더한다', () => {
    expect(friendlyTeamMatchWhere()).toMatchObject({ deletedAt: null, status: { notIn: ['archived'] }, leagueId: null, tournamentId: null });
  });
});
