import type { AdminContextService } from '../../common/admin-context.service';
import type { GamesService } from '../../games/games.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { BracketTemplateService } from '../templates/bracket-template.service';
import { assignSlotsBatchInTx } from '../slots/tournament-slot.service';
import { StagePlanService } from './stage-plan.service';
import * as scheduleNotice from '../fixture-schedule-notice';
import * as stageSixTeam from './stage-six-team';
import { isScheduleCapture, scheduleCaptureRows, toldTeams } from '../../../test/helpers/fixture-schedule-store';

jest.mock('../slots/tournament-slot.service', () => ({ assignSlotsBatchInTx: jest.fn() }));
jest.mock('../tournament-bracket-tx', () => ({
  recalculateStandingsInTx: jest.fn(),
  softDeleteTournamentFixtureInTx: jest.fn(),
  deleteTournamentGroupInTx: jest.fn(),
  createEmptyTournamentFixtureInTx: jest.fn(async () => ({ id: 'extra-fixture-1' })),
  updateTournamentFixtureInTx: jest.fn(),
}));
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
    v1TeamMatch: { findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => (isScheduleCapture(where) ? scheduleCaptureRows(scheduled, where) : [])) },
  };
  // The league pool's first fixture takes its teams from the pool's two slots; the other fixture is a different pool's.
  const scheduled: Record<string, unknown>[] = [
    { id: 'pool-a-fixture', tournamentId: 't', startAt: new Date('2026-12-10T10:00:00Z'), hostTeamId: null, approvedApplicantTeamId: null },
    { id: 'pool-b-fixture', tournamentId: 't', startAt: new Date('2026-12-10T12:00:00Z'), hostTeamId: 'team-p', approvedApplicantTeamId: 'team-q' },
  ];
  (assignSlotsBatchInTx as jest.Mock).mockImplementation(async (_tx: unknown, _ctx: unknown, changes: Array<{ slotId: string; registrationId: string | null }>) => {
    for (const change of changes) slots.find(slot => slot.id === change.slotId)!.registrationId = change.registrationId;
    Object.assign(scheduled[0], { hostTeamId: slots[0].registrationId && `team-${slots[0].registrationId}`, approvedApplicantTeamId: slots[1].registrationId && `team-${slots[1].registrationId}` });
  });
  const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(async () => ({ id: 'admin' })), getMutationAdmin: jest.fn(async () => ({ id: 'admin' })), logAdminAction: jest.fn() };
  const prisma = { $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
  const service = new StagePlanService(prisma as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);
  const confirm = async (registrationIds: Array<string | null>, extra: { reason?: string; overrideCandidates?: boolean; draft?: boolean } = {}) => {
    const view = await service.get(user, 't');
    return service.assign(user, 't', { expectedRevision: view.revision, poolKey: 'a', sourceVersion: view.pools[0].sourceVersion, registrationIds, ...extra });
  };
  const assignAudits = () => admins.logAdminAction.mock.calls.filter(([, input]) => input.action === ASSIGN).length;
  return { row, slots, tx, admins, service, confirm, assignAudits, scheduled };
}
let notify: jest.SpyInstance;
beforeEach(() => { notify = jest.spyOn(scheduleNotice, 'notifyFixtureSchedule').mockImplementation(() => undefined); });
afterEach(() => { notify.mockRestore(); jest.clearAllMocks(); });

