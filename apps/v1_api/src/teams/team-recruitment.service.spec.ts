import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { V1AuthUser } from '../auth/v1-auth-user';
import type { PrismaService } from '../prisma/prisma.service';
import { TeamRecruitmentService } from './team-recruitment.service';
import type { TeamsService } from './teams.service';

const NOW = new Date('2026-12-07T03:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);
const user = { id: 'owner-1', accountStatus: 'active' } as V1AuthUser;

type Recruitment = {
  id: string;
  teamId: string;
  positions: string[];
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
          message: null,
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
  } as unknown as TeamsService & { assertManagerOrOwner: jest.Mock; listItemsInOrder: jest.Mock };
  return { service: new TeamRecruitmentService(prisma, teams), tx, teams, prisma };
}

describe('TeamRecruitmentService', () => {
  beforeEach(() => jest.useFakeTimers().setSystemTime(NOW));
  afterEach(() => jest.useRealTimers());

  describe('권한', () => {
    it('팀장·매니저가 아니면 모집을 켜지 못한다(서비스 계층 검사)', async () => {
      const { service, teams, tx } = setup(makeTeam());
      teams.assertManagerOrOwner.mockRejectedValue(new ForbiddenException({ code: 'PERMISSION_DENIED' }));
      await expect(service.start(user, 'team-1', { positions: ['ALA'] })).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.v1TeamRecruitment.upsert).not.toHaveBeenCalled();
    });

    it('정지된 계정은 켜지 못한다', async () => {
      const { service } = setup(makeTeam());
      await expect(service.start({ ...user, accountStatus: 'suspended' } as V1AuthUser, 'team-1', { positions: [] })).rejects.toBeInstanceOf(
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
    it('처음 켜면 지금부터 30일이고, 포지션을 프리셋 순서로 저장하고, 감사 기록을 남긴다', async () => {
      const { service, tx } = setup(makeTeam(), 'manager');
      const view = await service.start(user, 'team-1', { positions: ['PIVO', 'ALA'], message: ' 주말 아침 풋살 ' });
      expect(tx.$queryRaw).toHaveBeenCalled();
      expect(tx.v1TeamRecruitment.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { teamId: 'team-1' },
          update: expect.objectContaining({
            positions: ['ALA', 'PIVO'],
            message: '주말 아침 풋살',
            startedAt: NOW,
            endsAt: at(30 * DAY),
            reminderSentAt: null,
            closedAt: null,
            closedReason: null,
          }),
        }),
      );
      expect(tx.v1StatusChangeLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ targetType: 'team_recruitment', toStatus: 'open', reason: 'recruitment_started_by_manager', actorUserId: 'owner-1' }),
      });
      expect(view).toMatchObject({ status: 'open', lockedReason: null, positions: ['ALA', 'PIVO'], pendingJoinApplicationCount: 3 });
      expect(view.positionOptions.map((option) => option.code)).toEqual(['GOLEIRO', 'FIXO', 'ALA', 'PIVO']);
    });

    it('끈 지 24시간 안에 다시 켜면 처음 켠 날을 이어 쓴다', async () => {
      const { service, tx } = setup(makeTeam({}, { startedAt: at(-10 * DAY), closedAt: at(-2 * HOUR), closedReason: 'manual' }));
      await service.start(user, 'team-1', { positions: ['ALA'] });
      expect(tx.v1TeamRecruitment.upsert.mock.calls[0][0].update.startedAt).toEqual(at(-10 * DAY));
    });

    it.each([
      ['정원이 다 찬 팀', { memberCount: 20 }, 'TEAM_FULL'],
      ['가입을 닫은 팀', { joinPolicy: 'closed' }, 'JOIN_CLOSED'],
    ])('%s 은 켤 수 없다', async (_, overrides, code) => {
      const { service, tx } = setup(makeTeam(overrides));
      await expect(service.start(user, 'team-1', { positions: ['ALA'] })).rejects.toMatchObject({ response: { code } });
      expect(tx.v1TeamRecruitment.upsert).not.toHaveBeenCalled();
    });

    it('이미 모집 중이면 RECRUITMENT_ALREADY_OPEN', async () => {
      const { service } = setup(makeTeam({}, {}));
      await expect(service.start(user, 'team-1', { positions: ['ALA'] })).rejects.toMatchObject({ response: { code: 'RECRUITMENT_ALREADY_OPEN' } });
    });

    it('그 종목에 없는 포지션·40자 넘는 소개는 VALIDATION_FAILED', async () => {
      const { service } = setup(makeTeam());
      await expect(service.start(user, 'team-1', { positions: ['FW'] })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'positions' } },
      });
      await expect(service.start(user, 'team-1', { positions: [], message: '가'.repeat(41) })).rejects.toMatchObject({
        response: { code: 'VALIDATION_FAILED', details: { field: 'message' } },
      });
    });

    it('포지션이 없는 종목(러닝)은 빈 배열로만 켠다', async () => {
      const { service, tx } = setup(makeTeam({ sport: { code: 'running' } }));
      await expect(service.start(user, 'team-1', { positions: ['FW'] })).rejects.toMatchObject({ response: { code: 'VALIDATION_FAILED' } });
      const view = await service.start(user, 'team-1', { positions: [] });
      expect(tx.v1TeamRecruitment.upsert).toHaveBeenCalledTimes(1);
      expect(view.positionOptions).toEqual([]);
    });
  });

  describe('update·extend·close', () => {
    it('모집 중인 포지션·문구만 고치고 기간은 그대로다', async () => {
      const { service, tx } = setup(makeTeam({}, {}));
      await service.update(user, 'team-1', { positions: ['FIXO'], message: null });
      expect(tx.v1TeamRecruitment.update).toHaveBeenCalledWith({ where: { id: 'rec-1' }, data: { positions: ['FIXO'], message: null } });
    });

    it('모집 중이 아니면 고치거나 연장할 수 없다(기간이 끝났거나 정원이 찬 경우 포함)', async () => {
      for (const team of [makeTeam(), makeTeam({}, { endsAt: at(-HOUR) }), makeTeam({ memberCount: 20 }, {})]) {
        const { service } = setup(team);
        await expect(service.update(user, 'team-1', { positions: [] })).rejects.toBeInstanceOf(ConflictException);
        await expect(service.extend(user, 'team-1')).rejects.toMatchObject({ response: { code: 'RECRUITMENT_NOT_OPEN' } });
      }
    });

    it('연장하면 오늘부터 30일이고 연장 안내를 다시 받을 수 있게 비운다 — 처음 켠 날은 그대로', async () => {
      const { service, tx } = setup(makeTeam({}, { endsAt: at(2 * DAY), reminderSentAt: at(-DAY) }));
      const view = await service.extend(user, 'team-1');
      expect(tx.v1TeamRecruitment.update).toHaveBeenCalledWith({ where: { id: 'rec-1' }, data: { endsAt: at(30 * DAY), reminderSentAt: null } });
      expect(view.startedAt).toBe(at(-5 * DAY).toISOString());
    });

    it('끄면 manual 로 닫고, 이미 꺼져 있으면 그대로 돌려준다', async () => {
      const open = setup(makeTeam({}, {}));
      const view = await open.service.close(user, 'team-1');
      expect(open.tx.v1TeamRecruitment.update).toHaveBeenCalledWith({ where: { id: 'rec-1' }, data: { closedAt: NOW, closedReason: 'manual' } });
      expect(view).toMatchObject({ status: 'closed', closedReason: 'manual' });

      const closed = setup(makeTeam({}, { closedAt: at(-HOUR), closedReason: 'manual' }));
      await closed.service.close(user, 'team-1');
      expect(closed.tx.v1TeamRecruitment.update).not.toHaveBeenCalled();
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

  describe('listRecruiting — 모집 목록', () => {
    const teamState = (overrides: Record<string, unknown> = {}) => ({
      status: 'active',
      deletedAt: null,
      joinPolicy: 'approval_required',
      memberCount: 5,
      profile: { memberGoalCount: null },
      regionId: 'gu-mapo',
      region: { parentId: 'seoul' },
      ...overrides,
    });
    const recruitRow = (teamId: string, overrides: Record<string, unknown> = {}) => ({
      teamId,
      positions: [] as string[],
      message: null,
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

    it('정원이 찬 팀을 빼고, 내 포지션 → 내 지역 → 최근 시작 순으로 페이지를 만든다', async () => {
      const ctx = listSetup([
        recruitRow('full', { positions: ['PIVO'], team: teamState({ memberCount: 10, profile: { memberGoalCount: 10 } }) }),
        recruitRow('busan', { startedAt: at(-HOUR), team: teamState({ regionId: 'gu-haeundae', region: { parentId: 'busan' } }) }),
        recruitRow('mapo', { startedAt: at(-3 * DAY) }),
        recruitRow('pivo', { positions: ['PIVO'], startedAt: at(-9 * DAY), team: teamState({ regionId: 'gu-haeundae', region: { parentId: 'busan' } }) }),
      ]);
      const result = await ctx.service.listRecruiting(null, { preferPositions: 'PIVO,MF', preferRegionId: 'seoul', limit: 2 });
      expect(result.items.map((item) => item.id)).toEqual(['pivo', 'mapo']);
      expect(result.items.map((item) => item.recruitment?.myPositionMatch)).toEqual([true, false]);
      expect(result.pageInfo).toEqual({ nextCursor: 'mapo', hasNext: true, totalCount: 3 });

      const next = await ctx.service.listRecruiting(null, { preferPositions: 'PIVO,MF', preferRegionId: 'seoul', limit: 2, cursor: 'mapo' });
      expect(next.items.map((item) => item.id)).toEqual(['busan']);
      expect(next.pageInfo).toEqual({ nextCursor: null, hasNext: false, totalCount: 3 });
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
        team: {
          status: 'active',
          deletedAt: null,
          joinPolicy: { not: 'closed' },
          sportId: 'sport-football',
          region: { OR: [{ id: 'seoul' }, { parentId: 'seoul' }] },
        },
      });
    });
  });
});
