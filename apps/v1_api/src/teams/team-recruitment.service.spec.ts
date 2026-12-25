import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { V1AuthUser } from '../auth/v1-auth-user';
import type { PrismaService } from '../prisma/prisma.service';
import { TeamRecruitmentService } from './team-recruitment.service';
import type { TeamsService } from './teams.service';

/** KST 2026-12-07(월) 12:00. */
const NOW = new Date('2026-12-07T03:00:00.000Z');
/** KST 날짜 그날 자정의 실제 시각. */
const kst = (date: string) => new Date(`${date}T00:00:00+09:00`);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);
const user = { id: 'owner-1', accountStatus: 'active' } as V1AuthUser;
/** 시트가 보내는 값 — 오늘(12-07)부터 12-20 까지. */
const body = (overrides: Record<string, unknown> = {}) => ({
  positions: ['ALA'],
  message: '주말 아침 풋살',
  startDate: '2026-12-07',
  endDate: '2026-12-20',
  ...overrides,
});

type Recruitment = {
  id: string;
  teamId: string;
  positions: string[];
  ageGroups: string[];
  gender: string | null;
  message: string | null;
  startedAt: Date;
  endsAt: Date;
  reminderSentAt: Date | null;
  closedAt: Date | null;
  closedReason: string | null;
};

function makeTeam(overrides: Record<string, unknown> = {}, recruitment: Partial<Recruitment> | null = null) {
  return {
    id: 'team-1',
    status: 'active',
    deletedAt: null,
    joinPolicy: 'approval_required',
    memberCount: 8,
    sport: { code: 'futsal' },
    profile: { memberGoalCount: 20 },
    recruitment: recruitment
      ? {
          id: 'rec-1',
          teamId: 'team-1',
          positions: ['ALA'],
          ageGroups: [],
          gender: null,
          message: '아라 구해요',
          startedAt: at(-5 * DAY),
          endsAt: at(25 * DAY),
          reminderSentAt: null,
          closedAt: null,
          closedReason: null,
          ...recruitment,
        }
      : null,
    ...overrides,
  };
}

function setup(team: ReturnType<typeof makeTeam>, role: 'owner' | 'manager' = 'owner') {
  const saved = (data: Partial<Recruitment>) => ({ ...(team.recruitment ?? { id: 'rec-new', teamId: 'team-1', reminderSentAt: null }), ...data });
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    v1Team: { findUnique: jest.fn().mockResolvedValue(team) },
    v1TeamRecruitment: {
      upsert: jest.fn(({ update }) => Promise.resolve(saved(update))),
      update: jest.fn(({ data }) => Promise.resolve(saved(data))),
    },
    v1StatusChangeLog: { create: jest.fn().mockResolvedValue({}) },
    v1TeamJoinApplication: { count: jest.fn().mockResolvedValue(3) },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  } as unknown as PrismaService;
  const teams = {
    assertManagerOrOwner: jest.fn().mockResolvedValue(role),
    listItemsInOrder: jest.fn(),
    hostedMatchCounts: jest.fn().mockResolvedValue(new Map()),
    // 팀 목록과 같은 조건을 쓰는지만 본다(조건 자체는 teams.service 가 만든다).
    teamListWhere: jest.fn(() => ({ status: 'active' })),
  } as unknown as TeamsService & { assertManagerOrOwner: jest.Mock; listItemsInOrder: jest.Mock; hostedMatchCounts: jest.Mock };
  return { service: new TeamRecruitmentService(prisma, teams), tx, teams, prisma };
}

