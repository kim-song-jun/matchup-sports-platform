import { GamesService } from './games.service';
import { GameTakeoverService } from './game-takeover.service';
import { OperationAuditWriterService } from '../common/audit/operation-audit-writer.service';
import { TournamentStaffAccessService } from '../tournaments/staff/tournament-staff-access.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { V1AuthUser } from '../auth/v1-auth-user';

const GAME_ID = '77000000-0000-4000-8000-000000000001';
const USER_ID = '77000000-0000-4000-8000-000000000002';
const TOURNAMENT_ID = '77000000-0000-4000-8000-000000000003';
const FIXTURE_ID = '77000000-0000-4000-8000-000000000004';
const FIELD_ID = '77000000-0000-4000-8000-000000000005';

const fixture = {
  id: FIXTURE_ID,
  deletedAt: null,
  hostTeamId: 'host-team',
  approvedApplicantTeamId: 'away-team',
  tournamentId: TOURNAMENT_ID,
  leagueId: null,
  fieldId: FIELD_ID,
  tournament: { kind: 'bracket' },
  league: null,
  tournamentDetails: {
    teamMatchId: FIXTURE_ID,
    tournamentId: TOURNAMENT_ID,
    homeRegistration: { teamId: 'host-team' },
    awayRegistration: { teamId: 'away-team' },
  },
};

const assignment = {
  id: 'staff-assignment-v2',
  tournamentId: TOURNAMENT_ID,
  role: 'FIELD_OPERATOR' as 'FIELD_OPERATOR' | 'TOURNAMENT_DIRECTOR',
  fieldId: null as string | null,
  version: 2,
  createdAt: new Date('2026-10-01T00:00:00.000Z'),
  expiresAt: null,
  revokedAt: null,
  fixtureScopes: [{ teamMatchId: FIXTURE_ID }] as { teamMatchId: string }[],
};

const unscopedFixture = {
  ...fixture,
  /** 친선 팀 매치가 직접 정한 팀 파울 기준(null = 기본 5개). */
  teamFoulThreshold: null as number | null,
  tournamentId: null,
  leagueId: null,
  tournament: null,
  league: null,
  tournamentDetails: null,
};

