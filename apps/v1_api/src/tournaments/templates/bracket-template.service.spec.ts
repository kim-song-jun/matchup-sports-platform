import type { PrismaService } from '../../prisma/prisma.service';
import { AdminContextService } from '../../common/admin-context.service';
import type { GamesService } from '../../games/games.service';
import type { V1AuthUser } from '../../auth/v1-auth-user';
import { BracketTemplateService } from './bracket-template.service';
import { createHash } from 'node:crypto';
import { toBracketTemplateInput, type ApplyBracketTemplateDto } from './dto/bracket-template.dto';

describe('BracketTemplateService format concurrency', () => {
  it('rejects a template when the format changed before the bracket lock was acquired', async () => {
    const findFirst = jest.fn()
      .mockResolvedValueOnce({ id: 't-1', kind: 'regular_tournament', format: 'knockout' })
      .mockResolvedValueOnce({ id: 't-1', kind: 'regular_tournament', format: 'league', competitionConfigVersionId: 'config-1' });
    const groups = { findMany: jest.fn(), create: jest.fn() };
    const tx = { v1Tournament: { findFirst }, v1TournamentGroup: groups, $executeRaw: jest.fn().mockResolvedValue(1) };
    const prisma = { ...tx, $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)) };
    const admin = { getTournamentMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin-1' }) };
    const service = new BracketTemplateService(prisma as unknown as PrismaService, admin as unknown as AdminContextService, {} as GamesService);

    await expect(service.apply({ id: 'user-1' } as V1AuthUser, 't-1', { kind: 'knockout', size: 4 }))
      .rejects.toMatchObject({ response: { code: 'BRACKET_TEMPLATE_FORMAT_MISMATCH' } });
    expect(tx.$executeRaw).toHaveBeenCalled();
    expect(groups.findMany).not.toHaveBeenCalled();
    expect(groups.create).not.toHaveBeenCalled();
  });
});

