import { PrismaService } from '../../src/prisma/prisma.service';
import { AdminContextService } from '../../src/common/admin-context.service';
import { OperationAuditWriterService } from '../../src/common/audit/operation-audit-writer.service';
import { GamesService } from '../../src/games/games.service';
import { GameTakeoverService } from '../../src/games/game-takeover.service';
import { TournamentStaffAccessService } from '../../src/tournaments/staff/tournament-staff-access.service';
import { TournamentBracketService } from '../../src/tournaments/tournament-bracket.service';
import { BracketTemplateService } from '../../src/tournaments/templates/bracket-template.service';
import { MultiFinalsService } from '../../src/tournaments/multi-finals/multi-finals.service';
import { TournamentOperationsFieldsService } from '../../src/tournament-operations/fields/tournament-operations-fields.service';
import { competitionConfigFixture as ids, seedCompetitionConfigFixture } from '../fixtures/competition-config.fixture';
import { seedBracketTournament } from '../helpers/bracket-canvas-fixture';

import { noopNotifications } from '../helpers/noop-notifications';

jest.setTimeout(120_000);
const prisma = new PrismaService();
const user = { id: ids.adminUserId, email: 'schedule-conflict@example.test', accountStatus: 'active' as const, onboardingStatus: 'completed' as const };
const admins = new AdminContextService(prisma);
const access = new TournamentStaffAccessService(prisma);
const auditWriter = new OperationAuditWriterService();
const games = new GamesService(prisma, auditWriter, new GameTakeoverService(), access);
const bracket = new TournamentBracketService(prisma, admins, games, noopNotifications);
const multiFinals = new MultiFinalsService(prisma, admins, games, new BracketTemplateService(prisma, admins, games), noopNotifications);
const fields = new TournamentOperationsFieldsService(prisma, access, auditWriter, noopNotifications);
const T0 = '2026-12-20T01:00:00.000Z';

async function tournamentWith(label: string, groups: number[]) {
  const seeded = await seedBracketTournament(prisma, { label, format: 'league', teamCount: groups.reduce((a, b) => a + b, 0) });
  await prisma.v1Tournament.update({ where: { id: seeded.tournamentId }, data: { format: 'league_knockouts', teamCount: seeded.registrationIds.length } });
  let cursor = 0;
  await multiFinals.setup(user, seeded.tournamentId, {
    expectedRevision: 0,
    groups: groups.map((capacity, i) => ({ name: `${i + 1}조`, capacity, legs: 1 as const, registrationIds: seeded.registrationIds.slice(cursor, (cursor += capacity)) })),
    finals: [{ name: '챔피언', thirdPlace: false, rules: [{ groupId: '0', rank: 1 }, { groupId: '1' in groups ? '1' : '0', rank: groups.length > 1 ? 1 : 2 }], registrationIds: null }],
  });
  const groupFixtures = await prisma.v1TournamentMatchDetails.findMany({
    where: { tournamentId: seeded.tournamentId, group: { phase: 'group' } }, orderBy: { fixtureNumber: 'asc' },
    select: { teamMatchId: true, homeRegistrationId: true, awayRegistrationId: true },
  });
  return { ...seeded, fixtures: groupFixtures };
}

