import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { formatKstMonthDayTime } from '../../src/common/kst-datetime';
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { createV1IntegrationApp } from '../integration/integration-app';

const suiteId = randomUUID().slice(0, 8);
const id = (key: string) => `g7-fixture-notice-${key}-${suiteId}`;
const adminUserId = id('admin');

/** 알림은 응답 뒤에 fire-and-forget 으로 만들어져서, 기대 상태가 될 때까지 짧게 기다린다. */
async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean, timeoutMs = 8_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() > deadline) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

describe('리그 경기 일정 알림 — 만들 때 "정해졌어요", 고칠 때 "바뀌었어요", 같은 값 저장은 조용', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let prisma: PrismaService;
  let leagueId: string;
  let teamMatchId: string;
  let opponentName: string;
  let placeName: string | null;

  const notificationsOf = (userId: string) =>
    prisma.v1Notification.findMany({ where: { recipientUserId: userId, targetId: teamMatchId }, orderBy: { createdAt: 'asc' } });
  const dayAt = (daysFromNow: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + daysFromNow * 86_400_000));

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);
    const userKeys = ['captain-m', 'manager-m', 'player-m1', 'player-m2-removed', 'bench-m', 'captain-h', 'player-h1-muted', 'player-h2', 'captain-x'];
    await prisma.v1User.createMany({
      data: [
        { id: adminUserId, email: `${adminUserId}@integration.test`, onboardingStatus: 'completed', phoneVerifiedAt: new Date('2026-08-01T00:00:00.000Z'), accountStatus: 'active' },
        ...userKeys.map((key) => ({ id: id(key), email: `${id(key)}@integration.test`, onboardingStatus: 'completed' as const, accountStatus: 'active' as const })),
      ],
    });
    await prisma.v1UserProfile.createMany({
      data: userKeys.map((key) => ({ userId: id(key), nickname: `g7-${key}-${suiteId}` })),
    });
    const termsService = app.get(ManagedTermsRuntimeService);
    const signupTerms = await termsService.currentSignupTerms();
    await termsService.acceptSignupTerms(
      adminUserId,
      signupTerms.items.filter((item) => item.requirement === 'required').map((item) => item.documentId),
    );
    await prisma.v1AdminUser.create({ data: { userId: adminUserId, adminRole: 'owner' } });

    const sport = await prisma.v1Sport.upsert({ where: { code: 'futsal' }, update: {}, create: { code: 'futsal', name: '풋살' } });
    const region = await prisma.v1Region.create({ data: { code: `g7-region-${suiteId}`, name: 'G7 지역', level: 2 } });
    const teamM = await prisma.v1Team.create({ data: { ownerUserId: id('captain-m'), sportId: sport.id, regionId: region.id, name: `마포 FC ${suiteId}` } });
    const teamH = await prisma.v1Team.create({ data: { ownerUserId: id('captain-h'), sportId: sport.id, regionId: region.id, name: `합정 유나이티드 ${suiteId}` } });
    // 같은 리그에 있지만 이 경기와 무관한 팀 — 어떤 알림도 받으면 안 된다.
    const teamX = await prisma.v1Team.create({ data: { ownerUserId: id('captain-x'), sportId: sport.id, regionId: region.id, name: `성수 FC ${suiteId}` } });
    opponentName = teamH.name;
    await prisma.v1TeamMembership.createMany({
      data: [
        { teamId: teamM.id, userId: id('captain-m'), role: 'owner' },
        { teamId: teamM.id, userId: id('manager-m'), role: 'manager' },
        { teamId: teamM.id, userId: id('player-m1') },
        { teamId: teamM.id, userId: id('player-m2-removed') },
        { teamId: teamM.id, userId: id('bench-m') },
        { teamId: teamH.id, userId: id('captain-h'), role: 'owner' },
        { teamId: teamH.id, userId: id('player-h1-muted') },
        { teamId: teamH.id, userId: id('player-h2') },
        { teamId: teamX.id, userId: id('captain-x'), role: 'owner' },
      ],
    });
    await prisma.v1NotificationPreference.create({ data: { userId: id('player-h1-muted'), teamMatchEnabled: false } });

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/admin/league-matches')
      .set('x-v1-user-id', adminUserId)
      .send({
        title: '마포 주말 리그',
        sportId: sport.id,
        regionId: region.id,
        startsOn: new Date().toISOString(),
        endsOn: new Date(Date.now() + 7 * 7 * 86_400_000).toISOString(),
        teamIds: [teamM.id, teamH.id, teamX.id],
      });
    expect(createRes.status).toBe(201);
    leagueId = createRes.body.data.leagueId as string;

    const registrations = await prisma.v1TournamentRegistration.findMany({ where: { tournamentId: leagueId } });
    const registrationOf = (teamId: string) => registrations.find((row) => row.teamId === teamId)!.id;
    await prisma.v1TournamentPlayer.createMany({
      data: [
        // 팀장도 시즌 참가 명단 선수 — 그래도 한 건만 받아야 한다.
        { registrationId: registrationOf(teamM.id), userId: id('captain-m'), realName: '마포 팀장' },
        { registrationId: registrationOf(teamM.id), userId: id('player-m1'), realName: '마포 선수' },
        { registrationId: registrationOf(teamM.id), userId: id('player-m2-removed'), realName: '빠진 선수', removedAt: new Date() },
        { registrationId: registrationOf(teamH.id), userId: id('player-h1-muted'), realName: '알림 끈 선수' },
        { registrationId: registrationOf(teamH.id), userId: id('player-h2'), realName: '합정 선수' },
      ],
    });

    // 마포 vs 합정 한 경기만 만든다 — 성수는 이 경기에 걸리지 않는다.
    const manualRes = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures/manual/batch`)
      .set('x-v1-user-id', adminUserId)
      .send({ fixtures: [{ homeTeamId: teamM.id, awayTeamId: teamH.id, startsAt: `${dayAt(7)}T01:10:00+09:00`, placeName: '상암구장' }] });
    expect(manualRes.status).toBe(201);
    teamMatchId = manualRes.body.data.teamMatchIds[0] as string;
  });

  afterAll(async () => cleanup?.());

  it('만들면 두 팀의 팀장·매니저·참가 명단 선수가 한 건씩 "정해졌어요"를 받고, 빠진 선수·명단 밖 팀원·알림 끈 선수·무관한 팀은 받지 않는다', async () => {
    const fixture = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: teamMatchId } });
    placeName = fixture.placeName;
    const expectedRecipients = [id('captain-m'), id('manager-m'), id('player-m1'), id('captain-h'), id('player-h2')];
    await waitFor(
      () => prisma.v1Notification.count({ where: { targetId: teamMatchId, recipientUserId: { in: expectedRecipients } } }),
      (count) => count >= expectedRecipients.length,
    );
    await settle(); // 못 받아야 하는 사람은 잠시 더 기다린 뒤에 확인한다 — 늦게 도착하는 알림을 놓치지 않으려는 것이다.

    const startLabel = formatKstMonthDayTime(fixture.startAt!);
    const captainM = await notificationsOf(id('captain-m'));
    expect(captainM).toHaveLength(1);
    expect(captainM[0]).toMatchObject({
      title: '마포 주말 리그 경기 일정이 정해졌어요',
      body: `${startLabel} · vs ${opponentName} · ${placeName}`,
      deepLink: `/team-matches/${teamMatchId}`,
    });
    const captainH = await notificationsOf(id('captain-h'));
    expect(captainH).toHaveLength(1);
    expect(captainH[0].body).toContain('vs 마포 FC');
    for (const key of ['manager-m', 'player-m1', 'player-h2']) expect(await notificationsOf(id(key))).toHaveLength(1);

    expect(await notificationsOf(id('player-m2-removed'))).toHaveLength(0); // 명단에서 빠진 선수
    expect(await notificationsOf(id('bench-m'))).toHaveLength(0); // 참가 명단에 없는 팀원
    expect(await notificationsOf(id('player-h1-muted'))).toHaveLength(0); // 팀 경기 알림을 끈 선수
    expect(await prisma.v1Notification.count({ where: { recipientUserId: id('captain-x') } })).toBe(0); // 무관한 팀
  });

  it('같은 값으로 저장하면 아무도 다시 받지 않고, 시각을 옮기면 같은 사람들이 "바뀌었어요"를 한 번씩 받는다', async () => {
    const before = await prisma.v1Notification.count({ where: { targetId: teamMatchId } });
    const fixture = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: teamMatchId } });

    const sameRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/league-matches/${leagueId}/fixtures/${teamMatchId}`)
      .set('x-v1-user-id', adminUserId)
      .send({ startsAt: fixture.startAt!.toISOString() });
    expect(sameRes.status).toBe(200);
    await settle();
    expect(await prisma.v1Notification.count({ where: { targetId: teamMatchId } })).toBe(before);

    const movedRes = await request(app.getHttpServer())
      .patch(`/api/v1/admin/league-matches/${leagueId}/fixtures/${teamMatchId}`)
      .set('x-v1-user-id', adminUserId)
      .send({ startsAt: `${dayAt(8)}T03:30:00+09:00` });
    expect(movedRes.status).toBe(200);
    const moved = await prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: teamMatchId } });
    await waitFor(() => notificationsOf(id('captain-m')), (rows) => rows.length >= 2);
    await settle();

    const captainM = await notificationsOf(id('captain-m'));
    expect(captainM).toHaveLength(2);
    expect(captainM[1]).toMatchObject({
      title: '마포 주말 리그 경기 일정이 바뀌었어요',
      body: `${formatKstMonthDayTime(moved.startAt!)} · vs ${opponentName} · ${placeName}`,
    });
    expect(await notificationsOf(id('player-h2'))).toHaveLength(2);
    expect(await notificationsOf(id('player-h1-muted'))).toHaveLength(0);
    expect(await prisma.v1Notification.count({ where: { recipientUserId: id('captain-x') } })).toBe(0);
  });
});