describe('편성 확정의 경기 일정 알림', () => {
  it('확정으로 상대가 정해진 경기의 두 팀에게 한 번 알리고, 다른 조 경기의 팀과 같은 배정 재확정은 알리지 않는다', async () => {
    const { confirm } = harness();
    await confirm(['r1', 'r2']);
    expect(notify).toHaveBeenCalledTimes(1);
    const [, input] = notify.mock.calls[0];
    expect(input.competitionId).toBe('t');
    expect(toldTeams(input)).toEqual(['team-r1', 'team-r2']);
    await confirm(['r1', 'r2']);
    expect(notify).toHaveBeenCalledTimes(1);
  });
  it('상대가 바뀌는 재확정은 남은 팀과 새로 들어온 팀에게 알리고 빠진 팀에게는 알리지 않는다', async () => {
    const { confirm } = harness();
    await confirm(['r1', 'r2']);
    notify.mockClear();
    await confirm(['r1', 'r3']);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(toldTeams(notify.mock.calls[0][1])).toEqual(['team-r1', 'team-r3']);
  });
  it('무작위 배정으로 자리에 들어간 두 팀에게만 알리고 다른 조 경기의 팀은 알리지 않으며, 낡은 요청은 알리지 않는다', async () => {
    const { service, row } = harness();
    await service.randomize(user, 't', { expectedRevision: row.stagePlanRevision });
    expect(notify).toHaveBeenCalledTimes(1);
    const told = toldTeams(notify.mock.calls[0][1]);
    expect(told).toHaveLength(2);
    expect(told.every(team => ['team-r1', 'team-r2', 'team-r3'].includes(team))).toBe(true);

    notify.mockClear();
    await expect(service.randomize(user, 't', { expectedRevision: row.stagePlanRevision - 1 })).rejects.toMatchObject({ response: { code: 'STAGE_PLAN_STALE' } });
    expect(notify).not.toHaveBeenCalled();
  });
  it('6강 결승 직행 결정으로 결승에 들어가는 팀에게 알리고, 거절된 결정과 낡은 요청은 알리지 않는다', async () => {
    const { service, row, scheduled } = harness();
    (row.stagePlan.stages as Array<{ pools: Array<Record<string, unknown>> }>)[0].pools[0].sixTeamFinalBye = true;
    const spies = [
      jest.spyOn(stageSixTeam, 'stageSixResults').mockResolvedValue([] as never),
      jest.spyOn(stageSixTeam, 'stageSixTeamView').mockReturnValue({ sourceVersion: 'six-v1', ready: true, candidates: ['r1', 'r2', 'r3'], automaticBye: 'r1', needsReview: false } as never),
      jest.spyOn(stageSixTeam, 'syncStageSixTeamsInTx').mockImplementation(async () => {
        Object.assign(scheduled[0], { hostTeamId: 'team-r1', approvedApplicantTeamId: 'team-r2' });
        return true;
      }),
    ];
    try {
      const dto = { expectedRevision: row.stagePlanRevision, poolKey: 'a', sourceVersion: 'six-v1', byeRegistrationId: 'r1', reason: '직행 결정' };
      await service.selectSixTeamBye(user, 't', dto);
      expect(notify).toHaveBeenCalledTimes(1);
      expect(toldTeams(notify.mock.calls[0][1])).toEqual(['team-r1', 'team-r2']);

      notify.mockClear();
      await expect(service.selectSixTeamBye(user, 't', { ...dto, expectedRevision: row.stagePlanRevision, sourceVersion: 'older' })).rejects.toMatchObject({ response: { code: 'STAGE_PLAN_STALE' } });
      await expect(service.selectSixTeamBye(user, 't', { ...dto, expectedRevision: row.stagePlanRevision - 1 })).rejects.toMatchObject({ response: { code: 'STAGE_PLAN_STALE' } });
      expect(notify).not.toHaveBeenCalled();
    } finally {
      spies.forEach(spy => spy.mockRestore());
    }
  });
  it('자동 진행 워커 입구는 진행 전 경기 상태를 먼저 잡고, 진행 뒤 상태와 함께 알림 전달에 넘긴다', async () => {
    const { service, tx, scheduled } = harness();
    const deliver = jest.spyOn(scheduleNotice, 'deliverFixtureScheduleNoticesInTx').mockResolvedValue(undefined);
    const effect = jest.fn(async () => undefined);
    jest.spyOn(service, 'advanceReadyInTx').mockImplementation(async () => {
      Object.assign(scheduled[0], { hostTeamId: 'team-r1', approvedApplicantTeamId: 'team-r2' });
      return [effect];
    });
    const delivery = { claim: { afterCommit: [] } } as never;
    try {
      await expect(service.advanceReadyAndAnnounceInTx(tx as never, 't', delivery)).resolves.toEqual([effect]);
      expect(deliver).toHaveBeenCalledTimes(1);
      const [, input, passed] = deliver.mock.calls[0];
      expect(input.competitionId).toBe('t');
      expect(toldTeams(input)).toEqual(['team-r1', 'team-r2']);
      expect(passed).toBe(delivery);
      // Both snapshots are taken after the competition lock, so an edit that committed first is part of `before`.
      const lockOrder = tx.$executeRaw.mock.invocationCallOrder[0];
      const firstCapture = tx.v1TeamMatch.findMany.mock.invocationCallOrder[0];
      expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
      expect(lockOrder).toBeLessThan(firstCapture);
    } finally {
      deliver.mockRestore();
    }
  });
  it('낡은 요청은 거절되고 알리지 않는다', async () => {
    const { service } = harness();
    const view = await service.get(user, 't');
    await expect(service.assign(user, 't', { expectedRevision: view.revision - 1, poolKey: 'a', sourceVersion: view.pools[0].sourceVersion, registrationIds: ['r1', 'r2'] }))
      .rejects.toMatchObject({ response: { code: 'STAGE_PLAN_STALE' } });
    expect(notify).not.toHaveBeenCalled();
  });
});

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
      v1TeamMatch: { findMany: jest.fn(async () => []) },
    };
    (assignSlotsBatchInTx as jest.Mock).mockImplementation(async (_tx: unknown, _ctx: unknown, changes: Array<{ slotId: string; registrationId: string | null }>) => {
      for (const change of changes) slots.find((slot) => slot.id === change.slotId)!.registrationId = change.registrationId;
    });
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(async () => ({ id: 'admin' })), getMutationAdmin: jest.fn(async () => ({ id: 'admin' })), logAdminAction: jest.fn() };
    const prisma = { $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const service = new StagePlanService(prisma as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);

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

describe('Wave 15 단계형 확장 기능 (knockoutStopAt, 탈락 조 순위, removedFixtures, directEntry, extraFixture)', () => {
  it('6->3 knockoutStopAt 은 3경기 완료 시 승자 조(1~3위)와 패자 조(4~6위) 후보를 내보낸다', async () => {
    const plan = {
      version: 1,
      stages: [
        { key: 'pre', name: '1라운드', pools: [{ key: 'ko6', name: '6강전', format: 'knockout', capacity: 6, knockoutStopAt: 3, legs: 1, sources: [] }] },
        {
          key: 'main', name: '순위 결정',
          pools: [
            { key: 'upper', name: '상위 리그', format: 'league', capacity: 3, legs: 1, sources: [1, 2, 3].map(rank => ({ poolKey: 'ko6', rank })) },
            { key: 'lower', name: '하위 리그', format: 'league', capacity: 3, legs: 1, sources: [4, 5, 6].map(rank => ({ poolKey: 'ko6', rank })) },
          ],
        },
      ],
      assignments: { ko6: { sourceVersion: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', registrationIds: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'], reason: '배정', at: '2026-12-07T00:00:00Z' } },
    } as Record<string, unknown>;
    const row = {
      id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'in_progress', title: '시험',
      sportId: 's', regionId: null, teamCount: 6, stagePlanRevision: 1, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
      stagePlan: plan,
    };
    const regs = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'];
    const slots = regs.map((registrationId, i) => ({ id: `sk${i}`, position: i + 1, registrationId, group: { poolKey: 'ko6' } }));
    const koFixture = (id: string, home: string, away: string, homeScore: number, awayScore: number) => ({
      teamMatchId: id, fixtureNumber: 1, round: '6강', homeRegistrationId: home, awayRegistrationId: away,
      group: { poolKey: 'ko6', phase: 'quarter' },
      teamMatch: { status: 'completed', game: { state: 'ENDED', currentOfficialRevisionId: `rev-${id}`, currentOfficialRevision: { state: 'OFFICIAL', score: { home: homeScore, away: awayScore } }, _count: { events: 0 } } },
    });
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn() },
      v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'gko6', poolKey: 'ko6', phase: 'quarter', stageKey: 'pre', name: '6강전', sortOrder: 0 }]) },
      v1TournamentSlot: { findMany: jest.fn(async () => slots) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => [koFixture('f1', 'r1', 'r2', 2, 0), koFixture('f2', 'r3', 'r4', 1, 3), koFixture('f3', 'r5', 'r6', 3, 2)]) },
      v1TournamentRegistration: { findMany: jest.fn(async () => regs.map(id => ({ id, team: { name: id } }))) },
      v1TournamentGroupTeam: { findMany: jest.fn(async () => []) },
      v1TournamentStanding: { findMany: jest.fn(async () => []) },
      v1TeamMatch: { findMany: jest.fn(async () => []) },
    };
    // Exact sourceVersion doesn't match empty array sha256 if we don't compute it — read once to inspect or use pre-stage hash.
    const { stageHash } = await import('./stage-view');
    (row.stagePlan.assignments as Record<string, { sourceVersion: string }>).ko6.sourceVersion = stageHash([]);
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(), getMutationAdmin: jest.fn(), logAdminAction: jest.fn() };
    const service = new StagePlanService({ $transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);
    const view = await service.get(user, 't');
    const ko6 = view.pools.find(p => p.key === 'ko6')!;
    expect(ko6.complete).toBe(true);
    expect(ko6.ranks).toHaveLength(6);
    expect(ko6.ranks[0]).toEqual(['r1', 'r4', 'r5']);
    expect(ko6.ranks[2]).toEqual(['r1', 'r4', 'r5']);
    expect(ko6.ranks[3]).toEqual(['r2', 'r3', 'r6']);
    expect(ko6.ranks[5]).toEqual(['r2', 'r3', 'r6']);
    const upper = view.pools.find(p => p.key === 'upper')!;
    const lower = view.pools.find(p => p.key === 'lower')!;
    expect(upper.candidates).toEqual([['r1', 'r4', 'r5'], ['r1', 'r4', 'r5'], ['r1', 'r4', 'r5']]);
    expect(lower.candidates).toEqual([['r2', 'r3', 'r6'], ['r2', 'r3', 'r6'], ['r2', 'r3', 'r6']]);
  });

  it('완전 8강 토너먼트는 5~8위(8강 탈락 조 4팀 공유 후보)까지 ranks 를 추출해 다음 단계로 넘긴다', async () => {
    const { stageHash } = await import('./stage-view');
    const regs = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8'];
    const row = {
      id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'in_progress', title: '시험',
      sportId: 's', regionId: null, teamCount: 8, stagePlanRevision: 1, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
      stagePlan: {
        version: 1,
        stages: [
          { key: 's1', name: '토너먼트', pools: [{ key: 'ko8', name: '8강', format: 'knockout', capacity: 8, legs: 1, thirdPlace: false, sources: [] }] },
          { key: 's2', name: '5~8위전', pools: [{ key: 'l58', name: '5~8위 리그', format: 'league', capacity: 4, legs: 1, sources: [5, 6, 7, 8].map(rank => ({ poolKey: 'ko8', rank })) }] },
        ],
        assignments: { ko8: { sourceVersion: stageHash([]), registrationIds: regs, reason: '배정', at: '2026-12-07T00:00:00Z' } },
      } as Record<string, unknown>,
    };
    const slots = regs.map((registrationId, i) => ({ id: `s${i}`, position: i + 1, registrationId, group: { poolKey: 'ko8' } }));
    const ko = (id: string, phase: string, round: string, h: string, a: string, hs: number, as: number) => ({
      teamMatchId: id, fixtureNumber: 1, round, homeRegistrationId: h, awayRegistrationId: a,
      group: { poolKey: 'ko8', phase },
      teamMatch: { status: 'completed', game: { state: 'ENDED', currentOfficialRevisionId: `rev-${id}`, currentOfficialRevision: { state: 'OFFICIAL', score: { home: hs, away: as } }, _count: { events: 0 } } },
    });
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn() },
      v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'g', poolKey: 'ko8', phase: 'quarter', stageKey: 's1', name: '8강', sortOrder: 0 }]) },
      v1TournamentSlot: { findMany: jest.fn(async () => slots) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => [
        ko('qf1', 'quarter', '8강', 'r1', 'r8', 2, 0), ko('qf2', 'quarter', '8강', 'r2', 'r7', 2, 0),
        ko('qf3', 'quarter', '8강', 'r3', 'r6', 2, 0), ko('qf4', 'quarter', '8강', 'r4', 'r5', 2, 0),
        ko('sf1', 'semi', '4강', 'r1', 'r2', 3, 1), ko('sf2', 'semi', '4강', 'r3', 'r4', 0, 1),
        ko('f1', 'final', '결승', 'r1', 'r4', 2, 1),
      ]) },
      v1TournamentRegistration: { findMany: jest.fn(async () => regs.map(id => ({ id, team: { name: id } }))) },
      v1TournamentGroupTeam: { findMany: jest.fn(async () => []) },
      v1TournamentStanding: { findMany: jest.fn(async () => []) },
      v1TeamMatch: { findMany: jest.fn(async () => []) },
    };
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(), getMutationAdmin: jest.fn(), logAdminAction: jest.fn() };
    const service = new StagePlanService({ $transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);
    const view = await service.get(user, 't');
    const ko8 = view.pools.find(p => p.key === 'ko8')!;
    expect(ko8.complete).toBe(true);
    expect(ko8.ranks[0]).toEqual(['r1']);
    expect(ko8.ranks[1]).toEqual(['r4']);
    expect(ko8.ranks[2]).toEqual(['r2', 'r3']);
    expect(ko8.ranks[3]).toEqual(['r2', 'r3']);
    expect(ko8.ranks[4]).toEqual(['r8', 'r7', 'r6', 'r5']);
    expect(ko8.ranks[7]).toEqual(['r8', 'r7', 'r6', 'r5']);
    expect(view.pools.find(p => p.key === 'l58')!.candidates).toEqual(Array(4).fill(['r8', 'r7', 'r6', 'r5']));
  });

  it('removedFixtures 활성 삭제 건수만큼 기대 경기 수를 줄여 Stage 완료 교착을 해결한다', async () => {
    const { stageHash } = await import('./stage-view');
    const regs = ['r1', 'r2', 'r3'];
    const row = {
      id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'in_progress', title: '시험',
      sportId: 's', regionId: null, teamCount: 3, stagePlanRevision: 1, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
      stagePlan: {
        version: 1,
        stages: [{ key: 's1', name: '예선', pools: [{ key: 'a', name: 'A조', format: 'league', capacity: 3, legs: 1, sources: [] }] }],
        assignments: { a: { sourceVersion: stageHash([]), registrationIds: regs, reason: '배정', at: '2026-12-07T00:00:00Z' } },
        removedFixtures: { f3: { poolKey: 'a', groupId: 'g', round: 'league_r3', fixtureNumber: 3, legNumber: 1, homeSlotId: null, awaySlotId: null, homeRegistrationId: null, awayRegistrationId: null, reason: '취소', edges: [] } },
      } as Record<string, unknown>,
    };
    const slots = regs.map((registrationId, i) => ({ id: `sa${i}`, position: i + 1, registrationId, group: { poolKey: 'a' } }));
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn() },
      v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'g', poolKey: 'a', phase: 'group', stageKey: 's1', name: 'A조', sortOrder: 0 }]) },
      v1TournamentSlot: { findMany: jest.fn(async () => slots) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => ['f1', 'f2'].map((id, idx) => ({
        teamMatchId: id, fixtureNumber: idx + 1, round: `league_r${idx + 1}`, homeRegistrationId: 'r1', awayRegistrationId: idx === 0 ? 'r2' : 'r3',
        group: { poolKey: 'a', phase: 'group' },
        teamMatch: { status: 'completed', game: { state: 'ENDED', currentOfficialRevisionId: `rev-${id}`, currentOfficialRevision: { state: 'OFFICIAL', score: { home: 1, away: 0 } }, _count: { events: 0 } } },
      }))) },
      v1TournamentRegistration: { findMany: jest.fn(async () => regs.map(id => ({ id, team: { name: id } }))) },
      v1TournamentGroupTeam: { findMany: jest.fn(async () => []) },
      v1TournamentStanding: { findMany: jest.fn(async () => []) },
      v1TeamMatch: { findMany: jest.fn(async () => []) },
    };
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(), getMutationAdmin: jest.fn(), logAdminAction: jest.fn() };
    const service = new StagePlanService({ $transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);
    const view = await service.get(user, 't');
    expect(view.pools[0].complete).toBe(true);
    expect(view.pools[0].removedFixtures).toHaveLength(1);
  });

  it('directEntry 시드 직행 자리는 draft:true 부분 배정과 무작위 배정 분리를 지원한다', async () => {
    const regs = ['r1', 'r2', 'r3'];
    const row = {
      id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'open', title: '시드 직행',
      sportId: 's', regionId: null, teamCount: 3, stagePlanRevision: 1, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
      stagePlan: {
        version: 1,
        stages: [
          { key: 'pre', name: '예선', pools: [{ key: 'p0', name: '예선전', format: 'league', capacity: 2, legs: 1, sources: [] }] },
          { key: 'main', name: '본선', pools: [{ key: 'p1', name: '결승전', format: 'league', capacity: 2, legs: 1, sources: [{ poolKey: 'p0', rank: 1 }, { directEntry: true }] }] },
        ],
      } as Record<string, unknown>,
    };
    const slots = [
      { id: 's0-1', position: 1, registrationId: null as string | null, group: { poolKey: 'p0' } },
      { id: 's0-2', position: 2, registrationId: null as string | null, group: { poolKey: 'p0' } },
      { id: 's1-1', position: 1, registrationId: null as string | null, group: { poolKey: 'p1' } },
      { id: 's1-2', position: 2, registrationId: null as string | null, group: { poolKey: 'p1' } },
    ];
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn(async ({ data }) => { row.stagePlan = data.stagePlan; row.stagePlanRevision++; }) },
      v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'g0', poolKey: 'p0', phase: 'group', stageKey: 'pre', name: '예선전', sortOrder: 0 }, { id: 'g1', poolKey: 'p1', phase: 'group', stageKey: 'main', name: '결승전', sortOrder: 1 }]) },
      v1TournamentSlot: { findMany: jest.fn(async () => slots) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => []) },
      v1TournamentRegistration: { findMany: jest.fn(async () => regs.map(id => ({ id, team: { name: id } }))) },
      v1TournamentGroupTeam: { findMany: jest.fn(async () => []) },
      v1TournamentStanding: { findMany: jest.fn(async () => []) },
      v1TeamMatch: { findMany: jest.fn(async () => []) },
    };
    (assignSlotsBatchInTx as jest.Mock).mockImplementation(async (_tx: unknown, _ctx: unknown, changes: Array<{ slotId: string; registrationId: string | null }>) => {
      for (const change of changes) slots.find(s => s.id === change.slotId)!.registrationId = change.registrationId;
    });
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(async () => ({ id: 'admin' })), getMutationAdmin: jest.fn(), logAdminAction: jest.fn() };
    const service = new StagePlanService({ $transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);

    const before = await service.get(user, 't');
    const p1Before = before.pools.find(p => p.key === 'p1')!;
    expect(p1Before.candidates[0]).toEqual([]);
    expect(p1Before.candidates[1]).toEqual(['r1', 'r2', 'r3']);

    // 시드 직행 자리만 draft:true 로 r3 선배정 -> 예선 무작위 배정은 r3 를 건너뛰고 r1·r2 만 배정한다.
    const afterSeed = await service.assign(user, 't', { expectedRevision: 1, poolKey: 'p1', sourceVersion: p1Before.sourceVersion, registrationIds: [null, 'r3'], draft: true });
    expect(afterSeed.pools.find(p => p.key === 'p1')!.registrationIds).toEqual([null, 'r3']);

    const afterRandomize = await service.randomize(user, 't', { expectedRevision: afterSeed.revision });
    const p0Ids = afterRandomize.pools.find(p => p.key === 'p0')!.registrationIds;
    expect(p0Ids.sort()).toEqual(['r1', 'r2']);
    expect(p0Ids).not.toContain('r3');
  });

  async function extraFixtureHarness() {
    const { stageHash } = await import('./stage-view');
    const row = {
      id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'in_progress', title: '추가 경기',
      sportId: 's', regionId: null, teamCount: 2, stagePlanRevision: 2, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
      stagePlan: {
        version: 1,
        stages: [{ key: 'main', name: '본선', pools: [{ key: 'a', name: 'A조', format: 'league', capacity: 2, legs: 1, sources: [] }] }],
        assignments: { a: { sourceVersion: stageHash([]), registrationIds: ['r1', 'r2'], reason: '배정', at: '2026-12-07T00:00:00Z' } },
      } as Record<string, unknown>,
    };
    const slots = [{ id: 's1', position: 1, registrationId: 'r1', group: { poolKey: 'a' } }, { id: 's2', position: 2, registrationId: 'r2', group: { poolKey: 'a' } }];
    const detailsList: Array<Record<string, unknown>> = [{
      teamMatchId: 'f1', fixtureNumber: 1, round: 'league_r1', homeRegistrationId: 'r1', awayRegistrationId: 'r2',
      group: { poolKey: 'a', phase: 'group' },
      teamMatch: { status: 'completed', game: { state: 'ENDED', currentOfficialRevisionId: 'rev-1', currentOfficialRevision: { state: 'OFFICIAL', score: { home: 1, away: 1 } }, _count: { events: 0 } } },
    }];
    const { createEmptyTournamentFixtureInTx } = await import('../tournament-bracket-tx');
    jest.mocked(createEmptyTournamentFixtureInTx).mockImplementationOnce(async (_tx, _deps, _admin, input) => {
      detailsList.push({
        teamMatchId: 'extra-fixture-1', fixtureNumber: input.fixtureNumber, round: input.round, homeRegistrationId: null, awayRegistrationId: null,
        group: { poolKey: 'a', phase: 'group' },
        teamMatch: { status: 'matched', game: { state: 'SCHEDULED', currentOfficialRevisionId: null, currentOfficialRevision: null, _count: { events: 0 } } },
      });
      scheduled.push({ id: 'extra-fixture-1', tournamentId: 't', startAt: null, hostTeamId: null, approvedApplicantTeamId: null });
      return { id: 'extra-fixture-1' };
    });
    // The pool's played fixture, and another pool's fixture that must never be told about this one.
    const scheduled: Record<string, unknown>[] = [
      { id: 'f1', tournamentId: 't', startAt: new Date('2026-12-09T10:00:00Z'), hostTeamId: 'team-r1', approvedApplicantTeamId: 'team-r2' },
      { id: 'other-pool', tournamentId: 't', startAt: new Date('2026-12-09T12:00:00Z'), hostTeamId: 'team-p', approvedApplicantTeamId: 'team-q' },
    ];
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn(async ({ data }) => { row.stagePlan = data.stagePlan; row.stagePlanRevision++; }) },
      v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'g', poolKey: 'a', phase: 'group', stageKey: 'main', name: 'A조', sortOrder: 0 }]) },
      v1TournamentSlot: { findMany: jest.fn(async () => slots) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => detailsList), aggregate: jest.fn(async () => ({ _max: { fixtureNumber: 1 } })) },
      v1TournamentRegistration: { findMany: jest.fn(async () => [{ id: 'r1', team: { name: 'r1' } }, { id: 'r2', team: { name: 'r2' } }]) },
      v1TournamentGroupTeam: { findMany: jest.fn(async () => []) },
      v1TournamentStanding: { findMany: jest.fn(async () => []) },
      v1TeamMatch: { findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => (isScheduleCapture(where) ? scheduleCaptureRows(scheduled, where) : [])) },
    };
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(async () => ({ id: 'admin' })), getMutationAdmin: jest.fn(), logAdminAction: jest.fn() };
    const service = new StagePlanService({ $transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);
    return { row, detailsList, tx, service, scheduled };
  }

  it('addStagePoolFixture 는 extraFixtureIds 를 기록해 완료 판정을 깨지 않으며 순위 제외 옵션을 저장한다', async () => {
    const { row, detailsList, service } = await extraFixtureHarness();
    const added = await service.addStagePoolFixture(user, 't', 'a', { expectedRevision: 2, round: '순위 결정전', homeRegistrationId: 'r1', awayRegistrationId: 'r2', excludeFromStandings: true });
    expect(added.fixtureId).toBe('extra-fixture-1');
    expect((row.stagePlan as { extraFixtureIds?: Record<string, string[]> }).extraFixtureIds).toEqual({ a: ['extra-fixture-1'] });
    expect((row.stagePlan as { excludedStandingsFixtureIds?: string[] }).excludedStandingsFixtureIds).toEqual(['extra-fixture-1']);
    // 추가 경기 완료 전에는 미완료, 완료되면(plannedOwn=1 == expectedFixtures) 완료!
    expect(added.pools[0].complete).toBe(false);
    detailsList[1] = {
      teamMatchId: 'extra-fixture-1', fixtureNumber: 2, round: '순위 결정전', homeRegistrationId: 'r1', awayRegistrationId: 'r2',
      group: { poolKey: 'a', phase: 'group' },
      teamMatch: { status: 'completed', game: { state: 'ENDED', currentOfficialRevisionId: 'rev-extra', currentOfficialRevision: { state: 'OFFICIAL', score: { home: 2, away: 0 } }, _count: { events: 0 } } },
    };
    const afterExtraDone = await service.get(user, 't');
    expect(afterExtraDone.pools[0].complete).toBe(true);
  });

  it('시각이 있는 추가 경기는 두 팀에게 알리고, 시각이 없는 추가 경기와 다른 조의 팀은 알리지 않는다', async () => {
    const { tx, scheduled, service } = await extraFixtureHarness();
    const { createEmptyTournamentFixtureInTx, updateTournamentFixtureInTx } = await import('../tournament-bracket-tx');
    jest.mocked(updateTournamentFixtureInTx).mockImplementationOnce(async (_tx, _admin, input) => {
      Object.assign(scheduled[2], { startAt: input.scheduledAt ?? null, hostTeamId: 'team-r1', approvedApplicantTeamId: 'team-r2' });
      return undefined as never;
    });
    await service.addStagePoolFixture(user, 't', 'a', { expectedRevision: 2, round: '순위 결정전', homeRegistrationId: 'r1', awayRegistrationId: 'r2' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(toldTeams(notify.mock.calls[0][1])).toEqual([]);
    expect(tx.v1TeamMatch.findMany).toHaveBeenCalledTimes(2);

    notify.mockClear();
    jest.mocked(createEmptyTournamentFixtureInTx).mockImplementationOnce(async () => {
      scheduled.push({ id: 'extra-fixture-2', tournamentId: 't', startAt: null, hostTeamId: null, approvedApplicantTeamId: null });
      return { id: 'extra-fixture-2' };
    });
    jest.mocked(updateTournamentFixtureInTx).mockImplementationOnce(async (_tx, _admin, input) => {
      Object.assign(scheduled[3], { startAt: input.scheduledAt ?? null, hostTeamId: 'team-r2', approvedApplicantTeamId: 'team-r1' });
      return undefined as never;
    });
    await service.addStagePoolFixture(user, 't', 'a', { expectedRevision: 3, round: '재경기', homeRegistrationId: 'r2', awayRegistrationId: 'r1', scheduledAt: '2026-12-20T10:00:00Z' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(toldTeams(notify.mock.calls[0][1])).toEqual(['team-r1', 'team-r2']);
  });

  it('confirmRanks는 stage view 스냅샷을 한 번만 읽고 메모리에서 확정 순위를 재평가한다', async () => {
    const { stageHash } = await import('./stage-view');
    const { FOOTBALL_V1_CONFIG } = await import('../competition-config/competition-config');
    const row = {
      id: 't', kind: 'regular_tournament', format: 'league_knockouts', status: 'in_progress', title: '순위 확정',
      sportId: 's', regionId: null, teamCount: 2, stagePlanRevision: 4, tieBreakOrder: null, competitionConfigVersionId: 'cfg',
      competitionConfig: FOOTBALL_V1_CONFIG,
      stagePlan: {
        version: 1,
        stages: [{ key: 'main', name: '예선', pools: [{ key: 'a', name: 'A조', format: 'league', capacity: 2, legs: 1, sources: [] }] }],
        assignments: { a: { sourceVersion: stageHash([]), registrationIds: ['r1', 'r2'], reason: '배정', at: '2026-12-07T00:00:00Z' } },
      } as Record<string, unknown>,
    };
    const slots = [{ id: 's1', position: 1, registrationId: 'r1', group: { poolKey: 'a' } }, { id: 's2', position: 2, registrationId: 'r2', group: { poolKey: 'a' } }];
    const tx = {
      $executeRaw: jest.fn(), $queryRaw: jest.fn(),
      v1Tournament: { findFirst: jest.fn(async () => structuredClone(row)), update: jest.fn(async ({ data }) => { row.stagePlan = data.stagePlan; row.stagePlanRevision++; }) },
      v1TournamentGroup: { findMany: jest.fn(async () => [{ id: 'g', poolKey: 'a', phase: 'group', stageKey: 'main', name: 'A조', sortOrder: 0 }]) },
      v1TournamentSlot: { findMany: jest.fn(async () => slots) },
      v1TournamentMatchDetails: { findMany: jest.fn(async () => [{
        teamMatchId: 'f1', groupId: 'g', fixtureNumber: 1, round: 'league_r1', homeRegistrationId: 'r1', awayRegistrationId: 'r2',
        group: { poolKey: 'a', phase: 'group' },
        teamMatch: { status: 'completed', game: { state: 'ENDED', currentOfficialRevisionId: 'rev-1', currentOfficialRevision: { state: 'OFFICIAL', score: { home: 2, away: 0 }, officialAt: new Date('2026-12-06T00:00:00Z') }, _count: { events: 0 } } },
      }]) },
      v1TournamentRegistration: { findMany: jest.fn(async () => [{ id: 'r1', team: { name: 'r1' } }, { id: 'r2', team: { name: 'r2' } }]) },
      v1TournamentGroupTeam: { findMany: jest.fn(async () => [{ groupId: 'g', registrationId: 'r1', registration: { team: { name: 'r1' } }, group: { stageKey: 'main' } }, { groupId: 'g', registrationId: 'r2', registration: { team: { name: 'r2' } }, group: { stageKey: 'main' } }]) },
      v1TournamentStageTieBreakSetting: { findMany: jest.fn(async () => []) },
      v1TournamentStanding: { findMany: jest.fn(async () => [
        { groupId: 'g', registrationId: 'r1', position: 1, wins: 1, draws: 0, losses: 0, fairPlayPoints: 0, recalculatedAt: new Date('2026-12-06T01:00:00Z') },
        { groupId: 'g', registrationId: 'r2', position: 2, wins: 0, draws: 0, losses: 1, fairPlayPoints: 0, recalculatedAt: new Date('2026-12-06T01:00:00Z') },
      ]) },
    };
    const admins = { getTournamentAdmin: jest.fn(async () => ({ id: 'admin' })), getTournamentMutationAdmin: jest.fn(async () => ({ id: 'admin' })), getMutationAdmin: jest.fn(), logAdminAction: jest.fn() };
    const service = new StagePlanService({ $transaction: jest.fn(async (fn: (c: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService, admins as unknown as AdminContextService, {} as BracketTemplateService, {} as GamesService, { emitToManyDeferred: jest.fn() } as never);

    const view = await service.get(user, 't');
    tx.v1TournamentGroup.findMany.mockClear();
    tx.v1TournamentSlot.findMany.mockClear();
    tx.v1TournamentRegistration.findMany.mockClear();

    const confirmed = await service.confirmRanks(user, 't', {
      expectedRevision: view.revision,
      poolKey: 'a',
      rankVersion: view.pools[0].rankVersion,
      registrationIds: ['r1', 'r2'],
      reason: '공식 순위 확정',
    });

    expect(confirmed.revision).toBe(5);
    expect(confirmed.pools[0].confirmedRankRegistrationIds).toEqual(['r1', 'r2']);
    expect(tx.v1TournamentGroup.findMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentSlot.findMany).toHaveBeenCalledTimes(1);
    expect(tx.v1TournamentRegistration.findMany).toHaveBeenCalledTimes(1);
  });
});
