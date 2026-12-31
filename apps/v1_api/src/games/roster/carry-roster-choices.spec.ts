import { carryTeamRosterChoices } from './carry-roster-choices';
import { enqueueRosterResync } from './roster-resync-events';

jest.mock('./roster-resync-events', () => ({ enqueueRosterResync: jest.fn() }));

describe('결과 무효 뒤 새 경기로 팀의 명단 선택 옮기기', () => {
  const sides = (prefix: string) => [{ id: `${prefix}-home`, sideKey: 'HOME' }, { id: `${prefix}-away`, sideKey: 'AWAY' }];
  const player = (id: string, userId: string, started: boolean) => ({
    id, sideId: 'old-home', lineupId: 'old-lineup', userId, displayNameSnapshot: userId, jerseyNumber: 7, position: null, started,
  });
  const run = async (seeded: unknown[]) => {
    const tx = {
      v1GameSide: { findMany: jest.fn(({ where }) => Promise.resolve(sides(where.gameId))) },
      v1GameRosterAdjustment: {
        findMany: jest.fn().mockResolvedValue([{ sideId: 'old-home', teamId: 'team', userId: 'injured', action: 'EXCLUDE' }]),
        createMany: jest.fn(),
      },
      v1GameRosterRole: { findMany: jest.fn().mockResolvedValue([{ sideId: 'old-home', teamId: 'team', userId: 'keeper', goalkeeper: true }]), createMany: jest.fn() },
      v1GameLineup: {
        findMany: jest.fn(({ where }) => Promise.resolve(where.gameId === 'old'
          ? [{ id: 'old-lineup', sideId: 'old-home', revision: 2, state: 'SUBMITTED' }]
          : [{ id: 'new-lineup', sideId: 'new-home' }])),
      },
      v1GameParticipant: {
        findMany: jest.fn(({ where }) => Promise.resolve(where.gameId === 'old' ? [player('a', 'starter', true), player('b', 'bench', false)] : seeded)),
        createMany: jest.fn(),
        updateMany: jest.fn(),
      },
    };
    await carryTeamRosterChoices(tx as never, 'old', 'new');
    return tx;
  };

  it('출전 제외·골키퍼를 새 사이드로 옮기고, 비어 있는 새 명단에는 선발·후보를 심는다', async () => {
    const tx = await run([]);
    expect(tx.v1GameRosterAdjustment.createMany.mock.calls[0][0].data).toEqual([
      expect.objectContaining({ gameId: 'new', sideId: 'new-home', teamId: 'team', userId: 'injured' }),
    ]);
    expect(tx.v1GameRosterRole.createMany.mock.calls[0][0].data).toEqual([
      { gameId: 'new', sideId: 'new-home', teamId: 'team', userId: 'keeper', goalkeeper: true },
    ]);
    expect(tx.v1GameParticipant.createMany.mock.calls[0][0].data.map((row: { userId: string; started: boolean }) => [row.userId, row.started])).toEqual([
      ['starter', true], ['bench', false],
    ]);
    expect(enqueueRosterResync).toHaveBeenCalledWith(tx, [{ scope: 'game', gameId: 'new' }]);
  });

  it('새 명단이 이미 채워져 있으면(리그) 후보였던 선수만 후보로 돌린다', async () => {
    const tx = await run([
      { id: 'n1', sideId: 'new-home', userId: 'starter', displayNameSnapshot: 'starter' },
      { id: 'n2', sideId: 'new-home', userId: 'bench', displayNameSnapshot: 'bench' },
    ]);
    expect(tx.v1GameParticipant.createMany).not.toHaveBeenCalled();
    expect(tx.v1GameParticipant.updateMany).toHaveBeenCalledWith({ where: { id: { in: ['n2'] } }, data: { started: false } });
  });
});