describe('유연한 대진 미리보기와 요청 보호', () => {
  const previousFlag = process.env.V1_FLEXIBLE_BRACKETS_ENABLED;
  beforeEach(() => { process.env.V1_FLEXIBLE_BRACKETS_ENABLED = 'true'; });
  afterAll(() => { if (previousFlag === undefined) delete process.env.V1_FLEXIBLE_BRACKETS_ENABLED; else process.env.V1_FLEXIBLE_BRACKETS_ENABLED = previousFlag; });
  const user = { id: 'user' } as V1AuthUser;
  const dto: ApplyBracketTemplateDto = { schemaVersion: 2, kind: 'knockout', size: 6, participantCount: 6, drawSeed: 12 };
  function setup() {
    const tournament = { id: 't', kind: 'regular_tournament', format: 'knockout', competitionConfigVersionId: 'config' };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      v1Tournament: { findFirst: jest.fn().mockResolvedValue(tournament), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      v1TournamentGroup: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
      v1TournamentSlot: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentMatchDetails: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentRegistration: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentMatchAdvancementEdge: { findMany: jest.fn().mockResolvedValue([]) },
      v1OperationAudit: { findFirst: jest.fn().mockResolvedValue(null) },

      v1AdminActionLog: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = { ...tx, $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const admin = { getTournamentMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin' }) };
    const service = new BracketTemplateService(prisma as unknown as PrismaService, admin as unknown as AdminContextService, {} as GamesService);
    return { service, tx, admin };
  }
  it('6팀 계획은 실제 5경기와 부전승 2개를 반환하며 읽기만 한다', async () => {
    const { service, tx } = setup();
    const result = await service.preview(user, 't', dto);
    expect(result.fixtures).toHaveLength(5);
    expect(result.byeSlots).toHaveLength(2);
    expect(result.previewHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await service.preview(user, 't', dto)).previewHash).toBe(result.previewHash);
    expect(tx.v1TournamentGroup.create).not.toHaveBeenCalled();
  });
  it('미리보기 후 참가 상태가 바뀌면 생성 전에 충돌을 반환한다', async () => {
    const { service, tx } = setup();
    const { previewHash } = await service.preview(user, 't', dto);
    tx.v1TournamentRegistration.findMany.mockResolvedValue([{ id: 'r1', status: 'confirmed' }]);
    await expect(service.apply(user, 't', { ...dto, previewHash, requestId: 'request' }))
      .rejects.toMatchObject({ response: { code: 'BRACKET_PREVIEW_STALE' } });
    expect(tx.v1TournamentGroup.create).not.toHaveBeenCalled();
  });
  it('성공 응답 유실 후 같은 요청을 보내면 이미 저장된 결과만 반환한다', async () => {
    const { service, tx } = setup();
    const requestHash = createHash('sha256').update(JSON.stringify({ input: toBracketTemplateInput(dto), replaceExisting: false })).digest('hex');
    tx.v1AdminActionLog.findFirst.mockResolvedValue({ afterJson: { requestHash, groups: 3, slots: 6, fixtures: 5, edges: 4 } });
    await expect(service.apply(user, 't', { ...dto, previewHash: 'old-hash', requestId: 'request' }))
      .resolves.toEqual({ groups: 3, slots: 6, fixtures: 5, edges: 4 });
    expect(tx.v1TournamentGroup.findMany).not.toHaveBeenCalled();
    await expect(service.apply(user, 't', { ...dto, size: 8, participantCount: 8, previewHash: 'old-hash', requestId: 'request' }))
      .rejects.toMatchObject({ response: { code: 'BRACKET_REQUEST_CONFLICT' } });
  });
  it('미리보기 없는 생성과 오래된 초안 저장은 거절한다', async () => {
    const { service, tx } = setup();
    await expect(service.apply(user, 't', dto)).rejects.toMatchObject({ response: { code: 'BRACKET_PREVIEW_REQUIRED' } });
    tx.v1Tournament.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.saveDraft(user, 't', { ...dto, expectedRevision: 2 })).rejects.toMatchObject({ response: { code: 'BRACKET_DRAFT_STALE' } });
  });
  it('권한 거절 시 대회 정보도 조회하지 않는다', async () => {
    const { service, tx, admin } = setup();
    admin.getTournamentMutationAdmin.mockRejectedValue(new Error('forbidden'));
    await expect(service.preview(user, 't', dto)).rejects.toThrow('forbidden');
    expect(tx.v1Tournament.findFirst).not.toHaveBeenCalled();
  });
  it('출시 플래그를 끄면 새 대진 생성을 막는다', async () => {
    process.env.V1_FLEXIBLE_BRACKETS_ENABLED = 'false';
    const { service, tx } = setup();
    await expect(service.preview(user, 't', dto)).rejects.toMatchObject({ response: { code: 'BRACKET_V2_DISABLED' } });
    expect(tx.v1Tournament.findFirst).not.toHaveBeenCalled();
  });
});

describe('BracketTemplateService split-bracket lifecycle', () => {
  it('single-track replacement preserves and blocks scoped awards until the operator re-scopes them', async () => {
    const admin = { id: 'admin-1', userId: 'user-1', adminRole: 'owner', status: 'active', user: { accountStatus: 'active' } };
    const tournament = {
      id: 'tournament-1', format: 'group_knockout', kind: 'regular_tournament', sportId: 'sport-1', regionId: null,
      title: '대회', competitionConfigVersionId: 'config-1', venueId: null, venueName: null, venueAddress: null,
      latitude: null, longitude: null,
    };
    const prisma = {
      v1AdminUser: { findUnique: jest.fn().mockResolvedValue(admin) },
      v1Tournament: { findFirst: jest.fn().mockResolvedValue(tournament) },
      v1TournamentMatchDetails: { findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _max: { fixtureNumber: 0 } }) },
      v1TournamentGroup: { findMany: jest.fn().mockResolvedValue([
        { id: 'upper', phase: 'final', bracketTrack: 'upper' },
        { id: 'lower', phase: 'final', bracketTrack: 'lower' },
      ]) },
      v1TournamentSlot: { count: jest.fn().mockResolvedValue(4) },
      v1TournamentAward: { findMany: jest.fn().mockResolvedValue([]) },
      v1TournamentAwardSet: { findMany: jest.fn().mockResolvedValue([{ bracketTrack: 'upper', prizePool: 100000 }]) },
      $executeRaw: jest.fn(),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation(async (work: (tx: typeof prisma) => Promise<unknown>) => work(prisma));
    const adminContext = new AdminContextService(prisma as unknown as PrismaService);
    jest.spyOn(adminContext, 'logAdminAction').mockResolvedValue({ actionLogId: 'audit-1', statusChangeLogId: null });
    const service = new BracketTemplateService(
      prisma as unknown as PrismaService,
      adminContext,
      {} as never,
    );
    const boundary = service as unknown as { teardown: () => Promise<void>; materialize: () => Promise<void> };
    const teardown = jest.spyOn(boundary, 'teardown').mockResolvedValue(undefined);
    jest.spyOn(boundary, 'materialize').mockResolvedValue(undefined);

    await expect(service.apply({ id: 'user-1', email: 'owner@test.v1', accountStatus: 'active', onboardingStatus: 'completed' }, 'tournament-1', {
      kind: 'group_knockout', groupCount: 2, teamsPerGroup: 4, advancePerGroup: 2, legs: 1,
      thirdPlace: false, lowerBracket: false, replaceExisting: true,
    })).rejects.toMatchObject({ response: { code: 'BRACKET_TRACK_AWARDS_REQUIRE_RESCOPING' } });
    expect(prisma.v1TournamentAwardSet.findMany).toHaveBeenCalled();
    expect(prisma.v1TournamentAward.findMany).toHaveBeenCalled();
    expect(teardown).not.toHaveBeenCalled();
  });
});

