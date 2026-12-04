import type { AdminContextService } from '../../common/admin-context.service';
import type { GamesService } from '../../games/games.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { BracketTemplateService } from '../templates/bracket-template.service';
import { assignSlotsBatchInTx } from '../slots/tournament-slot.service';
import { StagePlanService } from './stage-plan.service';

jest.mock('../slots/tournament-slot.service', () => ({ assignSlotsBatchInTx: jest.fn() }));
jest.mock('../tournament-bracket-tx', () => ({ recalculateStandingsInTx: jest.fn(), softDeleteTournamentFixtureInTx: jest.fn(), deleteTournamentGroupInTx: jest.fn() }));
const user = { id: 'admin', email: 'admin@example.test', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const ASSIGN = 'tournament.stages.assign';

// One two-team league pool with three confirmed registrations; the mocked slot writer applies changes so later reads see them.
function harness() {
  const row = { id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'in_progress', title: '시험 대회', sportId: 'sport', regionId: null, teamCount: 3, stagePlanRevision: 3, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
    stagePlan: { version: 1, stages: [{ key: 'main', name: '본선', pools: [{ key: 'a', name: 'A', format: 'league', capacity: 2, legs: 1, sources: [] }] }] } as Record<string, unknown> };
  const slots = [1, 2].map(position => ({ id: `s${position}`, position, registrationId: null as string | null, group: { poolKey: 'a' } }));
  const tx = {
    $executeRaw: jest.fn(), $queryRaw: jest.fn(),
    v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn(async ({ data }) => { row.stagePlan = data.stagePlan; row.stagePlanRevision++; }) },
    v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'g', poolKey: 'a', phase: 'group', stageKey: 'main', name: 'A', sortOrder: 0 }]) },
    v1TournamentSlot: { findMany: jest.fn(async () => slots) },
    v1TournamentMatchDetails: { findMany: jest.fn(async () => []) },
    v1TournamentRegistration: { findMany: jest.fn(async () => ['r1', 'r2', 'r3'].map(id => ({ id, team: { name: id } }))) },
    v1TournamentGroupTeam: { findMany: jest.fn(async () => []) },
    v1TournamentStanding: { findMany: jest.fn(async () => []) },
  };
  (assignSlotsBatchInTx as jest.Mock).mockImplementation(async (_tx: unknown, _ctx: unknown, changes: Array<{ slotId: string; registrationId: string | null }>) => {
    for (const change of changes) slots.find(slot => slot.id === change.slotId)!.registrationId = change.registrationId;
  });
  const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(async () => ({ id: 'admin' })), getMutationAdmin: jest.fn(async () => ({ id: 'admin' })), logAdminAction: jest.fn() };
  const prisma = { $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
  const service = new StagePlanService(prisma as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService);
  const confirm = async (registrationIds: Array<string | null>, extra: { reason?: string; overrideCandidates?: boolean; draft?: boolean } = {}) => {
    const view = await service.get(user, 't');
    return service.assign(user, 't', { expectedRevision: view.revision, poolKey: 'a', sourceVersion: view.pools[0].sourceVersion, registrationIds, ...extra });
  };
  const assignAudits = () => admins.logAdminAction.mock.calls.filter(([, input]) => input.action === ASSIGN).length;
  return { row, slots, tx, admins, service, confirm, assignAudits };
}
afterEach(() => jest.clearAllMocks());

