import { PrismaService } from '../../prisma/prisma.service';
import { AdminContextService } from '../../common/admin-context.service';
import type { GamesService } from '../../games/games.service';
import type { NotificationsService } from '../../notifications/notifications.service';
import { FOOTBALL_V1_CONFIG } from '../competition-config/competition-config';
import { assignSlotsBatchInTx, TournamentSlotService } from './tournament-slot.service';
import { ensureGroupPhaseTeamsInTx, releaseUnusedGroupTeamsInTx } from '../tournament-bracket-tx';
import * as scheduleNotice from '../fixture-schedule-notice';
import * as moveBye from './move-bye';
import * as byeSide from './bye-side';
import { isScheduleCapture, scheduleCaptureRows, toldTeams } from '../../../test/helpers/fixture-schedule-store';

const user = { id: 'u-1', email: 'u@test.v1', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const adminRow = (adminRole: 'owner' | 'ops' | 'support') => ({
  id: 'a-1', userId: 'u-1', adminRole, status: 'active' as const, user: { accountStatus: 'active' as const },
});

function build(admin: ReturnType<typeof adminRow> | null) {
  const prisma = {
    v1AdminUser: { findUnique: jest.fn(async () => admin) },
    v1TournamentStaffAssignment: { findFirst: jest.fn().mockResolvedValue(null) },
    v1TournamentSlot: { findUnique: jest.fn(async (): Promise<Record<string, unknown> | null> => null), findUniqueOrThrow: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
    v1Tournament: { findFirst: jest.fn(async (): Promise<Record<string, unknown> | null> => null) },
    v1TournamentGroup: { findUnique: jest.fn(async () => ({ phase: 'final' })) },
    v1TournamentRegistration: { findFirst: jest.fn() },
    v1TournamentGroupTeam: { findMany: jest.fn() },
    v1TournamentStanding: { findMany: jest.fn() },
    v1TeamMatch: { findMany: jest.fn(async () => []) },
    v1TournamentMatchDetails: { findMany: jest.fn(async (): Promise<Record<string, unknown>[]> => []) },
    v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'admin-action-1' }) },
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  const service = new TournamentSlotService(
    prisma as unknown as PrismaService,
    new AdminContextService(prisma as unknown as PrismaService),
    {} as GamesService,
    { emitToManyDeferred: jest.fn() } as unknown as NotificationsService,
  );
  return { prisma, service };
}

