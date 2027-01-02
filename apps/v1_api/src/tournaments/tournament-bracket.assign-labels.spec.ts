import { TournamentBracketService } from './tournament-bracket.service';
import { assignFixtureLabelsBatchInTx } from './assign-fixture-labels-batch';

jest.mock('./assign-fixture-labels-batch', () => ({
  ...jest.requireActual('./assign-fixture-labels-batch'),
  assignFixtureLabelsBatchInTx: jest.fn().mockResolvedValue({ deferredStandingsGroupIds: new Set<string>() }),
}));
jest.mock('./fixture-schedule-notice', () => ({
  captureFixtureScheduleBefore: jest.fn().mockResolvedValue(new Map()),
  captureFixtureScheduleAfter: jest.fn().mockResolvedValue([]),
  notifyFixtureSchedule: jest.fn(),
}));
jest.mock('../games/roster/roster-resync-events', () => ({
  ...jest.requireActual('../games/roster/roster-resync-events'),
  enqueueRosterResync: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../common/admin-context.service', () => ({
  ...jest.requireActual('../common/admin-context.service'),
  writeAdminActionLogsBatch: jest.fn().mockResolvedValue(undefined),
}));

function fixture(id: string, number: number, overrides: Record<string, unknown> = {}) {
  return {
    teamMatchId: id,
    groupId: 'group-1',
    fixtureNumber: number,
    homeRegistrationId: null,
    awayRegistrationId: null,
    homeRegistration: null,
    awayRegistration: null,
    homeDisplayLabel: '대전',
    awayDisplayLabel: '포항',
    teamMatch: { homeSlotId: null, awaySlotId: null, game: { id: `game-${id}` } },
    ...overrides,
  };
}

function setup(fixtures: ReturnType<typeof fixture>[], confirmed = [{ id: 'reg-daejeon', teamId: 'team-daejeon' }]) {
  const tx = {
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
    v1TournamentRegistration: { findMany: jest.fn().mockResolvedValue(confirmed) },
    v1TournamentMatchDetails: { findMany: jest.fn().mockResolvedValue(fixtures) },
  };
  const prisma = {
    v1Tournament: { findFirst: jest.fn().mockResolvedValue({ id: 'tournament-1', kind: 'regular_tournament', format: 'league', sixTeamBracket: null }) },
    $transaction: jest.fn((run: (client: typeof tx) => unknown) => run(tx)),
  };
  const adminContext = { getTournamentMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-1', userId: 'user-1' }) };
  const service = new TournamentBracketService(prisma as never, adminContext as never, {} as never, {} as never);
  const assign = (assignments: { label: string; registrationId: string }[]) =>
    service.assignTeamsByLabel({ id: 'user-1' } as never, 'tournament-1', { assignments });
  return { assign, prisma };
}

const daejeon = [{ label: '대전', registrationId: 'reg-daejeon' }];

describe('assignTeamsByLabel', () => {
  const batchAssign = jest.mocked(assignFixtureLabelsBatchInTx);
  beforeEach(() => {
    batchAssign.mockClear();
    batchAssign.mockResolvedValue({ deferredStandingsGroupIds: new Set<string>() });
  });

  it('고른 이름의 빈 칸만 모아 단일 배치 호출로 넘기고, 팀이 있거나 자리에 연결된 칸은 두고 간다', async () => {
    const { assign } = setup([
      fixture('f1', 1),
      fixture('f2', 2, { homeDisplayLabel: '광주', awayDisplayLabel: '대전' }),
      fixture('f3', 3, { homeRegistrationId: 'reg-old', homeRegistration: { teamId: 'team-old' } }),
      fixture('f4', 4, { teamMatch: { homeSlotId: 'slot-1', awaySlotId: null, game: { id: 'game-f4' } } }),
    ]);

    await expect(assign(daejeon)).resolves.toEqual({ fixtureCount: 2, sideCount: 2 });
    expect(batchAssign).toHaveBeenCalledTimes(1);
    expect(batchAssign).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: 'admin-1' }),
      {
        tournamentId: 'tournament-1',
        targets: [
          { fixtureId: 'f1', groupId: 'group-1', homeRegistrationId: 'reg-daejeon', awayRegistrationId: undefined },
          { fixtureId: 'f2', groupId: 'group-1', homeRegistrationId: undefined, awayRegistrationId: 'reg-daejeon' },
        ],
      },
    );
  });

  it('같은 팀끼리 만나게 되면 아무것도 저장하지 않는다', async () => {
    const { assign } = setup([
      fixture('f1', 1),
      fixture('f2', 7, { awayRegistrationId: 'reg-daejeon', awayRegistration: { teamId: 'team-daejeon' } }),
    ]);

    await expect(assign(daejeon)).rejects.toMatchObject({ response: { code: 'FIXTURE_SAME_TEAM' } });
    expect(batchAssign).not.toHaveBeenCalled();
  });

  it('확정되지 않았거나 다른 대회의 신청은 거절한다', async () => {
    const { assign } = setup([fixture('f1', 1)], []);
    await expect(assign(daejeon)).rejects.toMatchObject({ response: { code: 'LABEL_REGISTRATION_INVALID' } });
  });

  it('채울 칸이 없으면 알려 준다', async () => {
    const { assign } = setup([fixture('f1', 1, { homeDisplayLabel: null })]);
    await expect(assign(daejeon)).rejects.toMatchObject({ response: { code: 'LABEL_NOTHING_TO_FILL' } });
  });
});

