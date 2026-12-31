import { replaceVoidedLeagueFixture } from './replace-voided-league-fixture';
import { carryTeamRosterChoices } from '../games/roster/carry-roster-choices';
import { createLeagueFixture, readLeagueTeamRosters } from './league-fixture-creation';
import { cascadeCancelTeamMatchSchedulesInTx } from '../team-schedules/team-schedules.service';

const mockProject = jest.fn();
jest.mock('../game-operations/game-result-void-projection.service', () => ({
  GameResultVoidProjectionService: class { projectInTransaction = mockProject; },
}));
jest.mock('./league-fixture-creation', () => ({ createLeagueFixture: jest.fn(), readLeagueTeamRosters: jest.fn() }));
jest.mock('../team-schedules/team-schedules.service', () => ({ cascadeCancelTeamMatchSchedulesInTx: jest.fn() }));
jest.mock('../games/roster/carry-roster-choices', () => ({ carryTeamRosterChoices: jest.fn() }));

describe('정규리그 결과 무효 후 경기 교체', () => {
  const match = {
    id: 'old', regionId: 'region', sportId: 'sport', hostTeamId: 'a', approvedApplicantTeamId: 'b',
    competitionConfigVersionId: 'rules', title: '1주차', placeName: '구장', startAt: new Date(), endAt: null,
    homeSlotId: 'slot-a', awaySlotId: 'slot-b',
  };
  const run = (current: typeof match | null) => {
    const tx = {
      $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ status: 'in_progress' }) },
      v1TeamMatch: { findFirst: jest.fn().mockResolvedValue(current), update: jest.fn() },
      v1Game: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'new-game' }) },
    };
    return { tx, result: replaceVoidedLeagueFixture(tx as never, {} as never, 'league', 'old', 'admin', 'void-id') };
  };
  beforeEach(() => { jest.clearAllMocks(); });
  it('공식 포인터가 무효인 원본만 숨기고 같은 시간, 자리, 팀으로 예정 경기를 만든다', async () => {
    jest.mocked(readLeagueTeamRosters).mockResolvedValue(new Map([['a', { id: 'a' }], ['b', { id: 'b' }]]) as never);
    jest.mocked(createLeagueFixture).mockResolvedValue('new');
    const { tx, result } = run(match);
    await expect(result).resolves.toEqual({ fixtureId: 'new', gameId: 'new-game' });
    expect(tx.v1TeamMatch.findFirst.mock.calls[0][0].where).toMatchObject({
      id: 'old', leagueId: 'league', deletedAt: null, game: { currentOfficialRevisionId: 'void-id', currentOfficialRevision: { state: 'VOID' } },
    });
    expect(cascadeCancelTeamMatchSchedulesInTx).toHaveBeenCalledWith(tx, 'old', 'LEAGUE_RESULT_VOID');
    expect(carryTeamRosterChoices).toHaveBeenCalledWith(tx, 'new-game', 'new-game');
    expect(tx.v1Game.findUniqueOrThrow).toHaveBeenCalledWith({ where: { teamMatchId: 'old' }, select: { id: true } });
    expect(mockProject).toHaveBeenCalledWith(tx, 'void-id');
    expect(mockProject.mock.invocationCallOrder[0]).toBeGreaterThan(jest.mocked(createLeagueFixture).mock.invocationCallOrder[0]);
    expect(mockProject.mock.invocationCallOrder[0]).toBeLessThan(tx.v1TeamMatch.update.mock.invocationCallOrder[0]);
    expect(tx.v1TeamMatch.update.mock.calls[0][0].data).toMatchObject({ deletedAt: expect.any(Date), homeSlotId: null, awaySlotId: null });
    expect(jest.mocked(createLeagueFixture).mock.calls[0][2]).toMatchObject({
      home: { id: 'a' }, away: { id: 'b' }, homeSlotId: 'slot-a', awaySlotId: 'slot-b',
      startAt: match.startAt, competitionConfigId: 'rules', place: { name: '구장' },
    });
  });
  it('이미 교체된 원본으로 다시 요청하면 새 경기를 만들지 않는다', async () => {
    const { result } = run(null);
    await expect(result).rejects.toMatchObject({ status: 409 });
    expect(createLeagueFixture).not.toHaveBeenCalled();
  });
});
