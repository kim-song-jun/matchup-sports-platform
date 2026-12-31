import { addTeamsByAdmin } from './admin-team-add';

const member = (userId: string, realName: string | null = `이름${userId}`) => ({
  userId,
  jerseyNumber: null,
  user: { profile: { realName, birthDate: null, gender: null } },
});

function fakeTx(overrides: {
  tournament?: Record<string, unknown>;
  registration?: { id: string; status: string } | null;
  members?: ReturnType<typeof member>[];
  previous?: Array<Record<string, unknown>>;
  onOtherTeam?: string[];
  reserved?: number;
} = {}) {
  const tournament = {
    status: 'draft', sportId: 'soccer', teamCount: 4, maxTeams: null, kind: 'regular_tournament',
    genderCategory: 'mixed', maxPlayers: 3, ...overrides.tournament,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
    v1Tournament: { findFirst: jest.fn().mockResolvedValue(tournament) },
    v1Team: { findFirst: jest.fn().mockResolvedValue({ id: 'team-1', name: '한의대', sportId: 'soccer', ownerUserId: 'owner' }) },
    v1TournamentRegistration: {
      findUnique: jest.fn().mockResolvedValue(overrides.registration ?? null),
      count: jest.fn().mockResolvedValue(overrides.reserved ?? 0),
      create: jest.fn().mockResolvedValue({ id: 'reg-1' }),
      update: jest.fn().mockResolvedValue({ id: 'reg-1' }),
    },
    v1TeamMembership: { findMany: jest.fn().mockResolvedValue(overrides.members ?? [member('a'), member('b')]) },
    v1TournamentPlayer: {
      findMany: jest.fn().mockImplementation(({ where }) =>
        Promise.resolve(
          where.registration.status === 'confirmed'
            ? overrides.previous ?? []
            : (overrides.onOtherTeam ?? []).map((userId) => ({ userId })),
        ),
      ),
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    v1TeamProfile: { findUnique: jest.fn().mockResolvedValue({ genderRule: '무관' }) },
    v1OutboxEvent: { create: jest.fn(), createMany: jest.fn() },
  };
  return tx;
}

const run = (tx: ReturnType<typeof fakeTx>, sourceTournamentId?: string) =>
  addTeamsByAdmin(tx as never, { tournamentId: 't-2', teamIds: ['team-1'], sourceTournamentId, adminUserId: 'admin' });

const previousPlayer = (userId: string, jerseyNumber: number) => ({
  userId, realName: `지난${userId}`, birthDateSnapshot: null, genderSnapshot: null,
  jerseyNumber, goalkeeper: null, eligibilityStatus: 'non_pro',
});

describe('addTeamsByAdmin', () => {
  it('지난 대회 명단을 이어 쓰되 팀을 나간 사람은 뺀다', async () => {
    const tx = fakeTx({ previous: [previousPlayer('a', 7), previousPlayer('left', 9)] });
    const result = await run(tx, 't-1');
    expect(result.added[0]).toMatchObject({ rosterSource: 'previous', playerCount: 1, skippedPlayerCount: 1 });
    expect(tx.v1TournamentPlayer.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ userId: 'a', jerseyNumber: 7, eligibilityStatus: 'non_pro' }) }),
    );
    expect(tx.v1TournamentRegistration.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'confirmed', entrySource: 'seeded', appliedByUserId: 'owner' }),
    });
  });

  it('지난 명단이 없으면 실명 있는 팀원으로 채우고, 다른 팀 명단 선수와 정원 초과는 뺀다', async () => {
    const tx = fakeTx({
      members: [member('a'), member('noname', null), member('b'), member('c'), member('d'), member('e')],
      onOtherTeam: ['b'],
    });
    const result = await run(tx);
    expect(result.added[0]).toMatchObject({ rosterSource: 'members', playerCount: 3, skippedPlayerCount: 3 });
  });

  it('이미 신청한 팀은 건드리지 않고 알려준다', async () => {
    const tx = fakeTx({ registration: { id: 'reg-1', status: 'confirmed' } });
    const result = await run(tx);
    expect(result).toEqual({ added: [], alreadyRegisteredTeamIds: ['team-1'] });
    expect(tx.v1TournamentRegistration.create).not.toHaveBeenCalled();
  });

  it('취소했던 신청은 되살리고 옛 명단을 지운다', async () => {
    const tx = fakeTx({ registration: { id: 'reg-1', status: 'cancelled' } });
    await run(tx);
    expect(tx.v1TournamentRegistration.update).toHaveBeenCalled();
    expect(tx.v1TournamentPlayer.updateMany).toHaveBeenCalled();
  });

  it.each([
    [{ tournament: { status: 'completed' } }, 'TOURNAMENT_REGISTRATION_CLOSED'],
    [{ tournament: { sportId: 'futsal' } }, 'TOURNAMENT_SPORT_MISMATCH'],
    [{ reserved: 4 }, 'TOURNAMENT_CAPACITY_FULL'],
  ])('막아야 하는 경우 %j', async (setup, code) => {
    await expect(run(fakeTx(setup))).rejects.toMatchObject({ response: { code } });
  });
});