describe('경기 시간·구장 겹침 막기 (PostgreSQL)', () => {
  beforeAll(async () => { await prisma.$connect(); await seedCompetitionConfigFixture(prisma, user); });
  afterAll(async () => { await prisma.$disconnect(); });

  it('같은 팀이 시간이 겹치는 두 경기를 하게 잡으면 막고, 앞 경기가 끝난 뒤로 잡으면 허용한다', async () => {
    const { fixtures } = await tournamentWith('conflict-team', [3]);
    expect(fixtures).toHaveLength(3);
    const [first, second] = fixtures; // 3팀 한 조라 어느 두 경기든 팀 하나를 나눠 쓴다
    await bracket.updateFixture(user, first.teamMatchId, { scheduledAt: T0 });
    await expect(bracket.updateFixture(user, second.teamMatchId, { scheduledAt: T0 }))
      .rejects.toMatchObject({ response: { code: 'FIXTURE_SCHEDULE_TEAM_CONFLICT' } });
    const firstRow = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: first.teamMatchId } });
    expect(firstRow.endAt).not.toBeNull();
    await expect(bracket.updateFixture(user, second.teamMatchId, { scheduledAt: new Date(firstRow.endAt!.getTime() - 60_000).toISOString() }))
      .rejects.toMatchObject({ response: { code: 'FIXTURE_SCHEDULE_TEAM_CONFLICT' } });
    await bracket.updateFixture(user, second.teamMatchId, { scheduledAt: firstRow.endAt!.toISOString() }); // 끝나는 순간 시작은 겹침이 아니다
    expect((await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: second.teamMatchId } })).startAt?.toISOString()).toBe(firstRow.endAt!.toISOString());
  });

  it('운영자가 만든 구장은 같은 시간대에 한 경기만 허용하고(시간 수정·구장 배정 두 길 모두), 경기 장소로 자동 등록된 경기장은 막지 않는다', async () => {
    const { tournamentId, fixtures } = await tournamentWith('conflict-field', [2, 2]);
    const [one, two] = fixtures; // 서로 다른 조라 팀이 겹치지 않는다
    const courtA = await prisma.v1TournamentField.create({ data: { tournamentId, scopeKey: 'court-a', name: 'A구장' } });
    const courtB = await prisma.v1TournamentField.create({ data: { tournamentId, scopeKey: 'court-b', name: 'B구장' } });
    await bracket.updateFixture(user, one.teamMatchId, { scheduledAt: T0, fieldId: courtA.id });
    // 시간 수정 길
    await expect(bracket.updateFixture(user, two.teamMatchId, { scheduledAt: T0, fieldId: courtA.id }))
      .rejects.toMatchObject({ response: { code: 'FIXTURE_SCHEDULE_FIELD_CONFLICT' } });
    await bracket.updateFixture(user, two.teamMatchId, { scheduledAt: T0, fieldId: courtB.id });
    // 구장 배정 길
    await expect(fields.assignFixtureField(user.id, tournamentId, two.teamMatchId, { fieldId: courtA.id }, { requestId: 'conflict-assign-a' }))
      .rejects.toMatchObject({ response: { code: 'FIXTURE_SCHEDULE_FIELD_CONFLICT' } });
    expect((await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: two.teamMatchId } })).fieldId).toBe(courtB.id);
    // 다른 시간대면 같은 구장을 쓸 수 있다
    await bracket.updateFixture(user, two.teamMatchId, { scheduledAt: '2026-12-20T05:00:00.000Z', fieldId: courtA.id });

    // 경기 장소만 적은 대회(구장을 따로 안 만든 경우): 한 시설에서 같은 시간에 여러 경기를 열 수 있다.
    const facility = await tournamentWith('conflict-facility', [2, 2]);
    for (const fixture of facility.fixtures) await bracket.updateFixture(user, fixture.teamMatchId, { scheduledAt: T0, venue: '한 시설 체육관' });
    const rows = await prisma.v1TeamMatch.findMany({ where: { id: { in: facility.fixtures.map((f) => f.teamMatchId) } } });
    expect(rows.every((row) => row.startAt?.toISOString() === T0 && row.fieldId === rows[0].fieldId)).toBe(true);
  });

  it('이미 겹쳐 저장된 일정은 시간·구장을 건드리지 않는 수정을 막지 않는다', async () => {
    const { tournamentId, fixtures } = await tournamentWith('conflict-legacy', [2, 2]);
    const [one, two] = fixtures;
    const court = await prisma.v1TournamentField.create({ data: { tournamentId, scopeKey: 'court-legacy', name: '구장' } });
    for (const fixture of [one, two]) await prisma.v1TeamMatch.update({ where: { id: fixture.teamMatchId }, data: { startAt: new Date(T0), endAt: new Date('2026-12-20T01:30:00.000Z'), fieldId: court.id } });
    await bracket.updateFixture(user, two.teamMatchId, { displayTitle: '제목만 바꿈' }); // 시간·구장 그대로 → 통과
    expect((await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: two.teamMatchId } })).fieldId).toBe(court.id);
  });
  it('같은 구장·같은 시간을 동시에 잡으려는 두 요청 중 하나만 성공한다', async () => {
    const { tournamentId, fixtures } = await tournamentWith('conflict-race', [2, 2]);
    const [one, two] = fixtures;
    const court = await prisma.v1TournamentField.create({ data: { tournamentId, scopeKey: 'court-race', name: '경합 구장' } });
    const results = await Promise.allSettled([
      bracket.updateFixture(user, one.teamMatchId, { scheduledAt: T0, fieldId: court.id }),
      bracket.updateFixture(user, two.teamMatchId, { scheduledAt: T0, fieldId: court.id }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ response: { code: 'FIXTURE_SCHEDULE_FIELD_CONFLICT' } });
    expect(await prisma.v1TeamMatch.count({ where: { tournamentId, fieldId: court.id } })).toBe(1);
  });
});