function createGameService(options: {
  readonly gameFixture?: typeof fixture | typeof unscopedFixture;
  readonly admin?: object | null;
  readonly assignments?: readonly typeof assignment[];
  readonly memberships?: readonly { readonly teamId: string; readonly role: 'owner' | 'manager' | 'member' }[];
} = {}) {
  const gameFixture = options.gameFixture ?? fixture;
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    v1Game: {
      findUnique: jest.fn()
        .mockResolvedValueOnce({ sourceType: 'TEAM_MATCH', teamMatch: gameFixture })
        .mockResolvedValueOnce({
          id: GAME_ID,
          sourceType: 'TEAM_MATCH',
          state: 'SCHEDULED',
          version: 0,
          lastSequence: 0,
          competitionConfigVersionId: 'config-version',
          currentOfficialRevisionId: null,
          teamMatchId: FIXTURE_ID,
          teamMatch: gameFixture,
          sides: [],
          periods: [],
          lineups: [],
        }),
    },
    v1AdminUser: { findUnique: jest.fn().mockResolvedValue(options.admin ?? null) },
    v1TournamentStaffAssignment: { findMany: jest.fn().mockResolvedValue(options.assignments ?? [assignment]) },
    v1TeamMembership: { findMany: jest.fn().mockResolvedValue(options.memberships ?? []) },
    // 자기 팀 경기 판정(findOwnTeamFixtureIds)이 읽는 이 경기의 두 팀.
    v1TeamMatch: {
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([{
        id: gameFixture.id,
        hostTeamId: gameFixture.hostTeamId,
        approvedApplicantTeamId: gameFixture.approvedApplicantTeamId,
        tournamentDetails: gameFixture.tournamentDetails,
      }]),
    },
    v1CompetitionConfigVersion: { findUnique: jest.fn().mockResolvedValue(null) },
    v1TournamentMatchDetails: { findUnique: jest.fn().mockResolvedValue(null) },
    // getGame 이 경기가 속한 대회·리그의 팀 파울 경고 기준을 읽는다(`findTournamentOnSurface` → findFirst).
    v1Tournament: { findFirst: jest.fn().mockResolvedValue({ teamFoulThreshold: 7 }) },
  };
  const prisma = {
    $transaction: jest.fn((callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    ...tx,
  } as unknown as PrismaService;
  const staffAccess = new TournamentStaffAccessService(prisma);
  return {
    service: new GamesService(prisma, new OperationAuditWriterService(), new GameTakeoverService(), staffAccess),
    tx,
  };
}

describe('GET /games/:gameId realtime authorization response', () => {
  it('returns the server-selected staff assignment version for the authorized game', async () => {
    const { service } = createGameService();
    const user = { id: USER_ID } as V1AuthUser;

    const response = await service.getGame(user, GAME_ID);

    expect(response).toEqual(expect.objectContaining({
      id: GAME_ID,
      actorRole: 'field_operator',
      realtimeAuthorization: { kind: 'staff', subjectVersion: 2 },
    }));
    expect(response).not.toHaveProperty('teamMatch');
  });

  // 팀 파울 경고 기준 — 소속 대회·리그가 정한 값을 그대로, 비워 둔 대회·리그는 기본값(5)으로 내려준다.
  it('returns the competition team-foul threshold, defaulting to 5 when the competition left it unset', async () => {
    const { service, tx } = createGameService();
    const user = { id: USER_ID } as V1AuthUser;

    expect(await service.getGame(user, GAME_ID)).toEqual(expect.objectContaining({ teamFoulThreshold: 7 }));
    expect(tx.v1Tournament.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      select: { teamFoulThreshold: true },
      // 헬퍼가 `where` 를 종류 조건과 함께 `AND` 로 감싼다.
      where: { AND: expect.arrayContaining([{ id: TOURNAMENT_ID }]) },
    }));

    // 새 서비스를 만들어 `findUnique` mockResolvedValueOnce 순서를 처음부터 맞춘다.
    const unset = createGameService();
    unset.tx.v1Tournament.findFirst.mockResolvedValue({ teamFoulThreshold: null });
    expect(await unset.service.getGame(user, GAME_ID)).toEqual(expect.objectContaining({ teamFoulThreshold: 5 }));
  });

  // 친선 팀 매치(대회·리그 소속이 아닌 경기)는 대회·리그 조회 없이 매치 자신의 기준을 쓴다.
  it('uses the friendly match own team-foul threshold when it has no competition, defaulting to 5', async () => {
    const user = { id: USER_ID } as V1AuthUser;
    const own = createGameService({
      gameFixture: { ...unscopedFixture, teamFoulThreshold: 8 },
      assignments: [],
      memberships: [{ teamId: 'host-team', role: 'owner' }],
    });
    expect(await own.service.getGame(user, GAME_ID)).toEqual(expect.objectContaining({ teamFoulThreshold: 8 }));
    // 대회·리그 단건 조회는 타지 않는다.
    expect(own.tx.v1Tournament.findFirst).not.toHaveBeenCalled();

    const unset = createGameService({ gameFixture: unscopedFixture, assignments: [], memberships: [{ teamId: 'host-team', role: 'owner' }] });
    expect(await unset.service.getGame(user, GAME_ID)).toEqual(expect.objectContaining({ teamFoulThreshold: 5 }));
  });

  // 카드의 팀 파울 여부는 풋살에서만 묻는다.
  it('asks for the card team-foul answer only on futsal games', async () => {
    const user = { id: USER_ID } as V1AuthUser;
    const choiceFor = async (sport?: { code: string }) => {
      const { service } = createGameService({
        gameFixture: { ...unscopedFixture, ...(sport === undefined ? {} : { sport }) },
        assignments: [],
        memberships: [{ teamId: 'host-team', role: 'owner' }],
      });
      return (await service.getGame(user, GAME_ID)).cardTeamFoulChoice;
    };
    expect(await choiceFor({ code: 'futsal' })).toBe(true);
    expect(await choiceFor({ code: 'soccer' })).toBe(false);
    expect(await choiceFor()).toBe(false);
  });

  it('preserves platform-operations bypass as an explicit response state', async () => {
    const { service } = createGameService({
      admin: {
        adminRole: 'ops',
        status: 'active',
        revokedAt: null,
        updatedAt: new Date('2026-10-01T00:00:00.000Z'),
        user: { accountStatus: 'active' },
      },
    });

    const response = await service.getGame({ id: USER_ID } as V1AuthUser, GAME_ID);

    expect(response.actorRole).toBe('platform_ops');
    expect(response.realtimeAuthorization).toEqual({ kind: 'platform_ops', subjectVersion: 0 });
  });

  it('keeps an authorized team owner readable while marking realtime staff scope unavailable', async () => {
    const { service } = createGameService({
      assignments: [],
      memberships: [{ teamId: 'host-team', role: 'owner' }],
    });

    const response = await service.getGame({ id: USER_ID } as V1AuthUser, GAME_ID);

    expect(response.actorRole).toBe('team_owner');
    expect(response.realtimeAuthorization).toEqual({ kind: 'unavailable' });
  });

  it('preserves unscoped team-owner realtime state for a friendly match', async () => {
    const { service } = createGameService({
      gameFixture: unscopedFixture,
      assignments: [],
      memberships: [{ teamId: 'host-team', role: 'owner' }],
    });

    const response = await service.getGame({ id: USER_ID } as V1AuthUser, GAME_ID);

    expect(response.actorRole).toBe('team_owner');
    expect(response.realtimeAuthorization).toEqual({ kind: 'unscoped', subjectVersion: 0 });
  });
});

