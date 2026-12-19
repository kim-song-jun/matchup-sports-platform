import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { PrismaService } from '../../src/prisma/prisma.service';
import { ManagedTermsRuntimeService } from '../../src/terms/managed-terms-runtime.service';
import { createV1IntegrationApp } from '../integration/integration-app';
import { upcomingWeekend } from './helpers/upcoming-weekend';

// 리그 대진 timing(경기 시간·휴식·팀당 하루 경기 수) — "한 구장 순차 진행" 모델.
// 운영자 요구(2026-08-25): 22시 리그에 한 경기장을 쓰면 4팀이 15분 경기·5분 휴식으로
// 22:00~00:00 사이 하루 6경기(팀당 3경기)를 치른다. 기존 생성기는 같은 주차의 모든
// 경기를 동일 시각으로 저장했으므로, timing 지정 시 경기별 순차 시각·endAt·제목 순번이
// 실제로 저장되는지가 이 스펙의 검증 대상이다.
const suiteId = randomUUID().slice(0, 8);
const ownerUserId = `lft-owner-${suiteId}`;

describe('리그 대진 timing(경기 시간·휴식·팀당 하루 경기 수)', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let prisma: PrismaService;
  let sportId: string;
  let regionId: string;
  let teamIds: string[];

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    prisma = app.get(PrismaService);

    await prisma.v1User.create({
      data: {
        id: ownerUserId,
        email: `${ownerUserId}@integration.test`,
        onboardingStatus: 'completed',
        phoneVerifiedAt: new Date('2026-08-01T00:00:00.000Z'),
        accountStatus: 'active',
      },
    });
    const termsService = app.get(ManagedTermsRuntimeService);
    const signupTerms = await termsService.currentSignupTerms();
    const requiredDocumentIds = signupTerms.items
      .filter((item) => item.requirement === 'required')
      .map((item) => item.documentId);
    await termsService.acceptSignupTerms(ownerUserId, requiredDocumentIds);
    await prisma.v1AdminUser.create({ data: { userId: ownerUserId, adminRole: 'owner' } });

    const sport = await prisma.v1Sport.upsert({
      where: { code: 'futsal' },
      update: {},
      create: { code: 'futsal', name: '풋살' },
    });
    sportId = sport.id;
    const region = await prisma.v1Region.create({
      data: { code: `lft-region-${suiteId}`, name: 'LFT 타이밍 테스트 지역', level: 2 },
    });
    regionId = region.id;

    // 카톡 시나리오 그대로 4팀 리그.
    const teams = await Promise.all(
      ['a', 'b', 'c', 'd'].map((suffix) =>
        prisma.v1Team.create({ data: { ownerUserId, sportId, regionId, name: `lft-team-${suffix}-${suiteId}` } }),
      ),
    );
    teamIds = teams.map((team) => team.id);
  });

  afterAll(async () => cleanup?.());

  async function createLeague(title: string): Promise<string> {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/admin/league-matches')
      .set('x-v1-user-id', ownerUserId)
      .send({
        title,
        sportId,
        regionId,
        // 2026-08-31T00:00:00Z = KST 8/31(월) 09:00 → 수요일(3) 템플릿이면 첫 매치데이는 9/2(수).
        startsOn: '2026-08-31T00:00:00.000Z',
        endsOn: '2026-12-01T00:00:00.000Z',
        teamIds,
      });
    expect(createRes.status).toBe(201);
    return createRes.body.data.leagueId as string;
  }

  it('엑셀 일괄 추가를 다시 보내도 같은 리그 경기를 중복 생성하지 않는다', async () => {
    const id = await createLeague('엑셀 일정 추가');
    const payload = { expectedFixtureCount: 0, fixtures: [{ homeTeamId: teamIds[0], awayTeamId: teamIds[1], title: '개막전' }] };
    const post = () => request(app.getHttpServer()).post('/api/v1/admin/league-matches/' + id + '/fixtures/manual/batch').set('x-v1-user-id', ownerUserId).send(payload);
    expect((await post()).status).toBe(201);
    expect((await post()).body.code).toBe('LEAGUE_FIXTURES_STALE');
    expect(await prisma.v1TeamMatch.count({ where: { leagueId: id, deletedAt: null } })).toBe(1);
  });

  // 4팀 단일 = 3라운드 6경기. 하루 6경기면 한 날에 다 치른다.
  const kakaoTiming = { gameDurationMinutes: 15, breakMinutes: 5, gamesPerDay: 6 };
  // Task 164 BE-2: 요일이 아니라 **날짜 목록**이다. 과거 날짜는 422 이므로 오늘 기준 미래로
  // 만든다 — 고정 날짜를 박으면 그 날이 지나는 순간 시간 때문에 깨진다.
  const futureDates = [7, 14, 21].map((days) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + days * 86_400_000)),
  );
  const wednesday22 = { dates: futureDates, time: '22:00' };
  const expectedStartAts = [
    // 첫 매치데이 22:00 KST(=13:00 UTC)부터 20분 간격 6경기. **간격 구조가 본론**이고
    // 기준일은 운영자가 고른 첫 날짜다 — 고정 날짜를 박으면 그 날이 지날 때 깨진다.
    `${futureDates[0]}T13:00:00.000Z`, // 22:00 KST
    `${futureDates[0]}T13:20:00.000Z`,
    `${futureDates[0]}T13:40:00.000Z`,
    `${futureDates[0]}T14:00:00.000Z`,
    `${futureDates[0]}T14:20:00.000Z`,
    `${futureDates[0]}T14:40:00.000Z`, // 23:40 KST
  ];

  it('감사 로그에 요청 원문이 아니라 **실제로 쓰인 날짜**를 남긴다', async () => {
    // 이 케이스는 날짜를 3개 주지만 하루 6경기라 매치데이는 1개다 —
    // 2개는 안 쓰인다. 요청 원문을 남기면 로그만 보고는 어느 날에 경기를 만들었는지
    // 알 수 없다(이 파일은 placeName·timing 에서 이미 "실제 결과를 남긴다"를 지키고 있다).
    const leagueId = await createLeague('감사 로그 리그');
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures`)
      .set('x-v1-user-id', ownerUserId)
      .send({ weeksCount: 3, schedule: wednesday22, placeName: '베이컨 풋살장', timing: kakaoTiming });
    expect(res.status).toBe(201);

    const log = await prisma.v1AdminActionLog.findFirst({
      where: { action: 'league_match.generate_fixtures', targetId: leagueId },
    });
    expect(log).not.toBeNull();
    const after = log!.afterJson as { schedule: { dates: string[]; time: string } | null };
    // 3개를 보냈지만 쓰인 것은 첫 날 하나뿐이다.
    expect(after.schedule).toEqual({ dates: [futureDates[0]], time: '22:00' });
  });

  it('timing을 지정하면 하루 6경기가 20분 간격으로 저장되고 endAt·제목 순번까지 채워진다', async () => {
    const leagueId = await createLeague('타이밍 리그');
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures`)
      .set('x-v1-user-id', ownerUserId)
      .send({ weeksCount: 3, schedule: wednesday22, placeName: '베이컨 풋살장', timing: kakaoTiming });
    expect(res.status).toBe(201);
    expect(res.body.data.teamMatchIds).toHaveLength(6);

    const fixtures = await prisma.v1TeamMatch.findMany({
      where: { id: { in: res.body.data.teamMatchIds } },
      orderBy: { startAt: 'asc' },
    });
    expect(fixtures.map((f) => {
      if (f.startAt === null) throw new Error('fixture timing test requires persisted startAt');
      return f.startAt.toISOString();
    })).toEqual(expectedStartAts);
    expect(fixtures[0].endAt?.toISOString()).toBe(`${futureDates[0]}T13:15:00.000Z`);
    expect(fixtures[5].endAt?.toISOString()).toBe(`${futureDates[0]}T14:55:00.000Z`); // 마지막 경기 23:55 KST 종료
    expect(fixtures.map((f) => f.title)).toEqual(
      [1, 2, 3, 4, 5, 6].map((order) => `타이밍 리그 1주차 ${order}경기`),
    );
    expect(fixtures.every((f) => f.placeName === '베이컨 풋살장')).toBe(true);
  });

  it('이틀이 같은 달력 주면 제목 순번이 날짜를 넘어 이어져 6경기 제목이 모두 다르다', async () => {
    const leagueId = await createLeague('이틀 리그');
    const [saturday, sunday] = upcomingWeekend();
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures`)
      .set('x-v1-user-id', ownerUserId)
      .send({ weeksCount: 3, schedule: { dates: [saturday, sunday], time: '10:00' }, timing: { gameDurationMinutes: 15, breakMinutes: 5, gamesPerDay: 3 } });
    expect(res.status).toBe(201);

    const fixtures = await prisma.v1TeamMatch.findMany({ where: { leagueId }, orderBy: { startAt: 'asc' } });
    expect(fixtures.map((f) => f.title)).toEqual(
      [1, 2, 3, 4, 5, 6].map((order) => `이틀 리그 1주차 ${order}경기`),
    );
  });

  it('preview도 같은 timing 계산으로 endAt·매치데이 정보를 내려준다(DB 무변경)', async () => {
    const leagueId = await createLeague('타이밍 미리보기 리그');
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures/preview`)
      .set('x-v1-user-id', ownerUserId)
      .send({ weeksCount: 3, schedule: wednesday22, timing: kakaoTiming });
    expect(res.status).toBe(201);
    expect(res.body.data.fixtureCount).toBe(6);
    expect(res.body.data.matchdayCount).toBe(1);
    expect(res.body.data.fixtures.map((f: { startAt: string }) => f.startAt)).toEqual(expectedStartAts);
    const first = res.body.data.fixtures[0];
    expect(first.endAt).toBe(`${futureDates[0]}T13:15:00.000Z`);
    expect(first.matchday).toBe(1);
    expect(first.orderInDay).toBe(1);
    expect(res.body.data.fixtures.map((f: { week: number }) => f.week)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(await prisma.v1TeamMatch.count({ where: { leagueId } })).toBe(0);
  });

  /** 픽스처가 쓰는 경기 설정의 정규 시간(연장 제외 피리어드 합계, 분). */
  async function regulationOf(configVersionId: string | null): Promise<number> {
    const config = await prisma.v1CompetitionConfigVersion.findUniqueOrThrow({ where: { id: configVersionId! } });
    const periods = config.periods as Array<{ durationMinutes: number; extraTime: boolean }>;
    const total = periods.filter((period) => !period.extraTime).reduce((sum, period) => sum + period.durationMinutes, 0);
    expect(total).toBeGreaterThan(0);
    return total;
  }

  it('timing 없이 생성하면 같은 주차 동시 시작·주차 순번 제목이고, 종료는 시작 + 전·후반 합계다', async () => {
    const leagueId = await createLeague('레거시 리그');
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures`)
      .set('x-v1-user-id', ownerUserId)
      .send({ weeksCount: 1, schedule: wednesday22 });
    expect(res.status).toBe(201);

    const fixtures = await prisma.v1TeamMatch.findMany({ where: { leagueId } });
    expect(fixtures).toHaveLength(2); // 4팀 1라운드 = 2경기
    expect(new Set(fixtures.map((f) => {
      if (f.startAt === null) throw new Error('fixture timing test requires persisted startAt');
      return f.startAt.toISOString();
    })).size).toBe(1);
    const regulation = await regulationOf(fixtures[0].competitionConfigVersionId);
    expect(fixtures.every((f) => f.endAt !== null && f.startAt !== null
      && f.endAt.getTime() - f.startAt.getTime() === regulation * 60_000)).toBe(true);
    expect(fixtures.map((f) => f.title).sort()).toEqual(['레거시 리그 1주차 1경기', '레거시 리그 1주차 2경기']);
  });

  it('경기 시간을 비우고 하루 경기 수만 보내면 전·후반 합계를 경기 시간으로 순차 배치한다', async () => {
    const leagueId = await createLeague('기본 경기 시간 리그');
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures`)
      .set('x-v1-user-id', ownerUserId)
      .send({ weeksCount: 2, schedule: wednesday22, timing: { gamesPerDay: 4 } });
    expect(res.status).toBe(201);

    const fixtures = await prisma.v1TeamMatch.findMany({ where: { leagueId }, orderBy: { startAt: 'asc' } });
    expect(fixtures).toHaveLength(4); // 2라운드 × 2경기 = 하루 4경기
    const regulation = await regulationOf(fixtures[0].competitionConfigVersionId);
    for (const [index, fixture] of fixtures.entries()) {
      expect(fixture.endAt!.getTime() - fixture.startAt!.getTime()).toBe(regulation * 60_000);
      if (index > 0) expect(fixture.startAt!.getTime()).toBe(fixtures[index - 1].endAt!.getTime()); // 휴식 0분
    }
  });

  it('하루 경기 수가 총 경기를 나눠떨어뜨리지 않으면 마지막 날은 남는 경기만 연다 — roundsCount 상한도 지킨다(재대결 없음)', async () => {
    // 4팀 단일 = 3라운드 6경기. 옛 화면처럼 weeksCount 4 에 roundsCount 3 을 보내도 3라운드까지만 만들고,
    // 하루 4경기면 첫날 4경기 · 둘째 날 2경기다.
    const leagueId = await createLeague('라운드 상한 리그');
    const res = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures`)
      .set('x-v1-user-id', ownerUserId)
      .send({ weeksCount: 4, roundsCount: 3, schedule: wednesday22, timing: { gameDurationMinutes: 15, gamesPerDay: 4 } });
    expect(res.status).toBe(201);
    expect(res.body.data.teamMatchIds).toHaveLength(6);

    const fixtures = await prisma.v1TeamMatch.findMany({ where: { leagueId }, orderBy: { startAt: 'asc' } });
    const games = await prisma.v1Game.findMany({
      where: { teamMatchId: { in: fixtures.map((f) => f.id) } },
      include: { sides: true },
    });
    const pairs = games.map((game) => game.sides.map((side) => side.teamId).sort().join('|'));
    expect(new Set(pairs).size).toBe(6);
    const dayOf = (f: { startAt: Date | null }) => f.startAt!.toISOString().slice(0, 10);
    expect(fixtures.filter((f) => dayOf(f) === futureDates[0])).toHaveLength(4);
    expect(fixtures.filter((f) => dayOf(f) === futureDates[1])).toHaveLength(2);
  });

  it('라운드가 상한(104)을 넘거나 하루 경기 수가 50을 넘으면 400으로 거부한다', async () => {
    const leagueId = await createLeague('상한 초과 리그');
    const post = (body: object) =>
      request(app.getHttpServer()).post(`/api/v1/admin/league-matches/${leagueId}/fixtures`).set('x-v1-user-id', ownerUserId).send(body);
    const tooManyRounds = await post({ weeksCount: 105, timing: { gameDurationMinutes: 15 } });
    expect(tooManyRounds.status).toBe(400);
    expect(tooManyRounds.body.code).toBe('VALIDATION_ERROR');
    expect((await post({ weeksCount: 3, timing: { gameDurationMinutes: 15, gamesPerDay: 51 } })).status).toBe(400);
    // 옛 이름(팀당 하루 경기)은 더 받지 않는다 — 조용히 무시하면 운영자가 고른 값과 다른 일정이 생긴다.
    expect((await post({ weeksCount: 3, timing: { gameDurationMinutes: 15, gamesPerTeamPerDay: 2 } })).status).toBe(400);
    expect(await prisma.v1TeamMatch.count({ where: { leagueId } })).toBe(0);
  });
});
