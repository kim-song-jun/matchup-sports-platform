import { addTeamsByAdmin } from './admin-team-add';

const member = (teamId: string, userId: string, realName: string | null = `이름${userId}`) => ({
  teamId,
  userId,
  jerseyNumber: null,
  user: { profile: { realName, birthDate: null, gender: null } },
});

const previousPlayer = (teamId: string, userId: string, jerseyNumber: number) => ({
  userId,
  realName: `지난${userId}`,
  birthDateSnapshot: null,
  genderSnapshot: null,
  jerseyNumber,
  goalkeeper: null,
  eligibilityStatus: 'non_pro' as const,
  registration: { teamId },
});

function fakeTx(overrides: {
  tournament?: Record<string, unknown>;
  teams?: Array<{ id: string; name: string; sportId: string; ownerUserId: string }>;
  registrations?: Array<{ id: string; teamId: string; status: string }>;
  profiles?: Array<{ teamId: string; genderRule: string | null }>;
  members?: ReturnType<typeof member>[];
  previous?: ReturnType<typeof previousPlayer>[];
  onOtherTeam?: Array<{ userId: string; teamId: string }>;
  existingRevivedPlayers?: Array<{ id: string; registrationId: string; userId: string }>;
  reserved?: number;
} = {}) {
  const tournament = {
    status: 'draft',
    sportId: 'soccer',
    teamCount: 4,
    maxTeams: null,
    kind: 'regular_tournament',
    genderCategory: 'mixed',
    maxPlayers: 3,
    ...overrides.tournament,
  };
  const teams = overrides.teams ?? [{ id: 'team-1', name: '한의대', sportId: 'soccer', ownerUserId: 'owner' }];
  const profiles = overrides.profiles ?? teams.map((t) => ({ teamId: t.id, genderRule: '무관' }));
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    v1Tournament: { findFirst: jest.fn().mockResolvedValue(tournament) },
    v1Team: { findMany: jest.fn().mockResolvedValue(teams) },
    v1TournamentRegistration: {
      findMany: jest.fn().mockResolvedValue(overrides.registrations ?? []),
      count: jest.fn().mockResolvedValue(overrides.reserved ?? 0),
      createManyAndReturn: jest.fn().mockImplementation(({ data }: { data: Array<{ teamId: string }> }) =>
        Promise.resolve(data.map((d, idx) => ({ id: `reg-new-${idx + 1}`, teamId: d.teamId }))),
      ),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    v1TeamProfile: { findMany: jest.fn().mockResolvedValue(profiles) },
    v1TeamMembership: {
      findMany: jest.fn().mockResolvedValue(overrides.members ?? [member('team-1', 'a'), member('team-1', 'b')]),
    },
    v1TournamentPlayer: {
      findMany: jest.fn().mockImplementation(({ where }: { where: Record<string, unknown> }) => {
        if (where.registrationId) {
          return Promise.resolve(overrides.existingRevivedPlayers ?? []);
        }
        const reg = where.registration as Record<string, unknown> | undefined;
        if (reg?.status === 'confirmed') {
          return Promise.resolve(overrides.previous ?? []);
        }
        return Promise.resolve(
          (overrides.onOtherTeam ?? []).map((row) => ({
            userId: row.userId,
            registration: { teamId: row.teamId },
          })),
        );
      }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    v1OutboxEvent: { create: jest.fn(), createMany: jest.fn() },
  };
  return tx;
}

const run = (tx: ReturnType<typeof fakeTx>, teamIds = ['team-1'], sourceTournamentId?: string) =>
  addTeamsByAdmin(tx as never, { tournamentId: 't-2', teamIds, sourceTournamentId, adminUserId: 'admin' });

describe('addTeamsByAdmin (set-based bulk)', () => {
  it('지난 대회 명단을 이어 쓰되 팀을 나간 사람은 빼고 createMany 1회로 저장한다', async () => {
    const tx = fakeTx({ previous: [previousPlayer('team-1', 'a', 7), previousPlayer('team-1', 'left', 9)] });
    const result = await run(tx, ['team-1'], 't-1');
    expect(result.added[0]).toMatchObject({ rosterSource: 'previous', playerCount: 1, skippedPlayerCount: 1 });
    expect(tx.v1TournamentPlayer.createMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentPlayer.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          registrationId: 'reg-new-1',
          userId: 'a',
          jerseyNumber: 7,
          eligibilityStatus: 'non_pro',
        }),
      ],
    });
    expect(tx.v1TournamentRegistration.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        data: [expect.objectContaining({ status: 'confirmed', entrySource: 'seeded', appliedByUserId: 'owner' })],
      }),
    );
  });

  it('지난 명단이 없으면 실명 있는 팀원으로 채우고, 다른 팀 명단 선수와 정원 초과는 뺀다', async () => {
    const tx = fakeTx({
      members: [
        member('team-1', 'a'),
        member('team-1', 'noname', null),
        member('team-1', 'b'),
        member('team-1', 'c'),
        member('team-1', 'd'),
        member('team-1', 'e'),
      ],
      onOtherTeam: [{ userId: 'b', teamId: 'team-other' }],
    });
    const result = await run(tx);
    expect(result.added[0]).toMatchObject({ rosterSource: 'members', playerCount: 3, skippedPlayerCount: 3 });
  });

  it('여러 팀을 한 번에 추가해도 상수 횟수 벌크 쿼리만 실행하고 같은 배치 안 중복 선수는 앞 팀에만 넣는다', async () => {
    const tx = fakeTx({
      teams: [
        { id: 'team-1', name: 'A팀', sportId: 'soccer', ownerUserId: 'owner-1' },
        { id: 'team-2', name: 'B팀', sportId: 'soccer', ownerUserId: 'owner-2' },
      ],
      members: [
        member('team-1', 'shared-user'),
        member('team-1', 'u-1'),
        member('team-2', 'shared-user'),
        member('team-2', 'u-2'),
      ],
    });

    const result = await run(tx, ['team-1', 'team-2']);

    expect(result.added).toHaveLength(2);
    expect(result.added[0]).toMatchObject({ teamId: 'team-1', playerCount: 2, skippedPlayerCount: 0 });
    expect(result.added[1]).toMatchObject({ teamId: 'team-2', playerCount: 1, skippedPlayerCount: 1 });
    expect(tx.v1Team.findMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentRegistration.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(tx.v1TeamMembership.findMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentPlayer.createMany).toHaveBeenCalledTimes(1);
  });

  it('이미 신청한 팀은 건드리지 않고 알려준다', async () => {
    const tx = fakeTx({ registrations: [{ id: 'reg-1', teamId: 'team-1', status: 'confirmed' }] });
    const result = await run(tx);
    expect(result).toEqual({ added: [], alreadyRegisteredTeamIds: ['team-1'] });
    expect(tx.v1TournamentRegistration.createManyAndReturn).not.toHaveBeenCalled();
  });

  it('취소했던 신청은 되살리고 옛 명단을 지우며, 충돌하는 기존 선수 행은 단일 jsonb_to_recordset UPDATE 로 복구한다', async () => {
    const tx = fakeTx({
      registrations: [{ id: 'reg-1', teamId: 'team-1', status: 'cancelled' }],
      existingRevivedPlayers: [{ id: 'tp-existing-a', registrationId: 'reg-1', userId: 'a' }],
    });
    const result = await run(tx);
    expect(result.added[0]).toMatchObject({ registrationId: 'reg-1', playerCount: 2 });
    expect(tx.v1TournamentRegistration.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentPlayer.updateMany).toHaveBeenCalledTimes(1);
    // 'b' is newly inserted via createMany, 'a' is revived via single $executeRaw jsonb_to_recordset UPDATE (+ 1 outbox resync insert)
    expect(tx.v1TournamentPlayer.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ registrationId: 'reg-1', userId: 'b' })],
    });
    const rawSqlStrings = tx.$executeRaw.mock.calls.map((call: unknown[]) => (call[0] as readonly string[]).join(' '));
    expect(rawSqlStrings.filter((sql) => sql.includes('UPDATE "v1_tournament_players"'))).toHaveLength(1);
    expect(rawSqlStrings.filter((sql) => sql.includes('INSERT INTO v1_outbox_events'))).toHaveLength(1);
  });

  it.each([
    [{ tournament: { status: 'completed' } }, 'TOURNAMENT_REGISTRATION_CLOSED'],
    [{ tournament: { sportId: 'futsal' } }, 'TOURNAMENT_SPORT_MISMATCH'],
    [{ reserved: 4 }, 'TOURNAMENT_CAPACITY_FULL'],
  ])('막아야 하는 경우 %j', async (setup, code) => {
    await expect(run(fakeTx(setup))).rejects.toMatchObject({ response: { code } });
  });
});