/**
 * MD-QA #193 — 참가팀 선수는 자기 팀 경기의 현장 담당자가 될 수 없다. 점수·카드·경기 명령은
 * 모두 `resolveActor` 를 지나므로 여기서 막혀야 한다. 배정 거절·`assertAccess`·담당 경기 목록
 * 테스트만으로는 이 분기가 빠져도 드러나지 않는다.
 */
describe('resolveActor — 자기 팀 경기의 현장 담당자 (MD-QA #193)', () => {
  const resolve = ({ service, tx }: ReturnType<typeof createGameService>, action: string) =>
    (service as unknown as {
      resolveActor: (tx: unknown, gameId: string, userId: string, action: string) => Promise<unknown>;
    }).resolveActor(tx, GAME_ID, USER_ID, action);
  const hostMember = [{ teamId: 'host-team', role: 'member' as const }];
  const fieldScoped = { ...assignment, fieldId: FIELD_ID, fixtureScopes: [] };

  it.each([
    ['경기 지정 배정', assignment],
    ['필드 단위 배정', fieldScoped],
  ])('%s이어도 그 경기 팀의 활성 멤버면 기록·경기 명령을 할 수 없다', async (_label, staffAssignment) => {
    for (const action of ['event_append', 'event_reverse', 'tournament_command']) {
      await expect(resolve(createGameService({ assignments: [staffAssignment], memberships: hostMember }), action)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('대조군: 팀 멤버가 아니면 같은 배정으로 기록할 수 있다', async () => {
    await expect(resolve(createGameService({ assignments: [fieldScoped] }), 'event_append')).resolves.toMatchObject({ role: 'field_operator', fixtureId: FIXTURE_ID });
  });

  it('대조군: 디렉터는 자기 팀 경기여도 그대로다', async () => {
    const director = { ...assignment, role: 'TOURNAMENT_DIRECTOR' as const, fixtureScopes: [] };
    const harness = createGameService({ assignments: [director], memberships: hostMember });

    await expect(resolve(harness, 'event_append')).resolves.toMatchObject({ role: 'tournament_director' });
  });
});
