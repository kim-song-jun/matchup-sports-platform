import { SixTeamService } from './six-team.service';
import * as scheduleNotice from '../fixture-schedule-notice';
import * as sixTeamState from './six-team-state';
import { isScheduleCapture, scheduleCaptureRows, toldTeams } from '../../../test/helpers/fixture-schedule-store';

function setup() {
  const state = {
    rounds: ['a', 'b', 'c', 's', 'f'],
    winners: {},
    bye: null,
    manual: false,
    sourceVersion: null,
    needsReview: false,
  };
  // The three first-round fixtures keep their teams; the semifinal and final fill in as the winners are recomputed.
  const scheduled: Record<string, unknown>[] = [
    { id: 'a', tournamentId: 't', startAt: new Date('2026-12-10T10:00:00Z'), hostTeamId: 'team-a-home', approvedApplicantTeamId: 'team-a-away' },
    { id: 's', tournamentId: 't', startAt: new Date('2026-12-11T10:00:00Z'), hostTeamId: null, approvedApplicantTeamId: null },
    { id: 'f', tournamentId: 't', startAt: new Date('2026-12-12T10:00:00Z'), hostTeamId: null, approvedApplicantTeamId: null },
  ];
  const tx = {
    $executeRaw: jest.fn(),
    v1TeamMatch: { findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => (isScheduleCapture(where) ? scheduleCaptureRows(scheduled, where) : [])) },
    v1Tournament: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ sixTeamBracket: state, status: 'in_progress' }),
      update: jest.fn(),
    },
    v1TournamentMatchDetails: {
      findMany: jest.fn().mockResolvedValue(
        state.rounds.map((id, i) => ({
          teamMatchId: id,
          homeRegistrationId: `${id}-home`,
          awayRegistrationId: `${id}-away`,
          teamMatch: {
            game: {
              currentOfficialRevision:
                i < 3
                  ? {
                      id: id + '-r',
                      state: 'OFFICIAL',
                      score: { home: 5 - i, away: 1 },
                    }
                  : null,
            },
          },
        }))
      ),
    },
    v1TournamentRegistration: {
      findMany: jest.fn().mockResolvedValue(
        state.rounds.slice(0, 3).flatMap((id) =>
          ['home', 'away'].map((side) => ({
            id: `${id}-${side}`,
            team: { name: `${id}-${side}` },
          }))
        )
      ),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(tx)),
  };
  const admins = {
    getTournamentAdmin: jest.fn().mockResolvedValue({ id: 'admin' }),
    getTournamentMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin' }),
    logAdminAction: jest.fn(),
  };
  const service = new SixTeamService(prisma as never, admins as never, { emitToManyDeferred: jest.fn() } as never);
  return { tx, admins, service, scheduled };
}
let notify: jest.SpyInstance;
let sync: jest.SpyInstance;
beforeEach(() => {
  notify = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined);
  sync = jest.spyOn(sixTeamState, 'syncSixTeamBracket');
});
afterEach(() => { notify.mockRestore(); sync.mockRestore(); });
describe('6강 관리자 계약', () => {
  it('읽기 권한 없는 사용자는 대진을 읽지 못한다', async () => {
    const { service, admins, tx } = setup();
    admins.getTournamentAdmin.mockRejectedValue(new Error('FORBIDDEN'));
    await expect(service.preview({ id: 'user' } as never, 't')).rejects.toThrow(
      'FORBIDDEN'
    );
    expect(tx.v1Tournament.findFirst).not.toHaveBeenCalled();
  });
  it('쓰기 권한 없는 사용자는 진출 결정을 바꾸지 못한다', async () => {
    const { service, admins, tx } = setup();
    admins.getTournamentMutationAdmin.mockRejectedValue(new Error('FORBIDDEN'));
    await expect(
      service.decide({ id: 'user' } as never, 't', {} as never)
    ).rejects.toThrow('FORBIDDEN');
    expect(tx.v1Tournament.update).not.toHaveBeenCalled();
  });
  it('진출 결정으로 준결승·결승에 팀이 들어가면 그 경기의 팀만 한 번 알리고, 거절된 결정은 알리지 않는다', async () => {
    const { service, tx, scheduled } = setup();
    sync.mockImplementation(async () => {
      Object.assign(scheduled[1], { hostTeamId: 'team-a-home', approvedApplicantTeamId: 'team-b-home' });
      Object.assign(scheduled[2], { hostTeamId: 'team-c-home' });
      return ['s', 'f'];
    });
    const preview = await service.preview({ id: 'user' } as never, 't');
    await service.decide({ id: 'user' } as never, 't', { version: preview.version, reason: '확정', manual: false, winners: {} } as never);
    expect(notify).toHaveBeenCalledTimes(1);
    const [, input] = notify.mock.calls[0];
    expect(input.competitionId).toBe('t');
    expect(toldTeams(input)).toEqual(['team-a-home', 'team-b-home', 'team-c-home']);
    expect(tx.v1TeamMatch.findMany).toHaveBeenCalledTimes(2);

    notify.mockClear();
    await expect(service.decide({ id: 'user' } as never, 't', { version: 'stale', reason: '확정', manual: false, winners: {} } as never))
      .rejects.toMatchObject({ response: { code: 'SIX_TEAM_STALE' } });
    expect(notify).not.toHaveBeenCalled();
  });
  it('이전 버전의 진출 결정을 덮어쓰지 않는다', async () => {
    const { service, tx } = setup();
    await expect(
      service.decide({ id: 'user' } as never, 't', {
        version: 'stale',
        reason: '변경',
        manual: true,
        bye: 'a-home',
        winners: {},
      })
    ).rejects.toMatchObject({ response: { code: 'SIX_TEAM_STALE' } });
    expect(tx.v1Tournament.update).not.toHaveBeenCalled();
  });
  it('해당 경기 참가팀이 아닌 수동 승리팀을 거절한다', async () => {
    const { service, tx } = setup();
    const preview = await service.preview({ id: 'user' } as never, 't');
    expect(preview.automaticBye).toBe('a-home');
    await expect(
      service.decide({ id: 'user' } as never, 't', {
        version: preview.version,
        reason: '변경',
        manual: true,
        bye: 'a-home',
        winners: { a: 'b-home' },
      })
    ).rejects.toMatchObject({ response: { code: 'SIX_TEAM_WINNER_INVALID' } });
    expect(tx.v1Tournament.update).not.toHaveBeenCalled();
  });
});
