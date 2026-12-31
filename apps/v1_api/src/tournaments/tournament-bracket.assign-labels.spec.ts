import { TournamentBracketService } from './tournament-bracket.service';
import { updateTournamentFixtureInTx } from './tournament-bracket-tx';

jest.mock('./tournament-bracket-tx', () => ({
  ...jest.requireActual('./tournament-bracket-tx'),
  updateTournamentFixtureInTx: jest.fn(),
}));
jest.mock('./fixture-schedule-notice', () => ({
  captureFixtureScheduleBefore: jest.fn().mockResolvedValue(new Map()),
  captureFixtureScheduleAfter: jest.fn().mockResolvedValue([]),
  notifyFixtureSchedule: jest.fn(),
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
  return { assign };
}

const daejeon = [{ label: '대전', registrationId: 'reg-daejeon' }];

describe('assignTeamsByLabel', () => {
  const update = jest.mocked(updateTournamentFixtureInTx);
  beforeEach(() => update.mockClear());

  it('고른 이름의 빈 칸만 채우고, 팀이 있거나 자리에 연결된 칸은 두고 간다', async () => {
    const { assign } = setup([
      fixture('f1', 1),
      fixture('f2', 2, { homeDisplayLabel: '광주', awayDisplayLabel: '대전' }),
      fixture('f3', 3, { homeRegistrationId: 'reg-old', homeRegistration: { teamId: 'team-old' } }),
      fixture('f4', 4, { teamMatch: { homeSlotId: 'slot-1', awaySlotId: null, game: { id: 'game-f4' } } }),
    ]);

    await expect(assign(daejeon)).resolves.toEqual({ fixtureCount: 2, sideCount: 2 });
    expect(update.mock.calls.map(([, , input]) => [input.fixtureId, input.homeRegistrationId, input.awayRegistrationId])).toEqual([
      ['f1', 'reg-daejeon', undefined],
      ['f2', undefined, 'reg-daejeon'],
    ]);
  });

  it('같은 팀끼리 만나게 되면 아무것도 저장하지 않는다', async () => {
    const { assign } = setup([
      fixture('f1', 1),
      fixture('f2', 7, { awayRegistrationId: 'reg-daejeon', awayRegistration: { teamId: 'team-daejeon' } }),
    ]);

    await expect(assign(daejeon)).rejects.toMatchObject({ response: { code: 'FIXTURE_SAME_TEAM' } });
    expect(update).not.toHaveBeenCalled();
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