describe('편성 참가팀 확정의 같은 배정 재확정', () => {
  it('이미 확정한 배정을 그대로 다시 확정하면 아무것도 쓰지 않고 지금 상태를 돌려준다', async () => {
    const { tx, confirm, assignAudits } = harness();
    const first = await confirm(['r1', 'r2']);
    expect(first.revision).toBe(4);
    const again = await confirm(['r1', 'r2']);
    expect(again.revision).toBe(4);
    expect(again.pools[0]).toMatchObject({ registrationIds: ['r1', 'r2'], assigned: true, stale: false });
    expect(tx.v1Tournament.update).toHaveBeenCalledTimes(1);
    expect(assignSlotsBatchInTx).toHaveBeenCalledTimes(1);
    expect(assignAudits()).toBe(1);
  });
  it('자리 하나라도 다르면 새로 확정하고 감사 기록을 남긴다', async () => {
    const { confirm, assignAudits } = harness();
    await confirm(['r1', 'r2']);
    const swapped = await confirm(['r1', 'r3']);
    expect(swapped.revision).toBe(5);
    expect(swapped.pools[0].registrationIds).toEqual(['r1', 'r3']);
    expect((await confirm(['r3', 'r1'])).revision).toBe(6);
    expect(assignAudits()).toBe(3);
  });
  it('같은 팀이어도 결정 사유가 다르면 새로 확정하고, 앞뒤 공백만 다르면 같은 사유로 본다', async () => {
    const { confirm, assignAudits } = harness();
    await confirm(['r1', 'r2'], { reason: '추첨' });
    expect((await confirm(['r1', 'r2'], { reason: ' 추첨 ' })).revision).toBe(4);
    expect(assignAudits()).toBe(1);
    expect((await confirm(['r1', 'r2'], { reason: '재추첨' })).revision).toBe(5);
    expect((await confirm(['r1', 'r2'])).revision).toBe(6);
    expect(assignAudits()).toBe(3);
  });
  it('같은 팀이어도 예외 배정 체크가 바뀌면 새로 확정한다', async () => {
    const { row, confirm, assignAudits } = harness();
    await confirm(['r1', 'r2'], { reason: '운영 사유' });
    expect((await confirm(['r1', 'r2'], { reason: '운영 사유' })).revision).toBe(4);
    expect((await confirm(['r1', 'r2'], { reason: '운영 사유', overrideCandidates: true })).revision).toBe(5);
    expect((row.stagePlan as { assignments: Record<string, { overrideCandidates?: boolean }> }).assignments.a.overrideCandidates).toBe(true);
    expect((await confirm(['r1', 'r2'], { reason: '운영 사유', overrideCandidates: true })).revision).toBe(5);
    expect((await confirm(['r1', 'r2'], { reason: '운영 사유' })).revision).toBe(6);
    expect(assignAudits()).toBe(3);
  });
  it('이전 단계 결과가 바뀌어 낡은 확정이 된 편성은 같은 팀이어도 다시 확정한다', async () => {
    const { row, slots, confirm, assignAudits, service } = harness();
    slots[0].registrationId = 'r1'; slots[1].registrationId = 'r2';
    row.stagePlan = { ...row.stagePlan, assignments: { a: { sourceVersion: 'older-source-version', registrationIds: ['r1', 'r2'], reason: '', at: '2026-12-01T00:00:00.000Z' } } };
    expect((await service.get(user, 't')).pools[0]).toMatchObject({ assigned: true, stale: true });
    const renewed = await confirm(['r1', 'r2']);
    expect(renewed.revision).toBe(4);
    expect(renewed.pools[0]).toMatchObject({ assigned: true, stale: false });
    expect(assignAudits()).toBe(1);
    expect((await confirm(['r1', 'r2'])).revision).toBe(4);
    expect(assignAudits()).toBe(1);
  });
  it('옛 revision 으로 같은 확정을 다시 보내도(재시도) 아무것도 쓰지 않고 지금 상태를 200으로 돌려준다', async () => {
    const { tx, service, assignAudits } = harness();
    const before = await service.get(user, 't');
    const request = { expectedRevision: before.revision, poolKey: 'a', sourceVersion: before.pools[0].sourceVersion, registrationIds: ['r1', 'r2'] };
    expect((await service.assign(user, 't', request)).revision).toBe(before.revision + 1);
    const retried = await service.assign(user, 't', request);
    expect(retried.revision).toBe(before.revision + 1);
    expect(retried.pools[0]).toMatchObject({ registrationIds: ['r1', 'r2'], assigned: true, stale: false });
    expect(tx.v1Tournament.update).toHaveBeenCalledTimes(1);
    expect(assignSlotsBatchInTx).toHaveBeenCalledTimes(1);
    expect(assignAudits()).toBe(1);
  });
  it('옛 revision 으로 다른 값을 보내면 지금처럼 STAGE_PLAN_STALE 409 다', async () => {
    const { row, service, assignAudits } = harness();
    const before = await service.get(user, 't');
    const request = { expectedRevision: before.revision, poolKey: 'a', sourceVersion: before.pools[0].sourceVersion, registrationIds: ['r1', 'r2'] };
    await service.assign(user, 't', { ...request, reason: '추첨' });
    for (const different of [{ registrationIds: ['r1', 'r3'] }, { registrationIds: ['r2', 'r1'] }, { reason: '재추첨' }, { reason: '추첨', overrideCandidates: true }, { reason: '추첨', draft: true }]) {
      await expect(service.assign(user, 't', { ...request, reason: '추첨', ...different })).rejects.toMatchObject({ response: { code: 'STAGE_PLAN_STALE' } });
    }
    expect(row.stagePlanRevision).toBe(before.revision + 1);
    expect(assignAudits()).toBe(1);
  });
  it('재전송이 될 수 없는 옛 revision 요청(초안·정정 확인·확정이 없는 편성)은 경기 잠금 전에 409 다', async () => {
    const { tx, service } = harness();
    const before = await service.get(user, 't');
    const stale = { expectedRevision: before.revision - 1, poolKey: 'a', sourceVersion: before.pools[0].sourceVersion, registrationIds: ['r1', 'r2'] };
    tx.$queryRaw.mockClear();
    for (const extra of [{ draft: true }, { reason: '정정', acknowledgeStartedCorrection: true }, {}]) {
      await expect(service.assign(user, 't', { ...stale, ...extra })).rejects.toMatchObject({ response: { code: 'STAGE_PLAN_STALE' } });
    }
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
  it('초안만 저장된 편성에 옛 revision 확정을 보내면 경기 잠금 전에 409 다', async () => {
    const { tx, service, confirm } = harness();
    const draft = await confirm(['r1', 'r2'], { draft: true });
    tx.$queryRaw.mockClear();
    await expect(service.assign(user, 't', { expectedRevision: draft.revision - 1, poolKey: 'a', sourceVersion: draft.pools[0].sourceVersion, registrationIds: ['r1', 'r2'] }))
      .rejects.toMatchObject({ response: { code: 'STAGE_PLAN_STALE' } });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });
  it('초안과 같은 팀이어도 확정은 새로 쓴다', async () => {
    const { confirm, assignAudits } = harness();
    const draft = await confirm(['r1', 'r2'], { draft: true });
    expect(draft.pools[0].assigned).toBe(false);
    const confirmed = await confirm(['r1', 'r2']);
    expect(confirmed.revision).toBe(draft.revision + 1);
    expect(confirmed.pools[0].assigned).toBe(true);
    expect(assignAudits()).toBe(2);
  });
});

describe('첫 단계 무작위 배정 부분 허용', () => {
  it('확정 참가팀이 정원보다 적어도 첫 단계 조에 균형 배정하고 빈 자리는 null 초안으로 남긴다', async () => {
    const row = {
      id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'open', title: '시험 대회',
      sportId: 'sport', regionId: null, teamCount: 6, stagePlanRevision: 2, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
      stagePlan: {
        version: 1,
        stages: [{
          key: 'main', name: '예선',
          pools: [
            { key: 'a', name: 'A조', format: 'league', capacity: 3, legs: 1, sources: [] },
            { key: 'b', name: 'B조', format: 'league', capacity: 3, legs: 1, sources: [] },
          ],
        }],
      } as Record<string, unknown>,
    };
    const slots = [
      ...[1, 2, 3].map((position) => ({ id: `sa${position}`, position, registrationId: null as string | null, group: { poolKey: 'a' } })),
      ...[1, 2, 3].map((position) => ({ id: `sb${position}`, position, registrationId: null as string | null, group: { poolKey: 'b' } })),
    ];
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn(async ({ data }) => { row.stagePlan = data.stagePlan; row.stagePlanRevision++; }) },
      v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'ga', poolKey: 'a', phase: 'group', stageKey: 'main', name: 'A조', sortOrder: 0 }, { id: 'gb', poolKey: 'b', phase: 'group', stageKey: 'main', name: 'B조', sortOrder: 1 }]) },
      v1TournamentSlot: { findMany: jest.fn(async () => slots) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => [{ groupId: 'ga', teamMatch: { status: 'matched', game: { state: 'SCHEDULED', currentOfficialRevisionId: null, _count: { events: 0 } } } }, { groupId: 'gb', teamMatch: { status: 'matched', game: { state: 'SCHEDULED', currentOfficialRevisionId: null, _count: { events: 0 } } } }]) },
      v1TournamentRegistration: { findMany: jest.fn(async () => ['r1', 'r2', 'r3', 'r4'].map((id) => ({ id, team: { name: id } }))) },
      v1TournamentGroupTeam: { findMany: jest.fn(async () => []) },
      v1TournamentStanding: { findMany: jest.fn(async () => []) },
    };
    (assignSlotsBatchInTx as jest.Mock).mockImplementation(async (_tx: unknown, _ctx: unknown, changes: Array<{ slotId: string; registrationId: string | null }>) => {
      for (const change of changes) slots.find((slot) => slot.id === change.slotId)!.registrationId = change.registrationId;
    });
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(async () => ({ id: 'admin' })), getMutationAdmin: jest.fn(async () => ({ id: 'admin' })), logAdminAction: jest.fn() };
    const prisma = { $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const service = new StagePlanService(prisma as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService);

    const view = await service.randomize(user, 't', { expectedRevision: 2 });
    const aAssigned = view.pools[0].registrationIds.filter(Boolean);
    const bAssigned = view.pools[1].registrationIds.filter(Boolean);
    expect(aAssigned).toHaveLength(2);
    expect(bAssigned).toHaveLength(2);
    expect(view.pools[0].registrationIds[2]).toBeNull();
    expect(view.pools[1].registrationIds[2]).toBeNull();
    expect(view.pools[0].assigned).toBe(false);
    expect(view.pools[1].assigned).toBe(false);
  });
});