describe('TournamentSlotService.assignSlot 권한·존재 확인', () => {
  it.each([adminRow('support'), null])('부전승 위치도 쓰기 권한 없으면 조회 전에 거절한다', async (admin) => {
    const { prisma, service } = build(admin);
    await expect(service.setByeSide(user, 's-1', 'AWAY', 'HOME')).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.v1TournamentSlot.findUnique).not.toHaveBeenCalled();
  });
  it('support 어드민은 403 이고 자리 조회나 트랜잭션에 닿지 않는다', async () => {
    const { prisma, service } = build(adminRow('support'));
    await expect(service.assignSlot(user, 's-1', null)).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.v1TournamentSlot.findUnique).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('어드민이 아니면 403 이다', async () => {
    const { prisma, service } = build(null);
    await expect(service.assignSlot(user, 's-1', null)).rejects.toMatchObject({ response: { code: 'PERMISSION_DENIED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('없는 자리는 404 SLOT_NOT_FOUND 이고 트랜잭션을 열지 않는다', async () => {
    const { prisma, service } = build(adminRow('ops'));
    await expect(service.assignSlot(user, 's-missing', null)).rejects.toMatchObject({ response: { code: 'SLOT_NOT_FOUND' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    { description: '3위 팀은 거절', registrationId: 'reg-3', rejected: true },
    { description: '같은 상위 결선의 2위 팀은 1위 자리에 거절', registrationId: 'reg-2', rejected: true },
    { description: '실제 1위 팀은 허용', registrationId: 'reg-1', rejected: false },
  ])('직접 GROUP_RANK 배정: $description', async ({ registrationId, rejected }) => {
    const notice = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined);
    const { prisma, service } = build(adminRow('ops'));
    const slot = {
      id: 'slot-upper-1', tournamentId: 'tournament-1', kind: 'GROUP_RANK', groupId: 'group-upper',
      position: 1, registrationId: null, sourceGroupId: 'group-source',
      group: { phase: 'final', bracketTrack: 'upper' },
    };
    prisma.v1TournamentSlot.findUnique
      .mockResolvedValueOnce({ tournamentId: 'tournament-1' })
      .mockResolvedValueOnce(slot);
    prisma.v1Tournament.findFirst.mockResolvedValue({
      id: 'tournament-1', kind: 'regular_tournament', competitionConfigVersionId: 'config-1', competitionConfig: FOOTBALL_V1_CONFIG, tieBreakOrder: null,
    });
    prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma));
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ status: 'confirmed' });
    prisma.v1TournamentSlot.findFirst.mockResolvedValue(null);
    prisma.v1TournamentSlot.findMany.mockResolvedValue([{
      ...slot,
      group: { name: '상위 결승', phase: 'final', bracketTrack: 'upper' },
      sourceGroup: { name: 'A조', sortOrder: 0 },
    }]);
    prisma.v1TournamentSlot.findUniqueOrThrow.mockResolvedValue({
      ...slot,
      registrationId,
      group: { name: '상위 결승', phase: 'final', bracketTrack: 'upper' },
      sourceGroup: { name: 'A조' },
      registration: { team: { name: registrationId } },
    });
    prisma.v1TournamentGroupTeam.findMany.mockResolvedValue(
      ['reg-1', 'reg-2', 'reg-3', 'reg-4'].map((registrationId) => ({
        groupId: 'group-source', registrationId, registration: { team: { name: registrationId } },
      })),
    );
    prisma.v1TournamentStanding.findMany.mockResolvedValue([
      { groupId: 'group-source', registrationId: 'reg-1', position: 1, wins: 3, draws: 0, losses: 0, recalculatedAt: null },
      { groupId: 'group-source', registrationId: 'reg-2', position: 2, wins: 2, draws: 0, losses: 1, recalculatedAt: null },
      { groupId: 'group-source', registrationId: 'reg-3', position: 3, wins: 1, draws: 0, losses: 2, recalculatedAt: null },
      { groupId: 'group-source', registrationId: 'reg-4', position: 4, wins: 0, draws: 0, losses: 3, recalculatedAt: null },
    ]);
    prisma.v1TournamentMatchDetails.findMany.mockResolvedValue([
      ['reg-1', 'reg-2', 1, 0], ['reg-1', 'reg-3', 1, 0], ['reg-1', 'reg-4', 1, 0],
      ['reg-2', 'reg-3', 1, 0], ['reg-2', 'reg-4', 1, 0], ['reg-3', 'reg-4', 1, 0],
    ].map(([homeRegistrationId, awayRegistrationId, homeScore, awayScore]) => ({
      groupId: 'group-source', homeRegistrationId, awayRegistrationId,
      teamMatch: { game: { currentOfficialRevision: { state: 'OFFICIAL', score: { home: homeScore, away: awayScore }, officialAt: new Date('2026-10-01T00:00:00Z') } } },
    })));

    if (rejected) {
      await expect(service.assignSlot(user, 'slot-upper-1', registrationId)).rejects.toMatchObject({
        response: { code: 'BRACKET_TRACK_RANK_MISMATCH' },
      });
      expect(prisma.v1TournamentSlot.update).not.toHaveBeenCalled();
      expect(notice).not.toHaveBeenCalled();
    } else {
      await expect(service.assignSlot(user, 'slot-upper-1', registrationId)).resolves.toMatchObject({
        slot: { registrationId: 'reg-1', bracketTrack: 'upper' },
      });
      expect(prisma.v1TournamentSlot.update).toHaveBeenCalledWith({ where: { id: 'slot-upper-1' }, data: { registrationId: 'reg-1' } });
      expect(notice).toHaveBeenCalledTimes(1);
      expect(notice.mock.calls[0][1]).toMatchObject({ competitionId: 'tournament-1' });
    }
    notice.mockRestore();
  });

  it('ENTRY 슬롯 맞바꾸기(swapSlotId): 같은 entryScope 다른 조 맞바꾸기와 빈 자리 이동을 허용하고 scope 불일치는 거절한다', async () => {
    const { prisma, service } = build(adminRow('ops'));
    const entryA = { id: 'slot-a1', tournamentId: 'tournament-1', kind: 'ENTRY', entryScope: 'stage:pre', groupId: 'group-a', position: 1, byeSortOrder: null as number | null, registrationId: 'reg-a' as string | null, group: { phase: 'group', bracketTrack: 'overall' } };
    const entryB = { id: 'slot-b1', tournamentId: 'tournament-1', kind: 'ENTRY', entryScope: 'stage:pre', groupId: 'group-b', position: 1, byeSortOrder: null as number | null, registrationId: 'reg-b' as string | null, group: { phase: 'group', bracketTrack: 'overall' } };
    const entryEmpty = { id: 'slot-b2', tournamentId: 'tournament-1', kind: 'ENTRY', entryScope: 'stage:pre', groupId: 'group-b', position: 2, byeSortOrder: null as number | null, registrationId: null as string | null, group: { phase: 'group', bracketTrack: 'overall' } };
    const entryOtherScope = { id: 'slot-main1', tournamentId: 'tournament-1', kind: 'ENTRY', entryScope: 'stage:main', groupId: 'group-c', position: 1, byeSortOrder: null as number | null, registrationId: 'reg-c' as string | null, group: { phase: 'group', bracketTrack: 'overall' } };
    let slotsDb = [structuredClone(entryA), structuredClone(entryB), structuredClone(entryEmpty), structuredClone(entryOtherScope)];

    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', kind: 'regular_tournament', format: 'league_knockouts', status: 'open', competitionConfigVersionId: 'cfg-1', competitionConfig: FOOTBALL_V1_CONFIG });
    prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma));
    prisma.v1TournamentRegistration.findFirst.mockResolvedValue({ status: 'confirmed' });
    (prisma.v1TournamentSlot.findUnique as jest.Mock).mockImplementation(async ({ where: { id } }: { where: { id: string } }) => slotsDb.find(s => s.id === id) ?? null);
    prisma.v1TournamentSlot.findUniqueOrThrow.mockImplementation(async ({ where: { id } }) => {
      const s = slotsDb.find(row => row.id === id)!;
      return { ...s, group: { name: '조', phase: 'group', bracketTrack: 'overall' }, sourceGroup: null, registration: s.registrationId ? { team: { name: s.registrationId } } : null };
    });
    prisma.v1TournamentSlot.findMany.mockImplementation(async ({ where: { id } }) => {
      const ids: string[] = id?.in ?? [];
      return slotsDb.filter(s => ids.includes(s.id));
    });
    prisma.v1TournamentSlot.findFirst.mockResolvedValue(null);
    prisma.v1TournamentSlot.update.mockImplementation(async ({ where: { id }, data: { registrationId } }) => {
      const s = slotsDb.find(row => row.id === id)!;
      s.registrationId = registrationId;
      return s;
    });

    // 1. 서로 다른 조의 두 ENTRY 자리 맞바꾸기
    const swapped = await service.assignSlot(user, 'slot-a1', 'reg-b', 'slot-b1', 'reg-a');
    expect(swapped.slot.registrationId).toBe('reg-b');
    expect(slotsDb.find(s => s.id === 'slot-b1')!.registrationId).toBe('reg-a');

    // 2. 점유 ENTRY 자리를 빈 ENTRY 자리로 이동
    const moved = await service.assignSlot(user, 'slot-a1', null, 'slot-b2');
    expect(moved.slot.registrationId).toBeNull();
    expect(slotsDb.find(s => s.id === 'slot-b2')!.registrationId).toBe('reg-b');

    // 3. 다른 entryScope 맞바꾸기는 거절
    await expect(service.assignSlot(user, 'slot-b1', 'reg-c', 'slot-main1')).rejects.toMatchObject({
      response: { code: 'BYE_SIDE_STALE' },
    });

    // 4. 기존 BYE 자리의 다른 조 맞바꾸기는 여전히 BYE_SIDE_STALE 로 거절
    slotsDb = [
      { ...entryA, id: 'bye-1', kind: 'BYE', byeSortOrder: 0, registrationId: 'reg-a' },
      { ...entryB, id: 'other-group-entry', registrationId: 'reg-b' },
    ];
    await expect(service.assignSlot(user, 'bye-1', 'reg-b', 'other-group-entry', 'reg-a')).rejects.toMatchObject({
      response: { code: 'BYE_SIDE_STALE' },
    });
  });

  it('assignSlotsBatchInTx defers standings recalculation until the end of the batch', async () => {
    const slotsDb = [
      { id: 'slot-1', tournamentId: 'tournament-1', kind: 'ENTRY', entryScope: 'legacy', groupId: 'group-1', position: 1, byeSortOrder: null, registrationId: 'reg-old-1' as string | null, group: { phase: 'group', bracketTrack: 'overall' } },
      { id: 'slot-2', tournamentId: 'tournament-1', kind: 'ENTRY', entryScope: 'legacy', groupId: 'group-1', position: 2, byeSortOrder: null, registrationId: 'reg-old-2' as string | null, group: { phase: 'group', bracketTrack: 'overall' } },
    ];
    const groupTeamsDb = [
      { id: 'gt-old-1', groupId: 'group-1', registrationId: 'reg-old-1', isBye: false, sortOrder: 0 },
      { id: 'gt-old-2', groupId: 'group-1', registrationId: 'reg-old-2', isBye: false, sortOrder: 1 },
    ];
    const standingCreateMany = jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length }));
    const tx = {
      v1TournamentSlot: {
        findMany: jest.fn(async ({ where }: { where?: { id?: { in?: string[] } } }) => {
          if (where?.id?.in) return slotsDb.filter((slot) => where.id!.in!.includes(slot.id));
          return [];
        }),
        findUnique: jest.fn(async ({ where: { id } }: { where: { id: string } }) => {
          const found = slotsDb.find((slot) => slot.id === id);
          return found ? { ...found, group: { ...found.group } } : null;
        }),
        findFirst: jest.fn(async ({ where }: { where?: { groupId?: string; kind?: string; registrationId?: string } }) => {
          if (where?.groupId && where?.registrationId) {
            return slotsDb.find((slot) => slot.groupId === where.groupId && slot.kind === where.kind && slot.registrationId === where.registrationId) ?? null;
          }
          return null;
        }),
        update: jest.fn(async ({ where: { id }, data: { registrationId } }: { where: { id: string }; data: { registrationId: string | null } }) => {
          const slot = slotsDb.find((row) => row.id === id)!;
          slot.registrationId = registrationId;
          return slot;
        }),
      },
      v1Tournament: {
        findFirst: jest.fn(async () => ({
          id: 'tournament-1',
          kind: 'regular_tournament',
          deletedAt: null,
          competitionConfigVersionId: 'cfg-1',
          competitionConfig: FOOTBALL_V1_CONFIG,
          tieBreakOrder: null,
        })),
      },
      v1TournamentRegistration: { findFirst: jest.fn(async () => ({ status: 'confirmed' })) },
      v1TournamentGroup: {
        findUnique: jest.fn(async () => ({ phase: 'group', stageKey: null })),
        findMany: jest.fn(async () => [{
          id: 'group-1', tournamentId: 'tournament-1', phase: 'group', stageKey: null,
          groupTeams: groupTeamsDb.map((row) => ({ registrationId: row.registrationId })),
        }]),
      },
      v1TournamentGroupTeam: {
        findMany: jest.fn(async () => groupTeamsDb),
        findFirst: jest.fn(async ({ where }: { where: { groupId?: string; registrationId?: string | { in: string[] }; isBye?: boolean } }) => {
          if (typeof where.registrationId === 'string') {
            return groupTeamsDb.find((row) => row.groupId === where.groupId && row.registrationId === where.registrationId) ?? null;
          }
          return null;
        }),
        create: jest.fn(async ({ data }: { data: { groupId: string; registrationId: string; isBye: boolean; sortOrder: number } }) => {
          const row = { id: `gt-${data.registrationId}`, ...data };
          groupTeamsDb.push(row);
          return row;
        }),
        delete: jest.fn(async ({ where: { id } }: { where: { id: string } }) => {
          const idx = groupTeamsDb.findIndex((row) => row.id === id);
          if (idx >= 0) groupTeamsDb.splice(idx, 1);
          return { id };
        }),
      },
      v1TournamentStanding: {
        count: jest.fn(async () => 2),
        deleteMany: jest.fn(async () => ({ count: 1 })),
        createMany: standingCreateMany,
      },
      v1TournamentOverallStanding: {
        createMany: jest.fn(async ({ data }: { data: unknown[] }) => ({ count: data.length })),
        deleteMany: jest.fn(async () => ({ count: 0 })),
      },
      v1TournamentStageTieBreakSetting: { findMany: jest.fn(async () => []) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
      v1TeamMatch: { findMany: jest.fn(async () => []) },
      v1AdminActionLog: { create: jest.fn(async () => ({ id: 'audit-1' })) },
      $executeRaw: jest.fn(async () => 1),
      $queryRaw: jest.fn(async () => []),
    };

    const adminContext = new AdminContextService(tx as never);
    const ctx = { admin: { id: 'admin-1', userId: 'u-1', adminRole: 'ops' as const, status: 'active' as const }, adminContext, games: {} as GamesService };

    await assignSlotsBatchInTx(tx as never, ctx, [
      { slotId: 'slot-1', registrationId: 'reg-new-1' },
      { slotId: 'slot-2', registrationId: 'reg-new-2' },
    ]);

    // loadCanonicalStandingsSource executes 1 advisory lock per recalculation; batch must recalculate ONCE total (not per slot enroll/release).
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(standingCreateMany).toHaveBeenCalledTimes(1);
    expect(standingCreateMany.mock.calls[0][0].data).toHaveLength(2);
    expect(groupTeamsDb.map((row) => row.registrationId).sort()).toEqual(['reg-new-1', 'reg-new-2']);
  });

  it('ensureGroupPhaseTeamsInTx and releaseUnusedGroupTeamsInTx respect deferStandings option', async () => {
    const standingsGroupSink = new Set<string>();
    const tx = {
      v1TournamentGroup: { findUnique: jest.fn(async () => ({ stageKey: null })) },
      v1TournamentGroupTeam: {
        findMany: jest.fn(async () => []),
        findFirst: jest.fn(async ({ where }: { where?: { groupId?: string | { not?: string } } } = {}) =>
          typeof where?.groupId === 'object' && 'not' in where.groupId ? null : { id: 'gt-1' }),
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'gt-new', ...data })),
        delete: jest.fn(async () => ({ id: 'gt-1' })),
      },
      v1TournamentMatchDetails: { count: jest.fn(async () => 0) },
      v1TournamentSlot: { findFirst: jest.fn(async () => null) },
      v1TournamentStanding: { count: jest.fn(async () => 1), deleteMany: jest.fn(async () => ({ count: 1 })) },
      v1AdminActionLog: { create: jest.fn(async () => ({ id: 'audit-1' })) },
      $executeRaw: jest.fn(),
    };
    const admin = { id: 'admin-1', userId: 'u-1', adminRole: 'ops' as const, status: 'active' as const };

    await ensureGroupPhaseTeamsInTx(tx as never, admin, 't-1', 'group-1', 'group', ['reg-1'], {
      deferStandings: true,
      deferredStandingsGroupIds: standingsGroupSink,
    });
    const released = await releaseUnusedGroupTeamsInTx(tx as never, admin, 't-1', 'group-1', ['reg-old'], {
      deferStandings: true,
    });

    expect([...standingsGroupSink]).toEqual(['group-1']);
    expect(released).toEqual({ standingsRecalculationNeeded: true });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});