describe('부분 배정 미리보기와 6강 부분 허용', () => {
  const previousFlag = process.env.V1_FLEXIBLE_BRACKETS_ENABLED;
  beforeEach(() => { process.env.V1_FLEXIBLE_BRACKETS_ENABLED = 'true'; });
  afterAll(() => { if (previousFlag === undefined) delete process.env.V1_FLEXIBLE_BRACKETS_ENABLED; else process.env.V1_FLEXIBLE_BRACKETS_ENABLED = previousFlag; });
  const user = { id: 'user' } as V1AuthUser;

  function setupPartial(overrides: { teamCount?: number; confirmedIds?: string[] } = {}) {
    const teamCount = overrides.teamCount ?? 4;
    const confirmedIds = overrides.confirmedIds ?? ['r1', 'r2'];
    const tournament = { id: 't', kind: 'regular_tournament', format: 'knockout', teamCount, competitionConfigVersionId: 'config' };
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      v1Tournament: { findFirst: jest.fn().mockResolvedValue(tournament), update: jest.fn().mockResolvedValue({}) },
      v1TournamentGroup: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn().mockResolvedValue({ id: 'g-1' }) },
      v1TournamentSlot: { findMany: jest.fn().mockResolvedValue([]), createMany: jest.fn().mockResolvedValue({ count: 0 }), count: jest.fn().mockResolvedValue(0) },
      v1TournamentByeSlot: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentMatchDetails: { findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _max: { fixtureNumber: 0 } }) },
      v1TournamentRegistration: { findMany: jest.fn().mockResolvedValue(confirmedIds.map((id) => ({ id, status: 'confirmed' }))) },
      v1TournamentMatchAdvancementEdge: { findMany: jest.fn().mockResolvedValue([]) },
      v1AdminActionLog: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const prisma = { ...tx, $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const admin = { getTournamentMutationAdmin: jest.fn().mockResolvedValue({ id: 'admin' }), logAdminAction: jest.fn() };
    const service = new BracketTemplateService(prisma as unknown as PrismaService, admin as unknown as AdminContextService, {} as GamesService);
    return { service, tx };
  }

  it('null 자리를 포함한 부분 registrationIds 미리보기를 허용하고 중복·미확정 팀은 거절한다', async () => {
    const { service } = setupPartial({ teamCount: 4, confirmedIds: ['r1', 'r2'] });
    const dto: ApplyBracketTemplateDto = {
      schemaVersion: 2, kind: 'knockout', size: 4, participantCount: 4, drawSeed: 1,
      registrationIds: ['r1', null, 'r2', null],
    };
    const preview = await service.preview(user, 't', dto);
    expect(preview.confirmedTeamCount).toBe(2);

    await expect(service.preview(user, 't', { ...dto, registrationIds: ['r1', 'r1', null, null] }))
      .rejects.toMatchObject({ response: { code: 'BRACKET_ASSIGNMENT_INVALID' } });
    await expect(service.preview(user, 't', { ...dto, registrationIds: ['r-missing', null, null, null] }))
      .rejects.toMatchObject({ response: { code: 'BRACKET_ASSIGNMENT_INVALID' } });
  });

  it('6강 방식도 확정팀이 6팀 미만일 때 부분 배정·미정 상태로 미리보기를 허용한다', async () => {
    const { service } = setupPartial({ teamCount: 6, confirmedIds: ['r1', 'r2', 'r3'] });
    const dto: ApplyBracketTemplateDto = {
      schemaVersion: 2, sixTeamMode: true, kind: 'knockout', size: 6, participantCount: 6, drawSeed: 0,
      registrationIds: ['r1', null, 'r2', null, 'r3', null],
    };
    const preview = await service.preview(user, 't', dto);
    expect(preview.fixtures).toHaveLength(5);
    expect(preview.confirmedTeamCount).toBe(3);

    await expect(service.preview(user, 't', { ...dto, registrationIds: ['r1', 'r1', null, null, null, null] }))
      .rejects.toMatchObject({ response: { code: 'SIX_TEAM_REGISTRATIONS_REQUIRED' } });
  });

  it('materialize hoists invariant stage period config lookups outside the fixture loop', async () => {
    const admin = { id: 'admin-1', userId: 'user-1', adminRole: 'owner' as const, status: 'active' as const };
    const stageSettingFindMany = jest.fn().mockResolvedValue([
      { phase: 'quarter', competitionConfigVersionId: 'cfg-quarter' },
      { phase: 'semi', competitionConfigVersionId: 'cfg-semi' },
      { phase: 'final', competitionConfigVersionId: 'cfg-final' },
    ]);
    const stageSettingFindUnique = jest.fn();
    let groupSeq = 0;
    let matchSeq = 0;
    const detailsDb: Array<{ teamMatchId: string }> = [];
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      v1Tournament: { findFirst: jest.fn().mockResolvedValue({ stagePlan: null }) },
      v1TournamentGroup: {
        create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
          id: `grp-${++groupSeq}`,
          stageKey: null,
          poolKey: null,
          competitionConfigVersionId: null,
          ...data,
        })),
        findFirst: jest.fn(async ({ where: { id } }: { where: { id: string } }) => ({ id })),
      },
      v1TournamentSlot: { createMany: jest.fn().mockResolvedValue({ count: 4 }) },
      v1TournamentByeSlot: { createMany: jest.fn().mockResolvedValue({ count: 0 }) },
      v1TournamentStagePeriodSetting: { findMany: stageSettingFindMany, findUnique: stageSettingFindUnique },
      v1TournamentMatchDetails: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn(async ({ where }: { where?: { teamMatchId?: { in?: string[] } } } = {}) => {
          const ids = where?.teamMatchId?.in;
          if (!ids) return [];
          return detailsDb
            .filter((row) => ids.includes(row.teamMatchId))
            .map((row) => ({ teamMatchId: row.teamMatchId, group: { bracketTrack: 'overall' } }));
        }),
        create: jest.fn(async ({ data }: { data: { teamMatchId: string } }) => {
          detailsDb.push({ teamMatchId: data.teamMatchId });
          return { teamMatchId: data.teamMatchId };
        }),
      },
      v1IdempotencyRecord: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
      },
      v1TeamMatch: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async () => ({ id: `tm-${++matchSeq}` })),
      },
      v1TournamentMatchAdvancementEdge: { create: jest.fn().mockResolvedValue({ id: 'edge-1' }) },
      v1AdminActionLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
    };
    const games = { createFromSourceInTransaction: jest.fn().mockResolvedValue({ gameId: 'game-1' }) };
    const service = new BracketTemplateService(tx as unknown as PrismaService, new AdminContextService(tx as unknown as PrismaService), games as unknown as GamesService);

    const { planBracketTemplate } = await import('./bracket-template-plan');
    const plan = planBracketTemplate({ kind: 'knockout', size: 4, thirdPlace: true }, { fixtureNumberOffset: 0 });
    await service.materialize(
      tx as never,
      admin,
      {
        id: 't-1',
        format: 'knockout',
        sportId: 'sport-1',
        regionId: null,
        title: '대회',
        competitionConfigVersionId: 'cfg-default',
        stagePlan: null,
        venue: null,
        venueAddress: null,
        latitude: null,
        longitude: null,
        venueProvider: null,
        venueProviderId: null,
      },
      plan,
    );

    expect(stageSettingFindMany).toHaveBeenCalledTimes(1);
    expect(stageSettingFindUnique).not.toHaveBeenCalled();
    expect(games.createFromSourceInTransaction).toHaveBeenCalledTimes(plan.fixtures.length);
  });

  it('teardown batches fixture soft-deletes, schedule cascades, and group deletes while preserving teardown ordering', async () => {
    const ops: string[] = [];
    const admin = { id: 'admin-1', userId: 'user-1', adminRole: 'ops' as const, status: 'active' as const };
    const details = [
      {
        teamMatchId: 'tm-semi',
        tournamentId: 't-1',
        groupId: 'grp-semi',
        round: 'semi',
        fixtureNumber: 1,
        legNumber: 1,
        tournament: { id: 't-1', status: 'open' },
        teamMatch: { status: 'matched', deletedAt: null, game: { id: 'g-semi', sourceType: 'TEAM_MATCH', state: 'SCHEDULED', currentOfficialRevisionId: null } },
      },
      {
        teamMatchId: 'tm-final',
        tournamentId: 't-1',
        groupId: 'grp-final',
        round: 'final',
        fixtureNumber: 2,
        legNumber: 1,
        tournament: { id: 't-1', status: 'open' },
        teamMatch: { status: 'matched', deletedAt: null, game: { id: 'g-final', sourceType: 'TEAM_MATCH', state: 'SCHEDULED', currentOfficialRevisionId: null } },
      },
    ];
    const groups = [
      { id: 'grp-final', name: '결승', phase: 'final', bracketTrack: 'overall', _count: { groupTeams: 0, byeSlots: 0, tournamentMatchDetails: 0, slots: 0, rankSlots: 0 } },
      { id: 'grp-semi', name: '4강', phase: 'semi', bracketTrack: 'overall', _count: { groupTeams: 0, byeSlots: 0, tournamentMatchDetails: 0, slots: 0, rankSlots: 0 } },
    ];
    const tx = {
      $queryRaw: jest.fn(async () => { ops.push('lockRows'); return []; }),
      v1TournamentMatchAdvancementEdge: {
        findMany: jest.fn(async ({ where }: { where: { targetTeamMatchId?: { notIn: string[] } } }) =>
          where.targetTeamMatchId ? [] : [{ sourceTeamMatchId: 'tm-semi', targetTeamMatchId: 'tm-final' }]),
        deleteMany: jest.fn(async () => { ops.push('edge.deleteMany'); return { count: 1 }; }),
      },
      v1TournamentMatchDetails: {
        findMany: jest.fn(async ({ where }: { where: { parentTeamMatchId?: unknown } }) => {
          if (where.parentTeamMatchId) return [];
          return details;
        }),
        updateMany: jest.fn(async ({ where, data }: { where: { teamMatchId: { in: string[] } }; data: { round: string } }) => {
          ops.push(`details.updateMany:${where.teamMatchId.in.join(',')}:${data.round}`);
          return { count: where.teamMatchId.in.length };
        }),
      },
      v1TeamSchedule: {
        findMany: jest.fn(async () => [{ id: 'sched-1' }]),
        updateMany: jest.fn(async () => { ops.push('schedule.updateMany'); return { count: 1 }; }),
      },
      v1ScheduleGuestRecruitment: {
        updateMany: jest.fn(async () => { ops.push('guest.updateMany'); return { count: 1 }; }),
      },
      v1Game: { updateMany: jest.fn(async () => { ops.push('game.updateMany'); return { count: 2 }; }) },
      v1GameVisibilityPolicy: { updateMany: jest.fn(async () => { ops.push('visibility.updateMany'); return { count: 2 }; }) },
      v1TeamMatch: { updateMany: jest.fn(async () => { ops.push('teamMatch.updateMany'); return { count: 2 }; }) },
      v1StatusChangeLog: { createMany: jest.fn(async ({ data }: { data: Array<{ targetId: string }> }) => { ops.push(`statusLog.createMany:${data.map((d) => d.targetId).join(',')}`); return { count: data.length }; }) },
      v1AdminActionLog: { createMany: jest.fn(async ({ data }: { data: Array<{ action: string; targetId: string }> }) => { ops.push(`audit.createMany:${data.map((d) => `${d.action}:${d.targetId}`).join(',')}`); return { count: data.length }; }) },
      v1TournamentSlot: { deleteMany: jest.fn(async () => { ops.push('slot.deleteMany'); return { count: 4 }; }) },
      v1TournamentStanding: { deleteMany: jest.fn(async () => { ops.push('standing.deleteMany'); return { count: 0 }; }) },
      v1TournamentGroupTeam: { deleteMany: jest.fn(async () => { ops.push('groupTeam.deleteMany'); return { count: 0 }; }) },
      v1TournamentByeSlot: { deleteMany: jest.fn(async () => { ops.push('byeSlot.deleteMany'); return { count: 0 }; }) },
      v1TournamentGroup: {
        findMany: jest.fn(async () => groups),
        deleteMany: jest.fn(async () => { ops.push('group.deleteMany'); return { count: 2 }; }),
      },
    };
    const service = new BracketTemplateService(tx as unknown as PrismaService, new AdminContextService(tx as unknown as PrismaService), {} as GamesService);

    await (service as unknown as {
      teardown: (c: unknown, a: unknown, id: string, e: unknown, k: unknown) => Promise<void>;
    }).teardown(tx, admin, 't-1', {
      fixtures: details.map((d) => ({ teamMatchId: d.teamMatchId, teamMatch: d.teamMatch })),
      groups: groups.map((g) => ({ id: g.id, name: g.name, phase: g.phase, bracketTrack: g.bracketTrack })),
      isEmpty: false,
    }, 'regular_tournament');

    // Downstream fixture (tm-final) comes before upstream (tm-semi) in status/audit logs;
    // fixtures & slots & dependents are deleted before groups.
    expect(ops).toContain('statusLog.createMany:tm-final,tm-semi');
    expect(ops).toContain('audit.createMany:tournament.bracket.fixture.delete:tm-final,tournament.bracket.fixture.delete:tm-semi');
    expect(ops).toContain('audit.createMany:tournament.bracket.group.delete:grp-final,tournament.bracket.group.delete:grp-semi');
    expect(ops.indexOf('teamMatch.updateMany')).toBeLessThan(ops.indexOf('slot.deleteMany'));
    expect(ops.indexOf('slot.deleteMany')).toBeLessThan(ops.indexOf('group.deleteMany'));
    expect(tx.v1Game.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TeamMatch.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentGroup.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentMatchDetails.updateMany).toHaveBeenCalledWith({
      where: { teamMatchId: { in: ['tm-final'] } },
      data: { groupId: null, parentTeamMatchId: null, round: expect.stringMatching(/^final:deleted:/) },
    });
  });
});
