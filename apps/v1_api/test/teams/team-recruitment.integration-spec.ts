/**
 * team-recruitment.integration-spec.ts — 팀원 모집(2026-12-07) 계약을 실제 DB·HTTP 로 본다.
 *
 * 유닛 스펙은 prisma 를 mock 해서 where 절·라우트 순서가 틀려도 통과한다. 여기서는
 * - 'teams/recruiting' 이 'teams/:teamId' 에 잡히지 않는지,
 * - 팀장·매니저만 켜고, 정원이 차면 그 즉시 목록에서 빠지는지,
 * - 워커 스캔이 끝난 모집을 닫고 팀장·매니저에게 알리는지
 * 를 행 단위로 확인한다.
 */
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import {
  TEAM_RECRUITMENT_SCAN_TYPE,
  TeamRecruitmentScanService,
} from '../../src/jobs/team-recruitment/team-recruitment-scan.service';
import { PrismaService } from '../../src/prisma/prisma.service';
import { kstDateString } from '../../src/teams/team-recruitment';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { createV1IntegrationApp } from '../integration/integration-app';

const PREFIX = 'team-recruitment-it';
const ownerId = `${PREFIX}-owner`;
const managerId = `${PREFIX}-manager`;
const memberId = `${PREFIX}-member`;
const otherOwnerId = `${PREFIX}-other-owner`;
const userIds = [ownerId, managerId, memberId, otherOwnerId];
const teamId = `${PREFIX}-team`;
const otherTeamId = `${PREFIX}-other-team`;
const cityId = `${PREFIX}-city`;
const districtId = `${PREFIX}-district`;
const otherCityId = `${PREFIX}-other-city`;
/** 오늘부터 n일 뒤의 KST 날짜. */
const kstInDays = (days: number) => kstDateString(new Date(Date.now() + days * 24 * 60 * 60 * 1000));
/** 시트가 보내는 값 — 오늘부터 14일(2026-12-19: 기간은 운영진이 고르고, 한 줄 소개는 필수). */
const body = (overrides: Record<string, unknown> = {}) => ({
  positions: ['ALA'],
  message: '같이 뛰어요',
  startDate: kstInDays(0),
  endDate: kstInDays(13),
  ...overrides,
});
const DAY = 24 * 60 * 60 * 1000;

// 목록 조회의 sportId 는 UUID 로 검사한다 — 이 스위트가 종목을 만들 때도 UUID 를 쓴다(빈 DB 의 CI 에서 400 이 났다).
let sportId = '7e5a0000-0000-4000-8000-00000000f00d';
let sportOwnedByThisSuite = false;