describe('TeamRecruitmentService', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
  afterEach(() => jest.useRealTimers());

  describe('권한', () => {
    it('팀장·매니저가 아니면 모집을 켜지 못한다(서비스 계층 검사)', async () => {
      const { service, teams, tx } = setup(makeTeam());
      teams.assertManagerOrOwner.mockRejectedValue(new ForbiddenException({ code: 'PERMISSION_DENIED' }));
      await expect(service.start(user, 'team-1', body())).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.v1TeamRecruitment.upsert).not.toHaveBeenCalled();
    });

    it('정지된 계정은 켜지 못한다', async () => {
      const { service } = setup(makeTeam());
      await expect(service.start({ ...user, accountStatus: 'suspended' } as V1AuthUser, 'team-1', body())).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('설정 시트 조회도 팀장·매니저만 한다', async () => {
      const { service, teams } = setup(makeTeam());
      teams.assertManagerOrOwner.mockRejectedValue(new ForbiddenException({ code: 'PERMISSION_DENIED' }));
      await expect(service.getForManager(user, 'team-1')).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('start — 모집 시작', () => {
    it('고른 기간(오늘 시작이면 켠 시각 ~ 마감일 다음 날 KST 자정)으로 열고, 포지션·나이대를 정리해 저장하고, 감사 기록을 남긴다', async () => {
      const { service, tx } = setup(makeTeam(), 'manager');
      const view = await service.start(user, 'team-1', body({ positions: ['PIVO', 'ALA'], ageGroups: ['30s', '20s'], message: ' 주말 아침 풋살 ' }));
      expect(tx.$queryRaw).toHaveBeenCalled();
      expect(tx.v1TeamRecruitment.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { teamId: 'team-1' },
          update: expect.objectContaining({
            positions: ['ALA', 'PIVO'],
            ageGroups: ['20s', '30s'],
            message: '주말 아침 풋살',
            startedAt: NOW,
            endsAt: kst('2026-12-21'),
            reminderSentAt: null,
            closedAt: null,
            closedReason: null,
          }),
        }),
      );
      expect(tx.v1StatusChangeLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ targetType: 'team_recruitment', toStatus: 'open', reason: 'recruitment_started_by_manager', actorUserId: 'owner-1' }),
      });
      expect(view).toMatchObject({
        status: 'open',
        lockedReason: null,
        positions: ['ALA', 'PIVO'],
        ageGroups: ['20s', '30s'],
        startDate: '2026-12-07',
        endDate: '2026-12-20',
        pendingJoinApplicationCount: 3,
      });
      expect(view.positionOptions.map((option) => option.code)).toEqual(['GOLEIRO', 'FIXO', 'ALA', 'PIVO']);
    });

    it('나이대를 안 보내면 무관(빈 배열)으로 연다', async () => {
      const { service, tx } = setup(makeTeam());
      await service.start(user, 'team-1', body());
      expect(tx.v1TeamRecruitment.upsert.mock.calls[0][0].update.ageGroups).toEqual([]);
    });

    it('시작일이 오늘 이후면 모집 예정으로 열고, 예정인 동안 다시 시작하면 RECRUITMENT_ALREADY_OPEN', async () => {
      const { service, tx } = setup(makeTeam());
      const view = await service.start(user, 'team-1', body({ startDate: '2026-12-10', endDate: '2026-12-31' }));
      expect(tx.v1TeamRecruitment.upsert.mock.calls[0][0].update.startedAt).toEqual(kst('2026-12-10'));
      expect(view).toMatchObject({ status: 'scheduled', startDate: '2026-12-10', endDate: '2026-12-31', closedAt: null, closedReason: null });

      const scheduled = setup(makeTeam({}, { startedAt: kst('2026-12-10'), endsAt: kst('2027-01-01') }));
      await expect(scheduled.service.start(user, 'team-1', body())).rejects.toMatchObject({ response: { code: 'RECRUITMENT_ALREADY_OPEN' } });
    });

    it('지난 시작일·30일 넘는 기간·빈 한 줄 소개는 VALIDATION_FAILED', async () => {
      const { service, tx } = setup(makeTeam());
      await expect(service.start(user, 'team-1', body({ startDate: '2026-12-06' }))).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'period' } },
      });
      await expect(service.start(user, 'team-1', body({ endDate: '2027-01-06' }))).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'period' } },
      });
      await expect(service.start(user, 'team-1', body({ message: '   ' }))).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'message' } },
      });
      expect(tx.v1TeamRecruitment.upsert).not.toHaveBeenCalled();
    });

    it.each([
      ['정원이 다 찬 팀', { memberCount: 20 }, 'TEAM_FULL'],
      ['가입을 닫은 팀', { joinPolicy: 'closed' }, 'JOIN_CLOSED'],
    ])('%s 은 켤 수 없다', async (_, overrides, code) => {
      const { service, tx } = setup(makeTeam(overrides));
      await expect(service.start(user, 'team-1', body())).rejects.toMatchObject({ response: { code } });
      expect(tx.v1TeamRecruitment.upsert).not.toHaveBeenCalled();
    });

    it('이미 모집 중이면 RECRUITMENT_ALREADY_OPEN', async () => {
      const { service } = setup(makeTeam({}, {}));
      await expect(service.start(user, 'team-1', body())).rejects.toMatchObject({ response: { code: 'RECRUITMENT_ALREADY_OPEN' } });
    });

    it('그 종목에 없는 포지션·40자 넘는 소개는 VALIDATION_FAILED', async () => {
      const { service } = setup(makeTeam());
      await expect(service.start(user, 'team-1', body({ positions: ['FW'] }))).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'positions' } },
      });
      await expect(service.start(user, 'team-1', body({ ageGroups: ['60s'] }))).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'ageGroups' } },
      });
      await expect(service.start(user, 'team-1', body({ positions: [], message: '가'.repeat(41) }))).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'message' } },
      });
    });

    it('포지션이 없는 종목(러닝)은 빈 배열로만 켠다', async () => {
      const { service, tx } = setup(makeTeam({ sport: { code: 'running' } }));
      await expect(service.start(user, 'team-1', body({ positions: ['FW'] }))).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      const view = await service.start(user, 'team-1', body({ positions: [] }));
      expect(tx.v1TeamRecruitment.upsert).toHaveBeenCalledTimes(1);
      expect(view.positionOptions).toEqual([]);
    });
  });

  describe('update·close', () => {
    it('모집 중이면 내용과 마감일을 고친다 — 시작일은 그대로, 마감일이 바뀌면 마감 안내를 다시 보낼 수 있게 비운다', async () => {
      const { service, tx } = setup(makeTeam({}, { startedAt: kst('2026-12-02'), endsAt: kst('2026-12-10'), reminderSentAt: at(-DAY) }));
      const view = await service.update(user, 'team-1', body({ positions: ['FIXO'], startDate: '2026-12-02', endDate: '2026-12-25' }));
      expect(tx.v1TeamRecruitment.update).toHaveBeenCalledWith({
        where: { id: 'rec-1' },
        data: { positions: ['FIXO'], message: '주말 아침 풋살', startedAt: kst('2026-12-02'), endsAt: kst('2026-12-26'), reminderSentAt: null },
      });
      expect(view).toMatchObject({ status: 'open', startDate: '2026-12-02', endDate: '2026-12-25' });
    });

    it('마감일이 그대로면 마감 안내 기록을 건드리지 않고, 나이대를 안 보내면 그대로 둔다', async () => {
      const { service, tx } = setup(makeTeam({}, { startedAt: kst('2026-12-02'), endsAt: kst('2026-12-10') }));
      await service.update(user, 'team-1', body({ startDate: '2026-12-02', endDate: '2026-12-09' }));
      const data = tx.v1TeamRecruitment.update.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('reminderSentAt');
      expect(data).not.toHaveProperty('ageGroups');
    });

    it('이미 시작한 모집의 시작일은 바꿀 수 없다', async () => {
      const { service, tx } = setup(makeTeam({}, { startedAt: kst('2026-12-02'), endsAt: kst('2026-12-10') }));
      await expect(service.update(user, 'team-1', body({ startDate: '2026-12-08', endDate: '2026-12-20' }))).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'period' } },
      });
      expect(tx.v1TeamRecruitment.update).not.toHaveBeenCalled();
    });

    it('예정인 모집은 시작일도 바꿀 수 있다', async () => {
      const { service, tx } = setup(makeTeam({}, { startedAt: kst('2026-12-10'), endsAt: kst('2026-12-21') }));
      await service.update(user, 'team-1', body({ startDate: '2026-12-08', endDate: '2026-12-20' }));
      expect(tx.v1TeamRecruitment.update.mock.calls[0][0].data).toMatchObject({ startedAt: kst('2026-12-08'), endsAt: kst('2026-12-21') });
    });

    it('모집 중·예정이 아니면 고칠 수 없다(기간이 끝났거나 정원이 찬 경우 포함)', async () => {
      for (const team of [makeTeam(), makeTeam({}, { endsAt: at(-HOUR) }), makeTeam({ memberCount: 20 }, {})]) {
        const { service } = setup(team);
        await expect(service.update(user, 'team-1', body())).rejects.toMatchObject({ response: { code: 'RECRUITMENT_NOT_OPEN' } });
      }
    });

    it('끄면 manual 로 닫고, 이미 꺼져 있으면 그대로 돌려준다', async () => {
      const open = setup(makeTeam({}, {}));
      const view = await open.service.close(user, 'team-1');
      expect(open.tx.v1TeamRecruitment.update).toHaveBeenCalledWith({ where: { id: 'rec-1' }, data: { closedAt: NOW, closedReason: 'manual' } });
      expect(view).toMatchObject({ status: 'closed', closedReason: 'manual', startDate: null, endDate: null });

      const closed = setup(makeTeam({}, { closedAt: at(-HOUR), closedReason: 'manual' }));
      await closed.service.close(user, 'team-1');
      expect(closed.tx.v1TeamRecruitment.update).not.toHaveBeenCalled();
    });

    it('예정인 모집을 끄면 manual 로 닫는다', async () => {
      const { service, tx } = setup(makeTeam({}, { startedAt: kst('2026-12-10'), endsAt: kst('2026-12-21') }));
      await service.close(user, 'team-1');
      expect(tx.v1TeamRecruitment.update.mock.calls[0][0].data.closedReason).toBe('manual');
    });

    it('워커가 닫기 전 기간이 끝난 모집을 끄면 expired 로 남긴다', async () => {
      const { service, tx } = setup(makeTeam({}, { endsAt: at(-HOUR) }));
      await service.close(user, 'team-1');
      expect(tx.v1TeamRecruitment.update.mock.calls[0][0].data.closedReason).toBe('expired');
    });
  });

  it('getForManager — 정원이 차서 숨은 모집은 닫힘·잠김·이유와 지난 포지션을 함께 준다', async () => {
    const { service } = setup(makeTeam({ memberCount: 20 }, { positions: ['PIVO'], message: '피보 구해요' }));
    await expect(service.getForManager(user, 'team-1')).resolves.toMatchObject({
      status: 'closed',
      lockedReason: 'TEAM_FULL',
      closedReason: 'team_full',
      positions: ['PIVO'],
      message: '피보 구해요',
    });
  });

  describe('성별', () => {
    it("고른 성별을 저장하고 'any' 는 무관(null)으로 둔다 — 안 보낸 저장은 그대로 둔다", async () => {
      const { service, tx } = setup(makeTeam());
      await service.start(user, 'team-1', body({ gender: 'female' }));
      expect(tx.v1TeamRecruitment.upsert.mock.calls[0][0].update.gender).toBe('female');

      const open = setup(makeTeam({}, { gender: 'male' }));
      await open.service.update(user, 'team-1', body({ gender: 'any', startDate: '2026-12-02' }));
      expect(open.tx.v1TeamRecruitment.update.mock.calls[0][0].data.gender).toBeNull();
      await open.service.update(user, 'team-1', body({ startDate: '2026-12-02' }));
      expect(open.tx.v1TeamRecruitment.update.mock.calls[1][0].data).not.toHaveProperty('gender');
    });
  });

  describe('listRecruiting — 모집 목록', () => {
    const teamState = (overrides: Record<string, unknown> = {}) => ({
      status: 'active',
      deletedAt: null,
      joinPolicy: 'approval_required',
      memberCount: 5,
      profile: { memberGoalCount: null },
      sportId: 'sport-futsal',
      regionId: 'gu-mapo',
      region: { parentId: 'seoul' },
      ...overrides,
    });
    const recruitRow = (teamId: string, overrides: Record<string, unknown> = {}) => ({
      teamId,
      positions: [] as string[],
      ageGroups: [] as string[],
      gender: null as string | null,
      message: '같이 뛰어요',
      startedAt: at(-DAY),
      endsAt: at(29 * DAY),
      closedAt: null,
      team: teamState(),
      ...overrides,
    });

    function listSetup(rows: ReturnType<typeof recruitRow>[]) {
      const ctx = setup(makeTeam());
      (ctx.prisma as unknown as { v1TeamRecruitment: { findMany: jest.Mock } }).v1TeamRecruitment.findMany = jest.fn().mockResolvedValue(rows);
      ctx.teams.listItemsInOrder.mockImplementation((_user: unknown, ids: string[]) =>
        Promise.resolve(ids.map((id) => ({ id, recruitment: { positions: rows.find((row) => row.teamId === id)?.positions ?? [] } }))),
      );
      return ctx;
    }

    it('정원이 찬 팀을 빼고, 추천 → 내 지역 → 최근 시작 순으로 페이지를 만든다(내 종목을 모르는 예전 화면)', async () => {
      const ctx = listSetup([
        recruitRow('full', { positions: ['PIVO'], team: teamState({ memberCount: 10, profile: { memberGoalCount: 10 } }) }),
        recruitRow('busan', { startedAt: at(-HOUR), team: teamState({ regionId: 'gu-haeundae', region: { parentId: 'busan' } }) }),
        recruitRow('mapo', { startedAt: at(-3 * DAY) }),
        recruitRow('pivo', { positions: ['PIVO'], startedAt: at(-9 * DAY) }),
      ]);
      const result = await ctx.service.listRecruiting(null, { preferPositions: 'PIVO,MF', preferRegionId: 'seoul', limit: 2 });
      expect(result.items.map((item) => item.id)).toEqual(['pivo', 'mapo']);
      expect(result.items.map((item) => item.recruitment?.myPositionMatch)).toEqual([true, false]);
      expect(result.pageInfo).toEqual({ nextCursor: 'mapo', hasNext: true, totalCount: 3 });

      const next = await ctx.service.listRecruiting(null, { preferPositions: 'PIVO,MF', preferRegionId: 'seoul', limit: 2, cursor: 'mapo' });
      expect(next.items.map((item) => item.id)).toEqual(['busan']);
      expect(next.pageInfo).toEqual({ nextCursor: null, hasNext: false, totalCount: 3 });
    });

    it('내 활동 지역을 보내면 그 시/도 밖 팀은 내 포지션을 구해도 추천이 아니다 — 안 보내면 지역은 보지 않는다', async () => {
      const rows = () => [
        recruitRow('busan-pivo', { positions: ['PIVO'], startedAt: at(-HOUR), team: teamState({ regionId: 'gu-haeundae', region: { parentId: 'busan' } }) }),
        recruitRow('seoul-pivo', { positions: ['PIVO'], startedAt: at(-3 * DAY) }),
      ];
      const known = await listSetup(rows()).service.listRecruiting(null, { preferPositions: 'PIVO', preferRegionId: 'seoul' });
      expect(known.items.map((item) => [item.id, item.recruitment?.myPositionMatch])).toEqual([['seoul-pivo', true], ['busan-pivo', false]]);
      const unknown = await listSetup(rows()).service.listRecruiting(null, { preferPositions: 'PIVO' });
      expect(unknown.items.map((item) => [item.id, item.recruitment?.myPositionMatch])).toEqual([['busan-pivo', true], ['seoul-pivo', true]]);
    });

    it('같은 종목의 포지션 무관 팀은 추천이고, 팀이 정한 나이대에 내가 없으면 추천이 아니다', async () => {
      const ctx = listSetup([
        recruitRow('soccer-any', { startedAt: at(-HOUR), team: teamState({ sportId: 'sport-soccer' }) }),
        recruitRow('futsal-any', { startedAt: at(-5 * DAY) }),
        recruitRow('futsal-40s', { startedAt: at(-2 * HOUR), ageGroups: ['40s', '50_plus'] }),
        recruitRow('futsal-30s', { startedAt: at(-9 * DAY), ageGroups: ['20s', '30s'] }),
      ]);
      const result = await ctx.service.listRecruiting(null, { preferSportIds: 'sport-futsal', preferAgeGroup: '30s' });
      expect(result.items.map((item) => item.id)).toEqual(['futsal-any', 'futsal-30s', 'soccer-any', 'futsal-40s']);
      expect(result.items.map((item) => item.recruitment?.myPositionMatch)).toEqual([true, true, false, false]);
    });

    it('추천 안에서는 호스트 팀 매치가 많은 팀이 앞이고, 성별이 다른 모집은 추천에서 빠진다', async () => {
      const ctx = listSetup([
        recruitRow('quiet', { startedAt: at(-HOUR) }),
        recruitRow('busy', { startedAt: at(-9 * DAY) }),
        recruitRow('female', { startedAt: at(-HOUR), gender: 'female' }),
      ]);
      ctx.teams.hostedMatchCounts.mockResolvedValue(new Map([['busy', 4], ['female', 7]]));
      const result = await ctx.service.listRecruiting(null, { preferSportIds: 'sport-futsal', preferGender: 'male' });
      expect(result.items.map((item) => [item.id, item.recruitment?.myPositionMatch])).toEqual([['busy', true], ['quiet', true], ['female', false]]);
    });

    it('시작일이 아직 오지 않은 모집은 쿼리에서 빠진다', async () => {
      const ctx = listSetup([recruitRow('later', { startedAt: at(DAY) })]);
      const result = await ctx.service.listRecruiting(null, {});
      expect(result.items).toEqual([]);
      const where = (ctx.prisma as unknown as { v1TeamRecruitment: { findMany: jest.Mock } }).v1TeamRecruitment.findMany.mock.calls[0][0].where;
      expect(where.startedAt).toEqual({ lte: NOW });
    });

    it('포지션 필터는 그 포지션을 구하는 팀과 무관 팀을 남기고, 종목·지역·마감은 쿼리에 싣는다', async () => {
      const ctx = listSetup([recruitRow('gk', { positions: ['GK'] }), recruitRow('fw', { positions: ['FW'] }), recruitRow('any')]);
      const result = await ctx.service.listRecruiting(null, {
        positions: 'GK',
        sort: 'recent',
        sportId: 'sport-football',
        regionId: 'seoul',
        deadline: 'within_7_days',
      });
      expect(result.items.map((item) => item.id).sort()).toEqual(['any', 'gk']);
      const where = (ctx.prisma as unknown as { v1TeamRecruitment: { findMany: jest.Mock } }).v1TeamRecruitment.findMany.mock.calls[0][0].where;
      expect(where).toMatchObject({
        closedAt: null,
        endsAt: { gt: NOW, lte: at(7 * DAY) },
        team: { AND: [{ status: 'active' }, { joinPolicy: { not: 'closed' } }] },
      });
      expect(ctx.teams.teamListWhere).toHaveBeenCalledWith(expect.objectContaining({ sportId: 'sport-football', regionId: 'seoul' }));
    });
  });
});
