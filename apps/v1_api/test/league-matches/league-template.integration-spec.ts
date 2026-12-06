import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { createV1IntegrationApp } from '../integration/integration-app';
import { createLeagueSlotHarness, type LeagueSlotHarness } from './helpers/league-slot-harness';
import { upcomingWeekend } from './helpers/upcoming-weekend';

/** KST 달력 날짜 문자열 — 서버가 그 날의 KST 벽시계로 해석한다. 과거 날짜는 422 라 항상 미래로 만든다. */
const kstDates = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(Date.now() + (index + 2) * 7 * 86_400_000)),
  );

const kstDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' });
const nextDay = (date: string) => kstDay.format(new Date(new Date(`${date}T12:00:00+09:00`).getTime() + 86_400_000));

/** The "N주차 M경기" tail of every fixture starting at `date` `time` KST, sorted: games of one round share a start time. */
const tailsStartingAt = (fixtures: ReadonlyArray<{ title: string; startAt: Date | null }>, date: string, time: string) =>
  fixtures
    .filter((fixture) => fixture.startAt?.getTime() === new Date(`${date}T${time}:00+09:00`).getTime())
    .map((fixture) => fixture.title.replace(/^.* (?=\d+주차)/, ''))
    .sort();

describe('POST /admin/league-matches/:leagueId/fixtures/template', () => {
  let app: INestApplication;
  let cleanup: (() => Promise<void>) | undefined;
  let h: LeagueSlotHarness;
  let supportUserId: string;

  beforeAll(async () => {
    ({ app, cleanup } = await createV1IntegrationApp());
    h = await createLeagueSlotHarness(app, 'lstp');
    supportUserId = await h.makeAdmin('support');
  });
  afterAll(async () => cleanup?.());

  const post = (leagueId: string, body: unknown, userId = h.adminUserId) =>
    request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures/template`)
      .set('x-v1-user-id', userId)
      .send(body as object);
  const statusOf = async (leagueId: string) =>
    (await h.prisma.v1Tournament.findUniqueOrThrow({ where: { id: leagueId }, select: { status: true } })).status;

  it('4팀 2회전: 자리 4개 + 빈 경기 12개, 라운드마다 일정 날짜가 맞고 리그 상태는 그대로다', async () => {
    const leagueId = await h.makeLeague();
    const dates = kstDates(6);

    const res = await post(leagueId, { teamCount: 4, legs: 2, schedule: { dates, time: '19:00' }, placeName: '마포 풋살장' });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ slots: 4, fixtures: 12 });
    const slots = await h.prisma.v1TournamentSlot.findMany({ where: { tournamentId: leagueId }, orderBy: { position: 'asc' } });
    expect(slots.map((slot) => [slot.kind, slot.groupId, slot.position, slot.registrationId])).toEqual([
      ['ENTRY', null, 1, null], ['ENTRY', null, 2, null], ['ENTRY', null, 3, null], ['ENTRY', null, 4, null],
    ]);
    const fixtures = await h.prisma.v1TeamMatch.findMany({ where: { leagueId } });
    expect(fixtures).toHaveLength(12);
    expect(fixtures.every((f) => f.status === 'matched' && f.hostTeamId === null && f.approvedApplicantTeamId === null)).toBe(true);
    expect(fixtures.every((f) => f.placeName === '마포 풋살장' && f.homeSlotId !== null && f.awaySlotId !== null)).toBe(true);
    // 슬롯마다 홈 3 · 원정 3 — 2회전은 홈/원정이 서로 한 번씩이다.
    for (const slot of slots) {
      expect(fixtures.filter((f) => f.homeSlotId === slot.id)).toHaveLength(3);
      expect(fixtures.filter((f) => f.awaySlotId === slot.id)).toHaveLength(3);
    }
    // Without gamesPerDay a round is one date and its 2 games share the start time. The dates are a week apart,
    // so date N is week N with games 1 and 2: the round-to-date match and the exact game number are both pinned.
    dates.forEach((date, index) => {
      expect(tailsStartingAt(fixtures, date, '19:00')).toEqual([`${index + 1}주차 1경기`, `${index + 1}주차 2경기`]);
    });
    expect(await statusOf(leagueId)).toBe('draft');
    expect(await h.prisma.v1TeamSchedule.count({ where: { teamMatchId: { in: fixtures.map((f) => f.id) } } })).toBe(0);
  });

  it('하루 경기 수를 넣으면 하루 N경기씩 나눠 한 구장에서 경기 시간 + 휴식 간격으로 잇는다', async () => {
    const leagueId = await h.makeLeague();
    const dates = kstDates(2);

    // 4팀 1회전 = 6경기 → 하루 4경기면 날짜 2일(4 + 2).
    const res = await post(leagueId, {
      teamCount: 4, legs: 1, schedule: { dates, time: '19:00' }, gamesPerDay: 4, gameDurationMinutes: 20, breakMinutes: 5,
    });

    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ slots: 4, fixtures: 6 });
    const fixtures = await h.prisma.v1TeamMatch.findMany({ where: { leagueId }, orderBy: { startAt: 'asc' } });
    const at = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`).toISOString();
    expect(fixtures.map((f) => f.startAt?.toISOString())).toEqual([
      at(dates[0], '19:00'), at(dates[0], '19:25'), at(dates[0], '19:50'), at(dates[0], '20:15'),
      at(dates[1], '19:00'), at(dates[1], '19:25'),
    ]);
    expect(fixtures.every((f) => f.endAt!.getTime() - f.startAt!.getTime() === 20 * 60_000)).toBe(true);
    // The two dates fall in different calendar weeks: the week number rises and the game number restarts.
    expect(fixtures.map((f) => f.title.replace(/^.* (?=\d+주차)/, ''))).toEqual([
      '1주차 1경기', '1주차 2경기', '1주차 3경기', '1주차 4경기', '2주차 1경기', '2주차 2경기',
    ]);

    // 날짜가 모자라면(하루 4경기 → 2일 필요) 422.
    const other = await h.makeLeague();
    const few = await post(other, { teamCount: 4, legs: 1, schedule: { dates: kstDates(1), time: '19:00' }, gamesPerDay: 4 });
    expect(few.status).toBe(422);
    expect(few.body.code).toBe('LEAGUE_SCHEDULE_SLOTS_INSUFFICIENT');
  });

  it('미리보기는 쓰기 없이 만들어질 경기와 같은 시각·순서를 내고, 연속 출전을 알려 준다', async () => {
    const leagueId = await h.makeLeague();
    const dates = kstDates(2);
    const body = { teamCount: 4, legs: 1 as const, gamesPerDay: 4, gameDurationMinutes: 20, breakMinutes: 5 };

    const preview = await request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures/template/preview`)
      .set('x-v1-user-id', h.adminUserId)
      .send({ ...body, time: '19:00' });

    expect(preview.status).toBe(200);
    expect(await h.prisma.v1TeamMatch.count({ where: { leagueId } })).toBe(0);
    expect(await h.prisma.v1TournamentSlot.count({ where: { tournamentId: leagueId } })).toBe(0);
    const { days, checks } = preview.body.data;
    expect(checks.duplicateMeetings).toBe(0);
    expect(checks.missingMeetings).toBe(0);

    await post(leagueId, { ...body, schedule: { dates, time: '19:00' } });
    const created = await h.prisma.v1TeamMatch.findMany({
      where: { leagueId },
      orderBy: { startAt: 'asc' },
      select: { startAt: true, endAt: true, homeSlot: { select: { position: true } }, awaySlot: { select: { position: true } } },
    });
    const clock = (value: Date | null) => new Date(value!.getTime() + 9 * 3_600_000).toISOString().slice(11, 16);
    type PreviewGame = { startTime: string; endTime: string; homePosition: number; awayPosition: number };
    const previewed = days.flatMap((day: { games: PreviewGame[] }) => day.games);
    expect(previewed.map((g: PreviewGame) => [g.startTime, g.endTime, g.homePosition, g.awayPosition])).toEqual(
      created.map((f) => [clock(f.startAt), clock(f.endAt), f.homeSlot!.position, f.awaySlot!.position]),
    );
    // Day 1 is 1-4, 2-3, 3-1, 4-2: only seat 3 plays two games in a row.
    expect(checks.backToBackRuns).toEqual([{ day: 1, position: 3, fromOrder: 2, toOrder: 3, games: 2 }]);
  });

  it('미리보기도 지원 어드민은 403이고, 하루 경기 수가 없으면 라운드별 시각표만 나온다', async () => {
    const leagueId = await h.makeLeague();
    const url = `/api/v1/admin/league-matches/${leagueId}/fixtures/template/preview`;

    const denied = await request(app.getHttpServer()).post(url).set('x-v1-user-id', supportUserId).send({ teamCount: 4, legs: 1, time: '19:00' });
    expect(denied.status).toBe(403);

    const plain = await request(app.getHttpServer()).post(url).set('x-v1-user-id', h.adminUserId).send({ teamCount: 4, legs: 1, time: '19:00' });
    expect(plain.status).toBe(200);
    expect(plain.body.data.days).toHaveLength(3);
    expect(plain.body.data.days[0].games.map((g: { endTime: string | null }) => g.endTime)).toEqual([null, null]);
    expect(plain.body.data.checks.backToBackRuns).toEqual([]);
  });

  it('이틀이 같은 달력 주면 제목 순번이 날짜를 넘어 이어진다 — 둘째 날이 1경기부터 다시 시작하지 않는다', async () => {
    const leagueId = await h.makeLeague();
    const [saturday, sunday] = upcomingWeekend();

    // 4 teams, 1 leg = 6 games; 4 a day gives Saturday 4 + Sunday 2.
    const res = await post(leagueId, {
      teamCount: 4, legs: 1, schedule: { dates: [saturday, sunday], time: '10:00' }, gamesPerDay: 4, gameDurationMinutes: 20,
    });

    expect(res.status).toBe(201);
    const fixtures = await h.prisma.v1TeamMatch.findMany({ where: { leagueId }, orderBy: { startAt: 'asc' } });
    expect(fixtures.map((f) => f.title.replace(/^.* (?=\d+주차)/, ''))).toEqual(
      [1, 2, 3, 4, 5, 6].map((order) => `1주차 ${order}경기`),
    );
  });

  it('하루 경기 수가 없어도 같은 달력 주의 둘째 날이 앞날 번호를 이어받고, 다음 주는 1경기부터 다시 센다', async () => {
    const leagueId = await h.makeLeague();
    const [saturday, sunday] = upcomingWeekend();
    const monday = nextDay(sunday);

    // 4 teams, 1 leg = 3 rounds of 2 games; without gamesPerDay each round gets one date.
    const res = await post(leagueId, { teamCount: 4, legs: 1, schedule: { dates: [saturday, sunday, monday], time: '19:00' } });

    expect(res.status).toBe(201);
    const fixtures = await h.prisma.v1TeamMatch.findMany({ where: { leagueId } });
    expect(fixtures).toHaveLength(6);
    // Saturday 1-2, Sunday continues 3-4 in the same week; Monday opens the next week at 1.
    expect(tailsStartingAt(fixtures, saturday, '19:00')).toEqual(['1주차 1경기', '1주차 2경기']);
    expect(tailsStartingAt(fixtures, sunday, '19:00')).toEqual(['1주차 3경기', '1주차 4경기']);
    expect(tailsStartingAt(fixtures, monday, '19:00')).toEqual(['2주차 1경기', '2주차 2경기']);
  });

  it('일정을 빼면 시간 미정(startAt=null) 대진이 만들어지고, 날짜가 모자라면 422, 과거 날짜는 422 이고 아무것도 만들지 않는다', async () => {
    const undatedLeagueId = await h.makeLeague();
    const undated = await post(undatedLeagueId, { teamCount: 4, legs: 1 });
    expect(undated.status).toBe(201);
    const undatedFixtures = await h.prisma.v1TeamMatch.findMany({ where: { leagueId: undatedLeagueId } });
    expect(undatedFixtures).toHaveLength(6);
    expect(undatedFixtures.every((fixture) => fixture.startAt === null)).toBe(true);

    const leagueId = await h.makeLeague();
    const few = await post(leagueId, { teamCount: 4, legs: 1, schedule: { dates: kstDates(2), time: '19:00' } });
    expect(few.status).toBe(422);
    expect(few.body.code).toBe('LEAGUE_SCHEDULE_SLOTS_INSUFFICIENT');
    const past = await post(leagueId, { teamCount: 4, legs: 1, schedule: { dates: ['2020-01-01', ...kstDates(2)], time: '19:00' } });
    expect(past.status).toBe(422);
    expect(past.body.code).toBe('LEAGUE_SCHEDULE_DATE_PAST');
    expect(await h.prisma.v1TournamentSlot.count({ where: { tournamentId: leagueId } })).toBe(0);
    expect(await h.prisma.v1TeamMatch.count({ where: { leagueId } })).toBe(0);
  });

  it('범위 밖 팀 수(1·21)는 400, 경기 수가 300을 넘으면(18팀 2회전=306) 422 BRACKET_TEMPLATE_TOO_LARGE', async () => {
    const leagueId = await h.makeLeague();
    const schedule = { dates: kstDates(40), time: '19:00' };
    expect((await post(leagueId, { teamCount: 1, legs: 1, schedule })).status).toBe(400);
    expect((await post(leagueId, { teamCount: 21, legs: 1, schedule })).status).toBe(400);
    const tooLarge = await post(leagueId, { teamCount: 18, legs: 2, schedule });
    expect(tooLarge.status).toBe(422);
    expect(tooLarge.body.code).toBe('BRACKET_TEMPLATE_TOO_LARGE');
    expect(await h.prisma.v1TeamMatch.count({ where: { leagueId } })).toBe(0);
  });

  it('2팀 1회전: 자리 2개 + 빈 경기 1개가 만들어진다', async () => {
    const leagueId = await h.makeLeague();
    const res = await post(leagueId, {
      teamCount: 2,
      legs: 1,
      schedule: { dates: kstDates(1), time: '19:00' },
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ slots: 2, fixtures: 1 });
    expect(await h.prisma.v1TournamentSlot.count({ where: { tournamentId: leagueId } })).toBe(2);
    expect(await h.prisma.v1TeamMatch.count({ where: { leagueId } })).toBe(1);
  });

  it('대진이 이미 있으면 409 LEAGUE_FIXTURES_EXIST — 템플릿 두 번째 호출·일반 대진, 대진이 있는 완료 리그는 LEAGUE_ENDED 가 먼저', async () => {
    const body = { teamCount: 3, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } };
    const twice = await h.makeLeague();
    expect((await post(twice, body)).status).toBe(201);
    const second = await post(twice, body);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('LEAGUE_FIXTURES_EXIST');
    expect(await h.prisma.v1TeamMatch.count({ where: { leagueId: twice } })).toBe(3);

    const teamA = await h.makeTeam('lstp-a');
    const teamB = await h.makeTeam('lstp-b');
    const legacy = await h.makeLeague({ teams: [teamA, teamB], state: 'active' });
    await h.createFixture(legacy, { homeTeamId: teamA.id, awayTeamId: teamB.id });
    expect((await post(legacy, body)).body.code).toBe('LEAGUE_FIXTURES_EXIST');

    const completed = await h.makeLeague({ teams: [teamA, teamB], state: 'completed' });
    await h.createFixture(completed, { homeTeamId: teamA.id, awayTeamId: teamB.id });
    const done = await post(completed, body);
    expect(done.status).toBe(409);
    expect(done.body.code).toBe('LEAGUE_ENDED');
    expect(await h.prisma.v1TournamentSlot.count({ where: { tournamentId: completed } })).toBe(0);
  });

  it('경기가 없는 완료·취소 리그도 409 LEAGUE_ENDED 이고 대진은 생기지 않는다', async () => {
    const body = { teamCount: 3, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } };
    for (const status of ['completed', 'cancelled'] as const) {
      const ended = await h.makeLeague();
      await h.prisma.v1Tournament.update({ where: { id: ended }, data: { status } });
      const res = await post(ended, body);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LEAGUE_ENDED');
      expect(await h.prisma.v1TeamMatch.count({ where: { leagueId: ended } })).toBe(0);
    }
  });

  it('보류 리그는 409 LEAGUE_ON_HOLD, support 어드민과 일반 사용자는 403', async () => {
    const body = { teamCount: 3, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } };
    const held = await h.makeLeague();
    await h.prisma.v1Tournament.update({ where: { id: held }, data: { status: 'on_hold' } });
    const res = await post(held, body);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('LEAGUE_ON_HOLD');

    const open = await h.makeLeague();
    const support = await post(open, body, supportUserId);
    expect(support.status).toBe(403);
    expect(support.body.code).toBe('PERMISSION_DENIED');
    expect((await post(open, body, 'lstp-nobody')).status).toBeGreaterThanOrEqual(401);
    expect(await h.prisma.v1TeamMatch.count({ where: { leagueId: open } })).toBe(0);
  });

  it('동시성: 같은 리그에 템플릿을 두 번 동시에 → 하나만 성공하고 경기는 한 벌만 남는다', async () => {
    const leagueId = await h.makeLeague();
    const body = { teamCount: 4, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } };
    const results = await Promise.all([post(leagueId, body), post(leagueId, body)]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    expect(await h.prisma.v1TeamMatch.count({ where: { leagueId } })).toBe(6);
    expect(await h.prisma.v1TournamentSlot.count({ where: { tournamentId: leagueId } })).toBe(4);
  });

  it('동시성: 템플릿과 기존 일괄 생성을 동시에 → 하나만 성공한다(리그 행 잠금이 직렬화)', async () => {
    const teamA = await h.makeTeam('lstp-c');
    const teamB = await h.makeTeam('lstp-d');
    const leagueId = await h.makeLeague({ teams: [teamA, teamB] });
    const template = post(leagueId, { teamCount: 4, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } });
    const generate = request(app.getHttpServer())
      .post(`/api/v1/admin/league-matches/${leagueId}/fixtures`)
      .set('x-v1-user-id', h.adminUserId)
      .send({ weeksCount: 1, schedule: { dates: kstDates(1), time: '19:00' } });
    const results = await Promise.all([template, generate]);
    expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
    const loser = results.find((res) => res.status === 409);
    expect(loser?.body.code).toBe('LEAGUE_FIXTURES_EXIST');
    const slotRows = await h.prisma.v1TournamentSlot.count({ where: { tournamentId: leagueId } });
    const fixtureRows = await h.prisma.v1TeamMatch.count({ where: { leagueId } });
    // 둘 중 한 갈래의 결과만 남는다 — 템플릿(자리 4 · 경기 6) 아니면 일괄 생성(자리 0 · 경기 1).
    expect(`${slotRows}:${fixtureRows}`).toMatch(/^(4:6|0:1)$/);
  });

  describe('replaceExisting', () => {
    const body = (overrides: Record<string, unknown> = {}) => ({
      teamCount: 5, legs: 1, schedule: { dates: kstDates(5), time: '19:00' }, replaceExisting: true, ...overrides,
    });

    it('시작 전 템플릿 대진을 취소로 접고 옛 자리를 지운 뒤 새로 만든다', async () => {
      const leagueId = await h.makeLeague();
      expect((await post(leagueId, { teamCount: 4, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } })).status).toBe(201);
      const oldSlotIds = (await h.prisma.v1TournamentSlot.findMany({ where: { tournamentId: leagueId } })).map((slot) => slot.id);

      const res = await post(leagueId, body());

      expect(res.status).toBe(201);
      expect(res.body.data).toEqual({ slots: 5, fixtures: 10 });
      const fixtures = await h.prisma.v1TeamMatch.findMany({ where: { leagueId } });
      const cancelled = fixtures.filter((f) => f.status === 'cancelled');
      expect(cancelled).toHaveLength(6);
      expect(cancelled.every((f) => f.homeSlotId === null && f.awaySlotId === null)).toBe(true);
      // 접은 경기는 기록만 남고 현재 목록(deletedAt null)에서는 빠진다.
      expect(cancelled.every((f) => f.deletedAt !== null)).toBe(true);
      expect(await h.prisma.v1TeamMatch.count({ where: { leagueId, deletedAt: null } })).toBe(10);
      expect(fixtures.filter((f) => f.status === 'matched')).toHaveLength(10);
      const slots = await h.prisma.v1TournamentSlot.findMany({ where: { tournamentId: leagueId } });
      expect(slots).toHaveLength(5);
      expect(slots.some((slot) => oldSlotIds.includes(slot.id))).toBe(false);
      expect((await h.prisma.v1Tournament.findUniqueOrThrow({ where: { id: leagueId } })).status).toBe('draft');
    });

    it('팀이 찬 시작 전 경기도 교체되고 그 팀의 팀 일정은 취소된다', async () => {
      const teamA = await h.makeTeam('lstp-r1');
      const teamB = await h.makeTeam('lstp-r2');
      const leagueId = await h.makeLeague({ teams: [teamA, teamB] });
      const teamMatchId = await h.createFixture(leagueId, { homeTeamId: teamA.id, awayTeamId: teamB.id });

      expect((await post(leagueId, body({ teamCount: 3, schedule: { dates: kstDates(3), time: '19:00' } }))).status).toBe(201);

      expect((await h.prisma.v1TeamMatch.findUniqueOrThrow({ where: { id: teamMatchId } })).status).toBe('cancelled');
      const schedules = await h.prisma.v1TeamSchedule.findMany({ where: { teamMatchId } });
      expect(schedules).toHaveLength(2);
      expect(schedules.every((row) => row.state === 'CANCELLED')).toBe(true);
    });

    it('시작했거나 결과가 있는 경기가 하나라도 있으면 409 BRACKET_LOCKED 이고 아무것도 바뀌지 않는다', async () => {
      for (const state of ['LIVE', 'ENDED'] as const) {
        const leagueId = await h.makeLeague();
        await post(leagueId, { teamCount: 4, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } });
        const fixtures = await h.prisma.v1TeamMatch.findMany({ where: { leagueId }, orderBy: { id: 'asc' } });
        await h.prisma.v1Game.update({ where: { teamMatchId: fixtures[3].id }, data: { state } });

        const res = await post(leagueId, body());

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('BRACKET_LOCKED');
        const after = await h.prisma.v1TeamMatch.findMany({ where: { leagueId } });
        expect(after).toHaveLength(6);
        expect(after.every((f) => f.status === 'matched' && f.homeSlotId !== null)).toBe(true);
        expect(await h.prisma.v1TournamentSlot.count({ where: { tournamentId: leagueId } })).toBe(4);
      }
    });

    it('이전에 취소된 경기는 교체를 막지 않고 그대로 남는다', async () => {
      const leagueId = await h.makeLeague();
      await post(leagueId, { teamCount: 3, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } });
      const [first] = await h.prisma.v1TeamMatch.findMany({ where: { leagueId }, orderBy: { id: 'asc' } });
      await request(app.getHttpServer())
        .post(`/api/v1/admin/league-matches/${leagueId}/fixtures/${first.id}/cancel`)
        .set('x-v1-user-id', h.adminUserId)
        .send({ reason: '사전 취소' });

      const res = await post(leagueId, body({ teamCount: 3, schedule: { dates: kstDates(3), time: '19:00' } }));

      expect(res.status).toBe(201);
      expect(await h.prisma.v1TeamMatch.count({ where: { leagueId, status: 'cancelled' } })).toBe(3);
      expect(await h.prisma.v1TeamMatch.count({ where: { leagueId, status: 'matched' } })).toBe(3);
    });

    it('대조군: replaceExisting 을 안 주거나 false 면 기존 대진이 있을 때 그대로 409 LEAGUE_FIXTURES_EXIST', async () => {
      const leagueId = await h.makeLeague();
      await post(leagueId, { teamCount: 3, legs: 1, schedule: { dates: kstDates(3), time: '19:00' } });
      const res = await post(leagueId, body({ teamCount: 3, replaceExisting: false }));
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LEAGUE_FIXTURES_EXIST');
    });
  });
});