describe('부전승 위치 변경의 경기 일정 알림', () => {
  const MOVE = { side: 'AWAY' as const, expectedSide: 'HOME' as const, sourceFixtureId: 'fixture-a', targetFixtureId: 'fixture-b', expectedOrigin: 'origin-1' };

  function setup() {
    const { prisma, service } = build(adminRow('ops'));
    const scheduled: Record<string, unknown>[] = [
      { id: 'fixture-a', tournamentId: 'tournament-1', startAt: new Date('2026-12-10T10:00:00Z'), hostTeamId: 'team-x', approvedApplicantTeamId: null },
      { id: 'fixture-b', tournamentId: 'tournament-1', startAt: new Date('2026-12-10T12:00:00Z'), hostTeamId: 'team-y', approvedApplicantTeamId: null },
      { id: 'fixture-c', tournamentId: 'tournament-1', startAt: new Date('2026-12-10T14:00:00Z'), hostTeamId: 'team-p', approvedApplicantTeamId: 'team-q' },
    ];
    prisma.v1TournamentSlot.findUnique.mockResolvedValue({ tournamentId: 'tournament-1' });
    prisma.v1Tournament.findFirst.mockResolvedValue({ id: 'tournament-1', kind: 'regular_tournament', format: 'group_knockout' });
    prisma.v1TeamMatch.findMany.mockImplementation((async ({ where }: { where: Record<string, unknown> }) => (isScheduleCapture(where) ? scheduleCaptureRows(scheduled, where) : [])) as never);
    prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => Promise<unknown>) => fn(prisma));
    return { service, scheduled };
  }
  let notify: jest.SpyInstance;
  beforeEach(() => { notify = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined); });
  afterEach(() => { notify.mockRestore(); jest.restoreAllMocks(); });

  it('부전승을 다른 경기로 옮기면 옮겨 간 경기와 떠난 경기에 걸린 두 팀에게만 알리고 무관한 경기의 팀은 알리지 않는다', async () => {
    const { service, scheduled } = setup();
    jest.spyOn(moveBye, 'moveByeInTx').mockImplementation(async () => {
      Object.assign(scheduled[0], { hostTeamId: null });
      Object.assign(scheduled[1], { approvedApplicantTeamId: 'team-x' });
      return { affectedTeamMatchIds: ['fixture-a', 'fixture-b'], side: 'AWAY', sortOrder: 0 } as never;
    });
    await service.setByeSide(user, 'slot-1', 'AWAY', 'HOME', MOVE);
    expect(notify).toHaveBeenCalledTimes(1);
    const [, input] = notify.mock.calls[0];
    expect(input.competitionId).toBe('tournament-1');
    expect(toldTeams(input)).toEqual(['team-x', 'team-y']);
  });

  it('같은 경기 안에서 쪽만 바꾸면 상대가 그대로라 알리지 않고, 거절된 이동도 알리지 않는다', async () => {
    const { service } = setup();
    const swap = jest.spyOn(byeSide, 'setByeSideInTx').mockResolvedValue({ slotId: 'slot-1' } as never);
    await service.setByeSide(user, 'slot-1', 'AWAY', 'HOME');
    expect(swap).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();

    jest.spyOn(moveBye, 'moveByeInTx').mockRejectedValue(new Error('changed'));
    await expect(service.setByeSide(user, 'slot-1', 'AWAY', 'HOME', MOVE)).rejects.toThrow('changed');
    expect(notify).not.toHaveBeenCalled();
  });
});