describe('assignFixtureLabelsBatchInTx (real implementation unit contract)', () => {
  const realBatch = jest.requireActual<typeof import('./assign-fixture-labels-batch')>('./assign-fixture-labels-batch').assignFixtureLabelsBatchInTx;
  const admin = { id: 'admin-1', userId: 'user-1' } as never;

  function makeBatchTx(overrides: {
    groupTeams?: Array<{ groupId: string; registrationId: string; isBye: boolean; sortOrder: number; group: { stageKey: string | null } }>;
    edges?: Array<{ targetTeamMatchId: string; targetSide: string }>;
    groups?: Array<{ id: string; phase: string; stageKey: string | null }>;
  } = {}) {
    const tx = {
      $queryRaw: jest.fn()
        .mockResolvedValueOnce([{ team_match_id: 'f1' }, { team_match_id: 'f2' }])
        .mockResolvedValueOnce([{ id: 'f1', deletedAt: null }, { id: 'f2', deletedAt: null }])
        .mockResolvedValueOnce([
          { id: 'g1', teamMatchId: 'f1', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null },
          { id: 'g2', teamMatchId: 'f2', state: 'SCHEDULED', sourceType: 'TEAM_MATCH', currentOfficialRevisionId: null },
        ]),
      $executeRaw: jest.fn().mockResolvedValue(2),
      v1TournamentMatchDetails: {
        findMany: jest.fn().mockResolvedValue([
          {
            teamMatchId: 'f1', tournamentId: 't-1', groupId: 'grp-1', round: 'group_r1', fixtureNumber: 1, legNumber: 1,
            homeRegistrationId: null, awayRegistrationId: null,
            teamMatch: {
              id: 'f1', title: '경기 1', hostTeamId: null, approvedApplicantTeamId: null,
              startAt: new Date('2027-01-10T01:00:00.000Z'), endAt: new Date('2027-01-10T02:00:00.000Z'),
              placeName: 'A구장', competitionConfigVersionId: null,
              game: { id: 'g1', sides: [{ id: 's1-h', sideKey: 'HOME', teamId: null }, { id: 's1-a', sideKey: 'AWAY', teamId: null }] },
            },
          },
          {
            teamMatchId: 'f2', tournamentId: 't-1', groupId: 'grp-1', round: 'group_r1', fixtureNumber: 2, legNumber: 1,
            homeRegistrationId: null, awayRegistrationId: null,
            teamMatch: {
              id: 'f2', title: '경기 2', hostTeamId: null, approvedApplicantTeamId: null,
              startAt: new Date('2027-01-10T03:00:00.000Z'), endAt: new Date('2027-01-10T04:00:00.000Z'),
              placeName: 'A구장', competitionConfigVersionId: null,
              game: { id: 'g2', sides: [{ id: 's2-h', sideKey: 'HOME', teamId: null }, { id: 's2-a', sideKey: 'AWAY', teamId: null }] },
            },
          },
        ]),
      },
      v1TournamentMatchAdvancementEdge: { findMany: jest.fn().mockResolvedValue(overrides.edges ?? []) },
      v1TournamentRegistration: {
        findMany: jest.fn().mockResolvedValue([{ id: 'reg-1', teamId: 'team-1', team: { name: '대전FC' } }]),
      },
      v1TournamentGroup: {
        findMany: jest.fn().mockResolvedValue(overrides.groups ?? [{ id: 'grp-1', phase: 'group', stageKey: null }]),
      },
      v1TournamentGroupTeam: {
        findMany: jest.fn().mockResolvedValue(overrides.groupTeams ?? []),
        createManyAndReturn: jest.fn().mockResolvedValue([{ id: 'gt-new-1', groupId: 'grp-1', registrationId: 'reg-1' }]),
      },
      v1TournamentStanding: {
        groupBy: jest.fn().mockResolvedValue([{ groupId: 'grp-1', _count: { _all: 2 } }]),
      },
      v1GameLineup: {
        findMany: jest.fn().mockResolvedValue([{ id: 'lu-1', gameId: 'g1', sideId: 's1-h', revision: 1 }]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      v1TeamTacticsBoard: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1GameRosterAdjustment: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1Game: { updateMany: jest.fn().mockResolvedValue({ count: 2 }) },
      v1TeamSchedule: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    return tx;
  }

  it('batches details, matches, sides, lineups, tactics, adjustments, schedules, group enrollment, and standings tracking in constant queries', async () => {
    const tx = makeBatchTx();
    const res = await realBatch(tx as never, admin, {
      tournamentId: 't-1',
      targets: [
        { fixtureId: 'f1', groupId: 'grp-1', homeRegistrationId: 'reg-1' },
        { fixtureId: 'f2', groupId: 'grp-1', awayRegistrationId: 'reg-1' },
      ],
    });

    expect([...res.deferredStandingsGroupIds]).toEqual(['grp-1']);
    expect(tx.v1TournamentGroupTeam.createManyAndReturn).toHaveBeenCalledTimes(1);
    // 3 unnest updates: match_details + team_matches + game_sides
    expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
    expect(tx.v1GameLineup.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.v1GameLineup.createMany).toHaveBeenCalledWith({
      data: [{ gameId: 'g1', sideId: 's1-h', revision: 2, state: 'DRAFT', supersedesId: 'lu-1' }],
    });
    expect(tx.v1TeamTacticsBoard.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.v1GameRosterAdjustment.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.v1Game.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TeamSchedule.createMany).toHaveBeenCalledTimes(1);
  });

  it('rejects BYE_TEAM_HAS_MATCH before any writes', async () => {
    const tx = makeBatchTx({
      groupTeams: [{ groupId: 'grp-1', registrationId: 'reg-1', isBye: true, sortOrder: 0, group: { stageKey: null } }],
    });
    await expect(
      realBatch(tx as never, admin, {
        tournamentId: 't-1',
        targets: [{ fixtureId: 'f1', groupId: 'grp-1', homeRegistrationId: 'reg-1' }, { fixtureId: 'f2', groupId: 'grp-1', awayRegistrationId: 'reg-1' }],
      }),
    ).rejects.toMatchObject({ response: { code: 'BYE_TEAM_HAS_MATCH' } });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('rejects TEAM_IN_OTHER_GROUP when team is already enrolled in another group of the same stage', async () => {
    const tx = makeBatchTx({
      groupTeams: [{ groupId: 'grp-other', registrationId: 'reg-1', isBye: false, sortOrder: 0, group: { stageKey: null } }],
    });
    await expect(
      realBatch(tx as never, admin, {
        tournamentId: 't-1',
        targets: [{ fixtureId: 'f1', groupId: 'grp-1', homeRegistrationId: 'reg-1' }, { fixtureId: 'f2', groupId: 'grp-1', awayRegistrationId: 'reg-1' }],
      }),
    ).rejects.toMatchObject({ response: { code: 'TEAM_IN_OTHER_GROUP' } });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('rejects BRACKET_SOURCE_SLOT_LINKED when an advancement edge targets a changed side', async () => {
    const tx = makeBatchTx({
      edges: [{ targetTeamMatchId: 'f1', targetSide: 'HOME' }],
    });
    await expect(
      realBatch(tx as never, admin, {
        tournamentId: 't-1',
        targets: [{ fixtureId: 'f1', groupId: 'grp-1', homeRegistrationId: 'reg-1' }, { fixtureId: 'f2', groupId: 'grp-1', awayRegistrationId: 'reg-1' }],
      }),
    ).rejects.toMatchObject({ response: { code: 'BRACKET_SOURCE_SLOT_LINKED' } });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});