describe('팀원 모집 계약', () => {
  let app: INestApplication;
  let cleanupApp: (() => Promise<void>) | undefined;
  let prisma: PrismaService;

  const http = () => request(app.getHttpServer());
  const as = (userId: string) => ({
    get: (path: string) => http().get(`/api/v1${path}`).set('x-v1-user-id', userId),
    post: (path: string, body: object = {}) => http().post(`/api/v1${path}`).set('x-v1-user-id', userId).send(body),
    patch: (path: string, body: object = {}) => http().patch(`/api/v1${path}`).set('x-v1-user-id', userId).send(body),
  });
  const recruitingIds = async (query = '') => {
    const res = await http().get(`/api/v1/teams/recruiting${query}`).expect(200);
    return (res.body.data.items as Array<{ id: string }>).map((item) => item.id).filter((id) => id.startsWith(PREFIX));
  };

  beforeAll(async () => {
    ({ app, cleanup: cleanupApp } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await cleanupFixtures();
    await cleanupApp?.();
    await app?.close();
  });

  beforeEach(async () => {
    await cleanupFixtures();
    await seedFixtures();
  });

  async function cleanupFixtures() {
    const recruitments = await prisma.v1TeamRecruitment.findMany({ where: { teamId: { in: [teamId, otherTeamId] } }, select: { id: true } });
    await prisma.v1Notification.deleteMany({ where: { recipientUserId: { in: userIds } } });
    await prisma.v1StatusChangeLog.deleteMany({
      where: { OR: [{ actorUserId: { in: userIds } }, { targetId: { in: [teamId, otherTeamId, ...recruitments.map((row) => row.id)] } }] },
    });
    await prisma.v1OutboxEvent.deleteMany({ where: { type: TEAM_RECRUITMENT_SCAN_TYPE } });
    await prisma.v1TeamRecruitment.deleteMany({ where: { teamId: { in: [teamId, otherTeamId] } } });
    await prisma.v1TeamJoinApplication.deleteMany({ where: { teamId: { in: [teamId, otherTeamId] } } });
    await prisma.v1TeamMembership.deleteMany({ where: { teamId: { in: [teamId, otherTeamId] } } });
    await prisma.v1TeamProfile.deleteMany({ where: { teamId: { in: [teamId, otherTeamId] } } });
    await prisma.v1Team.deleteMany({ where: { id: { in: [teamId, otherTeamId] } } });
    await prisma.v1UserProfile.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.v1User.deleteMany({ where: { id: { in: userIds } } });
    await prisma.v1Region.deleteMany({ where: { id: districtId } });
    await prisma.v1Region.deleteMany({ where: { id: { in: [cityId, otherCityId] } } });
    if (sportOwnedByThisSuite) await prisma.v1Sport.deleteMany({ where: { id: sportId } });
  }

  async function seedFixtures() {
    // 풋살 프리셋 포지션(GOLEIRO·FIXO·ALA·PIVO)을 쓰려면 종목 코드가 'futsal' 이어야 한다. 다른 스위트가 만든 행이면 지우지 않는다.
    const existingSport = await prisma.v1Sport.findUnique({ where: { code: 'futsal' } });
    if (existingSport === null) {
      sportId = (await prisma.v1Sport.create({ data: { id: sportId, code: 'futsal', name: '풋살', isActive: true } })).id;
      sportOwnedByThisSuite = true;
    } else {
      sportId = existingSport.id;
      sportOwnedByThisSuite = false;
    }
    await prisma.v1Region.createMany({
      data: [
        { id: cityId, code: `${PREFIX}-city-code`, name: '모집시', level: 1 },
        { id: otherCityId, code: `${PREFIX}-other-city-code`, name: '다른시', level: 1 },
      ],
    });
    await prisma.v1Region.create({ data: { id: districtId, parentId: cityId, code: `${PREFIX}-district-code`, name: '모집구', level: 2 } });
    await prisma.v1User.createMany({
      // 휴대폰 인증 게이트가 쓰기 요청을 막는다 — 모든 사용자를 인증된 상태로 둔다.
      data: userIds.map((id) => ({
        id,
        email: `${id}@integration.test`,
        accountStatus: 'active' as const,
        onboardingStatus: 'completed' as const,
        phoneVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
      })),
    });
    await prisma.v1UserProfile.createMany({ data: userIds.map((id) => ({ userId: id, nickname: `${id}-nick` })) });
    // 약관 재동의 게이트도 쓰기 요청을 막는다 — 지금 필수인 가입 약관에 모두 동의한 상태로 둔다.
    const terms = app.get(ManagedTermsRuntimeService);
    const requiredDocumentIds = (await terms.currentSignupTerms()).items
      .filter((item) => item.requirement === 'required')
      .map((item) => item.documentId);
    await Promise.all(userIds.map((id) => terms.acceptSignupTerms(id, requiredDocumentIds)));
    await prisma.v1Team.createMany({
      data: [
        { id: teamId, name: '모집 테스트팀', sportId, regionId: districtId, ownerUserId: ownerId, status: 'active', memberCount: 3, managerCount: 1 },
        { id: otherTeamId, name: '다른 모집팀', sportId, regionId: otherCityId, ownerUserId: otherOwnerId, status: 'active', memberCount: 1 },
      ],
    });
    await prisma.v1TeamProfile.createMany({
      data: [
        { teamId, memberGoalCount: 10 },
        { teamId: otherTeamId, memberGoalCount: null },
      ],
    });
    await prisma.v1TeamMembership.createMany({
      data: [
        { teamId, userId: ownerId, role: 'owner', status: 'active' },
        { teamId, userId: managerId, role: 'manager', status: 'active' },
        { teamId, userId: memberId, role: 'member', status: 'active' },
        { teamId: otherTeamId, userId: otherOwnerId, role: 'owner', status: 'active' },
      ],
    });
  }

  it("'teams/recruiting' 은 팀 상세로 잡히지 않고, 로그인 없이도 열린다", async () => {
    const res = await http().get('/api/v1/teams/recruiting').expect(200);
    expect(res.body.data).toMatchObject({ items: expect.any(Array), pageInfo: { hasNext: expect.any(Boolean), totalCount: expect.any(Number) } });
  });

  it('멤버는 켜지 못하고, 매니저가 켜면 팀 목록·상세·모집 목록에 함께 보인다', async () => {
    await as(memberId).post(`/teams/${teamId}/recruitment`, body({ positions: ['PIVO'] })).expect(403);
    expect(await prisma.v1TeamRecruitment.count({ where: { teamId } })).toBe(0);

    const started = await as(managerId).post(`/teams/${teamId}/recruitment`, body({ positions: ['PIVO', 'ALA'], message: ' 주말 아침 풋살 ' })).expect(201);
    expect(started.body.data).toMatchObject({ status: 'open', positions: ['ALA', 'PIVO'], message: '주말 아침 풋살', lockedReason: null });

    const detail = await http().get(`/api/v1/teams/${teamId}`).expect(200);
    expect(detail.body.data.recruitment).toMatchObject({ positions: ['ALA', 'PIVO'], message: '주말 아침 풋살' });
    const list = await http().get(`/api/v1/teams?regionId=${cityId}`).expect(200);
    expect(list.body.data.items.find((item: { id: string }) => item.id === teamId)?.recruitment).toMatchObject({ positions: ['ALA', 'PIVO'] });

    const recruiting = await http().get(`/api/v1/teams/recruiting?regionId=${cityId}&preferPositions=PIVO`).expect(200);
    expect(recruiting.body.data.items).toEqual([expect.objectContaining({ id: teamId, recruitment: expect.objectContaining({ myPositionMatch: true }) })]);

    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: ['ALA'] })).expect(409);
    expect(await prisma.v1StatusChangeLog.count({ where: { targetType: 'team_recruitment', actorUserId: managerId } })).toBe(1);
  });

  it('모집 목록은 종목·지역·포지션·마감으로 거르고, 내 포지션 → 내 지역 순으로 줄 세운다', async () => {
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: ['FIXO'] })).expect(201);
    await as(otherOwnerId).post(`/teams/${otherTeamId}/recruitment`, body({ positions: ['PIVO'] })).expect(201);

    expect(await recruitingIds(`?sportId=${sportId}&preferPositions=PIVO`)).toEqual([otherTeamId, teamId]);
    // 내 지역을 알면 지역 밖 팀은 내 포지션을 구해도 추천이 아니다 — 내 지역 팀이 앞에 온다.
    expect(await recruitingIds(`?sportId=${sportId}&preferPositions=PIVO&preferRegionId=${cityId}`)).toEqual([teamId, otherTeamId]);
    expect(await recruitingIds(`?sportId=${sportId}&preferPositions=PIVO&preferRegionId=${otherCityId}`)).toEqual([otherTeamId, teamId]);
    expect(await recruitingIds(`?sportId=${sportId}&preferRegionId=${cityId}`)).toEqual([teamId, otherTeamId]);
    expect(await recruitingIds(`?regionId=${cityId}`)).toEqual([teamId]);
    expect(await recruitingIds(`?sportId=${sportId}&positions=PIVO`)).toEqual([otherTeamId]);

    await prisma.v1TeamRecruitment.update({ where: { teamId }, data: { endsAt: new Date(Date.now() + 5 * DAY) } });
    expect(await recruitingIds(`?sportId=${sportId}&deadline=within_7_days`)).toEqual([teamId]);
    expect(await recruitingIds(`?sportId=${sportId}&sort=ending_soon`)).toEqual([teamId, otherTeamId]);
  });

  it('시작일이 오늘 이후면 모집 예정으로 숨겨 두고, 그날이 되면 목록에 보인다', async () => {
    const scheduled = await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ startDate: kstInDays(2), endDate: kstInDays(10) })).expect(201);
    expect(scheduled.body.data).toMatchObject({ status: 'scheduled', startDate: kstInDays(2), endDate: kstInDays(10) });
    expect(await recruitingIds()).not.toContain(teamId);
    expect((await http().get(`/api/v1/teams/${teamId}`).expect(200)).body.data.recruitment).toBeNull();
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body()).expect(409);

    await prisma.v1TeamRecruitment.update({ where: { teamId }, data: { startedAt: new Date(Date.now() - 60_000) } });
    expect(await recruitingIds()).toContain(teamId);
  });

  it('지난 시작일·30일 넘는 기간·빈 한 줄 소개는 400 이다', async () => {
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ startDate: kstInDays(-1) })).expect(400);
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ endDate: kstInDays(30) })).expect(400);
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ message: ' ' })).expect(400);
    await as(ownerId).post(`/teams/${teamId}/recruitment`, { positions: ['ALA'], message: '같이 뛰어요' }).expect(400);
    expect(await prisma.v1TeamRecruitment.count({ where: { teamId } })).toBe(0);
  });

  it('같은 종목의 포지션 무관 팀은 추천이고, 팀이 정한 나이대에 내가 없으면 추천이 아니다', async () => {
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: [], ageGroups: ['20s', '30s'] })).expect(201);
    const match = async (query: string) =>
      (await http().get(`/api/v1/teams/recruiting?regionId=${cityId}${query}`).expect(200)).body.data.items[0]?.recruitment?.myPositionMatch;
    expect(await match(`&preferSportIds=${sportId}`)).toBe(true);
    expect(await match(`&preferSportIds=${sportId}&preferAgeGroup=30s`)).toBe(true);
    expect(await match(`&preferSportIds=${sportId}&preferAgeGroup=40s`)).toBe(false);
    expect(await match(`&preferSportIds=other-sport`)).toBe(false);
    // 내 활동 지역(시/도)을 보내면 그 시/도(하위 구/군 포함) 팀만 추천이다.
    expect(await match(`&preferSportIds=${sportId}&preferRegionId=${cityId}`)).toBe(true);
    expect(await match(`&preferSportIds=${sportId}&preferRegionId=${otherCityId}`)).toBe(false);
    expect((await as(ownerId).get(`/teams/${teamId}/recruitment`).expect(200)).body.data.ageGroups).toEqual(['20s', '30s']);
  });

  it('정원이 차면 그 즉시 목록에서 빠지고 다시 켤 수 없다 — 스캔이 닫고 팀장·매니저에게 알린다', async () => {
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: [] })).expect(201);
    await prisma.v1TeamProfile.update({ where: { teamId }, data: { memberGoalCount: 3 } });

    expect(await recruitingIds()).not.toContain(teamId);
    expect((await http().get(`/api/v1/teams/${teamId}`).expect(200)).body.data.recruitment).toBeNull();
    const view = await as(ownerId).get(`/teams/${teamId}/recruitment`).expect(200);
    expect(view.body.data).toMatchObject({ status: 'closed', lockedReason: 'TEAM_FULL', closedReason: 'team_full' });
    await as(ownerId).patch(`/teams/${teamId}/recruitment`, body()).expect(409);

    await runScan();

    expect(await prisma.v1TeamRecruitment.findUniqueOrThrow({ where: { teamId } })).toMatchObject({ closedReason: 'team_full', closedAt: expect.any(Date) });
    const notified = await prisma.v1Notification.findMany({ where: { recipientUserId: { in: userIds } }, orderBy: { recipientUserId: 'asc' } });
    expect(notified.map((row) => [row.recipientUserId, row.title, row.body])).toEqual([
      [managerId, '팀원 모집이 끝났어요', '"모집 테스트팀" · 정원이 다 차서 모집을 끝냈어요.'],
      [ownerId, '팀원 모집이 끝났어요', '"모집 테스트팀" · 정원이 다 차서 모집을 끝냈어요.'],
    ]);
  });

  it('끝나기 3일 전에 한 번 안내하고, 마감일을 바꾸면 다시 안내할 수 있다', async () => {
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: ['GOLEIRO'] })).expect(201);
    await prisma.v1TeamRecruitment.update({ where: { teamId }, data: { startedAt: new Date(Date.now() - 10 * DAY), endsAt: new Date(Date.now() + 2 * DAY) } });

    await runScan();
    await runScan();

    expect(await prisma.v1Notification.count({ where: { recipientUserId: ownerId, title: '팀원 모집이 3일 뒤 끝나요' } })).toBe(1);
    expect((await prisma.v1TeamRecruitment.findUniqueOrThrow({ where: { teamId } })).reminderSentAt).not.toBeNull();

    const current = (await as(managerId).get(`/teams/${teamId}/recruitment`).expect(200)).body.data;
    const changed = await as(managerId)
      .patch(`/teams/${teamId}/recruitment`, body({ positions: ['GOLEIRO'], startDate: current.startDate, endDate: kstInDays(15) }))
      .expect(200);
    expect(changed.body.data).toMatchObject({ status: 'open', startDate: current.startDate, endDate: kstInDays(15) });
    expect((await prisma.v1TeamRecruitment.findUniqueOrThrow({ where: { teamId } })).reminderSentAt).toBeNull();
    // 시작한 모집의 시작일은 못 바꾼다.
    await as(managerId).patch(`/teams/${teamId}/recruitment`, body({ startDate: kstInDays(1), endDate: kstInDays(15) })).expect(400);
    // 30일은 오늘부터 센다 — 10일 전에 시작했어도 오늘부터 30일째(시작일부터 40일)까지 늘릴 수 있고, 그 다음 날은 400.
    await as(managerId)
      .patch(`/teams/${teamId}/recruitment`, body({ positions: ['GOLEIRO'], startDate: current.startDate, endDate: kstInDays(29) }))
      .expect(200);
    await as(managerId)
      .patch(`/teams/${teamId}/recruitment`, body({ positions: ['GOLEIRO'], startDate: current.startDate, endDate: kstInDays(30) }))
      .expect(400);
  });

  it('기간이 끝난 모집은 스캔이 닫고, 다시 시작하면 새로 고른 기간이다', async () => {
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: ['ALA'] })).expect(201);
    const firstStartedAt = new Date(Date.now() - 31 * DAY);
    await prisma.v1TeamRecruitment.update({ where: { teamId }, data: { startedAt: firstStartedAt, endsAt: new Date(Date.now() - 60_000) } });

    await runScan();

    expect(await prisma.v1TeamRecruitment.findUniqueOrThrow({ where: { teamId } })).toMatchObject({ closedReason: 'expired' });
    expect(await prisma.v1Notification.count({ where: { recipientUserId: ownerId, title: '팀원 모집이 끝났어요' } })).toBe(1);

    expect((await as(ownerId).get(`/teams/${teamId}/recruitment`).expect(200)).body.data).toMatchObject({ status: 'closed', startDate: null, endDate: null });
    const restarted = await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: ['ALA'] })).expect(201);
    expect(restarted.body.data).toMatchObject({ status: 'open', startDate: kstInDays(0), endDate: kstInDays(13) });
  });

  it('팀장·매니저가 끄면 바로 목록에서 빠진다', async () => {
    await as(ownerId).post(`/teams/${teamId}/recruitment`, body({ positions: ['ALA'] })).expect(201);
    await as(managerId).patch(`/teams/${teamId}/recruitment`, body({ positions: ['FIXO'], message: '고정 수비 구해요' })).expect(200);
    expect((await as(ownerId).get(`/teams/${teamId}/recruitment`).expect(200)).body.data).toMatchObject({ positions: ['FIXO'], message: '고정 수비 구해요' });

    await as(memberId).post(`/teams/${teamId}/recruitment/close`).expect(403);
    const closed = await as(managerId).post(`/teams/${teamId}/recruitment/close`).expect(201);
    expect(closed.body.data).toMatchObject({ status: 'closed', closedReason: 'manual' });
    expect(await recruitingIds()).not.toContain(teamId);
  });

  async function runScan() {
    const scan = new TeamRecruitmentScanService(prisma);
    await prisma.$transaction((tx) => scan.scanHandler({ afterCommit: [] } as never, tx));
  }
});
